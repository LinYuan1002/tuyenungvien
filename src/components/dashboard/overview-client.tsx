"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Users,
  Briefcase,
  FileCheck2,
  ShieldCheck,
  RefreshCw,
  ArrowUpRight,
  CheckCircle2,
} from "lucide-react";
import type { OverviewMetrics, QueryState } from "@/lib/dashboard/queries";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  StatusBadge,
} from "@/components/shared/data-states";

type ClientState =
  | { status: "loading" }
  | { status: "success"; data: OverviewMetrics }
  | { status: "empty"; data: OverviewMetrics }
  | { status: "error"; code: string; message: string; hint: string };

function toClientState(result: QueryState<OverviewMetrics>): ClientState {
  if (result.status === "error") {
    return {
      status: "error",
      code: result.code,
      message: result.message,
      hint: result.hint,
    };
  }
  return result.status === "empty"
    ? { status: "empty", data: result.data }
    : { status: "success", data: result.data };
}

export function OverviewClient({
  initialResult,
}: {
  initialResult?: QueryState<OverviewMetrics>;
}) {
  const [state, setState] = useState<ClientState>(() =>
    initialResult ? toClientState(initialResult) : { status: "loading" }
  );
  const [refreshing, setRefreshing] = useState(false);

  const loadOverview = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setState({ status: "loading" });
    }

    try {
      const res = await fetch("/api/dashboard/overview", {
        cache: "no-store",
      });
      const json = await res.json();

      if (!res.ok || !json.ok) {
        setState({
          status: "error",
          code: json?.error?.code ?? `HTTP_${res.status}`,
          message:
            json?.error?.message ?? "Không thể tải số liệu tổng quan từ Supabase.",
          hint:
            json?.error?.hint ??
            "Kiểm tra kết nối Supabase và đảm bảo đã chạy SQL migrations.",
        });
      } else {
        setState({
          status: json.status === "empty" ? "empty" : "success",
          data: json.data as OverviewMetrics,
        });
      }
    } catch {
      setState({
        status: "error",
        code: "NETWORK_ERROR",
        message: "Mất kết nối tới API tổng quan (/api/dashboard/overview).",
        hint: "Kiểm tra server Next.js đang chạy và kết nối mạng.",
      });
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    // Initial data was already server-rendered; only fetch on manual actions.
    if (initialResult) return;
    void loadOverview(false);
  }, [initialResult, loadOverview]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        description="Số liệu vận hành tuyển dụng Tokutei trực tiếp từ Supabase (không dùng dữ liệu giả lập)."
        actions={
          <button
            type="button"
            onClick={() => void loadOverview(true)}
            disabled={refreshing || state.status === "loading"}
            className="btn-primary disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
            />
            Làm mới dữ liệu
          </button>
        }
      />

      {state.status === "loading" && <LoadingState />}

      {state.status === "error" && (
        <ErrorState
          code={state.code}
          message={state.message}
          hint={state.hint}
          onRetry={() => void loadOverview(false)}
        />
      )}

      {state.status === "empty" && (
        <div className="space-y-6">
          <div className="flex items-center gap-2.5 rounded-2xl border border-[#cfe4dc] bg-white/80 px-4 py-3 text-xs text-teal-800 shadow-2xs">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#d4eedf] text-[#145a41]">
              <CheckCircle2 className="h-3.5 w-3.5" />
            </span>
            <span>
              Đã kết nối Supabase thành công. Hiện chưa có bản ghi nào trong hệ thống.
            </span>
          </div>
          <EmptyState
            title="Chưa có dữ liệu tuyển dụng"
            description="Cơ sở dữ liệu Supabase đã sẵn sàng nhưng chưa có ứng viên, đơn tuyển hoặc hồ sơ ứng tuyển. Hãy thêm ứng viên mới hoặc nạp dữ liệu thử nghiệm ở môi trường dev."
            action={
              <Link href="/candidates" className="btn-primary">
                Đi tới Candidates
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            }
          />
        </div>
      )}

      {state.status === "success" && (
        <OverviewSuccessView data={state.data} />
      )}
    </div>
  );
}

function OverviewSuccessView({ data }: { data: OverviewMetrics }) {
  const maxStageCount = Math.max(
    1,
    ...data.pipelineBreakdown.map((s) => s.count)
  );
  const maxSectorCount = Math.max(
    1,
    ...data.sectorBreakdown.map((s) => s.count)
  );

  const kpis = [
    {
      label: "Tổng số ứng viên",
      value: data.totals.candidates,
      href: "/candidates",
      icon: Users,
      sub: "Hồ sơ cá nhân Tokutei trên Supabase",
    },
    {
      label: "Đơn tuyển đang mở",
      value: data.totals.openJobOrders,
      href: "/job-orders",
      icon: Briefcase,
      sub: "Trạng thái Open (求人票)",
    },
    {
      label: "Hồ sơ ứng tuyển",
      value: data.totals.applications,
      href: "/candidates?view=applications",
      icon: FileCheck2,
      sub: "Liên kết ứng viên ↔ đơn tuyển",
    },
    {
      label: "Chờ phê duyệt",
      value: data.totals.pendingApprovals,
      href: "/approvals",
      icon: ShieldCheck,
      sub: "Human-in-the-Loop pending",
    },
  ] as const;

  return (
    <div className="space-y-6">
      {/* Success banner */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#d9e8e3] bg-white/80 px-4 py-3 text-xs text-[#3d4641] shadow-2xs backdrop-blur-sm">
        <div className="flex items-center gap-2.5">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#d4eedf] text-[#145a41]">
            <CheckCircle2 className="h-3.5 w-3.5" />
          </span>
          <span className="font-semibold text-[#17211e]">
            Đồng bộ dữ liệu thực tế từ Supabase thành công
          </span>
        </div>
        <span className="rounded-full bg-[#f5f1e8] px-2.5 py-1 font-mono text-[10px] text-[#6e7269]">
          {new Date(data.fetchedAt).toLocaleTimeString("vi-VN")}
        </span>
      </div>

      {/* KPI Cards */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Link
              key={kpi.label}
              href={kpi.href}
              className="group surface-card surface-card-hover relative overflow-hidden p-5"
            >
              <span
                aria-hidden
                className="pointer-events-none absolute -top-10 -right-10 h-24 w-24 rounded-full bg-[#e2ac41]/0 blur-2xl transition-colors duration-500 group-hover:bg-[#e2ac41]/20"
              />
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-[0.08em] text-slate-500 uppercase">
                  {kpi.label}
                </span>
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#ece6d8] text-[#0b5048] transition-colors group-hover:bg-[#0b5048] group-hover:text-[#fffdf8]">
                  <Icon className="h-4 w-4" />
                </div>
              </div>
              <p className="font-heading mt-3 text-[32px] leading-none font-extrabold tracking-tight text-slate-900">
                {kpi.value.toLocaleString("vi-VN")}
              </p>
              <p className="mt-2 text-xs text-slate-500">{kpi.sub}</p>
            </Link>
          );
        })}
      </section>

      {/* Charts Row */}
      <section className="grid gap-6 lg:grid-cols-3">
        {/* Pipeline Bar Chart */}
        <div className="surface-card p-5 lg:col-span-2">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-heading text-[15px] font-bold text-slate-900">
                Biểu đồ phễu tuyển dụng Tokutei
              </h2>
              <p className="text-xs text-slate-500">
                Phân bổ ứng viên theo 8 giai đoạn pipeline hiện tại
              </p>
            </div>
            <Link
              href="/analytics"
              className="text-xs font-medium text-teal-700 hover:underline"
            >
              Xem phân tích →
            </Link>
          </div>

          <div className="mt-6 grid grid-cols-4 gap-3 sm:grid-cols-8">
            {data.pipelineBreakdown.map((stage) => {
              const heightPct = Math.max(
                8,
                Math.round((stage.count / maxStageCount) * 100)
              );
              return (
                <div
                  key={stage.key}
                  className="flex flex-col items-center gap-2"
                >
                  <span className="text-xs font-semibold text-slate-700">
                    {stage.count}
                  </span>
                  <div className="flex h-32 w-full items-end rounded-xl bg-[#f0eadc] p-1">
                    <div
                      className="w-full rounded-lg bg-gradient-to-t from-[#0b5048] to-[#1f8172] transition-all"
                      style={{ height: `${stage.count === 0 ? 4 : heightPct}%` }}
                      title={`${stage.labelVi}: ${stage.count}`}
                    />
                  </div>
                  <p className="line-clamp-2 text-center text-[10px] leading-tight font-medium text-slate-600">
                    {stage.labelVi}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Sector Breakdown Chart */}
        <div className="surface-card p-5">
          <h2 className="font-heading text-[15px] font-bold text-slate-900">
            Phân bổ theo ngành Tokutei
          </h2>
          <p className="text-xs text-slate-500">
            Top ngành có nhiều ứng viên nhất
          </p>

          {data.sectorBreakdown.length === 0 ? (
            <p className="mt-8 text-center text-xs text-slate-400">
              Chưa có dữ liệu phân bổ ngành.
            </p>
          ) : (
            <div className="mt-5 space-y-3.5">
              {data.sectorBreakdown.map((sector) => {
                const widthPct = Math.max(
                  10,
                  Math.round((sector.count / maxSectorCount) * 100)
                );
                return (
                  <div key={sector.code} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="truncate font-medium text-slate-700">
                        {sector.nameVi}
                      </span>
                      <span className="font-semibold text-teal-700">
                        {sector.count}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#f0eadc]">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#0b5048] to-[#1f8172]"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Data Table: Recent Candidates + n8n Notifications */}
      <section className="grid gap-6 lg:grid-cols-3">
        <div className="surface-card overflow-hidden lg:col-span-2">
          <div className="flex items-center justify-between border-b border-slate-200/70 px-5 py-4">
            <div>
              <h2 className="font-heading text-[15px] font-bold text-slate-900">
                Danh sách ứng viên mới nhất
              </h2>
              <p className="text-xs text-slate-500">
                Hiển thị tối đa 8 hồ sơ gần đây từ bảng <code>candidates</code>
              </p>
            </div>
            <Link
              href="/candidates"
              className="text-xs font-semibold text-teal-700 hover:underline"
            >
              Xem tất cả →
            </Link>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-[#f8f5ef] text-[10px] font-semibold tracking-[0.1em] text-slate-500 uppercase">
                <tr>
                  <th className="px-5 py-3">Mã hồ sơ</th>
                  <th className="px-5 py-3">Họ và tên</th>
                  <th className="px-5 py-3">Ngành Tokutei</th>
                  <th className="px-5 py-3">Tiếng Nhật</th>
                  <th className="px-5 py-3">Giai đoạn</th>
                  <th className="px-5 py-3 text-right">AI Match</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {data.recentCandidates.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-5 py-8 text-center text-slate-400"
                    >
                      Chưa có ứng viên nào.
                    </td>
                  </tr>
                ) : (
                  data.recentCandidates.map((c) => (
                    <tr key={c.id} className="transition-colors hover:bg-[#faf7f0]">
                      <td className="px-5 py-3.5 font-mono text-[11px] text-slate-500">
                        {c.candidate_code ?? c.id.slice(0, 8)}
                      </td>
                      <td className="px-5 py-3.5 font-medium text-slate-900">
                        <Link
                          href={`/candidates/${c.id}`}
                          className="hover:text-teal-700 hover:underline"
                        >
                          {c.full_name}
                        </Link>
                      </td>
                      <td className="px-5 py-3.5 text-slate-600">
                        {c.tokutei_sector}
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="rounded-full bg-[#f0eadc] px-2.5 py-0.5 font-medium text-slate-700">
                          {c.jlpt_level}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        <StatusBadge value={c.stage} />
                      </td>
                      <td className="px-5 py-3.5 text-right font-semibold text-teal-700">
                        {c.ai_match_score !== null ? `${c.ai_match_score}%` : "—"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Live Notifications & n8n Execution Alerts */}
        <div className="surface-card p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-heading text-[15px] font-bold text-slate-900">
                Thông báo &amp; Nhật ký n8n
              </h2>
              <p className="text-xs text-slate-500">
                Sự kiện mới nhất &amp; cảnh báo lỗi workflow
              </p>
            </div>
          </div>

          {data.recentActivities.length === 0 ? (
            <p className="mt-8 text-center text-xs text-slate-400">
              Chưa có thông báo vận hành nào.
            </p>
          ) : (
            <ul className="mt-4 space-y-2.5 text-xs">
              {data.recentActivities.map((act) => {
                const isFailure =
                  act.title.toLowerCase().includes("thất bại") ||
                  act.title.toLowerCase().includes("lỗi");
                const isWarning = act.title.toLowerCase().includes("trùng lặp");
                return (
                  <li
                    key={act.id}
                    className={`rounded-xl border p-3 ${
                      isFailure
                        ? "border-rose-200 bg-rose-50/70"
                        : isWarning
                          ? "border-amber-200 bg-amber-50/70"
                          : "border-slate-200/70 bg-[#faf7f0]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {act.title}
                      </span>
                      <span className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-500 uppercase ring-1 ring-slate-200">
                        {act.activity_type}
                      </span>
                    </div>
                    {act.description ? (
                      <p className="mt-1 line-clamp-2 text-[11px] text-slate-600">
                        {act.description}
                      </p>
                    ) : null}
                    <p className="mt-1 text-[10px] text-slate-400">
                      {new Date(act.created_at).toLocaleString("vi-VN")}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
