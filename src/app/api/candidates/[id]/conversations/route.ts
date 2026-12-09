import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth/session";
import {
  createConversationSchema,
  uuidParamSchema,
} from "@/modules/candidates/schema";
import {
  addCandidateConversation,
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
    const parsed = createConversationSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Dữ liệu lịch sử tư vấn không hợp lệ.",
            details: parsed.error.flatten().fieldErrors,
          },
        },
        { status: 400 }
      );
    }

    const { supabase } = await requirePermission("conversations:write");
    const record = await addCandidateConversation(supabase, parsedId.data, parsed.data);
    return NextResponse.json({ ok: true, data: record }, { status: 201 });
  } catch (error) {
    const { status, body } = handleSupabaseRouteError(error);
    return NextResponse.json(body, { status });
  }
}
