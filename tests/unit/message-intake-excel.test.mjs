import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";

import {
  buildNonDestructiveCandidatePatch,
  extractCandidateInfoDeterministic,
  extractPhoneFromHint,
  normalizeExtractedFields,
} from "../../src/modules/candidates/message-extractor.ts";
import {
  buildCandidatesExcelBuffer,
  sanitizeExcelText,
} from "../../src/modules/candidates/excel-exporter.ts";
import { classifyRoute } from "../../src/lib/auth/route-policy.ts";
import { TOKUTEI_SECTORS } from "../../src/lib/utils/tokutei.ts";

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const VALID_SECTOR_CODES = new Set(TOKUTEI_SECTORS.map((s) => s.code));

test("Intake-1: extractCandidateInfoDeterministic parses Vietnamese candidate messages & ignores outbound staff prompts", () => {
  const res = extractCandidateInfoDeterministic([
    {
      direction: "outbound",
      sender_name: "Tư vấn viên Lan",
      content:
        "Chào bạn, bên mình là công ty tư vấn tại Hà Nội, SĐT hotline 0988000111, email support@agency.vn. Bạn tên gì, sinh ngày bao nhiêu và muốn đi ngành nào?",
    },
    {
      direction: "inbound",
      sender_name: "WhatsApp Candidate",
      content:
        "Dạ chào chị, em tên là Nguyễn Thị Minh Anh, em là nữ, sinh ngày 18/09/2001, quê ở Việt Nam. SĐT của em 0912345678, email minhanh2001@gmail.com ạ.",
    },
    {
      direction: "inbound",
      sender_name: "WhatsApp Candidate",
      content:
        "Hiện em đang là thực tập sinh ở tỉnh Aichi, em đã có bằng JLPT N3 và đã đỗ chứng chỉ Tokutei ngành chế biến thực phẩm. Hạn visa: 2026-11-30.",
    },
  ]);

  assert.equal(res.source, "deterministic");
  assert.equal(res.confidence, "high");
  assert.ok(res.detectedCount >= 9);

  assert.equal(res.fields.full_name, "Nguyễn Thị Minh Anh");
  assert.equal(res.fields.gender, "female");
  assert.equal(res.fields.date_of_birth, "2001-09-18");
  assert.equal(res.fields.phone, "0912345678");
  assert.equal(res.fields.email, "minhanh2001@gmail.com");
  assert.equal(res.fields.nationality, "Vietnam");
  assert.equal(res.fields.jlpt_level, "N3");
  assert.equal(res.fields.tokutei_sector, "food_beverage_manufacturing");
  assert.ok(VALID_SECTOR_CODES.has(res.fields.tokutei_sector));
  assert.equal(res.fields.tokutei_cert_passed, true);
  assert.equal(res.fields.current_prefecture, "Aichi");
  assert.equal(res.fields.location_status, "japan_tts");
  assert.equal(res.fields.visa_expires_at, "2026-11-30");
  assert.ok(res.fields.notes_summary && res.fields.notes_summary.length > 10);
});

test("Intake-2: extractCandidateInfoDeterministic parses Bahasa Indonesia messages + WhatsApp JID phone hint without Mie false-positive", () => {
  const res = extractCandidateInfoDeterministic(
    [
      {
        direction: "inbound",
        sender_name: "6281298765432",
        content:
          "Halo kak, perkenalkan nama saya Rizky Pratama, jenis kelamin laki-laki, tanggal lahir 05 Mei 2000, asal Indonesia. Email: rizky.pratama@yahoo.co.id. Saya suka makan mie goreng, sudah punya JFT-Basic dan sudah lulus ujian skill test perawat lansia (kaigo). Sekarang tinggal di Jakarta.",
      },
    ],
    {
      senderPhone: "waweb:6281298765432@s.whatsapp.net",
      senderName: "WhatsApp Candidate",
      language: "id",
    }
  );

  assert.equal(res.fields.full_name, "Rizky Pratama");
  assert.equal(res.fields.phone, "+6281298765432");
  assert.equal(res.fields.email, "rizky.pratama@yahoo.co.id");
  assert.equal(res.fields.date_of_birth, "2000-05-05");
  assert.equal(res.fields.gender, "male");
  assert.equal(res.fields.nationality, "Indonesia");
  assert.equal(res.fields.jlpt_level, "JFT-Basic");
  assert.equal(res.fields.tokutei_sector, "kaigo");
  assert.equal(res.fields.tokutei_cert_passed, true);
  // "mie goreng" must NOT trigger Mie prefecture
  assert.equal(res.fields.current_prefecture ?? null, null);
  // Legacy DB enum `vietnam` represents home country / outside Japan (Indonesia)
  assert.equal(res.fields.location_status, "vietnam");
});

test("Intake-3: extractCandidateInfoDeterministic parses Japanese messages (Kanji/Kana, prefecture, student status, JLPT, sector, cert)", () => {
  const res = extractCandidateInfoDeterministic([
    {
      direction: "inbound",
      content: [
        "はじめまして。氏名は グエン・ヴァン・フン（フリガナ：グエン ヴァン フン）です。",
        "性別：男性、生年月日：1999年12月3日、ベトナム出身です。",
        "現在大阪府在住の留学生です。電話番号は 080-1234-5678、メールは hung.osaka99@example.jp です。",
        "JLPT N2を持っており、外食の特定技能1号評価試験に合格しました。在留期限は2027年3月31日です。",
      ].join("\n"),
    },
  ]);

  assert.equal(res.fields.full_name, "グエン・ヴァン・フン");
  assert.equal(res.fields.full_name_kana, "グエン ヴァン フン");
  assert.equal(res.fields.gender, "male");
  assert.equal(res.fields.date_of_birth, "1999-12-03");
  assert.equal(res.fields.nationality, "Vietnam");
  assert.equal(res.fields.current_prefecture, "Osaka");
  assert.equal(res.fields.location_status, "japan_student");
  assert.equal(res.fields.phone, "08012345678");
  assert.equal(res.fields.email, "hung.osaka99@example.jp");
  assert.equal(res.fields.jlpt_level, "N2");
  assert.equal(res.fields.tokutei_sector, "food_service");
  assert.equal(res.fields.tokutei_cert_passed, true);
  assert.equal(res.fields.visa_expires_at, "2027-03-31");
});

test("Intake-4: Sector mapping, WhatsApp JID hints, date validation, and negation guards", () => {
  assert.equal(extractPhoneFromHint("84901234567@s.whatsapp.net"), "+84901234567");
  assert.equal(extractPhoneFromHint("waweb:84901234567@c.us"), "+84901234567");
  assert.equal(extractPhoneFromHint("120363025246125486@g.us"), null);
  assert.equal(extractPhoneFromHint("123456789012345@lid"), null);

  const sectorSamples = [
    ["Em muốn đăng ký đơn xây dựng ở Tokyo, đang đi Tokutei tại Nhật", "construction", "Tokyo", "japan_tokutei"],
    ["Mình có kinh nghiệm cơ khí gia công kim loại tại Hokkaido", "industrial_manufacturing", "Hokkaido", null],
    ["Saya ingin melamar pertanian di Fukuoka", "agriculture", "Fukuoka", null],
    ["Em tìm đơn khách sạn lưu trú tại Kyoto", "accommodation", "Kyoto", null],
    ["Vệ sinh tòa nhà (ビルクリーニング) tại Kanagawa", "building_cleaning", "Kanagawa", null],
    ["Bảo dưỡng ô tô / otomotif tại Saitama", "auto_repair", "Saitama", null],
    ["Đóng tàu (造船) tại Hiroshima", "shipbuilding", "Hiroshima", null],
    ["Ngành hàng không sân bay tại Chiba", "aviation", "Chiba", null],
    ["Ngư nghiệp thủy sản (漁業)", "fishery", null, null],
  ];

  for (const [text, expectedSector, expectedPref, expectedLoc] of sectorSamples) {
    const out = extractCandidateInfoDeterministic([{ content: text }]);
    assert.equal(out.fields.tokutei_sector, expectedSector, `Failed sector for: ${text}`);
    assert.ok(VALID_SECTOR_CODES.has(out.fields.tokutei_sector));
    if (expectedPref) {
      assert.equal(out.fields.current_prefecture, expectedPref, `Failed prefecture for: ${text}`);
    }
    if (expectedLoc) {
      assert.equal(out.fields.location_status, expectedLoc, `Failed location for: ${text}`);
    }
  }

  // Invalid calendar date (31/02/2001) + negated JLPT/cert + "Việt Nam" gender guard
  const edge = extractCandidateInfoDeterministic(
    [
      {
        direction: "inbound",
        content:
          "Em ở Việt Nam, sinh ngày 31/02/2001, chưa có N3 nhưng đã có N4, chưa đỗ chứng chỉ Tokutei.",
      },
    ],
    { senderPhone: "84901234567@s.whatsapp.net", senderName: "Trần Quốc Bảo" }
  );
  assert.equal(edge.fields.full_name, "Trần Quốc Bảo");
  assert.equal(edge.fields.phone, "+84901234567");
  assert.equal(edge.fields.date_of_birth ?? null, null);
  assert.equal(edge.fields.gender ?? null, null);
  assert.equal(edge.fields.jlpt_level, "N4");
  assert.equal(edge.fields.tokutei_cert_passed, false);

  // normalizeExtractedFields rejects malformed dates/emails
  const normalized = normalizeExtractedFields({
    date_of_birth: "2001-02-29",
    email: "not-an-email",
    jlpt_level: "jft_basic",
    tokutei_sector: "food_manufacturing",
  });
  assert.equal(normalized.date_of_birth, undefined);
  assert.equal(normalized.email, undefined);
  assert.equal(normalized.jlpt_level, "JFT-Basic");
  assert.equal(normalized.tokutei_sector, "food_beverage_manufacturing");
});

test("Intake-5: buildNonDestructiveCandidatePatch preserves existing data, replaces placeholders, and supports overwriteExisting", () => {
  const existingCandidate = {
    id: "11111111-1111-4111-8111-111111111111",
    full_name: "WhatsApp Candidate",
    phone: "+84909998888",
    email: null,
    date_of_birth: "2000-01-15",
    gender: null,
    nationality: "Vietnam",
    jlpt_level: "NONE",
    tokutei_sector: "pending_classification",
    tokutei_cert_passed: false,
    location_status: "vietnam",
    current_prefecture: null,
    notes: "Ghi chú ban đầu của tư vấn viên.",
  };

  const extracted = {
    full_name: "Lê Hoàng Nam",
    phone: "+84901112222",
    email: "hoangnam@example.com",
    date_of_birth: "1999-06-20",
    gender: "male",
    nationality: "Indonesia",
    jlpt_level: "N3",
    tokutei_sector: "construction",
    tokutei_cert_passed: true,
    location_status: "japan_tts",
    current_prefecture: "Tokyo",
    notes_summary: "Ứng viên có 3 năm kinh nghiệm xây dựng tại Tokyo.",
  };

  // Non-destructive mode (default overwriteExisting: false)
  const nonDestructive = buildNonDestructiveCandidatePatch(existingCandidate, extracted, {
    overwriteExisting: false,
  });

  // Placeholders & empty fields ARE filled/replaced:
  assert.equal(nonDestructive.patch.full_name, "Lê Hoàng Nam");
  assert.equal(nonDestructive.patch.email, "hoangnam@example.com");
  assert.equal(nonDestructive.patch.gender, "male");
  assert.equal(nonDestructive.patch.jlpt_level, "N3");
  assert.equal(nonDestructive.patch.tokutei_sector, "construction");
  assert.equal(nonDestructive.patch.tokutei_cert_passed, true);
  assert.equal(nonDestructive.patch.current_prefecture, "Tokyo");
  assert.match(String(nonDestructive.patch.notes), /Ghi chú ban đầu của tư vấn viên\./);
  assert.match(String(nonDestructive.patch.notes), /\[Trích xuất\] Ứng viên có 3 năm kinh nghiệm/);

  // Already-populated non-placeholder fields are PRESERVED (not in patch):
  assert.equal(nonDestructive.patch.phone, undefined);
  assert.equal(nonDestructive.patch.date_of_birth, undefined);
  assert.equal(nonDestructive.patch.nationality, undefined);
  assert.equal(nonDestructive.patch.location_status, undefined);

  // Overwrite mode (overwriteExisting: true) replaces populated fields as well:
  const overwritten = buildNonDestructiveCandidatePatch(existingCandidate, extracted, {
    overwriteExisting: true,
  });
  assert.equal(overwritten.patch.phone, "+84901112222");
  assert.equal(overwritten.patch.date_of_birth, "1999-06-20");
  assert.equal(overwritten.patch.nationality, "Indonesia");
  assert.equal(overwritten.patch.location_status, "japan_tts");
  assert.ok(overwritten.updatedFields.includes("phone"));
  assert.ok(overwritten.updatedFields.includes("tokutei_sector"));
});

test("Excel-1: sanitizeExcelText neutralizes CSV/DDE formula injection while keeping +84901234567 phone numbers intact", () => {
  assert.equal(sanitizeExcelText(null), "");
  assert.equal(sanitizeExcelText(undefined), "");
  assert.equal(sanitizeExcelText("Nguyễn\u0000 Văn\u0007 A"), "Nguyễn Văn A");

  // Dangerous formula-injection vectors MUST be neutralized with a leading apostrophe
  const payloads = [
    "=CMD|' /C calc'!A0",
    "@SUM(1,2)",
    "-2+3",
    "+cmd|' /C notepad'!A0",
    "+cmd",
    "\t=1+1",
    "\r=HYPERLINK(\"http://evil.invalid\")",
    "  =WEBSERVICE(\"http://evil.invalid\")",
    "\n@SUM(A1:A5)",
  ];
  for (const payload of payloads) {
    const safe = sanitizeExcelText(payload);
    assert.ok(
      safe.startsWith("'"),
      `Expected formula payload ${JSON.stringify(payload)} to start with "'", got ${JSON.stringify(safe)}`
    );
  }

  // Valid international phone numbers MUST remain intact without leading apostrophe
  assert.equal(sanitizeExcelText("+84901234567"), "+84901234567");
  assert.equal(sanitizeExcelText("+6281234567890"), "+6281234567890");
  assert.equal(sanitizeExcelText("+81 90-1234-5678"), "+81 90-1234-5678");
});

test("Excel-2: buildCandidatesExcelBuffer generates valid two-sheet .xlsx parsed back by ExcelJS with translations & neutralized formulas", async () => {
  const candidates = [
    {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      candidate_code: "WA-1024",
      full_name: "Nguyễn Thị Minh Anh",
      full_name_kana: "グエン ティ ミン アン",
      phone: "+84901234567",
      email: "minhanh@example.com",
      date_of_birth: "2001-09-18",
      gender: "female",
      nationality: "Vietnam",
      jlpt_level: "N3",
      tokutei_sector: "kaigo",
      tokutei_cert_passed: true,
      location_status: "japan_tts",
      current_prefecture: "Aichi",
      visa_type: "Ginou Jisshu",
      visa_expires_at: "2026-11-30",
      source_channel: "whatsapp",
      stage: "screening",
      ai_match_score: 88,
      ai_summary_vi: "Ứng viên N3 có chứng chỉ Kaigo tại Aichi.",
      notes: "Sẵn sàng phỏng vấn tuần tới.",
      latest_message: "介護の特定技能試験に合格しました。",
      latest_message_vi: "Em đã đỗ kỳ thi kỹ năng đặc định ngành Điều dưỡng.",
      message_count: 2,
      last_message_at: "2026-12-27T08:15:00.000Z",
      created_at: "2026-12-27T08:00:00.000Z",
      updated_at: "2026-12-27T08:15:00.000Z",
    },
    {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      candidate_code: "INJ-9999",
      full_name: "=CMD|' /C calc'!A0",
      full_name_kana: "@SUM(1,2)",
      phone: "+cmd",
      email: "test@example.com",
      date_of_birth: "2000-01-01",
      gender: "male",
      nationality: "Indonesia",
      jlpt_level: "JFT-Basic",
      tokutei_sector: "food_service",
      tokutei_cert_passed: false,
      location_status: "vietnam",
      current_prefecture: null,
      visa_type: null,
      visa_expires_at: null,
      source_channel: "zalo",
      stage: "sourcing",
      ai_match_score: null,
      ai_summary_vi: "+cmd",
      notes: "-2+3",
      latest_message: "@SUM(1,2)",
      latest_message_vi: "=CMD|' /C calc'!A0",
      message_count: 1,
      last_message_at: "2026-12-27T08:20:00.000Z",
      created_at: "2026-12-27T08:20:00.000Z",
      updated_at: "2026-12-27T08:20:00.000Z",
    },
  ];

  const messages = [
    {
      id: "m1",
      created_at: "2026-12-27T08:10:00.000Z",
      candidate_code: "WA-1024",
      candidate_name: "Nguyễn Thị Minh Anh",
      candidate_phone: "+84901234567",
      channel: "whatsapp",
      direction: "inbound",
      sender_name: "Minh Anh",
      original_language: "ja",
      original_content: "介護の特定技能試験に合格しました。",
      translated_vi: "Em đã đỗ kỳ thi kỹ năng đặc định ngành Điều dưỡng.",
    },
    {
      id: "m2",
      created_at: "2026-12-27T08:20:00.000Z",
      candidate_code: "INJ-9999",
      candidate_name: "=CMD|' /C calc'!A0",
      candidate_phone: "-2+3",
      channel: "zalo",
      direction: "outbound",
      sender_name: "@SUM(1,2)",
      original_language: "id",
      original_content: "=CMD|' /C calc'!A0",
      translated_vi: "+cmd",
    },
  ];

  const buffer = await buildCandidatesExcelBuffer({
    candidates,
    messages,
    exportedBy: "recruiter@recruitment-os.test",
    filterSummary: "sector=kaigo",
  });

  assert.ok(Buffer.isBuffer(buffer));
  assert.ok(buffer.byteLength > 1000);

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const sheet1 = workbook.getWorksheet("Danh sách Ứng viên");
  const sheet2 = workbook.getWorksheet("Lịch sử Tin nhắn");
  assert.ok(sheet1, 'Expected worksheet "Danh sách Ứng viên"');
  assert.ok(sheet2, 'Expected worksheet "Lịch sử Tin nhắn"');

  // Verify Sheet 1 headers (23 columns) & frozen view
  assert.equal(sheet1.getRow(1).getCell(1).value, "STT");
  assert.equal(sheet1.getRow(1).getCell(3).value, "Họ và tên");
  assert.equal(sheet1.getRow(1).getCell(5).value, "Số điện thoại");
  assert.equal(sheet1.getRow(1).getCell(20).value, "Tin nhắn gần nhất (Gốc / Dịch VI)");
  assert.equal(sheet1.getRow(1).getCell(23).value, "Cập nhật lúc");
  assert.equal(sheet1.views[0]?.state, "frozen");
  assert.equal(sheet1.views[0]?.ySplit, 1);

  // Verify Candidate 1 row values (phone intact, Vietnamese labels, message + translation)
  const candRow1 = sheet1.getRow(2);
  assert.equal(candRow1.getCell(1).value, 1);
  assert.equal(candRow1.getCell(2).value, "WA-1024");
  assert.equal(candRow1.getCell(3).value, "Nguyễn Thị Minh Anh");
  assert.equal(candRow1.getCell(4).value, "グエン ティ ミン アン");
  assert.equal(candRow1.getCell(5).value, "+84901234567");
  assert.equal(candRow1.getCell(8).value, "Nữ");
  assert.equal(candRow1.getCell(11).value, "Điều dưỡng (Kaigo)");
  assert.equal(candRow1.getCell(12).value, "Đã đỗ");
  assert.equal(candRow1.getCell(13).value, "Tại Nhật (TTS)");
  assert.equal(candRow1.getCell(14).value, "Aichi");
  assert.equal(candRow1.getCell(19).value, 88);
  assert.match(String(candRow1.getCell(20).value), /介護の特定技能試験に合格しました。/);
  assert.match(
    String(candRow1.getCell(20).value),
    /\[Dịch VI\]: Em đã đỗ kỳ thi kỹ năng đặc định ngành Điều dưỡng\./
  );
  assert.equal(candRow1.getCell(21).value, 2);
  assert.match(String(candRow1.getCell(22).value), /Sẵn sàng phỏng vấn tuần tới\./);
  assert.match(String(candRow1.getCell(22).value), /\[Tóm tắt AI\]: Ứng viên N3/);

  // Verify Candidate 2 formula injection payloads are plain strings prefixed with "'" (never Excel formula objects)
  const candRow2 = sheet1.getRow(3);
  for (const colIdx of [3, 4, 5, 20, 22]) {
    const cellVal = candRow2.getCell(colIdx).value;
    assert.equal(typeof cellVal, "string", `Sheet 1 col ${colIdx} must be a plain string, not a formula object`);
    assert.ok(cellVal.startsWith("'"), `Sheet 1 col ${colIdx} must start with "'", got ${JSON.stringify(cellVal)}`);
  }
  assert.equal(candRow2.getCell(3).value, "'=CMD|' /C calc'!A0");
  assert.equal(candRow2.getCell(4).value, "'@SUM(1,2)");
  assert.equal(candRow2.getCell(5).value, "'+cmd");
  assert.match(String(candRow2.getCell(22).value), /^'-2\+3/);

  // Verify Sheet 2 headers (10 columns) & rows
  assert.equal(sheet2.getRow(1).getCell(1).value, "Thời gian");
  assert.equal(sheet2.getRow(1).getCell(6).value, "Chiều tin");
  assert.equal(sheet2.getRow(1).getCell(9).value, "Nội dung gốc");
  assert.equal(sheet2.getRow(1).getCell(10).value, "Bản dịch Tiếng Việt");

  const msgRow1 = sheet2.getRow(2);
  assert.equal(msgRow1.getCell(2).value, "WA-1024");
  assert.equal(msgRow1.getCell(4).value, "+84901234567");
  assert.equal(msgRow1.getCell(6).value, "Ứng viên gửi");
  assert.equal(msgRow1.getCell(9).value, "介護の特定技能試験に合格しました。");
  assert.equal(msgRow1.getCell(10).value, "Em đã đỗ kỳ thi kỹ năng đặc định ngành Điều dưỡng.");

  const msgRow2 = sheet2.getRow(3);
  assert.equal(msgRow2.getCell(3).value, "'=CMD|' /C calc'!A0");
  assert.equal(msgRow2.getCell(4).value, "'-2+3");
  assert.equal(msgRow2.getCell(6).value, "Tư vấn viên");
  assert.equal(msgRow2.getCell(7).value, "'@SUM(1,2)");
  assert.equal(msgRow2.getCell(9).value, "'=CMD|' /C calc'!A0");
  assert.equal(msgRow2.getCell(10).value, "'+cmd");
});

test("Security-1: New staff API routes are middleware-protected, strictly RLS-scoped (no admin client), rate-limited, RBAC-guarded, and no-store", () => {
  assert.equal(
    classifyRoute("/api/inbox/threads/11111111-1111-4111-8111-111111111111/extract"),
    "protected_api"
  );
  assert.equal(classifyRoute("/api/candidates/extract-text"), "protected_api");
  assert.equal(classifyRoute("/api/candidates/export"), "protected_api");

  const rlsStaffFiles = [
    "src/app/api/inbox/threads/[id]/extract/route.ts",
    "src/app/api/candidates/extract-text/route.ts",
    "src/app/api/candidates/export/route.ts",
    "src/modules/candidates/message-extraction-service.ts",
  ];

  for (const rel of rlsStaffFiles) {
    const src = read(rel);
    assert.doesNotMatch(
      src,
      /createSupabaseAdminClient/,
      `${rel} MUST NOT import or call createSupabaseAdminClient`
    );
    assert.doesNotMatch(
      src,
      /server_admin/,
      `${rel} MUST NOT contain server_admin fallback`
    );
  }

  // 1. Thread extract route checks
  const threadExtractSrc = read("src/app/api/inbox/threads/[id]/extract/route.ts");
  assert.match(threadExtractSrc, /requirePermission\(["']conversations:write["']\)/);
  assert.match(threadExtractSrc, /hasPermission\(ctx\.role,\s*["']candidates:update["']\)/);
  assert.match(threadExtractSrc, /hasPermission\(ctx\.role,\s*["']candidates:create["']\)/);
  assert.match(threadExtractSrc, /checkRateLimit\(/);
  assert.match(threadExtractSrc, /"Cache-Control":\s*"no-store"/);
  assert.match(threadExtractSrc, /ctx\.supabase/);

  // 2. Candidate raw text extract route checks
  const extractTextSrc = read("src/app/api/candidates/extract-text/route.ts");
  const extractTextRoles = extractTextSrc.match(/requireRole\(\[([\s\S]*?)\]\)/);
  assert.ok(extractTextRoles, "extract-text route must call requireRole([...])");
  assert.doesNotMatch(extractTextRoles[1], /VIEWER/);
  assert.match(extractTextSrc, /hasPermission\(ctx\.role,\s*["']candidates:create["']\)/);
  assert.match(extractTextSrc, /hasPermission\(ctx\.role,\s*["']candidates:update["']\)/);
  assert.match(extractTextSrc, /checkRateLimit\(/);
  assert.match(extractTextSrc, /"Cache-Control":\s*"no-store"/);
  assert.match(extractTextSrc, /\.eq\(["']email["']/);
  assert.match(extractTextSrc, /\.eq\(["']phone["']/);
  assert.doesNotMatch(extractTextSrc, /\.or\(/, "extract-text must use parameterized .eq() lookups, never raw .or()");

  // 3. Candidate Excel export route checks (VIEWER strictly excluded)
  const exportSrc = read("src/app/api/candidates/export/route.ts");
  const exportRoles = exportSrc.match(/requireRole\(\[([\s\S]*?)\]\)/);
  assert.ok(exportRoles, "export route must call requireRole([...])");
  assert.doesNotMatch(exportRoles[1], /VIEWER/, "VIEWER must be excluded from PII Excel export");
  for (const allowed of ["SUPER_ADMIN", "ADMIN", "RECRUITER", "CONSULTANT", "DOCUMENT_STAFF"]) {
    assert.match(exportRoles[1], new RegExp(`"${allowed}"`));
  }
  assert.match(exportSrc, /checkRateLimit\(/);
  assert.match(exportSrc, /"Cache-Control":\s*"no-store"/);
  assert.match(
    exportSrc,
    /application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet/
  );
  assert.match(exportSrc, /CANDIDATES_EXCEL_EXPORTED/);

  // 4. AI extraction service prompt-injection & fallback checks
  const aiServiceSrc = read("src/modules/candidates/message-extraction-service.ts");
  assert.match(aiServiceSrc, /import ["']server-only["']/);
  assert.match(aiServiceSrc, /<chat_transcript>/);
  assert.match(aiServiceSrc, /store:\s*false/);
});

test("Security-2: inbound-ingest auto-enriches non-destructively without autonomous send, and UI components wire extraction & Excel export cleanly", () => {
  const ingestSrc = read("src/modules/omnichannel/inbound-ingest.ts");
  assert.match(ingestSrc, /extractCandidateInfoDeterministic\(/);
  assert.match(ingestSrc, /buildNonDestructiveCandidatePatch\(/);
  assert.match(ingestSrc, /overwriteExisting:\s*false/);
  assert.match(ingestSrc, /autonomousSendAllowed:\s*false\s*as\s*const/);

  const inboxSrc = read("src/components/inbox/consultant-inbox-client.tsx");
  assert.match(inboxSrc, /ThreadExtractPanel/);
  assert.match(inboxSrc, /downloadCandidatesExcel/);
  assert.match(inboxSrc, /Xuất Excel \(\.xlsx\)/);
  assert.match(inboxSrc, /Trích xuất &amp; Lưu hồ sơ|Trích xuất & Lưu hồ sơ/);
  assert.match(inboxSrc, /Excel chat này/);

  const panelSrc = read("src/components/inbox/thread-extract-panel.tsx");
  assert.match(panelSrc, /\/api\/inbox\/threads\/\$\{threadId\}\/extract/);
  assert.match(panelSrc, /\/api\/candidates\/export\?/);
  assert.match(panelSrc, /res\.blob\(\)/);

  const candidatesClientSrc = read("src/components/candidates/candidates-client.tsx");
  assert.match(candidatesClientSrc, /MessageImportModal/);
  assert.match(candidatesClientSrc, /downloadCandidatesExcel/);
  assert.match(candidatesClientSrc, /Đọc từ tin nhắn/);
  assert.match(candidatesClientSrc, /Xuất Excel/);

  const modalSrc = read("src/components/candidates/message-import-modal.tsx");
  assert.match(modalSrc, /\/api\/candidates\/extract-text/);
  assert.match(modalSrc, /Lưu &amp; Tải Excel|Lưu & Tải Excel/);
});

test("Indonesia-1: extraction defaults unknown-comer messages to Indonesia and labels home-country location as Indonesia", () => {
  // Indonesian/English message without explicit "Indonesia" keyword still defaults to Indonesia
  const res = extractCandidateInfoDeterministic([
    {
      direction: "inbound",
      content:
        "Hello kak, my name is Dewi Lestari, N4, Kaigo. Phone 081234567890, currently looking for Tokutei Ginou work in Japan.",
    },
  ]);
  assert.equal(res.fields.nationality, "Indonesia");
  assert.equal(res.fields.full_name, "Dewi Lestari");

  // Explicit Indonesian city maps to legacy home-country enum key (`vietnam`)
  const jkt = extractCandidateInfoDeterministic([
    {
      direction: "inbound",
      content: "Halo, nama saya Andi. Sekarang tinggal di Surabaya.",
    },
  ]);
  assert.equal(jkt.fields.nationality, "Indonesia");
  assert.equal(jkt.fields.location_status, "vietnam");

  // Legacy Vietnamese text + +84 hint remain parseable for historical records
  const vn = extractCandidateInfoDeterministic(
    [{ direction: "inbound", content: "Em ở Việt Nam, muốn đi Tokutei." }],
    { senderPhone: "84901234567@s.whatsapp.net" }
  );
  assert.equal(vn.fields.nationality, "Vietnam");

  // Excel export labels the legacy `vietnam` location key as Indonesia home-country
  assert.match(read("src/modules/candidates/excel-exporter.ts"), /vietnam:\s*"Tại Indonesia"/);
});

test("Indonesia-2: Shared defaults, schemas, forms, migration, and landing copy target Indonesia", () => {
  const tokutei = read("src/lib/utils/tokutei.ts");
  assert.match(tokutei, /DEFAULT_CANDIDATE_NATIONALITY\s*=\s*"Indonesia"/);
  assert.match(tokutei, /HOME_COUNTRY_LOCATION_STATUS\s*=\s*"vietnam"/);

  const schema = read("src/modules/candidates/schema.ts");
  assert.match(schema, /DEFAULT_CANDIDATE_NATIONALITY/);
  assert.doesNotMatch(schema, /\.default\("Vietnam"\)/);

  const formModal = read("src/components/candidates/candidate-form-modal.tsx");
  assert.match(formModal, /export const COUNTRIES = \[\s*"Indonesia",/);
  assert.match(formModal, /initial\?\.nationality \?\? DEFAULT_CANDIDATE_NATIONALITY/);
  assert.match(formModal, /Tại Indonesia \/ Ngoài Nhật/);

  const importModal = read("src/components/candidates/message-import-modal.tsx");
  assert.match(importModal, /nationality: DEFAULT_CANDIDATE_NATIONALITY/);
  assert.match(importModal, /useState<SourceChannelValue>\("whatsapp"\)/);

  const panel = read("src/components/inbox/thread-extract-panel.tsx");
  assert.match(panel, /export const EXTRACT_NATIONALITIES = \[\s*"Indonesia",/);
  assert.match(panel, /Tại Indonesia \/ Ngoài Nhật/);

  const extractTextRoute = read("src/app/api/candidates/extract-text/route.ts");
  assert.match(extractTextRoute, /ef\.nationality \|\| DEFAULT_CANDIDATE_NATIONALITY/);

  const threadExtractRoute = read("src/app/api/inbox/threads/[id]/extract/route.ts");
  assert.match(threadExtractRoute, /ef\.nationality \|\| DEFAULT_CANDIDATE_NATIONALITY/);

  const n8nRoute = read("src/app/api/webhooks/n8n/candidate-intake/route.ts");
  assert.match(n8nRoute, /default\(DEFAULT_CANDIDATE_NATIONALITY\)/);

  const ingest = read("src/modules/omnichannel/inbound-ingest.ts");
  assert.match(ingest, /return DEFAULT_CANDIDATE_NATIONALITY/);

  const migration = read(
    "supabase/migrations/202612270010_indonesia_default_nationality.sql"
  );
  assert.match(migration, /ALTER COLUMN nationality SET DEFAULT 'Indonesia'/);

  const landing = read("src/components/landing/landing-page-client.tsx");
  assert.match(landing, /từ Indonesia đến COE\/Visa Nhật Bản/);
  assert.match(landing, /Dịch Indonesia ↔ Việt tự động/);

  const seed = read("supabase/seed.sql");
  assert.match(seed, /'Indonesia'/);
  assert.match(seed, /\+6281234567001/);
});
