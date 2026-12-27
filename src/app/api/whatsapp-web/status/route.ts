import { NextResponse } from "next/server";
import { AuthError, authErrorToResponse, requireRole } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getWhatsAppWebBridgeStatus } from "@/modules/whatsapp-web/bridge-client";

export const runtime = "nodejs";
export const maxDuration = 30;

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

export async function GET() {
  try {
    const ctx = await requireRole(["SUPER_ADMIN", "ADMIN"]);

    const rate = checkRateLimit(`${ctx.user.id}:whatsapp-web:status`, 180, 60_000);
    if (!rate.allowed) {
      return jsonNoStore(
        {
          ok: false,
          error: {
            code: "RATE_LIMITED",
            message: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít giây.",
          },
        },
        429
      );
    }

    const status = await getWhatsAppWebBridgeStatus();
    return jsonNoStore({ ok: true, data: status });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return jsonNoStore(
      {
        ok: false,
        error: {
          code: "WHATSAPP_WEB_STATUS_ERROR",
          message: "Không thể kiểm tra trạng thái WhatsApp Web Bridge.",
        },
      },
      500
    );
  }
}
