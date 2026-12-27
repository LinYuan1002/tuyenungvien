import "server-only";
import type { AuthenticatedContext } from "@/lib/auth/session";
import { AuthError } from "@/lib/auth/session";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  canonicalizeDraftText,
  computeDraftContentSha256,
  type DraftKind,
} from "@/modules/ai/canonical-hash";
import { evaluateDraftRisk, type RiskFlag, type RiskLevel } from "@/modules/ai/risk-guard";
import {
  canRoleDecideApproval,
  isDraftBoundApprovalType,
} from "@/modules/approvals/rules";

export class ApprovalEngineError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, message: string, httpStatus: number) {
    super(message);
    this.name = "ApprovalEngineError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface ApprovalQueueItem {
  id: string;
  entity_type: string;
  entity_id: string;
  candidate_id: string | null;
  approval_type: string;
  status: string;
  draft_revision_id: string | null;
  content_sha256: string | null;
  request_notes: string | null;
  decision_notes: string | null;
  requested_by: string | null;
  decided_by: string | null;
  decided_at: string | null;
  invalidated_at: string | null;
  invalidation_reason: string | null;
  expires_at: string | null;
  created_at: string;
  candidate?: {
    id: string;
    full_name: string;
    candidate_code: string | null;
    nationality: string;
    tokutei_sector: string;
  } | null;
  revision?: {
    id: string;
    conversation_id: string;
    draft_kind: DraftKind;
    version_number: number;
    parent_revision_id: string | null;
    target_language: string;
    draft_content: string;
    staff_translation_vi: string;
    suggested_payload: Record<string, unknown>;
    content_sha256: string;
    risk_level: RiskLevel;
    risk_flags: RiskFlag[];
    created_by_type: string;
    created_at: string;
  } | null;
}

export async function listApprovalsWithRevisions(
  ctx: AuthenticatedContext,
  filters?: {
    status?: string | null;
    approvalType?: string | null;
    limit?: number;
  }
): Promise<ApprovalQueueItem[]> {
  const limit = Math.min(Math.max(filters?.limit ?? 50, 1), 100);

  let query = ctx.supabase
    .from("approvals")
    .select(
      "id, entity_type, entity_id, candidate_id, approval_type, status, draft_revision_id, content_sha256, request_notes, decision_notes, requested_by, decided_by, decided_at, invalidated_at, invalidation_reason, expires_at, created_at"
    )
    .order("created_at", { ascending: false })
    .limit(limit);

  if (filters?.status && filters.status !== "all") {
    query = query.eq("status", filters.status);
  }
  if (filters?.approvalType && filters.approvalType !== "all") {
    query = query.eq("approval_type", filters.approvalType);
  }

  const { data: approvals, error } = await query;
  if (error) {
    throw new ApprovalEngineError(
      "APPROVALS_QUERY_FAILED",
      "Không thể tải danh sách phê duyệt.",
      500
    );
  }

  const rows = (approvals ?? []) as ApprovalQueueItem[];
  if (rows.length === 0) return [];

  const revisionIds = Array.from(
    new Set(rows.map((r) => r.draft_revision_id).filter((id): id is string => Boolean(id)))
  );
  const candidateIds = Array.from(
    new Set(rows.map((r) => r.candidate_id).filter((id): id is string => Boolean(id)))
  );

  const [revRes, candRes] = await Promise.all([
    revisionIds.length > 0
      ? ctx.supabase
          .from("ai_draft_revisions")
          .select(
            "id, conversation_id, draft_kind, version_number, parent_revision_id, target_language, draft_content, staff_translation_vi, suggested_payload, content_sha256, risk_level, risk_flags, created_by_type, created_at"
          )
          .in("id", revisionIds)
      : Promise.resolve({ data: [], error: null }),
    candidateIds.length > 0
      ? ctx.supabase
          .from("candidates")
          .select("id, full_name, candidate_code, nationality, tokutei_sector")
          .in("id", candidateIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const revMap = new Map(
    (revRes.data ?? []).map((rev) => [rev.id as string, rev as ApprovalQueueItem["revision"]])
  );
  const candMap = new Map(
    (candRes.data ?? []).map((cand) => [cand.id as string, cand as ApprovalQueueItem["candidate"]])
  );

  return rows.map((row) => ({
    ...row,
    revision: row.draft_revision_id ? (revMap.get(row.draft_revision_id) ?? null) : null,
    candidate: row.candidate_id ? (candMap.get(row.candidate_id) ?? null) : null,
  }));
}

export async function decideApproval(
  ctx: AuthenticatedContext,
  input: {
    approvalId: string;
    decision: "approved" | "rejected";
    expectedContentSha256?: string | null;
    decisionNotes?: string | null;
  }
) {
  const { approvalId, decision, expectedContentSha256, decisionNotes } = input;

  if (decision === "rejected" && (!decisionNotes || decisionNotes.trim().length < 3)) {
    throw new ApprovalEngineError(
      "DECISION_NOTES_REQUIRED",
      "Vui lòng nhập lý do từ chối (tối thiểu 3 ký tự).",
      400
    );
  }

  // 1. Load approval under user's RLS scope
  const { data: approval, error: loadErr } = await ctx.supabase
    .from("approvals")
    .select(
      "id, entity_type, entity_id, candidate_id, approval_type, status, draft_revision_id, content_sha256, request_notes, invalidated_at, expires_at"
    )
    .eq("id", approvalId)
    .maybeSingle();

  if (loadErr || !approval) {
    throw new ApprovalEngineError(
      "APPROVAL_NOT_FOUND",
      "Không tìm thấy yêu cầu phê duyệt hoặc bạn không có quyền truy cập.",
      404
    );
  }

  if (approval.status !== "pending") {
    throw new ApprovalEngineError(
      "APPROVAL_NOT_PENDING",
      `Yêu cầu đã ở trạng thái "${approval.status}", không thể quyết định lại.`,
      409
    );
  }

  if (approval.invalidated_at) {
    throw new ApprovalEngineError(
      "APPROVAL_INVALIDATED",
      "Yêu cầu này đã bị vô hiệu hóa do có phiên bản nháp mới hơn.",
      409
    );
  }

  if (approval.expires_at && new Date(approval.expires_at) <= new Date()) {
    throw new ApprovalEngineError(
      "APPROVAL_EXPIRED",
      "Yêu cầu phê duyệt đã hết hạn.",
      409
    );
  }

  // 2. Load linked draft revision when draft-bound
  let riskLevel: RiskLevel | null = null;
  let verifiedSha256: string | null = approval.content_sha256 ?? null;

  if (isDraftBoundApprovalType(approval.approval_type)) {
    if (!approval.draft_revision_id) {
      throw new ApprovalEngineError(
        "MISSING_DRAFT_REVISION",
        "Yêu cầu phê duyệt bản nháp thiếu draft_revision_id.",
        409
      );
    }

    const { data: rev, error: revErr } = await ctx.supabase
      .from("ai_draft_revisions")
      .select(
        "id, draft_kind, target_language, draft_content, suggested_payload, content_sha256, risk_level"
      )
      .eq("id", approval.draft_revision_id)
      .maybeSingle();

    if (revErr || !rev) {
      throw new ApprovalEngineError(
        "DRAFT_REVISION_NOT_FOUND",
        "Không tìm thấy phiên bản nháp gắn với yêu cầu phê duyệt này.",
        404
      );
    }

    riskLevel = rev.risk_level as RiskLevel;
    const recomputed = computeDraftContentSha256({
      draftKind: rev.draft_kind as DraftKind,
      targetLanguage: rev.target_language as string,
      draftContent: rev.draft_content as string,
      suggestedPayload: (rev.suggested_payload as Record<string, unknown>) ?? {},
    });

    if (decision === "approved") {
      if (!expectedContentSha256 || expectedContentSha256 !== recomputed || rev.content_sha256 !== recomputed) {
        throw new ApprovalEngineError(
          "STALE_REVISION",
          "Nội dung bản nháp đã thay đổi hoặc mã SHA-256 không khớp. Vui lòng tải lại trước khi duyệt.",
          409
        );
      }
    }
    verifiedSha256 = recomputed;
  }

  // 3. Enforce role & risk authority (mirrors DB 0005 Rev 3)
  const roleCheck = canRoleDecideApproval({
    role: ctx.role,
    approvalType: approval.approval_type,
    riskLevel,
    decision,
  });

  if (!roleCheck.allowed) {
    throw new AuthError("FORBIDDEN", roleCheck.reason ?? "Không đủ quyền phê duyệt.", 403);
  }

  // 4. Execute UPDATE via user's RLS client (DB trigger builds & binds approved_content_snapshot)
  const { data: updated, error: updateErr } = await ctx.supabase
    .from("approvals")
    .update({
      status: decision,
      decided_by: ctx.profile.id,
      decision_notes: decisionNotes?.trim() || null,
    })
    .eq("id", approvalId)
    .eq("status", "pending")
    .select("id, status, content_sha256, decided_by, decided_at, approved_content_snapshot")
    .single();

  if (updateErr || !updated) {
    throw new ApprovalEngineError(
      "APPROVAL_UPDATE_FAILED",
      "Không thể cập nhật quyết định phê duyệt.",
      409
    );
  }

  // 5. Immutable audit log entry
  await ctx.supabase.from("audit_logs").insert({
    actor_id: ctx.profile.id,
    actor_role: ctx.role,
    action: decision === "approved" ? "APPROVAL_APPROVED" : "APPROVAL_REJECTED",
    entity_type: "approval",
    entity_id: approvalId,
    before_data: { status: "pending", content_sha256: approval.content_sha256 },
    after_data: {
      status: updated.status,
      content_sha256: verifiedSha256,
      decision_notes: decisionNotes?.trim() || null,
    },
    metadata: {
      approval_type: approval.approval_type,
      draft_revision_id: approval.draft_revision_id,
      candidate_id: approval.candidate_id,
    },
  });

  // 6. Execute non-draft approval effects (e.g. candidate deletion)
  if (
    decision === "approved" &&
    approval.approval_type === "candidate_deletion" &&
    approval.entity_type === "candidate" &&
    typeof approval.entity_id === "string" &&
    approval.entity_id
  ) {
    const { data: deletedCandidate, error: deleteErr } = await ctx.supabase
      .from("candidates")
      .delete()
      .eq("id", approval.entity_id)
      .select("id")
      .maybeSingle();
    if (deleteErr || !deletedCandidate) {
      throw new ApprovalEngineError(
        "CANDIDATE_DELETE_FAILED",
        "Đã ghi nhận phê duyệt nhưng không thể xóa hồ sơ ứng viên. Vui lòng kiểm tra quyền hoặc thử lại.",
        500
      );
    }
    await ctx.supabase.from("audit_logs").insert({
      actor_id: ctx.profile.id,
      actor_role: ctx.role,
      action: "CANDIDATE_DELETED_VIA_APPROVAL",
      entity_type: "candidate",
      entity_id: approval.entity_id,
      before_data: {
        approval_id: approvalId,
        request_notes: approval.request_notes ?? null,
      },
      after_data: { deleted: true },
      metadata: { approval_id: approvalId, approval_type: "candidate_deletion" },
    });
  }

  return updated;
}

/**
 * Staff edits a draft (whether pending or already approved):
 * 1. Creates immutable child revision v(N+1) with parent_revision_id = prev.id
 * 2. DB trigger trg_invalidate_prior_approvals AUTOMATICALLY invalidates prior pending/approved approvals
 * 3. Creates a fresh pending approval for v(N+1) (unless Risk Guard marks it 'blocked')
 * 4. Writes an immutable audit_logs entry
 */
export async function reviseDraftAndInvalidate(
  ctx: AuthenticatedContext,
  input: {
    approvalId: string;
    editedDraftContent: string;
    editedStaffTranslationVi?: string | null;
    editReason?: string | null;
  }
) {
  const canonicalContent = canonicalizeDraftText(input.editedDraftContent);
  if (!canonicalContent) {
    throw new ApprovalEngineError(
      "EMPTY_DRAFT_CONTENT",
      "Nội dung bản nháp chỉnh sửa không được để trống.",
      400
    );
  }

  // 1. Load approval & existing revision under user's RLS scope
  const { data: approval, error: apprErr } = await ctx.supabase
    .from("approvals")
    .select("id, candidate_id, approval_type, status, draft_revision_id")
    .eq("id", input.approvalId)
    .maybeSingle();

  if (apprErr || !approval || !approval.draft_revision_id) {
    throw new ApprovalEngineError(
      "APPROVAL_NOT_FOUND",
      "Không tìm thấy yêu cầu phê duyệt bản nháp trong phạm vi quyền của bạn.",
      404
    );
  }

  const { data: prevRev, error: revErr } = await ctx.supabase
    .from("ai_draft_revisions")
    .select(
      "id, conversation_id, candidate_id, trigger_message_id, draft_kind, version_number, target_language, staff_translation_vi, suggested_payload, kb_chunk_ids, risk_level"
    )
    .eq("id", approval.draft_revision_id)
    .maybeSingle();

  if (revErr || !prevRev) {
    throw new ApprovalEngineError(
      "DRAFT_REVISION_NOT_FOUND",
      "Không tìm thấy phiên bản nháp gốc để chỉnh sửa.",
      404
    );
  }

  // Authorization: revising a draft creates a new revision and automatically invalidates
  // any existing pending/approved approval in the lineage. Only roles that could approve
  // this approval type/risk level may revise it (prevents low-privilege roles from
  // invalidating an approved outbound message).
  const reviseAuthz = canRoleDecideApproval({
    role: ctx.role,
    approvalType: approval.approval_type as string,
    riskLevel: (prevRev.risk_level as RiskLevel | null) ?? null,
    decision: "approved",
  });
  if (!reviseAuthz.allowed) {
    throw new AuthError(
      "FORBIDDEN",
      reviseAuthz.reason ?? "Không đủ quyền chỉnh sửa bản nháp này.",
      403
    );
  }

  const staffTranslationVi =
    canonicalizeDraftText(input.editedStaffTranslationVi ?? "") ||
    (prevRev.staff_translation_vi as string);

  // 2. Run deterministic Risk Guard on edited draft (never fake KB grounding)
  const kbIds = Array.isArray(prevRev.kb_chunk_ids) ? (prevRev.kb_chunk_ids as string[]) : [];
  const risk = evaluateDraftRisk({
    candidateMessage: "",
    draftReply: `${canonicalContent}\n${staffTranslationVi}`,
    kbChunkCount: kbIds.length,
    hasStaffEscalationNotice: false,
  });

  const newSha256 = computeDraftContentSha256({
    draftKind: prevRev.draft_kind as DraftKind,
    targetLanguage: prevRev.target_language as string,
    draftContent: canonicalContent,
    suggestedPayload: (prevRev.suggested_payload as Record<string, unknown>) ?? {},
  });

  // 3. Persist child revision v(N+1) via trusted server-side service_role
  //    (DB trigger trg_invalidate_prior_approvals automatically invalidates prior approval lineage)
  const admin = createSupabaseAdminClient();
  if (!admin) {
    throw new ApprovalEngineError(
      "SERVER_CONFIG_ERROR",
      "Thiếu cấu hình service_role phía server để lưu phiên bản nháp.",
      500
    );
  }

  const nextVersion = Number(prevRev.version_number) + 1;
  const { data: newRev, error: insertRevErr } = await admin
    .from("ai_draft_revisions")
    .insert({
      conversation_id: prevRev.conversation_id,
      candidate_id: prevRev.candidate_id,
      trigger_message_id: prevRev.trigger_message_id,
      draft_kind: prevRev.draft_kind,
      version_number: nextVersion,
      parent_revision_id: prevRev.id,
      target_language: prevRev.target_language,
      draft_content: canonicalContent,
      staff_translation_vi: staffTranslationVi,
      suggested_payload: prevRev.suggested_payload ?? {},
      content_sha256: newSha256,
      risk_level: risk.riskLevel,
      risk_flags: risk.flags,
      kb_chunk_ids: kbIds,
      created_by_type: "staff",
      created_by_profile_id: ctx.profile.id,
    })
    .select("id, version_number, content_sha256, risk_level")
    .single();

  if (insertRevErr || !newRev) {
    throw new ApprovalEngineError(
      "REVISION_INSERT_FAILED",
      "Không thể tạo phiên bản nháp mới.",
      409
    );
  }

  // 4. Create new pending approval unless blocked
  let newApprovalId: string | null = null;
  if (!risk.isBlocked) {
    const { data: newAppr, error: newApprErr } = await ctx.supabase
      .from("approvals")
      .insert({
        entity_type: "ai_draft",
        entity_id: newRev.id,
        candidate_id: prevRev.candidate_id,
        approval_type: prevRev.draft_kind,
        status: "pending",
        draft_revision_id: newRev.id,
        content_sha256: newRev.content_sha256,
        requested_by: ctx.profile.id,
        request_notes:
          input.editReason?.trim() ||
          `Nhân sự chỉnh sửa từ v${prevRev.version_number} sang v${nextVersion} — yêu cầu duyệt lại.`,
      })
      .select("id")
      .single();

    if (newApprErr || !newAppr) {
      throw new ApprovalEngineError(
        "NEW_APPROVAL_FAILED",
        "Đã tạo bản nháp mới nhưng không thể tạo yêu cầu duyệt mới.",
        500
      );
    }
    newApprovalId = newAppr.id as string;
  }

  // 5. Immutable audit log
  await ctx.supabase.from("audit_logs").insert({
    actor_id: ctx.profile.id,
    actor_role: ctx.role,
    action: "DRAFT_REVISED_PRIOR_APPROVAL_INVALIDATED",
    entity_type: "ai_draft",
    entity_id: newRev.id,
    before_data: {
      prior_approval_id: approval.id,
      prior_status: approval.status,
      prior_revision_id: prevRev.id,
      prior_version: prevRev.version_number,
    },
    after_data: {
      new_revision_id: newRev.id,
      new_version: newRev.version_number,
      new_content_sha256: newRev.content_sha256,
      new_approval_id: newApprovalId,
      risk_level: risk.riskLevel,
    },
    metadata: {
      edit_reason: input.editReason?.trim() || null,
      candidate_id: prevRev.candidate_id,
    },
  });

  return {
    priorApprovalId: approval.id,
    priorInvalidated: true,
    newRevisionId: newRev.id as string,
    newVersionNumber: Number(newRev.version_number),
    newContentSha256: newRev.content_sha256 as string,
    newApprovalId,
    risk,
  };
}
