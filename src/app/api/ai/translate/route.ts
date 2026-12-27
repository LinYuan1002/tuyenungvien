import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { GeminiServiceError } from "@/lib/ai/gemini";
import { AuthError, authErrorToResponse, requirePermission } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { translateMessage } from "@/modules/multilingual/translation-engine";

export const runtime = "nodejs";
export const maxDuration = 60;

const translateSchema = z.object({
  text: z.string().trim().min(1, "Nội dung cần dịch không được để trống.").max(5000),
  sourceLanguage: z.string().trim().max(16).optional().nullable(),
  targetLanguage: z.string().trim().min(2).max(16),
  contextNote: z.string().trim().max(500).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const ctx = await requirePermission("ai:consult");

    const rate = checkRateLimit(`${ctx.user.id}:ai:translate`, 30, 60_000);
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

    const body = await request.json().catch(() => null);
    const parsed = translateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Dữ liệu yêu cầu dịch không hợp lệ.",
            details: parsed.error.flatten(),
          },
        },
        { status: 400 }
      );
    }

    const result = await translateMessage(parsed.data);
    return NextResponse.json({ ok: true, data: result });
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
          code: "TRANSLATION_FAILED",
          message: "Không thể xử lý yêu cầu dịch thuật lúc này.",
        },
      },
      { status: 500 }
    );
  }
}
