import {
  DEFAULT_CANDIDATE_NATIONALITY,
  JAPAN_PREFECTURES,
  JLPT_LEVELS,
  TOKUTEI_SECTORS,
} from "../../lib/utils/tokutei.ts";

export interface ExtractedCandidateFields {
  full_name?: string | null;
  full_name_kana?: string | null;
  phone?: string | null;
  email?: string | null;
  date_of_birth?: string | null; // YYYY-MM-DD
  gender?: "male" | "female" | "other" | null;
  nationality?: string | null;
  jlpt_level?: "N1" | "N2" | "N3" | "N4" | "N5" | "JFT-Basic" | "NONE" | null;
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
  visa_expires_at?: string | null; // YYYY-MM-DD
  notes_summary?: string | null;
}

export interface CandidateExtractionResult {
  fields: ExtractedCandidateFields;
  confidence: "high" | "medium" | "low";
  source: "ai" | "deterministic";
  model: string;
  detectedCount: number;
  evidence: string[];
}

export interface ExtractionMessageInput {
  direction?: string;
  sender_name?: string | null;
  content: string;
}

export interface ExtractionHints {
  senderPhone?: string | null;
  senderName?: string | null;
  language?: string | null;
}

const VALID_GENDERS = new Set(["male", "female", "other"] as const);
const VALID_LOCATIONS = new Set([
  "vietnam",
  "japan_tts",
  "japan_student",
  "japan_tokutei",
  "other",
] as const);
const VALID_JLPT = new Set<string>(JLPT_LEVELS);
const VALID_SECTOR_CODES = new Set<string>(TOKUTEI_SECTORS.map((s) => s.code));

const SECTOR_ALIAS_MAP: Record<string, string> = {
  kaigo: "kaigo",
  nursing_care: "kaigo",
  caregiver: "kaigo",
  building_cleaning: "building_cleaning",
  cleaning: "building_cleaning",
  industrial_manufacturing: "industrial_manufacturing",
  industrial_products: "industrial_manufacturing",
  manufacturing: "industrial_manufacturing",
  machinery: "industrial_manufacturing",
  construction: "construction",
  shipbuilding: "shipbuilding",
  marine: "shipbuilding",
  auto_repair: "auto_repair",
  auto_maintenance: "auto_repair",
  automotive: "auto_repair",
  aviation: "aviation",
  accommodation: "accommodation",
  hospitality: "accommodation",
  hotel: "accommodation",
  agriculture: "agriculture",
  farming: "agriculture",
  fishery: "fishery",
  fisheries: "fishery",
  aquaculture: "fishery",
  food_beverage_manufacturing: "food_beverage_manufacturing",
  food_manufacturing: "food_beverage_manufacturing",
  food_processing: "food_beverage_manufacturing",
  food_service: "food_service",
  restaurant: "food_service",
  gaishoku: "food_service",
  road_transport: "road_transport",
  transport: "road_transport",
  railway: "railway",
  forestry: "forestry",
  wood_industry: "wood_industry",
  wood: "wood_industry",
};

const GENERIC_PLACEHOLDER_NAME_PATTERNS: readonly RegExp[] = [
  /^ứng\s*viên(\s*(mới|hộp\s*thư|từ\s*tin\s*nhắn|tiềm\s*năng|website|zalo|whatsapp|facebook))?$/iu,
  /^whatsapp(\s*(candidate|user|lead|contact))?$/iu,
  /^website\s*(visitor|candidate|user|chat)$/iu,
  /^(fb|ig|facebook|instagram|zalo|line|telegram)\s*(user|candidate|khách)?(\s*[\d_-]+)?$/iu,
  /^(candidate|unknown|anonymous|guest|visitor|user|admin|system|tư\s*vấn\s*viên|nhân\s*viên|khách(\s*hàng)?)(\s*[\d_-]+)?$/iu,
  /^waweb:/iu,
];

export function isPlaceholderFullName(value: unknown): boolean {
  if (typeof value !== "string") return true;
  const trimmed = value.trim();
  if (trimmed.length < 2) return true;
  if (trimmed.includes("@")) return true;
  if (/^[+\d\s()._-]+$/.test(trimmed)) return true;
  return GENERIC_PLACEHOLDER_NAME_PATTERNS.some((re) => re.test(trimmed));
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (year < 1940 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function formatIsoDate(year: number, month: number, day: number): string | null {
  if (!isValidCalendarDate(year, month, day)) return null;
  const yyyy = String(year).padStart(4, "0");
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  januari: 1,
  feb: 2,
  february: 2,
  februari: 2,
  pebruari: 2,
  mar: 3,
  march: 3,
  maret: 3,
  apr: 4,
  april: 4,
  may: 5,
  mei: 5,
  jun: 6,
  june: 6,
  juni: 6,
  jul: 7,
  july: 7,
  juli: 7,
  aug: 8,
  august: 8,
  agustus: 8,
  agu: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  okt: 10,
  oktober: 10,
  nov: 11,
  november: 11,
  nopember: 11,
  dec: 12,
  december: 12,
  des: 12,
  desember: 12,
};

function parseFlexibleDateInFragment(
  fragment: string,
  minYear: number,
  maxYear: number
): string | null {
  // 1. YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
  const ymdRe = /\b(19\d{2}|20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g;
  let m: RegExpExecArray | null;
  while ((m = ymdRe.exec(fragment)) !== null) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (year >= minYear && year <= maxYear) {
      const iso = formatIsoDate(year, month, day);
      if (iso) return iso;
    }
  }

  // 2. Japanese YYYY年M月D日
  const jpRe = /(19\d{2}|20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/g;
  while ((m = jpRe.exec(fragment)) !== null) {
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (year >= minYear && year <= maxYear) {
      const iso = formatIsoDate(year, month, day);
      if (iso) return iso;
    }
  }

  // 3. DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmyRe = /\b(\d{1,2})[-/.](\d{1,2})[-/.](19\d{2}|20\d{2})\b/g;
  while ((m = dmyRe.exec(fragment)) !== null) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    const year = Number(m[3]);
    if (year >= minYear && year <= maxYear) {
      const iso = formatIsoDate(year, month, day);
      if (iso) return iso;
    }
  }

  // 4. Vietnamese "ngày DD tháng MM năm YYYY"
  const viRe =
    /(\d{1,2})\s+tháng\s+(\d{1,2})\s+(?:năm\s+)?(19\d{2}|20\d{2})/giu;
  while ((m = viRe.exec(fragment)) !== null) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    const year = Number(m[3]);
    if (year >= minYear && year <= maxYear) {
      const iso = formatIsoDate(year, month, day);
      if (iso) return iso;
    }
  }

  // 5. Indonesian / English "15 Mei 2001" or "May 15, 2001"
  const dMonthYRe = /\b(\d{1,2})\s+([A-Za-z]{3,10})\s+(19\d{2}|20\d{2})\b/g;
  while ((m = dMonthYRe.exec(fragment)) !== null) {
    const day = Number(m[1]);
    const monthKey = (m[2] ?? "").toLowerCase();
    const month = MONTH_NAME_MAP[monthKey];
    const year = Number(m[3]);
    if (month && year >= minYear && year <= maxYear) {
      const iso = formatIsoDate(year, month, day);
      if (iso) return iso;
    }
  }

  const monthDYRe = /\b([A-Za-z]{3,10})\s+(\d{1,2}),?\s+(19\d{2}|20\d{2})\b/g;
  while ((m = monthDYRe.exec(fragment)) !== null) {
    const monthKey = (m[1] ?? "").toLowerCase();
    const month = MONTH_NAME_MAP[monthKey];
    const day = Number(m[2]);
    const year = Number(m[3]);
    if (month && year >= minYear && year <= maxYear) {
      const iso = formatIsoDate(year, month, day);
      if (iso) return iso;
    }
  }

  return null;
}

/**
 * Extracts and normalizes a phone number from a raw string or WhatsApp JID hint
 * (e.g. `84901234567@s.whatsapp.net` or `waweb:6281234567890@s.whatsapp.net` -> `+84901234567`).
 */
export function extractPhoneFromHint(rawHint?: string | null): string | null {
  if (typeof rawHint !== "string") return null;
  let cleaned = rawHint.trim();
  if (!cleaned) return null;

  if (cleaned.toLowerCase().startsWith("waweb:")) {
    cleaned = cleaned.slice("waweb:".length).trim();
  }

  // Reject non-phone WhatsApp domains (@lid is anonymous linked-device ID, @g.us is group)
  if (cleaned.includes("@")) {
    const jidMatch = /^(\+?\d{7,15})@(s\.whatsapp\.net|c\.us)$/i.exec(cleaned);
    if (!jidMatch?.[1]) return null;
    const digits = jidMatch[1].replace(/^\+/, "");
    return `+${digits}`;
  }

  return normalizePhoneNumber(cleaned, true);
}

function normalizePhoneNumber(raw: string, allowBareIntl = false): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const hasPlus = trimmed.startsWith("+");
  const digitsOnly = trimmed.replace(/\D/g, "");
  if (digitsOnly.length < 8 || digitsOnly.length > 15) return null;

  if (hasPlus) {
    const normalized = `+${digitsOnly}`;
    return normalized.length >= 9 && normalized.length <= 16 ? normalized : null;
  }

  if (digitsOnly.startsWith("0")) {
    return digitsOnly.length >= 9 && digitsOnly.length <= 13 ? digitsOnly : null;
  }

  // Common APAC international dialing prefixes without '+' (VN 84, ID 62, JP 81, PH 63, MM 95, NP 977)
  if (
    allowBareIntl &&
    /^(?:84[35789]\d{8}|628\d{7,11}|81[789]0\d{8}|639\d{9}|959\d{7,9}|9779\d{9})$/.test(
      digitsOnly
    )
  ) {
    return `+${digitsOnly}`;
  }

  if (
    /^(?:84[35789]\d{8}|628\d{7,11}|81[789]0\d{8})$/.test(digitsOnly)
  ) {
    return `+${digitsOnly}`;
  }

  return null;
}

function detectPhoneInText(text: string): string | null {
  const patterns: readonly RegExp[] = [
    // Vietnam (+84 / 03,05,07,08,09)
    /(?:^|[^\d+])((?:\+84|0)[35789](?:[\s.-]?\d){8})(?=$|\D)/g,
    // Indonesia (+62 / 08...)
    /(?:^|[^\d+])((?:\+62|62|0)8(?:[\s.-]?\d){7,11})(?=$|\D)/g,
    // Japan mobile (+81 70/80/90 or 070/080/090)
    /(?:^|[^\d+])((?:\+81[\s.-]?[789]0|0[789]0)[\s.-]?\d{4}[\s.-]?\d{4})(?=$|\D)/g,
    // Labeled phone in VI/ID/JA/EN
    /(?:sđt|sdt|số\s*điện\s*thoại|điện\s*thoại|phone|tel|wa|whatsapp|zalo|no\.?\s*hp|nomor\s*(?:hp|wa|telepon)|電話(?:番号)?|携帯(?:番号)?)\s*[:：=-]?\s*(\+?\d[\d\s().-]{6,20}\d)/giu,
    // General international E.164 with '+'
    /(?:^|[^\w+])(\+\d{1,3}(?:[\s.-]?\d{2,4}){2,4})(?=$|\D)/g,
  ];

  for (const re of patterns) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const candidate = match[1];
      if (!candidate) continue;
      // Guard against YYYY-MM-DD dates
      if (/^(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(candidate.trim())) {
        continue;
      }
      const normalized = normalizePhoneNumber(candidate, true);
      if (normalized && normalized.length >= 6 && normalized.length <= 30) {
        return normalized;
      }
    }
  }

  return null;
}

function detectEmailInText(text: string): string | null {
  const re = /\b([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24})\b/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    const email = (match[1] ?? "").toLowerCase();
    if (!email) continue;
    if (
      email.endsWith("@s.whatsapp.net") ||
      email.endsWith("@c.us") ||
      email.endsWith("@g.us") ||
      email.endsWith("@lid")
    ) {
      continue;
    }
    return email;
  }
  return null;
}

function detectDateOfBirth(text: string): string | null {
  const dobKeywordRe =
    /(?:sinh\s*ngày|ngày\s*sinh|ngay\s*sinh|date\s*of\s*birth|born\s*on|(?:^|[^\p{L}\p{N}])(?:sn|dob)(?=$|[^\p{L}\p{N}])|tanggal\s*lahir|tgl\.?\s*lahir|lahir\s*(?:tanggal|pada)?|生年月日|誕生日)\s*[:：=-]?\s*([^\n;|]{4,45})/giu;

  let match: RegExpExecArray | null;
  while ((match = dobKeywordRe.exec(text)) !== null) {
    const fragment = match[1] ?? "";
    const parsed = parseFlexibleDateInFragment(fragment, 1955, 2012);
    if (parsed) return parsed;
  }

  // Japanese suffix pattern: 1999年5月12日生まれ
  const jpBornSuffix =
    /((?:19\d{2}|20\d{2})\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日)\s*生まれ/gu.exec(
      text
    );
  if (jpBornSuffix?.[1]) {
    const parsed = parseFlexibleDateInFragment(jpBornSuffix[1], 1955, 2012);
    if (parsed) return parsed;
  }

  return null;
}

function detectVisaInfo(text: string): {
  visa_expires_at: string | null;
  visa_type: string | null;
} {
  let visa_expires_at: string | null = null;
  const expiryRe =
    /(?:hạn\s*visa|visa\s*hết\s*hạn|hết\s*hạn\s*visa|visa\s*đến|masa\s*berlaku\s*visa|visa\s*(?:habis|sampai)|visa\s*expir(?:es?|y)(?:\s*(?:at|on))?|在留期限|ビザ(?:の)?(?:有効)?期限)\s*[:：は=-]?\s*([^\n;|]{4,45})/giu;

  let match: RegExpExecArray | null;
  while ((match = expiryRe.exec(text)) !== null) {
    const parsed = parseFlexibleDateInFragment(match[1] ?? "", 2020, 2040);
    if (parsed) {
      visa_expires_at = parsed;
      break;
    }
  }

  let visa_type: string | null = null;
  if (/特定技能\s*2\s*号|tokutei\s*(?:ginou\s*)?(?:số\s*|loại\s*)?2\b/iu.test(text)) {
    visa_type = "Tokutei Ginou 2";
  } else if (
    /特定技能\s*1\s*号|visa\s*tokutei|特定技能ビザ|tokutei\s*ginou\s*1/iu.test(text)
  ) {
    visa_type = "Tokutei Ginou 1";
  } else if (/技能実習(?:ビザ)?|visa\s*(?:tts|thực\s*tập\s*sinh)/iu.test(text)) {
    visa_type = "Ginou Jisshu";
  } else if (/留学ビザ|visa\s*du\s*học/iu.test(text)) {
    visa_type = "Ryugaku";
  }

  return { visa_expires_at, visa_type };
}

function detectGender(text: string): "male" | "female" | "other" | null {
  // Mask geographic phrases containing "nam" so "Việt Nam" / "miền Nam" never false-triggers male
  const masked = text.replace(
    /(?:việt\s*nam|viet\s*nam|miền\s*nam|nam\s*định|hà\s*nam|quảng\s*nam|nam\s*đàn|nam\s*từ\s*liêm|nam\s*sách|năm\s*nay|sinh\s*năm|\d+\s*năm)/giu,
    " "
  );

  // Explicit labeled gender first
  if (
    /(?:giới\s*tính|gt|jenis\s*kelamin|kelamin|gender|sex|性別)\s*[:：=-]?\s*(?:nữ|female|wanita|perempuan|cewek|女性|女(?=$|[^\p{L}]))/iu.test(
      masked
    )
  ) {
    return "female";
  }
  if (
    /(?:giới\s*tính|gt|jenis\s*kelamin|kelamin|gender|sex|性別)\s*[:：=-]?\s*(?:nam|male|pria|laki[\s-]*laki|cowok|男性|男(?=$|[^\p{L}]))/iu.test(
      masked
    )
  ) {
    return "male";
  }

  // Natural self-identification across VI / ID / JA / EN
  const femalePatterns: readonly RegExp[] = [
    /(?:^|[^\p{L}\p{N}])(?:em|mình|tôi|cháu)\s+là\s+nữ(?=$|[^\p{L}\p{N}])/iu,
    /(?:^|[\s,.;:()/|-])nữ(?=$|[\s,.;:()?!/-])/iu,
    /(?:^|[^\p{L}\p{N}])(?:wanita|perempuan|cewek)(?=$|[^\p{L}\p{N}])/iu,
    /女性|女子/u,
    /(?:^|[^\p{L}\p{N}])female(?=$|[^\p{L}\p{N}])/iu,
  ];
  for (const re of femalePatterns) {
    if (re.test(masked)) return "female";
  }

  const malePatterns: readonly RegExp[] = [
    /(?:^|[^\p{L}\p{N}])(?:em|mình|tôi|cháu)\s+là\s+nam(?=$|[^\p{L}\p{N}])/iu,
    /(?:^|[,\n;|/])\s*nam\s*(?=$|[,\n;|/.])/iu,
    /(?:^|[^\p{L}\p{N}])(?:pria|laki[\s-]*laki|cowok)(?=$|[^\p{L}\p{N}])/iu,
    /男性|男子/u,
    /(?:^|[^\p{L}\p{N}])male(?=$|[^\p{L}\p{N}])/iu,
  ];
  for (const re of malePatterns) {
    if (re.test(masked)) return "male";
  }

  return null;
}

function detectNationality(
  text: string,
  phone: string | null,
  hints?: ExtractionHints
): string | null {
  // Explicit nationality statements
  if (
    /(?:quốc\s*tịch|kewarganegaraan|warga\s*negara|nationality|国籍)\s*[:：=-]?\s*(?:indonesia|indonesian|wni|インドネシア)/iu.test(
      text
    ) ||
    /(?:^|[^\p{L}])(?:orang\s+indonesia|asal\s+indonesia|dari\s+indonesia|wni|インドネシア出身|インドネシア人)(?=$|[^\p{L}])/iu.test(
      text
    ) ||
    /(?:^|[^\p{L}])indonesia(?:n)?(?=$|[^\p{L}])/iu.test(text)
  ) {
    return "Indonesia";
  }

  if (
    /(?:quốc\s*tịch|nationality|国籍)\s*[:：=-]?\s*(?:việt\s*nam|vietnam|vietnamese|ベトナム)/iu.test(
      text
    ) ||
    /(?:người\s+việt(?:\s*nam)?|quê\s+(?:ở\s+)?việt\s*nam|ベトナム出身|ベトナム人|vietnamese)/iu.test(
      text
    )
  ) {
    return "Vietnam";
  }

  if (/philippines|filipino|filipina|フィリピン(?:人|出身)?/iu.test(text)) {
    return "Philippines";
  }
  if (/myanmar|burmese|ミャンマー(?:人|出身)?/iu.test(text)) {
    return "Myanmar";
  }
  if (/nepal|nepali|nepalese|ネパール(?:人|出身)?/iu.test(text)) {
    return "Nepal";
  }
  if (
    /(?:quốc\s*tịch|nationality|国籍)\s*[:：=-]?\s*(?:nhật(?:\s*bản)?|japan|japanese|日本)/iu.test(
      text
    ) ||
    /日本人です/u.test(text)
  ) {
    return "Japan";
  }

  // Country mention "Việt Nam" / "Vietnam" + inference from phone / language
  if (/(?:^|[^\p{L}])(?:việt\s*nam|vietnam)(?=$|[^\p{L}])/iu.test(text)) {
    return "Vietnam";
  }

  if (phone) {
    if (phone.startsWith("+62") || /^08\d{8,11}$/.test(phone)) {
      if (
        hints?.language === "id" ||
        /(?:^|[^\p{L}])(?:saya|nama|lahir|sudah|lulus|kak)(?=$|[^\p{L}])/iu.test(text)
      ) {
        return "Indonesia";
      }
      if (phone.startsWith("+62")) return "Indonesia";
    }
    if (phone.startsWith("+84") || /^0[35789]\d{8}$/.test(phone)) {
      return "Vietnam";
    }
    if (phone.startsWith("+63")) return "Philippines";
    if (phone.startsWith("+95")) return "Myanmar";
    if (phone.startsWith("+977")) return "Nepal";
  }

  if (hints?.language === "id") return "Indonesia";
  if (
    /[ăâđêôơưàáạảãầấậẩẫằắặẳẵèéẹẻẽềếệểễìíịỉĩòóọỏõồốộổỗờớợởỡùúụủũừứựửữỳýỵỷỹ]/iu.test(
      text
    )
  ) {
    return "Vietnam";
  }

  return null;
}

function detectJlptLevel(
  text: string
): "N1" | "N2" | "N3" | "N4" | "N5" | "JFT-Basic" | "NONE" | null {
  const rankOrder = ["N1", "N2", "N3", "N4", "JFT-Basic", "N5"] as const;
  const found = new Set<string>();

  const nRe = /(?<![A-Za-z0-9])(?:JLPT\s*)?(N[1-5])(?![A-Za-z0-9])/giu;
  let m: RegExpExecArray | null;
  while ((m = nRe.exec(text)) !== null) {
    const level = (m[1] ?? "").toUpperCase();
    // Skip explicitly negated mentions like "chưa có N3" or "belum punya N3"
    const prefix = text.slice(Math.max(0, m.index - 22), m.index);
    if (/(?:chưa\s*(?:có|đỗ|đạt|thi)|belum\s*(?:punya|lulus|ada)|not\s+yet)/iu.test(prefix)) {
      continue;
    }
    found.add(level);
  }

  if (
    /(?<![A-Za-z0-9])(?:jft[\s-]*basic|a2\s*jft|jft\s*a2|jft)(?![A-Za-z0-9])|国際交流基金日本語基礎テスト/iu.test(
      text
    )
  ) {
    if (
      !/(?:chưa\s*(?:có|đỗ|đạt|thi)|belum\s*(?:punya|lulus|ada))\s*(?:bằng\s*|chứng\s*chỉ\s*)?jft/iu.test(
        text
      )
    ) {
      found.add("JFT-Basic");
    }
  }

  for (const lvl of rankOrder) {
    if (found.has(lvl)) return lvl;
  }

  if (
    /(?:chưa\s*biết\s*tiếng\s*nhật|chưa\s*có\s*bằng\s*tiếng\s*nhật|belum\s*bisa\s*bahasa\s*jepang|日本語(?:は)?まだ)/iu.test(
      text
    )
  ) {
    return "NONE";
  }

  return null;
}

const SECTOR_RULES: ReadonlyArray<{ code: string; regex: RegExp }> = [
  {
    code: "kaigo",
    regex:
      /điều\s*dưỡng|hộ\s*lý|chăm\s*sóc\s*người\s*(?:cao\s*tuổi|già)|(?<![\p{L}])kaigo(?![\p{L}])|perawat(?:\s*lansia)?|perawatan\s*lansia|(?<![\p{L}])lansia(?![\p{L}])|caregiver|nursing\s*care|elderly\s*care|介護/iu,
  },
  {
    code: "building_cleaning",
    regex:
      /vệ\s*sinh\s*tòa\s*nhà|tạp\s*vụ\s*tòa\s*nhà|pembersihan\s*gedung|cleaning\s*gedung|building\s*cleaning|(?<![\p{L}])cleaning(?![\p{L}])|ビルクリーニング/iu,
  },
  {
    code: "food_beverage_manufacturing",
    regex:
      /chế\s*biến\s*thực\s*phẩm|sản\s*xuất\s*thực\s*phẩm|thực\s*phẩm\s*(?:&\s*đồ\s*uống|đồ\s*uống)?|cơm\s*hộp|pengolahan\s*makanan|industri\s*makanan|pabrik\s*makanan|(?<![\p{L}])makanan(?![\p{L}])|food\s*(?:&\s*beverage\s*)?(?:manufacturing|processing)|飲食料品|食品製造|食品加工/iu,
  },
  {
    code: "food_service",
    regex:
      /nhà\s*hàng|ăn\s*uống|ẩm\s*thực|phục\s*vụ\s*bàn|quán\s*ăn|(?<![\p{L}])restoran(?![\p{L}])|rumah\s*makan|kuliner|(?<![\p{L}])gaishoku(?![\p{L}])|food\s*service|restaurant|外食/iu,
  },
  {
    code: "construction",
    regex:
      /xây\s*dựng|giàn\s*giáo|cốt\s*pha|cốt\s*thép|(?<![\p{L}])konstruksi(?![\p{L}])|(?<![\p{L}])construction(?![\p{L}])|建設/iu,
  },
  {
    code: "auto_repair",
    regex:
      /bảo\s*dưỡng\s*ô\s*tô|sửa\s*chữa\s*ô\s*tô|cơ\s*khí\s*ô\s*tô|(?<![\p{L}])otomotif(?![\p{L}])|bengkel\s*mobil|perawatan\s*mobil|auto\s*(?:repair|maintenance)|자동차|自動車整備/iu,
  },
  {
    code: "shipbuilding",
    regex:
      /đóng\s*tàu|hàng\s*hải|perkapalan|galangan\s*kapal|shipbuilding|造船|舶用/iu,
  },
  {
    code: "aviation",
    regex:
      /hàng\s*không|mặt\s*đất\s*sân\s*bay|sân\s*bay|penerbangan|bandara|aviation|ground\s*handling|航空/iu,
  },
  {
    code: "accommodation",
    regex:
      /khách\s*sạn|lưu\s*trú|lễ\s*tân\s*khách\s*sạn|perhotelan|akomodasi|(?<![\p{L}])hotel(?![\p{L}])|accommodation|hospitality|宿泊/iu,
  },
  {
    code: "agriculture",
    regex:
      /nông\s*nghiệp|trồng\s*trọt|chăn\s*nuôi|nông\s*trại|pertanian|peternakan|perkebunan|agriculture|farming|農業/iu,
  },
  {
    code: "fishery",
    regex:
      /ngư\s*nghiệp|thủy\s*sản|đánh\s*bắt\s*cá|nuôi\s*trồng\s*thủy\s*sản|perikanan|nelayan|fishery|fisheries|aquaculture|漁業/iu,
  },
  {
    code: "wood_industry",
    regex:
      /chế\s*biến\s*gỗ|ngành\s*gỗ|xưởng\s*gỗ|industri\s*kayu|pengolahan\s*kayu|wood\s*industry|木材産業|木材加工/iu,
  },
  {
    code: "forestry",
    regex: /lâm\s*nghiệp|trồng\s*rừng|kehutanan|forestry|林業/iu,
  },
  {
    code: "railway",
    regex: /đường\s*sắt|kereta\s*api|perkeretaapian|railway|鉄道/iu,
  },
  {
    code: "road_transport",
    regex:
      /vận\s*tải\s*đường\s*bộ|lái\s*xe\s*tải|transportasi\s*darat|road\s*transport|自動車運送/iu,
  },
  {
    code: "industrial_manufacturing",
    regex:
      /cơ\s*khí|chế\s*tạo|gia\s*công\s*kim\s*loại|sản\s*xuất\s*công\s*nghiệp|điện\s*tử|hàn\s*xì|tiện\s*phay|(?<![\p{L}])manufaktur(?![\p{L}])|pengolahan\s*logam|industri\s*mesin|industrial\s*(?:manufacturing|products)|工業製品|素形材|産業機械|電気・電子/iu,
  },
];

function detectTokuteiSector(text: string): string | null {
  for (const rule of SECTOR_RULES) {
    if (rule.regex.test(text)) {
      return rule.code;
    }
  }
  return null;
}

function detectTokuteiCertPassed(text: string): boolean | null {
  if (
    /(?:chưa\s*(?:có|đỗ|đậu|đạt|thi)|không\s*đỗ|belum\s*(?:lulus|punya|ada)|tidak\s*lulus)\s*(?:chứng\s*chỉ\s*|bằng\s*|kỳ\s*thi\s*|ujian\s*|sertifikat\s*)?(?:tokutei|đặc\s*định|skill\s*test|ssw)|特定技能(?:評価)?試験(?:は)?(?:未合格|不合格|未受験)/iu.test(
      text
    )
  ) {
    return false;
  }

  const passedPatterns: readonly RegExp[] = [
    /(?:đã\s*(?:có|đỗ|đậu|đạt)|có|đỗ|đậu|đạt)\s*(?:chứng\s*chỉ|bằng|giấy\s*chứng\s*nhận|kỳ\s*thi|bài\s*thi|thi)?\s*(?:kỹ\s*năng\s*)?(?:tokutei|đặc\s*định|ssw)/iu,
    /(?:chứng\s*chỉ|thi\s*kỹ\s*năng)\s*(?:tokutei|đặc\s*định|ssw)\s*(?:đã\s*(?:đỗ|đậu|đạt|có)|rồi)/iu,
    /(?:sudah\s+)?lulus\s+(?:ujian\s+)?(?:skill\s*test|tokutei|ssw|sertifikat\s+tokutei|ujian\s+keterampilan)/iu,
    /(?:sudah\s+)?(?:punya|memiliki|ada)\s+sertifikat\s+(?:tokutei|ssw|skill\s*test|keterampilan)/iu,
    /特定技能(?:1号|2号)?(?:評価|測定)?試験[^\n。、]{0,8}合格/u,
    /技能測定試験[^\n。、]{0,8}合格/u,
    /passed\s+(?:the\s+)?(?:tokutei|ssw|prometric|skill)\s+(?:exam|test|assessment)/iu,
  ];

  for (const re of passedPatterns) {
    if (re.test(text)) return true;
  }

  return null;
}

function detectPrefecture(text: string): string | null {
  for (const pref of JAPAN_PREFECTURES) {
    const kanjiFull = pref.nameJa;
    const kanjiStem =
      kanjiFull === "北海道" ? kanjiFull : kanjiFull.replace(/[都道府県]$/u, "");

    if (text.includes(kanjiFull) || (kanjiStem.length >= 2 && text.includes(kanjiStem))) {
      return pref.name;
    }

    if (pref.name === "Mie") {
      // Guard against Indonesian "mie ayam / mie goreng" or Vietnamese "mì"
      if (
        /(?:tỉnh\s+Mie|ở\s+Mie|tại\s+Mie|di\s+Mie|Mie[-\s]*ken|Mie\s+prefecture)/iu.test(
          text
        )
      ) {
        return pref.name;
      }
      continue;
    }

    const romajiRe = new RegExp(
      `(?<![\\p{Script=Latin}\\d])${pref.name}(?:[-\\s]*(?:ken|fu|to|prefecture))?(?![\\p{Script=Latin}\\d])`,
      "iu"
    );
    if (romajiRe.test(text)) {
      return pref.name;
    }
  }
  return null;
}

function detectLocationStatus(
  text: string,
  currentPrefecture: string | null
): "vietnam" | "japan_tts" | "japan_student" | "japan_tokutei" | "other" | null {
  // Check explicit current Tokutei in Japan
  if (
    /(?:đang\s+(?:đi|làm|ở\s*nhật\s*diện)\s*tokutei|đang\s*là\s*tokutei|sedang\s*(?:bekerja\s*)?tokutei\s*di\s*jepang|現在[^\n。]{0,12}特定技能|特定技能(?:ビザ)?で(?:日本|働))/iu.test(
      text
    )
  ) {
    return "japan_tokutei";
  }

  // Check student in Japan (du học sinh / ryugakusei / 留学生)
  if (
    /(?:du\s*học\s*sinh|(?<![\p{L}])dhs(?![\p{L}])|ryugakusei|pelajar\s*di\s*jepang|mahasiswa\s*di\s*jepang|留学生)/iu.test(
      text
    )
  ) {
    return "japan_student";
  }

  // Check technical intern (TTS / thực tập sinh / kenshusei / 技能実習)
  const mentionsBackHome =
    /(?:đã\s*về\s*nước|về\s*việt\s*nam\s*rồi|hiện\s*(?:đang\s*)?ở\s*việt\s*nam|sekarang\s*di\s*indonesia|sudah\s*pulang\s*ke\s*indonesia)/iu.test(
      text
    );
  if (
    !mentionsBackHome &&
    /(?:thực\s*tập\s*sinh|tu\s*nghiệp\s*sinh|(?<![\p{L}])tts(?![\p{L}])|kenshusei|jisshusei|pemagang|sedang\s*magang|技能実習|実習生)/iu.test(
      text
    )
  ) {
    return "japan_tts";
  }

  // Explicit Vietnam location
  if (
    /(?:(?:hiện\s*)?(?:đang\s*)?(?:ở|tại|sinh\s*sống\s*tại)\s*(?:việt\s*nam|vn|hà\s*nội|tp\.?\s*hcm|sài\s*gòn|đà\s*nẵng|hải\s*phòng|nghệ\s*an|thanh\s*hóa)|đã\s*về\s*nước)/iu.test(
      text
    )
  ) {
    return "vietnam";
  }

  // Explicit Indonesia / outside VN & JP location (current recruitment scope)
  if (
    /(?:(?:sekarang\s*)?(?:tinggal|berada|domisili)\s*di\s*(?:indonesia|jakarta|bandung|surabaya|medan|semarang|bekasi|yogyakarta|bali)|sekarang\s*di\s*indonesia)/iu.test(
      text
    )
  ) {
    // Legacy DB enum key `vietnam` represents the candidate's home country / outside Japan.
    return "vietnam";
  }

  // If currently living in a Japanese prefecture without specific visa mentioned
  if (
    currentPrefecture &&
    /(?:đang\s*(?:ở|làm|sống)|hiện\s*(?:ở|tại)|tinggal\s*di|sekarang\s*di|在住|に住んで|で働いて|currently\s*in|living\s*in)/iu.test(
      text
    )
  ) {
    return "other";
  }

  return null;
}

const NAME_STOP_CLAUSE_RE =
  /\s+(?:sinh\s+(?:ngày|năm)|sn\s+\d|năm\s+nay|\d{1,2}\s*tuổi|quê\s+(?:ở)?|đang\s+(?:ở|làm|là)|hiện\s+(?:đang|ở|tại)|muốn\s+|cần\s+|sđt\b|sdt\b|số\s+điện|umur\s+\d|usia\s+\d|lahir\b|asal\b|dari\b|tinggal\s+di|sekarang\b|sudah\b|ingin\b|mau\b|born\b|from\b|age\s+\d|phone\b|email\b).*$/iu;

function cleanCandidateName(raw: string): string | null {
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/^[:"'“”‘’\s-]+/, "")
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/（[^）]*）/g, " ")
    .replace(/(?:と申します|です| ạ| nhé| nha| kak| ya)$/iu, "")
    .replace(NAME_STOP_CLAUSE_RE, "")
    .replace(/[.,;:!?/\\|]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned.length < 2 || cleaned.length > 80) return null;
  if (isPlaceholderFullName(cleaned)) return null;
  if (/\d/.test(cleaned)) return null;

  // Reject role/nationality/gender phrases mistakenly captured after "em là..." / "私は..."
  if (
    /^(?:nam|nữ|thực\s*tập\s*sinh|du\s*học\s*sinh|người\s*việt|pria|wanita|laki[\s-]*laki|perempuan|pemagang|orang\s*indonesia|留学生|実習生|技能実習生|ベトナム人|インドネシア人|男性|女性)$/iu.test(
      cleaned
    )
  ) {
    return null;
  }

  return cleaned;
}

function detectFullName(
  text: string,
  inboundSenderName: string | null,
  hints?: ExtractionHints
): { full_name: string | null; full_name_kana: string | null } {
  let full_name_kana: string | null = null;
  const kanaLabeled =
    /(?:フリガナ|ふりがな|カナ|full_name_kana|kana)\s*[:：=-]\s*([ァ-ヶー・\s　]{2,60})/iu.exec(
      text
    );
  if (kanaLabeled?.[1]) {
    full_name_kana = kanaLabeled[1].replace(/\s+/g, " ").trim().slice(0, 80);
  }

  const namePatterns: readonly RegExp[] = [
    /(?:họ\s*(?:và\s*)?tên|tên\s*đầy\s*đủ|nama\s*lengkap|full\s*name)\s*[:：=-]\s*([^\n,;.!?|0-9]{2,75})/iu,
    /(?:氏名|お?名前)\s*(?:[:：=-]|は)\s*([^\n,、。！？|0-9]{2,60})/u,
    /(?:em|mình|tôi|cháu)\s+tên\s+(?:là\s+)?([^\n,;.!?|0-9]{2,65})/iu,
    /(?:^|[^\p{L}])tên\s+là\s+([^\n,;.!?|0-9]{2,65})/iu,
    /(?:perkenalkan\s+)?(?:nama\s+saya|saya\s+bernama)\s*[:=-]?\s*([^\n,;.!?|0-9]{2,65})/iu,
    /(?:^|[\n,;])\s*(?:nama|name|tên)\s*[:=-]\s*([^\n,;.!?|0-9]{2,65})/iu,
    /my\s+name\s+is\s+([^\n,;.!?|0-9]{2,65})/iu,
    /(?:私|わたし|僕)(?:の名前)?は\s*([^\n,、。！？0-9]{2,35}?)\s*(?:と申します|です)/u,
    /(?:^|[。、\n])\s*([ァ-ヶー]{2,}(?:[・\s　][ァ-ヶー]{2,})+)\s*(?:と申します|です)/u,
  ];

  for (const re of namePatterns) {
    const match = re.exec(text);
    if (!match?.[1]) continue;
    const rawSegment = match[1];
    // Capture parenthetical Katakana reading if present before stripping parens
    if (!full_name_kana) {
      const parenKana = /[（(]([ァ-ヶー・\s　]{3,50})[）)]/u.exec(rawSegment);
      if (parenKana?.[1]) {
        full_name_kana = parenKana[1].replace(/\s+/g, " ").trim();
      }
    }
    const candidateName = cleanCandidateName(rawSegment);
    if (candidateName) {
      if (!full_name_kana && /^[ァ-ヶー・\s　]+$/u.test(candidateName)) {
        full_name_kana = candidateName;
      }
      return { full_name: candidateName, full_name_kana };
    }
  }

  // Fallback to hints.senderName or inbound message sender_name if plausible
  for (const fallback of [hints?.senderName, inboundSenderName]) {
    if (typeof fallback === "string") {
      const cleaned = cleanCandidateName(fallback);
      if (cleaned) {
        return { full_name: cleaned, full_name_kana };
      }
    }
  }

  return { full_name: null, full_name_kana };
}

export function normalizeCanonicalSector(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "pending_classification") return null;

  const lower = trimmed.toLowerCase().replace(/[\s-]+/g, "_");
  if (VALID_SECTOR_CODES.has(lower)) return lower;
  if (SECTOR_ALIAS_MAP[lower]) return SECTOR_ALIAS_MAP[lower] ?? null;

  return detectTokuteiSector(trimmed);
}

export function normalizeExtractedFields(
  raw: Record<string, unknown>
): ExtractedCandidateFields {
  const result: ExtractedCandidateFields = {};

  if (typeof raw.full_name === "string") {
    const trimmed = raw.full_name.trim().slice(0, 150);
    if (trimmed.length >= 2 && !isPlaceholderFullName(trimmed)) {
      result.full_name = trimmed;
    }
  }

  if (typeof raw.full_name_kana === "string") {
    const trimmed = raw.full_name_kana.trim().slice(0, 150);
    if (trimmed.length >= 2) {
      result.full_name_kana = trimmed;
    }
  }

  if (typeof raw.phone === "string") {
    const trimmed = raw.phone.trim();
    const fromHint = extractPhoneFromHint(trimmed);
    const cleaned =
      fromHint ??
      (trimmed.length >= 6 &&
      trimmed.length <= 30 &&
      /^\+?[\d\s().-]{6,30}$/.test(trimmed) &&
      trimmed.replace(/\D/g, "").length >= 6
        ? trimmed.replace(/[\s().-]/g, "")
        : null);
    if (cleaned && cleaned.length >= 6 && cleaned.length <= 30) {
      result.phone = cleaned;
    }
  }

  if (typeof raw.email === "string") {
    const email = raw.email.trim().toLowerCase();
    if (/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}$/.test(email)) {
      result.email = email;
    }
  }

  if (typeof raw.date_of_birth === "string") {
    const d = raw.date_of_birth.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
      const [y, m, day] = d.split("-").map(Number);
      if (y && m && day && isValidCalendarDate(y, m, day)) {
        result.date_of_birth = d;
      }
    } else {
      const parsed = parseFlexibleDateInFragment(d, 1945, 2015);
      if (parsed) result.date_of_birth = parsed;
    }
  }

  if (typeof raw.gender === "string") {
    const g = raw.gender.trim().toLowerCase();
    if (VALID_GENDERS.has(g as "male" | "female" | "other")) {
      result.gender = g as "male" | "female" | "other";
    } else {
      const mapped = detectGender(g);
      if (mapped) result.gender = mapped;
    }
  }

  if (typeof raw.nationality === "string") {
    const nat = raw.nationality.trim().slice(0, 80);
    if (nat.length >= 2) {
      const canonical = detectNationality(nat, null);
      result.nationality = canonical ?? nat;
    }
  }

  if (typeof raw.jlpt_level === "string") {
    const rawJlpt = raw.jlpt_level.trim();
    const upper = rawJlpt.toUpperCase();
    if (upper === "JFT-BASIC" || upper === "JFT_BASIC" || upper === "JFT") {
      result.jlpt_level = "JFT-Basic";
    } else if (VALID_JLPT.has(rawJlpt)) {
      result.jlpt_level = rawJlpt as ExtractedCandidateFields["jlpt_level"];
    } else if (VALID_JLPT.has(upper)) {
      result.jlpt_level = upper as ExtractedCandidateFields["jlpt_level"];
    }
  }

  if (typeof raw.tokutei_sector === "string") {
    const sector = normalizeCanonicalSector(raw.tokutei_sector);
    if (sector) {
      result.tokutei_sector = sector;
    }
  }

  if (typeof raw.tokutei_cert_passed === "boolean") {
    result.tokutei_cert_passed = raw.tokutei_cert_passed;
  } else if (raw.tokutei_cert_passed === "true") {
    result.tokutei_cert_passed = true;
  } else if (raw.tokutei_cert_passed === "false") {
    result.tokutei_cert_passed = false;
  }

  if (typeof raw.location_status === "string") {
    const loc = raw.location_status.trim().toLowerCase();
    if (
      VALID_LOCATIONS.has(
        loc as
          | "vietnam"
          | "japan_tts"
          | "japan_student"
          | "japan_tokutei"
          | "other"
      )
    ) {
      result.location_status =
        loc as ExtractedCandidateFields["location_status"];
    }
  }

  if (typeof raw.current_prefecture === "string") {
    const prefRaw = raw.current_prefecture.trim().slice(0, 80);
    if (prefRaw.length >= 2) {
      result.current_prefecture = detectPrefecture(prefRaw) ?? prefRaw;
    }
  }

  if (typeof raw.visa_type === "string") {
    const vt = raw.visa_type.trim().slice(0, 80);
    if (vt.length >= 2) {
      result.visa_type = vt;
    }
  }

  if (typeof raw.visa_expires_at === "string") {
    const d = raw.visa_expires_at.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
      const [y, m, day] = d.split("-").map(Number);
      if (y && m && day && isValidCalendarDate(y, m, day)) {
        result.visa_expires_at = d;
      }
    } else {
      const parsed = parseFlexibleDateInFragment(d, 2020, 2045);
      if (parsed) result.visa_expires_at = parsed;
    }
  }

  if (typeof raw.notes_summary === "string") {
    const ns = raw.notes_summary.trim().slice(0, 2000);
    if (ns.length >= 2) {
      result.notes_summary = ns;
    }
  }

  return result;
}

export function summarizeExtractionEvidence(
  fields: ExtractedCandidateFields
): { detectedCount: number; evidence: string[]; confidence: "high" | "medium" | "low" } {
  const evidence: string[] = [];

  if (fields.full_name) evidence.push(`Họ tên: ${fields.full_name}`);
  if (fields.full_name_kana) evidence.push(`Kana: ${fields.full_name_kana}`);
  if (fields.phone) evidence.push(`SĐT: ${fields.phone}`);
  if (fields.email) evidence.push(`Email: ${fields.email}`);
  if (fields.date_of_birth) evidence.push(`Ngày sinh: ${fields.date_of_birth}`);
  if (fields.gender) evidence.push(`Giới tính: ${fields.gender}`);
  if (fields.nationality) evidence.push(`Quốc tịch: ${fields.nationality}`);
  if (fields.jlpt_level && fields.jlpt_level !== "NONE") {
    evidence.push(`Tiếng Nhật: ${fields.jlpt_level}`);
  } else if (fields.jlpt_level === "NONE") {
    evidence.push("Tiếng Nhật: NONE");
  }
  if (fields.tokutei_sector) evidence.push(`Ngành Tokutei: ${fields.tokutei_sector}`);
  if (typeof fields.tokutei_cert_passed === "boolean") {
    evidence.push(
      `Chứng chỉ Tokutei: ${fields.tokutei_cert_passed ? "Đã đỗ" : "Chưa đỗ"}`
    );
  }
  if (fields.location_status) evidence.push(`Khu vực: ${fields.location_status}`);
  if (fields.current_prefecture) {
    evidence.push(`Tỉnh tại Nhật: ${fields.current_prefecture}`);
  }
  if (fields.visa_type) evidence.push(`Visa: ${fields.visa_type}`);
  if (fields.visa_expires_at) evidence.push(`Hạn Visa: ${fields.visa_expires_at}`);

  const detectedCount = evidence.length;
  const confidence: "high" | "medium" | "low" =
    detectedCount >= 4 ? "high" : detectedCount >= 2 ? "medium" : "low";

  return { detectedCount, evidence, confidence };
}

export function extractCandidateInfoDeterministic(
  messages: Array<{
    direction?: string;
    sender_name?: string | null;
    content: string;
  }>,
  hints?: {
    senderPhone?: string | null;
    senderName?: string | null;
    language?: string | null;
  }
): CandidateExtractionResult {
  const candidateMessages = (messages ?? []).filter((m) => {
    if (!m || typeof m.content !== "string" || !m.content.trim()) return false;
    if (!m.direction) return true;
    const dir = m.direction.toLowerCase();
    return dir === "inbound" || dir === "candidate";
  });

  const combinedText = candidateMessages
    .map((m) => m.content.trim())
    .join("\n");

  const latestSenderName =
    [...candidateMessages]
      .reverse()
      .find((m) => m.sender_name && !isPlaceholderFullName(m.sender_name))
      ?.sender_name ?? null;

  const phone =
    (combinedText ? detectPhoneInText(combinedText) : null) ??
    extractPhoneFromHint(hints?.senderPhone);

  const email = combinedText ? detectEmailInText(combinedText) : null;
  const date_of_birth = combinedText ? detectDateOfBirth(combinedText) : null;
  const { visa_expires_at, visa_type } = combinedText
    ? detectVisaInfo(combinedText)
    : { visa_expires_at: null, visa_type: null };
  const gender = combinedText ? detectGender(combinedText) : null;
  const detectedNationality = combinedText
    ? detectNationality(combinedText, phone, hints)
    : phone?.startsWith("+62")
      ? "Indonesia"
      : phone?.startsWith("+84")
        ? "Vietnam"
        : null;
  // Current recruitment scope focuses on Indonesian candidates; when no other
  // explicit nationality is present, default to Indonesia rather than leaving
  // new records with the database's legacy fallback.
  const nationality =
    detectedNationality ??
    (combinedText.trim() || phone ? DEFAULT_CANDIDATE_NATIONALITY : null);
  const jlpt_level = combinedText ? detectJlptLevel(combinedText) : null;
  const tokutei_sector = combinedText ? detectTokuteiSector(combinedText) : null;
  const tokutei_cert_passed = combinedText
    ? detectTokuteiCertPassed(combinedText)
    : null;
  const current_prefecture = combinedText
    ? detectPrefecture(combinedText)
    : null;
  const location_status = combinedText
    ? detectLocationStatus(combinedText, current_prefecture)
    : null;
  const { full_name, full_name_kana } = detectFullName(
    combinedText,
    latestSenderName,
    hints
  );

  const rawFields: ExtractedCandidateFields = {};
  if (full_name) rawFields.full_name = full_name;
  if (full_name_kana) rawFields.full_name_kana = full_name_kana;
  if (phone) rawFields.phone = phone;
  if (email) rawFields.email = email;
  if (date_of_birth) rawFields.date_of_birth = date_of_birth;
  if (gender) rawFields.gender = gender;
  if (nationality) rawFields.nationality = nationality;
  if (jlpt_level) rawFields.jlpt_level = jlpt_level;
  if (tokutei_sector) rawFields.tokutei_sector = tokutei_sector;
  if (typeof tokutei_cert_passed === "boolean") {
    rawFields.tokutei_cert_passed = tokutei_cert_passed;
  }
  if (location_status) rawFields.location_status = location_status;
  if (current_prefecture) rawFields.current_prefecture = current_prefecture;
  if (visa_type) rawFields.visa_type = visa_type;
  if (visa_expires_at) rawFields.visa_expires_at = visa_expires_at;

  const fields = normalizeExtractedFields(rawFields as Record<string, unknown>);
  const { detectedCount, evidence, confidence } =
    summarizeExtractionEvidence(fields);

  if (evidence.length > 0) {
    const snippet = combinedText.replace(/\s+/g, " ").trim().slice(0, 180);
    fields.notes_summary = snippet
      ? `${evidence.join(" · ")}. Nội dung gốc: "${snippet}"`
      : evidence.join(" · ");
  } else if (combinedText.trim()) {
    fields.notes_summary = `Tin nhắn ứng viên: "${combinedText
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 240)}"`;
  }

  return {
    fields,
    confidence,
    source: "deterministic",
    model: "deterministic-regex-v1",
    detectedCount,
    evidence,
  };
}

function isEmptyValue(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "")
  );
}

export function buildNonDestructiveCandidatePatch(
  existing: Record<string, unknown> | null,
  extracted: ExtractedCandidateFields,
  options?: { overwriteExisting?: boolean }
): { patch: Record<string, unknown>; updatedFields: string[] } {
  const overwrite = Boolean(options?.overwriteExisting);
  const normalized = normalizeExtractedFields(
    (extracted ?? {}) as Record<string, unknown>
  );
  const patch: Record<string, unknown> = {};

  // 1. full_name (replaceable when empty or generic placeholder)
  if (normalized.full_name) {
    const existingName = existing?.full_name;
    const replaceable =
      isEmptyValue(existingName) || isPlaceholderFullName(existingName);
    if ((overwrite || replaceable) && existingName !== normalized.full_name) {
      patch.full_name = normalized.full_name;
    }
  }

  // 2. Standard nullable string/date fields
  const standardKeys = [
    "full_name_kana",
    "phone",
    "email",
    "date_of_birth",
    "gender",
    "nationality",
    "location_status",
    "current_prefecture",
    "visa_type",
    "visa_expires_at",
  ] as const;

  for (const key of standardKeys) {
    const nextVal = normalized[key];
    if (nextVal === null || nextVal === undefined || nextVal === "") continue;
    const currentVal = existing?.[key];
    const replaceable = isEmptyValue(currentVal);
    if ((overwrite || replaceable) && currentVal !== nextVal) {
      patch[key] = nextVal;
    }
  }

  // 3. tokutei_sector (treat "pending_classification" or "" as replaceable)
  if (normalized.tokutei_sector) {
    const currentSector = existing?.tokutei_sector;
    const replaceable =
      isEmptyValue(currentSector) ||
      currentSector === "pending_classification";
    if (
      (overwrite || replaceable) &&
      currentSector !== normalized.tokutei_sector
    ) {
      patch.tokutei_sector = normalized.tokutei_sector;
    }
  }

  // 4. jlpt_level (treat "NONE" or "" as replaceable)
  if (normalized.jlpt_level) {
    const currentJlpt = existing?.jlpt_level;
    const replaceable = isEmptyValue(currentJlpt) || currentJlpt === "NONE";
    if (overwrite) {
      if (currentJlpt !== normalized.jlpt_level) {
        patch.jlpt_level = normalized.jlpt_level;
      }
    } else if (
      normalized.jlpt_level !== "NONE" &&
      replaceable &&
      currentJlpt !== normalized.jlpt_level
    ) {
      patch.jlpt_level = normalized.jlpt_level;
    }
  }

  // 5. tokutei_cert_passed
  if (typeof normalized.tokutei_cert_passed === "boolean") {
    const currentCert = existing?.tokutei_cert_passed;
    if (overwrite) {
      if (currentCert !== normalized.tokutei_cert_passed) {
        patch.tokutei_cert_passed = normalized.tokutei_cert_passed;
      }
    } else if (
      (currentCert === null ||
        currentCert === undefined ||
        (currentCert === false && normalized.tokutei_cert_passed === true)) &&
      currentCert !== normalized.tokutei_cert_passed
    ) {
      patch.tokutei_cert_passed = normalized.tokutei_cert_passed;
    }
  }

  // 6. notes_summary -> notes (append non-destructively up to 4000 chars, or overwrite when requested)
  if (normalized.notes_summary) {
    const summary = normalized.notes_summary.trim();
    const existingNotes =
      typeof existing?.notes === "string" ? existing.notes.trim() : "";

    if (!existingNotes) {
      patch.notes = summary.slice(0, 4000);
    } else if (overwrite) {
      const nextNotes = summary.slice(0, 4000);
      if (existingNotes !== nextNotes) {
        patch.notes = nextNotes;
      }
    } else if (!existingNotes.includes(summary) && existingNotes.length < 3960) {
      const combined = `${existingNotes}\n[Trích xuất] ${summary}`.slice(
        0,
        4000
      );
      if (combined !== existingNotes) {
        patch.notes = combined;
      }
    }
  }

  return {
    patch,
    updatedFields: Object.keys(patch),
  };
}
