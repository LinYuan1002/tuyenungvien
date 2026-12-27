import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth/session";
import {
  deleteRequestSchema,
  uuidParamSchema,
} from "@/modules/candidates/schema";
import {
  handleSupabaseRouteError,
  requestCandidateDeletion,
} from "@/modules/candidates/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const parsedId = uuidParamSchema.safeParse(id);
    if (!parsedId.success) {
      return NextResponse.json(
        { ok: false, error: { code: "INVALID_ID", message: "ID ứng viên không hợp lệ." } },
        { status: 400 }
      );
    }

    const json = await request.json().catch(() => null);
    const parsed = deleteRequestSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: parsed.error.issues[0]?.message ?? "Lý do yêu cầu xóa không hợp lệ.",
          },
        },
        { status: 400 }
      );
    }

    const ctx = await requirePermission("candidates:request_delete");
    const approval = await requestCandidateDeletion(
      ctx.supabase,
      parsedId.data,
      parsed.data,
      ctx.profile.id
    );
    return NextResponse.json({ ok: true, data: approval }, { status: 201 });
  } catch (error) {
    const { status, body } = handleSupabaseRouteError(error);
    return NextResponse.json(body, { status });
  }
}
