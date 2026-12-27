export interface TokuteiSector {
  code: string;
  nameVi: string;
  nameJa: string;
}

/**
 * 16 Specified Skilled Worker (Tokutei Ginou / 特定技能) sectors.
 */
export const TOKUTEI_SECTORS: readonly TokuteiSector[] = [
  { code: "kaigo", nameVi: "Điều dưỡng (Kaigo)", nameJa: "介護" },
  { code: "building_cleaning", nameVi: "Vệ sinh tòa nhà", nameJa: "ビルクリーニング" },
  { code: "industrial_manufacturing", nameVi: "Sản xuất công nghiệp", nameJa: "工業製品製造業" },
  { code: "construction", nameVi: "Xây dựng", nameJa: "建設" },
  { code: "shipbuilding", nameVi: "Đóng tàu & Hàng hải", nameJa: "造船・舶用工業" },
  { code: "auto_repair", nameVi: "Bảo dưỡng ô tô", nameJa: "自動車整備" },
  { code: "aviation", nameVi: "Hàng không", nameJa: "航空" },
  { code: "accommodation", nameVi: "Khách sạn / Lưu trú", nameJa: "宿泊" },
  { code: "agriculture", nameVi: "Nông nghiệp", nameJa: "農業" },
  { code: "fishery", nameVi: "Ngư nghiệp", nameJa: "漁業" },
  { code: "food_beverage_manufacturing", nameVi: "Chế biến thực phẩm & Đồ uống", nameJa: "飲食料品製造業" },
  { code: "food_service", nameVi: "Nhà hàng / Ẩm thực", nameJa: "外食業" },
  { code: "road_transport", nameVi: "Vận tải đường bộ", nameJa: "自動車運送業" },
  { code: "railway", nameVi: "Đường sắt", nameJa: "鉄道" },
  { code: "forestry", nameVi: "Lâm nghiệp", nameJa: "林業" },
  { code: "wood_industry", nameVi: "Chế biến gỗ", nameJa: "木材産業" },
] as const;

export const JLPT_LEVELS = ["N1", "N2", "N3", "N4", "N5", "JFT-Basic", "NONE"] as const;
export type JlptLevel = (typeof JLPT_LEVELS)[number];

/**
 * Current recruitment scope: candidates are sourced from Indonesia for Japan
 * Tokutei Ginou roles. Existing records of other nationalities remain readable
 * and editable, while all new defaults target Indonesia.
 */
export const DEFAULT_CANDIDATE_NATIONALITY = "Indonesia" as const;

/**
 * Legacy `candidate_location_status` enum keys are kept for DB backward
 * compatibility. `vietnam` represents the candidate's home country / outside
 * Japan (now shown in UI as Indonesia).
 */
export const HOME_COUNTRY_LOCATION_STATUS = "vietnam" as const;

export const PIPELINE_STAGES = [
  { key: "sourcing", labelVi: "Thu thập hồ sơ", labelJa: "応募・集客" },
  { key: "screening", labelVi: "Sàng lọc AI", labelJa: "一次選考" },
  { key: "rirekisho", labelVi: "Chuẩn hóa Rirekisho", labelJa: "履歴書作成" },
  { key: "employer_review", labelVi: "Gửi doanh nghiệp", labelJa: "企業書類選考" },
  { key: "interview", labelVi: "Phỏng vấn", labelJa: "面接" },
  { key: "naitei", labelVi: "Trúng tuyển (Naitei)", labelJa: "内定" },
  { key: "coe_visa", labelVi: "Hồ sơ COE / Visa", labelJa: "在留資格手続" },
  { key: "onboarded", labelVi: "Nhập cảnh & Hỗ trợ", labelJa: "入社・支援開始" },
  { key: "rejected", labelVi: "Từ chối / Không đạt", labelJa: "不採用" },
  { key: "withdrawn", labelVi: "Rút hồ sơ", labelJa: "辞退" },
] as const;

export type PipelineStageKey = (typeof PIPELINE_STAGES)[number]["key"];

export const GENDER_REQUIREMENTS = [
  { value: "any", labelVi: "Nam / Nữ (Cả 2)" },
  { value: "male", labelVi: "Nam" },
  { value: "female", labelVi: "Nữ" },
] as const;

export type GenderRequirement = (typeof GENDER_REQUIREMENTS)[number]["value"];

export interface JapanPrefecture {
  name: string;
  nameJa: string;
  region: string;
}

/**
 * All 47 prefectures of Japan in standard JIS X 0401 order (01 Hokkaido -> 47 Okinawa).
 */
export const JAPAN_PREFECTURES: readonly JapanPrefecture[] = [
  // Hokkaido & Tohoku (7)
  { name: "Hokkaido", nameJa: "北海道", region: "Hokkaido & Tohoku" },
  { name: "Aomori", nameJa: "青森県", region: "Hokkaido & Tohoku" },
  { name: "Iwate", nameJa: "岩手県", region: "Hokkaido & Tohoku" },
  { name: "Miyagi", nameJa: "宮城県", region: "Hokkaido & Tohoku" },
  { name: "Akita", nameJa: "秋田県", region: "Hokkaido & Tohoku" },
  { name: "Yamagata", nameJa: "山形県", region: "Hokkaido & Tohoku" },
  { name: "Fukushima", nameJa: "福島県", region: "Hokkaido & Tohoku" },
  // Kanto (7)
  { name: "Ibaraki", nameJa: "茨城県", region: "Kanto" },
  { name: "Tochigi", nameJa: "栃木県", region: "Kanto" },
  { name: "Gunma", nameJa: "群馬県", region: "Kanto" },
  { name: "Saitama", nameJa: "埼玉県", region: "Kanto" },
  { name: "Chiba", nameJa: "千葉県", region: "Kanto" },
  { name: "Tokyo", nameJa: "東京都", region: "Kanto" },
  { name: "Kanagawa", nameJa: "神奈川県", region: "Kanto" },
  // Chubu (9)
  { name: "Niigata", nameJa: "新潟県", region: "Chubu" },
  { name: "Toyama", nameJa: "富山県", region: "Chubu" },
  { name: "Ishikawa", nameJa: "石川県", region: "Chubu" },
  { name: "Fukui", nameJa: "福井県", region: "Chubu" },
  { name: "Yamanashi", nameJa: "山梨県", region: "Chubu" },
  { name: "Nagano", nameJa: "長野県", region: "Chubu" },
  { name: "Gifu", nameJa: "岐阜県", region: "Chubu" },
  { name: "Shizuoka", nameJa: "静岡県", region: "Chubu" },
  { name: "Aichi", nameJa: "愛知県", region: "Chubu" },
  // Kansai (7)
  { name: "Mie", nameJa: "三重県", region: "Kansai" },
  { name: "Shiga", nameJa: "滋賀県", region: "Kansai" },
  { name: "Kyoto", nameJa: "京都府", region: "Kansai" },
  { name: "Osaka", nameJa: "大阪府", region: "Kansai" },
  { name: "Hyogo", nameJa: "兵庫県", region: "Kansai" },
  { name: "Nara", nameJa: "奈良県", region: "Kansai" },
  { name: "Wakayama", nameJa: "和歌山県", region: "Kansai" },
  // Chugoku (5)
  { name: "Tottori", nameJa: "鳥取県", region: "Chugoku" },
  { name: "Shimane", nameJa: "島根県", region: "Chugoku" },
  { name: "Okayama", nameJa: "岡山県", region: "Chugoku" },
  { name: "Hiroshima", nameJa: "広島県", region: "Chugoku" },
  { name: "Yamaguchi", nameJa: "山口県", region: "Chugoku" },
  // Shikoku (4)
  { name: "Tokushima", nameJa: "徳島県", region: "Shikoku" },
  { name: "Kagawa", nameJa: "香川県", region: "Shikoku" },
  { name: "Ehime", nameJa: "愛媛県", region: "Shikoku" },
  { name: "Kochi", nameJa: "高知県", region: "Shikoku" },
  // Kyushu & Okinawa (8)
  { name: "Fukuoka", nameJa: "福岡県", region: "Kyushu & Okinawa" },
  { name: "Saga", nameJa: "佐賀県", region: "Kyushu & Okinawa" },
  { name: "Nagasaki", nameJa: "長崎県", region: "Kyushu & Okinawa" },
  { name: "Kumamoto", nameJa: "熊本県", region: "Kyushu & Okinawa" },
  { name: "Oita", nameJa: "大分県", region: "Kyushu & Okinawa" },
  { name: "Miyazaki", nameJa: "宮崎県", region: "Kyushu & Okinawa" },
  { name: "Kagoshima", nameJa: "鹿児島県", region: "Kyushu & Okinawa" },
  { name: "Okinawa", nameJa: "沖縄県", region: "Kyushu & Okinawa" },
] as const;

/**
 * Candidate location options shown in UI. The legacy DB enum key `vietnam`
 * is intentionally kept (see `HOME_COUNTRY_LOCATION_STATUS`) and rendered as
 * Indonesia because current recruitment scope is Indonesia.
 */
export const CANDIDATE_LOCATION_OPTIONS = [
  {
    value: HOME_COUNTRY_LOCATION_STATUS,
    label: "Tại Indonesia / Ngoài Nhật (chưa sang Nhật)",
    shortLabel: "Tại Indonesia (chưa sang Nhật)",
    inJapan: false,
  },
  {
    value: "japan_tts",
    label: "Tại Nhật — Thực tập sinh (TTS)",
    shortLabel: "Tại Nhật (TTS)",
    inJapan: true,
  },
  {
    value: "japan_student",
    label: "Tại Nhật — Du học sinh",
    shortLabel: "Tại Nhật (Du học sinh)",
    inJapan: true,
  },
  {
    value: "japan_tokutei",
    label: "Tại Nhật — Đang là Tokutei",
    shortLabel: "Tại Nhật (Tokutei)",
    inJapan: true,
  },
  {
    value: "other",
    label: "Khác (chưa xác định nơi ở)",
    shortLabel: "Khác",
    inJapan: false,
  },
] as const;

export type CandidateLocationStatus =
  (typeof CANDIDATE_LOCATION_OPTIONS)[number]["value"];

export function getLocationStatusLabel(value: string | null | undefined): string {
  const found = CANDIDATE_LOCATION_OPTIONS.find((opt) => opt.value === value);
  if (found) return found.label;
  return value?.trim() ? value : "—";
}

export function getLocationStatusShortLabel(
  value: string | null | undefined
): string {
  const found = CANDIDATE_LOCATION_OPTIONS.find((opt) => opt.value === value);
  if (found) return found.shortLabel;
  return value?.trim() ? value : "—";
}

/**
 * Only candidates currently in Japan (TTS / du học sinh / Tokutei) need
 * prefecture, visa type and visa expiry fields. Candidates still in Indonesia
 * don't have them yet. Legacy `other` keeps fields visible (optional).
 */
export function shouldShowJapanResidenceFields(
  locationStatus: string | null | undefined
): boolean {
  return locationStatus !== HOME_COUNTRY_LOCATION_STATUS;
}

export function isJapanResidenceLocation(
  value: string | null | undefined
): boolean {
  return (
    value === "japan_tts" ||
    value === "japan_student" ||
    value === "japan_tokutei"
  );
}

export const PENDING_SECTOR_CODE = "pending_classification" as const;

/**
 * Sectors commonly recruited from Indonesia — surfaced as quick-pick chips
 * in the candidate form to speed up manual entry.
 */
export const INDONESIA_POPULAR_SECTOR_CODES = [
  "kaigo",
  "food_service",
  "food_beverage_manufacturing",
  "construction",
  "agriculture",
  "accommodation",
] as const;

const TOKUTEI_SECTOR_ALIASES: Readonly<Record<string, string>> = {
  industrial_products: "industrial_manufacturing",
  auto_maintenance: "auto_repair",
  fisheries: "fishery",
  food_manufacturing: "food_beverage_manufacturing",
};

export function normalizeTokuteiSectorCode(
  raw: string | null | undefined
): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  if (trimmed === PENDING_SECTOR_CODE) return trimmed;
  const directAlias = TOKUTEI_SECTOR_ALIASES[trimmed];
  if (directAlias) return directAlias;
  if (TOKUTEI_SECTORS.some((s) => s.code === trimmed)) return trimmed;
  // Tolerate legacy/AI variants like "food-beverage-manufacturing" or
  // "Food Service" and resolve them to the canonical sector code.
  const slug = trimmed.toLowerCase().replace(/[\s\-]+/g, "_");
  if (slug === PENDING_SECTOR_CODE) return slug;
  const slugAlias = TOKUTEI_SECTOR_ALIASES[slug];
  if (slugAlias) return slugAlias;
  if (TOKUTEI_SECTORS.some((s) => s.code === slug)) return slug;
  return trimmed;
}

export function getTokuteiSectorNameVi(code: string | null | undefined): string {
  const normalized = normalizeTokuteiSectorCode(code);
  if (!normalized) return "—";
  if (normalized === PENDING_SECTOR_CODE) return "Chờ phân loại ngành";
  const found = TOKUTEI_SECTORS.find((s) => s.code === normalized);
  return found ? found.nameVi : normalized;
}

export function getTokuteiSectorLabel(code: string | null | undefined): string {
  const normalized = normalizeTokuteiSectorCode(code);
  if (!normalized) return "—";
  if (normalized === PENDING_SECTOR_CODE) return "Chờ phân loại ngành";
  const found = TOKUTEI_SECTORS.find((s) => s.code === normalized);
  return found ? `${found.nameVi} (${found.nameJa})` : normalized;
}

export const JLPT_LEVEL_LABELS: Readonly<Record<string, string>> = {
  N1: "N1 — Thành thạo",
  N2: "N2 — Khá",
  N3: "N3 — Trung cấp",
  N4: "N4 — Tối thiểu Tokutei",
  N5: "N5 — Sơ cấp",
  "JFT-Basic": "JFT-Basic — Tương đương N4",
  NONE: "Chưa có chứng chỉ",
};

export function getJlptLabel(level: string | null | undefined): string {
  if (!level || level === "NONE") return "Chưa có chứng chỉ";
  return JLPT_LEVEL_LABELS[level] ?? level;
}

export function getJlptShortLabel(level: string | null | undefined): string {
  if (!level || level === "NONE") return "Chưa có";
  return level;
}

export function isTokuteiLanguageQualified(
  level: string | null | undefined
): boolean {
  return ["N1", "N2", "N3", "N4", "JFT-Basic"].includes(level ?? "");
}

export function getGenderLabel(gender: string | null | undefined): string {
  if (gender === "male") return "Nam";
  if (gender === "female") return "Nữ";
  if (gender === "other") return "Khác";
  return gender?.trim() ? gender : "—";
}

export function getPipelineStageLabel(stage: string | null | undefined): string {
  const found = PIPELINE_STAGES.find((s) => s.key === stage);
  return found ? `${found.labelVi} (${found.labelJa})` : stage || "—";
}

/**
 * Channel labels for contact history / source channel. Accepts both canonical
 * omnichannel codes (`whatsapp`, `messenger`, `instagram`, `zalo_oa`, ...) and
 * legacy `conversations.channel` keys (`facebook`, `phone`, `internal`, ...).
 */
export const CONTACT_CHANNEL_LABELS_VI: Readonly<Record<string, string>> = {
  whatsapp: "WhatsApp",
  messenger: "Messenger",
  facebook: "Messenger",
  instagram: "Instagram",
  phone: "Điện thoại",
  zalo: "Zalo",
  zalo_oa: "Zalo OA",
  line: "LINE",
  email: "Email",
  internal: "Nội bộ",
  ai_copilot: "AI Copilot",
  website_chat: "Website",
  manual: "Nhập thủ công",
  n8n: "Tự động (n8n)",
  other: "Khác",
};

export function getContactChannelLabel(
  channel: string | null | undefined
): string {
  const key = (channel ?? "").trim().toLowerCase();
  if (!key) return "—";
  return CONTACT_CHANNEL_LABELS_VI[key] ?? channel!.trim();
}

export const DOCUMENT_TYPE_LABELS_VI: Readonly<Record<string, string>> = {
  cv: "CV",
  rirekisho: "Sơ yếu lý lịch (Rirekisho)",
  passport: "Hộ chiếu",
  zairyu_card: "Thẻ cư trú (Zairyu Card)",
  jlpt_certificate: "Chứng chỉ JLPT",
  tokutei_certificate: "Chứng chỉ kỹ năng Tokutei",
  coe_application: "Hồ sơ COE",
  employment_contract: "Hợp đồng lao động",
  other: "Khác",
};

export function getDocumentTypeLabel(
  docType: string | null | undefined
): string {
  const key = (docType ?? "").trim().toLowerCase();
  if (!key) return "—";
  return DOCUMENT_TYPE_LABELS_VI[key] ?? docType!.trim();
}

export const APPROVAL_TYPE_LABELS_VI: Readonly<Record<string, string>> = {
  rirekisho_release: "Gửi Rirekisho",
  employer_submission: "Gửi doanh nghiệp",
  naitei_offer: "Đề nghị Naitei",
  coe_submission: "Nộp hồ sơ COE",
  candidate_deletion: "Xóa hồ sơ ứng viên",
  ai_override: "Duyệt nội dung AI",
  outbound_reply: "Gửi tin nhắn tư vấn",
  profile_update: "Cập nhật hồ sơ",
  followup_reminder: "Nhắc chăm sóc",
};

export function getApprovalTypeLabel(
  approvalType: string | null | undefined
): string {
  const key = (approvalType ?? "").trim().toLowerCase();
  if (!key) return "—";
  return APPROVAL_TYPE_LABELS_VI[key] ?? approvalType!.trim();
}

export const ACTIVITY_TYPE_LABELS_VI: Readonly<Record<string, string>> = {
  note: "Ghi chú",
  call: "Cuộc gọi",
  follow_up: "Lịch chăm sóc",
  interview: "Phỏng vấn",
  document_check: "Kiểm tra giấy tờ",
  stage_change: "Đổi trạng thái",
  ai_screening: "Sàng lọc AI",
  n8n_event: "Sự kiện tự động",
};

export function getActivityTypeLabel(
  activityType: string | null | undefined
): string {
  const key = (activityType ?? "").trim().toLowerCase();
  if (!key) return "—";
  return ACTIVITY_TYPE_LABELS_VI[key] ?? activityType!.trim();
}

/**
 * Normalizes common Indonesian phone formats to E.164 (`+62...`):
 * `0812-3456-7890`, `62812...`, `812...` -> `+62812...`.
 * Non-Indonesian numbers (e.g. `+84...`, `+81...`) are returned unchanged.
 */
export function normalizeIndonesianPhone(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const compact = trimmed.replace(/[\s().-]/g, "");
  if (!/^\+?\d+$/.test(compact)) return trimmed;
  if (compact.startsWith("+62")) {
    const rest = compact.slice(3);
    return rest ? `+62${rest}` : trimmed;
  }
  if (compact.startsWith("62") && compact.length >= 10) {
    return `+62${compact.slice(2)}`;
  }
  if (compact.startsWith("08")) {
    return `+62${compact.slice(1)}`;
  }
  // Common shorthand: "81234567890" (Indonesian mobile without leading 0).
  if (compact.startsWith("8") && compact.length >= 9 && compact.length <= 13) {
    return `+62${compact}`;
  }
  return trimmed;
}

export function isLikelyIndonesianPhone(raw: string): boolean {
  if (!raw.trim()) return false;
  const normalized = normalizeIndonesianPhone(raw);
  return /^\+62\d{7,13}$/.test(normalized);
}

export function isValidDateOnly(value: string): boolean {
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const parts = trimmed.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    !Number.isNaN(date.getTime()) &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function toLocalDateOnly(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function calculateAgeYears(
  dateOfBirth: string | null | undefined,
  today: Date = new Date()
): number | null {
  const value = (dateOfBirth ?? "").trim();
  if (!isValidDateOnly(value)) return null;
  const parts = value.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  let age = today.getFullYear() - year;
  const monthDiff = today.getMonth() + 1 - month;
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < day)) {
    age -= 1;
  }
  return age;
}
