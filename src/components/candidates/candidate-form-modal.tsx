"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  BadgeCheck,
  Briefcase,
  CheckCircle2,
  Globe2,
  Info,
  Languages,
  Loader2,
  MapPin,
  NotebookPen,
  UserRound,
  X,
} from "lucide-react";
import {
  DEFAULT_CANDIDATE_NATIONALITY,
  HOME_COUNTRY_LOCATION_STATUS,
  INDONESIA_POPULAR_SECTOR_CODES,
  JAPAN_PREFECTURES,
  JLPT_LEVELS,
  JLPT_LEVEL_LABELS,
  PENDING_SECTOR_CODE,
  PIPELINE_STAGES,
  TOKUTEI_SECTORS,
  calculateAgeYears,
  getTokuteiSectorNameVi,
  isLikelyIndonesianPhone,
  isTokuteiLanguageQualified,
  normalizeIndonesianPhone,
  shouldShowJapanResidenceFields,
  toLocalDateOnly,
} from "@/lib/utils/tokutei";
import {
  buildCandidatePayload,
  createInitialCandidateFormValues,
  validateCandidateForm,
  type CandidateFormValues,
} from "@/lib/utils/candidate-form";
import type { CandidateRecord } from "@/modules/candidates/schema";

// Indonesia is the current recruitment focus and appears first/defaulted.
// Other nationalities stay selectable so legacy records can still be edited.
export const COUNTRIES = [
  "Indonesia",
  "Vietnam",
  "Philippines",
  "Myanmar",
  "Cambodia",
  "Nepal",
  "Thailand",
  "Other",
] as const;

export const LOCATION_OPTIONS = [
  {
    value: HOME_COUNTRY_LOCATION_STATUS,
    label: "Tại Indonesia / Ngoài Nhật (chưa sang Nhật)",
  },
  { value: "japan_tts", label: "Tại Nhật — Thực tập sinh (TTS)" },
  { value: "japan_student", label: "Tại Nhật — Du học sinh" },
  { value: "japan_tokutei", label: "Tại Nhật — Đang là Tokutei" },
  { value: "other", label: "Khác (chưa xác định nơi ở)" },
] as const;

const VISA_TYPE_SUGGESTIONS = [
  "Technical Intern Training 2 (TTS)",
  "Technical Intern Training 3 (TTS)",
  "Student (Du học sinh)",
  "Tokutei Ginou 1 (特定技能1号)",
  "Tokutei Ginou 2 (特定技能2号)",
  "Designated Activities",
  "Other",
] as const;

const inputClass =
  "w-full rounded-lg border border-slate-200 bg-[#fbf9f4] px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none";

interface CandidateFormModalProps {
  mode: "create" | "edit";
  initial?: CandidateRecord | null;
  onClose: () => void;
  onSaved: (candidate: CandidateRecord) => void;
}

export function CandidateFormModal({
  mode,
  initial,
  onClose,
  onSaved,
}: CandidateFormModalProps) {
  const isCreate = mode === "create";

  const [form, setForm] = useState<CandidateFormValues>({
    ...createInitialCandidateFormValues(initial),
    nationality: initial?.nationality ?? DEFAULT_CANDIDATE_NATIONALITY,
  });

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const todayIso = useMemo(() => toLocalDateOnly(), []);

  function update(patch: Partial<CandidateFormValues>) {
    setForm((prev) => ({ ...prev, ...patch }));
  }

  // --- Derived view state -------------------------------------------------
  const showJapanFields = shouldShowJapanResidenceFields(form.location_status);

  // New candidates are always Indonesian. Only legacy non-Indonesian records
  // can adjust nationality while editing.
  const canEditNationality =
    !isCreate &&
    Boolean(initial?.nationality) &&
    initial?.nationality !== DEFAULT_CANDIDATE_NATIONALITY;

  const knownSectorCodes = new Set<string>([
    "",
    PENDING_SECTOR_CODE,
    ...TOKUTEI_SECTORS.map((s) => s.code),
  ]);
  const hasCustomSector =
    Boolean(form.tokutei_sector) && !knownSectorCodes.has(form.tokutei_sector);

  const knownNationalities = new Set<string>(COUNTRIES);
  const hasCustomNationality =
    !isCreate &&
    Boolean(form.nationality) &&
    !knownNationalities.has(form.nationality);

  const phoneTrimmed = form.phone.trim();
  const phoneNormalized = normalizeIndonesianPhone(form.phone);
  const phoneLooksIndonesian = isLikelyIndonesianPhone(form.phone);
  const phoneWarn = Boolean(phoneTrimmed) && !phoneLooksIndonesian;

  const ageYears = calculateAgeYears(form.date_of_birth);
  const dobHint = !form.date_of_birth
    ? "Tokutei Ginou yêu cầu tối thiểu 18 tuổi."
    : ageYears === null
      ? "Định dạng ngày: YYYY-MM-DD."
      : ageYears < 0
        ? "Ngày sinh không thể ở tương lai."
        : ageYears < 18
          ? `Mới ${ageYears} tuổi — chưa đủ 18 tuổi theo yêu cầu Tokutei Ginou.`
          : `Tuổi hiện tại: ${ageYears} (đủ điều kiện từ 18 tuổi).`;
  const dobWarn =
    Boolean(form.date_of_birth) &&
    (ageYears === null || ageYears < 18);

  const languageQualified = isTokuteiLanguageQualified(form.jlpt_level);
  const hasContact = Boolean(phoneTrimmed || form.email.trim());
  const hasHiddenJapanData =
    !showJapanFields &&
    Boolean(
      form.current_prefecture.trim() ||
        form.visa_type.trim() ||
        form.visa_expires_at.trim()
    );
  const visaExpired =
    showJapanFields &&
    Boolean(form.visa_expires_at.trim()) &&
    form.visa_expires_at.trim() < todayIso;

  function handlePhoneBlur() {
    const normalized = normalizeIndonesianPhone(form.phone);
    if (normalized !== form.phone) {
      update({ phone: normalized });
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);

    const validated = validateCandidateForm(form, mode);
    if (!validated.ok) {
      setErrorMsg(validated.error);
      return;
    }
    // Reflect trimmed / normalized values (e.g. phone 0812... -> +62812...).
    setForm(validated.values);

    const payload = buildCandidatePayload(validated.values, mode, initial ?? null);

    setSubmitting(true);
    try {
      const url =
        mode === "create"
          ? "/api/candidates"
          : `/api/candidates/${initial?.id}`;
      const method = mode === "create" ? "POST" : "PATCH";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({ ok: false }));

      if (!res.ok || !json.ok) {
        const details = json?.error?.details;
        const firstFieldError =
          details && typeof details === "object"
            ? Object.values(details as Record<string, unknown>)
                .flatMap((v) => (Array.isArray(v) ? v : [v]))
                .find((v): v is string => typeof v === "string" && v.length > 0)
            : undefined;
        setErrorMsg(
          firstFieldError ??
            json?.error?.message ??
            "Không thể lưu hồ sơ ứng viên. Vui lòng kiểm tra lại dữ liệu."
        );
        return;
      }

      onSaved(json.data as CandidateRecord);
    } catch {
      setErrorMsg("Lỗi kết nối mạng khi lưu dữ liệu ứng viên.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-[1px] sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="candidate-form-title"
    >
      <div className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
          <div className="flex items-start gap-3">
            <div className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 sm:flex">
              <UserRound className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2
                id="candidate-form-title"
                className="text-base font-semibold text-slate-900"
              >
                {mode === "create"
                  ? "Thêm ứng viên Tokutei (Indonesia)"
                  : `Chỉnh sửa hồ sơ: ${initial?.full_name}`}
              </h2>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
                Chỉ tuyển ứng viên Indonesia làm việc tại Nhật Bản. Dữ liệu lưu
                trực tiếp vào bảng <code>public.candidates</code> trên Supabase.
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

        <form
          onSubmit={handleSubmit}
          className="flex min-h-0 flex-1 flex-col"
          noValidate
        >
          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs sm:px-6 sm:py-5">
            {/* Indonesia scope banner */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-100 bg-teal-50/60 px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-teal-900">
                <BadgeCheck className="h-4 w-4 shrink-0 text-teal-700" />
                <span className="text-xs font-semibold">
                  Phạm vi tuyển dụng: Indonesia → Nhật Bản (Tokutei Ginou)
                </span>
              </div>
              <span className="text-[11px] text-teal-800/80">
                Chỉ bắt buộc Họ tên — các trường khác điền dần.
              </span>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-rose-800"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span className="font-medium">{errorMsg}</span>
              </div>
            )}

            {/* Section 1: Personal info & contact */}
            <section className="rounded-xl border border-slate-200/80 bg-white p-4">
              <div className="mb-3 flex items-start gap-2.5">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
                  <UserRound className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-slate-900">
                    Thông tin cá nhân &amp; liên hệ
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Ghi theo hộ chiếu / KTP (chữ Latin, không dấu) và số
                    WhatsApp đang dùng tại Indonesia.
                  </p>
                </div>
              </div>

              <div className="grid gap-3.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="candidate-full-name"
                    className="mb-1 block font-medium text-slate-700"
                  >
                    Họ và tên <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="candidate-full-name"
                    type="text"
                    required
                    autoFocus={isCreate}
                    value={form.full_name}
                    onChange={(e) => update({ full_name: e.target.value })}
                    placeholder="Budi Santoso"
                    className={inputClass}
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Tên đầy đủ trên hộ chiếu (VD: Budi Santoso, Siti Aminah).
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="candidate-full-name-kana"
                    className="mb-1 block font-medium text-slate-700"
                  >
                    Tên Katakana (フリガナ)
                  </label>
                  <input
                    id="candidate-full-name-kana"
                    type="text"
                    value={form.full_name_kana}
                    onChange={(e) => update({ full_name_kana: e.target.value })}
                    placeholder="ブディ・サントソ"
                    className={inputClass}
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Không bắt buộc — cần khi làm Rirekisho / giấy tờ Zairyu.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="candidate-phone"
                    className="mb-1 block font-medium text-slate-700"
                  >
                    Số điện thoại / WhatsApp
                  </label>
                  <input
                    id="candidate-phone"
                    type="tel"
                    inputMode="tel"
                    value={form.phone}
                    onChange={(e) => update({ phone: e.target.value })}
                    onBlur={handlePhoneBlur}
                    placeholder="+62 812-3456-7890"
                    className={inputClass}
                  />
                  {phoneWarn ? (
                    <p className="mt-1 flex items-start gap-1 text-[11px] text-amber-700">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>
                        Chưa giống số Indonesia (+62 / 08...). Vẫn lưu được
                        nếu là số phụ huynh / người đại diện.
                      </span>
                    </p>
                  ) : phoneTrimmed && phoneNormalized !== phoneTrimmed ? (
                    <p className="mt-1 flex items-start gap-1 text-[11px] text-teal-700">
                      <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>Sẽ lưu dạng quốc tế: {phoneNormalized}</span>
                    </p>
                  ) : (
                    <p className="mt-1 text-[11px] text-slate-500">
                      SĐT / WhatsApp Indonesia — tự chuẩn hóa 0812... thành
                      +62812...
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="candidate-email"
                    className="mb-1 block font-medium text-slate-700"
                  >
                    Email
                  </label>
                  <input
                    id="candidate-email"
                    type="email"
                    value={form.email}
                    onChange={(e) => update({ email: e.target.value })}
                    placeholder="budi.santoso@gmail.com"
                    className={inputClass}
                  />
                  {!hasContact ? (
                    <p className="mt-1 flex items-start gap-1 text-[11px] text-amber-700">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>
                        Chưa có SĐT / Email — nên bổ sung ít nhất 1 kênh để
                        tư vấn.
                      </span>
                    </p>
                  ) : (
                    <p className="mt-1 text-[11px] text-slate-500">
                      Thường dùng Gmail — có thể để trống nếu chỉ liên hệ qua
                      WhatsApp.
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="candidate-dob"
                    className="mb-1 block font-medium text-slate-700"
                  >
                    Ngày sinh
                  </label>
                  <input
                    id="candidate-dob"
                    type="date"
                    max={todayIso}
                    value={form.date_of_birth}
                    onChange={(e) =>
                      update({ date_of_birth: e.target.value })
                    }
                    className={inputClass}
                  />
                  <p
                    className={`mt-1 text-[11px] ${
                      dobWarn ? "text-amber-700" : "text-slate-500"
                    }`}
                  >
                    {dobHint}
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="candidate-gender"
                    className="mb-1 block font-medium text-slate-700"
                  >
                    Giới tính
                  </label>
                  <select
                    id="candidate-gender"
                    value={form.gender}
                    onChange={(e) =>
                      update({
                        gender: e.target.value as CandidateFormValues["gender"],
                      })
                    }
                    className={inputClass}
                  >
                    <option value="">-- Chưa rõ --</option>
                    <option value="male">Nam</option>
                    <option value="female">Nữ</option>
                    <option value="other">Khác</option>
                  </select>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Một số đơn Tokutei (Kaigo, thực phẩm) có yêu cầu nam/nữ.
                  </p>
                </div>

                {/* Nationality: locked to Indonesia for new/Indonesian records,
                    editable only for legacy non-Indonesian records. */}
                <div className="sm:col-span-2">
                  {canEditNationality ? (
                    <>
                      <label
                        htmlFor="candidate-nationality"
                        className="mb-1 block font-medium text-slate-700"
                      >
                        Quốc gia{" "}
                        <span className="text-[11px] font-normal text-amber-700">
                          (hồ sơ cũ ngoài phạm vi tuyển dụng Indonesia)
                        </span>
                      </label>
                      <select
                        id="candidate-nationality"
                        value={form.nationality}
                        onChange={(e) =>
                          update({ nationality: e.target.value })
                        }
                        className={inputClass}
                      >
                        {COUNTRIES.map((c) => (
                          <option key={c} value={c}>
                            {c === DEFAULT_CANDIDATE_NATIONALITY
                              ? `${c} (đang tuyển)`
                              : c}
                          </option>
                        ))}
                        {hasCustomNationality && (
                          <option value={form.nationality}>
                            {form.nationality}
                          </option>
                        )}
                      </select>
                      <p className="mt-1 text-[11px] text-slate-500">
                        Giữ nguyên quốc tịch cũ hoặc đổi sang Indonesia nếu hồ
                        sơ được nhập lại theo phạm vi tuyển dụng hiện tại.
                      </p>
                    </>
                  ) : (
                    <div className="flex items-center gap-2.5 rounded-lg border border-teal-100 bg-teal-50/60 px-3 py-2.5">
                      <Globe2 className="h-4 w-4 shrink-0 text-teal-700" />
                      <div>
                        <p className="font-semibold text-slate-900">
                          Quốc tịch: {DEFAULT_CANDIDATE_NATIONALITY}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Mọi hồ sơ tạo mới đều thuộc phạm vi tuyển dụng
                          Indonesia.
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* Section 2: Tokutei profile */}
            <section className="rounded-xl border border-slate-200/80 bg-white p-4">
              <div className="mb-3 flex items-start gap-2.5">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
                  <Briefcase className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-slate-900">
                    Hồ sơ Tokutei Ginou
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Ngành đăng ký, năng lực tiếng Nhật và chứng chỉ kỹ năng —
                    điều kiện cốt lõi của visa Tokutei.
                  </p>
                </div>
              </div>

              <div className="grid gap-3.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="candidate-sector"
                    className="mb-1 block font-medium text-slate-700"
                  >
                    Ngành Tokutei <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="candidate-sector"
                    value={form.tokutei_sector}
                    onChange={(e) => update({ tokutei_sector: e.target.value })}
                    className={inputClass}
                  >
                    <option value={PENDING_SECTOR_CODE}>
                      Chờ phân loại ngành (chưa chọn)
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
                  <label
                    htmlFor="candidate-jlpt"
                    className="mb-1 block font-medium text-slate-700"
                  >
                    Trình độ tiếng Nhật
                  </label>
                  <select
                    id="candidate-jlpt"
                    value={form.jlpt_level}
                    onChange={(e) => update({ jlpt_level: e.target.value })}
                    className={inputClass}
                  >
                    {JLPT_LEVELS.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {JLPT_LEVEL_LABELS[lvl] ?? lvl}
                      </option>
                    ))}
                  </select>
                  <p
                    className={`mt-1 flex items-start gap-1 text-[11px] ${
                      languageQualified ? "text-teal-700" : "text-amber-700"
                    }`}
                  >
                    {languageQualified ? (
                      <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />
                    ) : (
                      <Info className="mt-0.5 h-3 w-3 shrink-0" />
                    )}
                    <span>
                      {languageQualified
                        ? "Đạt chuẩn ngôn ngữ Tokutei Ginou (≥ N4 hoặc JFT-Basic)."
                        : "Tokutei Ginou yêu cầu tối thiểu JLPT N4 hoặc JFT-Basic."}
                    </span>
                  </p>
                </div>

                {/* Popular sector quick-pick for Indonesia */}
                <div className="sm:col-span-2 -mt-1">
                  <p className="mb-1.5 flex items-center gap-1 text-[11px] font-medium text-slate-500">
                    <Languages className="h-3 w-3" />
                    Ngành phổ biến với ứng viên Indonesia — bấm để chọn nhanh:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {INDONESIA_POPULAR_SECTOR_CODES.map((code) => {
                      const active = form.tokutei_sector === code;
                      return (
                        <button
                          key={code}
                          type="button"
                          aria-pressed={active}
                          onClick={() => update({ tokutei_sector: code })}
                          className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            active
                              ? "border-teal-600 bg-teal-600 text-white"
                              : "border-slate-200 bg-white text-slate-600 hover:border-teal-300 hover:bg-teal-50 hover:text-teal-800"
                          }`}
                        >
                          {getTokuteiSectorNameVi(code)}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2.5 sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={form.tokutei_cert_passed}
                    onChange={(e) =>
                      update({ tokutei_cert_passed: e.target.checked })
                    }
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                  />
                  <span>
                    <span className="block font-medium text-slate-800">
                      Đã đỗ chứng chỉ kỹ năng Tokutei Ginou
                    </span>
                    <span className="block text-[11px] text-slate-500">
                      Chứng chỉ đánh giá kỹ năng ngành (特定技能評価試験) hoặc
                      được miễn thi theo diện thực tập sinh.
                    </span>
                  </span>
                </label>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="candidate-stage"
                    className="mb-1 block font-medium text-slate-700"
                  >
                    Trạng thái Pipeline
                  </label>
                  <select
                    id="candidate-stage"
                    value={form.stage}
                    onChange={(e) => update({ stage: e.target.value })}
                    className={inputClass}
                  >
                    {PIPELINE_STAGES.map((st) => (
                      <option key={st.key} value={st.key}>
                        {st.labelVi} ({st.labelJa})
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Mặc định &ldquo;Thu thập hồ sơ&rdquo; khi mới tạo. Cập
                    nhật khi ứng viên qua sàng lọc, phỏng vấn, Naitei, COE…
                  </p>
                </div>
              </div>
            </section>

            {/* Section 3: Location & residence */}
            <section className="rounded-xl border border-slate-200/80 bg-white p-4">
              <div className="mb-3 flex items-start gap-2.5">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
                  <MapPin className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-slate-900">
                    Nơi ở hiện tại &amp; cư trú tại Nhật
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Ứng viên Indonesia chưa sang Nhật không cần điền tỉnh /
                    visa — các trường này chỉ mở khi đang ở Nhật.
                  </p>
                </div>
              </div>

              <div className="grid gap-3.5 sm:grid-cols-2">
                <div className={showJapanFields ? "" : "sm:col-span-2"}>
                  <label
                    htmlFor="candidate-location"
                    className="mb-1 block font-medium text-slate-700"
                  >
                    Tình trạng cư trú
                  </label>
                  <select
                    id="candidate-location"
                    value={form.location_status}
                    onChange={(e) =>
                      update({ location_status: e.target.value })
                    }
                    className={inputClass}
                  >
                    {LOCATION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {!showJapanFields && (
                  <div className="flex flex-col justify-end">
                    <div className="flex items-start gap-2 rounded-lg border border-teal-100 bg-teal-50/50 px-3 py-2.5 text-[11px] text-teal-900">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal-700" />
                      <span>
                        Ứng viên đang ở Indonesia — chưa cần tỉnh tại Nhật,
                        loại visa hay hạn visa. Khi sang Nhật (TTS / du học /
                        Tokutei), đổi mục này để nhập thêm.
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {!showJapanFields && hasHiddenJapanData && (
                <p className="mt-2.5 flex items-start gap-1.5 rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                  <Info className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                  <span>
                    Dữ liệu tỉnh / visa cũ vẫn được giữ nguyên trong hồ sơ
                    (ẩn để tránh nhầm lẫn):{" "}
                    {[
                      form.current_prefecture.trim(),
                      form.visa_type.trim(),
                      form.visa_expires_at.trim(),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </p>
              )}

              {showJapanFields && (
                <div className="mt-3.5 grid gap-3.5 border-t border-slate-100 pt-3.5 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="candidate-prefecture"
                      className="mb-1 block font-medium text-slate-700"
                    >
                      Tỉnh / Thành phố hiện tại (Nhật)
                    </label>
                    <input
                      id="candidate-prefecture"
                      type="text"
                      list="candidate-form-jp-prefectures"
                      value={form.current_prefecture}
                      onChange={(e) =>
                        update({ current_prefecture: e.target.value })
                      }
                      placeholder="Osaka, Tokyo, Aichi..."
                      className={inputClass}
                    />
                    <datalist id="candidate-form-jp-prefectures">
                      {JAPAN_PREFECTURES.map((p) => (
                        <option key={p.name} value={p.name}>
                          {p.nameJa} ({p.region})
                        </option>
                      ))}
                    </datalist>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Chọn từ danh sách 47 tỉnh hoặc gõ tên tiếng Anh / tiếng
                      Nhật.
                    </p>
                  </div>

                  <div>
                    <label
                      htmlFor="candidate-visa-expires"
                      className="mb-1 block font-medium text-slate-700"
                    >
                      Hạn Visa
                    </label>
                    <input
                      id="candidate-visa-expires"
                      type="date"
                      value={form.visa_expires_at}
                      onChange={(e) =>
                        update({ visa_expires_at: e.target.value })
                      }
                      className={inputClass}
                    />
                    <p
                      className={`mt-1 text-[11px] ${
                        visaExpired ? "text-amber-700" : "text-slate-500"
                      }`}
                    >
                      {visaExpired
                        ? "Hạn Visa đã qua — kiểm tra lại tình trạng cư trú / gia hạn."
                        : "Ngày hết hạn Visa / Zairyu Card hiện tại."}
                    </p>
                  </div>

                  <div className="sm:col-span-2">
                    <label
                      htmlFor="candidate-visa-type"
                      className="mb-1 block font-medium text-slate-700"
                    >
                      Loại Visa / Tư cách lưu trú hiện tại
                    </label>
                    <input
                      id="candidate-visa-type"
                      type="text"
                      list="candidate-form-visa-types"
                      value={form.visa_type}
                      onChange={(e) => update({ visa_type: e.target.value })}
                      placeholder="VD: Technical Intern Training 2, Student, Tokutei Ginou 1"
                      className={inputClass}
                    />
                    <datalist id="candidate-form-visa-types">
                      {VISA_TYPE_SUGGESTIONS.map((v) => (
                        <option key={v} value={v} />
                      ))}
                    </datalist>
                  </div>
                </div>
              )}
            </section>

            {/* Section 4: Notes & internal code */}
            <section className="rounded-xl border border-slate-200/80 bg-white p-4">
              <div className="mb-3 flex items-start gap-2.5">
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
                  <NotebookPen className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-xs font-semibold text-slate-900">
                    Ghi chú &amp; mã hồ sơ
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Kinh nghiệm, nguyện vọng lương / khu vực và mã nội bộ (nếu
                    có).
                  </p>
                </div>
              </div>

              <div className="grid gap-3.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="candidate-code"
                    className="mb-1 block font-medium text-slate-700"
                  >
                    Mã ứng viên (nội bộ)
                  </label>
                  <input
                    id="candidate-code"
                    type="text"
                    value={form.candidate_code}
                    onChange={(e) =>
                      update({ candidate_code: e.target.value })
                    }
                    placeholder="VD: CAND-2026-0010"
                    className={inputClass}
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Không bắt buộc — để trống, hệ thống hiển thị ID rút gọn.
                  </p>
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="candidate-notes"
                    className="mb-1 block font-medium text-slate-700"
                  >
                    Ghi chú tư vấn &amp; kinh nghiệm
                  </label>
                  <textarea
                    id="candidate-notes"
                    rows={3}
                    maxLength={4000}
                    value={form.notes}
                    onChange={(e) => update({ notes: e.target.value })}
                    placeholder="VD: 2 năm làm nhà hàng tại Jakarta, muốn làm Kaigo ở Osaka, có thể xuất cảnh sau 3 tháng..."
                    className={inputClass}
                  />
                  <p className="mt-1 text-right text-[10px] text-slate-400">
                    {form.notes.length} / 4000 ký tự
                  </p>
                </div>
              </div>
            </section>
          </div>

          {/* Sticky footer */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/60 px-5 py-3.5 sm:px-6">
            <p className="text-[11px] text-slate-500">
              Dữ liệu lưu vào <code>public.candidates</code> trên Supabase.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
              >
                {submitting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : null}
                {mode === "create" ? "Tạo ứng viên" : "Lưu thay đổi"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
