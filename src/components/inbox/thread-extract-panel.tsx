"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Cpu,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  Sparkles,
  UserCheck,
  X,
} from "lucide-react";
import {
  DEFAULT_CANDIDATE_NATIONALITY,
  JAPAN_PREFECTURES,
  JLPT_LEVELS,
  JLPT_LEVEL_LABELS,
  TOKUTEI_SECTORS,
  normalizeTokuteiSectorCode,
  shouldShowJapanResidenceFields,
} from "@/lib/utils/tokutei";

export interface ExtractedCandidateFields {
  full_name?: string | null;
  full_name_kana?: string | null;
  phone?: string | null;
  email?: string | null;
  date_of_birth?: string | null;
  gender?: "male" | "female" | "other" | null;
  nationality?: string | null;
  jlpt_level?:
    | "N1"
    | "N2"
    | "N3"
    | "N4"
    | "N5"
    | "JFT-Basic"
    | "NONE"
    | null;
  tokutei_sector?: string | null;
  tokutei_cert_passed?: boolean | null;
  location_status?:
    | "vietnam"
    | "japan_tts"
    | "japan_student"
    | "japan_tokutei"
    | "other"
    | null;
  current_prefecture?: string | null;
  visa_type?: string | null;
  visa_expires_at?: string | null;
  notes_summary?: string | null;
}

export interface CandidateExtractionPayload {
  fields: ExtractedCandidateFields;
  confidence: "high" | "medium" | "low";
  source: "ai" | "deterministic";
  model: string;
  detectedCount: number;
  evidence: string[];
}

export interface CandidatePreviewHint {
  id: string;
  full_name: string;
  candidate_code: string | null;
  nationality: string;
  tokutei_sector: string;
  jlpt_level?: string | null;
}

export interface ExcelExportParams {
  q?: string;
  nationality?: string;
  sector?: string;
  jlpt?: string;
  stage?: string;
  threadId?: string;
  candidateId?: string;
  includeMessages?: boolean;
}

export const EXTRACT_NATIONALITIES = [
  "Indonesia",
  "Vietnam",
  "Japan",
  "Philippines",
  "Myanmar",
  "Cambodia",
  "Nepal",
  "Thailand",
  "Other",
] as const;

export const EXTRACT_LOCATION_OPTIONS = [
  { value: "vietnam", label: "Tại Indonesia / Ngoài Nhật (chưa sang Nhật)" },
  { value: "japan_tts", label: "Tại Nhật — Thực tập sinh (TTS)" },
  { value: "japan_student", label: "Tại Nhật — Du học sinh" },
  { value: "japan_tokutei", label: "Tại Nhật — Đang là Tokutei" },
  { value: "other", label: "Khác (chưa xác định nơi ở)" },
] as const;

const FIELD_LABELS_VI: Record<string, string> = {
  full_name: "Họ và tên",
  full_name_kana: "Tên Katakana",
  phone: "SĐT",
  email: "Email",
  date_of_birth: "Ngày sinh",
  gender: "Giới tính",
  nationality: "Quốc tịch",
  jlpt_level: "Tiếng Nhật",
  tokutei_sector: "Ngành Tokutei",
  tokutei_cert_passed: "Chứng chỉ Tokutei",
  location_status: "Khu vực hiện tại",
  current_prefecture: "Tỉnh tại Nhật",
  visa_type: "Loại Visa",
  visa_expires_at: "Hạn Visa",
  notes: "Ghi chú",
  notes_summary: "Ghi chú tóm tắt",
};

export function normalizeSectorCodeUi(raw: string | null | undefined): string {
  if (!raw) return "";
  return normalizeTokuteiSectorCode(raw);
}

export function formatUpdatedFieldsVi(fields: string[]): string {
  if (fields.length === 0) return "";
  return fields.map((f) => FIELD_LABELS_VI[f] ?? f).join(", ");
}

export function confidenceLabelVi(
  c: CandidateExtractionPayload["confidence"]
): string {
  if (c === "high") return "Cao";
  if (c === "medium") return "Trung bình";
  return "Thấp";
}

export async function downloadCandidatesExcel(
  params: ExcelExportParams,
  fallbackFilename?: string
): Promise<{ ok: true; filename: string } | { ok: false; message: string }> {
  const sp = new URLSearchParams();
  if (params.q?.trim()) sp.set("q", params.q.trim());
  if (params.nationality?.trim()) sp.set("nationality", params.nationality.trim());
  if (params.sector?.trim()) sp.set("sector", params.sector.trim());
  if (params.jlpt?.trim()) sp.set("jlpt", params.jlpt.trim());
  if (params.stage?.trim()) sp.set("stage", params.stage.trim());
  if (params.threadId?.trim()) sp.set("threadId", params.threadId.trim());
  if (params.candidateId?.trim()) sp.set("candidateId", params.candidateId.trim());
  sp.set("includeMessages", params.includeMessages === false ? "false" : "true");

  try {
    const res = await fetch(`/api/candidates/export?${sp.toString()}`, {
      method: "GET",
      cache: "no-store",
    });

    const contentType = (res.headers.get("Content-Type") ?? "").toLowerCase();
    if (!res.ok || contentType.includes("application/json")) {
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: { message?: string };
      } | null;
      const fallbackErr =
        res.status === 403
          ? "Bạn không có quyền xuất file Excel ứng viên (yêu cầu quyền nhân sự / tư vấn viên)."
          : res.status === 401
            ? "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."
            : res.status === 429
              ? "Thao tác xuất Excel quá nhanh. Vui lòng đợi ít giây rồi thử lại."
              : "Không thể xuất file Excel lúc này.";
      return {
        ok: false,
        message: json?.error?.message || fallbackErr,
      };
    }

    const blob = await res.blob();
    const disposition = res.headers.get("Content-Disposition") ?? "";
    const filenameMatch = disposition.match(
      /filename\*?=(?:UTF-8''|")?([^";]+)"?/i
    );
    const rawName = filenameMatch?.[1]?.trim();
    let filename =
      fallbackFilename ??
      `ung-vien-tin-nhan-${new Date().toISOString().slice(0, 10)}.xlsx`;
    if (rawName) {
      try {
        filename = decodeURIComponent(rawName);
      } catch {
        filename = rawName;
      }
    }

    const objectUrl = window.URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => {
      window.URL.revokeObjectURL(objectUrl);
    }, 1000);

    return { ok: true, filename };
  } catch {
    return {
      ok: false,
      message: "Lỗi kết nối mạng khi tải file Excel ứng viên.",
    };
  }
}

interface FormState {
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

const EMPTY_FORM: FormState = {
  full_name: "",
  full_name_kana: "",
  phone: "",
  email: "",
  date_of_birth: "",
  gender: "",
  nationality: "",
  jlpt_level: "",
  tokutei_sector: "",
  tokutei_cert_passed: false,
  location_status: "",
  current_prefecture: "",
  visa_type: "",
  visa_expires_at: "",
  notes_summary: "",
};

function isPlaceholderName(name: string | null | undefined): boolean {
  if (!name) return true;
  const normalized = name.trim().toLowerCase();
  return (
    !normalized ||
    normalized === "ứng viên" ||
    normalized === "ứng viên mới" ||
    normalized === "ứng viên hộp thư" ||
    normalized === "ứng viên từ tin nhắn" ||
    normalized === "ứng viên tiềm năng"
  );
}

function readStr(val: unknown): string {
  return typeof val === "string" ? val.trim() : "";
}

function mergeExtractionToForm(
  fields: ExtractedCandidateFields,
  dbCandidate: Record<string, unknown> | null,
  preview: CandidatePreviewHint | null | undefined
): FormState {
  const existingName = readStr(dbCandidate?.full_name) || readStr(preview?.full_name);
  const existingNat = readStr(dbCandidate?.nationality) || readStr(preview?.nationality);
  const existingSector = normalizeSectorCodeUi(
    readStr(dbCandidate?.tokutei_sector) || readStr(preview?.tokutei_sector)
  );
  const existingJlpt =
    readStr(dbCandidate?.jlpt_level) || readStr(preview?.jlpt_level);

  const extractedGender = fields.gender ?? readStr(dbCandidate?.gender);
  const validGender: FormState["gender"] =
    extractedGender === "male" ||
    extractedGender === "female" ||
    extractedGender === "other"
      ? extractedGender
      : "";

  const extractedSector = normalizeSectorCodeUi(fields.tokutei_sector);
  const resolvedSector =
    extractedSector ||
    (existingSector && existingSector !== "pending_classification"
      ? existingSector
      : existingSector || "");

  const resolvedJlpt =
    (fields.jlpt_level ?? "") ||
    (existingJlpt && existingJlpt !== "NONE" ? existingJlpt : "");

  return {
    full_name:
      readStr(fields.full_name) ||
      (!isPlaceholderName(existingName) ? existingName : ""),
    full_name_kana:
      readStr(fields.full_name_kana) || readStr(dbCandidate?.full_name_kana),
    phone: readStr(fields.phone) || readStr(dbCandidate?.phone),
    email: readStr(fields.email) || readStr(dbCandidate?.email),
    date_of_birth:
      readStr(fields.date_of_birth) || readStr(dbCandidate?.date_of_birth),
    gender: validGender,
    nationality:
      readStr(fields.nationality) ||
      existingNat ||
      (dbCandidate || preview ? "" : DEFAULT_CANDIDATE_NATIONALITY),
    jlpt_level: resolvedJlpt,
    tokutei_sector: resolvedSector,
    tokutei_cert_passed:
      typeof fields.tokutei_cert_passed === "boolean"
        ? fields.tokutei_cert_passed
        : Boolean(dbCandidate?.tokutei_cert_passed ?? false),
    location_status:
      readStr(fields.location_status) || readStr(dbCandidate?.location_status),
    current_prefecture:
      readStr(fields.current_prefecture) ||
      readStr(dbCandidate?.current_prefecture),
    visa_type: readStr(fields.visa_type) || readStr(dbCandidate?.visa_type),
    visa_expires_at:
      readStr(fields.visa_expires_at) || readStr(dbCandidate?.visa_expires_at),
    notes_summary:
      readStr(fields.notes_summary) || readStr(dbCandidate?.notes),
  };
}

export function validateAndBuildExtractedFields(
  form: FormState
): { ok: true; fields: ExtractedCandidateFields } | { ok: false; error: string } {
  const email = form.email.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: "Định dạng Email không hợp lệ." };
  }

  const dob = form.date_of_birth.trim();
  if (dob && !/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
    return {
      ok: false,
      error: "Ngày sinh phải đúng định dạng YYYY-MM-DD (VD: 2001-05-20).",
    };
  }

  const visaExp = form.visa_expires_at.trim();
  if (visaExp && !/^\d{4}-\d{2}-\d{2}$/.test(visaExp)) {
    return {
      ok: false,
      error: "Hạn Visa phải đúng định dạng YYYY-MM-DD (VD: 2027-08-31).",
    };
  }

  const jlptRaw = form.jlpt_level.trim();
  const validJlpt = (JLPT_LEVELS as readonly string[]).includes(jlptRaw)
    ? (jlptRaw as ExtractedCandidateFields["jlpt_level"])
    : null;

  const locRaw = form.location_status.trim();
  const validLoc = (
    ["vietnam", "japan_tts", "japan_student", "japan_tokutei", "other"] as const
  ).includes(locRaw as "vietnam")
    ? (locRaw as ExtractedCandidateFields["location_status"])
    : null;

  const fields: ExtractedCandidateFields = {
    full_name: form.full_name.trim() || null,
    full_name_kana: form.full_name_kana.trim() || null,
    phone: form.phone.trim() || null,
    email: email || null,
    date_of_birth: dob || null,
    gender: form.gender || null,
    nationality: form.nationality.trim() || null,
    jlpt_level: validJlpt,
    tokutei_sector: normalizeSectorCodeUi(form.tokutei_sector) || null,
    tokutei_cert_passed: form.tokutei_cert_passed,
    location_status: validLoc,
    current_prefecture: form.current_prefecture.trim() || null,
    visa_type: form.visa_type.trim() || null,
    visa_expires_at: visaExp || null,
    notes_summary: form.notes_summary.trim() || null,
  };

  return { ok: true, fields };
}

interface ThreadExtractResponse {
  ok: boolean;
  data?: {
    threadId: string;
    candidateId: string | null;
    extraction: CandidateExtractionPayload;
    applied: boolean;
    updatedFields: string[];
    candidate: Record<string, unknown> | null;
  };
  error?: { code?: string; message?: string };
}

interface ThreadExtractPanelProps {
  threadId: string;
  candidatePreview?: CandidatePreviewHint | null;
  onClose: () => void;
  onApplied: (info: {
    message: string;
    updatedFields: string[];
    candidateId: string | null;
  }) => void | Promise<void>;
  onErrorBanner?: (message: string) => void;
}

export function ThreadExtractPanel({
  threadId,
  candidatePreview,
  onClose,
  onApplied,
  onErrorBanner,
}: ThreadExtractPanelProps) {
  const [extraction, setExtraction] =
    useState<CandidateExtractionPayload | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [savingMode, setSavingMode] = useState<"save" | "save_excel" | null>(
    null
  );
  const [localMsg, setLocalMsg] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const runPreviewScan = useCallback(
    async (hintSnapshot?: CandidatePreviewHint | null) => {
      setScanning(true);
      setLocalMsg(null);
      try {
        const res = await fetch(`/api/inbox/threads/${threadId}/extract`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ apply: false }),
        });
        const json = (await res
          .json()
          .catch(() => ({ ok: false }))) as ThreadExtractResponse;
        if (!res.ok || !json.ok || !json.data) {
          const msg =
            json.error?.message ||
            "Không thể quét thông tin ứng viên từ đoạn chat này.";
          setLocalMsg({ type: "err", text: msg });
          return;
        }
        setExtraction(json.data.extraction);
        setForm(
          mergeExtractionToForm(
            json.data.extraction.fields,
            json.data.candidate,
            hintSnapshot
          )
        );
      } catch {
        setLocalMsg({
          type: "err",
          text: "Lỗi kết nối khi trích xuất thông tin từ hội thoại.",
        });
      } finally {
        setScanning(false);
      }
    },
    [threadId]
  );

  // Trigger automatic preview scan when opened or when threadId switches.
  useEffect(() => {
    void runPreviewScan(candidatePreview);
    // Intentionally keyed on threadId + runPreviewScan so silent 3.5s thread polling
    // does not reset edits in progress inside the extraction form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId, runPreviewScan]);

  async function handleSave(andDownloadExcel: boolean) {
    const validated = validateAndBuildExtractedFields(form);
    if (!validated.ok) {
      setLocalMsg({ type: "err", text: validated.error });
      return;
    }

    setSavingMode(andDownloadExcel ? "save_excel" : "save");
    setLocalMsg(null);

    try {
      const res = await fetch(`/api/inbox/threads/${threadId}/extract`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apply: true,
          overwriteExisting,
          fields: validated.fields,
        }),
      });
      const json = (await res
        .json()
        .catch(() => ({ ok: false }))) as ThreadExtractResponse;

      if (!res.ok || !json.ok || !json.data) {
        const msg =
          json.error?.message ||
          "Không thể lưu thông tin trích xuất vào hồ sơ ứng viên.";
        setLocalMsg({ type: "err", text: msg });
        onErrorBanner?.(msg);
        return;
      }

      setExtraction(json.data.extraction);
      const updated = json.data.updatedFields ?? [];
      const updatedLabel = formatUpdatedFieldsVi(updated);
      let successMsg =
        updated.length > 0
          ? `Đã cập nhật hồ sơ ứng viên (${updated.length} trường: ${updatedLabel}).`
          : "Đã đối chiếu hồ sơ ứng viên (các trường hiện tại đã có dữ liệu, bật 'Ghi đè' nếu muốn thay thế).";

      if (andDownloadExcel) {
        const dl = await downloadCandidatesExcel({
          threadId,
          includeMessages: true,
        });
        if (!dl.ok) {
          setLocalMsg({
            type: "err",
            text: `${successMsg} Tuy nhiên tải Excel thất bại: ${dl.message}`,
          });
          onErrorBanner?.(dl.message);
          await onApplied({
            message: successMsg,
            updatedFields: updated,
            candidateId: json.data.candidateId,
          });
          return;
        }
        successMsg = `${successMsg} Đã tải file Excel (${dl.filename}).`;
      }

      setLocalMsg({ type: "ok", text: successMsg });
      await onApplied({
        message: successMsg,
        updatedFields: updated,
        candidateId: json.data.candidateId,
      });
    } catch {
      const msg = "Lỗi kết nối mạng khi lưu hồ sơ ứng viên từ đoạn chat.";
      setLocalMsg({ type: "err", text: msg });
      onErrorBanner?.(msg);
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

  const isBusy = scanning || savingMode !== null;
  const showJapanFields = shouldShowJapanResidenceFields(form.location_status);
  const hasHiddenJapanData =
    !showJapanFields &&
    Boolean(
      form.current_prefecture.trim() ||
        form.visa_type.trim() ||
        form.visa_expires_at.trim()
    );

  return (
    <div className="border-b border-teal-200 bg-teal-50/35 px-4 py-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900">
              <UserCheck className="h-4 w-4 text-teal-700" />
              Trích xuất &amp; Lưu hồ sơ ứng viên
            </span>

            {extraction && (
              <>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${
                    extraction.source === "ai"
                      ? "bg-teal-100/80 text-teal-900 ring-teal-300"
                      : "bg-slate-100 text-slate-700 ring-slate-300"
                  }`}
                >
                  {extraction.source === "ai" ? (
                    <Sparkles className="h-3 w-3 text-teal-700" />
                  ) : (
                    <Cpu className="h-3 w-3 text-slate-600" />
                  )}
                  {extraction.source === "ai" ? "AI" : "Tự động Offline"}
                </span>
                <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 ring-1 ring-slate-200">
                  Phát hiện {extraction.detectedCount} trường
                </span>
                <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-slate-500 ring-1 ring-slate-200">
                  Độ tin cậy: {confidenceLabelVi(extraction.confidence)}
                </span>
              </>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Tự động đọc tên, SĐT, ngày sinh, JLPT, ngành Tokutei, tỉnh tại Nhật
            từ tin nhắn của ứng viên Indonesia (Bahasa Indonesia / English /
            Nhật) để lưu thẳng vào Supabase.
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1 text-slate-400 hover:bg-white hover:text-slate-700"
          aria-label="Đóng bảng trích xuất"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {localMsg && (
        <div
          className={`mt-2.5 flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium ${
            localMsg.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-rose-200 bg-rose-50 text-rose-800"
          }`}
        >
          {localMsg.type === "ok" && (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
          )}
          <span>{localMsg.text}</span>
        </div>
      )}

      {extraction && extraction.evidence.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-semibold text-slate-500">
            Dấu hiệu phát hiện:
          </span>
          {extraction.evidence.slice(0, 6).map((ev, idx) => (
            <span
              key={`${idx}-${ev.slice(0, 20)}`}
              className="max-w-xs truncate rounded-md bg-white/90 px-2 py-0.5 text-[10px] text-slate-600 ring-1 ring-slate-200"
              title={ev}
            >
              {ev}
            </span>
          ))}
        </div>
      )}

      {scanning && !extraction ? (
        <div className="flex items-center justify-center gap-2 py-6 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin text-teal-600" />
          Đang phân tích nội dung tin nhắn của ứng viên...
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                Họ và tên
              </label>
              <input
                type="text"
                value={form.full_name}
                onChange={(e) =>
                  setForm((f) => ({ ...f, full_name: e.target.value }))
                }
                placeholder="Budi Santoso / Siti Aminah..."
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                SĐT
              </label>
              <input
                type="text"
                value={form.phone}
                onChange={(e) =>
                  setForm((f) => ({ ...f, phone: e.target.value }))
                }
                placeholder="+6281234567890"
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                Email
              </label>
              <input
                type="email"
                value={form.email}
                onChange={(e) =>
                  setForm((f) => ({ ...f, email: e.target.value }))
                }
                placeholder="ungvien@example.com"
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                Ngày sinh (YYYY-MM-DD)
              </label>
              <input
                type="date"
                value={form.date_of_birth}
                onChange={(e) =>
                  setForm((f) => ({ ...f, date_of_birth: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                Giới tính
              </label>
              <select
                value={form.gender}
                onChange={(e) =>
                  setForm((f) => ({
                    ...f,
                    gender: e.target.value as FormState["gender"],
                  }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
              >
                <option value="">-- Chưa rõ --</option>
                <option value="male">Nam</option>
                <option value="female">Nữ</option>
                <option value="other">Khác</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                Quốc tịch
              </label>
              <select
                value={form.nationality}
                onChange={(e) =>
                  setForm((f) => ({ ...f, nationality: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
              >
                <option value="">-- Chưa rõ --</option>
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
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                Trình độ tiếng Nhật
              </label>
              <select
                value={form.jlpt_level}
                onChange={(e) =>
                  setForm((f) => ({ ...f, jlpt_level: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
              >
                <option value="">-- Chưa rõ --</option>
                {JLPT_LEVELS.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {JLPT_LEVEL_LABELS[lvl] ?? lvl}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                Ngành Tokutei
              </label>
              <select
                value={form.tokutei_sector}
                onChange={(e) =>
                  setForm((f) => ({ ...f, tokutei_sector: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
              >
                <option value="">-- Chưa rõ --</option>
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
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                Khu vực hiện tại
              </label>
              <select
                value={form.location_status}
                onChange={(e) =>
                  setForm((f) => ({ ...f, location_status: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
              >
                <option value="">-- Chưa rõ --</option>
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
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Tỉnh tại Nhật
                  </label>
                  <input
                    type="text"
                    list="thread-extract-jp-prefectures"
                    value={form.current_prefecture}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        current_prefecture: e.target.value,
                      }))
                    }
                    placeholder="Tokyo, Osaka, Aichi..."
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
                  />
                  <datalist id="thread-extract-jp-prefectures">
                    {JAPAN_PREFECTURES.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.nameJa}
                      </option>
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Loại Visa hiện tại
                  </label>
                  <input
                    type="text"
                    value={form.visa_type}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, visa_type: e.target.value }))
                    }
                    placeholder="TTS 2, Student, Tokutei 1..."
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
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
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
                  />
                </div>
              </>
            )}

            {hasHiddenJapanData && (
              <div className="rounded-lg border border-slate-200 bg-white/80 px-3 py-2 text-[11px] text-slate-600 sm:col-span-2 lg:col-span-4">
                Đã trích xuất thông tin tại Nhật (
                {[
                  form.current_prefecture.trim(),
                  form.visa_type.trim(),
                  form.visa_expires_at.trim(),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                ) — đổi &ldquo;Khu vực hiện tại&rdquo; sang Tại Nhật để
                chỉnh sửa, dữ liệu vẫn được giữ và lưu.
              </div>
            )}

            <div className="flex items-end pb-1">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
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
                Đã đỗ chứng chỉ Tokutei
              </label>
            </div>

            <div className="sm:col-span-2 lg:col-span-4">
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                Ghi chú tóm tắt
              </label>
              <textarea
                rows={2}
                value={form.notes_summary}
                onChange={(e) =>
                  setForm((f) => ({ ...f, notes_summary: e.target.value }))
                }
                placeholder="Tóm tắt kinh nghiệm, nguyện vọng đơn hàng, mức lương..."
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-teal-200/70 pt-2.5">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={overwriteExisting}
                onChange={(e) => setOverwriteExisting(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-amber-600 focus:ring-amber-500"
              />
              <span>
                Ghi đè trường đã có dữ liệu{" "}
                <span className="text-[11px] font-normal text-slate-500">
                  (mặc định tắt: chỉ điền bổ sung các trường còn trống)
                </span>
              </span>
            </label>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void runPreviewScan(candidatePreview)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`}
                />
                Quét lại từ tin nhắn
              </button>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleSave(false)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-teal-700 disabled:opacity-50"
              >
                {savingMode === "save" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <UserCheck className="h-3.5 w-3.5" />
                )}
                Lưu vào hồ sơ ứng viên
              </button>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleSave(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#12211e] px-3 py-1.5 text-xs font-semibold text-[#f8f3e8] transition hover:bg-slate-800 disabled:opacity-50"
              >
                {savingMode === "save_excel" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                )}
                Lưu &amp; Xuất Excel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
