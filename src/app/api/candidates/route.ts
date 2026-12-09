import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth/session";
import {
  createCandidateSchema,
  listCandidatesQuerySchema,
} from "@/modules/candidates/schema";
import {
  createCandidate,
  handleSupabaseRouteError,
  listCandidates,
} from "@/modules/candidates/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const searchParams = Object.fromEntries(request.nextUrl.searchParams.entries());
    const parsedQuery = listCandidatesQuerySchema.safeParse(searchParams);

    if (!parsedQuery.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "INVALID_QUERY",
            message: "Tham số truy vấn danh sách ứng viên không hợp lệ.",
            details: parsedQuery.error.flatten().fieldErrors,
          },
        },
        { status: 400 }
      );
    }

    const { supabase } = await requirePermission("candidates:read");
    const result = await listCandidates(supabase, parsedQuery.data);

    return NextResponse.json(
      {
        ok: true,
        data: result.items,
        pagination: {
          total: result.total,
          limit: parsedQuery.data.limit,
          offset: parsedQuery.data.offset,
        },
      },
      { status: 200 }
    );
  } catch (error) {
    const { status, body } = handleSupabaseRouteError(error);
    return NextResponse.json(body, { status });
  }
}

export async function POST(request: NextRequest) {
  try {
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

    const parsed = createCandidateSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Dữ liệu ứng viên không hợp lệ.",
            details: parsed.error.flatten().fieldErrors,
          },
        },
        { status: 400 }
      );
    }

    const { supabase } = await requirePermission("candidates:create");
    const candidate = await createCandidate(supabase, parsed.data);

    return NextResponse.json({ ok: true, data: candidate }, { status: 201 });
  } catch (error) {
    const { status, body } = handleSupabaseRouteError(error);
    return NextResponse.json(body, { status });
  }
}
