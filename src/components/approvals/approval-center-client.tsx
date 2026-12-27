"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import type { ApprovalQueueItem } from "@/modules/approvals/engine";

const STATUS_TABS = [
  { key: "pending", label: "Chờ duyệt" },
  { key: "approved", label: "Đã duyệt" },
  { key: "invalidated", label: "Đã vô hiệu hóa" },
  { key: "rejected", label: "Đã từ chối" },
  { key: "all", label: "Tất cả" },
] as const;

function riskBadgeClass(level: string | undefined): string {
  switch (level) {
    case "low":
      return "bg-emerald-50 text-emerald-700 border-emerald-200";
    case "medium":
      return "bg-amber-50 text-amber-700 border-amber-200";
    case "high":
      return "bg-orange-50 text-orange-700 border-orange-200";
    case "blocked":
      return "bg-rose-50 text-rose-700 border-rose-200";
    default:
      return "bg-slate-50 text-slate-600 border-slate-200";
  }
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case "pending":
      return "bg-amber-50 text-amber-700 border-amber-200";
    case "approved":
      return "bg-emerald-50 text-emerald-700 border-emerald-200";
    case "invalidated":
      return "bg-purple-50 text-purple-700 border-purple-200";
    case "rejected":
      return "bg-rose-50 text-rose-700 border-rose-200";
    default:
      return "bg-slate-50 text-slate-600 border-slate-200";
  }
}

export interface ApprovalInitialData {
  role: string;
  items: ApprovalQueueItem[];
}

export function ApprovalCenterClient({
  initialData,
}: {
  initialData?: ApprovalInitialData;
}) {
  const [statusFilter, setStatusFilter] = useState<string>("pending");
  const [items, setItems] = useState<ApprovalQueueItem[]>(
    initialData?.items ?? []
  );
  const [userRole, setUserRole] = useState<string>(initialData?.role ?? "");
  const [loading, setLoading] = useState<boolean>(!initialData);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Edit / Revise modal state
  const [editingItem, setEditingItem] = useState<ApprovalQueueItem | null>(null);
  const [editDraftText, setEditDraftText] = useState("");
  const [editViText, setEditViText] = useState("");
  const [editReason, setEditReason] = useState("");

  // Reject note state
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  const loadApprovals = useCallback(async (status: string) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/approvals?status=${encodeURIComponent(status)}&limit=50`, {
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setErrorMsg(json?.error?.message || "Không thể tải danh sách phê duyệt.");
        setItems([]);
      } else {
        setItems(json.data.items ?? []);
        setUserRole(json.data.role ?? "");
      }
    } catch {
      setErrorMsg("Lỗi kết nối tới API phê duyệt.");
    } finally {
      setLoading(false);
    }
  }, []);

  // Skip the initial fetch only while the server-rendered pending queue matches
  // (StrictMode-safe); any tab switch or manual action fetches via /api/approvals.
  const initialStatusRef = useRef<string | null>(
    initialData ? "pending" : null
  );
  useEffect(() => {
    if (
      initialData &&
      statusFilter === "pending" &&
      initialStatusRef.current === "pending"
    ) {
      return;
    }
    initialStatusRef.current = null;
    void loadApprovals(statusFilter);
  }, [statusFilter, loadApprovals, initialData]);

  async function handleApprove(item: ApprovalQueueItem) {
    setBusyId(item.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/approvals/${item.id}/decide`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: "approved",
          expectedContentSha256: item.revision?.content_sha256 ?? item.content_sha256 ?? null,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setFeedback({ type: "err", text: json?.error?.message || "Phê duyệt thất bại." });
      } else {
        setFeedback({
          type: "ok",
          text: `Đã phê duyệt thành công (Hash v1: ${(item.content_sha256 ?? "").slice(0, 12)}…).`,
        });
        await loadApprovals(statusFilter);
      }
    } catch {
      setFeedback({ type: "err", text: "Lỗi kết nối khi gửi phê duyệt." });
    } finally {
      setBusyId(null);
    }
  }

  async function handleReject(id: string) {
    setBusyId(id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/approvals/${id}/decide`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: "rejected",
          decisionNotes: rejectReason,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setFeedback({ type: "err", text: json?.error?.message || "Từ chối thất bại." });
      } else {
        setRejectingId(null);
        setRejectReason("");
        setFeedback({ type: "ok", text: "Đã từ chối yêu cầu phê duyệt và ghi nhật ký kiểm toán." });
        await loadApprovals(statusFilter);
      }
    } catch {
      setFeedback({ type: "err", text: "Lỗi kết nối khi từ chối." });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeliver(item: ApprovalQueueItem) {
    setBusyId(item.id);
    setFeedback(null);
    try {
      const res = await fetch("/api/messages/deliver", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approvalId: item.id }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setFeedback({ type: "err", text: json?.error?.message || "Gửi tin nhắn thất bại." });
      } else {
        setFeedback({
          type: "ok",
          text: `Đã gửi tin nhắn qua kênh ${json.data.channelCode} (Trạng thái: ${json.data.deliveryStatus} · ID: ${json.data.providerMessageId}).`,
        });
        await loadApprovals(statusFilter);
      }
    } catch {
      setFeedback({ type: "err", text: "Lỗi kết nối khi gọi Message Delivery Service." });
    } finally {
      setBusyId(null);
    }
  }

  function openEditor(item: ApprovalQueueItem) {
    setEditingItem(item);
    setEditDraftText(item.revision?.draft_content ?? "");
    setEditViText(item.revision?.staff_translation_vi ?? "");
    setEditReason("");
  }

  async function handleSaveRevision() {
    if (!editingItem) return;
    setBusyId(editingItem.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/approvals/${editingItem.id}/revise`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          editedDraftContent: editDraftText,
          editedStaffTranslationVi: editViText,
          editReason,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setFeedback({ type: "err", text: json?.error?.message || "Không thể lưu phiên bản mới." });
      } else {
        const d = json.data;
        setEditingItem(null);
        setFeedback({
          type: "ok",
          text: `Đã tạo phiên bản v${d.newVersionNumber} (SHA-256: ${String(d.newContentSha256).slice(0, 12)}…) và tự động vô hiệu hóa bản duyệt cũ.`,
        });
        await loadApprovals(statusFilter);
      }
    } catch {
      setFeedback({ type: "err", text: "Lỗi kết nối khi lưu phiên bản chỉnh sửa." });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      {/* Top Bar: Filter Tabs & Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-2xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setStatusFilter(tab.key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                statusFilter === tab.key
                  ? "bg-teal-600 text-white shadow-2xs"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          {userRole && (
            <span className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
              Vai trò: {userRole}
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadApprovals(statusFilter)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Tải lại
          </button>
        </div>
      </div>

      {/* Feedback banner */}
      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            feedback.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          {feedback.type === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
          {errorMsg}
        </div>
      )}

      {/* Queue List */}
      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
          Đang tải hàng chờ phê duyệt Approval-First…
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <ShieldCheck className="mx-auto h-8 w-8 text-teal-600" />
          <p className="mt-2 text-sm font-semibold text-slate-900">
            Không có yêu cầu phê duyệt ở trạng thái này
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Mọi bản nháp AI tư vấn đa ngôn ngữ, đề xuất cập nhật hồ sơ ứng viên và phê duyệt nghiệp vụ đều phải đi qua đây trước khi gửi đi.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((item) => {
            const rev = item.revision;
            const isBusy = busyId === item.id;
            return (
              <div
                key={item.id}
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-2xs"
              >
                {/* Header Row */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {item.approval_type}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(item.status)}`}
                      >
                        {item.status}
                      </span>
                      {rev && (
                        <>
                          <span className="rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-700">
                            v{rev.version_number} · {rev.target_language.toUpperCase()}
                          </span>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${riskBadgeClass(rev.risk_level)}`}
                          >
                            Risk: {rev.risk_level}
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-xs text-slate-500">
                      {item.candidate
                        ? `${item.candidate.full_name} (${item.candidate.candidate_code ?? item.candidate.id.slice(0, 8)}) · ${item.candidate.nationality} · ${item.candidate.tokutei_sector}`
                        : `${item.entity_type} · ${item.entity_id.slice(0, 8)}`}
                      {" · "}
                      {new Date(item.created_at).toLocaleString("vi-VN")}
                    </p>
                  </div>

                  {(rev?.content_sha256 || item.content_sha256) && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] text-slate-600">
                      SHA-256: {(rev?.content_sha256 ?? item.content_sha256 ?? "").slice(0, 16)}…
                    </div>
                  )}
                </div>

                {/* Side-by-side Draft Content & Vietnamese Translation */}
                {rev ? (
                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                      <p className="text-[11px] font-semibold text-slate-500 uppercase">
                        Nội dung gửi ứng viên ({rev.target_language.toUpperCase()})
                      </p>
                      <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-slate-800">
                        {rev.draft_content}
                      </p>
                    </div>
                    <div className="rounded-lg border border-teal-100 bg-teal-50/40 p-3.5">
                      <p className="text-[11px] font-semibold text-teal-700 uppercase">
                        Bản dịch Tiếng Việt cho nhân sự duyệt
                      </p>
                      <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-slate-800">
                        {rev.staff_translation_vi}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="mt-3 text-xs text-slate-600">
                    {item.request_notes ?? "Không có ghi chú bổ sung."}
                  </p>
                )}

                {/* Risk Flags */}
                {rev && Array.isArray(rev.risk_flags) && rev.risk_flags.length > 0 && (
                  <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50/70 p-3">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-800">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      Cảnh báo Risk Guard ({rev.risk_flags.length})
                    </div>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs text-amber-900">
                      {rev.risk_flags.map((flag, i) => (
                        <li key={i}>
                          <span className="font-semibold">[{flag.severity}]</span> {flag.reasonVi}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Invalidation Banner */}
                {item.invalidation_reason && (
                  <p className="mt-3 rounded-lg border border-purple-200 bg-purple-50 px-3 py-2 text-xs text-purple-800">
                    <strong>Vô hiệu hóa:</strong> {item.invalidation_reason}
                  </p>
                )}

                {/* Reject inline prompt */}
                {rejectingId === item.id && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-rose-200 bg-rose-50/60 p-3">
                    <input
                      type="text"
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      placeholder="Nhập lý do từ chối bắt buộc…"
                      className="min-w-[240px] flex-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-rose-400 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleReject(item.id)}
                      className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                    >
                      Xác nhận từ chối
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRejectingId(null);
                        setRejectReason("");
                      }}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600"
                    >
                      Hủy
                    </button>
                  </div>
                )}

                {/* Action Bar */}
                <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-3">
                  {rev && (item.status === "pending" || item.status === "approved") && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => openEditor(item)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      {item.status === "approved"
                        ? "Sửa (vô hiệu hóa duyệt cũ)"
                        : "Chỉnh sửa bản nháp"}
                    </button>
                  )}

                  {rev && item.status === "approved" && item.approval_type === "outbound_reply" && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDeliver(item)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Gửi tin đã duyệt
                    </button>
                  )}

                  {item.status === "pending" && (
                    <>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setRejectingId(item.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        Từ chối
                      </button>
                      <button
                        type="button"
                        disabled={isBusy || rev?.risk_level === "blocked"}
                        onClick={() => void handleApprove(item)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Phê duyệt phiên bản này
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Revision Editor Modal */}
      {editingItem && editingItem.revision && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Chỉnh sửa bản nháp v{editingItem.revision.version_number} → v
              {editingItem.revision.version_number + 1}
            </h3>
            <p className="mt-1 text-xs text-amber-700">
              Lưu ý Approval-First: Khi lưu chỉnh sửa, hệ thống tạo phiên bản mới có SHA-256 mới và tự động vô hiệu hóa (invalidate) bản duyệt trước đó.
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Nội dung gửi ứng viên ({editingItem.revision.target_language.toUpperCase()})
                </label>
                <textarea
                  rows={4}
                  value={editDraftText}
                  onChange={(e) => setEditDraftText(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-teal-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Bản dịch Tiếng Việt đối chiếu
                </label>
                <textarea
                  rows={3}
                  value={editViText}
                  onChange={(e) => setEditViText(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-teal-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Lý do chỉnh sửa (lưu Audit Log)
                </label>
                <input
                  type="text"
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="Ví dụ: Điều chỉnh lại câu chữ cho rõ bước nộp hồ sơ…"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-teal-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={busyId === editingItem.id}
                onClick={() => void handleSaveRevision()}
                className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                Lưu v{editingItem.revision.version_number + 1} & Yêu cầu duyệt lại
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
