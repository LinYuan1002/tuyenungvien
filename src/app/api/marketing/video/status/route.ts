import { NextRequest, NextResponse } from "next/server";
import { AuthError, authErrorToResponse, requireRole } from "@/lib/auth/session";
import { GeminiServiceError } from "@/lib/ai/gemini";
import { getMarketingVideoStatus } from "@/modules/marketing/service";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const ctx = await requireRole([
      "SUPER_ADMIN",
      "ADMIN",
      "RECRUITER",
      "CONSULTANT",
    ]);

    const interactionId =
      request.nextUrl.searchParams.get("interactionId")?.trim() ?? "";

    if (!interactionId) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "MISSING_INTERACTION_ID",
            message: "Thiếu mã tiến trình video (interactionId).",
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
