import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AuthError } from "@/lib/auth/session";
import { classifyPostgrestError, SupabaseServiceError } from "@/lib/supabase/errors";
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
    const safeQ = query.q.replace(/[%_,]/g, "");
    req = req.or(
      `full_name.ilike.%${safeQ}%,email.ilike.%${safeQ}%,phone.ilike.%${safeQ}%,candidate_code.ilike.%${safeQ}%`
    );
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
  const candidate = await getCandidateById(supabase, id);

  const [docsRes, appsRes, convsRes, actsRes, apprRes] = await Promise.all([
    supabase
      .from("documents")
      .select(
        "id, doc_type, file_name, storage_path, mime_type, expires_at, verified_at, created_at"
      )
      .eq("candidate_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("applications")
      .select(
        "id, job_order_id, stage, ai_match_score, ai_match_reasoning, interview_scheduled_at, naitei_date, coe_submitted_at, created_at, job_orders(order_code, title, company_name, prefecture, tokutei_sector)"
      )
      .eq("candidate_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("conversations")
      .select("id, channel, direction, sender_name, content, created_at")
      .eq("candidate_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("activities")
      .select("id, activity_type, title, description, payload, created_at")
      .eq("candidate_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("approvals")
      .select(
        "id, approval_type, status, request_notes, decision_notes, created_at, decided_at"
      )
      .eq("entity_type", "candidate")
      .eq("entity_id", id)
      .order("created_at", { ascending: false }),
  ]);

  return {
    candidate,
    documents: (docsRes.data ?? []) as CandidateDocumentItem[],
    applications: (appsRes.data ?? []) as unknown as CandidateApplicationItem[],
    conversations: (convsRes.data ?? []) as CandidateConversationItem[],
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

  const { data, error } = await supabase
    .from("conversations")
    .insert({
      candidate_id: candidateId,
      channel: input.channel,
      direction: input.direction,
      sender_name: input.sender_name,
      content: input.content,
    })
    .select("id, channel, direction, sender_name, content, created_at")
    .single();

  if (error) {
    throw classifyPostgrestError(error, "lịch sử tư vấn");
  }

  return data as CandidateConversationItem;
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
  input: DeleteRequestInput
): Promise<CandidateApprovalItem> {
  await getCandidateById(supabase, candidateId);

  const { data, error } = await supabase
    .from("approvals")
    .insert({
      entity_type: "candidate",
      entity_id: candidateId,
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
