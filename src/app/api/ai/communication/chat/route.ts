import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  AuthError,
  authErrorToResponse,
  requirePermission,
} from "@/lib/auth/session";
import { GeminiServiceError } from "@/lib/ai/gemini";
import {
  MAX_COMMUNICATION_INPUT_CHARS,
  runCommunicationAgent,
} from "@/lib/ai/communication-agent";
import {
  appendThreadMessage,
  getOrCreateCandidateThread,
} from "@/modules/omnichannel/thread-persistence";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const chatRequestSchema = z.object({
  candidate_id: z.string().trim().min(1, "Cần liên kết hội thoại với một ứng viên"),
  message: z
    .string()
    .trim()
    .min(1, "Tin nhắn không được để trống")
    .max(
      MAX_COMMUNICATION_INPUT_CHARS,
      `Tin nhắn tối đa ${MAX_COMMUNICATION_INPUT_CHARS} ký tự`
    ),
  history: z
    .array(
      z.object({
        role: z.enum(["candidate", "ai", "staff"]),
        content: z.string().max(4000),
      })
    )
    .max(20)
    .optional(),
  human_takeover_active: z.boolean().optional().default(false),
  staff_name: z.string().trim().max(120).optional(),
});

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  try {
    const { supabase: supabaseClient } = await requirePermission("ai:consult");
    const json = await request.json().catch(() => null);
    const parsed = chatRequestSchema.safeParse(json);

    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message:
              parsed.error.issues[0]?.message ?? "Dữ liệu hội thoại không hợp lệ.",
          },
        },
        { status: 400 }
      );
    }

    const { candidate_id, message, history, human_takeover_active, staff_name } =
      parsed.data;
    const isUuid = UUID_REGEX.test(candidate_id);

    let candidateContext: string | undefined;
    let persistedConversationId: string | null = null;
    let persistenceStatus: { saved: boolean; reason?: string } = {
      saved: false,
      reason: isUuid ? undefined : "NON_UUID_TEST_CANDIDATE",
    };

    // Attempt Supabase context lookup if candidate_id is a real UUID (RLS-enforced)
    if (isUuid) {
      const { data: cand, error: candErr } = await supabaseClient
        .from("candidates")
        .select(
          "candidate_code, full_name, nationality, jlpt_level, tokutei_sector, location_status, stage"
        )
        .eq("id", candidate_id)
        .maybeSingle();

      if (!candErr && cand) {
        candidateContext = `Mã: ${cand.candidate_code ?? "N/A"}, Tên: ${cand.full_name}, Quốc tịch: ${cand.nationality}, Tiếng Nhật: ${cand.jlpt_level}, Ngành: ${cand.tokutei_sector}, Cư trú: ${cand.location_status}, Trạng thái: ${cand.stage}`;
      }
    }

    // Mode A: Human staff has taken over the conversation (bypass AI)
    if (human_takeover_active) {
      const sender = staff_name?.trim() || "Nhân viên tuyển dụng";
      if (supabaseClient && isUuid) {
        try {
          const threadId = await getOrCreateCandidateThread(supabaseClient, {
            candidateId: candidate_id,
            channel: "ai_copilot",
          });
          await appendThreadMessage(supabaseClient, {
            conversationId: threadId,
            candidateId: candidate_id,
            direction: "outbound",
            senderType: "staff",
            senderName: sender,
            content: message,
            deliveryStatus: "draft",
            externalMessageId: `human-${randomUUID()}`,
            metadata: { mode: "human_takeover", source: "communication_chat" },
          });
          persistedConversationId = threadId;
          persistenceStatus = { saved: true };
          await supabaseClient.from("activities").insert({
            candidate_id,
            activity_type: "note",
            title: `${sender} tạo nháp phản hồi trong hội thoại`,
            description: message.slice(0, 300),
            payload: { conversation_id: threadId, mode: "human_takeover" },
          });
        } catch {
          persistenceStatus = {
            saved: false,
            reason: "DB_WRITE_FAILED",
          };
        }
      }

      return NextResponse.json(
        {
          ok: true,
          mode: "human_takeover",
          conversationId: persistedConversationId,
          sender,
          reply: message,
          deliveryStatus: persistenceStatus.saved ? "draft" : null,
          persistence: persistenceStatus,
        },
        { status: 200 }
      );
    }

    // Mode B: Candidate message -> Gemini Communication AI
    let threadId: string | null = null;
    let inboundMessageSaved = false;
    if (supabaseClient && isUuid) {
      try {
        threadId = await getOrCreateCandidateThread(supabaseClient, {
          candidateId: candidate_id,
          channel: "ai_copilot",
        });
        await appendThreadMessage(supabaseClient, {
          conversationId: threadId,
          candidateId: candidate_id,
          direction: "inbound",
          senderType: "candidate",
          senderName: "Ứng viên",
          content: message,
          originalLanguage: "und",
          externalMessageId: `candidate-${randomUUID()}`,
          metadata: { source: "communication_chat" },
        });
        inboundMessageSaved = true;
        persistedConversationId = threadId;
      } catch {
        persistenceStatus = { saved: false, reason: "DB_WRITE_FAILED" };
      }
    }

    const aiRun = await runCommunicationAgent({
      message,
      history,
      candidateContext,
    });

    if (supabaseClient && isUuid && threadId) {
      try {
        const savedAi = await appendThreadMessage(supabaseClient, {
          conversationId: threadId,
          candidateId: candidate_id,
          direction: "outbound",
          senderType: "ai_draft",
          senderName: "Communication AI",
          content: aiRun.result.reply,
          deliveryStatus: "draft",
          originalLanguage: aiRun.result.detected_language,
          externalMessageId: `ai-${randomUUID()}`,
          metadata: {
            model: aiRun.model,
            interaction_id: aiRun.interactionId,
            detected_language: aiRun.result.detected_language,
            category: aiRun.result.category,
            needs_human_handoff: aiRun.result.needs_human_handoff,
            handoff_reason: aiRun.result.handoff_reason,
            collected_candidate_info: aiRun.result.collected_candidate_info,
            kb_sources_used: aiRun.result.kb_sources_used,
            total_tokens: aiRun.totalTokens,
            latency_ms: aiRun.latencyMs,
          },
        });

        persistenceStatus = { saved: inboundMessageSaved };
        await supabaseClient.from("activities").insert({
          candidate_id,
          activity_type: "ai_screening",
          title: `AI tư vấn [${aiRun.result.detected_language.toUpperCase()} · ${aiRun.result.category}]`,
          description: aiRun.result.needs_human_handoff
            ? `Cần chuyển nhân viên: ${aiRun.result.handoff_reason ?? "Xác minh thêm"}`
            : aiRun.result.reply.slice(0, 240),
          payload: {
            conversation_id: threadId,
            message_id: savedAi.id,
            model: aiRun.model,
            total_tokens: aiRun.totalTokens,
            needs_human_handoff: aiRun.result.needs_human_handoff,
          },
        });
      } catch {
        persistenceStatus = {
          saved: false,
          reason: "DB_WRITE_FAILED",
        };
      }
    }

    return NextResponse.json(
      {
        ok: true,
        mode: "ai",
        conversationId: persistedConversationId,
        model: aiRun.model,
        latencyMs: aiRun.latencyMs,
        totalTokens: aiRun.totalTokens,
        data: aiRun.result,
        persistence: persistenceStatus,
      },
      { status: 200 }
    );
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
          code: "UNKNOWN_ERROR",
          message:
            error instanceof Error
              ? error.message
              : "Lỗi không xác định khi chạy Communication AI.",
        },
      },
      { status: 500 }
    );
  }
}
