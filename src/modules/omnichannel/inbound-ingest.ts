import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { runRecruitmentConsultant } from "@/modules/ai/orchestrator";
import { STAFF_REVIEW_LANGUAGE } from "@/modules/multilingual/config";
import { translateMessage } from "@/modules/multilingual/translation-engine";
import type { NormalizedInboundMessage, OfficialChannelCode } from "@/modules/omnichannel/types";

function mapToStageALegacyChannel(code: OfficialChannelCode): string {
  switch (code) {
    case "zalo_oa":
      return "zalo";
    case "messenger":
    case "instagram":
      return "facebook";
    case "line":
      return "line";
    default:
      return "internal";
  }
}

function guessNationalityFromLang(lang: string): string {
  switch (lang) {
    case "id":
      return "Indonesia";
    case "ja":
      return "Japan";
    case "my":
      return "Myanmar";
    case "ne":
      return "Nepal";
    default:
      return "Vietnam";
  }
}

/**
 * Shared idempotent server-side ingestion for verified external Official API webhooks
 * (WhatsApp Business Cloud API, Meta Messenger, Instagram Messaging, Zalo OA).
 *
 * Approval-First Guarantee:
 * - Persists original message + Vietnamese translation + AI draft + pending approval.
 * - NEVER sends any outbound message autonomously.
 */
export async function ingestVerifiedWebhookMessage(params: {
  event: NormalizedInboundMessage;
  rawPayload: unknown;
  signatureValid: boolean;
}) {
  const { event, rawPayload, signatureValid } = params;
  const admin = createSupabaseAdminClient();
  if (!admin) {
    throw new Error("Server-only Supabase service_role client is not configured.");
  }

  const payloadSha256 = createHash("sha256")
    .update(JSON.stringify(rawPayload ?? {}), "utf8")
    .digest("hex");

  // 1. Idempotency gate via channel_webhook_events UNIQUE(channel_code, external_event_id)
  //    A previously FAILED event may be reprocessed when the provider retries; processed/duplicate
  //    events stay de-duplicated.
  let evtRowId: string | null = null;
  const { data: insertedEvt, error: evtErr } = await admin
    .from("channel_webhook_events")
    .insert({
      channel_code: event.channelCode,
      external_event_id: event.externalMessageId,
      signature_valid: signatureValid,
      payload_sha256: payloadSha256,
      raw_payload: (rawPayload ?? {}) as Record<string, unknown>,
      processing_status: "received",
    })
    .select("id")
    .single();

  if (evtErr) {
    if (evtErr.code === "23505") {
      const { data: existingEvt } = await admin
        .from("channel_webhook_events")
        .select("id, processing_status")
        .eq("channel_code", event.channelCode)
        .eq("external_event_id", event.externalMessageId)
        .maybeSingle();

      if (existingEvt && existingEvt.processing_status === "failed") {
        const { error: retryErr } = await admin
          .from("channel_webhook_events")
          .update({
            processing_status: "received",
            error_message: null,
            signature_valid: signatureValid,
          })
          .eq("id", existingEvt.id);
        if (retryErr) {
          throw new Error("Failed to reset failed webhook event for retry.");
        }
        evtRowId = existingEvt.id as string;
      } else {
        return { status: "duplicate" as const, externalMessageId: event.externalMessageId };
      }
    } else {
      throw new Error("Failed to record channel_webhook_events.");
    }
  } else {
    evtRowId = insertedEvt?.id as string;
  }

  try {
    // 2. Resolve communication_channels.id
    const { data: channelRow, error: chErr } = await admin
      .from("communication_channels")
      .select("id, code")
      .eq("code", event.channelCode)
      .single();

    if (chErr || !channelRow) {
      throw new Error(`Unknown communication channel: ${event.channelCode}`);
    }

    // 3. Translate inbound candidate message -> Vietnamese for staff review
    const inboundTranslation = await translateMessage({
      text: event.content,
      sourceLanguage: event.detectedLanguageHint ?? undefined,
      targetLanguage: STAFF_REVIEW_LANGUAGE,
      contextNote: `Inbound ${event.channelCode} message from recruitment candidate.`,
    });

    const detectedLang = inboundTranslation.detectedLanguage;

    // 4. Find existing thread by (channel_id, external_thread_id), or create candidate + thread
    const { data: existingThread } = await admin
      .from("conversations")
      .select("id, candidate_id")
      .eq("record_kind", "thread")
      .eq("channel_id", channelRow.id)
      .eq("external_thread_id", event.externalThreadId)
      .maybeSingle();

    let conversationId = existingThread?.id as string | undefined;
    let candidateId = existingThread?.candidate_id as string | undefined;

    if (!conversationId || !candidateId) {
      // Random suffix avoids candidate_code collisions (the old ms-based suffix repeated every ~16 min).
      const codeSuffix = randomBytes(4).toString("hex").toUpperCase();
      const { data: newCand, error: candErr } = await admin
        .from("candidates")
        .insert({
          candidate_code: `${event.channelCode.slice(0, 2).toUpperCase()}-${codeSuffix}`,
          full_name: event.senderName,
          nationality: guessNationalityFromLang(detectedLang),
          tokutei_sector: "pending_classification",
          source_channel: event.channelCode,
          stage: "sourcing",
          assigned_recruiter_id: null,
        })
        .select("id")
        .single();

      if (candErr || !newCand) {
        throw new Error("Failed to create candidate lead.");
      }
      candidateId = newCand.id as string;

      const { data: newThread, error: threadErr } = await admin
        .from("conversations")
        .insert({
          candidate_id: candidateId,
          channel: mapToStageALegacyChannel(event.channelCode),
          channel_id: channelRow.id,
          external_thread_id: event.externalThreadId,
          direction: "system",
          sender_name: `${event.channelCode}_webhook`,
          content: "[THREAD_HEADER_V2]",
          record_kind: "thread",
          thread_status: "open",
          primary_language: detectedLang,
          last_message_at: event.receivedAt,
          metadata: {
            channel_code: event.channelCode,
            ...(event.rawMetadata ?? {}),
          },
        })
        .select("id")
        .single();

      if (threadErr || !newThread) {
        throw new Error("Failed to create conversation thread.");
      }
      conversationId = newThread.id as string;

      await admin.from("conversation_participants").insert({
        conversation_id: conversationId,
        participant_type: "candidate",
        candidate_id: candidateId,
        external_user_id: event.externalThreadId,
      });
    } else {
      await admin
        .from("conversations")
        .update({
          primary_language: detectedLang,
          last_message_at: event.receivedAt,
        })
        .eq("id", conversationId);
    }

    // 5. Persist original inbound message + Vietnamese translation
    //    On retry of a partially-processed event, reuse an already persisted message.
    let msgId: string | null = null;
    let messageAlreadyPersisted = false;
    const { data: msgRow, error: msgErr } = await admin
      .from("messages")
      .insert({
        conversation_id: conversationId,
        candidate_id: candidateId,
        direction: "inbound",
        sender_type: "candidate",
        sender_name: event.senderName,
        external_message_id: event.externalMessageId,
        original_content: event.content,
        original_language: detectedLang,
        content_type: "text",
        delivery_status: "received",
        metadata: { channel_code: event.channelCode, ...(event.rawMetadata ?? {}) },
      })
      .select("id")
      .single();

    if (msgErr) {
      if (msgErr.code === "23505") {
        const { data: existingMsg } = await admin
          .from("messages")
          .select("id")
          .eq("conversation_id", conversationId)
          .eq("external_message_id", event.externalMessageId)
          .maybeSingle();
        if (!existingMsg) {
          throw new Error("Failed to resolve existing inbound message for retry.");
        }
        msgId = existingMsg.id as string;
        messageAlreadyPersisted = true;
      } else {
        throw new Error("Failed to insert inbound message.");
      }
    } else if (msgRow) {
      msgId = msgRow.id as string;
    } else {
      throw new Error("Failed to insert inbound message.");
    }

    if (!messageAlreadyPersisted) {
      await admin.from("message_translations").insert({
        message_id: msgId,
        source_language: detectedLang,
        target_language: STAFF_REVIEW_LANGUAGE,
        translated_content: inboundTranslation.translatedText,
        translator_type: "ai",
        model_used: inboundTranslation.modelUsed,
        glossary_applied: inboundTranslation.glossaryApplied,
      });
    }

    await admin.from("candidate_communication_profiles").upsert(
      {
        candidate_id: candidateId,
        preferred_language: detectedLang,
        detected_languages: [detectedLang],
        preferred_channel_code: event.channelCode,
      },
      { onConflict: "candidate_id" }
    );

    // 6. Generate AI Consultant draft + pending approval (NEVER sends autonomously!)
    const consultation = await runRecruitmentConsultant(admin, {
      candidateMessage: event.content,
      candidateLanguageHint: detectedLang,
      preferredReplyLanguage: detectedLang,
      candidateContext: { fullName: event.senderName },
    });

    const { data: taskRow } = await admin
      .from("ai_tasks")
      .insert({
        task_type: "consult",
        conversation_id: conversationId,
        message_id: msgId,
        candidate_id: candidateId,
        model: consultation.modelUsed,
        prompt_version: "v2.0",
        status: "completed",
        latency_ms: consultation.latencyMs,
        risk_level: consultation.risk.riskLevel,
        output_json: {
          intent: consultation.intent,
          detected_language: detectedLang,
          risk_flags: consultation.risk.flags,
        },
        completed_at: new Date().toISOString(),
      })
      .select("id")
      .single();

    const dbKbChunkIds = consultation.kbChunksUsed
      .map((c) => c.chunkId)
      .filter((id): id is string => typeof id === "string" && id.length > 0);

    let revRow: { id: string; content_sha256: string | null } | null = null;
    const { data: insertedRev, error: revErr } = await admin
      .from("ai_draft_revisions")
      .insert({
        conversation_id: conversationId,
        candidate_id: candidateId,
        trigger_message_id: msgId,
        ai_task_id: taskRow?.id ?? null,
        draft_kind: "outbound_reply",
        version_number: 1,
        target_language: consultation.targetLanguage,
        draft_content: consultation.draftReply,
        staff_translation_vi: consultation.staffTranslationVi,
        suggested_payload: consultation.suggestedProfileUpdates,
        content_sha256: consultation.contentSha256,
        risk_level: consultation.risk.riskLevel,
        risk_flags: consultation.risk.flags,
        kb_chunk_ids: dbKbChunkIds,
        created_by_type: "ai",
      })
      .select("id, content_sha256")
      .single();

    if (revErr) {
      if (revErr.code === "23505") {
        // Retry: deterministic revision for this trigger message already exists.
        const { data: existingRev } = await admin
          .from("ai_draft_revisions")
          .select("id, content_sha256")
          .eq("conversation_id", conversationId)
          .eq("trigger_message_id", msgId)
          .eq("version_number", 1)
          .maybeSingle();
        revRow = existingRev ?? null;
      } else {
        throw new Error("Failed to persist AI draft revision.");
      }
    } else {
      revRow = insertedRev;
    }

    if (revRow && !consultation.risk.isBlocked) {
      const { data: existingApproval } = await admin
        .from("approvals")
        .select("id")
        .eq("draft_revision_id", revRow.id)
        .maybeSingle();

      if (!existingApproval) {
        const { error: apprErr } = await admin.from("approvals").insert({
          entity_type: "ai_draft",
          entity_id: revRow.id,
          candidate_id: candidateId,
          approval_type: "outbound_reply",
          status: "pending",
          draft_revision_id: revRow.id,
          content_sha256: revRow.content_sha256,
          request_notes: `[${event.channelCode.toUpperCase()}] ${consultation.conversationSummaryVi}`,
        });
        if (apprErr) {
          throw new Error("Failed to create pending approval for AI draft.");
        }
      }
    }

    await admin
      .from("channel_webhook_events")
      .update({ processing_status: "processed", processed_at: new Date().toISOString() })
      .eq("id", evtRowId);

    return {
      status: "processed" as const,
      conversationId,
      candidateId,
      messageId: msgId as string,
      detectedLanguage: detectedLang,
      autonomousSendAllowed: false as const,
    };
  } catch (err) {
    await admin
      .from("channel_webhook_events")
      .update({
        processing_status: "failed",
        error_message: err instanceof Error ? err.message.slice(0, 500) : "unknown_error",
      })
      .eq("id", evtRowId);
    throw err;
  }
}
