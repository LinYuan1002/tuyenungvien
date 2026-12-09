import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { AuthError, authErrorToResponse, requirePermission } from "@/lib/auth/session";
import { ApprovalEngineError, reviseDraftAndInvalidate } from "@/modules/approvals/engine";

export const runtime = "nodejs";

const reviseSchema = z.object({
  editedDraftContent: z.string().trim().min(1, "Nội dung chỉnh sửa không được để trống.").max(5000),
  editedStaffTranslationVi: z.string().trim().max(5000).optional().nullable(),
  editReason: z.string().trim().max(500).optional().nullable(),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const ctx = await requirePermission("ai:consult");
    const { id } = await context.params;
    const body = await request.json().catch(() => null);
    const parsed = reviseSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Dữ liệu chỉnh sửa bản nháp không hợp lệ.",
            details: parsed.error.flatten(),
          },
        },
        { status: 400 }
      );
    }

    const result = await reviseDraftAndInvalidate(ctx, {
      approvalId: id,
      editedDraftContent: parsed.data.editedDraftContent,
      editedStaffTranslationVi: parsed.data.editedStaffTranslationVi,
      editReason: parsed.data.editReason,
    });

    return NextResponse.json({ ok: true, data: result });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    if (error instanceof ApprovalEngineError) {
      return NextResponse.json(
        { ok: false, error: { code: error.code, message: error.message } },
        { status: error.httpStatus }
      );
    }
    return NextResponse.json(
      { ok: false, error: { code: "DRAFT_REVISE_ERROR", message: "Không thể lưu phiên bản chỉnh sửa mới." } },
      { status: 500 }
    );
  }
}
