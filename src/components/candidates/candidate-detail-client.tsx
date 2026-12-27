"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  CalendarClock,
  FileText,
  Languages,
  MessageSquare,
  Pencil,
  Send,
  ShieldAlert,
  Sparkles,
  User,
  Briefcase,
  Activity,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import {
  getActivityTypeLabel,
  getApprovalTypeLabel,
  getContactChannelLabel,
  getDocumentTypeLabel,
  getGenderLabel,
  getJlptLabel,
  getJlptShortLabel,
  getLocationStatusLabel,
  getTokuteiSectorLabel,
  getTokuteiSectorNameVi,
  isTokuteiLanguageQualified,
  shouldShowJapanResidenceFields,
} from "@/lib/utils/tokutei";
import type {
  CandidateActivityItem,
  CandidateConversationItem,
  CandidateDetailBundle,
} from "@/modules/candidates/service";
import type { CandidateRecord } from "@/modules/candidates/schema";
import { EmptyState, StatusBadge } from "@/components/shared/data-states";
import { CandidateFormModal } from "@/components/candidates/candidate-form-modal";

const DETAIL_TABS = [
  { id: "overview", label: "Tổng quan", icon: Sparkles },
  { id: "personal", label: "Thông tin cá nhân", icon: User },
  { id: "japanese", label: "Tiếng Nhật", icon: Languages },
  { id: "experience", label: "Kinh nghiệm", icon: Briefcase },
  { id: "documents", label: "Giấy tờ", icon: FileText },
  { id: "applications", label: "Hồ sơ ứng tuyển", icon: Briefcase },
  { id: "conversations", label: "Lịch sử tư vấn", icon: MessageSquare },
  { id: "activities", label: "Ghi chú & chăm sóc", icon: Activity },
] as const;

// Contact channels relevant to Indonesian candidates.
const CONTACT_CHANNEL_OPTIONS = [
  { value: "whatsapp", label: "WhatsApp" },
  { value: "messenger", label: "Messenger" },
  { value: "instagram", label: "Instagram" },
] as const;

type TabId = (typeof DETAIL_TABS)[number]["id"];

export function CandidateDetailClient({
  initialData,
}: {
  initialData: CandidateDetailBundle;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [candidate, setCandidate] = useState<CandidateRecord>(
    initialData.candidate
  );
  const [conversations, setConversations] = useState<
    CandidateConversationItem[]
  >(initialData.conversations);
  const [activities, setActivities] = useState<CandidateActivityItem[]>(
    initialData.activities
  );

  const [editOpen, setEditOpen] = useState(false);

  // Consultation form state
  const [convChannel, setConvChannel] = useState("whatsapp");
  const [convSender, setConvSender] = useState("Tư vấn viên");
  const [convContent, setConvContent] = useState("");
  const [convBusy, setConvBusy] = useState(false);

  // Activity / Note / Care schedule form state
  const [actType, setActType] = useState<"note" | "follow_up" | "call">(
    "follow_up"
  );
  const [actTitle, setActTitle] = useState("");
  const [actDesc, setActDesc] = useState("");
  const [followUpAt, setFollowUpAt] = useState("");
  const [actBusy, setActBusy] = useState(false);

  const [toast, setToast] = useState<string | null>(null);

  const careSchedules = activities.filter(
    (a) =>
      a.activity_type === "follow_up" ||
      Boolean(a.payload && a.payload.follow_up_at)
  );

  async function handleAddConversation(e: React.FormEvent) {
    e.preventDefault();
    if (convContent.trim().length < 2) return;
    setConvBusy(true);
    try {
      const res = await fetch(`/api/candidates/${candidate.id}/conversations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel: convChannel,
          direction: "outbound",
          sender_name: convSender.trim() || "Tư vấn viên",
          content: convContent.trim(),
        }),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        setConversations((prev) => [
          json.data as CandidateConversationItem,
          ...prev,
        ]);
        setConvContent("");
        setToast("Đã lưu nội dung tư vấn. Tin gửi đi đang là bản nháp, chưa được gửi.");
      }
    } finally {
      setConvBusy(false);
    }
  }

  async function handleAddActivity(e: React.FormEvent) {
    e.preventDefault();
    if (actTitle.trim().length < 2) return;
    setActBusy(true);
    try {
      const res = await fetch(`/api/candidates/${candidate.id}/activities`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          activity_type: actType,
          title: actTitle.trim(),
          description: actDesc.trim() || null,
          follow_up_at: followUpAt || null,
        }),
      });
      const json = await res.json();
      if (res.ok && json.ok) {
        setActivities((prev) => [json.data as CandidateActivityItem, ...prev]);
        setActTitle("");
        setActDesc("");
        setFollowUpAt("");
        setToast(
          actType === "follow_up"
            ? "Đã lưu lịch chăm sóc vào Supabase."
            : "Đã lưu ghi chú / hoạt động vào Supabase."
        );
      }
    } finally {
      setActBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Breadcrumb & Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link
            href="/candidates"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Quay lại danh sách ứng viên
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              {candidate.full_name}
            </h1>
            <StatusBadge value={candidate.stage} />
            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-600">
              {candidate.candidate_code ?? candidate.id.slice(0, 8)}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            {candidate.nationality} ·{" "}
            {candidate.jlpt_level === "NONE"
              ? "Chưa có JLPT/JFT"
              : candidate.jlpt_level === "JFT-Basic"
                ? "JFT-Basic"
                : `JLPT ${getJlptShortLabel(candidate.jlpt_level)}`}{" "}
            · Ngành {getTokuteiSectorNameVi(candidate.tokutei_sector)}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setEditOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700"
          >
            <Pencil className="h-3.5 w-3.5" />
            Chỉnh sửa hồ sơ
          </button>
        </div>
      </div>

      {toast && (
        <div className="flex items-center justify-between rounded-lg border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs text-teal-900">
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="font-semibold text-teal-700"
          >
            Đóng
          </button>
        </div>
      )}

      {/* 8 Tabs Navigation */}
      <div className="overflow-x-auto border-b border-slate-200">
        <nav className="flex min-w-max gap-1" aria-label="Tabs chi tiết ứng viên">
          {DETAIL_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs font-medium whitespace-nowrap transition-colors",
                  active
                    ? "border-teal-600 text-teal-700"
                    : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* TAB 1: Overview */}
      {activeTab === "overview" && (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">Điểm phù hợp AI</p>
                <p className="mt-1.5 text-2xl font-bold text-teal-700">
                  {candidate.ai_match_score !== null
                    ? `${candidate.ai_match_score}%`
                    : "—"}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">Đơn ứng tuyển</p>
                <p className="mt-1.5 text-2xl font-bold text-slate-900">
                  {initialData.applications.length}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">Giấy tờ đã nộp</p>
                <p className="mt-1.5 text-2xl font-bold text-slate-900">
                  {initialData.documents.length}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-sm font-semibold text-slate-900">
                Ghi chú hồ sơ &amp; Đánh giá AI
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">
                {candidate.notes || "Chưa có ghi chú cho hồ sơ này."}
              </p>
              {candidate.ai_summary_vi || candidate.ai_summary_ja ? (
                <div className="mt-4 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2">
                  <div>
                    <p className="text-[11px] font-semibold text-teal-700 uppercase">
                      Tóm tắt AI (Tiếng Việt)
                    </p>
                    <p className="mt-1 text-xs text-slate-600">
                      {candidate.ai_summary_vi ?? "—"}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold text-teal-700 uppercase">
                      Tóm tắt AI (tiếng Nhật)
                    </p>
                    <p className="mt-1 text-xs text-slate-600">
                      {candidate.ai_summary_ja ?? "—"}
                    </p>
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          {/* Care Schedule Summary */}
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <CalendarClock className="h-4 w-4 text-teal-600" />
                Lịch chăm sóc
              </h2>
              <button
                type="button"
                onClick={() => setActiveTab("activities")}
                className="text-xs font-medium text-teal-700 hover:underline"
              >
                + Thêm lịch
              </button>
            </div>
            {careSchedules.length === 0 ? (
              <p className="mt-4 text-xs text-slate-400">
                Chưa có lịch chăm sóc nào được đặt.
              </p>
            ) : (
              <ul className="mt-4 space-y-3 text-xs">
                {careSchedules.slice(0, 5).map((item) => (
                  <li
                    key={item.id}
                    className="rounded-lg border border-slate-100 bg-slate-50 p-3"
                  >
                    <p className="font-semibold text-slate-800">{item.title}</p>
                    {typeof item.payload?.follow_up_at === "string" ? (
                      <p className="mt-1 text-[11px] font-medium text-teal-700">
                        Hẹn chăm sóc: {item.payload.follow_up_at}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}

            {initialData.approvals.length > 0 && (
              <div className="mt-5 border-t border-slate-100 pt-4">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <ShieldAlert className="h-3.5 w-3.5 text-amber-500" />
                  Yêu cầu phê duyệt ({initialData.approvals.length})
                </p>
                <ul className="mt-2 space-y-2 text-xs">
                  {initialData.approvals.map((ap) => (
                    <li
                      key={ap.id}
                      className="flex items-center justify-between rounded bg-slate-50 px-2.5 py-1.5"
                    >
                      <span className="truncate text-slate-700">
                        {getApprovalTypeLabel(ap.approval_type)}
                      </span>
                      <StatusBadge value={ap.status} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Personal Information */}
      {activeTab === "personal" && (
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-sm font-semibold text-slate-900">
            Thông tin cá nhân &amp; Cư trú
          </h2>
          <dl className="mt-4 grid gap-4 text-xs sm:grid-cols-2 lg:grid-cols-3">
            {[
              ["Họ và tên", candidate.full_name],
              ["Tên Katakana", candidate.full_name_kana ?? "—"],
              ["Mã hồ sơ", candidate.candidate_code ?? "—"],
              ["Quốc gia", candidate.nationality],
              ["Ngày sinh", candidate.date_of_birth ?? "—"],
              ["Giới tính", getGenderLabel(candidate.gender)],
              ["Email", candidate.email ?? "—"],
              ["Điện thoại", candidate.phone ?? "—"],
              ["Tình trạng cư trú", getLocationStatusLabel(candidate.location_status)],
              [
                "Tỉnh hiện tại",
                candidate.current_prefecture ??
                  (shouldShowJapanResidenceFields(candidate.location_status)
                    ? "—"
                    : "Chưa sang Nhật"),
              ],
              [
                "Loại Visa",
                candidate.visa_type ??
                  (shouldShowJapanResidenceFields(candidate.location_status)
                    ? "—"
                    : "Chưa sang Nhật"),
              ],
              [
                "Hạn Visa",
                candidate.visa_expires_at ??
                  (shouldShowJapanResidenceFields(candidate.location_status)
                    ? "—"
                    : "Chưa sang Nhật"),
              ],
            ].map(([label, value]) => (
              <div
                key={label}
                className="rounded-lg border border-slate-100 bg-slate-50/70 p-3"
              >
                <dt className="text-[11px] font-medium text-slate-500">
                  {label}
                </dt>
                <dd className="mt-1 font-semibold text-slate-900">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {/* TAB 3: Japanese Language */}
      {activeTab === "japanese" && (
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-sm font-semibold text-slate-900">
            Năng lực tiếng Nhật (JLPT / JFT-Basic)
          </h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            <div className="rounded-lg border border-teal-200 bg-teal-50/60 p-4">
              <p className="text-xs text-teal-800">
                {getJlptLabel(candidate.jlpt_level)}
              </p>
              <p className="mt-1 text-2xl font-bold text-teal-900">
                {getJlptShortLabel(candidate.jlpt_level)}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs text-slate-500">Điều kiện Tokutei tối thiểu</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {isTokuteiLanguageQualified(candidate.jlpt_level)
                  ? "Đạt chuẩn ngôn ngữ (≥ N4 / JFT-Basic)"
                  : "Chưa đạt chuẩn tối thiểu"}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs text-slate-500">Kênh tiếp nhận</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {getContactChannelLabel(candidate.source_channel)}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Experience */}
      {activeTab === "experience" && (
        <div className="rounded-xl border border-slate-200 bg-white p-6">
          <h2 className="text-sm font-semibold text-slate-900">
            Ngành nghề Tokutei &amp; Kinh nghiệm làm việc
          </h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs">
              <p className="text-slate-500">Ngành Tokutei đăng ký</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {getTokuteiSectorLabel(candidate.tokutei_sector)}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs">
              <p className="text-slate-500">Chứng chỉ kỹ năng Tokutei</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {candidate.tokutei_cert_passed
                  ? "Đã đỗ kỳ thi kỹ năng"
                  : "Chưa có / Đang ôn thi"}
              </p>
            </div>
          </div>
          <div className="mt-4 rounded-lg border border-slate-200 p-4 text-xs">
            <p className="font-semibold text-slate-700">
              Mô tả kinh nghiệm &amp; ghi chú chuyên môn
            </p>
            <p className="mt-1.5 whitespace-pre-line text-slate-600">
              {candidate.notes || "Chưa có thông tin kinh nghiệm chi tiết."}
            </p>
          </div>
        </div>
      )}

      {/* TAB 5: Documents */}
      {activeTab === "documents" && (
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">
            Hồ sơ &amp; giấy tờ đính kèm
          </h2>
          {initialData.documents.length === 0 ? (
            <div className="mt-4">
              <EmptyState
                title="Chưa có tài liệu nào"
                description="CV, hộ chiếu, Zairyu Card, bằng JLPT và chứng chỉ Tokutei của ứng viên sẽ hiển thị tại đây."
              />
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-2.5">Loại giấy tờ</th>
                    <th className="px-4 py-2.5">Tên tệp</th>
                    <th className="px-4 py-2.5">Hạn hiệu lực</th>
                    <th className="px-4 py-2.5">Xác minh</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {initialData.documents.map((doc) => (
                    <tr key={doc.id}>
                      <td className="px-4 py-3 font-medium text-slate-800">
                        {getDocumentTypeLabel(doc.doc_type)}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-600">
                        {doc.file_name}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {doc.expires_at ?? "—"}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge
                          value={doc.verified_at ? "approved" : "pending"}
                          label={doc.verified_at ? "Đã xác minh" : "Chờ kiểm tra"}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 6: Applications */}
      {activeTab === "applications" && (
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">
            Hồ sơ ứng tuyển theo đơn tuyển
          </h2>
          {initialData.applications.length === 0 ? (
            <div className="mt-4">
              <EmptyState
                title="Chưa ghép đơn tuyển nào"
                description="Ứng viên này chưa được gắn với đơn tuyển nào."
              />
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-2.5">Đơn tuyển</th>
                    <th className="px-4 py-2.5">Giai đoạn</th>
                    <th className="px-4 py-2.5">Độ phù hợp AI</th>
                    <th className="px-4 py-2.5">Phỏng vấn</th>
                    <th className="px-4 py-2.5">Naitei</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {initialData.applications.map((app) => (
                    <tr key={app.id}>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900">
                          {app.job_orders?.title ?? app.job_order_id.slice(0, 8)}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {app.job_orders?.company_name ?? "—"} ·{" "}
                          {app.job_orders?.prefecture ?? "—"}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge value={app.stage} />
                      </td>
                      <td className="px-4 py-3 font-semibold text-teal-700">
                        {app.ai_match_score !== null
                          ? `${app.ai_match_score}%`
                          : "—"}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {app.interview_scheduled_at
                          ? new Date(app.interview_scheduled_at).toLocaleString(
                              "vi-VN"
                            )
                          : "—"}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        {app.naitei_date ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 7: Conversations (Lịch sử tư vấn) */}
      {activeTab === "conversations" && (
        <div className="grid gap-6 lg:grid-cols-3">
          <form
            onSubmit={handleAddConversation}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-xs"
          >
            <h2 className="text-sm font-semibold text-slate-900">
              Ghi nhận lịch sử tư vấn
            </h2>
            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Kênh liên hệ
              </label>
              <select
                value={convChannel}
                onChange={(e) => setConvChannel(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800"
              >
                {CONTACT_CHANNEL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Người tư vấn
              </label>
              <input
                type="text"
                value={convSender}
                onChange={(e) => setConvSender(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-800"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Nội dung tư vấn
              </label>
              <textarea
                rows={4}
                required
                value={convContent}
                onChange={(e) => setConvContent(e.target.value)}
                placeholder="Nhập nội dung trao đổi với ứng viên..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-800"
              />
            </div>
            <button
              type="submit"
              disabled={convBusy}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
            >
              <Send className="h-3.5 w-3.5" />
              Lưu lịch sử tư vấn
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2">
            <h2 className="text-sm font-semibold text-slate-900">
              Lịch sử tư vấn ({conversations.length})
            </h2>
            {conversations.length === 0 ? (
              <div className="mt-4">
                <EmptyState
                  title="Chưa có lịch sử tư vấn"
                  description="Thêm ghi nhận trao đổi qua WhatsApp, Messenger hoặc Instagram ở khung bên trái để lưu vào Supabase."
                />
              </div>
            ) : (
              <ul className="mt-4 space-y-3 text-xs">
                {conversations.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">
                        {item.sender_name ?? "Hệ thống"}{" "}
                        <span className="ml-1 rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-700">
                          {getContactChannelLabel(item.channel)}
                        </span>
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {new Date(item.created_at).toLocaleString("vi-VN")}
                      </span>
                    </div>
                    {item.delivery_status === "draft" && (
                      <span className="mt-2 inline-flex rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">
                        Bản nháp · chưa gửi
                      </span>
                    )}
                    {item.delivery_status === "legacy_unverified" && (
                      <span className="mt-2 inline-flex rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                        Lịch sử cũ · chưa xác minh đã gửi
                      </span>
                    )}
                    <p className="mt-1.5 whitespace-pre-line text-slate-700">
                      {item.content}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* TAB 8: Activities (Ghi chú & Lịch chăm sóc) */}
      {activeTab === "activities" && (
        <div className="grid gap-6 lg:grid-cols-3">
          <form
            onSubmit={handleAddActivity}
            className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 text-xs"
          >
            <h2 className="text-sm font-semibold text-slate-900">
              Thêm ghi chú / lịch chăm sóc
            </h2>
            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Loại hoạt động
              </label>
              <select
                value={actType}
                onChange={(e) =>
                  setActType(e.target.value as "note" | "follow_up" | "call")
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-800"
              >
                <option value="follow_up">Lịch chăm sóc</option>
                <option value="note">Ghi chú hồ sơ</option>
                <option value="call">Ghi nhận cuộc gọi</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Tiêu đề
              </label>
              <input
                type="text"
                required
                value={actTitle}
                onChange={(e) => setActTitle(e.target.value)}
                placeholder="VD: Gọi nhắc bổ sung ảnh Zairyu Card"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-800"
              />
            </div>
            {actType === "follow_up" && (
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Ngày giờ hẹn chăm sóc
                </label>
                <input
                  type="datetime-local"
                  value={followUpAt}
                  onChange={(e) => setFollowUpAt(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-800"
                />
              </div>
            )}
            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Chi tiết
              </label>
              <textarea
                rows={3}
                value={actDesc}
                onChange={(e) => setActDesc(e.target.value)}
                placeholder="Mô tả chi tiết nội dung cần theo dõi..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-800"
              />
            </div>
            <button
              type="submit"
              disabled={actBusy}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
            >
              <CalendarClock className="h-3.5 w-3.5" />
              Lưu hoạt động
            </button>
          </form>

          <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2">
            <h2 className="text-sm font-semibold text-slate-900">
              Nhật ký hoạt động &amp; Lịch chăm sóc ({activities.length})
            </h2>
            {activities.length === 0 ? (
              <div className="mt-4">
                <EmptyState
                  title="Chưa có hoạt động nào"
                  description="Ghi chú nội bộ, lịch chăm sóc và các thay đổi trạng thái tuyển dụng sẽ được ghi lại tại đây."
                />
              </div>
            ) : (
              <ul className="mt-4 space-y-3 text-xs">
                {activities.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-900">
                        {item.title}
                        <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                          {getActivityTypeLabel(item.activity_type)}
                        </span>
                      </span>
                      <span className="text-[11px] text-slate-400">
                        {new Date(item.created_at).toLocaleString("vi-VN")}
                      </span>
                    </div>
                    {typeof item.payload?.follow_up_at === "string" ? (
                      <p className="mt-1 text-[11px] font-semibold text-teal-700">
                        Lịch chăm sóc: {item.payload.follow_up_at}
                      </p>
                    ) : null}
                    {item.description ? (
                      <p className="mt-1 text-slate-600">{item.description}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Edit Modal */}
      {editOpen && (
        <CandidateFormModal
          mode="edit"
          initial={candidate}
          onClose={() => setEditOpen(false)}
          onSaved={(updated) => {
            setCandidate(updated);
            setEditOpen(false);
            setToast("Đã cập nhật thông tin ứng viên trên Supabase.");
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
