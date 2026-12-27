import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Pure protocol helpers for the self-hosted WhatsApp Web (QR linked-device) bridge.
 *
 * Security invariants:
 * - Every bridge -> Recruitment OS inbound request MUST be HMAC-SHA256 signed with
 *   WA_WEB_BRIDGE_SECRET and verified with timing-safe comparison.
 * - JIDs are strictly validated before being persisted or used as outbound targets.
 * - WA Web conversations are tagged via `metadata.transport = "wa_web"` AND a
 *   `waweb:` external thread prefix, keeping them isolated from Official Cloud API threads.
 */

export const WA_WEB_THREAD_PREFIX = "waweb:";
export const WA_WEB_EVENT_PREFIX = "waweb:";
export const WA_WEB_MIN_SECRET_LENGTH = 16;

const WA_JID_RE = /^(\d{5,20})@(s\.whatsapp\.net|lid|c\.us)$/;

/**
 * Normalizes a WhatsApp direct-chat JID. Accepts:
 * - bare phone digits: "6281234567890" -> "6281234567890@s.whatsapp.net"
 * - "6281234567890@s.whatsapp.net"
 * - "123456789012345@lid"
 * - legacy "6281234567890@c.us" -> normalized to "@s.whatsapp.net"
 * Rejects groups (@g.us), broadcasts, newsletters, control chars, etc.
 */
export function normalizeWhatsAppJid(input: string | null | undefined): string | null {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 80) return null;

  if (/^\d{5,20}$/.test(trimmed)) {
    return `${trimmed}@s.whatsapp.net`;
  }

  const match = WA_JID_RE.exec(trimmed);
  if (!match) return null;
  const domain = match[2] === "c.us" ? "s.whatsapp.net" : match[2];
  return `${match[1]}@${domain}`;
}

export function buildWhatsAppWebThreadId(jidInput: string): string | null {
  const jid = normalizeWhatsAppJid(jidInput);
  return jid ? `${WA_WEB_THREAD_PREFIX}${jid}` : null;
}

export function parseWhatsAppWebThreadId(threadId: string | null | undefined): string | null {
  if (typeof threadId !== "string" || !threadId.startsWith(WA_WEB_THREAD_PREFIX)) {
    return null;
  }
  return normalizeWhatsAppJid(threadId.slice(WA_WEB_THREAD_PREFIX.length));
}

export function buildWhatsAppWebEventId(messageId: string): string {
  const cleaned =
    typeof messageId === "string"
      ? messageId.trim().replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 120)
      : "";
  return `${WA_WEB_EVENT_PREFIX}${cleaned || "unknown"}`;
}

export function isWhatsAppWebConversation(input: {
  metadata?: unknown;
  external_thread_id?: string | null;
}): boolean {
  if (
    typeof input.external_thread_id === "string" &&
    input.external_thread_id.startsWith(WA_WEB_THREAD_PREFIX) &&
    parseWhatsAppWebThreadId(input.external_thread_id) !== null
  ) {
    return true;
  }
  if (input.metadata && typeof input.metadata === "object" && !Array.isArray(input.metadata)) {
    return (input.metadata as Record<string, unknown>).transport === "wa_web";
  }
  return false;
}

export function sanitizeBridgeSenderName(name: unknown, fallback: string): string {
  if (typeof name !== "string") return fallback.slice(0, 160) || "WhatsApp Candidate";
  const cleaned = name
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
  return cleaned || fallback.slice(0, 160) || "WhatsApp Candidate";
}

export function signWhatsAppWebBridgePayload(secret: string, rawBody: string): string {
  return `sha256=${createHmac("sha256", secret).update(rawBody, "utf8").digest("hex")}`;
}

/**
 * Verifies `x-wa-bridge-signature: sha256=<hex>` timing-safely.
 */
export function verifyWhatsAppWebBridgeSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string | undefined
): boolean {
  if (!secret || secret.length < WA_WEB_MIN_SECRET_LENGTH || !signatureHeader) return false;
  const trimmed = signatureHeader.trim();
  if (!trimmed.startsWith("sha256=")) return false;

  const providedHex = trimmed.slice("sha256=".length).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(providedHex)) return false;

  const expectedHex = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const provided = Buffer.from(providedHex, "hex");
  const expected = Buffer.from(expectedHex, "hex");
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}
