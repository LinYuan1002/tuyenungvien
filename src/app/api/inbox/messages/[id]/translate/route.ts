import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { GeminiServiceError } from "@/lib/ai/gemini";
import { AuthError, authErrorToResponse, requirePermission } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  MessageTranslationError,
  translateInboxMessage,
} from "@/modules/multilingual/message-translation";

export const runtime = "nodejs";
export const maxDuration = 60;

const bodySchema = z.object({
  targetLanguage: z.enum(["vi", "id", "ja", "en", "my", "ne"]).optional().default("vi"),
  force: z.boolean().optional().default(false),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requirePermission("conversations:write");
    const { id } = await context.params;

    const idCheck = z.string().uuid("ID tin nhắn không hợp lệ.").safeParse(id);
    if (!idCheck.success) {
      return NextResponse.json(
        {
          ok: false,
          error: { code: "INVALID_ID", message: "ID tin nhắn không hợp lệ." },
        },
        { status: 400 }
      );
    }

    const rate = checkRateLimit(`${ctx.user.id}:inbox:message-translate`, 60, 60_000);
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

    const rawBody = await request.json().catch(() => ({}));
    const parsed = bodySchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Yêu cầu dịch tin nhắn không hợp lệ.",
          },
        },
        { status: 400 }
      );
    }

    const result = await translateInboxMessage({
      ctx,
      messageId: idCheck.data,
      targetLanguage: parsed.data.targetLanguage,
      force: parsed.data.force,
    });

    return NextResponse.json({ ok: true, data: result });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    if (error instanceof MessageTranslationError) {
      return NextResponse.json(
        { ok: false, error: { code: error.code, message: error.message } },
        { status: error.httpStatus }
      );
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
          code: "MESSAGE_TRANSLATION_ERROR",
          message: "Không thể dịch tin nhắn bằng AI lúc này.",
        },
      },
      { status: 500 }
    );
  }
}
