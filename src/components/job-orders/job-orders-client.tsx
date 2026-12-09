"use client";

import { useMemo, useState } from "react";
import {
  Plus,
  Pencil,
  Trash2,
  Search,
  X,
  MapPin,
  Calendar,
  Users,
} from "lucide-react";
import type { JobOrderRow } from "@/lib/dashboard/queries";
import {
  GENDER_REQUIREMENTS,
  JAPAN_PREFECTURES,
  JLPT_LEVELS,
  TOKUTEI_SECTORS,
  type GenderRequirement,
} from "@/lib/utils/tokutei";
import { EmptyState, StatusBadge } from "@/components/shared/data-states";

const STATUS_OPTIONS = [
  { value: "open", label: "Đang tuyển (open)" },
  { value: "draft", label: "Nháp (draft)" },
  { value: "paused", label: "Tạm dừng (paused)" },
  { value: "filled", label: "Đã đủ người (filled)" },
  { value: "closed", label: "Đã đóng (closed)" },
] as const;

const PREFECTURE_REGIONS = Array.from(
  new Set(JAPAN_PREFECTURES.map((p) => p.region))
);

const PREFECTURE_LABEL_MAP = new Map(
  JAPAN_PREFECTURES.map((p) => [p.name, `${p.name} (${p.nameJa})`])
);

const GENDER_LABEL_MAP = new Map<string, string>(
  GENDER_REQUIREMENTS.map((g) => [g.value, g.labelVi])
);

const SECTOR_LABEL_MAP = new Map(
  TOKUTEI_SECTORS.map((sector) => [
    sector.code,
    `${sector.nameVi} (${sector.nameJa})`,
  ])
);

function getPreferredGender(job: JobOrderRow): GenderRequirement {
  const raw = job.requirements_json?.preferred_gender;
  if (raw === "male" || raw === "female" || raw === "any") {
    return raw;
  }
  return "any";
}

function getAcceptJftBasic(job: JobOrderRow): boolean {
  if (job.required_jlpt === "JFT-Basic") return true;
  return Boolean(job.requirements_json?.accept_jft_basic);
}

function formatLanguageRequirement(job: JobOrderRow): string {
  const acceptJft = getAcceptJftBasic(job);
  if (job.required_jlpt === "JFT-Basic") return "JFT-Basic";
  if (acceptJft) {
    return job.required_jlpt === "NONE"
      ? "JFT-Basic"
      : `${job.required_jlpt} / JFT-Basic`;
  }
  return job.required_jlpt;
}

function getReqString(
  job: JobOrderRow,
  key: "sub_sector" | "order_type" | "target_nationality" | "issue_date"
): string | null {
  const val = job.requirements_json?.[key];
  return typeof val === "string" && val.trim().length > 0 ? val.trim() : null;
}

function getFilledCount(job: JobOrderRow): number | null {
  const val = job.requirements_json?.filled_count;
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

interface FormState {
  order_code: string;
  rso_name: string;
  tokutei_sector: string;
  prefecture: string;
  city: string;
  required_jlpt: string;
  accept_jft_basic: boolean;
  preferred_gender: GenderRequirement;
  headcount: string;
  base_salary_jpy: string;
  housing_support: boolean;
  status: string;
  deadline_at: string;
}

const DEFAULT_FORM: FormState = {
  order_code: "",
  rso_name: "",
  tokutei_sector: TOKUTEI_SECTORS[0]?.code ?? "kaigo",
  prefecture: "Tokyo",
  city: "",
  required_jlpt: "N4",
  accept_jft_basic: true,
  preferred_gender: "any",
  headcount: "2",
  base_salary_jpy: "200000",
  housing_support: true,
  status: "open",
  deadline_at: "",
};

interface JobOrdersClientProps {
  initialJobOrders: JobOrderRow[];
  canManage: boolean;
}

export function JobOrdersClient({
  initialJobOrders,
  canManage,
}: JobOrdersClientProps) {
  const [jobOrders, setJobOrders] = useState<JobOrderRow[]>(initialJobOrders);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingJob, setEditingJob] = useState<JobOrderRow | null>(null);
  const [deletingJob, setDeletingJob] = useState<JobOrderRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [form, setForm] = useState<FormState>(DEFAULT_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const filteredJobOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return jobOrders.filter((job) => {
      if (statusFilter !== "all" && job.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const sectorText = (
        SECTOR_LABEL_MAP.get(job.tokutei_sector) ?? job.tokutei_sector
      ).toLowerCase();
      const prefText = (
        PREFECTURE_LABEL_MAP.get(job.prefecture) ?? job.prefecture
      ).toLowerCase();
      return (
        job.order_code.toLowerCase().includes(q) ||
        job.title.toLowerCase().includes(q) ||
        sectorText.includes(q) ||
        prefText.includes(q) ||
        (job.city ?? "").toLowerCase().includes(q) ||
        (job.rso_name ?? "").toLowerCase().includes(q)
      );
    });
  }, [jobOrders, searchQuery, statusFilter]);

  function openCreateModal() {
    setEditingJob(null);
    setForm(DEFAULT_FORM);
    setFormError(null);
    setIsModalOpen(true);
  }

  function openEditModal(job: JobOrderRow) {
    setEditingJob(job);
    setForm({
      order_code: job.order_code,
      rso_name: job.rso_name ?? "",
      tokutei_sector: job.tokutei_sector,
      prefecture: job.prefecture,
      city: job.city ?? "",
      required_jlpt: job.required_jlpt,
      accept_jft_basic: getAcceptJftBasic(job),
      preferred_gender: getPreferredGender(job),
      headcount: String(job.headcount),
      base_salary_jpy: job.base_salary_jpy ? String(job.base_salary_jpy) : "",
      housing_support: job.housing_support,
      status: job.status,
      deadline_at: job.deadline_at ?? "",
    });
    setFormError(null);
    setIsModalOpen(true);
  }

  function closeModal() {
    if (submitting) return;
    setIsModalOpen(false);
    setEditingJob(null);
    setFormError(null);
  }

  async function handleConfirmDelete() {
    if (!deletingJob) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/job-orders/${deletingJob.id}`, {
        method: "DELETE",
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: { message?: string };
      };
      if (!res.ok || !json.ok) {
        setToastMessage(
          json.error?.message ?? "Không thể xóa đơn tuyển dụng. Vui lòng thử lại."
        );
        return;
      }
      setJobOrders((prev) => prev.filter((item) => item.id !== deletingJob.id));
      setToastMessage(`Đã xóa đơn tuyển ${deletingJob.order_code}.`);
      setDeletingJob(null);
    } catch {
      setToastMessage("Lỗi kết nối khi xóa đơn tuyển dụng.");
    } finally {
      setDeleting(false);
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setFormError(null);

    try {
      const payload = {
        order_code: form.order_code.trim() || undefined,
        rso_name: form.rso_name.trim() || null,
        tokutei_sector: form.tokutei_sector,
        prefecture: form.prefecture,
        city: form.city.trim() || null,
        required_jlpt: form.required_jlpt,
        accept_jft_basic:
          form.required_jlpt === "JFT-Basic" ? true : form.accept_jft_basic,
        preferred_gender: form.preferred_gender,
        headcount: Number(form.headcount),
        base_salary_jpy: form.base_salary_jpy.trim()
          ? Number(form.base_salary_jpy.trim())
          : null,
        housing_support: form.housing_support,
        status: form.status,
        deadline_at: form.deadline_at.trim() || null,
      };

      const url = editingJob
        ? `/api/job-orders/${editingJob.id}`
        : "/api/job-orders";
      const method = editingJob ? "PATCH" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = (await res.json()) as {
        ok: boolean;
        data?: JobOrderRow;
        error?: { message?: string };
      };

      if (!res.ok || !json.ok || !json.data) {
        setFormError(
          json.error?.message ?? "Không thể lưu đơn tuyển dụng. Vui lòng thử lại."
        );
        return;
      }

      const saved = json.data;
      if (editingJob) {
        setJobOrders((prev) =>
          prev.map((item) => (item.id === saved.id ? saved : item))
        );
        setToastMessage(`Đã cập nhật đơn tuyển ${saved.order_code}.`);
      } else {
        setJobOrders((prev) => [saved, ...prev]);
        setToastMessage(`Đã tạo đơn tuyển mới ${saved.order_code}.`);
      }

      setIsModalOpen(false);
      setEditingJob(null);
    } catch {
      setFormError("Lỗi kết nối khi lưu đơn tuyển dụng.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      {toastMessage && (
        <div className="flex items-center justify-between rounded-lg border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs font-medium text-teal-800">
          <span>{toastMessage}</span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="text-teal-700 hover:text-teal-900"
            aria-label="Đóng thông báo"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm mã đơn, ngành nghề, tỉnh..."
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pr-3 pl-9 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Lọc trạng thái đơn tuyển"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
          >
            <option value="all">Tất cả trạng thái ({jobOrders.length})</option>
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {canManage && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-teal-700"
          >
            <Plus className="h-4 w-4" />
            Thêm đơn tuyển
          </button>
        )}
      </div>

      {/* Content */}
      {jobOrders.length === 0 ? (
        <div className="space-y-4">
          <EmptyState
            title="Chưa có đơn tuyển dụng nào"
            description={
              canManage
                ? "Bấm nút bên dưới để tạo đơn tuyển dụng Tokutei (求人票) mới trực tiếp trên hệ thống."
                : "Chưa có bản ghi trong bảng job_orders. Liên hệ Admin để thêm đơn tuyển dụng mới."
            }
          />
          {canManage && (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-teal-700"
              >
                <Plus className="h-4 w-4" />
                Tạo đơn tuyển đầu tiên
              </button>
            </div>
          )}
        </div>
      ) : filteredJobOrders.length === 0 ? (
        <EmptyState
          title="Không tìm thấy đơn tuyển phù hợp"
          description="Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc trạng thái."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold text-slate-500 uppercase">
                <tr>
                  <th className="px-5 py-3">Mã đơn</th>
                  <th className="px-5 py-3">Ngành Tokutei</th>
                  <th className="px-5 py-3">Tỉnh / Khu vực</th>
                  <th className="px-5 py-3">Giới tính</th>
                  <th className="px-5 py-3">Yêu cầu</th>
                  <th className="px-5 py-3 text-right">Lương cơ bản (JPY)</th>
                  <th className="px-5 py-3">Trạng thái</th>
                  {canManage && <th className="px-5 py-3 text-right">Thao tác</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {filteredJobOrders.map((job) => {
                  const gender = getPreferredGender(job);
                  const subSector = getReqString(job, "sub_sector");
                  const orderType = getReqString(job, "order_type");
                  const targetNationality = getReqString(job, "target_nationality");
                  const issueDate = getReqString(job, "issue_date");
                  const filledCount = getFilledCount(job);
                  return (
                    <tr key={job.id} className="hover:bg-slate-50/80">
                      <td className="px-5 py-3.5 font-mono text-[11px] text-slate-500">
                        <div>{job.order_code}</div>
                        {issueDate && (
                          <div className="mt-0.5 text-[10px] text-slate-400">
                            {issueDate}
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="font-semibold text-slate-900">
                          {subSector ??
                            SECTOR_LABEL_MAP.get(job.tokutei_sector) ??
                            job.tokutei_sector}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                          {subSector && (
                            <span>
                              {SECTOR_LABEL_MAP.get(job.tokutei_sector) ??
                                job.tokutei_sector}
                            </span>
                          )}
                          {orderType && (
                            <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                              {orderType}
                            </span>
                          )}
                          {targetNationality && (
                            <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700">
                              {targetNationality}
                            </span>
                          )}
                          {job.rso_name && <span>RSO: {job.rso_name}</span>}
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3 shrink-0 text-slate-400" />
                          {PREFECTURE_LABEL_MAP.get(job.prefecture) ??
                            job.prefecture}
                          {job.city ? `, ${job.city}` : ""}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-slate-700">
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
                          <Users className="h-3 w-3 text-slate-500" />
                          {GENDER_LABEL_MAP.get(gender) ?? "Nam / Nữ (Cả 2)"}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-slate-700">
                        <div>
                          {formatLanguageRequirement(job)} · {job.headcount} người
                          {filledCount !== null && (
                            <span className="ml-1.5 text-[11px] font-medium text-teal-700">
                              (Đạt {filledCount}/{job.headcount})
                            </span>
                          )}
                        </div>
                        {job.deadline_at && (
                          <div className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-500">
                            <Calendar className="h-3 w-3 text-slate-400" />
                            Hạn: {job.deadline_at}
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right font-semibold text-slate-900">
                        {job.base_salary_jpy
                          ? `¥${job.base_salary_jpy.toLocaleString("en-US")}`
                          : "—"}
                      </td>
                      <td className="px-5 py-3.5">
                        <StatusBadge value={job.status} />
                      </td>
                      {canManage && (
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(job)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-100"
                            >
                              <Pencil className="h-3 w-3" />
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingJob(job)}
                              className="inline-flex items-center gap-1 rounded-md border border-rose-200 px-2.5 py-1 text-[11px] font-medium text-rose-700 transition hover:bg-rose-50"
                            >
                              <Trash2 className="h-3 w-3" />
                              Xóa
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Modal */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="job-order-modal-title"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h2
                  id="job-order-modal-title"
                  className="text-base font-semibold text-slate-900"
                >
                  {editingJob
                    ? `Chỉnh sửa đơn tuyển ${editingJob.order_code}`
                    : "Thêm đơn tuyển dụng mới (求人票)"}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Dữ liệu được lưu trực tiếp vào bảng job_orders trên Supabase.
                </p>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="Đóng"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 px-6 py-5">
              {formError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Mã đơn (để trống để tự sinh)
                  </label>
                  <input
                    type="text"
                    value={form.order_code}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, order_code: e.target.value }))
                    }
                    placeholder="VD: JO-20261209-001"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Trạng thái <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, status: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                  >
                    {STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Ngành Tokutei <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={form.tokutei_sector}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        tokutei_sector: e.target.value,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                  >
                    {TOKUTEI_SECTORS.map((sector) => (
                      <option key={sector.code} value={sector.code}>
                        {sector.nameVi} ({sector.nameJa})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Giới tính ứng tuyển <span className="text-rose-500">*</span>
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {GENDER_REQUIREMENTS.map((opt) => {
                      const active = form.preferred_gender === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() =>
                            setForm((prev) => ({
                              ...prev,
                              preferred_gender: opt.value,
                            }))
                          }
                          className={`rounded-lg border px-2 py-2 text-xs font-medium transition ${
                            active
                              ? "border-teal-600 bg-teal-50 text-teal-800"
                              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                          }`}
                        >
                          {opt.value === "any" ? "Cả 2" : opt.labelVi}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Tỉnh làm việc (47 tỉnh Nhật Bản){" "}
                    <span className="text-rose-500">*</span>
                  </label>
                  <select
                    required
                    value={form.prefecture}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, prefecture: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                  >
                    {form.prefecture && !PREFECTURE_LABEL_MAP.has(form.prefecture) && (
                      <option value={form.prefecture}>{form.prefecture}</option>
                    )}
                    {PREFECTURE_REGIONS.map((region) => (
                      <optgroup key={region} label={region}>
                        {JAPAN_PREFECTURES.filter(
                          (pref) => pref.region === region
                        ).map((pref) => (
                          <option key={pref.name} value={pref.name}>
                            {pref.name} ({pref.nameJa})
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Thành phố / Quận (tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={form.city}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, city: e.target.value }))
                    }
                    placeholder="VD: Nagoya-shi"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Yêu cầu tiếng Nhật (JLPT / JFT){" "}
                    <span className="text-rose-500">*</span>
                  </label>
                  <select
                    value={form.required_jlpt}
                    onChange={(e) => {
                      const nextJlpt = e.target.value;
                      setForm((prev) => ({
                        ...prev,
                        required_jlpt: nextJlpt,
                        accept_jft_basic:
                          nextJlpt === "JFT-Basic" ? true : prev.accept_jft_basic,
                      }));
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                  >
                    {JLPT_LEVELS.map((level) => (
                      <option key={level} value={level}>
                        {level}
                      </option>
                    ))}
                  </select>
                  {form.required_jlpt !== "JFT-Basic" && (
                    <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
                      <input
                        type="checkbox"
                        checked={form.accept_jft_basic}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            accept_jft_basic: e.target.checked,
                          }))
                        }
                        className="h-3.5 w-3.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                      />
                      Chấp nhận thêm JFT-Basic (hoặc tương đương)
                    </label>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Số lượng tuyển <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={9999}
                    required
                    value={form.headcount}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, headcount: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Lương cơ bản (JPY / tháng)
                  </label>
                  <input
                    type="number"
                    min={1}
                    step={1000}
                    value={form.base_salary_jpy}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        base_salary_jpy: e.target.value,
                      }))
                    }
                    placeholder="VD: 205000"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Hạn nộp hồ sơ (tùy chọn)
                  </label>
                  <input
                    type="date"
                    value={form.deadline_at}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, deadline_at: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    Cơ quan hỗ trợ / RSO (tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={form.rso_name}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, rso_name: e.target.value }))
                    }
                    placeholder="VD: Nihon Support RSO"
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                  />
                </div>

                <div className="flex items-end pb-1.5">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={form.housing_support}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          housing_support: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                    />
                    Có hỗ trợ ký túc xá / nhà ở
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={submitting}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-teal-700 disabled:opacity-50"
                >
                  {submitting
                    ? "Đang lưu..."
                    : editingJob
                      ? "Lưu thay đổi"
                      : "Tạo đơn tuyển"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingJob && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-job-order-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h2
              id="delete-job-order-title"
              className="text-base font-semibold text-slate-900"
            >
              Xác nhận xóa đơn tuyển dụng
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              Bạn có chắc chắn muốn xóa đơn{" "}
              <span className="font-mono font-semibold text-slate-900">
                {deletingJob.order_code}
              </span>{" "}
              ({deletingJob.title})? Hành động này không thể hoàn tác.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeletingJob(null)}
                className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-rose-700 disabled:opacity-50"
              >
                {deleting ? "Đang xóa..." : "Xóa đơn hàng"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
