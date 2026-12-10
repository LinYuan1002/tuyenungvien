import "server-only";
import { createHash } from "node:crypto";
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
  const now = new Date();

  // 1. Idempotency gate via channel_webhook_events UNIQUE(channel_code, external_event_id)
  const { data: insertedEvent, error: evtErr } = await admin
    .from("channel_webhook_events")
    .insert({
      channel_code: event.channelCode,
      external_event_id: event.externalMessageId,
      signature_valid: signatureValid,
      payload_sha256: payloadSha256,
      raw_payload: (rawPayload ?? {}) as Record<string, unknown>,
      processing_status: "received",
      processing_started_at: now.toISOString(),
      attempt_count: 1,
    })
    .select("id")
    .single();

  let eventId = insertedEvent?.id as string | undefined;
  if (evtErr?.code === "23505") {
    const { data: priorEvent, error: priorErr } = await admin
      .from("channel_webhook_events")
      .select("id, processing_status, processing_started_at, attempt_count")
      .eq("channel_code", event.channelCode)
      .eq("external_event_id", event.externalMessageId)
      .maybeSingle();

    if (priorErr || !priorEvent) {
      throw new Error(`Failed to inspect duplicate webhook event: ${priorErr?.message ?? "not found"}`);
    }

    const staleLease =
      priorEvent.processing_status === "received" &&
      priorEvent.processing_started_at &&
      new Date(priorEvent.processing_started_at).getTime() < Date.now() - 5 * 60 * 1000;
    const canReclaim = priorEvent.processing_status === "failed" || staleLease;

    if (!canReclaim) {
      return { status: "duplicate" as const, externalMessageId: event.externalMessageId };
    }

    // Claim failed or abandoned events atomically. Matching the prior lease makes
    // simultaneous provider retries mutually exclusive.
    let reclaimQuery = admin
      .from("channel_webhook_events")
      .update({
        processing_status: "received",
        processing_started_at: now.toISOString(),
        attempt_count: Number(priorEvent.attempt_count ?? 1) + 1,
        error_message: null,
        processed_at: null,
      })
      .eq("id", priorEvent.id)
      .eq("processing_status", priorEvent.processing_status);
    reclaimQuery = priorEvent.processing_started_at
      ? reclaimQuery.eq("processing_started_at", priorEvent.processing_started_at)
      : reclaimQuery.is("processing_started_at", null);
    const { data: reclaimedEvent, error: reclaimErr } = await reclaimQuery
      .select("id")
      .maybeSingle();

    if (reclaimErr) {
      throw new Error(`Failed to reclaim failed webhook event: ${reclaimErr.message}`);
    }
    if (!reclaimedEvent) {
      return { status: "duplicate" as const, externalMessageId: event.externalMessageId };
    }
    eventId = reclaimedEvent.id as string;
  } else if (evtErr) {
    throw new Error(`Failed to record channel_webhook_events: ${evtErr.message}`);
  }

  if (!eventId) {
    throw new Error("Webhook event was not created or reclaimed.");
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
      // Stable candidate code lets a retry recover a lead created just before a
      // previous attempt failed to create its conversation thread.
      const candidateCode = `CH-${createHash("sha256")
        .update(`${event.channelCode}|${event.externalThreadId}`)
        .digest("hex")
        .slice(0, 16)
        .toUpperCase()}`;
      let { data: newCand, error: candErr } = await admin
        .from("candidates")
        .insert({
          candidate_code: candidateCode,
          full_name: event.senderName,
          nationality: guessNationalityFromLang(detectedLang),
          tokutei_sector: "pending_classification",
          source_channel: event.channelCode,
          stage: "sourcing",
          assigned_recruiter_id: null,
        })
        .select("id")
        .single();

      if (candErr?.code === "23505") {
        const recovered = await admin
          .from("candidates")
          .select("id")
          .eq("candidate_code", candidateCode)
          .maybeSingle();
        if (recovered.data) {
          newCand = recovered.data;
          candErr = null;
        }
      }

      if (candErr || !newCand) {
        throw new Error(`Failed to create candidate lead: ${candErr?.message ?? "unknown"}`);
      }
      candidateId = newCand.id as string;

      let { data: newThread, error: threadErr } = await admin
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

      if (threadErr?.code === "23505") {
        const recovered = await admin
          .from("conversations")
          .select("id, candidate_id")
          .eq("record_kind", "thread")
          .eq("channel_id", channelRow.id)
          .eq("external_thread_id", event.externalThreadId)
          .maybeSingle();
        if (recovered.data?.candidate_id === candidateId) {
          newThread = recovered.data;
          threadErr = null;
        }
      }

      if (threadErr || !newThread) {
        throw new Error(`Failed to create conversation thread: ${threadErr?.message ?? "unknown"}`);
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
    let { data: msgRow, error: msgErr } = await admin
      .from("messages")
      .select("id")
      .eq("conversation_id", conversationId)
      .eq("external_message_id", event.externalMessageId)
      .maybeSingle();

    if (!msgRow && !msgErr) {
      const insertedMessage = await admin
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
      msgRow = insertedMessage.data;
      msgErr = insertedMessage.error;
      if (msgErr?.code === "23505") {
        const recovered = await admin
          .from("messages")
          .select("id")
          .eq("conversation_id", conversationId)
          .eq("external_message_id", event.externalMessageId)
          .maybeSingle();
        if (recovered.data) {
          msgRow = recovered.data;
          msgErr = null;
        }
      }
    }

    if (msgErr || !msgRow) {
      throw new Error(`Failed to insert inbound message: ${msgErr?.message ?? "unknown"}`);
    }

    const { data: existingTranslation, error: translationLookupError } = await admin
      .from("message_translations")
      .select("id")
      .eq("message_id", msgRow.id)
      .eq("target_language", STAFF_REVIEW_LANGUAGE)
      .limit(1)
      .maybeSingle();
    if (translationLookupError) throw new Error(`Failed to inspect message translation: ${translationLookupError.message}`);
    if (!existingTranslation) {
      const { error: translationInsertError } = await admin.from("message_translations").insert({
        message_id: msgRow.id,
        source_language: detectedLang,
        target_language: STAFF_REVIEW_LANGUAGE,
        translated_content: inboundTranslation.translatedText,
        translator_type: "ai",
        model_used: inboundTranslation.modelUsed,
        glossary_applied: inboundTranslation.glossaryApplied,
      });
      if (translationInsertError) throw new Error(`Failed to persist message translation: ${translationInsertError.message}`);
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
    const { data: priorRevision, error: revisionLookupError } = await admin
      .from("ai_draft_revisions")
      .select("id, content_sha256, risk_level")
      .eq("conversation_id", conversationId)
      .eq("trigger_message_id", msgRow.id)
      .eq("draft_kind", "outbound_reply")
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (revisionLookupError) throw new Error(`Failed to inspect prior AI draft: ${revisionLookupError.message}`);

    let revRow = priorRevision;
    let riskIsBlocked = priorRevision?.risk_level === "blocked";
    let conversationSummaryVi = "";
    if (!revRow) {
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
        message_id: msgRow.id,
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

    const { data: insertedRevision, error: revisionInsertError } = await admin
      .from("ai_draft_revisions")
      .insert({
        conversation_id: conversationId,
        candidate_id: candidateId,
        trigger_message_id: msgRow.id,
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
      .select("id, content_sha256, risk_level")
      .single();

    if (revisionInsertError || !insertedRevision) {
      throw new Error(`Failed to persist AI draft revision: ${revisionInsertError?.message ?? "unknown"}`);
    }
    revRow = insertedRevision;

    riskIsBlocked = consultation.risk.isBlocked;
    conversationSummaryVi = consultation.conversationSummaryVi;
    }

    if (revRow && !riskIsBlocked) {
      const { data: priorApproval, error: approvalLookupError } = await admin
        .from("approvals")
        .select("id")
        .eq("draft_revision_id", revRow.id)
        .limit(1)
        .maybeSingle();
      if (approvalLookupError) throw new Error(`Failed to inspect draft approval: ${approvalLookupError.message}`);
      if (!priorApproval) {
      const { error: approvalInsertError } = await admin.from("approvals").insert({
        entity_type: "ai_draft",
        entity_id: revRow.id,
        candidate_id: candidateId,
        approval_type: "outbound_reply",
        status: "pending",
        draft_revision_id: revRow.id,
        content_sha256: revRow.content_sha256,
        request_notes: `[${event.channelCode.toUpperCase()}] ${conversationSummaryVi}`,
      });
      if (approvalInsertError) throw new Error(`Failed to create draft approval: ${approvalInsertError.message}`);
      }
    }

    await admin
      .from("channel_webhook_events")
      .update({
        processing_status: "processed",
        processing_started_at: null,
        processed_at: new Date().toISOString(),
      })
      .eq("id", eventId);

    return {
      status: "processed" as const,
      conversationId,
      candidateId,
      messageId: msgRow.id as string,
      detectedLanguage: detectedLang,
      autonomousSendAllowed: false as const,
    };
  } catch (err) {
    await admin
      .from("channel_webhook_events")
      .update({
        processing_status: "failed",
        processing_started_at: null,
        error_message: err instanceof Error ? err.message : "unknown_error",
      })
      .eq("id", eventId);
    throw err;
  }
}
