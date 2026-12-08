import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { classifyPostgrestError } from "@/lib/supabase/errors";
import { handleSupabaseRouteError } from "@/modules/candidates/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const startedAt = Date.now();

  try {
    const admin = createSupabaseAdminClient();
    const { count, error } = await admin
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
