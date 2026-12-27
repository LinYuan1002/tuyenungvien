import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { ingestVerifiedWebhookMessage } from "@/modules/omnichannel/inbound-ingest";
import {
  WA_WEB_MIN_SECRET_LENGTH,
  buildWhatsAppWebEventId,
  buildWhatsAppWebThreadId,
  normalizeWhatsAppJid,
  sanitizeBridgeSenderName,
  verifyWhatsAppWebBridgeSignature,
} from "@/modules/whatsapp-web/protocol";

export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

const inboundSchema = z.object({
  jid: z.string().trim().min(5).max(80),
  messageId: z.string().trim().min(1).max(160),
  senderName: z.string().trim().max(160).optional().nullable(),
  content: z.string().trim().min(1).max(5000),
  receivedAt: z.string().trim().max(64).optional().nullable(),
});

function normalizeReceivedAt(raw: string | null | undefined): string {
  if (!raw) return new Date().toISOString();
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

/**
 * Internal callback endpoint for the self-hosted WhatsApp Web bridge.
 * Authenticated ONLY by HMAC-SHA256 (`x-wa-bridge-signature`) using WA_WEB_BRIDGE_SECRET.
 * Public through middleware (classifyRoute = public_route) and fails closed if secret missing.
 */
export async function POST(request: NextRequest) {
  try {
    const secret = process.env.WA_WEB_BRIDGE_SECRET?.trim() || "";
    if (secret.length < WA_WEB_MIN_SECRET_LENGTH) {
      return jsonNoStore(
        {
          ok: false,
          error: {
            code: "BRIDGE_NOT_CONFIGURED",
            message: "Server chưa cấu hình WA_WEB_BRIDGE_SECRET để xác thực WhatsApp Web Bridge.",
          },
        },
        503
      );
    }

    const rawBody = await request.text();
    const signature = request.headers.get("x-wa-bridge-signature");
    if (!verifyWhatsAppWebBridgeSignature(rawBody, signature, secret)) {
      return jsonNoStore(
        {
          ok: false,
          error: { code: "INVALID_SIGNATURE", message: "Chữ ký HMAC của bridge không hợp lệ." },
        },
        401
      );
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      return jsonNoStore(
        {
          ok: false,
          error: { code: "INVALID_JSON", message: "Body không phải JSON hợp lệ." },
        },
        400
      );
    }

    const parsed = inboundSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return jsonNoStore(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Dữ liệu tin nhắn WhatsApp Web không hợp lệ.",
            details: parsed.error.flatten(),
          },
        },
        400
      );
    }

    const jid = normalizeWhatsAppJid(parsed.data.jid);
    const externalThreadId = jid ? buildWhatsAppWebThreadId(jid) : null;
    if (!jid || !externalThreadId) {
      return jsonNoStore(
        {
          ok: false,
          error: { code: "INVALID_JID", message: "JID WhatsApp không hợp lệ (chỉ hỗ trợ chat 1-1)." },
        },
        400
      );
    }

    const content = parsed.data.content.trim();
    if (!content) {
      return jsonNoStore(
        {
          ok: false,
          error: { code: "EMPTY_CONTENT", message: "Nội dung tin nhắn không được để trống." },
        },
        400
      );
    }

    const senderName = sanitizeBridgeSenderName(parsed.data.senderName, jid.split("@")[0] ?? "WhatsApp Candidate");

    const result = await ingestVerifiedWebhookMessage({
      event: {
        channelCode: "whatsapp",
        externalThreadId,
        externalMessageId: buildWhatsAppWebEventId(parsed.data.messageId),
        senderName,
        content,
        detectedLanguageHint: null,
        receivedAt: normalizeReceivedAt(parsed.data.receivedAt),
        rawMetadata: {
          transport: "wa_web",
          wa_from: jid,
          wa_jid: jid,
        },
      },
      rawPayload: parsedJson,
      signatureValid: true,
    });

    return jsonNoStore({ ok: true, data: result });
  } catch (error) {
    console.error(
      "[whatsapp-web/inbound] Ingest failed:",
      error instanceof Error ? error.message : error
    );
    return jsonNoStore(
      {
        ok: false,
        error: {
          code: "INBOUND_INGEST_FAILED",
          message: "Không thể xử lý tin nhắn WhatsApp Web vào Inbox.",
        },
      },
      500
    );
  }
}
