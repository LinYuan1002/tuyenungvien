import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  AuthError,
  authErrorToResponse,
  requirePermission,
} from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rateSchema = z.object({
  candidate_id: z.string().trim().min(1),
  conversation_id: z.string().trim().optional().nullable(),
  rating: z.enum(["helpful", "needs_improvement"]),
  comment: z.string().trim().max(500).optional(),
});

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  try {
    const { supabase } = await requirePermission("ai:consult");
    const json = await request.json().catch(() => null);
    const parsed = rateSchema.safeParse(json);

    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: { code: "VALIDATION_ERROR", message: "Dữ liệu đánh giá AI không hợp lệ." },
        },
        { status: 400 }
      );
    }

    const { candidate_id, conversation_id, rating, comment } = parsed.data;
    const isUuidCandidate = UUID_REGEX.test(candidate_id);

    if (isUuidCandidate) {
      const { error } = await supabase.from("activities").insert({
        candidate_id,
        activity_type: "ai_screening",
        title: `Đánh giá câu trả lời AI: ${rating === "helpful" ? "Hữu ích" : "Cần cải thiện"}`,
        description: comment ?? null,
        payload: {
          rating,
          conversation_id: conversation_id ?? null,
        },
      });
      if (error) {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: "PERSISTENCE_FAILED",
              message: "Không thể lưu đánh giá AI vào cơ sở dữ liệu.",
            },
          },
          { status: 500 }
        );
      }
    }

    return NextResponse.json(
      {
        ok: true,
        rating,
        persistence: { saved: isUuidCandidate },
      },
      { status: 200 }
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return authErrorToResponse(error);
    }
    return NextResponse.json(
      { ok: false, error: { code: "UNKNOWN_ERROR", message: "Lỗi lưu đánh giá AI." } },
      { status: 500 }
    );
  }
}
