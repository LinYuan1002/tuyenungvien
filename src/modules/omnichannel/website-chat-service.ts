import "server-only";
import { randomUUID } from "node:crypto";
import type { AuthenticatedContext } from "@/lib/auth/session";
import { AuthError } from "@/lib/auth/session";
import { persistConsultationDraft } from "@/modules/ai/draft-persistence";
import { runRecruitmentConsultant } from "@/modules/ai/orchestrator";
import { STAFF_REVIEW_LANGUAGE } from "@/modules/multilingual/config";
import { translateMessage } from "@/modules/multilingual/translation-engine";

export interface WebsiteChatInboundInput {
  candidateId: string;
  messageContent: string;
  senderName?: string | null;
  externalThreadId?: string | null;
  externalMessageId?: string | null;
  candidateLanguageHint?: string | null;
  generateAiDraft?: boolean;
}

/**
 * Website Chat (First Channel) Inbound Pipeline:
 * 1. Verifies candidate scope via user's RLS client (ctx.supabase)
 * 2. Resolves or creates a v2 thread in public.conversations (linked to website_chat)
 * 3. Translates inbound candidate message -> Vietnamese (vi) for staff review
 * 4. Stores original message in public.messages + translation in public.message_translations
 * 5. Updates candidate_communication_profiles with detected preferred language
 * 6. Optionally generates an AI draft revision + pending approval (NEVER sends autonomously)
 */
export async function ingestWebsiteChatInbound(
  ctx: AuthenticatedContext,
  input: WebsiteChatInboundInput
) {
  const cleanContent = input.messageContent.trim();
  const threadKey = (input.externalThreadId?.trim() || "website-chat-default").slice(0, 120);

  // 1. Verify candidate exists & caller has RLS access
  const { data: candidate, error: candErr } = await ctx.supabase
    .from("candidates")
    .select("id, full_name, nationality, jlpt_level, tokutei_sector, location_status, stage")
    .eq("id", input.candidateId)
    .maybeSingle();

  if (candErr || !candidate) {
    throw new AuthError(
      "FORBIDDEN",
      "Không tìm thấy ứng viên hoặc bạn không có quyền truy cập ứng viên này.",
      403
    );
  }

  // 2. Resolve website_chat channel_id
  const { data: channelRow, error: chErr } = await ctx.supabase
    .from("communication_channels")
    .select("id, code, is_enabled")
    .eq("code", "website_chat")
    .single();

  if (chErr || !channelRow || !channelRow.is_enabled) {
    throw new Error("Kênh website_chat chưa sẵn sàng trong communication_channels.");
  }

  // 3. Translate inbound message -> Vietnamese for staff review
  const inboundTranslation = await translateMessage({
    text: cleanContent,
    sourceLanguage: input.candidateLanguageHint ?? undefined,
    targetLanguage: STAFF_REVIEW_LANGUAGE,
    contextNote: "Inbound website_chat message from Tokutei Ginou candidate.",
  });

  // 4. Find or create thread conversation (Stage A: legacy channel='internal', channel_id=website_chat)
  const { data: existingThread } = await ctx.supabase
    .from("conversations")
    .select("id")
    .eq("record_kind", "thread")
    .eq("candidate_id", candidate.id)
    .eq("channel", "internal")
    .eq("external_thread_id", threadKey)
    .maybeSingle();

  let conversationId = existingThread?.id as string | undefined;

  if (!conversationId) {
    const { data: createdThread, error: threadErr } = await ctx.supabase
      .from("conversations")
      .insert({
        candidate_id: candidate.id,
        channel: "internal",
        channel_id: channelRow.id,
        external_thread_id: threadKey,
        direction: "system",
        sender_name: "website_chat_hub",
        content: "[THREAD_HEADER_V2]",
        record_kind: "thread",
        thread_status: "open",
        primary_language: inboundTranslation.detectedLanguage,
        last_message_at: new Date().toISOString(),
        metadata: { channel_code: "website_chat" },
      })
      .select("id")
      .single();

    if (threadErr || !createdThread) {
      throw new Error(`Không thể khởi tạo hội thoại website_chat: ${threadErr?.message ?? "unknown"}`);
    }
    conversationId = createdThread.id as string;

    await ctx.supabase.from("conversation_participants").insert({
      conversation_id: conversationId,
      participant_type: "candidate",
      candidate_id: candidate.id,
    });
  } else {
    await ctx.supabase
      .from("conversations")
      .update({
        primary_language: inboundTranslation.detectedLanguage,
        last_message_at: new Date().toISOString(),
      })
      .eq("id", conversationId);
  }

  // 5. Persist original inbound message (immutable)
  const { data: messageRow, error: msgErr } = await ctx.supabase
    .from("messages")
    .insert({
      conversation_id: conversationId,
      candidate_id: candidate.id,
      direction: "inbound",
      sender_type: "candidate",
      sender_name: input.senderName?.trim() || (candidate.full_name as string),
      external_message_id: input.externalMessageId?.trim() || `webin_${randomUUID()}`,
      original_content: cleanContent,
      original_language: inboundTranslation.detectedLanguage,
      content_type: "text",
      delivery_status: "received",
      metadata: { channel_code: "website_chat" },
    })
    .select("id, created_at")
    .single();

  if (msgErr || !messageRow) {
    throw new Error(`Không thể lưu tin nhắn ứng viên: ${msgErr?.message ?? "unknown"}`);
  }

  // 6. Store Vietnamese translation for staff review
  await ctx.supabase.from("message_translations").insert({
    message_id: messageRow.id,
    source_language: inboundTranslation.detectedLanguage,
    target_language: STAFF_REVIEW_LANGUAGE,
    translated_content: inboundTranslation.translatedText,
    translator_type: "ai",
    model_used: inboundTranslation.modelUsed,
    glossary_applied: inboundTranslation.glossaryApplied,
    created_by: ctx.profile.id,
  });

  // 7. Upsert candidate communication profile
  await ctx.supabase.from("candidate_communication_profiles").upsert(
    {
      candidate_id: candidate.id,
      preferred_language: inboundTranslation.detectedLanguage,
      detected_languages: [inboundTranslation.detectedLanguage],
      preferred_channel_code: "website_chat",
    },
    { onConflict: "candidate_id" }
  );

  // 8. Optionally generate AI Consultant draft + pending approval (NEVER sends autonomously!)
  let draftResult = null;
  if (input.generateAiDraft !== false) {
    const consultation = await runRecruitmentConsultant(ctx.supabase, {
      candidateMessage: cleanContent,
      candidateLanguageHint: inboundTranslation.detectedLanguage,
      preferredReplyLanguage: inboundTranslation.detectedLanguage,
      tokuteiSector: candidate.tokutei_sector as string,
      candidateContext: {
        fullName: candidate.full_name as string,
        nationality: candidate.nationality as string,
        jlptLevel: candidate.jlpt_level as string,
        locationStatus: candidate.location_status as string,
        stage: candidate.stage as string,
      },
    });

    const persisted = await persistConsultationDraft({
      ctx,
      conversationId,
      candidateId: candidate.id as string,
      triggerMessageId: messageRow.id as string,
      consultation,
    });

    draftResult = { consultation, persisted };
  }

  return {
    conversationId,
    messageId: messageRow.id as string,
    channelCode: "website_chat" as const,
    detectedLanguage: inboundTranslation.detectedLanguage,
    originalContent: cleanContent,
    staffTranslationVi: inboundTranslation.translatedText,
    draft: draftResult,
    autonomousSendAllowed: false as const,
  };
}
