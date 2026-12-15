import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requireRole } from "@/lib/auth/session";
import { GeminiServiceError } from "@/lib/ai/gemini";
import { generateMarketingImage } from "@/modules/marketing/service";

export const runtime = "nodejs";
export const maxDuration = 60;

const imageRequestSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(10, "Mô tả ảnh cần ít nhất 10 ký tự.")
    .max(1500, "Mô tả ảnh tối đa 1500 ký tự."),
  aspectRatio: z.enum(["1:1", "4:5", "9:16", "16:9"]).default("1:1"),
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
    const parsed = imageRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message:
              parsed.error.issues[0]?.message ?? "Dữ liệu tạo ảnh không hợp lệ.",
          },
        },
        { status: 400 }
      );
    }

    const result = await generateMarketingImage(parsed.data, {
      supabase: ctx.supabase,
      userId: ctx.user.id,
    });
    return NextResponse.json({ ok: true, data: result });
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
          code: "MARKETING_IMAGE_ERROR",
          message: "Không thể tạo ảnh Marketing từ Gemini API.",
        },
      },
      { status: 500 }
    );
  }
}
