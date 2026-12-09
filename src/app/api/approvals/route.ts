import { NextRequest, NextResponse } from "next/server";
import { AuthError, authErrorToResponse, requirePermission } from "@/lib/auth/session";
import { ApprovalEngineError, listApprovalsWithRevisions } from "@/modules/approvals/engine";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    const ctx = await requirePermission("approvals:read");
    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");
    const approvalType = searchParams.get("approval_type");
    const limitParam = Number(searchParams.get("limit") ?? "50");

    const items = await listApprovalsWithRevisions(ctx, {
      status,
      approvalType,
      limit: Number.isFinite(limitParam) ? limitParam : 50,
    });

    return NextResponse.json({
      ok: true,
      data: {
        role: ctx.role,
        count: items.length,
        items,
      },
    });
  } catch (error) {
    if (error instanceof AuthError) return authErrorToResponse(error);
    if (error instanceof ApprovalEngineError) {
      return NextResponse.json(
        { ok: false, error: { code: error.code, message: error.message } },
        { status: error.httpStatus }
      );
    }
    return NextResponse.json(
      { ok: false, error: { code: "APPROVALS_LIST_ERROR", message: "Không thể tải hàng chờ phê duyệt." } },
      { status: 500 }
    );
  }
}
