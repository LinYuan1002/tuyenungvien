"use server";

import { headers } from "next/headers";
import { checkRateLimit } from "@/lib/security/rate-limit";
import {
  connectWhatsAppWebBridge,
  disconnectWhatsAppWebBridge,
  getWhatsAppWebBridgeStatus,
  type WhatsAppWebBridgeStatus,
} from "@/modules/whatsapp-web/bridge-client";
import { canAccessLocalPairing } from "@/modules/whatsapp-web/local-pairing-access";

export type WhatsAppWebActionResult =
  | { ok: true; data: WhatsAppWebBridgeStatus }
  | { ok: false; error: { code: string; message: string } };

const ACCESS_DENIED: WhatsAppWebActionResult = {
  ok: false,
  error: {
    code: "FORBIDDEN_LOCAL_ONLY",
    message: "Trang kết nối WhatsApp Web chỉ mở trên máy chạy server nội bộ (localhost).",
  },
};

async function hasLocalAccess(accessToken?: string): Promise<boolean> {
  const requestHeaders = await headers();
  return canAccessLocalPairing(requestHeaders, accessToken);
}

function rateLimited(retryAfterSeconds: number): WhatsAppWebActionResult {
  return {
    ok: false,
    error: {
      code: "RATE_LIMITED",
      message: `Bạn thao tác quá nhanh. Vui lòng thử lại sau ${retryAfterSeconds} giây.`,
    },
  };
}

export async function fetchBridgeStatusAction(
  accessToken?: string
): Promise<WhatsAppWebActionResult> {
  try {
    if (!(await hasLocalAccess(accessToken))) return ACCESS_DENIED;
    const rate = checkRateLimit("wa-web-local:status", 300, 60_000);
    if (!rate.allowed) return rateLimited(rate.retryAfterSeconds);

    const data = await getWhatsAppWebBridgeStatus();
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      error: {
        code: "BRIDGE_STATUS_ERROR",
        message: "Không thể kiểm tra trạng thái WhatsApp Web Bridge.",
      },
    };
  }
}

export async function connectBridgeAction(
  forceNew = false,
  accessToken?: string
): Promise<WhatsAppWebActionResult> {
  try {
    if (!(await hasLocalAccess(accessToken))) return ACCESS_DENIED;
    const rate = checkRateLimit("wa-web-local:connect", 20, 60_000);
    if (!rate.allowed) return rateLimited(rate.retryAfterSeconds);

    const result = await connectWhatsAppWebBridge(forceNew === true);
    if (!result.ok) {
      return {
        ok: false,
        error: { code: result.errorCode, message: result.errorMessage },
      };
    }
    return { ok: true, data: result.data };
  } catch {
    return {
      ok: false,
      error: {
        code: "BRIDGE_CONNECT_ERROR",
        message: "Không thể khởi tạo kết nối WhatsApp Web.",
      },
    };
  }
}

export async function disconnectBridgeAction(
  accessToken?: string
): Promise<WhatsAppWebActionResult> {
  try {
    if (!(await hasLocalAccess(accessToken))) return ACCESS_DENIED;
    const rate = checkRateLimit("wa-web-local:disconnect", 10, 60_000);
    if (!rate.allowed) return rateLimited(rate.retryAfterSeconds);

    const result = await disconnectWhatsAppWebBridge();
    if (!result.ok) {
      return {
        ok: false,
        error: { code: result.errorCode, message: result.errorMessage },
      };
    }
    return { ok: true, data: result.data };
  } catch {
    return {
      ok: false,
      error: {
        code: "BRIDGE_DISCONNECT_ERROR",
        message: "Không thể ngắt kết nối WhatsApp Web.",
      },
    };
  }
}
