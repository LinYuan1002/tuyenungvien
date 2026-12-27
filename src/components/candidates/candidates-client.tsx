"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Download,
  Eye,
  FileCheck2,
  Loader2,
  MessageSquareText,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import {
  JLPT_LEVELS,
  PENDING_SECTOR_CODE,
  PIPELINE_STAGES,
  TOKUTEI_SECTORS,
  getJlptShortLabel,
  getLocationStatusShortLabel,
  getTokuteiSectorNameVi,
  isTokuteiLanguageQualified,
} from "@/lib/utils/tokutei";
import type { CandidateRecord } from "@/modules/candidates/schema";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  StatusBadge,
} from "@/components/shared/data-states";
import {
  CandidateFormModal,
  COUNTRIES,
} from "@/components/candidates/candidate-form-modal";
import {
  MessageImportModal,
  downloadCandidatesExcel,
} from "@/components/candidates/message-import-modal";
import { ApplicationsPanel } from "@/components/applications/applications-panel";

type CandidatesView = "candidates" | "applications";

export type InitialCandidatesState =
  | { status: "empty" }
  | { status: "success"; items: CandidateRecord[]; total: number }
  | { status: "error"; code: string; message: string; hint: string };

type FetchState =
  | { status: "loading" }
  | { status: "success"; items: CandidateRecord[]; total: number }
  | { status: "empty" }
  | { status: "error"; code: string; message: string; hint: string };

export function CandidatesClient({
  initialQuery = "",
  initialView = "candidates",
  initialCandidates,
  initialApplications,
}: {
  initialQuery?: string;
  initialView?: CandidatesView;
  initialCandidates?: InitialCandidatesState;
  initialApplications?: import("@/lib/dashboard/queries").ApplicationRow[];
}) {
  const router = useRouter();
  const [view, setView] = useState<CandidatesView>(initialView);
  const [applicationsCount, setApplicationsCount] = useState<number | null>(
    initialApplications ? initialApplications.length : null
  );
  const [appRefreshNonce, setAppRefreshNonce] = useState(0);
  const [q, setQ] = useState(initialQuery);
  const [nationality, setNationality] = useState("");
  const [jlpt, setJlpt] = useState("");
  const [sector, setSector] = useState("");
  const [stage, setStage] = useState("");

  const [state, setState] = useState<FetchState>(
    () => initialCandidates ?? { status: "loading" }
  );
  const currentQueryKey = JSON.stringify([q, nationality, jlpt, sector, stage]);
  const initialQueryKeyRef = useRef<string | null>(
    initialCandidates
      ? JSON.stringify([initialQuery, "", "", "", ""])
      : null
  );
  const [modalMode, setModalMode] = useState<"create" | "edit" | null>(null);
  const [editingCandidate, setEditingCandidate] =
    useState<CandidateRecord | null>(null);
  const [showMessageImport, setShowMessageImport] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<CandidateRecord | null>(
    null
  );
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadCandidates = useCallback(async () => {
    setState({ status: "loading" });
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    if (nationality) params.set("nationality", nationality);
    if (jlpt) params.set("jlpt", jlpt);
    if (sector) params.set("sector", sector);
    if (stage) params.set("stage", stage);
    params.set("limit", "50");

    try {
      const res = await fetch(`/api/candidates?${params.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json();

      if (!res.ok || !json.ok) {
        setState({
          status: "error",
          code: json?.error?.code ?? `HTTP_${res.status}`,
          message:
            json?.error?.message ?? "Không thể tải danh sách ứng viên từ Supabase.",
          hint:
            json?.error?.hint ??
            "Kiểm tra kết nối Supabase và đảm bảo đã chạy SQL migrations.",
        });
        return;
      }

      const items = (json.data ?? []) as CandidateRecord[];
      if (items.length === 0) {
        setState({ status: "empty" });
      } else {
        setState({
          status: "success",
          items,
          total: json.pagination?.total ?? items.length,
        });
      }
    } catch {
      setState({
        status: "error",
        code: "NETWORK_ERROR",
        message: "Lỗi kết nối khi gọi /api/candidates.",
        hint: "Kiểm tra server đang chạy và thử lại.",
      });
    }
  }, [q, nationality, jlpt, sector, stage]);

  useEffect(() => {
    // First screen was already server-rendered with real data for this exact
    // filter set (also safe under React StrictMode double-effects).
    if (initialQueryKeyRef.current === currentQueryKey) return;
    initialQueryKeyRef.current = null;
    const timer = setTimeout(() => {
      void loadCandidates();
    }, 200);
    return () => clearTimeout(timer);
  }, [loadCandidates, currentQueryKey]);

  async function handleDirectDelete() {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/candidates/${deleteTarget.id}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setFeedback({
          type: "error",
          text:
            json?.error?.message ??
            "Không thể xóa trực tiếp (kiểm tra quyền Admin/Manager hoặc gửi Yêu cầu xóa).",
        });
      } else {
        setFeedback({
          type: "success",
          text: `Đã xóa ứng viên "${deleteTarget.full_name}" khỏi Supabase.`,
        });
        setDeleteTarget(null);
        setDeleteReason("");
        await loadCandidates();
      }
    } finally {
      setDeleteBusy(false);
    }
  }

  async function handleRequestDeleteApproval() {
    if (!deleteTarget) return;
    if (deleteReason.trim().length < 5) {
      setFeedback({
        type: "error",
        text: "Vui lòng nhập lý do yêu cầu xóa (tối thiểu 5 ký tự).",
      });
      return;
    }
    setDeleteBusy(true);
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/candidates/${deleteTarget.id}/delete-request`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: deleteReason.trim() }),
        }
      );
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setFeedback({
          type: "error",
          text: json?.error?.message ?? "Không thể tạo yêu cầu phê duyệt xóa.",
        });
      } else {
        setFeedback({
          type: "success",
          text: `Đã gửi yêu cầu xóa "${deleteTarget.full_name}" tới Approval Center (trạng thái pending).`,
        });
        setDeleteTarget(null);
        setDeleteReason("");
      }
    } finally {
      setDeleteBusy(false);
    }
  }

  const hasActiveFilters = Boolean(q || nationality || jlpt || sector || stage);

  async function handleExportExcel() {
    setExportingExcel(true);
    setFeedback(null);
    try {
      const result = await downloadCandidatesExcel({
        q,
        nationality,
        jlpt,
        sector,
        stage,
        includeMessages: true,
      });
      if (!result.ok) {
        setFeedback({ type: "error", text: result.message });
      } else {
        setFeedback({
          type: "success",
          text: `Đã xuất danh sách ứng viên & lịch sử tin nhắn ra Excel (${result.filename}).`,
        });
      }
    } finally {
      setExportingExcel(false);
    }
  }

  const handleSwitchView = useCallback(
    (next: CandidatesView) => {
      setView(next);
      const params = new URLSearchParams();
      if (next === "applications") params.set("view", "applications");
      if (q.trim()) params.set("q", q.trim());
      const qs = params.toString();
      router.replace(qs ? `/candidates?${qs}` : "/candidates", {
        scroll: false,
      });
    },
    [q, router]
  );

  const viewTabClass = (active: boolean) =>
    cn(
      "inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-all duration-200 sm:flex-none",
      active
        ? "bg-[#12211e] text-[#f8f3e8] shadow-sm"
        : "text-slate-600 hover:bg-[#f3eee3] hover:text-slate-900"
    );

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Candidates & Applications"
        title="Ứng viên & Hồ sơ"
        description="Một không gian hợp nhất: hồ sơ ứng viên Tokutei Indonesia (thông tin, tiếng Nhật, ngành nghề) và hồ sơ ứng tuyển theo đơn tuyển (phỏng vấn, Naitei, COE/Visa)."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (view === "applications") {
                  setAppRefreshNonce((n) => n + 1);
                } else {
                  void loadCandidates();
                }
              }}
              className="btn-secondary"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Làm mới
            </button>
            <button
              type="button"
              disabled={exportingExcel}
              onClick={() => void handleExportExcel()}
              className="btn-secondary disabled:opacity-55"
            >
              {exportingExcel ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              Xuất Excel
            </button>
            <button
              type="button"
              onClick={() => setShowMessageImport(true)}
              className="btn-secondary"
            >
              <MessageSquareText className="h-3.5 w-3.5" />
              Đọc từ tin nhắn
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingCandidate(null);
                setModalMode("create");
              }}
              className="btn-primary"
            >
              <Plus className="h-4 w-4" />
              Thêm ứng viên
            </button>
          </div>
        }
      />

      {/* Unified workspace switcher: candidate master profiles vs per-job applications */}
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div
          role="group"
          aria-label="Chế độ xem ứng viên và hồ sơ ứng tuyển"
          className="inline-flex w-full self-start rounded-2xl border border-[#e1d9cb] bg-white/70 p-1 shadow-2xs sm:w-auto"
        >
          <button
            type="button"
            onClick={() => handleSwitchView("candidates")}
            aria-pressed={view === "candidates"}
            className={viewTabClass(view === "candidates")}
          >
            <Users className="h-4 w-4" />
            Ứng viên
            {state.status === "success" ? (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-[10px] font-bold",
                  view === "candidates"
                    ? "bg-white/12 text-[#f0c97a]"
                    : "bg-[#ece6d8] text-slate-600"
                )}
              >
                {state.total}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            onClick={() => handleSwitchView("applications")}
            aria-pressed={view === "applications"}
            className={viewTabClass(view === "applications")}
          >
            <FileCheck2 className="h-4 w-4" />
            Hồ sơ ứng tuyển
            {applicationsCount !== null ? (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-[10px] font-bold",
                  view === "applications"
                    ? "bg-white/12 text-[#f0c97a]"
                    : "bg-[#ece6d8] text-slate-600"
                )}
              >
                {applicationsCount}
              </span>
            ) : null}
          </button>
        </div>
        <p className="text-[11px] leading-relaxed text-slate-500">
          {view === "candidates"
            ? "Hồ sơ cá nhân ứng viên — nguồn dữ liệu gốc, không lặp lại theo từng đơn tuyển."
            : "Tiến trình ghép ứng viên với từng đơn tuyển — theo dõi riêng giai đoạn, phỏng vấn, Naitei và COE."}
        </p>
      </div>

      {feedback && (
        <div
          className={`flex items-center justify-between rounded-lg border px-4 py-2.5 text-xs ${
            feedback.type === "success"
              ? "border-teal-200 bg-teal-50 text-teal-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="ml-3 opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {view === "candidates" && (
        <>
      {/* Search & 4 Filters Bar */}
      <section className="surface-card p-4">
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-6">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Tìm theo tên hoặc mã ứng viên..."
              className="input-field py-2 pr-3 pl-9 text-xs"
            />
          </div>

          <select
            aria-label="Lọc theo quốc gia"
            value={nationality}
            onChange={(e) => setNationality(e.target.value)}
            className="input-field text-xs"
          >
            <option value="">Tất cả quốc gia (đang tuyển: Indonesia)</option>
            {COUNTRIES.map((c) => (
              <option key={c} value={c}>
                {c === "Indonesia" ? "Indonesia (đang tuyển)" : c}
              </option>
            ))}
          </select>

          <select
            aria-label="Lọc theo trình độ tiếng Nhật"
            value={jlpt}
            onChange={(e) => setJlpt(e.target.value)}
            className="input-field text-xs"
          >
            <option value="">Tất cả tiếng Nhật</option>
            {JLPT_LEVELS.map((lvl) => (
              <option key={lvl} value={lvl}>
                {lvl}
              </option>
            ))}
          </select>

          <select
            aria-label="Lọc theo ngành nghề"
            value={sector}
            onChange={(e) => setSector(e.target.value)}
            className="input-field text-xs"
          >
            <option value="">Tất cả ngành Tokutei</option>
            <option value={PENDING_SECTOR_CODE}>Chờ phân loại ngành</option>
            {TOKUTEI_SECTORS.map((s) => (
              <option key={s.code} value={s.code}>
                {s.nameVi}
              </option>
            ))}
          </select>

          <select
            aria-label="Lọc theo trạng thái"
            value={stage}
            onChange={(e) => setStage(e.target.value)}
            className="input-field text-xs"
          >
            <option value="">Tất cả trạng thái</option>
            {PIPELINE_STAGES.map((st) => (
              <option key={st.key} value={st.key}>
                {st.labelVi}
              </option>
            ))}
          </select>
        </div>

        {hasActiveFilters && (
          <div className="mt-3 flex items-center justify-between border-t border-slate-200/70 pt-2.5 text-xs">
            <span className="text-slate-500">Đang áp dụng bộ lọc tìm kiếm</span>
            <button
              type="button"
              onClick={() => {
                setQ("");
                setNationality("");
                setJlpt("");
                setSector("");
                setStage("");
              }}
              className="font-medium text-teal-700 hover:underline"
            >
              Xóa tất cả bộ lọc
            </button>
          </div>
        )}
      </section>

      {/* States */}
      {state.status === "loading" && <LoadingState />}

      {state.status === "error" && (
        <ErrorState
          code={state.code}
          message={state.message}
          hint={state.hint}
          onRetry={() => void loadCandidates()}
        />
      )}

      {state.status === "empty" && (
        <EmptyState
          title={
            hasActiveFilters
              ? "Không có ứng viên nào khớp bộ lọc"
              : "Chưa có ứng viên nào trong Supabase"
          }
          description={
            hasActiveFilters
              ? "Thử thay đổi từ khóa hoặc xóa bớt bộ lọc để xem toàn bộ danh sách."
              : "Bấm nút Thêm ứng viên để tạo hồ sơ ứng viên Indonesia đầu tiên trên Supabase."
          }
          action={
            <button
              type="button"
              onClick={() => {
                setEditingCandidate(null);
                setModalMode("create");
              }}
              className="btn-primary"
            >
              <Plus className="h-3.5 w-3.5" />
              Thêm ứng viên đầu tiên
            </button>
          }
        />
      )}

      {state.status === "success" && (
        <div className="surface-card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200/70 px-5 py-3.5 text-xs text-slate-500">
            <span>
              Tổng số:{" "}
              <strong className="text-slate-900">{state.total}</strong> ứng viên
            </span>
            <span className="font-mono text-[11px] text-teal-700">
              public.candidates
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-[#f8f5ef] text-[10px] font-semibold tracking-[0.1em] text-slate-500 uppercase">
                <tr>
                  <th className="px-5 py-3">Mã hồ sơ</th>
                  <th className="px-5 py-3">Ứng viên</th>
                  <th className="px-5 py-3">Quốc gia</th>
                  <th className="px-5 py-3">Tiếng Nhật</th>
                  <th className="px-5 py-3">Ngành Tokutei</th>
                  <th className="px-5 py-3">Trạng thái</th>
                  <th className="px-5 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {state.items.map((c) => (
                  <tr key={c.id} className="transition-colors hover:bg-[#faf7f0]">
                    <td className="px-5 py-3.5 font-mono text-[11px] text-slate-500">
                      {c.candidate_code ?? c.id.slice(0, 8)}
                    </td>
                    <td className="px-5 py-3.5">
                      <Link
                        href={`/candidates/${c.id}`}
                        className="font-semibold text-slate-900 hover:text-teal-700 hover:underline"
                      >
                        {c.full_name}
                      </Link>
                      {c.email || c.phone ? (
                        <p className="text-[11px] text-slate-400">
                          {[c.phone, c.email].filter(Boolean).join(" · ")}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-5 py-3.5 text-slate-600">
                      <span
                        className={cn(
                          "font-medium",
                          c.nationality === "Indonesia"
                            ? "text-slate-900"
                            : "text-slate-500"
                        )}
                      >
                        {c.nationality}
                      </span>
                      <p className="text-[10px] text-slate-400">
                        {getLocationStatusShortLabel(c.location_status)}
                      </p>
                    </td>
                    <td className="px-5 py-3.5">
                      <span
                        className={cn(
                          "rounded-full px-2.5 py-0.5 font-semibold",
                          isTokuteiLanguageQualified(c.jlpt_level)
                            ? "bg-[#f0eadc] text-slate-700"
                            : "bg-amber-50 text-amber-700 ring-1 ring-amber-200"
                        )}
                      >
                        {getJlptShortLabel(c.jlpt_level)}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-slate-600">
                      {getTokuteiSectorNameVi(c.tokutei_sector)}
                    </td>
                    <td className="px-5 py-3.5">
                      <StatusBadge value={c.stage} />
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Link
                          href={`/candidates/${c.id}`}
                          className="rounded-md p-1.5 text-slate-500 hover:bg-teal-50 hover:text-teal-700"
                          title="Xem chi tiết 8 tab"
                        >
                          <Eye className="h-4 w-4" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCandidate(c);
                            setModalMode("edit");
                          }}
                          className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                          title="Chỉnh sửa"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteTarget(c);
                            setDeleteReason("");
                          }}
                          className="rounded-md p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-700"
                          title="Xóa hoặc gửi yêu cầu xóa"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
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

      {view === "applications" && (
        <ApplicationsPanel
          initialQuery={q}
          refreshNonce={appRefreshNonce}
          initialItems={initialApplications}
          onCountChange={setApplicationsCount}
          onSwitchToCandidates={() => handleSwitchView("candidates")}
        />
      )}

      {/* Message Paste Import Modal */}
      {showMessageImport && (
        <MessageImportModal
          onClose={() => setShowMessageImport(false)}
          onSaved={({ message, isError }) => {
            setShowMessageImport(false);
            setFeedback({
              type: isError ? "error" : "success",
              text: message,
            });
            void loadCandidates();
            if (view === "applications") setAppRefreshNonce((n) => n + 1);
          }}
        />
      )}

      {/* Create / Edit Modal */}
      {modalMode && (
        <CandidateFormModal
          mode={modalMode}
          initial={editingCandidate}
          onClose={() => {
            setModalMode(null);
            setEditingCandidate(null);
          }}
          onSaved={(saved) => {
            setModalMode(null);
            setEditingCandidate(null);
            setFeedback({
              type: "success",
              text:
                modalMode === "create"
                  ? `Đã tạo ứng viên "${saved.full_name}" thành công.`
                  : `Đã cập nhật hồ sơ "${saved.full_name}" thành công.`,
            });
            void loadCandidates();
            if (view === "applications") setAppRefreshNonce((n) => n + 1);
          }}
        />
      )}

      {/* Delete / Request Deletion Modal (RBAC governed) */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-rose-50 text-rose-600">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Xóa / Yêu cầu xóa ứng viên
                </h3>
                <p className="mt-1 text-xs text-slate-600">
                  Hồ sơ: <strong>{deleteTarget.full_name}</strong> (
                  {deleteTarget.candidate_code ?? deleteTarget.id.slice(0, 8)}).
                  Theo phân quyền RBAC, chỉ <strong>Admin / Manager</strong> được
                  xóa trực tiếp; các vai trò khác gửi yêu cầu tới{" "}
                  <strong>Approval Center</strong>.
                </p>
              </div>
            </div>

            <div className="mt-4">
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Lý do yêu cầu xóa (bắt buộc nếu gửi duyệt)
              </label>
              <textarea
                rows={2}
                value={deleteReason}
                onChange={(e) => setDeleteReason(e.target.value)}
                placeholder="VD: Hồ sơ trùng lặp / Ứng viên rút đăng ký..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => void handleRequestDeleteApproval()}
                className="rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-600 disabled:opacity-60"
              >
                Gửi yêu cầu xóa (Approval)
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={() => void handleDirectDelete()}
                className="rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                Xóa trực tiếp (Admin)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
