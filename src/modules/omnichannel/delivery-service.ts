import "server-only";
import type { AuthenticatedContext } from "@/lib/auth/session";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { DraftKind } from "@/modules/ai/canonical-hash";
import type { RiskLevel } from "@/modules/ai/risk-guard";
import { verifyApprovalForDelivery } from "@/modules/approvals/rules";
import { resolveSocialCredentials } from "@/modules/omnichannel/channel-credentials";
import { getChannelAdapter } from "@/modules/omnichannel/registry";
import { sendViaWhatsAppWebBridge } from "@/modules/whatsapp-web/bridge-client";
import { isWhatsAppWebConversation } from "@/modules/whatsapp-web/protocol";

export class DeliveryServiceError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, message: string, httpStatus: number) {
    super(message);
    this.name = "DeliveryServiceError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface DeliverApprovedInput {
  approvalId: string;
  idempotencyKey?: string | null;
}

/**
 * Approval-Gated Message Delivery Service (Phase 4).
 *
 * Non-Bypassable Double Gate:
 * 1. App-layer Gate: verifyApprovalForDelivery() checks status='approved', non-invalidated,
 *    non-expired, Hash v1 equality, language equality, and non-blocked risk.
 * 2. DB-layer Gate: Migration 0005 Rev 3 trg_enforce_delivery_approval_gate acquires
 *    canonical row locks (conversations -> ai_draft_revisions -> approvals -> messages)
 *    and independently re-verifies all 10 invariants before accepting message_delivery_logs.
 */
export async function deliverApprovedMessage(
  ctx: AuthenticatedContext,
  input: DeliverApprovedInput
) {
  // 1. Load approval under caller's RLS scope
  const { data: approval, error: apprErr } = await ctx.supabase
    .from("approvals")
    .select(
      "id, candidate_id, approval_type, status, draft_revision_id, content_sha256, decided_by, invalidated_at, expires_at"
    )
    .eq("id", input.approvalId)
    .maybeSingle();

  if (apprErr || !approval) {
    throw new DeliveryServiceError(
      "APPROVAL_NOT_FOUND",
      "Không tìm thấy bản phê duyệt trong phạm vi quyền của bạn.",
      404
    );
  }

  if (!approval.draft_revision_id) {
    throw new DeliveryServiceError(
      "MISSING_DRAFT_REVISION",
      "Bản phê duyệt không gắn với draft_revision_id có thể gửi đi.",
      400
    );
  }

  // 2. Load revision & thread conversation under caller's RLS scope
  const { data: revision, error: revErr } = await ctx.supabase
    .from("ai_draft_revisions")
    .select(
      "id, conversation_id, candidate_id, draft_kind, target_language, draft_content, suggested_payload, content_sha256, risk_level"
    )
    .eq("id", approval.draft_revision_id)
    .maybeSingle();

  if (revErr || !revision) {
    throw new DeliveryServiceError(
      "DRAFT_REVISION_NOT_FOUND",
      "Không tìm thấy phiên bản nháp gắn với phê duyệt này.",
      404
    );
  }

  // 3. Application-layer Delivery Gate
  const gate = verifyApprovalForDelivery({
    approval: {
      id: approval.id as string,
      status: approval.status as string,
      approval_type: approval.approval_type as string,
      draft_revision_id: approval.draft_revision_id as string | null,
      content_sha256: approval.content_sha256 as string | null,
      decided_by: approval.decided_by as string | null,
      invalidated_at: approval.invalidated_at as string | null,
      expires_at: approval.expires_at as string | null,
    },
    revision: {
      id: revision.id as string,
      draft_kind: revision.draft_kind as DraftKind,
      target_language: revision.target_language as string,
      draft_content: revision.draft_content as string,
      suggested_payload: (revision.suggested_payload as Record<string, unknown>) ?? {},
      content_sha256: revision.content_sha256 as string,
      risk_level: revision.risk_level as RiskLevel,
    },
    outboundContent: revision.draft_content as string,
    outboundLanguage: revision.target_language as string,
  });

  if (!gate.ok) {
    await ctx.supabase.from("audit_logs").insert({
      actor_id: ctx.profile.id,
      actor_role: ctx.role,
      action: "DELIVERY_BLOCKED_UNAPPROVED",
      entity_type: "approval",
      entity_id: approval.id,
      metadata: {
        code: gate.code,
        reason: gate.message,
        draft_revision_id: revision.id,
      },
    });
    throw new DeliveryServiceError(gate.code, gate.message, gate.httpStatus);
  }

  // 4. Resolve conversation channel & adapter
  const { data: conv, error: convErr } = await ctx.supabase
    .from("conversations")
    .select("id, candidate_id, channel_id, external_thread_id, metadata")
    .eq("id", revision.conversation_id)
    .eq("record_kind", "thread")
    .maybeSingle();

  if (convErr || !conv || !conv.channel_id) {
    throw new DeliveryServiceError(
      "CONVERSATION_CHANNEL_MISSING",
      "Hội thoại chưa gắn kênh giao tiếp hợp lệ (channel_id).",
      400
    );
  }

  const { data: channelRow } = await ctx.supabase
    .from("communication_channels")
    .select("code, is_enabled")
    .eq("id", conv.channel_id)
    .maybeSingle();

  if (!channelRow || !channelRow.is_enabled) {
    throw new DeliveryServiceError(
      "CHANNEL_DISABLED",
      "Kênh giao tiếp của hội thoại hiện đang tắt.",
      400
    );
  }

  const adapter = getChannelAdapter(channelRow.code as string);
  if (!adapter || !adapter.isImplemented) {
    throw new DeliveryServiceError(
      "CHANNEL_ADAPTER_NOT_READY",
      `Adapter cho kênh "${channelRow.code}" chưa được cấu hình Official API credentials.`,
      400
    );
  }

  // Self-hosted WhatsApp Web (QR linked-device) threads are explicitly tagged and
  // dispatched through the local companion bridge (still 100% Approval-First via
  // the same DB delivery gate & immutable message_delivery_logs row).
  const isWaWebTransport =
    channelRow.code === "whatsapp" &&
    isWhatsAppWebConversation({
      metadata: conv.metadata,
      external_thread_id: (conv.external_thread_id as string | null) ?? null,
    });

  // Deterministic default key: calling deliver twice for the same approval/revision
  // must NEVER send the outbound message twice.
  const idempotencyKey =
    input.idempotencyKey?.trim() || `deliv_${approval.id}_${revision.id}`;

  // 5. Server-only execution through PostgreSQL Delivery Gate triggers
  const admin = createSupabaseAdminClient();
  if (!admin) {
    throw new DeliveryServiceError(
      "SERVER_CONFIG_ERROR",
      "Thiếu cấu hình server-only service_role cho Message Delivery Service.",
      500
    );
  }

  // 5.0 Idempotency guard: replay the existing delivery result if this key was already used.
  const { data: existingLog } = await admin
    .from("message_delivery_logs")
    .select(
      "id, message_id, channel_code, status, provider_message_id, verified_content_sha256"
    )
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();

  if (existingLog) {
    return {
      messageId: existingLog.message_id as string,
      deliveryLogId: existingLog.id as string,
      channelCode: existingLog.channel_code as string,
      deliveryStatus: existingLog.status as string,
      providerMessageId:
        (existingLog.provider_message_id as string | null) ?? null,
      verifiedContentSha256: existingLog.verified_content_sha256 as string,
    };
  }

  // 5a. Insert outbound message as 'queued' bound to approved_revision_id
  const { data: outMsg, error: msgErr } = await admin
    .from("messages")
    .insert({
      conversation_id: conv.id,
      candidate_id: conv.candidate_id,
      direction: "outbound",
      sender_type: "staff",
      sender_profile_id: ctx.profile.id,
      sender_name: ctx.profile.fullName,
      original_content: revision.draft_content,
      original_language: revision.target_language,
      content_type: "text",
      delivery_status: "queued",
      approved_revision_id: revision.id,
      metadata: {
        approval_id: approval.id,
        channel_code: adapter.code,
        ...(isWaWebTransport ? { transport: "wa_web" } : {}),
      },
    })
    .select("id")
    .single();

  if (msgErr || !outMsg) {
    throw new DeliveryServiceError(
      "OUTBOUND_MESSAGE_BLOCKED",
      "DB từ chối khởi tạo tin nhắn outbound chưa hợp lệ.",
      409
    );
  }

  // 5b. Insert message_delivery_logs (triggers PostgreSQL concurrency-safe Delivery Gate!)
  const { data: logRow, error: logErr } = await admin
    .from("message_delivery_logs")
    .insert({
      message_id: outMsg.id,
      approval_id: approval.id,
      draft_revision_id: revision.id,
      verified_content_sha256: gate.verifiedContentSha256,
      channel_code: adapter.code,
      idempotency_key: idempotencyKey,
      attempt_number: 1,
      status: "queued",
    })
    .select("id")
    .single();

  if (logErr || !logRow) {
    // Concurrent duplicate call won the race on the UNIQUE idempotency_key ->
    // roll back the orphan queued message and return the existing delivery result.
    if (logErr?.code === "23505") {
      await admin.from("messages").delete().eq("id", outMsg.id);
      const { data: racedLog } = await admin
        .from("message_delivery_logs")
        .select(
          "id, message_id, channel_code, status, provider_message_id, verified_content_sha256"
        )
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();
      if (racedLog) {
        return {
          messageId: racedLog.message_id as string,
          deliveryLogId: racedLog.id as string,
          channelCode: racedLog.channel_code as string,
          deliveryStatus: racedLog.status as string,
          providerMessageId:
            (racedLog.provider_message_id as string | null) ?? null,
          verifiedContentSha256: racedLog.verified_content_sha256 as string,
        };
      }
    }
    // Best-effort cleanup so no orphan 'queued' message remains if the DB gate rejected.
    await admin.from("messages").delete().eq("id", outMsg.id);
    throw new DeliveryServiceError(
      "DB_DELIVERY_GATE_BLOCKED",
      "Cổng bảo vệ DB từ chối gửi tin nhắn (approval không hợp lệ hoặc đã bị vô hiệu hóa).",
      409
    );
  }

  // 5c. Dispatch through Official ChannelAdapter, or the self-hosted WhatsApp Web bridge
  // for explicit wa_web-tagged threads (never for Official Cloud API threads).
  // Resolve DB-stored (encrypted) account credentials first so Settings-connected accounts work,
  // then fall back to server env vars inside the adapter.
  let resolvedCredentials: {
    accessToken: string;
    externalAccountId?: string;
    source?: "database" | "env";
  } | null = null;
  if (
    !isWaWebTransport &&
    (adapter.code === "whatsapp" ||
      adapter.code === "messenger" ||
      adapter.code === "instagram" ||
      adapter.code === "zalo_oa")
  ) {
    const creds = await resolveSocialCredentials(adapter.code);
    if (creds) {
      resolvedCredentials = {
        accessToken: creds.accessToken,
        externalAccountId: creds.externalAccountId,
        source: creds.source,
      };
    }
  }

  const dispatch = isWaWebTransport
    ? await sendViaWhatsAppWebBridge({
        externalThreadId: (conv.external_thread_id as string | null) ?? null,
        content: revision.draft_content as string,
      })
    : await adapter.sendApprovedMessage({
        conversationId: conv.id as string,
        candidateId: conv.candidate_id as string,
        messageId: outMsg.id as string,
        approvalId: approval.id as string,
        draftRevisionId: revision.id as string,
        verifiedContentSha256: gate.verifiedContentSha256,
        channelCode: adapter.code,
        externalThreadId: conv.external_thread_id as string | null,
        content: revision.draft_content as string,
        targetLanguage: revision.target_language as string,
        idempotencyKey,
        resolvedCredentials,
      });

  // 5d. Update delivery log & message delivery status (monotonic state machine: queued -> sent -> delivered / failed)
  await admin
    .from("message_delivery_logs")
    .update({
      status: dispatch.deliveryStatus,
      provider_message_id: dispatch.providerMessageId,
      provider_response: dispatch.providerResponse,
      error_message: dispatch.errorMessage ?? null,
    })
    .eq("id", logRow.id);

  if (dispatch.ok && dispatch.deliveryStatus === "delivered") {
    await admin.from("messages").update({ delivery_status: "sent" }).eq("id", outMsg.id);
    await admin.from("messages").update({ delivery_status: "delivered" }).eq("id", outMsg.id);
  } else {
    await admin
      .from("messages")
      .update({ delivery_status: dispatch.deliveryStatus })
      .eq("id", outMsg.id);
  }

  // 6. Immutable audit log
  await ctx.supabase.from("audit_logs").insert({
    actor_id: ctx.profile.id,
    actor_role: ctx.role,
    action: dispatch.ok ? "OUTBOUND_MESSAGE_DELIVERED" : "OUTBOUND_MESSAGE_FAILED",
    entity_type: "message",
    entity_id: outMsg.id,
    after_data: {
      delivery_log_id: logRow.id,
      approval_id: approval.id,
      draft_revision_id: revision.id,
      verified_content_sha256: gate.verifiedContentSha256,
      channel_code: adapter.code,
      delivery_status: dispatch.deliveryStatus,
      provider_message_id: dispatch.providerMessageId,
    },
  });

  return {
    messageId: outMsg.id as string,
    deliveryLogId: logRow.id as string,
    channelCode: adapter.code,
    deliveryStatus: dispatch.deliveryStatus,
    providerMessageId: dispatch.providerMessageId,
    verifiedContentSha256: gate.verifiedContentSha256,
  };
}
