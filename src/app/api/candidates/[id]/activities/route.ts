import { NextRequest, NextResponse } from "next/server";
import { resolveServerSupabase } from "@/lib/supabase/resolve-client";
import {
  createActivitySchema,
  uuidParamSchema,
} from "@/modules/candidates/schema";
import {
  addCandidateActivity,
  handleSupabaseRouteError,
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
    const parsed = createActivitySchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Dữ liệu ghi chú / lịch chăm sóc không hợp lệ.",
            details: parsed.error.flatten().fieldErrors,
          },
        },
        { status: 400 }
      );
    }

    const { supabase } = await resolveServerSupabase();
    const record = await addCandidateActivity(supabase, parsedId.data, parsed.data);
    return NextResponse.json({ ok: true, data: record }, { status: 201 });
  } catch (error) {
    const { status, body } = handleSupabaseRouteError(error);
    return NextResponse.json(body, { status });
  }
}
