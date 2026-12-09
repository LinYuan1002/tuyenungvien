import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth/session";
import {
  updateCandidateSchema,
  uuidParamSchema,
} from "@/modules/candidates/schema";
import {
  deleteCandidate,
  getCandidateById,
  handleSupabaseRouteError,
  updateCandidate,
} from "@/modules/candidates/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function GET(_request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const parsedId = uuidParamSchema.safeParse(id);
    if (!parsedId.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "INVALID_ID",
            message: parsedId.error.issues[0]?.message ?? "ID không hợp lệ.",
          },
        },
        { status: 400 }
      );
    }

    const { supabase } = await requirePermission("candidates:read");
    const candidate = await getCandidateById(supabase, parsedId.data);

    return NextResponse.json({ ok: true, data: candidate }, { status: 200 });
  } catch (error) {
    const { status, body } = handleSupabaseRouteError(error);
    return NextResponse.json(body, { status });
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const parsedId = uuidParamSchema.safeParse(id);
    if (!parsedId.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "INVALID_ID",
            message: parsedId.error.issues[0]?.message ?? "ID không hợp lệ.",
          },
        },
        { status: 400 }
      );
    }

    const json = await request.json().catch(() => null);
    if (!json || typeof json !== "object") {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "INVALID_JSON",
            message: "Body yêu cầu phải là JSON hợp lệ.",
          },
        },
        { status: 400 }
      );
    }

    const parsed = updateCandidateSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Dữ liệu cập nhật ứng viên không hợp lệ.",
            details: parsed.error.flatten().fieldErrors,
          },
        },
        { status: 400 }
      );
    }

    const { supabase } = await requirePermission("candidates:update");
    const updated = await updateCandidate(supabase, parsedId.data, parsed.data);

    return NextResponse.json({ ok: true, data: updated }, { status: 200 });
  } catch (error) {
    const { status, body } = handleSupabaseRouteError(error);
    return NextResponse.json(body, { status });
  }
}

export async function DELETE(_request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const parsedId = uuidParamSchema.safeParse(id);
    if (!parsedId.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "INVALID_ID",
            message: parsedId.error.issues[0]?.message ?? "ID không hợp lệ.",
          },
        },
        { status: 400 }
      );
    }

    const { supabase } = await requirePermission("candidates:delete");
    const result = await deleteCandidate(supabase, parsedId.data);

    return NextResponse.json({ ok: true, data: result }, { status: 200 });
  } catch (error) {
    const { status, body } = handleSupabaseRouteError(error);
    return NextResponse.json(body, { status });
  }
}
