import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requireAuth } from "@/lib/auth/session";
import { ApprovalEngineError, decideApproval } from "@/modules/approvals/engine";

export const runtime = "nodejs";

const decideSchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  expectedContentSha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/, "expectedContentSha256 phải là chuỗi hex 64 ký tự.")
    .optional()
    .nullable(),
  decisionNotes: z.string().max(1000).optional().nullable(),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requireAuth();
    const { id } = await context.params;
    const idCheck = z.string().uuid("ID phê duyệt không hợp lệ.").safeParse(id);
    if (!idCheck.success) {
      return NextResponse.json(
        {
          ok: false,
          error: { code: "INVALID_ID", message: "ID phê duyệt không hợp lệ." },
        },
        { status: 400 }
      );
    }
    const body = await request.json().catch(() => null);
    const parsed = decideSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Dữ liệu quyết định phê duyệt không hợp lệ.",
            details: parsed.error.flatten(),
          },
        },
        { status: 400 }
      );
    }

    const updated = await decideApproval(ctx, {
      approvalId: idCheck.data,
      decision: parsed.data.decision,
      expectedContentSha256: parsed.data.expectedContentSha256,
      decisionNotes: parsed.data.decisionNotes,
    });

    return NextResponse.json({ ok: true, data: updated });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    if (error instanceof ApprovalEngineError) {
      return NextResponse.json(
        { ok: false, error: { code: error.code, message: error.message } },
        { status: error.httpStatus }
      );
    }
    return NextResponse.json(
      { ok: false, error: { code: "APPROVAL_DECIDE_ERROR", message: "Không thể xử lý quyết định phê duyệt." } },
      { status: 500 }
    );
  }
}
