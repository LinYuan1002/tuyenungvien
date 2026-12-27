import "server-only";
import type { AdapterDeliveryResult } from "@/modules/omnichannel/types";
import { parseWhatsAppWebThreadId } from "@/modules/whatsapp-web/protocol";

/**
 * Server-only HTTP client for the self-hosted WhatsApp Web (QR) companion bridge.
 *
 * The bridge MUST run on a persistent Node process (local machine / VPS), NOT on
 * serverless functions, because WhatsApp Web linked-device sessions require a
 * long-lived WebSocket connection.
 */

const DEFAULT_BRIDGE_URL = "http://127.0.0.1:4311";
const STATUS_TIMEOUT_MS = 4_000;
const CONTROL_TIMEOUT_MS = 15_000;
const SEND_TIMEOUT_MS = 45_000;

export interface WhatsAppWebBridgeStatus {
  configured: boolean;
  available: boolean;
  status: string;
  connected: boolean;
  qrDataUrl: string | null;
  qrUpdatedAt: string | null;
  me: {
    id: string | null;
    name: string | null;
    number: string | null;
  } | null;
  hasAuth: boolean;
  lastError: string | null;
  lastDisconnectReason: string | null;
  connectedAt: string | null;
  startedAt: string | null;
  pendingInbound: number;
  callbackUrl: string | null;
  uptimeSec: number | null;
  bridgeVersion: string | null;
  error?: string | null;
}

type BridgeCallResult<T> =
  | { ok: true; data: T }
  | { ok: false; unavailable: boolean; errorCode: string; errorMessage: string; httpStatus: number };

function getBridgeSecret(): string {
  return process.env.WA_WEB_BRIDGE_SECRET?.trim() || "";
}

function getBridgeBaseUrl(): { ok: true; url: string } | { ok: false } {
  const raw = process.env.WA_WEB_BRIDGE_URL?.trim() || DEFAULT_BRIDGE_URL;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { ok: false };
    return { ok: true, url: parsed.toString().replace(/\/+$/, "") };
  } catch {
    return { ok: false };
  }
}

function offlineStatus(
  configured: boolean,
  status: string,
  error: string | null
): WhatsAppWebBridgeStatus {
  return {
    configured,
    available: false,
    status,
    connected: false,
    qrDataUrl: null,
    qrUpdatedAt: null,
    me: null,
    hasAuth: false,
    lastError: null,
    lastDisconnectReason: null,
    connectedAt: null,
    startedAt: null,
    pendingInbound: 0,
    callbackUrl: process.env.WA_BRIDGE_CALLBACK_URL?.trim() || null,
    uptimeSec: null,
    bridgeVersion: null,
    error,
  };
}

function normalizeBridgeStatus(data: Record<string, unknown>): WhatsAppWebBridgeStatus {
  const meRaw =
    data.me && typeof data.me === "object" && !Array.isArray(data.me)
      ? (data.me as Record<string, unknown>)
      : null;
  return {
    configured: true,
    available: true,
    status: typeof data.status === "string" ? data.status : "unknown",
    connected: data.connected === true,
    qrDataUrl:
      typeof data.qrDataUrl === "string" && data.qrDataUrl.startsWith("data:image/")
        ? data.qrDataUrl
        : null,
    qrUpdatedAt: typeof data.qrUpdatedAt === "string" ? data.qrUpdatedAt : null,
    me: meRaw
      ? {
          id: typeof meRaw.id === "string" ? meRaw.id : null,
          name: typeof meRaw.name === "string" ? meRaw.name : null,
          number: typeof meRaw.number === "string" ? meRaw.number : null,
        }
      : null,
    hasAuth: data.hasAuth === true,
    lastError: typeof data.lastError === "string" ? data.lastError : null,
    lastDisconnectReason:
      typeof data.lastDisconnectReason === "string" ? data.lastDisconnectReason : null,
    connectedAt: typeof data.connectedAt === "string" ? data.connectedAt : null,
    startedAt: typeof data.startedAt === "string" ? data.startedAt : null,
    pendingInbound: typeof data.pendingInbound === "number" ? data.pendingInbound : 0,
    callbackUrl: typeof data.callbackUrl === "string" ? data.callbackUrl : null,
    uptimeSec: typeof data.uptimeSec === "number" ? data.uptimeSec : null,
    bridgeVersion: typeof data.bridgeVersion === "string" ? data.bridgeVersion : null,
    error: null,
  };
}

async function callBridge<T>(
  path: string,
  options: { method: "GET" | "POST"; body?: Record<string, unknown>; timeoutMs?: number }
): Promise<BridgeCallResult<T>> {
  const secret = getBridgeSecret();
  if (secret.length < 16) {
    return {
      ok: false,
      unavailable: false,
      errorCode: "BRIDGE_NOT_CONFIGURED",
      errorMessage:
        "Chưa cấu hình WA_WEB_BRIDGE_SECRET (>= 16 ký tự) trên server Next.js.",
      httpStatus: 503,
    };
  }
  const base = getBridgeBaseUrl();
  if (!base.ok) {
    return {
      ok: false,
      unavailable: false,
      errorCode: "BRIDGE_CONFIG_INVALID",
      errorMessage: "WA_WEB_BRIDGE_URL không hợp lệ (chỉ hỗ trợ http/https).",
      httpStatus: 503,
    };
  }

  try {
    const response = await fetch(`${base.url}${path}`, {
      method: options.method,
      headers: {
        "x-bridge-secret": secret,
        Accept: "application/json",
        ...(options.body ? { "Content-Type": "application/json" } : {}),
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(options.timeoutMs ?? STATUS_TIMEOUT_MS),
    });

    const json = (await response.json().catch(() => null)) as
      | { ok?: boolean; data?: unknown; error?: { code?: string; message?: string } }
      | null;

    if (!response.ok || !json || json.ok !== true) {
      return {
        ok: false,
        unavailable: response.status >= 500 || response.status === 404,
        errorCode:
          typeof json?.error?.code === "string" ? json.error.code : "BRIDGE_REQUEST_FAILED",
        errorMessage:
          typeof json?.error?.message === "string"
            ? json.error.message
            : `Bridge trả về HTTP ${response.status}.`,
        httpStatus: response.status >= 400 && response.status < 500 ? response.status : 502,
      };
    }

    return { ok: true, data: json.data as T };
  } catch {
    return {
      ok: false,
      unavailable: true,
      errorCode: "BRIDGE_OFFLINE",
      errorMessage:
        "Không kết nối được WhatsApp Web Bridge cục bộ. Hãy chạy `npm run wa:bridge` trên máy/VPS có kết nối Internet và kiểm tra WA_WEB_BRIDGE_URL.",
      httpStatus: 503,
    };
  }
}

export async function getWhatsAppWebBridgeStatus(): Promise<WhatsAppWebBridgeStatus> {
  const secret = getBridgeSecret();
  if (secret.length < 16) {
    return offlineStatus(
      false,
      "not_configured",
      "Chưa cấu hình WA_WEB_BRIDGE_SECRET (>= 16 ký tự) trên server Next.js."
    );
  }

  const result = await callBridge<Record<string, unknown>>("/status", {
    method: "GET",
    timeoutMs: STATUS_TIMEOUT_MS,
  });

  if (!result.ok) {
    return offlineStatus(true, "bridge_offline", result.errorMessage);
  }
  return normalizeBridgeStatus(result.data ?? {});
}

export async function connectWhatsAppWebBridge(
  forceNew = false
): Promise<BridgeCallResult<WhatsAppWebBridgeStatus>> {
  const result = await callBridge<Record<string, unknown>>("/connect", {
    method: "POST",
    body: { forceNew: Boolean(forceNew) },
    timeoutMs: CONTROL_TIMEOUT_MS,
  });
  if (!result.ok) {
    return {
      ok: false,
      unavailable: result.unavailable,
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
      httpStatus: result.httpStatus,
    };
  }
  return { ok: true, data: normalizeBridgeStatus(result.data ?? {}) };
}

export async function disconnectWhatsAppWebBridge(): Promise<
  BridgeCallResult<WhatsAppWebBridgeStatus>
> {
  const result = await callBridge<Record<string, unknown>>("/logout", {
    method: "POST",
    timeoutMs: CONTROL_TIMEOUT_MS,
  });
  if (!result.ok) {
    return {
      ok: false,
      unavailable: result.unavailable,
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
      httpStatus: result.httpStatus,
    };
  }
  return { ok: true, data: normalizeBridgeStatus(result.data ?? {}) };
}

export function isWhatsAppWebBridgeConfigured(): boolean {
  return getBridgeSecret().length >= 16 && getBridgeBaseUrl().ok;
}

/**
 * Sends an ALREADY-APPROVED outbound message via the bridge.
 * Must only be called by MessageDeliveryService after both delivery gates pass.
 */
export async function sendViaWhatsAppWebBridge(params: {
  externalThreadId: string | null | undefined;
  content: string;
}): Promise<AdapterDeliveryResult> {
  const jid = parseWhatsAppWebThreadId(params.externalThreadId);
  if (!jid) {
    return {
      ok: false,
      providerMessageId: null,
      deliveryStatus: "failed",
      providerResponse: { error: "invalid_wa_web_jid", transport: "wa_web" },
      errorMessage: "Hội thoại WhatsApp Web thiếu hoặc sai mã người nhận (JID).",
    };
  }

  const result = await callBridge<{ providerMessageId?: unknown }>("/send", {
    method: "POST",
    body: { to: jid, text: params.content },
    timeoutMs: SEND_TIMEOUT_MS,
  });

  if (!result.ok) {
    return {
      ok: false,
      providerMessageId: null,
      deliveryStatus: "failed",
      providerResponse: {
        error: result.errorCode,
        http_status: result.httpStatus,
        transport: "wa_web",
      },
      errorMessage: result.errorMessage,
    };
  }

  return {
    ok: true,
    providerMessageId:
      typeof result.data?.providerMessageId === "string"
        ? result.data.providerMessageId
        : null,
    deliveryStatus: "sent",
    providerResponse: { transport: "wa_web", connected: true },
  };
}
