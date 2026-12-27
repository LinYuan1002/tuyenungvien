import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  DEFAULT_CANDIDATE_FORM_VALUES,
  buildCandidatePayload,
  createInitialCandidateFormValues,
  validateCandidateForm,
} from "../../src/lib/utils/candidate-form.ts";
import {
  calculateAgeYears,
  getGenderLabel,
  getJlptLabel,
  getLocationStatusLabel,
  getLocationStatusShortLabel,
  getTokuteiSectorLabel,
  getTokuteiSectorNameVi,
  isLikelyIndonesianPhone,
  isTokuteiLanguageQualified,
  normalizeIndonesianPhone,
  shouldShowJapanResidenceFields,
} from "../../src/lib/utils/tokutei.ts";

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const FIXED_TODAY = new Date(2026, 5, 1); // 2026-06-01 local time

test("Form-ID-1: Indonesia-first defaults and Indonesian phone normalization", () => {
  assert.equal(DEFAULT_CANDIDATE_FORM_VALUES.nationality, "Indonesia");
  assert.equal(DEFAULT_CANDIDATE_FORM_VALUES.location_status, "vietnam");
  assert.equal(DEFAULT_CANDIDATE_FORM_VALUES.jlpt_level, "NONE");
  assert.equal(
    DEFAULT_CANDIDATE_FORM_VALUES.tokutei_sector,
    "pending_classification"
  );
  assert.equal(DEFAULT_CANDIDATE_FORM_VALUES.stage, "sourcing");

  // 08..., +62..., 62..., 8... (mobile without leading 0) -> +62...
  assert.equal(normalizeIndonesianPhone("0812-3456-7890"), "+6281234567890");
  assert.equal(normalizeIndonesianPhone("+62 812 3456 7890"), "+6281234567890");
  assert.equal(normalizeIndonesianPhone("6281234567890"), "+6281234567890");
  assert.equal(normalizeIndonesianPhone("81234567890"), "+6281234567890");
  assert.equal(normalizeIndonesianPhone("  "), "");
  // Non-Indonesian numbers remain untouched (legacy +84 / Japan +81).
  assert.equal(normalizeIndonesianPhone("+84 901 234 567"), "+84 901 234 567");
  assert.equal(normalizeIndonesianPhone("+819012345678"), "+819012345678");

  assert.equal(isLikelyIndonesianPhone("081234567890"), true);
  assert.equal(isLikelyIndonesianPhone("+6281234567890"), true);
  assert.equal(isLikelyIndonesianPhone("+84901234567"), false);
  assert.equal(isLikelyIndonesianPhone(""), false);
});

test("Form-ID-2: Location labels, conditional Japan fields, sector/JLPT/gender labels", () => {
  // Home-country legacy enum key is shown as Indonesia, never as Vietnam.
  assert.equal(shouldShowJapanResidenceFields("vietnam"), false);
  assert.equal(shouldShowJapanResidenceFields("japan_tts"), true);
  assert.equal(shouldShowJapanResidenceFields("japan_student"), true);
  assert.equal(shouldShowJapanResidenceFields("japan_tokutei"), true);
  assert.equal(shouldShowJapanResidenceFields("other"), true);

  const homeLabel = getLocationStatusLabel("vietnam");
  assert.match(homeLabel, /Tại Indonesia \/ Ngoài Nhật/);
  assert.doesNotMatch(homeLabel, /Việt Nam/);
  assert.equal(
    getLocationStatusShortLabel("vietnam"),
    "Tại Indonesia (chưa sang Nhật)"
  );
  assert.match(getLocationStatusLabel("japan_tts"), /Thực tập sinh/);
  assert.equal(getLocationStatusShortLabel("japan_tokutei"), "Tại Nhật (Tokutei)");
  assert.equal(getLocationStatusLabel(null), "—");

  assert.equal(getTokuteiSectorNameVi("kaigo"), "Điều dưỡng (Kaigo)");
  assert.equal(getTokuteiSectorNameVi("pending_classification"), "Chờ phân loại ngành");
  // Legacy alias resolves to canonical sector label.
  assert.equal(
    getTokuteiSectorNameVi("food_manufacturing"),
    "Chế biến thực phẩm & Đồ uống"
  );
  assert.equal(getTokuteiSectorNameVi("custom_legacy"), "custom_legacy");
  assert.equal(getTokuteiSectorNameVi(null), "—");
  assert.match(getTokuteiSectorLabel("kaigo"), /介護/);

  assert.equal(getJlptLabel("NONE"), "Chưa có chứng chỉ");
  assert.match(getJlptLabel("JFT-Basic"), /JFT-Basic/);
  assert.match(getJlptLabel("N4"), /N4/);
  assert.equal(isTokuteiLanguageQualified("N4"), true);
  assert.equal(isTokuteiLanguageQualified("JFT-Basic"), true);
  assert.equal(isTokuteiLanguageQualified("N5"), false);
  assert.equal(isTokuteiLanguageQualified("NONE"), false);

  assert.equal(getGenderLabel("male"), "Nam");
  assert.equal(getGenderLabel("female"), "Nữ");
  assert.equal(getGenderLabel(null), "—");

  assert.equal(calculateAgeYears("2000-01-01", FIXED_TODAY), 26);
  assert.equal(calculateAgeYears("2000-12-31", FIXED_TODAY), 25);
  assert.equal(calculateAgeYears("2001-02-30", FIXED_TODAY), null);
  assert.equal(calculateAgeYears("", FIXED_TODAY), null);
});

test("Form-ID-3: Validation enforces Indonesian scope and cleans input", () => {
  const missingName = validateCandidateForm(
    { ...DEFAULT_CANDIDATE_FORM_VALUES, full_name: " " },
    "create",
    FIXED_TODAY
  );
  assert.equal(missingName.ok, false);

  const badEmail = validateCandidateForm(
    {
      ...DEFAULT_CANDIDATE_FORM_VALUES,
      full_name: "Budi Santoso",
      email: "not-an-email",
    },
    "create",
    FIXED_TODAY
  );
  assert.equal(badEmail.ok, false);
  assert.match(badEmail.error, /Email/);

  const futureDob = validateCandidateForm(
    {
      ...DEFAULT_CANDIDATE_FORM_VALUES,
      full_name: "Budi Santoso",
      date_of_birth: "2026-06-02",
    },
    "create",
    FIXED_TODAY
  );
  assert.equal(futureDob.ok, false);
  assert.match(futureDob.error, /tương lai/);

  const invalidDob = validateCandidateForm(
    {
      ...DEFAULT_CANDIDATE_FORM_VALUES,
      full_name: "Budi Santoso",
      date_of_birth: "2001-02-30",
    },
    "create",
    FIXED_TODAY
  );
  assert.equal(invalidDob.ok, false);

  const shortPhone = validateCandidateForm(
    {
      ...DEFAULT_CANDIDATE_FORM_VALUES,
      full_name: "Budi Santoso",
      phone: "0812",
    },
    "create",
    FIXED_TODAY
  );
  assert.equal(shortPhone.ok, false);

  // Create mode always forces Indonesia, even if the value is tampered with.
  const okCreate = validateCandidateForm(
    {
      ...DEFAULT_CANDIDATE_FORM_VALUES,
      full_name: "  Siti Aminah  ",
      nationality: "Vietnam",
      phone: "0812-3456-7890",
      email: "  siti@gmail.com ",
    },
    "create",
    FIXED_TODAY
  );
  assert.equal(okCreate.ok, true);
  assert.equal(okCreate.values.full_name, "Siti Aminah");
  assert.equal(okCreate.values.nationality, "Indonesia");
  assert.equal(okCreate.values.phone, "+6281234567890");
  assert.equal(okCreate.values.email, "siti@gmail.com");

  // Legacy edit keeps the existing non-Indonesian nationality.
  const okLegacyEdit = validateCandidateForm(
    {
      ...DEFAULT_CANDIDATE_FORM_VALUES,
      full_name: "Nguyen Van A",
      nationality: "Vietnam",
    },
    "edit",
    FIXED_TODAY
  );
  assert.equal(okLegacyEdit.ok, true);
  assert.equal(okLegacyEdit.values.nationality, "Vietnam");
});

test("Form-ID-4: Create payload targets Indonesia and omits Japan fields when in Indonesia", () => {
  const values = {
    ...DEFAULT_CANDIDATE_FORM_VALUES,
    full_name: "Budi Santoso",
    nationality: "Vietnam", // tampered input must still be forced to Indonesia
    phone: "0812-3456-7890",
    date_of_birth: "2001-05-20",
    jlpt_level: "N4",
    tokutei_sector: "kaigo",
    location_status: "vietnam",
    // Stale hidden Japan fields should NOT be sent on create when in Indonesia.
    current_prefecture: "Tokyo",
    visa_type: "Student",
    visa_expires_at: "2027-08-31",
  };

  const payload = buildCandidatePayload(values, "create");
  assert.equal(payload.nationality, "Indonesia");
  assert.equal(payload.location_status, "vietnam");
  assert.equal(payload.phone, "+6281234567890");
  assert.equal(payload.tokutei_sector, "kaigo");
  assert.equal(payload.jlpt_level, "N4");
  assert.equal(payload.stage, "sourcing");
  assert.equal("candidate_code" in payload, false);
  assert.equal("current_prefecture" in payload, false);
  assert.equal("visa_type" in payload, false);
  assert.equal("visa_expires_at" in payload, false);

  // Candidate already in Japan does send the residence fields.
  const japanPayload = buildCandidatePayload(
    {
      ...values,
      location_status: "japan_tts",
      current_prefecture: "Osaka",
      visa_type: "Technical Intern Training 2",
      visa_expires_at: "2027-03-31",
    },
    "create"
  );
  assert.equal(japanPayload.location_status, "japan_tts");
  assert.equal(japanPayload.current_prefecture, "Osaka");
  assert.equal(japanPayload.visa_type, "Technical Intern Training 2");
  assert.equal(japanPayload.visa_expires_at, "2027-03-31");
});

test("Form-ID-5: Edit payload preserves legacy nationality & legacy hidden data, clears stale Japan fields on move", () => {
  // Legacy Vietnamese candidate edited in Indonesia: nationality preserved, cleared optionals -> null.
  const legacyValues = createInitialCandidateFormValues({
    full_name: "Nguyen Van A",
    nationality: "Vietnam",
    email: "old@example.com",
    phone: "0912345678",
    location_status: "vietnam",
  });
  assert.equal(legacyValues.nationality, "Vietnam");
  const legacyPayload = buildCandidatePayload(
    { ...legacyValues, email: "", phone: "", full_name_kana: "" },
    "edit",
    { nationality: "Vietnam", location_status: "vietnam" }
  );
  assert.equal(legacyPayload.nationality, "Vietnam");
  assert.equal(legacyPayload.email, null);
  assert.equal(legacyPayload.phone, null);
  assert.equal(legacyPayload.full_name_kana, null);
  assert.equal("current_prefecture" in legacyPayload, false);

  // Candidate moved from Japan back to Indonesia -> Japan fields explicitly cleared.
  const fromJapan = createInitialCandidateFormValues({
    full_name: "Budi Santoso",
    nationality: "Indonesia",
    location_status: "japan_tts",
    current_prefecture: "Aichi",
    visa_type: "TTS 2",
    visa_expires_at: "2027-03-31",
  });
  const movedPayload = buildCandidatePayload(
    { ...fromJapan, location_status: "vietnam" },
    "edit",
    {
      nationality: "Indonesia",
      location_status: "japan_tts",
      current_prefecture: "Aichi",
      visa_type: "TTS 2",
      visa_expires_at: "2027-03-31",
    }
  );
  assert.equal(movedPayload.location_status, "vietnam");
  assert.equal(movedPayload.current_prefecture, null);
  assert.equal(movedPayload.visa_type, null);
  assert.equal(movedPayload.visa_expires_at, null);

  // Already-in-Indonesia record with legacy hidden pref data: keep legacy values untouched.
  const alreadyHomePayload = buildCandidatePayload(
    { ...fromJapan, location_status: "vietnam" },
    "edit",
    {
      nationality: "Indonesia",
      location_status: "vietnam",
      current_prefecture: "Aichi",
      visa_type: "TTS 2",
      visa_expires_at: "2027-03-31",
    }
  );
  assert.equal("current_prefecture" in alreadyHomePayload, false);
  assert.equal("visa_type" in alreadyHomePayload, false);
  assert.equal("visa_expires_at" in alreadyHomePayload, false);
});

test("Form-ID-6: Form modal source keeps Indonesia scope, conditional Japan fields, and no duplicate stage options", () => {
  const modal = read("src/components/candidates/candidate-form-modal.tsx");
  assert.match(modal, /export const COUNTRIES = \[\s*"Indonesia",/);
  assert.match(modal, /initial\?\.nationality \?\? DEFAULT_CANDIDATE_NATIONALITY/);
  assert.match(modal, /Tại Indonesia \/ Ngoài Nhật/);
  assert.match(modal, /shouldShowJapanResidenceFields\(/);
  assert.match(modal, /INDONESIA_POPULAR_SECTOR_CODES/);
  assert.match(modal, /validateCandidateForm\(/);
  assert.match(modal, /buildCandidatePayload\(/);
  assert.match(modal, /LOCATION_OPTIONS\.map\(/);
  // PIPELINE_STAGES already contains rejected/withdrawn — no duplicated hardcoded options.
  assert.doesNotMatch(modal, /<option value="rejected">/);
  assert.doesNotMatch(modal, /<option value="withdrawn">/);

  const panel = read("src/components/inbox/thread-extract-panel.tsx");
  assert.match(panel, /EXTRACT_NATIONALITIES = \[\s*"Indonesia",/);
  assert.match(panel, /Tại Indonesia \/ Ngoài Nhật/);
  assert.match(panel, /shouldShowJapanResidenceFields\(/);

  const detail = read("src/components/candidates/candidate-detail-client.tsx");
  assert.match(detail, /getLocationStatusLabel\(/);
  assert.match(detail, /getTokuteiSectorLabel\(/);

  const list = read("src/components/candidates/candidates-client.tsx");
  assert.match(list, /getTokuteiSectorNameVi\(/);
  assert.match(list, /getLocationStatusShortLabel\(/);
});
