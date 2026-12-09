import "server-only";
import type { AuthenticatedContext } from "@/lib/auth/session";
import { AuthError } from "@/lib/auth/session";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { ConsultationResult } from "@/modules/ai/orchestrator";

export interface PersistDraftInput {
  ctx: AuthenticatedContext;
  conversationId: string;
  candidateId: string;
  triggerMessageId?: string | null;
  parentRevisionId?: string | null;
  consultation: ConsultationResult;
}

export interface PersistedDraftRecord {
  aiTaskId: string;
  draftRevisionId: string;
  versionNumber: number;
  contentSha256: string;
  approvalId: string | null;
  approvalStatus: "pending" | "blocked_not_created";
}

/**
 * Trusted server-side persistence for Phase 2 AI tasks & versioned draft revisions.
 *
 * Security Invariants (aligned with Migration 0005 Revision 3):
 * 1. Verifies candidate & thread conversation access FIRST using the authenticated
 *    staff user's RLS-scoped Supabase client (ctx.supabase).
 * 2. Writes ai_tasks & ai_draft_revisions via server-only service_role ONLY AFTER
 *    the RLS ownership check passes (because 0005 Rev 3 restricts INSERT on those
 *    tables to service_role so browser clients can never forge hashes/chains).
 * 3. Creates the pending approval row using the user's RLS-scoped client (unless
 *    the draft is risk_level = 'blocked', which DB blocks from approval).
 */
export async function persistConsultationDraft(
  input: PersistDraftInput
): Promise<PersistedDraftRecord> {
  const { ctx, conversationId, candidateId, triggerMessageId, parentRevisionId, consultation } =
    input;

  // 1. Verify staff member has RLS access to both the thread conversation and candidate
  const { data: convRow, error: convErr } = await ctx.supabase
    .from("conversations")
    .select("id, candidate_id, record_kind")
    .eq("id", conversationId)
    .eq("record_kind", "thread")
    .maybeSingle();

  if (convErr || !convRow || convRow.candidate_id !== candidateId) {
    throw new AuthError(
      "FORBIDDEN",
      "Bạn không có quyền tạo bản nháp AI cho hội thoại hoặc ứng viên này.",
      403
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    throw new Error("Server-side Supabase service role client is not configured.");
  }

  // 2. Determine next version_number and parent_revision_id cleanly
  //    (avoids uq_draft_revisions_trigger_version violation when regenerating AI reply on the same message)
  let resolvedParentRevisionId: string | null = parentRevisionId ?? null;
  let versionNumber = 1;

  if (resolvedParentRevisionId) {
    const { data: parentRow, error: parentErr } = await admin
      .from("ai_draft_revisions")
      .select("id, version_number")
      .eq("id", resolvedParentRevisionId)
      .maybeSingle();

    if (parentErr || !parentRow) {
      throw new Error("Parent draft revision not found.");
    }
    versionNumber = Number(parentRow.version_number) + 1;
  } else if (triggerMessageId) {
    const { data: latestForTrigger } = await admin
      .from("ai_draft_revisions")
      .select("id, version_number")
      .eq("conversation_id", conversationId)
      .eq("trigger_message_id", triggerMessageId)
      .eq("draft_kind", consultation.draftKind)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (latestForTrigger) {
      resolvedParentRevisionId = latestForTrigger.id as string;
      versionNumber = Number(latestForTrigger.version_number) + 1;
    }
  }

  // 3. Record ai_tasks audit trail
  const { data: taskRow, error: taskErr } = await admin
    .from("ai_tasks")
    .insert({
      task_type: "consult",
      conversation_id: conversationId,
      message_id: triggerMessageId ?? null,
      candidate_id: candidateId,
      model: consultation.modelUsed,
      prompt_version: "v2.0",
      status: "completed",
      latency_ms: consultation.latencyMs,
      risk_level: consultation.risk.riskLevel,
      output_json: {
        intent: consultation.intent,
        detected_language: consultation.detectedLanguage,
        target_language: consultation.targetLanguage,
        knowledge_source: consultation.knowledgeSource,
        risk_flags: consultation.risk.flags,
      },
      created_by: ctx.profile.id,
      completed_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (taskErr || !taskRow) {
    throw new Error(`Failed to record ai_tasks: ${taskErr?.message ?? "unknown"}`);
  }

  // 4. Insert immutable ai_draft_revisions (DB trigger independently recomputes & verifies Hash v1)
  const dbKbChunkIds = consultation.kbChunksUsed
    .map((c) => c.chunkId)
    .filter((id): id is string => typeof id === "string" && id.length > 0);

  const { data: revRow, error: revErr } = await admin
    .from("ai_draft_revisions")
    .insert({
      conversation_id: conversationId,
      candidate_id: candidateId,
      trigger_message_id: triggerMessageId ?? null,
      ai_task_id: taskRow.id,
      draft_kind: consultation.draftKind,
      version_number: versionNumber,
      parent_revision_id: resolvedParentRevisionId,
      target_language: consultation.targetLanguage,
      draft_content: consultation.draftReply,
      staff_translation_vi: consultation.staffTranslationVi,
      suggested_payload: consultation.suggestedProfileUpdates,
      content_sha256: consultation.contentSha256,
      risk_level: consultation.risk.riskLevel,
      risk_flags: consultation.risk.flags,
      kb_chunk_ids: dbKbChunkIds,
      created_by_type: "ai",
      created_by_profile_id: ctx.profile.id,
    })
    .select("id, version_number, content_sha256")
    .single();

  if (revErr || !revRow) {
    throw new Error(`Failed to persist ai_draft_revisions: ${revErr?.message ?? "unknown"}`);
  }

  // 5. Create pending approval ONLY when risk_level !== 'blocked' (using user's RLS client)
  if (consultation.risk.isBlocked) {
    return {
      aiTaskId: taskRow.id as string,
      draftRevisionId: revRow.id as string,
      versionNumber: Number(revRow.version_number),
      contentSha256: revRow.content_sha256 as string,
      approvalId: null,
      approvalStatus: "blocked_not_created",
    };
  }

  const { data: approvalRow, error: approvalErr } = await ctx.supabase
    .from("approvals")
    .insert({
      entity_type: "ai_draft",
      entity_id: revRow.id,
      candidate_id: candidateId,
      approval_type: consultation.draftKind,
      status: "pending",
      draft_revision_id: revRow.id,
      content_sha256: revRow.content_sha256,
      requested_by: ctx.profile.id,
      request_notes: consultation.conversationSummaryVi,
    })
    .select("id")
    .single();

  if (approvalErr || !approvalRow) {
    throw new Error(`Failed to create pending approval: ${approvalErr?.message ?? "unknown"}`);
  }

  return {
    aiTaskId: taskRow.id as string,
    draftRevisionId: revRow.id as string,
    versionNumber: Number(revRow.version_number),
    contentSha256: revRow.content_sha256 as string,
    approvalId: approvalRow.id as string,
    approvalStatus: "pending",
  };
}
