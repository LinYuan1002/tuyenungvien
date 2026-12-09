import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth/session";
import { classifyPostgrestError } from "@/lib/supabase/errors";
import { handleSupabaseRouteError } from "@/modules/candidates/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { supabase } = await requirePermission("n8n:view_executions");

    const [logsRes, alertsRes] = await Promise.all([
      supabase
        .from("audit_logs")
        .select("id, action, entity_id, after_data, metadata, created_at")
        .eq("entity_type", "n8n_candidate_intake")
        .order("created_at", { ascending: false })
        .limit(20),
      supabase
        .from("activities")
        .select("id, candidate_id, title, description, payload, created_at")
        .eq("activity_type", "n8n_event")
        .order("created_at", { ascending: false })
        .limit(15),
    ]);

    if (logsRes.error) {
      throw classifyPostgrestError(logsRes.error, "audit_logs");
    }
    if (alertsRes.error) {
      throw classifyPostgrestError(alertsRes.error, "activities");
    }

    return NextResponse.json(
      {
        ok: true,
        executions: logsRes.data ?? [],
        notifications: alertsRes.data ?? [],
      },
      { status: 200 }
    );
  } catch (error) {
    const { status, body } = handleSupabaseRouteError(error);
    return NextResponse.json(body, { status });
  }
}
