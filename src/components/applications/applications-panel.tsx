"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Briefcase,
  CalendarClock,
  Info,
  RefreshCw,
  Search,
  Users,
  X,
} from "lucide-react";
import type { ApplicationRow } from "@/lib/dashboard/queries";
import { PIPELINE_STAGES } from "@/lib/utils/tokutei";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  StatusBadge,
} from "@/components/shared/data-states";

type ApplicationsState =
  | { status: "loading" }
  | { status: "success"; items: ApplicationRow[] }
  | { status: "empty" }
  | { status: "error"; code: string; message: string; hint: string };

interface ApplicationsPanelProps {
  initialQuery?: string;
  initialItems?: ApplicationRow[];
  refreshNonce?: number;
  onCountChange?: (count: number) => void;
  onSwitchToCandidates?: () => void;
}

function formatDateTime(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function matchScoreClass(score: number): string {
  if (score >= 80) return "bg-[#d4eedf] text-[#145a41]";
  if (score >= 60) return "bg-[#f6e7c8] text-[#7a5416]";
  return "bg-[#ece6d8] text-slate-700";
}

export function ApplicationsPanel({
  initialQuery = "",
  initialItems,
  refreshNonce = 0,
  onCountChange,
  onSwitchToCandidates,
}: ApplicationsPanelProps) {
  const [query, setQuery] = useState(initialQuery);
  const [stageFilter, setStageFilter] = useState("all");
  const [state, setState] = useState<ApplicationsState>(() => {
    if (!initialItems) return { status: "loading" };
    return initialItems.length === 0
      ? { status: "empty" }
      : { status: "success", items: initialItems };
  });
  const hasInitialData = Boolean(initialItems);
  const onCountChangeRef = useRef(onCountChange);

  useEffect(() => {
    onCountChangeRef.current = onCountChange;
  }, [onCountChange]);

  const loadApplications = useCallback(async () => {
    setState({ status: "loading" });
    try {
      const res = await fetch("/api/applications", { cache: "no-store" });
      const json = await res.json();

      if (!res.ok || !json.ok) {
        setState({
          status: "error",
          code: json?.error?.code ?? `HTTP_${res.status}`,
          message:
            json?.error?.message ??
            "Không thể tải danh sách hồ sơ ứng tuyển từ Supabase.",
          hint:
            json?.error?.hint ??
            "Kiểm tra kết nối Supabase, quyền truy cập vai trò và SQL migrations.",
        });
        return;
      }

      const items = (json.data ?? []) as ApplicationRow[];
      onCountChangeRef.current?.(items.length);
      setState(
        items.length === 0 ? { status: "empty" } : { status: "success", items }
      );
    } catch {
      setState({
        status: "error",
        code: "NETWORK_ERROR",
        message: "Lỗi kết nối khi gọi /api/applications.",
        hint: "Kiểm tra server đang chạy và thử lại.",
      });
    }
  }, []);

  useEffect(() => {
    if (hasInitialData && refreshNonce === 0) {
      // First screen was already server-rendered; refresh explicitly via refreshNonce.
      onCountChangeRef.current?.(initialItems?.length ?? 0);
      return;
    }
    void loadApplications();
  }, [loadApplications, refreshNonce, initialItems, hasInitialData]);

  const items = useMemo(
    () => (state.status === "success" ? state.items : []),
    [state]
  );

  const stats = useMemo(() => {
    return [
      {
        label: "Tổng hồ sơ ứng tuyển",
        value: items.length,
        hint: "Bản ghi trong bảng applications",
      },
      {
        label: "Đã có lịch phỏng vấn",
        value: items.filter((a) => Boolean(a.interview_scheduled_at)).length,
        hint: "Có ngày giờ phỏng vấn",
      },
      {
        label: "Đã Naitei",
        value: items.filter(
          (a) => Boolean(a.naitei_date) || a.stage === "naitei"
        ).length,
        hint: "Trúng tuyển nội bộ (内定)",
      },
      {
        label: "Đã nộp COE / Visa",
        value: items.filter(
          (a) => Boolean(a.coe_submitted_at) || a.stage === "coe_visa"
        ).length,
        hint: "Hồ sơ COE / tư cách lưu trú",
      },
    ];
  }, [items]);

  const stageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const app of items) {
      counts.set(app.stage, (counts.get(app.stage) ?? 0) + 1);
    }
    return counts;
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((app) => {
      if (stageFilter !== "all" && app.stage !== stageFilter) return false;
      if (!q) return true;
      const haystack = [
        app.candidates?.full_name,
        app.candidates?.candidate_code,
        app.job_orders?.title,
        app.job_orders?.company_name,
        app.job_orders?.order_code,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [items, query, stageFilter]);

  const hasActiveFilters = Boolean(query.trim() || stageFilter !== "all");

  return (
    <div className="space-y-5">
      {/* Clarify domain distinction */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-[#cfe4dc] bg-[#eef5f2]/80 px-4 py-3 text-xs leading-relaxed text-[#29453d]">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#0e665b]" />
        <p>
          <strong className="font-semibold text-[#12211e]">
            Hồ sơ ứng tuyển khác hồ sơ ứng viên:
          </strong>{" "}
          đây là bản ghi ghép Ứng viên ↔ Đơn tuyển (bảng{" "}
          <code className="rounded bg-white/70 px-1 py-0.5 font-mono text-[11px]">
            applications
          </code>
          ). Mỗi ứng viên có thể có nhiều hồ sơ theo từng đơn tuyển; giai
          đoạn và mốc phỏng vấn / Naitei / COE được theo dõi riêng cho từng
          đơn.
        </p>
      </div>

      {state.status === "loading" && <LoadingState />}

      {state.status === "error" && (
        <ErrorState
          code={state.code}
          message={state.message}
          hint={state.hint}
          onRetry={() => void loadApplications()}
        />
      )}

      {state.status === "empty" && (
        <EmptyState
          title="Chưa có hồ sơ ứng tuyển nào"
          description="Bảng applications chưa có bản ghi ghép nối nào giữa ứng viên và đơn tuyển. Hãy chuẩn bị ứng viên và đơn tuyển trước, sau đó tạo liên kết ứng tuyển."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => onSwitchToCandidates?.()}
                className="btn-primary"
              >
                <Users className="h-3.5 w-3.5" />
                Xem danh sách ứng viên
              </button>
              <Link href="/job-orders" className="btn-secondary">
                <Briefcase className="h-3.5 w-3.5" />
                Quản lý đơn tuyển
              </Link>
            </div>
          }
        />
      )}

      {state.status === "success" && (
        <>
          {/* Milestone stats */}
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {stats.map((stat) => (
              <div
                key={stat.label}
                className="surface-card surface-card-hover p-4"
              >
                <p className="text-[11px] font-semibold tracking-[0.08em] text-slate-500 uppercase">
                  {stat.label}
                </p>
                <p className="font-heading mt-2 text-[28px] leading-none font-extrabold tracking-tight text-slate-900">
                  {stat.value.toLocaleString("vi-VN")}
                </p>
                <p className="mt-2 text-[11px] text-slate-500">{stat.hint}</p>
              </div>
            ))}
          </section>

          {/* Toolbar */}
          <section className="surface-card p-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-center">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm theo ứng viên, mã hồ sơ, đơn tuyển, doanh nghiệp..."
                  className="input-field py-2.5 pr-3 pl-9 text-xs"
                />
              </div>

              <select
                aria-label="Lọc theo giai đoạn hồ sơ ứng tuyển"
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value)}
                className="input-field w-full text-xs md:w-64"
              >
                <option value="all">Tất cả giai đoạn ({items.length})</option>
                {PIPELINE_STAGES.map((stage) => (
                  <option key={stage.key} value={stage.key}>
                    {stage.labelVi} ({stageCounts.get(stage.key) ?? 0})
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => void loadApplications()}
                className="btn-secondary shrink-0"
                title="Tải lại hồ sơ ứng tuyển"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Làm mới
              </button>
            </div>

            {hasActiveFilters && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5 text-xs">
                <span className="text-slate-500">
                  Hiển thị{" "}
                  <strong className="text-slate-900">
                    {filteredItems.length}
                  </strong>{" "}
                  / {items.length} hồ sơ ứng tuyển
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setStageFilter("all");
                  }}
                  className="inline-flex items-center gap-1 font-medium text-teal-700 hover:underline"
                >
                  <X className="h-3 w-3" />
                  Xóa bộ lọc
                </button>
              </div>
            )}
          </section>

          {filteredItems.length === 0 ? (
            <EmptyState
              title="Không có hồ sơ ứng tuyển khớp bộ lọc"
              description="Thử thay đổi từ khóa tìm kiếm hoặc chọn giai đoạn khác."
              action={
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setStageFilter("all");
                  }}
                  className="btn-secondary"
                >
                  Xóa bộ lọc
                </button>
              }
            />
          ) : (
            <div className="surface-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 px-5 py-3.5 text-xs text-slate-500">
                <span>
                  Tổng số:{" "}
                  <strong className="text-slate-900">
                    {filteredItems.length}
                  </strong>{" "}
                  hồ sơ ứng tuyển
                </span>
                <span className="font-mono text-[11px] text-teal-700">
                  public.applications
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-[#f8f5ef] text-[10px] font-semibold tracking-[0.1em] text-slate-500 uppercase">
                    <tr>
                      <th className="px-5 py-3">Ứng viên</th>
                      <th className="px-5 py-3">Đơn tuyển</th>
                      <th className="px-5 py-3">Giai đoạn</th>
                      <th className="px-5 py-3 text-right">AI Match</th>
                      <th className="px-5 py-3">Phỏng vấn</th>
                      <th className="px-5 py-3">Naitei</th>
                      <th className="px-5 py-3">COE / Visa</th>
                      <th className="px-5 py-3 text-right">Hồ sơ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {filteredItems.map((app) => (
                      <tr
                        key={app.id}
                        className="transition-colors hover:bg-[#faf7f0]"
                      >
                        <td className="px-5 py-3.5">
                          <Link
                            href={`/candidates/${app.candidate_id}`}
                            className="font-semibold text-slate-900 hover:text-teal-700 hover:underline"
                          >
                            {app.candidates?.full_name ??
                              app.candidate_id.slice(0, 8)}
                          </Link>
                          <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                            <span className="font-mono">
                              {app.candidates?.candidate_code ?? "—"}
                            </span>
                            <span className="rounded-full bg-[#f0eadc] px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                              {app.candidates?.jlpt_level ?? "—"}
                            </span>
                          </p>
                        </td>
                        <td className="px-5 py-3.5">
                          <p className="max-w-[260px] truncate font-semibold text-slate-900">
                            {app.job_orders?.title ?? "—"}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {app.job_orders?.company_name ?? "—"}
                            {" · "}
                            <span className="font-mono">
                              {app.job_orders?.order_code ??
                                app.job_order_id.slice(0, 8)}
                            </span>
                          </p>
                        </td>
                        <td className="px-5 py-3.5">
                          <StatusBadge value={app.stage} />
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          {app.ai_match_score !== null ? (
                            <span
                              className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${matchScoreClass(
                                app.ai_match_score
                              )}`}
                            >
                              {app.ai_match_score}%
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-slate-600">
                          {app.interview_scheduled_at ? (
                            <span className="inline-flex items-center gap-1.5">
                              <CalendarClock className="h-3.5 w-3.5 shrink-0 text-teal-600" />
                              {formatDateTime(app.interview_scheduled_at)}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-slate-600">
                          {app.naitei_date ?? (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-slate-600">
                          {app.coe_submitted_at ?? (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <Link
                            href={`/candidates/${app.candidate_id}`}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#ddd5c6] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 transition-colors hover:border-teal-300 hover:bg-teal-50 hover:text-teal-800"
                          >
                            Mở hồ sơ
                            <ArrowUpRight className="h-3 w-3" />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
