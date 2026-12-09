import type { AppRole } from "@/lib/auth/roles";
import {
  canonicalizeDraftText,
  computeDraftContentSha256,
  normalizeLanguageTag,
  type DraftKind,
} from "../ai/canonical-hash.ts";
import type { RiskLevel } from "@/modules/ai/risk-guard";

export const DRAFT_BOUND_APPROVAL_TYPES = [
  "outbound_reply",
  "profile_update",
  "followup_reminder",
] as const;

export function isDraftBoundApprovalType(approvalType: string): approvalType is DraftKind {
  return (DRAFT_BOUND_APPROVAL_TYPES as readonly string[]).includes(approvalType);
}

/**
 * Mirrors Migration 0005 Revision 3 RLS & trigger policy:
 * - BLOCKED risk drafts can NEVER be approved by any role.
 * - SUPER_ADMIN / ADMIN can decide all approval types.
 * - CONSULTANT can decide ONLY 'outbound_reply' with risk_level in ('low', 'medium').
 * - RECRUITER / DOCUMENT_STAFF / VIEWER cannot decide approvals.
 */
export function canRoleDecideApproval(params: {
  role: AppRole;
  approvalType: string;
  riskLevel?: RiskLevel | null;
  decision: "approved" | "rejected";
}): { allowed: boolean; reason?: string } {
  const { role, approvalType, riskLevel, decision } = params;

  if (decision === "approved" && riskLevel === "blocked") {
    return {
      allowed: false,
      reason: "Bản nháp có risk_level = blocked bị cấm phê duyệt ở cả tầng ứng dụng và DB.",
    };
  }

  if (role === "SUPER_ADMIN" || role === "ADMIN") {
    return { allowed: true };
  }

  if (role === "CONSULTANT") {
    if (approvalType !== "outbound_reply") {
      return {
        allowed: false,
        reason: `Vai trò CONSULTANT chỉ được duyệt loại outbound_reply (không được duyệt ${approvalType}).`,
      };
    }
    if (riskLevel && riskLevel !== "low" && riskLevel !== "medium") {
      return {
        allowed: false,
        reason: `Bản nháp mức rủi ro ${riskLevel} bắt buộc do ADMIN hoặc SUPER_ADMIN phê duyệt.`,
      };
    }
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: `Vai trò ${role} không có quyền phê duyệt hoặc từ chối yêu cầu.`,
  };
}

export interface DeliveryVerificationInput {
  approval: {
    id: string;
    status: string;
    approval_type: string;
    draft_revision_id: string | null;
    content_sha256: string | null;
    decided_by: string | null;
    invalidated_at: string | null;
    expires_at: string | null;
  };
  revision: {
    id: string;
    draft_kind: DraftKind;
    target_language: string;
    draft_content: string;
    suggested_payload?: Record<string, unknown> | null;
    content_sha256: string;
    risk_level: RiskLevel;
  };
  outboundContent: string;
  outboundLanguage: string;
  now?: Date;
}

export type DeliveryGateResult =
  | { ok: true; verifiedContentSha256: string }
  | { ok: false; httpStatus: 403 | 409; code: string; message: string };

/**
 * Independent application-layer Delivery Gate mirroring PostgreSQL
 * public.enforce_delivery_approval_gate() (defense-in-depth).
 */
export function verifyApprovalForDelivery(
  input: DeliveryVerificationInput
): DeliveryGateResult {
  const { approval, revision, outboundContent, outboundLanguage } = input;
  const now = input.now ?? new Date();

  if (approval.status === "invalidated" || approval.invalidated_at) {
    return {
      ok: false,
      httpStatus: 409,
      code: "APPROVAL_INVALIDATED",
      message: "Phê duyệt đã bị vô hiệu hóa do nội dung bị chỉnh sửa sau khi duyệt. Cần duyệt lại phiên bản mới.",
    };
  }

  if (approval.status === "expired" || (approval.expires_at && new Date(approval.expires_at) <= now)) {
    return {
      ok: false,
      httpStatus: 409,
      code: "APPROVAL_EXPIRED",
      message: "Phê duyệt đã hết hạn hiệu lực và không thể gửi đi.",
    };
  }

  if (approval.status !== "approved" || !approval.decided_by) {
    return {
      ok: false,
      httpStatus: 403,
      code: "APPROVAL_REQUIRED",
      message: `Tin nhắn chưa có phê duyệt hợp lệ (status=${approval.status}).`,
    };
  }

  if (revision.risk_level === "blocked") {
    return {
      ok: false,
      httpStatus: 403,
      code: "BLOCKED_CONTENT",
      message: "Nội dung đang ở mức rủi ro blocked và bị chặn gửi đi.",
    };
  }

  if (approval.draft_revision_id !== revision.id) {
    return {
      ok: false,
      httpStatus: 409,
      code: "REVISION_MISMATCH",
      message: "Approval không khớp với draft_revision_id dự định gửi.",
    };
  }

  const recomputed = computeDraftContentSha256({
    draftKind: revision.draft_kind,
    targetLanguage: revision.target_language,
    draftContent: revision.draft_content,
    suggestedPayload: revision.suggested_payload ?? {},
  });

  if (revision.content_sha256 !== recomputed || approval.content_sha256 !== recomputed) {
    return {
      ok: false,
      httpStatus: 409,
      code: "HASH_MISMATCH",
      message: "Mã băm SHA-256 của bản duyệt không khớp với nội dung revision gốc.",
    };
  }

  if (
    normalizeLanguageTag(outboundLanguage) !== normalizeLanguageTag(revision.target_language) ||
    canonicalizeDraftText(outboundContent) !== canonicalizeDraftText(revision.draft_content)
  ) {
    return {
      ok: false,
      httpStatus: 409,
      code: "CONTENT_TAMPERED",
      message: "Nội dung hoặc ngôn ngữ gửi đi khác với bản nháp đã được phê duyệt.",
    };
  }

  return { ok: true, verifiedContentSha256: recomputed };
}
