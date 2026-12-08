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
import type { OverviewMetrics } from "@/lib/dashboard/queries";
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

export function OverviewClient() {
  const [state, setState] = useState<ClientState>({ status: "loading" });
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
    void loadOverview(false);
  }, [loadOverview]);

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
            className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-teal-700 disabled:opacity-60"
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
          <div className="flex items-center gap-2 rounded-lg border border-teal-200 bg-teal-50/70 px-4 py-2.5 text-xs text-teal-800">
            <CheckCircle2 className="h-4 w-4 text-teal-600" />
            <span>
              Đã kết nối Supabase thành công. Hiện chưa có bản ghi nào trong hệ thống.
            </span>
          </div>
          <EmptyState
            title="Chưa có dữ liệu tuyển dụng"
            description="Cơ sở dữ liệu Supabase đã sẵn sàng nhưng chưa có ứng viên, đơn tuyển hoặc hồ sơ ứng tuyển. Hãy thêm ứng viên mới hoặc nạp dữ liệu thử nghiệm ở môi trường dev."
            action={
              <Link
                href="/candidates"
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700"
              >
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
      sub: "Hồ sơ Tokutei trên Supabase",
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
      href: "/applications",
      icon: FileCheck2,
      sub: "Ứng viên đã ghép đơn",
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
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50/70 px-4 py-2.5 text-xs text-teal-800">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-teal-600" />
          <span className="font-medium">
            Đồng bộ dữ liệu thực tế từ Supabase thành công
          </span>
        </div>
        <span className="text-[11px] text-teal-700">
          Cập nhật lúc: {new Date(data.fetchedAt).toLocaleTimeString("vi-VN")}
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
              className="group rounded-xl border border-slate-200 bg-white p-5 shadow-2xs transition-all hover:border-teal-300 hover:shadow-sm"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500">
                  {kpi.label}
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-50 text-teal-600 transition-colors group-hover:bg-teal-600 group-hover:text-white">
                  <Icon className="h-4 w-4" />
                </div>
              </div>
              <p className="mt-3 text-3xl font-bold tracking-tight text-slate-900">
                {kpi.value.toLocaleString("vi-VN")}
              </p>
              <p className="mt-1 text-xs text-slate-500">{kpi.sub}</p>
            </Link>
          );
        })}
      </section>

      {/* Charts Row */}
      <section className="grid gap-6 lg:grid-cols-3">
        {/* Pipeline Bar Chart */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs lg:col-span-2">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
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
                  <div className="flex h-32 w-full items-end rounded-lg bg-slate-100 p-1">
                    <div
                      className="w-full rounded-md bg-teal-600 transition-all"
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
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
          <h2 className="text-sm font-semibold text-slate-900">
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
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-teal-500"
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
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs lg:col-span-2">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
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
              <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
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
                    <tr key={c.id} className="hover:bg-slate-50/80">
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
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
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
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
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
                    className={`rounded-lg border p-3 ${
                      isFailure
                        ? "border-rose-200 bg-rose-50/70"
                        : isWarning
                          ? "border-amber-200 bg-amber-50/70"
                          : "border-slate-100 bg-slate-50/80"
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
