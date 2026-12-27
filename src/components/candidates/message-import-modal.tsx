"use client";

import { useState } from "react";
import {
  Cpu,
  FileSpreadsheet,
  Loader2,
  MessageSquareText,
  Sparkles,
  UserPlus,
  X,
} from "lucide-react";
import {
  DEFAULT_CANDIDATE_NATIONALITY,
  HOME_COUNTRY_LOCATION_STATUS,
  JAPAN_PREFECTURES,
  JLPT_LEVELS,
  JLPT_LEVEL_LABELS,
  TOKUTEI_SECTORS,
  shouldShowJapanResidenceFields,
} from "@/lib/utils/tokutei";
import {
  type CandidateExtractionPayload,
  type ExtractedCandidateFields,
  EXTRACT_LOCATION_OPTIONS,
  EXTRACT_NATIONALITIES,
  confidenceLabelVi,
  downloadCandidatesExcel,
  formatUpdatedFieldsVi,
  normalizeSectorCodeUi,
  validateAndBuildExtractedFields,
} from "@/components/inbox/thread-extract-panel";

export { downloadCandidatesExcel };

const SOURCE_CHANNELS = [
  { value: "whatsapp", label: "WhatsApp" },
  { value: "zalo", label: "Zalo" },
  { value: "facebook", label: "Facebook Messenger" },
  { value: "line", label: "LINE" },
  { value: "phone", label: "SMS / Điện thoại" },
  { value: "manual", label: "Nhập thủ công / Khác" },
] as const;

type SourceChannelValue = (typeof SOURCE_CHANNELS)[number]["value"];

interface ExtractTextApiResponse {
  ok: boolean;
  data?: {
    extraction: CandidateExtractionPayload;
    saved: boolean;
    deduplicated: boolean;
    updatedFields: string[];
    candidate: Record<string, unknown> | null;
  };
  error?: { code?: string; message?: string };
}

interface ModalFormState {
  full_name: string;
  full_name_kana: string;
  phone: string;
  email: string;
  date_of_birth: string;
  gender: "" | "male" | "female" | "other";
  nationality: string;
  jlpt_level: string;
  tokutei_sector: string;
  tokutei_cert_passed: boolean;
  location_status: string;
  current_prefecture: string;
  visa_type: string;
  visa_expires_at: string;
  notes_summary: string;
}

const INITIAL_MODAL_FORM: ModalFormState = {
  full_name: "",
  full_name_kana: "",
  phone: "",
  email: "",
  date_of_birth: "",
  gender: "",
  nationality: DEFAULT_CANDIDATE_NATIONALITY,
  jlpt_level: "NONE",
  tokutei_sector: "pending_classification",
  tokutei_cert_passed: false,
  location_status: HOME_COUNTRY_LOCATION_STATUS,
  current_prefecture: "",
  visa_type: "",
  visa_expires_at: "",
  notes_summary: "",
};

function applyExtractedToModalForm(
  fields: ExtractedCandidateFields
): ModalFormState {
  const gender: ModalFormState["gender"] =
    fields.gender === "male" ||
    fields.gender === "female" ||
    fields.gender === "other"
      ? fields.gender
      : "";

  return {
    full_name: fields.full_name?.trim() ?? "",
    full_name_kana: fields.full_name_kana?.trim() ?? "",
    phone: fields.phone?.trim() ?? "",
    email: fields.email?.trim() ?? "",
    date_of_birth: fields.date_of_birth?.trim() ?? "",
    gender,
    nationality: fields.nationality?.trim() || DEFAULT_CANDIDATE_NATIONALITY,
    jlpt_level: fields.jlpt_level?.trim() || "NONE",
    tokutei_sector:
      normalizeSectorCodeUi(fields.tokutei_sector) || "pending_classification",
    tokutei_cert_passed: Boolean(fields.tokutei_cert_passed ?? false),
    location_status: fields.location_status?.trim() || HOME_COUNTRY_LOCATION_STATUS,
    current_prefecture: fields.current_prefecture?.trim() ?? "",
    visa_type: fields.visa_type?.trim() ?? "",
    visa_expires_at: fields.visa_expires_at?.trim() ?? "",
    notes_summary: fields.notes_summary?.trim() ?? "",
  };
}

interface MessageImportModalProps {
  onClose: () => void;
  onSaved: (result: {
    message: string;
    candidateId: string | null;
    isError?: boolean;
  }) => void;
}

export function MessageImportModal({
  onClose,
  onSaved,
}: MessageImportModalProps) {
  const [rawText, setRawText] = useState("");
  const [sourceChannel, setSourceChannel] =
    useState<SourceChannelValue>("whatsapp");
  const [extraction, setExtraction] =
    useState<CandidateExtractionPayload | null>(null);
  const [form, setForm] = useState<ModalFormState>(INITIAL_MODAL_FORM);
  const [overwriteExisting, setOverwriteExisting] = useState(false);

  const [analyzingMode, setAnalyzingMode] = useState<"ai" | "quick" | null>(
    null
  );
  const [savingMode, setSavingMode] = useState<"save" | "save_excel" | null>(
    null
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleAnalyze(quick: boolean) {
    const trimmed = rawText.trim();
    if (trimmed.length < 5) {
      setErrorMsg(
        "Vui lòng dán nội dung tin nhắn của ứng viên (tối thiểu 5 ký tự)."
      );
      return;
    }

    setAnalyzingMode(quick ? "quick" : "ai");
    setErrorMsg(null);
    try {
      const res = await fetch("/api/candidates/extract-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: trimmed,
          sourceChannel,
          quick,
          save: false,
        }),
      });
      const json = (await res
        .json()
        .catch(() => ({ ok: false }))) as ExtractTextApiResponse;

      if (!res.ok || !json.ok || !json.data) {
        setErrorMsg(
          json.error?.message ||
            "Không thể phân tích nội dung tin nhắn. Vui lòng thử lại."
        );
        return;
      }

      setExtraction(json.data.extraction);
      setForm(applyExtractedToModalForm(json.data.extraction.fields));
    } catch {
      setErrorMsg("Lỗi kết nối mạng khi phân tích tin nhắn.");
    } finally {
      setAnalyzingMode(null);
    }
  }

  async function handleSave(andDownloadExcel: boolean) {
    const trimmed = rawText.trim();
    if (trimmed.length < 5) {
      setErrorMsg(
        "Vui lòng dán nội dung tin nhắn gốc ở Bước 1 (tối thiểu 5 ký tự) để lưu kèm nhật ký nguồn."
      );
      return;
    }

    const validated = validateAndBuildExtractedFields(form);
    if (!validated.ok) {
      setErrorMsg(validated.error);
      return;
    }

    setSavingMode(andDownloadExcel ? "save_excel" : "save");
    setErrorMsg(null);

    try {
      const res = await fetch("/api/candidates/extract-text", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: trimmed,
          sourceChannel,
          save: true,
          overwriteExisting,
          fields: validated.fields,
        }),
      });
      const json = (await res
        .json()
        .catch(() => ({ ok: false }))) as ExtractTextApiResponse;

      if (!res.ok || !json.ok || !json.data) {
        setErrorMsg(
          json.error?.message ||
            "Không thể lưu hồ sơ ứng viên từ tin nhắn. Vui lòng kiểm tra lại dữ liệu."
        );
        return;
      }

      const candidateObj = json.data.candidate;
      const savedCandidateId =
        candidateObj && typeof candidateObj.id === "string"
          ? candidateObj.id
          : null;
      const savedName =
        candidateObj && typeof candidateObj.full_name === "string"
          ? candidateObj.full_name
          : form.full_name.trim() || "Ứng viên từ tin nhắn";

      const updatedLabel = formatUpdatedFieldsVi(json.data.updatedFields ?? []);
      let summary = json.data.deduplicated
        ? `Đã cập nhật hồ sơ ứng viên trùng khớp "${savedName}"${
            updatedLabel ? ` (${updatedLabel})` : ""
          }.`
        : `Đã tạo mới hồ sơ ứng viên "${savedName}" từ tin nhắn (${sourceChannel}).`;

      if (andDownloadExcel) {
        const dl = await downloadCandidatesExcel(
          savedCandidateId
            ? { candidateId: savedCandidateId, includeMessages: true }
            : { includeMessages: true }
        );
        if (!dl.ok) {
          onSaved({
            message: `${summary} Không thể tải Excel: ${dl.message}`,
            candidateId: savedCandidateId,
            isError: true,
          });
          return;
        }
        summary = `${summary} Đã tải file Excel (${dl.filename}).`;
      }

      onSaved({
        message: summary,
        candidateId: savedCandidateId,
      });
    } catch {
      setErrorMsg("Lỗi kết nối mạng khi lưu hồ sơ ứng viên.");
    } finally {
      setSavingMode(null);
    }
  }

  const knownSectorCodes = new Set<string>([
    "",
    "pending_classification",
    ...TOKUTEI_SECTORS.map((s) => s.code),
  ]);
  const hasCustomSector =
    Boolean(form.tokutei_sector) && !knownSectorCodes.has(form.tokutei_sector);

  const knownNationalities = new Set<string>([
    "",
    ...EXTRACT_NATIONALITIES,
  ]);
  const hasCustomNationality =
    Boolean(form.nationality) && !knownNationalities.has(form.nationality);

  const isBusy = analyzingMode !== null || savingMode !== null;
  const showJapanFields = shouldShowJapanResidenceFields(form.location_status);
  const hasHiddenJapanData =
    !showJapanFields &&
    Boolean(
      form.current_prefecture.trim() ||
        form.visa_type.trim() ||
        form.visa_expires_at.trim()
    );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]">
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
              <MessageSquareText className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Đọc &amp; Tạo hồ sơ ứng viên từ tin nhắn
              </h2>
              <p className="text-xs text-slate-500">
                Dán tin nhắn từ WhatsApp / Facebook / Instagram / LINE / Email
                của ứng viên Indonesia (ưu tiên Bahasa Indonesia, English,
                Tiếng Nhật; vẫn hỗ trợ Tiếng Việt).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5 text-xs">
          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 font-medium text-rose-800">
              {errorMsg}
            </div>
          )}

          {/* Step 1: Raw Message Paste & Channel */}
          <section className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">
                Bước 1: Nguồn kênh &amp; Nội dung tin nhắn gốc
              </span>
              <div className="flex items-center gap-2">
                <label
                  htmlFor="import-source-channel"
                  className="text-[11px] font-medium text-slate-600"
                >
                  Kênh nguồn:
                </label>
                <select
                  id="import-source-channel"
                  value={sourceChannel}
                  onChange={(e) =>
                    setSourceChannel(e.target.value as SourceChannelValue)
                  }
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-teal-500 focus:outline-none"
                >
                  {SOURCE_CHANNELS.map((ch) => (
                    <option key={ch.value} value={ch.value}>
                      {ch.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <textarea
              rows={4}
              maxLength={15000}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="Dán nội dung tin nhắn của ứng viên Indonesia (Bahasa Indonesia / English / Nhật)..."
              className="mt-2.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:outline-none"
            />

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                {rawText.trim().length} / 15.000 ký tự
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isBusy || rawText.trim().length < 5}
                  onClick={() => void handleAnalyze(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
                >
                  {analyzingMode === "quick" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Cpu className="h-3.5 w-3.5 text-slate-600" />
                  )}
                  Phân tích nhanh Offline
                </button>
                <button
                  type="button"
                  disabled={isBusy || rawText.trim().length < 5}
                  onClick={() => void handleAnalyze(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-teal-700 disabled:opacity-50"
                >
                  {analyzingMode === "ai" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Phân tích tin nhắn (AI / Tự động)
                </button>
              </div>
            </div>
          </section>

          {/* Step 2: Editable Extracted Candidate Fields */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">
                Bước 2: Kiểm tra &amp; Chỉnh sửa thông tin trích xuất
              </span>

              {extraction && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ring-1 ${
                      extraction.source === "ai"
                        ? "bg-teal-50 text-teal-800 ring-teal-200"
                        : "bg-slate-100 text-slate-700 ring-slate-200"
                    }`}
                  >
                    {extraction.source === "ai" ? (
                      <Sparkles className="h-3 w-3 text-teal-600" />
                    ) : (
                      <Cpu className="h-3 w-3 text-slate-600" />
                    )}
                    {extraction.source === "ai" ? "AI" : "Tự động Offline"}
                  </span>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-800 ring-1 ring-emerald-200">
                    Phát hiện {extraction.detectedCount} trường
                  </span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                    Độ tin cậy: {confidenceLabelVi(extraction.confidence)}
                  </span>
                </div>
              )}
            </div>

            {extraction && extraction.evidence.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-teal-100 bg-teal-50/40 px-3 py-2">
                <span className="text-[10px] font-semibold text-teal-800">
                  Bằng chứng trích xuất:
                </span>
                {extraction.evidence.slice(0, 6).map((ev, idx) => (
                  <span
                    key={`${idx}-${ev.slice(0, 20)}`}
                    className="max-w-xs truncate rounded bg-white px-2 py-0.5 text-[10px] text-slate-600 ring-1 ring-slate-200"
                    title={ev}
                  >
                    {ev}
                  </span>
                ))}
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Họ tên
                </label>
                <input
                  type="text"
                  value={form.full_name}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, full_name: e.target.value }))
                  }
                  placeholder="Budi Santoso"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  SĐT
                </label>
                <input
                  type="text"
                  value={form.phone}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, phone: e.target.value }))
                  }
                  placeholder="+6281234567890"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Email
                </label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, email: e.target.value }))
                  }
                  placeholder="ungvien@example.com"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Ngày sinh
                </label>
                <input
                  type="date"
                  value={form.date_of_birth}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, date_of_birth: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Giới tính
                </label>
                <select
                  value={form.gender}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      gender: e.target.value as ModalFormState["gender"],
                    }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
                >
                  <option value="">-- Chọn --</option>
                  <option value="male">Nam</option>
                  <option value="female">Nữ</option>
                  <option value="other">Khác</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Quốc tịch
                </label>
                <select
                  value={form.nationality}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, nationality: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
                >
                  {EXTRACT_NATIONALITIES.map((nat) => (
                    <option key={nat} value={nat}>
                      {nat}
                    </option>
                  ))}
                  {hasCustomNationality && (
                    <option value={form.nationality}>{form.nationality}</option>
                  )}
                </select>
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  JLPT / Tiếng Nhật
                </label>
                <select
                  value={form.jlpt_level}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, jlpt_level: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
                >
                  {JLPT_LEVELS.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {JLPT_LEVEL_LABELS[lvl] ?? lvl}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block font-medium text-slate-700">
                  Ngành Tokutei
                </label>
                <select
                  value={form.tokutei_sector}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, tokutei_sector: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
                >
                  <option value="pending_classification">
                    Chờ phân loại ngành (pending_classification)
                  </option>
                  {TOKUTEI_SECTORS.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.nameVi} ({s.nameJa})
                    </option>
                  ))}
                  {hasCustomSector && (
                    <option value={form.tokutei_sector}>
                      {form.tokutei_sector}
                    </option>
                  )}
                </select>
              </div>

              <div>
                <label className="mb-1 block font-medium text-slate-700">
                  Khu vực
                </label>
                <select
                  value={form.location_status}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, location_status: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
                >
                  {EXTRACT_LOCATION_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {showJapanFields && (
                <>
                  <div>
                    <label className="mb-1 block font-medium text-slate-700">
                      Tỉnh tại Nhật
                    </label>
                    <input
                      type="text"
                      list="modal-import-jp-prefectures"
                      value={form.current_prefecture}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          current_prefecture: e.target.value,
                        }))
                      }
                      placeholder="Tokyo, Osaka, Aichi..."
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
                    />
                    <datalist id="modal-import-jp-prefectures">
                      {JAPAN_PREFECTURES.map((p) => (
                        <option key={p.name} value={p.name}>
                          {p.nameJa}
                        </option>
                      ))}
                    </datalist>
                  </div>

                  <div>
                    <label className="mb-1 block font-medium text-slate-700">
                      Loại Visa hiện tại
                    </label>
                    <input
                      type="text"
                      value={form.visa_type}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, visa_type: e.target.value }))
                      }
                      placeholder="TTS 2, Student, Tokutei 1..."
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block font-medium text-slate-700">
                      Hạn Visa
                    </label>
                    <input
                      type="date"
                      value={form.visa_expires_at}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          visa_expires_at: e.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
                    />
                  </div>
                </>
              )}

              {hasHiddenJapanData && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600 sm:col-span-2 lg:col-span-3">
                  Đã trích xuất thông tin tại Nhật (
                  {[
                    form.current_prefecture.trim(),
                    form.visa_type.trim(),
                    form.visa_expires_at.trim(),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  ) — đổi &ldquo;Khu vực&rdquo; sang Tại Nhật để chỉnh
                  sửa, dữ liệu vẫn được giữ và lưu.
                </div>
              )}

              <div className="flex items-end pb-2">
                <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={form.tokutei_cert_passed}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        tokutei_cert_passed: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                  />
                  Chứng chỉ Tokutei (Đã đỗ)
                </label>
              </div>

              <div className="sm:col-span-2 lg:col-span-3">
                <label className="mb-1 block font-medium text-slate-700">
                  Ghi chú
                </label>
                <textarea
                  rows={2}
                  value={form.notes_summary}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, notes_summary: e.target.value }))
                  }
                  placeholder="Ghi chú kinh nghiệm, nguyện vọng, tóm tắt từ tin nhắn..."
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
                />
              </div>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 pt-1 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={overwriteExisting}
                onChange={(e) => setOverwriteExisting(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
              />
              <span>
                Ghi đè trường đã có dữ liệu nếu trùng ứng viên theo SĐT / Email
              </span>
            </label>
          </section>
        </div>

        {/* Modal Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/50 px-6 py-4">
          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Hủy
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isBusy || rawText.trim().length < 5}
              onClick={() => void handleSave(false)}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              {savingMode === "save" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <UserPlus className="h-3.5 w-3.5" />
              )}
              Lưu ứng viên
            </button>

            <button
              type="button"
              disabled={isBusy || rawText.trim().length < 5}
              onClick={() => void handleSave(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#12211e] px-4 py-2 text-xs font-semibold text-[#f8f3e8] hover:bg-slate-800 disabled:opacity-50"
            >
              {savingMode === "save_excel" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="h-3.5 w-3.5" />
              )}
              Lưu &amp; Tải Excel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
