import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requireRole } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { connectWhatsAppWebBridge } from "@/modules/whatsapp-web/bridge-client";

export const runtime = "nodejs";
export const maxDuration = 30;

const connectSchema = z.object({
  forceNew: z.boolean().optional().default(false),
});

export async function POST(request: NextRequest) {
  try {
    const ctx = await requireRole(["SUPER_ADMIN", "ADMIN"]);

    const rate = checkRateLimit(`${ctx.user.id}:whatsapp-web:connect`, 20, 60_000);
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

    const body = await request.json().catch(() => ({}));
    const parsed = connectSchema.safeParse(body ?? {});
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Dữ liệu yêu cầu kết nối WhatsApp Web không hợp lệ.",
          },
        },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const result = await connectWhatsAppWebBridge(parsed.data.forceNew);
    if (!result.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: { code: result.errorCode, message: result.errorMessage },
        },
        { status: result.httpStatus, headers: { "Cache-Control": "no-store" } }
      );
    }

    // Delivery Service requires communication_channels.is_enabled = true.
    // Enable the shared "whatsapp" channel row once the bridge session is launched/connected.
    await ctx.supabase
      .from("communication_channels")
      .update({ is_enabled: true })
      .eq("code", "whatsapp");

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
          code: "WHATSAPP_WEB_CONNECT_ERROR",
          message: "Không thể khởi tạo kết nối WhatsApp Web.",
        },
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
