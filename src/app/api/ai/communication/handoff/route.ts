import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  AuthError,
  authErrorToResponse,
  requirePermission,
} from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  appendThreadMessage,
  getOrCreateCandidateThread,
} from "@/modules/omnichannel/thread-persistence";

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
    const ctx = await requirePermission("ai:consult");
    const supabase = ctx.supabase;
    const rate = checkRateLimit(`${ctx.user.id}:ai:communication-handoff`, 30, 60_000);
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
    const isUuidCandidate = UUID_REGEX.test(candidate_id);
    if (isUuidCandidate) {
      try {
        const conversationId = await getOrCreateCandidateThread(supabase, {
          candidateId: candidate_id,
          channel: "ai_copilot",
        });
        const message = await appendThreadMessage(supabase, {
          conversationId,
          candidateId: candidate_id,
          direction: "system",
          senderType: "system",
          senderName: staff_name,
          content: labelMap[action],
          contentType: "system",
          externalMessageId: `handoff-${action}-${randomUUID()}`,
          metadata: { event: action, reason: reason ?? null },
        });
        const { error: threadError } = await supabase
          .from("conversations")
          .update({
            thread_status:
              action === "takeover"
                ? "human_takeover"
                : action === "handoff"
                  ? "pending_approval"
                  : "open",
            human_takeover_active: action === "takeover",
            last_message_at: message.created_at,
          })
          .eq("id", conversationId)
          .eq("record_kind", "thread");

        if (threadError) throw threadError;
        saved = true;
        await supabase.from("activities").insert({
          candidate_id,
          activity_type: "note",
          title: labelMap[action],
          description: reason ?? null,
          payload: { event: action, staff_name, conversation_id: conversationId, message_id: message.id },
        });
      } catch {
        saved = false;
      }
    }

    if (isUuidCandidate && !saved) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "PERSISTENCE_FAILED",
            message: "Không thể cập nhật trạng thái chuyển tiếp hội thoại.",
          },
        },
        { status: 500 }
      );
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
