import {
  CANDIDATE_LOCATION_OPTIONS,
  DEFAULT_CANDIDATE_NATIONALITY,
  HOME_COUNTRY_LOCATION_STATUS,
  JLPT_LEVELS,
  PENDING_SECTOR_CODE,
  PIPELINE_STAGES,
  isValidDateOnly,
  normalizeIndonesianPhone,
  normalizeTokuteiSectorCode,
  shouldShowJapanResidenceFields,
  toLocalDateOnly,
} from "./tokutei.ts";

export type CandidateFormMode = "create" | "edit";

export type CandidateFormGender = "" | "male" | "female" | "other";

export interface CandidateFormValues {
  candidate_code: string;
  full_name: string;
  full_name_kana: string;
  email: string;
  phone: string;
  date_of_birth: string;
  gender: CandidateFormGender;
  nationality: string;
  jlpt_level: string;
  tokutei_sector: string;
  tokutei_cert_passed: boolean;
  location_status: string;
  current_prefecture: string;
  visa_type: string;
  visa_expires_at: string;
  stage: string;
  notes: string;
}

export interface CandidateFormInitial {
  nationality?: string | null;
  location_status?: string | null;
  current_prefecture?: string | null;
  visa_type?: string | null;
  visa_expires_at?: string | null;
}

export interface CandidateFormInitialRecord extends CandidateFormInitial {
  candidate_code?: string | null;
  full_name?: string | null;
  full_name_kana?: string | null;
  email?: string | null;
  phone?: string | null;
  date_of_birth?: string | null;
  gender?: CandidateFormGender | null;
  jlpt_level?: string | null;
  tokutei_sector?: string | null;
  tokutei_cert_passed?: boolean | null;
  stage?: string | null;
  notes?: string | null;
}

/**
 * Indonesia-first defaults for manually creating a candidate:
 * - nationality locked to Indonesia (forced again when building payload)
 * - location defaults to home country (`vietnam` legacy enum key = Indonesia)
 * - language starts at "NONE" and sector at "pending_classification" so
 *   recruiters don't accidentally save unverified "N4" / "food_service" data
 */
export const DEFAULT_CANDIDATE_FORM_VALUES: CandidateFormValues = {
  candidate_code: "",
  full_name: "",
  full_name_kana: "",
  email: "",
  phone: "",
  date_of_birth: "",
  gender: "",
  nationality: DEFAULT_CANDIDATE_NATIONALITY,
  jlpt_level: "NONE",
  tokutei_sector: PENDING_SECTOR_CODE,
  tokutei_cert_passed: false,
  location_status: HOME_COUNTRY_LOCATION_STATUS,
  current_prefecture: "",
  visa_type: "",
  visa_expires_at: "",
  stage: "sourcing",
  notes: "",
};

export function createInitialCandidateFormValues(
  initial?: CandidateFormInitialRecord | null
): CandidateFormValues {
  if (!initial) return { ...DEFAULT_CANDIDATE_FORM_VALUES };
  return {
    candidate_code: initial.candidate_code ?? "",
    full_name: initial.full_name ?? "",
    full_name_kana: initial.full_name_kana ?? "",
    email: initial.email ?? "",
    phone: initial.phone ?? "",
    date_of_birth: initial.date_of_birth ?? "",
    gender: (initial.gender ?? "") as CandidateFormGender,
    nationality: initial.nationality ?? DEFAULT_CANDIDATE_NATIONALITY,
    jlpt_level: initial.jlpt_level ?? "NONE",
    tokutei_sector:
      normalizeTokuteiSectorCode(initial.tokutei_sector) ||
      PENDING_SECTOR_CODE,
    tokutei_cert_passed: Boolean(initial.tokutei_cert_passed),
    location_status: initial.location_status ?? HOME_COUNTRY_LOCATION_STATUS,
    current_prefecture: initial.current_prefecture ?? "",
    visa_type: initial.visa_type ?? "",
    visa_expires_at: initial.visa_expires_at ?? "",
    stage: initial.stage ?? "sourcing",
    notes: initial.notes ?? "",
  };
}

const VALID_GENDERS = new Set(["male", "female", "other"]);
const VALID_STAGES = PIPELINE_STAGES.map((s) => s.key) as readonly string[];
const VALID_LOCATIONS = CANDIDATE_LOCATION_OPTIONS.map(
  (o) => o.value
) as readonly string[];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateCandidateForm(
  values: CandidateFormValues,
  mode: CandidateFormMode,
  today: Date = new Date()
): { ok: true; values: CandidateFormValues } | { ok: false; error: string } {
  const fullName = values.full_name.trim();
  if (fullName.length < 2 || fullName.length > 150) {
    return {
      ok: false,
      error:
        fullName.length < 2
          ? "Vui lòng nhập họ và tên ứng viên (ít nhất 2 ký tự)."
          : "Họ và tên tối đa 150 ký tự.",
    };
  }

  const fullNameKana = values.full_name_kana.trim();
  if (fullNameKana.length > 150) {
    return { ok: false, error: "Tên Katakana tối đa 150 ký tự." };
  }

  const email = values.email.trim();
  if (email && !EMAIL_RE.test(email)) {
    return {
      ok: false,
      error: "Email không hợp lệ (VD: budi.santoso@gmail.com).",
    };
  }

  const phone = normalizeIndonesianPhone(values.phone);
  if (phone) {
    const phoneDigits = phone.replace(/\D/g, "");
    if (phone.length < 6 || phone.length > 30 || phoneDigits.length < 8) {
      return {
        ok: false,
        error:
          "Số điện thoại quá ngắn (cần ít nhất 8 chữ số, VD: 0812-3456-7890).",
      };
    }
    if (
      phone.startsWith("+62") &&
      (phoneDigits.length < 10 || phoneDigits.length > 15)
    ) {
      return {
        ok: false,
        error:
          "Số điện thoại Indonesia phải gồm 10–15 chữ số (VD: 0812-3456-7890).",
      };
    }
  }

  const dateOfBirth = values.date_of_birth.trim();
  if (dateOfBirth) {
    if (!isValidDateOnly(dateOfBirth)) {
      return {
        ok: false,
        error: "Ngày sinh không hợp lệ (định dạng YYYY-MM-DD).",
      };
    }
    if (dateOfBirth > toLocalDateOnly(today)) {
      return { ok: false, error: "Ngày sinh không thể ở tương lai." };
    }
  }

  const gender = values.gender;
  if (gender && !VALID_GENDERS.has(gender)) {
    return { ok: false, error: "Giới tính không hợp lệ." };
  }

  const jlptLevel = (JLPT_LEVELS as readonly string[]).includes(values.jlpt_level)
    ? values.jlpt_level
    : "NONE";

  const tokuteiSector =
    normalizeTokuteiSectorCode(values.tokutei_sector) || PENDING_SECTOR_CODE;
  if (tokuteiSector.length > 80) {
    return { ok: false, error: "Ngành Tokutei tối đa 80 ký tự." };
  }

  const locationStatus = VALID_LOCATIONS.includes(values.location_status)
    ? values.location_status
    : HOME_COUNTRY_LOCATION_STATUS;

  const candidateCode = values.candidate_code.trim();
  if (
    candidateCode &&
    (candidateCode.length < 2 || candidateCode.length > 50)
  ) {
    return { ok: false, error: "Mã ứng viên phải từ 2 đến 50 ký tự." };
  }

  const currentPrefecture = values.current_prefecture.trim();
  if (currentPrefecture.length > 80) {
    return { ok: false, error: "Tỉnh / thành phố tại Nhật tối đa 80 ký tự." };
  }

  const visaType = values.visa_type.trim();
  if (visaType.length > 80) {
    return { ok: false, error: "Loại Visa tối đa 80 ký tự." };
  }

  const visaExpiresAt = values.visa_expires_at.trim();
  if (visaExpiresAt && !isValidDateOnly(visaExpiresAt)) {
    return {
      ok: false,
      error: "Hạn Visa không hợp lệ (định dạng YYYY-MM-DD).",
    };
  }

  const stage = VALID_STAGES.includes(values.stage)
    ? values.stage
    : "sourcing";

  const notes = values.notes.trim();
  if (notes.length > 4000) {
    return { ok: false, error: "Ghi chú tối đa 4000 ký tự." };
  }

  // Recruitment scope: all newly created candidates are Indonesian.
  const nationality =
    mode === "create"
      ? DEFAULT_CANDIDATE_NATIONALITY
      : values.nationality.trim() || DEFAULT_CANDIDATE_NATIONALITY;

  return {
    ok: true,
    values: {
      candidate_code: candidateCode,
      full_name: fullName,
      full_name_kana: fullNameKana,
      email,
      phone,
      date_of_birth: dateOfBirth,
      gender,
      nationality,
      jlpt_level: jlptLevel,
      tokutei_sector: tokuteiSector,
      tokutei_cert_passed: Boolean(values.tokutei_cert_passed),
      location_status: locationStatus,
      current_prefecture: currentPrefecture,
      visa_type: visaType,
      visa_expires_at: visaExpiresAt,
      stage,
      notes,
    },
  };
}

export function buildCandidatePayload(
  values: CandidateFormValues,
  mode: CandidateFormMode,
  initial?: CandidateFormInitial | null
): Record<string, unknown> {
  const isCreate = mode === "create";
  const fullName = values.full_name.trim();
  const fullNameKana = values.full_name_kana.trim();
  const email = values.email.trim();
  const phone = normalizeIndonesianPhone(values.phone);
  const dateOfBirth = values.date_of_birth.trim();
  const gender = values.gender || "";
  const candidateCode = values.candidate_code.trim();
  const jlptLevel = (JLPT_LEVELS as readonly string[]).includes(values.jlpt_level)
    ? values.jlpt_level
    : "NONE";
  const tokuteiSector =
    normalizeTokuteiSectorCode(values.tokutei_sector) || PENDING_SECTOR_CODE;
  const locationStatus = VALID_LOCATIONS.includes(values.location_status)
    ? values.location_status
    : HOME_COUNTRY_LOCATION_STATUS;
  const prefecture = values.current_prefecture.trim();
  const visaType = values.visa_type.trim();
  const visaExpiresAt = values.visa_expires_at.trim();
  const stage = VALID_STAGES.includes(values.stage) ? values.stage : "sourcing";
  const notes = values.notes.trim();
  const showJapanFields = shouldShowJapanResidenceFields(locationStatus);

  const nationality = isCreate
    ? DEFAULT_CANDIDATE_NATIONALITY
    : values.nationality.trim() ||
      initial?.nationality?.trim() ||
      DEFAULT_CANDIDATE_NATIONALITY;

  const payload: Record<string, unknown> = {
    full_name: fullName,
    nationality,
    jlpt_level: jlptLevel,
    tokutei_sector: tokuteiSector,
    tokutei_cert_passed: Boolean(values.tokutei_cert_passed),
    location_status: locationStatus,
    stage,
  };

  if (isCreate) {
    if (candidateCode) payload.candidate_code = candidateCode;
    if (fullNameKana) payload.full_name_kana = fullNameKana;
    if (email) payload.email = email;
    if (phone) payload.phone = phone;
    if (dateOfBirth) payload.date_of_birth = dateOfBirth;
    if (gender) payload.gender = gender;
    // Japan residence fields are only sent when the candidate is not in Indonesia.
    if (showJapanFields) {
      if (prefecture) payload.current_prefecture = prefecture;
      if (visaType) payload.visa_type = visaType;
      if (visaExpiresAt) payload.visa_expires_at = visaExpiresAt;
    }
    if (notes) payload.notes = notes;
    return payload;
  }

  // PATCH must explicitly send null for cleared optional fields so edits can
  // remove data (omitted keys would silently keep the old value).
  payload.full_name_kana = fullNameKana || null;
  payload.email = email || null;
  payload.phone = phone || null;
  payload.date_of_birth = dateOfBirth || null;
  payload.gender = gender || null;
  payload.notes = notes || null;
  if (candidateCode) payload.candidate_code = candidateCode;

  if (showJapanFields) {
    payload.current_prefecture = prefecture || null;
    payload.visa_type = visaType || null;
    payload.visa_expires_at = visaExpiresAt || null;
  } else {
    const locationChanged = Boolean(
      initial?.location_status && initial.location_status !== locationStatus
    );
    if (locationChanged) {
      // Moved back to Indonesia / corrected to home country: clear stale Japan fields.
      payload.current_prefecture = null;
      payload.visa_type = null;
      payload.visa_expires_at = null;
    }
    // If candidate was already in Indonesia, keep any legacy hidden values
    // untouched instead of silently deleting them.
  }

  return payload;
}
