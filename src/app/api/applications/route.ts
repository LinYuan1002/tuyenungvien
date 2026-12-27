import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth/session";
import { classifyPostgrestError } from "@/lib/supabase/errors";
import { handleSupabaseRouteError } from "@/modules/candidates/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

/**
 * GET /api/applications
 * Lists candidate <-> job_order application records visible to the current role (RLS-scoped).
 * Candidate-linked PII: requires candidates:read and never exposes data across candidate scope.
 */
export async function GET() {
  try {
    const { supabase } = await requirePermission("candidates:read");
    const { data, error } = await supabase
      .from("applications")
      .select(
        "id, candidate_id, job_order_id, stage, ai_match_score, interview_scheduled_at, naitei_date, coe_submitted_at, created_at, candidates(full_name, candidate_code, jlpt_level), job_orders(title, company_name, order_code)"
      )
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      throw classifyPostgrestError(error, "hồ sơ ứng tuyển");
    }

    return NextResponse.json(
      { ok: true, data: data ?? [] },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    const { status, body } = handleSupabaseRouteError(error);
    return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
  }
}
