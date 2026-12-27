import { NextResponse } from "next/server";
import { AuthError, authErrorToResponse, requireRole } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { disconnectWhatsAppWebBridge } from "@/modules/whatsapp-web/bridge-client";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST() {
  try {
    const ctx = await requireRole(["SUPER_ADMIN", "ADMIN"]);

    const rate = checkRateLimit(`${ctx.user.id}:whatsapp-web:disconnect`, 10, 60_000);
    if (!rate.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "RATE_LIMITED",
            message: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít giây.",
          },
        },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSeconds), "Cache-Control": "no-store" },
        }
      );
    }

    const result = await disconnectWhatsAppWebBridge();
    if (!result.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: { code: result.errorCode, message: result.errorMessage },
        },
        { status: result.httpStatus, headers: { "Cache-Control": "no-store" } }
      );
    }

    await ctx.supabase.from("audit_logs").insert({
      actor_id: ctx.profile.id,
      actor_role: ctx.role,
      action: "WHATSAPP_WEB_DISCONNECTED",
      entity_type: "channel",
      metadata: { transport: "wa_web" },
    });

    return NextResponse.json(
      { ok: true, data: result.data },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "WHATSAPP_WEB_DISCONNECT_ERROR",
          message: "Không thể ngắt kết nối WhatsApp Web.",
        },
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
