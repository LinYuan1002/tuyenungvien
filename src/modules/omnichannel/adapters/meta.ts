import { createHmac, timingSafeEqual } from "node:crypto";
import type {
  AdapterDeliveryResult,
  ChannelAdapter,
  NormalizedInboundMessage,
  OfficialChannelCode,
  VerifiedOutboundPayload,
} from "../types.ts";

const META_GRAPH_VERSION = "v21.0";
const META_FETCH_TIMEOUT_MS = 10_000;

/**
 * Verifies Meta's `X-Hub-Signature-256` header (`sha256=<hex>`) using timing-safe HMAC-SHA256.
 */
export function verifyMetaHubSignature(
  rawBody: string,
  signatureHeader: string | null,
  appSecret: string | undefined
): boolean {
  if (!appSecret || !signatureHeader) return false;
  const trimmed = signatureHeader.trim();
  if (!trimmed.startsWith("sha256=")) return false;

  const providedHex = trimmed.slice("sha256=".length).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(providedHex)) return false;

  const expectedHex = createHmac("sha256", appSecret)
    .update(rawBody, "utf8")
    .digest("hex");

  const a = Buffer.from(providedHex, "hex");
  const b = Buffer.from(expectedHex, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Parses official Meta Webhook payloads for:
 * - WhatsApp Business Cloud API (`object === "whatsapp_business_account"`)
 * - Facebook Messenger (`object === "page"`)
 * - Instagram Messaging (`object === "instagram"`)
 */
export function parseMetaWebhookEvents(payload: unknown): NormalizedInboundMessage[] {
  if (!payload || typeof payload !== "object") return [];
  const root = payload as Record<string, unknown>;
  const objectType = root.object;
  const entries = Array.isArray(root.entry) ? root.entry : [];
  const results: NormalizedInboundMessage[] = [];

  if (objectType === "whatsapp_business_account") {
    for (const entry of entries) {
      const changes = Array.isArray((entry as Record<string, unknown>)?.changes)
        ? ((entry as Record<string, unknown>).changes as Record<string, unknown>[])
        : [];
      for (const change of changes) {
        const value = (change.value ?? {}) as Record<string, unknown>;
        const contacts = Array.isArray(value.contacts)
          ? (value.contacts as Record<string, unknown>[])
          : [];
        const contactName =
          ((contacts[0]?.profile as Record<string, unknown> | undefined)?.name as string) ||
          "WhatsApp Candidate";
        const messages = Array.isArray(value.messages)
          ? (value.messages as Record<string, unknown>[])
          : [];

        for (const msg of messages) {
          if (msg.type !== "text") continue;
          const textBody = ((msg.text as Record<string, unknown> | undefined)?.body as string) ?? "";
          const from = typeof msg.from === "string" ? msg.from : "";
          const id = typeof msg.id === "string" ? msg.id : "";
          if (!from || !id || !textBody.trim()) continue;

          results.push({
            channelCode: "whatsapp",
            externalThreadId: from,
            externalMessageId: id,
            senderName: contactName,
            content: textBody.trim(),
            receivedAt: msg.timestamp
              ? new Date(Number(msg.timestamp) * 1000).toISOString()
              : new Date().toISOString(),
            rawMetadata: { wa_from: from },
          });
        }
      }
    }
    return results;
  }

  if (objectType === "page" || objectType === "instagram") {
    const channelCode: OfficialChannelCode =
      objectType === "instagram" ? "instagram" : "messenger";

    for (const entry of entries) {
      const messaging = Array.isArray((entry as Record<string, unknown>)?.messaging)
        ? ((entry as Record<string, unknown>).messaging as Record<string, unknown>[])
        : [];

      for (const evt of messaging) {
        const senderId = ((evt.sender as Record<string, unknown> | undefined)?.id as string) ?? "";
        const message = (evt.message ?? {}) as Record<string, unknown>;
        if (message.is_echo === true) continue;
        const text = typeof message.text === "string" ? message.text : "";
        const mid = typeof message.mid === "string" ? message.mid : "";
        if (!senderId || !mid || !text.trim()) continue;

        results.push({
          channelCode,
          externalThreadId: senderId,
          externalMessageId: mid,
          senderName:
            channelCode === "instagram"
              ? `IG User ${senderId.slice(-6)}`
              : `FB User ${senderId.slice(-6)}`,
          content: text.trim(),
          receivedAt: evt.timestamp
            ? new Date(Number(evt.timestamp)).toISOString()
            : new Date().toISOString(),
          rawMetadata: { psid: senderId },
        });
      }
    }
  }

  return results;
}

export class WhatsAppCloudAdapter implements ChannelAdapter {
  readonly code = "whatsapp" as const;
  readonly displayName = "WhatsApp Business Cloud API";
  readonly officialApiOnly = true as const;
  readonly isImplemented = true;
  readonly requiredEnvRefs = [
    "WHATSAPP_CLOUD_ACCESS_TOKEN",
    "WHATSAPP_PHONE_NUMBER_ID",
    "META_APP_SECRET",
    "META_WEBHOOK_VERIFY_TOKEN",
  ] as const;

  verifyWebhookSignature(rawBody: string, signatureHeader: string | null): boolean {
    return verifyMetaHubSignature(rawBody, signatureHeader, process.env.META_APP_SECRET);
  }

  async sendApprovedMessage(
    payload: VerifiedOutboundPayload
  ): Promise<AdapterDeliveryResult> {
    const token =
      payload.resolvedCredentials?.accessToken?.trim() ||
      process.env.WHATSAPP_CLOUD_ACCESS_TOKEN?.trim() ||
      process.env.WHATSAPP_ACCESS_TOKEN?.trim();
    const phoneNumberId =
      payload.resolvedCredentials?.externalAccountId?.trim() ||
      process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
    const recipient = payload.externalThreadId?.trim();

    if (!token || !phoneNumberId) {
      return {
        ok: false,
        providerMessageId: null,
        deliveryStatus: "failed",
        providerResponse: { error: "missing_env_credentials" },
        errorMessage:
          "Thiếu WHATSAPP_CLOUD_ACCESS_TOKEN hoặc WHATSAPP_PHONE_NUMBER_ID trong biến môi trường server.",
      };
    }

    if (!recipient) {
      return {
        ok: false,
        providerMessageId: null,
        deliveryStatus: "failed",
        providerResponse: { error: "missing_recipient_wa_id" },
        errorMessage: "Hội thoại thiếu số WhatsApp (external_thread_id) của ứng viên.",
      };
    }

    const endpoint = `https://graph.facebook.com/${META_GRAPH_VERSION}/${phoneNumberId}/messages`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: recipient,
        type: "text",
        text: { preview_url: false, body: payload.content },
      }),
      signal: AbortSignal.timeout(META_FETCH_TIMEOUT_MS),
    });

    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return {
        ok: false,
        providerMessageId: null,
        deliveryStatus: "failed",
        providerResponse: json,
        errorMessage: `WhatsApp Cloud API HTTP ${res.status}`,
      };
    }

    const messagesArr = Array.isArray(json.messages)
      ? (json.messages as Record<string, unknown>[])
      : [];
    const providerMessageId =
      typeof messagesArr[0]?.id === "string" ? (messagesArr[0].id as string) : null;

    return {
      ok: true,
      providerMessageId,
      deliveryStatus: "sent",
      providerResponse: json,
    };
  }
}

class MetaMessagingAdapter implements ChannelAdapter {
  readonly code: "messenger" | "instagram";
  readonly displayName: string;
  readonly officialApiOnly = true as const;
  readonly isImplemented = true;
  readonly requiredEnvRefs: readonly string[];
  private readonly tokenEnvKey: string;

  constructor(code: "messenger" | "instagram") {
    this.code = code;
    this.displayName =
      code === "instagram"
        ? "Instagram Messaging API"
        : "Meta Messenger Platform API";
    this.tokenEnvKey =
      code === "instagram" ? "INSTAGRAM_PAGE_ACCESS_TOKEN" : "META_PAGE_ACCESS_TOKEN";
    this.requiredEnvRefs = [
      this.tokenEnvKey,
      "META_APP_SECRET",
      "META_WEBHOOK_VERIFY_TOKEN",
    ];
  }

  verifyWebhookSignature(rawBody: string, signatureHeader: string | null): boolean {
    return verifyMetaHubSignature(rawBody, signatureHeader, process.env.META_APP_SECRET);
  }

  async sendApprovedMessage(
    payload: VerifiedOutboundPayload
  ): Promise<AdapterDeliveryResult> {
    const token =
      payload.resolvedCredentials?.accessToken?.trim() ||
      process.env[this.tokenEnvKey]?.trim() ||
      process.env.META_PAGE_ACCESS_TOKEN?.trim();
    const recipientId = payload.externalThreadId?.trim();

    if (!token) {
      return {
        ok: false,
        providerMessageId: null,
        deliveryStatus: "failed",
        providerResponse: { error: "missing_env_credentials" },
        errorMessage: `Thiếu ${this.tokenEnvKey} trong biến môi trường server.`,
      };
    }

    if (!recipientId) {
      return {
        ok: false,
        providerMessageId: null,
        deliveryStatus: "failed",
        providerResponse: { error: "missing_recipient_psid" },
        errorMessage: "Hội thoại thiếu mã người nhận (external_thread_id / PSID).",
      };
    }

    const endpoint = `https://graph.facebook.com/${META_GRAPH_VERSION}/me/messages`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_type: "RESPONSE",
        recipient: { id: recipientId },
        message: { text: payload.content },
      }),
      signal: AbortSignal.timeout(META_FETCH_TIMEOUT_MS),
    });

    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return {
        ok: false,
        providerMessageId: null,
        deliveryStatus: "failed",
        providerResponse: json,
        errorMessage: `${this.displayName} HTTP ${res.status}`,
      };
    }

    return {
      ok: true,
      providerMessageId: typeof json.message_id === "string" ? json.message_id : null,
      deliveryStatus: "sent",
      providerResponse: json,
    };
  }
}

export const MessengerAdapter = new MetaMessagingAdapter("messenger");
export const InstagramAdapter = new MetaMessagingAdapter("instagram");
