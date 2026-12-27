import { NextRequest, NextResponse } from "next/server";
import { AuthError, authErrorToResponse, requireRole } from "@/lib/auth/session";
import { GeminiServiceError } from "@/lib/ai/gemini";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getMarketingVideoStatus } from "@/modules/marketing/service";

export const runtime = "nodejs";
export const maxDuration = 60;

const INTERACTION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/;

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireRole([
      "SUPER_ADMIN",
      "ADMIN",
      "RECRUITER",
      "CONSULTANT",
    ]);

    const rate = checkRateLimit(
      `${ctx.user.id}:marketing:video-status`,
      60,
      60_000
    );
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

    const interactionId =
      request.nextUrl.searchParams.get("interactionId")?.trim() ?? "";

    if (!interactionId || !INTERACTION_ID_PATTERN.test(interactionId)) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "INVALID_INTERACTION_ID",
            message: "Mã tiến trình video (interactionId) không hợp lệ.",
          },
        },
        { status: 400 }
      );
    }

    const status = await getMarketingVideoStatus(interactionId, {
      supabase: ctx.supabase,
      userId: ctx.user.id,
    });

    return NextResponse.json({ ok: true, data: status });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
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
          code: "MARKETING_VIDEO_STATUS_ERROR",
          message: "Không thể kiểm tra trạng thái video.",
        },
      },
      { status: 500 }
    );
  }
}
