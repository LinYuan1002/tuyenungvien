import { createHash, timingSafeEqual } from "node:crypto";
import type {
  AdapterDeliveryResult,
  ChannelAdapter,
  NormalizedInboundMessage,
  VerifiedOutboundPayload,
} from "../types.ts";

/**
 * Verifies Zalo OA webhook signature (`X-ZEvent-Signature`: `mac=<sha256_hex>`).
 * Zalo OA computes: sha256(appId + rawBody + timestamp + oaSecretKey).
 */
export function verifyZaloOASignature(params: {
  rawBody: string;
  signatureHeader: string | null;
  appId: string | undefined;
  oaSecretKey: string | undefined;
  timestamp: string | null;
}): boolean {
  const { rawBody, signatureHeader, appId, oaSecretKey, timestamp } = params;
  if (!signatureHeader || !appId || !oaSecretKey || !timestamp) return false;

  const trimmed = signatureHeader.trim();
  const providedHex = (trimmed.startsWith("mac=") ? trimmed.slice(4) : trimmed).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(providedHex)) return false;

  const expectedHex = createHash("sha256")
    .update(`${appId}${rawBody}${timestamp}${oaSecretKey}`, "utf8")
    .digest("hex");

  const a = Buffer.from(providedHex, "hex");
  const b = Buffer.from(expectedHex, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Parses official Zalo OA `user_send_text` webhook payload.
 */
export function parseZaloOAWebhookEvent(payload: unknown): NormalizedInboundMessage | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  if (root.event_name !== "user_send_text") return null;

  const senderId = ((root.sender as Record<string, unknown> | undefined)?.id as string) ?? "";
  const message = (root.message ?? {}) as Record<string, unknown>;
  const text = typeof message.text === "string" ? message.text : "";
  const msgId = typeof message.msg_id === "string" ? message.msg_id : "";

  if (!senderId || !msgId || !text.trim()) return null;

  return {
    channelCode: "zalo_oa",
    externalThreadId: senderId,
    externalMessageId: msgId,
    senderName: `Zalo User ${senderId.slice(-6)}`,
    content: text.trim(),
    receivedAt: root.timestamp
      ? new Date(Number(root.timestamp)).toISOString()
      : new Date().toISOString(),
    rawMetadata: { zalo_user_id: senderId },
  };
}

export class ZaloOAAdapter implements ChannelAdapter {
  readonly code = "zalo_oa" as const;
  readonly displayName = "Zalo Official Account Open API";
  readonly officialApiOnly = true as const;
  readonly isImplemented = true;
  readonly requiredEnvRefs = [
    "ZALO_OA_ACCESS_TOKEN",
    "ZALO_OA_APP_ID",
    "ZALO_OA_SECRET_KEY",
  ] as const;

  verifyWebhookSignature(rawBody: string, signatureHeader: string | null): boolean {
    let timestamp: string | null = null;
    try {
      const parsed = JSON.parse(rawBody) as Record<string, unknown>;
      if (parsed.timestamp !== undefined) timestamp = String(parsed.timestamp);
    } catch {
      return false;
    }
    return verifyZaloOASignature({
      rawBody,
      signatureHeader,
      appId: process.env.ZALO_OA_APP_ID?.trim(),
      oaSecretKey:
        process.env.ZALO_OA_SECRET_KEY?.trim() ||
        process.env.ZALO_OA_APP_SECRET?.trim(),
      timestamp,
    });
  }

  async sendApprovedMessage(
    payload: VerifiedOutboundPayload
  ): Promise<AdapterDeliveryResult> {
    const token =
      payload.resolvedCredentials?.accessToken?.trim() ||
      process.env.ZALO_OA_ACCESS_TOKEN?.trim();
    const userId = payload.externalThreadId?.trim();

    if (!token) {
      return {
        ok: false,
        providerMessageId: null,
        deliveryStatus: "failed",
        providerResponse: { error: "missing_env_credentials" },
        errorMessage: "Thiếu ZALO_OA_ACCESS_TOKEN trong biến môi trường server.",
      };
    }

    if (!userId) {
      return {
        ok: false,
        providerMessageId: null,
        deliveryStatus: "failed",
        providerResponse: { error: "missing_zalo_user_id" },
        errorMessage: "Hội thoại thiếu Zalo user_id (external_thread_id).",
      };
    }

    const res = await fetch("https://openapi.zalo.me/v3.0/oa/message/cs", {
      method: "POST",
      headers: {
        access_token: token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        recipient: { user_id: userId },
        message: { text: payload.content },
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const zaloErr = typeof json.error === "number" ? json.error : 0;

    if (!res.ok || zaloErr !== 0) {
      return {
        ok: false,
        providerMessageId: null,
        deliveryStatus: "failed",
        providerResponse: json,
        errorMessage: `Zalo OA API error ${zaloErr || res.status}: ${String(json.message ?? "")}`,
      };
    }

    const dataObj = (json.data ?? {}) as Record<string, unknown>;
    return {
      ok: true,
      providerMessageId: typeof dataObj.message_id === "string" ? dataObj.message_id : null,
      deliveryStatus: "sent",
      providerResponse: json,
    };
  }
}
