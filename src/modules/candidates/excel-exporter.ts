import { Buffer } from "node:buffer";
import ExcelJS from "exceljs";

/**
 * Pure Excel (.xlsx) exporter & CSV/DDE formula-injection sanitizer for
 * Candidates and Omnichannel Messages.
 *
 * Intentionally avoids `import "server-only"` and path-alias imports so
 * `node --experimental-strip-types --test` unit tests can import it directly.
 */

export interface CandidateExcelRow {
  id: string;
  candidate_code: string | null;
  full_name: string;
  full_name_kana?: string | null;
  phone: string | null;
  email: string | null;
  date_of_birth: string | null;
  gender: string | null;
  nationality: string;
  jlpt_level: string;
  tokutei_sector: string;
  tokutei_cert_passed: boolean;
  location_status: string;
  current_prefecture: string | null;
  visa_type?: string | null;
  visa_expires_at: string | null;
  source_channel: string;
  stage: string;
  ai_match_score?: number | null;
  ai_summary_vi?: string | null;
  notes: string | null;
  latest_message?: string | null;
  latest_message_vi?: string | null;
  message_count?: number;
  last_message_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface MessageExcelRow {
  id: string;
  created_at: string;
  candidate_code: string | null;
  candidate_name: string;
  candidate_phone: string | null;
  channel: string;
  direction: string;
  sender_name: string | null;
  original_language: string;
  original_content: string;
  translated_vi: string | null;
}

export interface BuildCandidatesExcelInput {
  candidates: CandidateExcelRow[];
  messages?: MessageExcelRow[];
  exportedBy?: string;
  filterSummary?: string;
}

const ASCII_CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const INTL_PHONE_RE = /^\+\d[\d\s().-]{3,27}\d$/;
const FORMULA_TRIGGER_CHARS = new Set(["=", "+", "-", "@", "\t", "\r"]);

/**
 * Canonical 16 Specified Skilled Worker (Tokutei Ginou) Vietnamese labels
 * (aligned 1:1 with `TOKUTEI_SECTORS` in `src/lib/utils/tokutei.ts`, plus common aliases).
 */
const TOKUTEI_SECTOR_VI_MAP: Readonly<Record<string, string>> = {
  kaigo: "Điều dưỡng (Kaigo)",
  building_cleaning: "Vệ sinh tòa nhà",
  industrial_manufacturing: "Sản xuất công nghiệp",
  industrial_products: "Sản xuất công nghiệp",
  construction: "Xây dựng",
  shipbuilding: "Đóng tàu & Hàng hải",
  auto_repair: "Bảo dưỡng ô tô",
  auto_maintenance: "Bảo dưỡng ô tô",
  aviation: "Hàng không",
  accommodation: "Khách sạn / Lưu trú",
  agriculture: "Nông nghiệp",
  fishery: "Ngư nghiệp",
  fisheries: "Ngư nghiệp",
  food_beverage_manufacturing: "Chế biến thực phẩm & Đồ uống",
  food_manufacturing: "Chế biến thực phẩm & Đồ uống",
  food_service: "Nhà hàng / Ẩm thực",
  road_transport: "Vận tải đường bộ",
  railway: "Đường sắt",
  forestry: "Lâm nghiệp",
  wood_industry: "Chế biến gỗ",
};

const GENDER_VI_MAP: Readonly<Record<string, string>> = {
  male: "Nam",
  female: "Nữ",
  other: "Khác",
};

const LOCATION_STATUS_VI_MAP: Readonly<Record<string, string>> = {
  // Legacy DB enum `vietnam` represents home country / outside Japan (now Indonesia).
  vietnam: "Tại Indonesia",
  japan_tts: "Tại Nhật (TTS)",
  japan_student: "Tại Nhật (DHS)",
  japan_tokutei: "Tại Nhật (Tokutei)",
  other: "Khác",
};

const MESSAGE_DIRECTION_VI_MAP: Readonly<Record<string, string>> = {
  inbound: "Ứng viên gửi",
  outbound: "Tư vấn viên",
  system: "Hệ thống",
};

function isSafeInternationalPhone(value: string): boolean {
  if (!INTL_PHONE_RE.test(value)) return false;
  const digits = value.match(/\d/g);
  const count = digits ? digits.length : 0;
  return count >= 6 && count <= 20;
}

/**
 * Sanitizes an arbitrary value for safe inclusion as plain text in an Excel cell:
 * - Converts `null` / `undefined` to `""`.
 * - Strips non-printable ASCII control characters (`\x00-\x08\x0B\x0C\x0E-\x1F\x7F`).
 * - Neutralizes CSV / Excel / DDE formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`,
 *   or leading whitespace/newlines followed by `=`, `+`, `-`, `@`) by prefixing `'`,
 *   while keeping valid international phone numbers like `+84901234567` intact.
 */
export function sanitizeExcelText(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }

  const raw = typeof value === "string" ? value : String(value);
  const cleaned = raw.replace(ASCII_CONTROL_CHARS_RE, "");
  if (cleaned.length === 0) {
    return "";
  }

  // Already neutralized with a leading apostrophe -> idempotent passthrough.
  if (cleaned.startsWith("'")) {
    return cleaned;
  }

  const firstRaw = cleaned[0] ?? "";
  const trimmedStart = cleaned.trimStart();
  const firstTrimmed = trimmedStart[0] ?? "";

  // Allow clean international phone numbers (e.g. "+84901234567", "+81 90-1234-5678")
  // as plain text without prepending an apostrophe, provided there are no leading tabs/newlines.
  if (
    firstRaw !== "\t" &&
    firstRaw !== "\r" &&
    firstRaw !== "\n" &&
    firstTrimmed === "+" &&
    isSafeInternationalPhone(cleaned.trim())
  ) {
    return cleaned.trim();
  }

  if (
    FORMULA_TRIGGER_CHARS.has(firstRaw) ||
    FORMULA_TRIGGER_CHARS.has(firstTrimmed)
  ) {
    return `'${cleaned}`;
  }

  return cleaned;
}

function mapGenderVi(gender: string | null | undefined): string {
  if (!gender) return "";
  const mapped = GENDER_VI_MAP[gender.trim().toLowerCase()];
  return mapped ?? sanitizeExcelText(gender);
}

function mapSectorVi(sector: string | null | undefined): string {
  if (!sector) return "";
  const mapped = TOKUTEI_SECTOR_VI_MAP[sector.trim().toLowerCase()];
  return mapped ?? sanitizeExcelText(sector);
}

function mapLocationVi(status: string | null | undefined): string {
  if (!status) return "";
  const mapped = LOCATION_STATUS_VI_MAP[status.trim().toLowerCase()];
  return mapped ?? sanitizeExcelText(status);
}

function mapDirectionVi(direction: string | null | undefined): string {
  if (!direction) return "";
  const mapped = MESSAGE_DIRECTION_VI_MAP[direction.trim().toLowerCase()];
  return mapped ?? sanitizeExcelText(direction);
}

function formatLatestMessageCell(
  latestMessage?: string | null,
  latestMessageVi?: string | null
): string {
  const orig = sanitizeExcelText(latestMessage);
  const vi = sanitizeExcelText(latestMessageVi);
  if (orig && vi && orig !== vi) {
    return sanitizeExcelText(`${orig}\n[Dịch VI]: ${vi}`);
  }
  return orig || vi || "";
}

function formatNotesAndAiSummaryCell(
  notes: string | null | undefined,
  aiSummaryVi?: string | null
): string {
  const cleanNotes = sanitizeExcelText(notes);
  const cleanAi = sanitizeExcelText(aiSummaryVi);
  if (cleanNotes && cleanAi && cleanNotes !== cleanAi) {
    return sanitizeExcelText(`${cleanNotes}\n[Tóm tắt AI]: ${cleanAi}`);
  }
  return cleanNotes || cleanAi || "";
}

function formatTimestampText(isoOrRaw: string | null | undefined): string {
  if (!isoOrRaw) return "";
  const cleaned = sanitizeExcelText(isoOrRaw);
  const parsed = Date.parse(isoOrRaw);
  if (!Number.isNaN(parsed) && /^\d{4}-\d{2}-\d{2}T/.test(isoOrRaw.trim())) {
    return new Date(parsed).toISOString().replace("T", " ").slice(0, 19);
  }
  return cleaned;
}

const HEADER_FILL: ExcelJS.FillPattern = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FF12211E" },
};

const ZEBRA_EVEN_FILL: ExcelJS.FillPattern = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFF6F8F7" },
};

const ZEBRA_ODD_FILL: ExcelJS.FillPattern = {
  type: "pattern",
  pattern: "solid",
  fgColor: { argb: "FFFFFFFF" },
};

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: "FFD8E0DC" } },
  left: { style: "thin", color: { argb: "FFD8E0DC" } },
  bottom: { style: "thin", color: { argb: "FFD8E0DC" } },
  right: { style: "thin", color: { argb: "FFD8E0DC" } },
};

const HEADER_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: "FF0B1513" } },
  left: { style: "thin", color: { argb: "FF253B36" } },
  bottom: { style: "medium", color: { argb: "FF0B1513" } },
  right: { style: "thin", color: { argb: "FF253B36" } },
};

function styleHeaderRow(row: ExcelJS.Row, columnCount: number): void {
  row.height = 28;
  for (let colIdx = 1; colIdx <= columnCount; colIdx += 1) {
    const cell = row.getCell(colIdx);
    cell.fill = HEADER_FILL;
    cell.font = {
      name: "Arial",
      size: 10.5,
      bold: true,
      color: { argb: "FFF8F3E8" },
    };
    cell.alignment = {
      vertical: "middle",
      horizontal: colIdx === 1 ? "center" : "left",
      wrapText: true,
    };
    cell.border = HEADER_BORDER;
  }
}

function styleDataRow(
  row: ExcelJS.Row,
  rowOffset: number,
  columnCount: number,
  options: {
    wrapColumns: ReadonlySet<number>;
    numericColumns: ReadonlySet<number>;
    centerColumns?: ReadonlySet<number>;
  }
): void {
  const fill = rowOffset % 2 === 1 ? ZEBRA_EVEN_FILL : ZEBRA_ODD_FILL;
  for (let colIdx = 1; colIdx <= columnCount; colIdx += 1) {
    const cell = row.getCell(colIdx);
    const isNumeric = options.numericColumns.has(colIdx) && typeof cell.value === "number";
    const shouldWrap = options.wrapColumns.has(colIdx);
    const shouldCenter = options.centerColumns?.has(colIdx) ?? false;

    cell.fill = fill;
    cell.font = {
      name: "Arial",
      size: 10,
      color: { argb: "FF162421" },
    };
    cell.border = THIN_BORDER;
    cell.alignment = {
      vertical: "top",
      horizontal: shouldCenter ? "center" : isNumeric ? "right" : "left",
      wrapText: shouldWrap,
    };
    if (!isNumeric) {
      cell.numFmt = "@";
    }
  }
}

/**
 * Builds a multi-sheet `.xlsx` workbook buffer containing:
 *  - Sheet 1: `"Danh sách Ứng viên"` (23 columns)
 *  - Sheet 2: `"Lịch sử Tin nhắn"` (10 columns, always present)
 */
export async function buildCandidatesExcelBuffer(
  input: BuildCandidatesExcelInput
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Recruitment OS";
  workbook.lastModifiedBy = sanitizeExcelText(input.exportedBy || "Recruitment OS");
  workbook.created = new Date();
  workbook.modified = workbook.created;
  if (input.filterSummary) {
    workbook.subject = sanitizeExcelText(input.filterSummary);
  }

  // ---------------------------------------------------------------------------
  // Sheet 1: Danh sách Ứng viên
  // ---------------------------------------------------------------------------
  const candidatesSheet = workbook.addWorksheet("Danh sách Ứng viên", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  const candidateColumns: Array<{ header: string; key: string; width: number }> = [
    { header: "STT", key: "stt", width: 8 },
    { header: "Mã ứng viên", key: "candidate_code", width: 16 },
    { header: "Họ và tên", key: "full_name", width: 24 },
    { header: "Tên Kana", key: "full_name_kana", width: 20 },
    { header: "Số điện thoại", key: "phone", width: 18 },
    { header: "Email", key: "email", width: 26 },
    { header: "Ngày sinh", key: "date_of_birth", width: 14 },
    { header: "Giới tính", key: "gender", width: 14 },
    { header: "Quốc tịch", key: "nationality", width: 16 },
    { header: "Tiếng Nhật", key: "jlpt_level", width: 14 },
    { header: "Ngành Tokutei", key: "tokutei_sector", width: 26 },
    { header: "Chứng chỉ Tokutei", key: "tokutei_cert_passed", width: 18 },
    { header: "Khu vực hiện tại", key: "location_status", width: 20 },
    { header: "Tỉnh tại Nhật", key: "current_prefecture", width: 16 },
    { header: "Loại Visa", key: "visa_type", width: 16 },
    { header: "Hạn Visa", key: "visa_expires_at", width: 14 },
    { header: "Kênh nguồn", key: "source_channel", width: 16 },
    { header: "Giai đoạn", key: "stage", width: 18 },
    { header: "Điểm AI", key: "ai_match_score", width: 14 },
    { header: "Tin nhắn gần nhất (Gốc / Dịch VI)", key: "latest_message", width: 42 },
    { header: "Số tin nhắn", key: "message_count", width: 14 },
    { header: "Ghi chú & Tóm tắt AI", key: "notes_summary", width: 42 },
    { header: "Cập nhật lúc", key: "updated_at", width: 20 },
  ];

  candidatesSheet.columns = candidateColumns;
  styleHeaderRow(candidatesSheet.getRow(1), candidateColumns.length);

  const candidateWrapCols = new Set<number>([20, 22]);
  const candidateNumericCols = new Set<number>([1, 19, 21]);
  const candidateCenterCols = new Set<number>([1, 7, 8, 10, 12, 16]);

  const candidates = input.candidates ?? [];
  candidates.forEach((candidate, idx) => {
    const score =
      typeof candidate.ai_match_score === "number" &&
      Number.isFinite(candidate.ai_match_score)
        ? candidate.ai_match_score
        : "";
    const msgCount =
      typeof candidate.message_count === "number" &&
      Number.isFinite(candidate.message_count)
        ? candidate.message_count
        : 0;

    const row = candidatesSheet.addRow({
      stt: idx + 1,
      candidate_code: sanitizeExcelText(candidate.candidate_code),
      full_name: sanitizeExcelText(candidate.full_name),
      full_name_kana: sanitizeExcelText(candidate.full_name_kana ?? ""),
      phone: sanitizeExcelText(candidate.phone),
      email: sanitizeExcelText(candidate.email),
      date_of_birth: sanitizeExcelText(candidate.date_of_birth),
      gender: mapGenderVi(candidate.gender),
      nationality: sanitizeExcelText(candidate.nationality),
      jlpt_level: sanitizeExcelText(candidate.jlpt_level),
      tokutei_sector: mapSectorVi(candidate.tokutei_sector),
      tokutei_cert_passed: candidate.tokutei_cert_passed ? "Đã đỗ" : "Chưa",
      location_status: mapLocationVi(candidate.location_status),
      current_prefecture: sanitizeExcelText(candidate.current_prefecture),
      visa_type: sanitizeExcelText(candidate.visa_type ?? ""),
      visa_expires_at: sanitizeExcelText(candidate.visa_expires_at),
      source_channel: sanitizeExcelText(candidate.source_channel),
      stage: sanitizeExcelText(candidate.stage),
      ai_match_score: score,
      latest_message: formatLatestMessageCell(
        candidate.latest_message,
        candidate.latest_message_vi
      ),
      message_count: msgCount,
      notes_summary: formatNotesAndAiSummaryCell(
        candidate.notes,
        candidate.ai_summary_vi
      ),
      updated_at: formatTimestampText(candidate.updated_at || candidate.created_at),
    });

    styleDataRow(row, idx, candidateColumns.length, {
      wrapColumns: candidateWrapCols,
      numericColumns: candidateNumericCols,
      centerColumns: candidateCenterCols,
    });
  });

  candidatesSheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: {
      row: Math.max(1, candidates.length + 1),
      column: candidateColumns.length,
    },
  };

  // ---------------------------------------------------------------------------
  // Sheet 2: Lịch sử Tin nhắn (always created for consistent staff template)
  // ---------------------------------------------------------------------------
  const messagesSheet = workbook.addWorksheet("Lịch sử Tin nhắn", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  const messageColumns: Array<{ header: string; key: string; width: number }> = [
    { header: "Thời gian", key: "created_at", width: 20 },
    { header: "Mã ứng viên", key: "candidate_code", width: 16 },
    { header: "Họ và tên", key: "candidate_name", width: 24 },
    { header: "Số điện thoại", key: "candidate_phone", width: 18 },
    { header: "Kênh", key: "channel", width: 16 },
    { header: "Chiều tin", key: "direction", width: 16 },
    { header: "Người gửi", key: "sender_name", width: 22 },
    { header: "Ngôn ngữ", key: "original_language", width: 14 },
    { header: "Nội dung gốc", key: "original_content", width: 42 },
    { header: "Bản dịch Tiếng Việt", key: "translated_vi", width: 42 },
  ];

  messagesSheet.columns = messageColumns;
  styleHeaderRow(messagesSheet.getRow(1), messageColumns.length);

  const messageWrapCols = new Set<number>([9, 10]);
  const messageNumericCols = new Set<number>();
  const messageCenterCols = new Set<number>([5, 6, 8]);

  const messages = input.messages ?? [];
  messages.forEach((msg, idx) => {
    const row = messagesSheet.addRow({
      created_at: formatTimestampText(msg.created_at),
      candidate_code: sanitizeExcelText(msg.candidate_code),
      candidate_name: sanitizeExcelText(msg.candidate_name),
      candidate_phone: sanitizeExcelText(msg.candidate_phone),
      channel: sanitizeExcelText(msg.channel),
      direction: mapDirectionVi(msg.direction),
      sender_name: sanitizeExcelText(msg.sender_name),
      original_language: sanitizeExcelText(msg.original_language),
      original_content: sanitizeExcelText(msg.original_content),
      translated_vi: sanitizeExcelText(msg.translated_vi),
    });

    styleDataRow(row, idx, messageColumns.length, {
      wrapColumns: messageWrapCols,
      numericColumns: messageNumericCols,
      centerColumns: messageCenterCols,
    });
  });

  messagesSheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: {
      row: Math.max(1, messages.length + 1),
      column: messageColumns.length,
    },
  };

  const rawBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(rawBuffer as ArrayBuffer);
}
