"use client";

import { useState } from "react";
import { Loader2, X } from "lucide-react";
import {
  JLPT_LEVELS,
  PIPELINE_STAGES,
  TOKUTEI_SECTORS,
} from "@/lib/utils/tokutei";
import type { CandidateRecord } from "@/modules/candidates/schema";

export const COUNTRIES = [
  "Vietnam",
  "Indonesia",
  "Philippines",
  "Myanmar",
  "Cambodia",
  "Nepal",
  "Thailand",
  "Other",
] as const;

const LOCATION_OPTIONS = [
  { value: "vietnam", label: "Tại Việt Nam / Ngoài Nhật" },
  { value: "japan_tts", label: "Tại Nhật — Thực tập sinh (TTS)" },
  { value: "japan_student", label: "Tại Nhật — Du học sinh" },
  { value: "japan_tokutei", label: "Tại Nhật — Đang là Tokutei" },
  { value: "other", label: "Khác" },
] as const;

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
  const [candidateCode, setCandidateCode] = useState(
    initial?.candidate_code ?? ""
  );
  const [fullName, setFullName] = useState(initial?.full_name ?? "");
  const [fullNameKana, setFullNameKana] = useState(
    initial?.full_name_kana ?? ""
  );
  const [email, setEmail] = useState(initial?.email ?? "");
  const [phone, setPhone] = useState(initial?.phone ?? "");
  const [dateOfBirth, setDateOfBirth] = useState(initial?.date_of_birth ?? "");
  const [gender, setGender] = useState(initial?.gender ?? "");
  const [nationality, setNationality] = useState(
    initial?.nationality ?? "Vietnam"
  );
  const [jlptLevel, setJlptLevel] = useState<string>(
    initial?.jlpt_level ?? "N4"
  );
  const [sector, setSector] = useState(
    initial?.tokutei_sector ?? "food_service"
  );
  const [certPassed, setCertPassed] = useState(
    initial?.tokutei_cert_passed ?? false
  );
  const [locationStatus, setLocationStatus] = useState<string>(
    initial?.location_status ?? "vietnam"
  );
  const [prefecture, setPrefecture] = useState(
    initial?.current_prefecture ?? ""
  );
  const [visaType, setVisaType] = useState(initial?.visa_type ?? "");
  const [visaExpiresAt, setVisaExpiresAt] = useState(
    initial?.visa_expires_at ?? ""
  );
  const [stage, setStage] = useState<string>(initial?.stage ?? "sourcing");
  const [notes, setNotes] = useState(initial?.notes ?? "");

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setErrorMsg(null);

    const payload: Record<string, unknown> = {
      full_name: fullName.trim(),
      nationality,
      jlpt_level: jlptLevel,
      tokutei_sector: sector,
      tokutei_cert_passed: certPassed,
      location_status: locationStatus,
      stage,
    };

    if (mode === "edit") {
      // PATCH must explicitly send null for cleared optional fields so edits
      // can remove data (omitted keys would silently keep the old value).
      payload.full_name_kana = fullNameKana.trim() || null;
      payload.email = email.trim() || null;
      payload.phone = phone.trim() || null;
      payload.date_of_birth = dateOfBirth.trim() || null;
      payload.gender = gender || null;
      payload.current_prefecture = prefecture.trim() || null;
      payload.visa_type = visaType.trim() || null;
      payload.visa_expires_at = visaExpiresAt.trim() || null;
      payload.notes = notes.trim() || null;
      if (candidateCode.trim()) payload.candidate_code = candidateCode.trim();
    } else {
      if (candidateCode.trim()) payload.candidate_code = candidateCode.trim();
      if (fullNameKana.trim()) payload.full_name_kana = fullNameKana.trim();
      if (email.trim()) payload.email = email.trim();
      if (phone.trim()) payload.phone = phone.trim();
      if (dateOfBirth.trim()) payload.date_of_birth = dateOfBirth.trim();
      if (gender) payload.gender = gender;
      if (prefecture.trim()) payload.current_prefecture = prefecture.trim();
      if (visaType.trim()) payload.visa_type = visaType.trim();
      if (visaExpiresAt.trim()) payload.visa_expires_at = visaExpiresAt.trim();
      if (notes.trim()) payload.notes = notes.trim();
    }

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
      const json = await res.json();

      if (!res.ok || !json.ok) {
        setErrorMsg(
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {mode === "create"
                ? "Thêm ứng viên Tokutei mới"
                : `Chỉnh sửa hồ sơ: ${initial?.full_name}`}
            </h2>
            <p className="text-xs text-slate-500">
              Dữ liệu được lưu trực tiếp vào bảng <code>public.candidates</code>{" "}
              trên Supabase.
            </p>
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
          className="flex-1 space-y-4 overflow-y-auto px-6 py-5 text-xs"
        >
          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-rose-800">
              {errorMsg}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Mã ứng viên
              </label>
              <input
                type="text"
                value={candidateCode}
                onChange={(e) => setCandidateCode(e.target.value)}
                placeholder="VD: CAND-2026-0010"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Họ và tên <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Nguyễn Văn A"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Tên Katakana (フリガナ)
              </label>
              <input
                type="text"
                value={fullNameKana}
                onChange={(e) => setFullNameKana(e.target.value)}
                placeholder="グエン・バン・A"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Quốc gia <span className="text-rose-500">*</span>
              </label>
              <select
                value={nationality}
                onChange={(e) => setNationality(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
              >
                {COUNTRIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Email
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="ungvien@example.com"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Số điện thoại
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+84901234567"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Ngày sinh
              </label>
              <input
                type="date"
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Giới tính
              </label>
              <select
                value={gender}
                onChange={(e) => setGender(e.target.value)}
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
                Trình độ tiếng Nhật
              </label>
              <select
                value={jlptLevel}
                onChange={(e) => setJlptLevel(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
              >
                {JLPT_LEVELS.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {lvl}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Ngành Tokutei <span className="text-rose-500">*</span>
              </label>
              <select
                value={sector}
                onChange={(e) => setSector(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
              >
                {TOKUTEI_SECTORS.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.nameVi} ({s.nameJa})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Tình trạng cư trú
              </label>
              <select
                value={locationStatus}
                onChange={(e) => setLocationStatus(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
              >
                {LOCATION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Trạng thái Pipeline
              </label>
              <select
                value={stage}
                onChange={(e) => setStage(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
              >
                {PIPELINE_STAGES.map((st) => (
                  <option key={st.key} value={st.key}>
                    {st.labelVi} ({st.labelJa})
                  </option>
                ))}
                <option value="rejected">Từ chối (Rejected)</option>
                <option value="withdrawn">Rút hồ sơ (Withdrawn)</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Tỉnh / Thành phố hiện tại (Nhật)
              </label>
              <input
                type="text"
                value={prefecture}
                onChange={(e) => setPrefecture(e.target.value)}
                placeholder="Osaka, Tokyo, Aichi..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block font-medium text-slate-700">
                Ngày hết hạn Visa
              </label>
              <input
                type="date"
                value={visaExpiresAt}
                onChange={(e) => setVisaExpiresAt(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block font-medium text-slate-700">
                Loại Visa hiện tại
              </label>
              <input
                type="text"
                value={visaType}
                onChange={(e) => setVisaType(e.target.value)}
                placeholder="VD: Technical Intern Training 2, Student, Tokutei Ginou 1"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="inline-flex items-center gap-2 font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={certPassed}
                  onChange={(e) => setCertPassed(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                />
                Đã đỗ chứng chỉ tay nghề Tokutei Ginou
              </label>
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1 block font-medium text-slate-700">
                Ghi chú tư vấn &amp; kinh nghiệm
              </label>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ghi chú kinh nghiệm làm việc, nguyện vọng lương, khu vực..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-slate-900 focus:border-teal-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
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
        </form>
      </div>
    </div>
  );
}
