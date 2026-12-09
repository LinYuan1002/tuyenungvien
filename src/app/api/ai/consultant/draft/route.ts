import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { GeminiServiceError } from "@/lib/ai/gemini";
import { AuthError, authErrorToResponse, requirePermission } from "@/lib/auth/session";
import { persistConsultationDraft } from "@/modules/ai/draft-persistence";
import { runRecruitmentConsultant } from "@/modules/ai/orchestrator";

export const runtime = "nodejs";
export const maxDuration = 60;

const consultDraftSchema = z.object({
  candidateMessage: z.string().trim().min(1, "Tin nhắn ứng viên không được để trống.").max(5000),
  candidateLanguageHint: z.string().trim().max(16).optional().nullable(),
  preferredReplyLanguage: z.string().trim().max(16).optional().nullable(),
  tokuteiSector: z.string().trim().max(120).optional().nullable(),
  draftKind: z.enum(["outbound_reply", "profile_update", "followup_reminder"]).optional(),
  candidateContext: z
    .object({
      fullName: z.string().max(160).optional().nullable(),
      nationality: z.string().max(80).optional().nullable(),
      jlptLevel: z.string().max(32).optional().nullable(),
      locationStatus: z.string().max(40).optional().nullable(),
      stage: z.string().max(40).optional().nullable(),
    })
    .optional(),
  recentHistory: z
    .array(
      z.object({
        role: z.enum(["candidate", "staff"]),
        content: z.string().max(2000),
      })
    )
    .max(10)
    .optional(),
  persistDraft: z.boolean().optional().default(false),
  conversationId: z.string().uuid().optional(),
  candidateId: z.string().uuid().optional(),
  triggerMessageId: z.string().uuid().optional().nullable(),
  parentRevisionId: z.string().uuid().optional().nullable(),
});

export async function POST(request: NextRequest) {
  try {
    const ctx = await requirePermission("ai:consult");

    const body = await request.json().catch(() => null);
    const parsed = consultDraftSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Dữ liệu yêu cầu tư vấn AI không hợp lệ.",
            details: parsed.error.flatten(),
          },
        },
        { status: 400 }
      );
    }

    const input = parsed.data;
    if (input.persistDraft && (!input.conversationId || !input.candidateId)) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Cần cung cấp conversationId và candidateId khi persistDraft = true.",
          },
        },
        { status: 400 }
      );
    }

    const consultation = await runRecruitmentConsultant(ctx.supabase, {
      candidateMessage: input.candidateMessage,
      candidateLanguageHint: input.candidateLanguageHint,
      preferredReplyLanguage: input.preferredReplyLanguage,
      tokuteiSector: input.tokuteiSector,
      candidateContext: input.candidateContext,
      recentHistory: input.recentHistory,
      draftKind: input.draftKind,
      staffUserId: ctx.user.id,
    });

    const persisted =
      input.persistDraft && input.conversationId && input.candidateId
        ? await persistConsultationDraft({
            ctx,
            conversationId: input.conversationId,
            candidateId: input.candidateId,
            triggerMessageId: input.triggerMessageId,
            parentRevisionId: input.parentRevisionId,
            consultation,
          })
        : null;

    return NextResponse.json({
      ok: true,
      data: {
        consultation,
        persisted,
      },
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return authErrorToResponse(error);
    }
    if (error instanceof GeminiServiceError) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: error.code,
            message: error.message,
            hint: error.hint,
          },
        },
        { status: error.httpStatus }
      );
    }
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "CONSULTANT_DRAFT_FAILED",
          message:
            error instanceof Error
              ? error.message
              : "Không thể tạo bản nháp tư vấn AI lúc này.",
        },
      },
      { status: 500 }
    );
  }
}
