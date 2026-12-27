import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requirePermission } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { deliverApprovedMessage, DeliveryServiceError } from "@/modules/omnichannel/delivery-service";

export const runtime = "nodejs";
export const maxDuration = 60;

// Notice: NEVER accepts raw message text — ONLY an approved approvalId!
const deliverSchema = z.object({
  approvalId: z.string().uuid("approvalId phải là UUID hợp lệ."),
  idempotencyKey: z.string().trim().min(4).max(160).optional().nullable(),
});

export async function POST(request: NextRequest) {
  try {
    const ctx = await requirePermission("ai:approve_outbound");
    const rate = checkRateLimit(`${ctx.user.id}:messages:deliver`, 30, 60_000);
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
          headers: { "Retry-After": String(rate.retryAfterSeconds) },
        }
      );
    }
    const body = await request.json().catch(() => null);
    const parsed = deliverSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Dữ liệu yêu cầu gửi tin nhắn đã duyệt không hợp lệ.",
            details: parsed.error.flatten(),
          },
        },
        { status: 400 }
      );
    }

    const result = await deliverApprovedMessage(ctx, parsed.data);
    return NextResponse.json({ ok: true, data: result });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    if (error instanceof DeliveryServiceError) {
      return NextResponse.json(
        { ok: false, error: { code: error.code, message: error.message } },
        { status: error.httpStatus }
      );
    }
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "DELIVERY_SERVICE_ERROR",
          message: "Không thể gửi tin nhắn qua Message Delivery Service.",
        },
      },
      { status: 500 }
    );
  }
}
