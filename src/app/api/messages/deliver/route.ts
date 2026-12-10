import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requirePermission } from "@/lib/auth/session";
import { deliverApprovedMessage, DeliveryServiceError } from "@/modules/omnichannel/delivery-service";

export const runtime = "nodejs";

// Notice: NEVER accepts raw message text — ONLY an approved approvalId!
const deliverSchema = z.object({
  approvalId: z.string().uuid("approvalId phải là UUID hợp lệ."),
});

export async function POST(request: NextRequest) {
  try {
    const ctx = await requirePermission("ai:approve_outbound");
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
    if (result.deliveryStatus === "failed") {
      return NextResponse.json(
        {
          ok: false,
          data: result,
          error: {
            code: result.idempotentReplay
              ? "DELIVERY_PREVIOUS_ATTEMPT_FAILED"
              : "DELIVERY_FAILED",
            message: result.idempotentReplay
              ? "Lần gửi trước thất bại. Hệ thống không tự gửi lại để tránh gửi trùng; cần kiểm tra trạng thái với nhà cung cấp trước khi thử lại."
              : "Nhà cung cấp từ chối gửi tin nhắn. Kiểm tra cấu hình hoặc phản hồi của kênh.",
          },
        },
        { status: result.idempotentReplay ? 409 : 502 }
      );
    }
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
