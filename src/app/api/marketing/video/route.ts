import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requireRole } from "@/lib/auth/session";
import { GeminiServiceError } from "@/lib/ai/gemini";
import { startMarketingVideo } from "@/modules/marketing/service";

export const runtime = "nodejs";
export const maxDuration = 60;

const videoRequestSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(10, "Mô tả video cần ít nhất 10 ký tự.")
    .max(1500, "Mô tả video tối đa 1500 ký tự."),
  aspectRatio: z.enum(["9:16", "16:9"]).default("9:16"),
  durationSeconds: z.coerce.number().int().min(3).max(15).default(8),
});

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole([
      "SUPER_ADMIN",
      "ADMIN",
      "RECRUITER",
      "CONSULTANT",
    ]);

    const body = await request.json().catch(() => null);
    const parsed = videoRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message:
              parsed.error.issues[0]?.message ??
              "Dữ liệu tạo video không hợp lệ.",
          },
        },
        { status: 400 }
      );
    }

    const started = await startMarketingVideo(parsed.data, {
      supabase: ctx.supabase,
      userId: ctx.user.id,
    });
    return NextResponse.json({ ok: true, data: started }, { status: 202 });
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
          code: "MARKETING_VIDEO_START_ERROR",
          message: "Không thể khởi chạy tạo video bằng Gemini Omni API.",
        },
      },
      { status: 500 }
    );
  }
}
