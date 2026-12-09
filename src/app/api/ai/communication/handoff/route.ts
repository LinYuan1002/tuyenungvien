import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  AuthError,
  authErrorToResponse,
  requirePermission,
} from "@/lib/auth/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handoffSchema = z.object({
  candidate_id: z.string().trim().min(1),
  action: z.enum(["handoff", "takeover", "resume_ai"]),
  staff_name: z.string().trim().max(120).optional().default("Nhân viên tuyển dụng"),
  reason: z.string().trim().max(500).optional(),
});

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  try {
    const { supabase } = await requirePermission("ai:consult");
    const json = await request.json().catch(() => null);
    const parsed = handoffSchema.safeParse(json);

    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: { code: "VALIDATION_ERROR", message: "Yêu cầu chuyển tiếp không hợp lệ." },
        },
        { status: 400 }
      );
    }

    const { candidate_id, action, staff_name, reason } = parsed.data;
    const labelMap = {
      handoff: `Đã chuyển hội thoại cho nhân viên phụ trách${reason ? `: ${reason}` : ""}`,
      takeover: `${staff_name} đã tiếp quản hội thoại (AI tạm dừng trả lời tự động)`,
      resume_ai: `${staff_name} đã bàn giao lại hội thoại cho Communication AI`,
    };

    let saved = false;
    if (UUID_REGEX.test(candidate_id)) {
      const { error } = await supabase.from("conversations").insert({
        candidate_id,
        channel: "internal",
        direction: "system",
        sender_name: staff_name,
        content: labelMap[action],
        metadata: { event: action, reason: reason ?? null },
      });

      if (!error) {
        saved = true;
        await supabase.from("activities").insert({
          candidate_id,
          activity_type: "note",
          title: labelMap[action],
          description: reason ?? null,
          payload: { event: action, staff_name },
        });
      }
    }

    return NextResponse.json(
      {
        ok: true,
        action,
        systemMessage: labelMap[action],
        persistence: { saved },
      },
      { status: 200 }
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return authErrorToResponse(error);
    }
    return NextResponse.json(
      { ok: false, error: { code: "UNKNOWN_ERROR", message: "Lỗi xử lý chuyển tiếp hội thoại." } },
      { status: 500 }
    );
  }
}
