import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AuthError, requirePermission } from "@/lib/auth/session";
import { classifyPostgrestError, SupabaseServiceError } from "@/lib/supabase/errors";
import { PIPELINE_STAGES, TOKUTEI_SECTORS } from "@/lib/utils/tokutei";

const STATS_PAGE_SIZE = 1000;
const STATS_MAX_ROWS = 50_000;

interface CandidateStatRow {
  id: string;
  stage: string;
  tokutei_sector: string;
  created_at: string;
}

async function fetchAllCandidatesForStats(
  supabase: SupabaseClient
): Promise<CandidateStatRow[]> {
  const rows: CandidateStatRow[] = [];
  for (let from = 0; from < STATS_MAX_ROWS; from += STATS_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("candidates")
      .select("id, stage, tokutei_sector, created_at")
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + STATS_PAGE_SIZE - 1);
    if (error) {
      throw classifyPostgrestError(error, "bảng candidates");
    }
    const batch = (data ?? []) as CandidateStatRow[];
    rows.push(...batch);
    if (batch.length < STATS_PAGE_SIZE) break;
  }
  return rows;
}

export type QueryState<T> =
  | { status: "success"; data: T }
  | { status: "empty"; data: T }
  | { status: "error"; code: string; message: string; hint: string };

export interface OverviewMetrics {
  totals: {
    candidates: number;
    openJobOrders: number;
    applications: number;
    pendingApprovals: number;
  };
  pipelineBreakdown: Array<{
    key: string;
    labelVi: string;
    labelJa: string;
    count: number;
  }>;
  sectorBreakdown: Array<{
    code: string;
    nameVi: string;
    count: number;
  }>;
  recentCandidates: Array<{
    id: string;
    candidate_code: string | null;
    full_name: string;
    tokutei_sector: string;
    jlpt_level: string;
    stage: string;
    location_status: string;
    ai_match_score: number | null;
    created_at: string;
  }>;
  recentActivities: Array<{
    id: string;
    activity_type: string;
    title: string;
    description: string | null;
    created_at: string;
  }>;
  fetchedAt: string;
}

export interface JobOrderRow {
  id: string;
  order_code: string;
  title: string;
  company_name: string;
  rso_name: string | null;
  tokutei_sector: string;
  prefecture: string;
  city: string | null;
  required_jlpt: string;
  headcount: number;
  base_salary_jpy: number | null;
  housing_support: boolean;
  status: string;
  requirements_json: Record<string, unknown> | null;
  deadline_at: string | null;
  created_at: string;
}

export interface ApplicationRow {
  id: string;
  candidate_id: string;
  job_order_id: string;
  stage: string;
  ai_match_score: number | null;
  interview_scheduled_at: string | null;
  naitei_date: string | null;
  coe_submitted_at: string | null;
  created_at: string;
  candidates?: { full_name: string; candidate_code: string | null; jlpt_level: string } | null;
  job_orders?: { title: string; company_name: string; order_code: string } | null;
}

export interface ApprovalRow {
  id: string;
  entity_type: string;
  entity_id: string;
  approval_type: string;
  status: string;
  request_notes: string | null;
  decision_notes: string | null;
  created_at: string;
  decided_at: string | null;
}

function toErrorState<T>(error: unknown): QueryState<T> {
  if (error instanceof AuthError) {
    return {
      status: "error",
      code: error.code,
      message: error.message,
      hint:
        error.httpStatus === 401
          ? "Vui lòng đăng nhập lại tại /login."
          : "Liên hệ quản trị viên để được cấp quyền truy cập phù hợp.",
    };
  }
  if (error instanceof SupabaseServiceError) {
    return {
      status: "error",
      code: error.code,
      message: error.message,
      hint: error.hint,
    };
  }
  return {
    status: "error",
    code: "UNKNOWN_ERROR",
    message: "Không thể tải dữ liệu từ Supabase.",
    hint: "Kiểm tra kết nối mạng, biến môi trường .env.local và trạng thái SQL migration.",
  };
}

export async function fetchOverviewMetrics(): Promise<QueryState<OverviewMetrics>> {
  try {
    const { supabase: admin } = await requirePermission("dashboard:view");

    const [
      candidatesRes,
      allStatsCandidates,
      jobsRes,
      appsRes,
      approvalsRes,
      activitiesRes,
    ] = await Promise.all([
      admin
        .from("candidates")
        .select(
          "id, candidate_code, full_name, tokutei_sector, jlpt_level, stage, location_status, ai_match_score, created_at"
        )
        .order("created_at", { ascending: false })
        .limit(8),
      fetchAllCandidatesForStats(admin),
      admin
        .from("job_orders")
        .select("id", { count: "exact", head: true })
        .eq("status", "open"),
      admin
        .from("applications")
        .select("id", { count: "exact", head: true }),
      admin
        .from("approvals")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending"),
      admin
        .from("activities")
        .select("id, activity_type, title, description, created_at")
        .order("created_at", { ascending: false })
        .limit(6),
    ]);

    if (candidatesRes.error) {
      throw classifyPostgrestError(candidatesRes.error, "bảng candidates");
    }
    if (jobsRes.error) {
      throw classifyPostgrestError(jobsRes.error, "bảng job_orders");
    }
    if (appsRes.error) {
      throw classifyPostgrestError(appsRes.error, "bảng applications");
    }
    if (approvalsRes.error) {
      throw classifyPostgrestError(approvalsRes.error, "bảng approvals");
    }
    if (activitiesRes.error) {
      throw classifyPostgrestError(activitiesRes.error, "bảng activities");
    }

    const candidates = candidatesRes.data ?? [];
    const totalCandidates = allStatsCandidates.length;
    const totalOpenJobs = jobsRes.count ?? 0;
    const totalApplications = appsRes.count ?? 0;
    const totalPendingApprovals = approvalsRes.count ?? 0;

    const stageCounts = new Map<string, number>();
    for (const c of allStatsCandidates) {
      stageCounts.set(c.stage, (stageCounts.get(c.stage) ?? 0) + 1);
    }

    const pipelineBreakdown = PIPELINE_STAGES.map((stage) => ({
      key: stage.key,
      labelVi: stage.labelVi,
      labelJa: stage.labelJa,
      count: stageCounts.get(stage.key) ?? 0,
    }));

    const sectorCounts = new Map<string, number>();
    for (const c of allStatsCandidates) {
      sectorCounts.set(
        c.tokutei_sector,
        (sectorCounts.get(c.tokutei_sector) ?? 0) + 1
      );
    }

    const sectorNameMap = new Map(
      TOKUTEI_SECTORS.map((s) => [s.code, s.nameVi])
    );

    const sectorBreakdown = Array.from(sectorCounts.entries())
      .map(([code, count]) => ({
        code,
        nameVi: sectorNameMap.get(code) ?? code,
        count,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    const payload: OverviewMetrics = {
      totals: {
        candidates: totalCandidates,
        openJobOrders: totalOpenJobs,
        applications: totalApplications,
        pendingApprovals: totalPendingApprovals,
      },
      pipelineBreakdown,
      sectorBreakdown,
      recentCandidates: candidates,
      recentActivities: activitiesRes.data ?? [],
      fetchedAt: new Date().toISOString(),
    };

    const isEmpty =
      totalCandidates === 0 &&
      totalOpenJobs === 0 &&
      totalApplications === 0 &&
      totalPendingApprovals === 0;

    return {
      status: isEmpty ? "empty" : "success",
      data: payload,
    };
  } catch (error) {
    return toErrorState<OverviewMetrics>(error);
  }
}

export async function fetchJobOrders(): Promise<QueryState<JobOrderRow[]>> {
  try {
    const { supabase: admin } = await requirePermission("dashboard:view");
    const { data, error } = await admin
      .from("job_orders")
      .select(
        "id, order_code, title, company_name, rso_name, tokutei_sector, prefecture, city, required_jlpt, headcount, base_salary_jpy, housing_support, status, requirements_json, deadline_at, created_at"
      )
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      throw classifyPostgrestError(error, "đơn tuyển");
    }

    const rows = (data ?? []) as JobOrderRow[];
    return { status: rows.length === 0 ? "empty" : "success", data: rows };
  } catch (error) {
    return toErrorState<JobOrderRow[]>(error);
  }
}

export async function fetchApplications(): Promise<QueryState<ApplicationRow[]>> {
  try {
    const { supabase: admin } = await requirePermission("dashboard:view");
    const { data, error } = await admin
      .from("applications")
      .select(
        "id, candidate_id, job_order_id, stage, ai_match_score, interview_scheduled_at, naitei_date, coe_submitted_at, created_at, candidates(full_name, candidate_code, jlpt_level), job_orders(title, company_name, order_code)"
      )
      .order("created_at", { ascending: false })
      .limit(50);

    if (error) {
      throw classifyPostgrestError(error, "hồ sơ ứng tuyển");
    }

    const rows = (data ?? []) as unknown as ApplicationRow[];
    return { status: rows.length === 0 ? "empty" : "success", data: rows };
  } catch (error) {
    return toErrorState<ApplicationRow[]>(error);
  }
}

export async function fetchApprovals(): Promise<QueryState<ApprovalRow[]>> {
  try {
    const { supabase: admin } = await requirePermission("dashboard:view");
    const { data, error } = await admin
      .from("approvals")
      .select(
        "id, entity_type, entity_id, approval_type, status, request_notes, decision_notes, created_at, decided_at"
      )
      .order("created_at", { ascending: false })
      .limit(50);

    if (error) {
      throw classifyPostgrestError(error, "yêu cầu phê duyệt");
    }

    const rows = (data ?? []) as ApprovalRow[];
    return { status: rows.length === 0 ? "empty" : "success", data: rows };
  } catch (error) {
    return toErrorState<ApprovalRow[]>(error);
  }
}

export async function fetchCandidatesList() {
  try {
    const { supabase: admin } = await requirePermission("dashboard:view");
    const { data, error } = await admin
      .from("candidates")
      .select(
        "id, candidate_code, full_name, full_name_kana, email, phone, jlpt_level, tokutei_sector, tokutei_cert_passed, location_status, current_prefecture, visa_expires_at, stage, ai_match_score, created_at"
      )
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      throw classifyPostgrestError(error, "ứng viên");
    }

    const rows = data ?? [];
    return {
      status: rows.length === 0 ? ("empty" as const) : ("success" as const),
      data: rows,
    };
  } catch (error) {
    return toErrorState<
      Array<{
        id: string;
        candidate_code: string | null;
        full_name: string;
        full_name_kana: string | null;
        email: string | null;
        phone: string | null;
        jlpt_level: string;
        tokutei_sector: string;
        tokutei_cert_passed: boolean;
        location_status: string;
        current_prefecture: string | null;
        visa_expires_at: string | null;
        stage: string;
        ai_match_score: number | null;
        created_at: string;
      }>
    >(error);
  }
}
