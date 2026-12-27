import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { GeminiServiceError } from "@/lib/ai/gemini";
import { AuthError, authErrorToResponse, requirePermission } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { canonicalizeDraftText, computeDraftContentSha256 } from "@/modules/ai/canonical-hash";
import { evaluateDraftRisk } from "@/modules/ai/risk-guard";
import { normalizeLanguageCode } from "@/modules/multilingual/config";
import { translateMessage } from "@/modules/multilingual/translation-engine";

export const runtime = "nodejs";
export const maxDuration = 60;

const composeSchema = z.object({
  staffReplyVi: z.string().trim().min(1, "Nội dung phản hồi tiếng Việt không được để trống.").max(5000),
  targetLanguage: z.string().trim().min(2).max(16).optional(),
  parentRevisionId: z.string().uuid().optional().nullable(),
});

/**
 * Staff Vietnamese -> Candidate Language 2-way compose endpoint:
 * Translates Vietnamese staff reply into the candidate's preferred language (e.g., id/ja),
 * evaluates Risk Guard, computes Canonical Hash v1, persists a staff draft revision,
 * and creates a pending approval (Approval-First: NEVER sends autonomously).
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requirePermission("conversations:write");
    const rate = checkRateLimit(`${ctx.user.id}:inbox:compose`, 20, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "RATE_LIMITED",
            message: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít giây.",
          },
        },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSeconds) },
        }
      );
    }
    const { id: threadId } = await context.params;
    const body = await request.json().catch(() => null);
    const parsed = composeSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Dữ liệu soạn tin không hợp lệ.",
            details: parsed.error.flatten(),
          },
        },
        { status: 400 }
      );
    }

    // 1. Verify thread access via RLS client
    const { data: thread, error: threadErr } = await ctx.supabase
      .from("conversations")
      .select("id, candidate_id, primary_language")
      .eq("id", threadId)
      .eq("record_kind", "thread")
      .maybeSingle();

    if (threadErr || !thread || !thread.candidate_id) {
      throw new AuthError("FORBIDDEN", "Không tìm thấy hội thoại trong phạm vi quyền của bạn.", 403);
    }

    const targetLanguage = normalizeLanguageCode(
      parsed.data.targetLanguage || (thread.primary_language as string) || "id"
    );

    // 2. Translate Vietnamese staff message -> candidate's language
    const translation = await translateMessage({
      text: parsed.data.staffReplyVi,
      sourceLanguage: "vi",
      targetLanguage,
      contextNote: "Staff recruitment reply translated from Vietnamese to candidate's preferred language.",
    });

    const canonicalDraft = canonicalizeDraftText(translation.translatedText);
    const risk = evaluateDraftRisk({
      candidateMessage: "",
      draftReply: `${canonicalDraft}\n${parsed.data.staffReplyVi}`,
      // Staff-authored drafts have no Knowledge Base chunks attached -> always evaluated honestly.
      kbChunkCount: 0,
      hasStaffEscalationNotice: false,
    });

    const contentSha256 = computeDraftContentSha256({
      draftKind: "outbound_reply",
      targetLanguage,
      draftContent: canonicalDraft,
    });

    // 3. Persist staff revision via server-only service_role (after RLS check above)
    const admin = createSupabaseAdminClient();
    if (!admin) {
      return NextResponse.json(
        { ok: false, error: { code: "SERVER_CONFIG_ERROR", message: "Thiếu service_role trên server." } },
        { status: 500 }
      );
    }

    let parentRevId: string | null = parsed.data.parentRevisionId ?? null;
    let versionNumber = 1;

    if (!parentRevId) {
      // Automatically chain onto any existing undelivered active root for this thread/outbound_reply
      const { data: latestRev } = await admin
        .from("ai_draft_revisions")
        .select("id, version_number")
        .eq("conversation_id", threadId)
        .eq("draft_kind", "outbound_reply")
        .is("trigger_message_id", null)
        .order("version_number", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (latestRev) {
        const { data: activeAppr } = await admin
          .from("approvals")
          .select("id")
          .eq("draft_revision_id", latestRev.id)
          .in("status", ["pending", "approved"])
          .is("invalidated_at", null)
          .maybeSingle();

        if (activeAppr) {
          // Never chain a brand-new message onto a revision that was already delivered.
          const { data: deliveredLog } = await admin
            .from("message_delivery_logs")
            .select("id")
            .eq("draft_revision_id", latestRev.id)
            .limit(1)
            .maybeSingle();

          if (!deliveredLog) {
            parentRevId = latestRev.id as string;
            versionNumber = Number(latestRev.version_number) + 1;
          }
        }
      }
    } else {
      // Defense-in-depth: parentRevisionId must belong to the same thread (same conversation)
      const { data: pRow } = await admin
        .from("ai_draft_revisions")
        .select("conversation_id, version_number")
        .eq("id", parentRevId)
        .maybeSingle();
      if (!pRow || pRow.conversation_id !== threadId) {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: "INVALID_PARENT_REVISION",
              message: "Phiên bản nháp gốc không thuộc hội thoại này.",
            },
          },
          { status: 400 }
        );
      }
      versionNumber = Number(pRow.version_number) + 1;
    }

    const { data: revRow, error: revErr } = await admin
      .from("ai_draft_revisions")
      .insert({
        conversation_id: threadId,
        candidate_id: thread.candidate_id,
        draft_kind: "outbound_reply",
        version_number: versionNumber,
        parent_revision_id: parentRevId,
        target_language: targetLanguage,
        draft_content: canonicalDraft,
        staff_translation_vi: canonicalizeDraftText(parsed.data.staffReplyVi),
        suggested_payload: {},
        content_sha256: contentSha256,
        risk_level: risk.riskLevel,
        risk_flags: risk.flags,
        kb_chunk_ids: [],
        created_by_type: "staff",
        created_by_profile_id: ctx.profile.id,
      })
      .select("id, version_number, content_sha256")
      .single();

    if (revErr || !revRow) {
      return NextResponse.json(
        { ok: false, error: { code: "COMPOSE_REVISION_FAILED", message: "Không thể lưu bản dịch nháp." } },
        { status: 409 }
      );
    }

    let approvalId: string | null = null;
    if (!risk.isBlocked) {
      const { data: apprRow, error: apprErr } = await ctx.supabase
        .from("approvals")
        .insert({
          entity_type: "ai_draft",
          entity_id: revRow.id,
          candidate_id: thread.candidate_id,
          approval_type: "outbound_reply",
          status: "pending",
          draft_revision_id: revRow.id,
          content_sha256: revRow.content_sha256,
          requested_by: ctx.profile.id,
          request_notes: `Nhân sự soạn tiếng Việt -> dịch sang ${targetLanguage.toUpperCase()}`,
        })
        .select("id")
        .single();

      if (apprErr || !apprRow) {
        return NextResponse.json(
          { ok: false, error: { code: "APPROVAL_CREATE_FAILED", message: "Không thể tạo yêu cầu duyệt." } },
          { status: 500 }
        );
      }
      approvalId = apprRow.id as string;
    }

    return NextResponse.json({
      ok: true,
      data: {
        draftRevisionId: revRow.id,
        versionNumber: revRow.version_number,
        targetLanguage,
        translatedDraft: canonicalDraft,
        staffReplyVi: parsed.data.staffReplyVi,
        contentSha256: revRow.content_sha256,
        risk,
        approvalId,
        approvalRequired: true,
        autonomousSendAllowed: false,
      },
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    if (error instanceof GeminiServiceError) {
      return NextResponse.json(
        { ok: false, error: { code: error.code, message: error.message, hint: error.hint } },
        { status: error.httpStatus }
      );
    }
    return NextResponse.json(
      { ok: false, error: { code: "COMPOSE_ERROR", message: "Không thể dịch và tạo bản nháp phản hồi." } },
      { status: 500 }
    );
  }
}
