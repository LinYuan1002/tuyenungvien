import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  AuthError,
  authErrorToResponse,
  requirePermission,
} from "@/lib/auth/session";
import { GeminiServiceError } from "@/lib/ai/gemini";
import {
  CommunicationKnowledgeBaseError,
  MAX_COMMUNICATION_INPUT_CHARS,
  runCommunicationAgent,
  type ChatHistoryTurn,
} from "@/lib/ai/communication-agent";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  appendThreadMessage,
  getOrCreateCandidateThread,
} from "@/modules/omnichannel/thread-persistence";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const chatRequestSchema = z.object({
  candidate_id: z
    .string()
    .trim()
    .min(1, "Cần liên kết hội thoại với một ứng viên"),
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
const HISTORY_FETCH_LIMIT = 8;

interface CandidateAiThreadState {
  id: string;
  human_takeover_active: boolean;
  thread_status: string | null;
}

async function loadAiThreadState(
  supabase: SupabaseClient,
  candidateId: string
): Promise<CandidateAiThreadState | null> {
  const { data: channel } = await supabase
    .from("communication_channels")
    .select("id")
    .eq("code", "ai_copilot")
    .maybeSingle();
  if (!channel) return null;

  const { data: thread } = await supabase
    .from("conversations")
    .select("id, human_takeover_active, thread_status")
    .eq("record_kind", "thread")
    .eq("candidate_id", candidateId)
    .eq("channel_id", channel.id)
    .eq("channel", "ai_copilot")
    .is("external_thread_id", null)
    .limit(1)
    .maybeSingle();

  if (!thread) return null;
  return {
    id: thread.id as string,
    human_takeover_active: thread.human_takeover_active === true,
    thread_status: (thread.thread_status as string | null) ?? null,
  };
}

async function loadServerThreadHistory(
  supabase: SupabaseClient,
  threadId: string
): Promise<ChatHistoryTurn[]> {
  const { data } = await supabase
    .from("messages")
    .select("sender_type, original_content, created_at")
    .eq("conversation_id", threadId)
    .order("created_at", { ascending: false })
    .limit(HISTORY_FETCH_LIMIT);

  const rows = [...(data ?? [])].reverse();
  const turns: ChatHistoryTurn[] = [];
  for (const row of rows) {
    const senderType = row.sender_type as string;
    const role: ChatHistoryTurn["role"] | null =
      senderType === "candidate"
        ? "candidate"
        : senderType === "staff"
          ? "staff"
          : senderType === "ai_draft"
            ? "ai"
            : null;
    if (!role) continue;
    const content = String(row.original_content ?? "").slice(0, 1500);
    if (!content) continue;
    turns.push({ role, content });
  }
  return turns;
}

export async function POST(request: NextRequest) {
  try {
    const ctx = await requirePermission("ai:consult");
    const supabaseClient = ctx.supabase;

    const rate = checkRateLimit(
      `${ctx.user.id}:ai:communication-chat`,
      30,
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

    const {
      candidate_id,
      message,
      history: clientHistory,
      human_takeover_active,
      staff_name,
    } = parsed.data;
    const isUuid = UUID_REGEX.test(candidate_id);

    let candidateContext: string | undefined;
    let candidateSector: string | null = null;
    let persistedConversationId: string | null = null;
    let persistenceStatus: { saved: boolean; reason?: string } = {
      saved: false,
      reason: isUuid ? undefined : "NON_UUID_TEST_CANDIDATE",
    };

    let threadState: CandidateAiThreadState | null = null;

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
        candidateSector =
          typeof cand.tokutei_sector === "string" && cand.tokutei_sector.trim()
            ? cand.tokutei_sector.trim()
            : null;
        candidateContext = `Mã: ${cand.candidate_code ?? "N/A"}, Tên: ${cand.full_name}, Quốc tịch: ${cand.nationality}, Tiếng Nhật: ${cand.jlpt_level}, Ngành: ${cand.tokutei_sector}, Cư trú: ${cand.location_status}, Trạng thái: ${cand.stage}`;
      }

      try {
        threadState = await loadAiThreadState(supabaseClient, candidate_id);
      } catch {
        threadState = null;
      }
    }

    // Server-side conversation state is authoritative: a thread in human_takeover
    // can never be answered by AI just because the client sent false.
    const serverTakeover =
      threadState?.human_takeover_active === true ||
      threadState?.thread_status === "human_takeover";
    const effectiveHumanTakeover = human_takeover_active || serverTakeover;

    // Mode A: Human staff has taken over the conversation (bypass AI)
    if (effectiveHumanTakeover) {
      // Server-enforced takeover (thread marked human_takeover in DB) but client
      // still in candidate mode: never call AI. Log the inbound message and tell
      // the client to resume/handoff explicitly.
      if (!human_takeover_active) {
        if (isUuid && threadState) {
          try {
            await appendThreadMessage(supabaseClient, {
              conversationId: threadState.id,
              candidateId: candidate_id,
              direction: "inbound",
              senderType: "candidate",
              senderName: "Ứng viên",
              content: message,
              originalLanguage: "und",
              externalMessageId: `candidate-${randomUUID()}`,
              metadata: { source: "communication_chat", suppressed_by_takeover: true },
            });
            persistedConversationId = threadState.id;
          } catch {
            // Best-effort logging of the suppressed inbound message.
          }
        }
        return NextResponse.json(
          {
            ok: false,
            mode: "human_takeover",
            conversationId: persistedConversationId,
            error: {
              code: "HUMAN_TAKEOVER_ACTIVE",
              message:
                "Hội thoại đang do nhân viên phụ trách. AI tạm dừng trả lời cho đến khi bàn giao lại.",
            },
          },
          { status: 409 }
        );
      }

      const sender = staff_name?.trim() || "Nhân viên tuyển dụng";
      if (isUuid && threadState) {
        persistedConversationId = threadState.id;
        try {
          await appendThreadMessage(supabaseClient, {
            conversationId: threadState.id,
            candidateId: candidate_id,
            direction: "outbound",
            senderType: "staff",
            senderName: sender,
            content: message,
            deliveryStatus: "draft",
            externalMessageId: `human-${randomUUID()}`,
            metadata: { mode: "human_takeover", source: "communication_chat" },
          });
          await supabaseClient
            .from("conversations")
            .update({
              human_takeover_active: true,
              thread_status: "human_takeover",
            })
            .eq("id", threadState.id)
            .eq("record_kind", "thread");
          persistenceStatus = { saved: true };
          await supabaseClient.from("activities").insert({
            candidate_id,
            activity_type: "note",
            title: `${sender} tạo nháp phản hồi trong hội thoại`,
            description: message.slice(0, 300),
            payload: {
              conversation_id: threadState.id,
              mode: "human_takeover",
            },
          });
        } catch {
          persistenceStatus = { saved: false, reason: "DB_WRITE_FAILED" };
        }
      } else if (isUuid) {
        try {
          const threadId = await getOrCreateCandidateThread(supabaseClient, {
            candidateId: candidate_id,
            channel: "ai_copilot",
          });
          persistedConversationId = threadId;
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
          await supabaseClient
            .from("conversations")
            .update({
              human_takeover_active: true,
              thread_status: "human_takeover",
            })
            .eq("id", threadId)
            .eq("record_kind", "thread");
          persistenceStatus = { saved: true };
        } catch {
          persistenceStatus = { saved: false, reason: "DB_WRITE_FAILED" };
        }
      }

      if (isUuid && !persistenceStatus.saved) {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: "PERSISTENCE_FAILED",
              message:
                "Không thể lưu hội thoại vào cơ sở dữ liệu. Vui lòng thử lại.",
            },
          },
          { status: 500 }
        );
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
    let serverHistory: ChatHistoryTurn[] = [];

    if (isUuid) {
      try {
        if (threadState?.id) {
          threadId = threadState.id;
          serverHistory = await loadServerThreadHistory(
            supabaseClient,
            threadId
          ).catch(() => []);
        } else {
          threadId = await getOrCreateCandidateThread(supabaseClient, {
            candidateId: candidate_id,
            channel: "ai_copilot",
          });
        }
      } catch {
        persistenceStatus = { saved: false, reason: "DB_WRITE_FAILED" };
      }

      if (threadId) {
        try {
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

      if (!inboundMessageSaved) {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: "PERSISTENCE_FAILED",
              message:
                "Không thể lưu hội thoại vào cơ sở dữ liệu. Vui lòng thử lại.",
            },
          },
          { status: 500 }
        );
      }
    }

    // Prefer authoritative server-side history; only fall back to bounded
    // client history for non-persisted (test) candidates.
    const effectiveHistory: ChatHistoryTurn[] =
      serverHistory.length > 0
        ? serverHistory
        : (clientHistory ?? []).slice(-HISTORY_FETCH_LIMIT);

    const aiRun = await runCommunicationAgent({
      message,
      history: effectiveHistory,
      candidateContext,
      supabase: supabaseClient,
      tokuteiSector: candidateSector,
    });

    if (isUuid && threadId && inboundMessageSaved) {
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
            risk_level: aiRun.risk.riskLevel,
            risk_flags: aiRun.risk.flags.map((flag) => flag.category),
            total_tokens: aiRun.totalTokens,
            latency_ms: aiRun.latencyMs,
          },
        });

        persistenceStatus = { saved: true };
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
            risk_level: aiRun.risk.riskLevel,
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

    if (isUuid && !persistenceStatus.saved) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "PERSISTENCE_FAILED",
            message:
              "Không thể lưu phản hồi AI vào cơ sở dữ liệu. Vui lòng thử lại.",
          },
        },
        { status: 500 }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        mode: "ai",
        conversationId: persistedConversationId,
        model: aiRun.model,
        latencyMs: aiRun.latencyMs,
        totalTokens: aiRun.totalTokens,
        riskLevel: aiRun.risk.riskLevel,
        knowledgeSource: aiRun.knowledgeSource,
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
    if (error instanceof CommunicationKnowledgeBaseError) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "KNOWLEDGE_BASE_UNAVAILABLE",
            message: error.message,
          },
        },
        { status: 503 }
      );
    }

    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "UNKNOWN_ERROR",
          message: "Lỗi không xác định khi chạy Communication AI.",
        },
      },
      { status: 500 }
    );
  }
}
