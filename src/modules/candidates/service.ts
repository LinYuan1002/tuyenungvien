import "server-only";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AuthError } from "@/lib/auth/session";
import { classifyPostgrestError, SupabaseServiceError } from "@/lib/supabase/errors";
import {
  appendThreadMessage,
  getOrCreateCandidateThread,
} from "@/modules/omnichannel/thread-persistence";
import type {
  CandidateRecord,
  CreateActivityInput,
  CreateCandidateInput,
  CreateConversationInput,
  DeleteRequestInput,
  ListCandidatesQuery,
  UpdateCandidateInput,
} from "@/modules/candidates/schema";

export interface CandidateDocumentItem {
  id: string;
  doc_type: string;
  file_name: string;
  storage_path: string;
  mime_type: string | null;
  expires_at: string | null;
  verified_at: string | null;
  created_at: string;
}

export interface CandidateApplicationItem {
  id: string;
  job_order_id: string;
  stage: string;
  ai_match_score: number | null;
  ai_match_reasoning: string | null;
  interview_scheduled_at: string | null;
  naitei_date: string | null;
  coe_submitted_at: string | null;
  created_at: string;
  job_orders?: {
    order_code: string;
    title: string;
    company_name: string;
    prefecture: string;
    tokutei_sector: string;
  } | null;
}

export interface CandidateConversationItem {
  id: string;
  channel: string;
  direction: string;
  sender_name: string | null;
  content: string;
  created_at: string;
  delivery_status?: string | null;
}

export interface CandidateActivityItem {
  id: string;
  activity_type: string;
  title: string;
  description: string | null;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface CandidateApprovalItem {
  id: string;
  approval_type: string;
  status: string;
  request_notes: string | null;
  decision_notes: string | null;
  created_at: string;
  decided_at: string | null;
}

export interface CandidateDetailBundle {
  candidate: CandidateRecord;
  documents: CandidateDocumentItem[];
  applications: CandidateApplicationItem[];
  conversations: CandidateConversationItem[];
  activities: CandidateActivityItem[];
  approvals: CandidateApprovalItem[];
}

async function writeAuditLog(
  supabase: SupabaseClient,
  entry: {
    action: string;
    entityId: string;
    beforeData?: unknown;
    afterData?: unknown;
  }
) {
  try {
    await supabase.from("audit_logs").insert({
      action: entry.action,
      entity_type: "candidate",
      entity_id: entry.entityId,
      before_data: entry.beforeData ?? null,
      after_data: entry.afterData ?? null,
    });
  } catch {
    // Best-effort audit logging: never block core mutation if audit insert fails due to role scope.
  }
}

export async function listCandidates(
  supabase: SupabaseClient,
  query: ListCandidatesQuery
): Promise<{ items: CandidateRecord[]; total: number }> {
  let req = supabase
    .from("candidates")
    .select("*", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(query.offset, query.offset + query.limit - 1);

  if (query.nationality) {
    req = req.eq("nationality", query.nationality);
  }
  if (query.sector) {
    req = req.eq("tokutei_sector", query.sector);
  }
  if (query.jlpt) {
    req = req.eq("jlpt_level", query.jlpt);
  }
  if (query.stage) {
    req = req.eq("stage", query.stage);
  }
  if (query.q) {
    // Strip PostgREST `.or()` filter metacharacters in addition to wildcards.
    const safeQ = query.q.replace(/[%_,()."\x27\\:*]/g, "").trim().slice(0, 120);
    if (safeQ) {
      req = req.or(
        `full_name.ilike.%${safeQ}%,email.ilike.%${safeQ}%,phone.ilike.%${safeQ}%,candidate_code.ilike.%${safeQ}%`
      );
    }
  }

  const { data, count, error } = await req;
  if (error) {
    throw classifyPostgrestError(error, "ứng viên");
  }

  return {
    items: (data ?? []) as CandidateRecord[],
    total: count ?? 0,
  };
}

export async function getCandidateById(
  supabase: SupabaseClient,
  id: string
): Promise<CandidateRecord> {
  const { data, error } = await supabase
    .from("candidates")
    .select("*")
    .eq("id", id)
    .single();

  if (error) {
    throw classifyPostgrestError(error, "ứng viên");
  }

  return data as CandidateRecord;
}

export async function getCandidateDetail(
  supabase: SupabaseClient,
  id: string
): Promise<CandidateDetailBundle> {
  // Run the candidate row + all related subqueries in ONE round-trip instead of
  // waiting for the candidate row before firing the subqueries.
  const [candidateRes, docsRes, appsRes, messagesRes, legacyConvsRes, actsRes, apprRes] =
    await Promise.all([
      supabase.from("candidates").select("*").eq("id", id).single(),
      supabase
        .from("documents")
      .select(
        "id, doc_type, file_name, storage_path, mime_type, expires_at, verified_at, created_at"
      )
      .eq("candidate_id", id)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("applications")
      .select(
        "id, job_order_id, stage, ai_match_score, ai_match_reasoning, interview_scheduled_at, naitei_date, coe_submitted_at, created_at, job_orders(order_code, title, company_name, prefecture, tokutei_sector)"
      )
      .eq("candidate_id", id)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("messages")
      .select("id, conversation_id, direction, sender_name, original_content, delivery_status, created_at")
      .eq("candidate_id", id)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("conversations")
      .select("id, channel, direction, sender_name, content, created_at")
      .eq("candidate_id", id)
      .eq("record_kind", "legacy_message")
      .is("migrated_to_thread_id", null)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("activities")
      .select("id, activity_type, title, description, payload, created_at")
      .eq("candidate_id", id)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase
      .from("approvals")
      .select(
        "id, approval_type, status, request_notes, decision_notes, created_at, decided_at"
      )
      .eq("entity_type", "candidate")
      .eq("entity_id", id)
      .order("created_at", { ascending: false })
      .limit(100),
  ]);

  if (candidateRes.error) {
    throw classifyPostgrestError(candidateRes.error, "ứng viên");
  }
  const candidate = candidateRes.data as CandidateRecord;

  const subqueryError =
    docsRes.error ?? appsRes.error ?? messagesRes.error ?? legacyConvsRes.error ?? actsRes.error ?? apprRes.error;
  if (subqueryError) {
    throw classifyPostgrestError(subqueryError, "chi tiết ứng viên");
  }

  const messageRows = (messagesRes.data ?? []) as Array<{
    id: string;
    conversation_id: string;
    direction: string;
    sender_name: string | null;
    original_content: string;
    delivery_status: string;
    created_at: string;
  }>;
  const threadIds = [...new Set(messageRows.map((row) => row.conversation_id))];
  const threadChannelMap = new Map<string, string>();
  if (threadIds.length > 0) {
    const { data: threads } = await supabase
      .from("conversations")
      .select("id, channel, metadata")
      .eq("record_kind", "thread")
      .in("id", threadIds);
    for (const thread of threads ?? []) {
      const metadata = (thread.metadata ?? null) as {
        channel_code?: unknown;
      } | null;
      const channelCode =
        metadata && typeof metadata.channel_code === "string" && metadata.channel_code
          ? metadata.channel_code
          : (thread.channel as string);
      threadChannelMap.set(thread.id as string, channelCode);
    }
  }

  const conversations: CandidateConversationItem[] = [
    ...messageRows.map((row) => ({
      id: row.id,
      channel: threadChannelMap.get(row.conversation_id) ?? "internal",
      direction: row.direction,
      sender_name: row.sender_name,
      content: row.original_content,
      created_at: row.created_at,
      delivery_status: row.delivery_status,
    })),
    ...((legacyConvsRes.data ?? []) as CandidateConversationItem[]),
  ].sort((a, b) => b.created_at.localeCompare(a.created_at));

  return {
    candidate,
    documents: (docsRes.data ?? []) as CandidateDocumentItem[],
    applications: (appsRes.data ?? []) as unknown as CandidateApplicationItem[],
    conversations,
    activities: (actsRes.data ?? []) as CandidateActivityItem[],
    approvals: (apprRes.data ?? []) as CandidateApprovalItem[],
  };
}

export async function createCandidate(
  supabase: SupabaseClient,
  input: CreateCandidateInput
): Promise<CandidateRecord> {
  const { data, error } = await supabase
    .from("candidates")
    .insert(input)
    .select("*")
    .single();

  if (error) {
    throw classifyPostgrestError(error, "ứng viên");
  }

  const created = data as CandidateRecord;
  await writeAuditLog(supabase, {
    action: "CANDIDATE_CREATED",
    entityId: created.id,
    afterData: created,
  });

  return created;
}

export async function updateCandidate(
  supabase: SupabaseClient,
  id: string,
  input: UpdateCandidateInput
): Promise<CandidateRecord> {
  const existing = await getCandidateById(supabase, id);

  const { data, error } = await supabase
    .from("candidates")
    .update(input)
    .eq("id", id)
    .select("*")
    .single();

  if (error) {
    throw classifyPostgrestError(error, "ứng viên");
  }

  const updated = data as CandidateRecord;
  await writeAuditLog(supabase, {
    action: "CANDIDATE_UPDATED",
    entityId: updated.id,
    beforeData: existing,
    afterData: updated,
  });

  return updated;
}

export async function deleteCandidate(
  supabase: SupabaseClient,
  id: string
): Promise<{ deleted: true; id: string }> {
  const existing = await getCandidateById(supabase, id);

  const { error } = await supabase.from("candidates").delete().eq("id", id);

  if (error) {
    throw classifyPostgrestError(error, "ứng viên");
  }

  await writeAuditLog(supabase, {
    action: "CANDIDATE_DELETED",
    entityId: id,
    beforeData: existing,
  });

  return { deleted: true, id };
}

export async function addCandidateConversation(
  supabase: SupabaseClient,
  candidateId: string,
  input: CreateConversationInput
): Promise<CandidateConversationItem> {
  await getCandidateById(supabase, candidateId);
  const conversationId = await getOrCreateCandidateThread(supabase, {
    candidateId,
    channel: input.channel,
    // Deterministic per-channel key so manual logs for Messenger and Instagram
    // (both sharing the legacy `facebook` column value) never collide on the
    // thread uniqueness index.
    externalThreadId: `candidate-log:${input.channel}`,
  });
  const message = await appendThreadMessage(supabase, {
    conversationId,
    candidateId,
    direction: input.direction,
    senderType:
      input.direction === "inbound"
        ? "candidate"
        : input.direction === "outbound"
          ? "staff"
          : "system",
    senderName: input.sender_name,
    content: input.content,
    deliveryStatus: input.direction === "outbound" ? "draft" : "received",
    contentType: input.direction === "system" ? "system" : "text",
    externalMessageId: `candidate-log-${randomUUID()}`,
    metadata: { source: "candidate_detail_manual_log" },
  });

  return {
    id: message.id,
    channel: input.channel,
    direction: input.direction,
    sender_name: input.sender_name,
    content: input.content,
    created_at: message.created_at,
    delivery_status: input.direction === "outbound" ? "draft" : "received",
  };
}

export async function addCandidateActivity(
  supabase: SupabaseClient,
  candidateId: string,
  input: CreateActivityInput
): Promise<CandidateActivityItem> {
  await getCandidateById(supabase, candidateId);

  const payload: Record<string, unknown> = {};
  if (input.follow_up_at) {
    payload.follow_up_at = input.follow_up_at;
    payload.status = "scheduled";
  }

  const { data, error } = await supabase
    .from("activities")
    .insert({
      candidate_id: candidateId,
      activity_type: input.activity_type,
      title: input.title,
      description: input.description ?? null,
      payload,
    })
    .select("id, activity_type, title, description, payload, created_at")
    .single();

  if (error) {
    throw classifyPostgrestError(error, "hoạt động / lịch chăm sóc");
  }

  return data as CandidateActivityItem;
}

export async function requestCandidateDeletion(
  supabase: SupabaseClient,
  candidateId: string,
  input: DeleteRequestInput,
  requestedBy?: string | null
): Promise<CandidateApprovalItem> {
  await getCandidateById(supabase, candidateId);

  const { data, error } = await supabase
    .from("approvals")
    .insert({
      entity_type: "candidate",
      entity_id: candidateId,
      candidate_id: candidateId,
      requested_by: requestedBy ?? null,
      approval_type: "candidate_deletion",
      status: "pending",
      request_notes: input.reason,
    })
    .select(
      "id, approval_type, status, request_notes, decision_notes, created_at, decided_at"
    )
    .single();

  if (error) {
    throw classifyPostgrestError(error, "yêu cầu xóa ứng viên");
  }

  await writeAuditLog(supabase, {
    action: "CANDIDATE_DELETION_REQUESTED",
    entityId: candidateId,
    afterData: { reason: input.reason, approvalId: data.id },
  });

  return data as CandidateApprovalItem;
}

export function handleSupabaseRouteError(error: unknown) {
  if (error instanceof AuthError) {
    return {
      status: error.httpStatus,
      body: {
        ok: false,
        error: {
          code: error.code,
          message: error.message,
        },
      },
    };
  }

  if (error instanceof SupabaseServiceError) {
    return {
      status: error.httpStatus,
      body: {
        ok: false,
        error: {
          code: error.code,
          message: error.message,
          hint: error.hint,
        },
      },
    };
  }

  return {
    status: 500,
    body: {
      ok: false,
      error: {
        code: "UNKNOWN_ERROR",
        message: "Lỗi không xác định khi xử lý yêu cầu với Supabase.",
        hint: "Kiểm tra lại kết nối Supabase và log server.",
      },
    },
  };
}
