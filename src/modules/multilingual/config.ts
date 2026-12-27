export interface LanguageConfig {
  code: string;
  name: string;
  nativeName: string;
  priority: "primary" | "supported" | "extended";
  staffReviewLanguage: boolean;
  toneGuideline: string;
}

/**
 * Config-driven multilingual registry.
 * Initial priorities: Bahasa Indonesia (id — primary candidate language for current
 * Indonesia recruitment scope), Vietnamese (vi — staff review language), Japanese (ja),
 * extensible to additional candidate languages without code rewrites.
 */
export const LANGUAGE_REGISTRY: readonly LanguageConfig[] = [
  {
    code: "id",
    name: "Indonesian",
    nativeName: "Bahasa Indonesia",
    priority: "primary",
    staffReviewLanguage: false,
    toneGuideline:
      "Gunakan Bahasa Indonesia yang sopan, ramah, jelas, dan profesional (gunakan 'Anda' / 'Kakak' sesuai konteks konsultasi kerja).",
  },
  {
    code: "vi",
    name: "Vietnamese",
    nativeName: "Tiếng Việt",
    priority: "primary",
    staffReviewLanguage: true,
    toneGuideline:
      "Dùng tiếng Việt lịch sự, rõ ràng, xưng hô chuyên nghiệp (anh/chị/bạn) đúng ngữ cảnh tư vấn tuyển dụng Tokutei Ginou.",
  },
  {
    code: "ja",
    name: "Japanese",
    nativeName: "日本語",
    priority: "supported",
    staffReviewLanguage: false,
    toneGuideline:
      "丁寧語（です・ます調）で分かりやすく、特定技能の採用相談にふさわしい礼儀正しい表現を使ってください。",
  },
  {
    code: "en",
    name: "English",
    nativeName: "English",
    priority: "extended",
    staffReviewLanguage: false,
    toneGuideline:
      "Use polite, clear, concise professional English appropriate for international recruitment consultation.",
  },
  {
    code: "my",
    name: "Burmese",
    nativeName: "မြန်မာဘာသာ",
    priority: "extended",
    staffReviewLanguage: false,
    toneGuideline: "Use polite, clear, and respectful Burmese suitable for job consultation.",
  },
  {
    code: "ne",
    name: "Nepali",
    nativeName: "नेपाली",
    priority: "extended",
    staffReviewLanguage: false,
    toneGuideline: "Use polite, clear, and respectful Nepali suitable for job consultation.",
  },
] as const;

export const STAFF_REVIEW_LANGUAGE = "vi" as const;

/**
 * Recruitment & Tokutei Ginou terminology glossary that MUST be preserved accurately
 * across translations (names, dates, currency amounts, visa/exam terms).
 */
export const RECRUITMENT_GLOSSARY: readonly {
  term: string;
  meaningVi: string;
  meaningId: string;
  keepOriginal: boolean;
}[] = [
  { term: "Tokutei Ginou", meaningVi: "Kỹ năng đặc định (特定技能)", meaningId: "Tokutei Ginou (SSW / Specified Skilled Worker)", keepOriginal: true },
  { term: "特定技能", meaningVi: "Tokutei Ginou", meaningId: "Tokutei Ginou", keepOriginal: true },
  { term: "JLPT", meaningVi: "Kỳ thi năng lực tiếng Nhật JLPT", meaningId: "Ujian Kemampuan Bahasa Jepang JLPT", keepOriginal: true },
  { term: "JFT-Basic", meaningVi: "Kỳ thi tiếng Nhật JFT-Basic", meaningId: "Ujian Bahasa Jepang JFT-Basic", keepOriginal: true },
  { term: "COE", meaningVi: "Giấy chứng nhận tư cách lưu trú (COE)", meaningId: "Certificate of Eligibility (COE)", keepOriginal: true },
  { term: "Naitei", meaningVi: "Thư trúng tuyển (内定)", meaningId: "Naitei (Surat Penawaran Kerja Resmi)", keepOriginal: true },
  { term: "Rirekisho", meaningVi: "Sơ yếu lý lịch kiểu Nhật (履歴書)", meaningId: "Rirekisho (CV Standar Jepang)", keepOriginal: true },
  { term: "Zairyu Card", meaningVi: "Thẻ ngoại kiều (在留カード)", meaningId: "Zairyu Card (Kartu Izin Tinggal Jepang)", keepOriginal: true },
  { term: "Kaigo", meaningVi: "Điều dưỡng (介護)", meaningId: "Kaigo (Perawat Lansia / Caregiver)", keepOriginal: true },
  { term: "Kyujinhyo", meaningVi: "Phiếu đơn tuyển (求人票)", meaningId: "Kyujinhyo (Lembar Lowongan Kerja)", keepOriginal: true },
  { term: "Gino Jisshusei", meaningVi: "Thực tập sinh kỹ năng (技能実習生)", meaningId: "Magang Jepang / Kenshusei (Gino Jisshusei)", keepOriginal: true },
] as const;

const LANGUAGE_MAP = new Map<string, LanguageConfig>(
  LANGUAGE_REGISTRY.map((lang) => [lang.code, lang])
);

export function getLanguageConfig(code: string | null | undefined): LanguageConfig {
  const norm = normalizeLanguageCode(code);
  return (
    LANGUAGE_MAP.get(norm) ?? {
      code: norm || "vi",
      name: norm.toUpperCase() || "Unknown",
      nativeName: norm.toUpperCase() || "Unknown",
      priority: "extended",
      staffReviewLanguage: false,
      toneGuideline: "Use polite, clear, and accurate recruitment consultation language.",
    }
  );
}

export function normalizeLanguageCode(raw: string | null | undefined): string {
  if (!raw) return "vi";
  const cleaned = raw.trim().toLowerCase().split(/[-_]/)[0] ?? "";
  if (cleaned === "in") return "id"; // legacy ISO code for Indonesian
  if (cleaned === "jp") return "ja";
  if (cleaned === "vn") return "vi";
  return cleaned || "vi";
}

export function isSupportedLanguage(code: string): boolean {
  return LANGUAGE_MAP.has(normalizeLanguageCode(code));
}

/**
 * Fast, deterministic heuristic language detector (used as a hint and offline fallback).
 * Prioritizes ja (Hiragana/Katakana/Kanji), id (Bahasa Indonesia), vi (Vietnamese diacritics), en.
 */
export function detectLanguageHeuristic(text: string): string {
  const sample = (text ?? "").trim();
  if (!sample) return "vi";

  // 1. Japanese script (Hiragana, Katakana, CJK)
  if (/[\u3040-\u30ff\u31f0-\u31ff]/.test(sample)) {
    return "ja";
  }

  // 2. Burmese or Nepali script
  if (/[\u1000-\u109f]/.test(sample)) return "my";
  if (/[\u0900-\u097f]/.test(sample)) return "ne";

  // 3. Vietnamese distinctive diacritics
  if (/[ăâđêôơưĂÂĐÊÔƠƯáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]/.test(sample)) {
    return "vi";
  }

  const lower = sample.toLowerCase();

  // 4. Bahasa Indonesia high-signal words
  const idMarkers = [
    "halo",
    "selamat",
    "saya",
    "mau",
    "kerja",
    "jepang",
    "gaji",
    "biaya",
    "apakah",
    "bagaimana",
    "tolong",
    "terima kasih",
    "sertifikat",
    "pengalaman",
    "sudah",
    "belum",
    "bisa",
    "tidak",
    "untuk",
    "dengan",
    "lulus",
  ];
  let idScore = 0;
  for (const w of idMarkers) {
    if (new RegExp(`\\b${w}\\b`, "i").test(lower)) idScore += 1;
  }
  if (idScore >= 1) return "id";

  // 5. Vietnamese ASCII fallback keywords
  const viAsciiMarkers = ["xin chao", "em muon", "luong", "don hang", "tu van", "ung vien", "di nhat"];
  for (const w of viAsciiMarkers) {
    if (lower.includes(w)) return "vi";
  }

  // 6. CJK without kana -> likely ja
  if (/[\u4e00-\u9faf]/.test(sample)) {
    return "ja";
  }

  return "en";
}

export function findGlossaryTermsInText(text: string): string[] {
  const lower = (text ?? "").toLowerCase();
  return RECRUITMENT_GLOSSARY.filter((g) => lower.includes(g.term.toLowerCase())).map(
    (g) => g.term
  );
}
