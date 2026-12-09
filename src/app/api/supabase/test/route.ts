import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth/session";
import { classifyPostgrestError } from "@/lib/supabase/errors";
import { handleSupabaseRouteError } from "@/modules/candidates/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const startedAt = Date.now();

  try {
    const { supabase, role } = await requirePermission("system:diagnostics");
    const { count, error } = await supabase
      .from("candidates")
      .select("id", { count: "exact" })
      .limit(1);

    if (error) {
      throw classifyPostgrestError(error, "bảng candidates");
    }

    return NextResponse.json(
      {
        ok: true,
        connected: true,
        schemaReady: true,
        authMode: "user_rls",
        role,
        candidatesCount: count ?? 0,
        latencyMs: Date.now() - startedAt,
      },
      { status: 200 }
    );
  } catch (error) {
    const { status, body } = handleSupabaseRouteError(error);
    return NextResponse.json(body, { status });
  }
}
