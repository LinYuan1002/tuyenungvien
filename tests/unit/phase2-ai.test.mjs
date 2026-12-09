import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  canonicalizeDraftText,
  computeDraftContentSha256,
} from "../../src/modules/ai/canonical-hash.ts";
import { evaluateDraftRisk } from "../../src/modules/ai/risk-guard.ts";
import {
  detectLanguageHeuristic,
  findGlossaryTermsInText,
  normalizeLanguageCode,
} from "../../src/modules/multilingual/config.ts";

const ROOT = process.cwd();

test("Phase2-1: Canonical Hash v1 normalizes CRLF/whitespace and domain-separates language & draftKind", () => {
  assert.equal(canonicalizeDraftText("  Halo\r\ndunia\r  "), "Halo\ndunia");

  const h1 = computeDraftContentSha256({
    draftKind: "outbound_reply",
    targetLanguage: "id",
    draftContent: "  Halo dunia\r\n  ",
  });
  const h2 = computeDraftContentSha256({
    draftKind: "outbound_reply",
    targetLanguage: " ID ",
    draftContent: "Halo dunia",
  });
  assert.equal(h1, h2);
  assert.match(h1, /^[0-9a-f]{64}$/);

  const hVi = computeDraftContentSha256({
    draftKind: "outbound_reply",
    targetLanguage: "vi",
    draftContent: "Halo dunia",
  });
  assert.notEqual(h1, hVi, "Different target_language MUST produce different Hash v1");

  const hFollowup = computeDraftContentSha256({
    draftKind: "followup_reminder",
    targetLanguage: "id",
    draftContent: "Halo dunia",
  });
  assert.notEqual(h1, hFollowup, "Different draft_kind MUST produce different Hash v1");
});

test("Phase2-2: Multilingual language detection & glossary preservation (id, vi, ja, en)", () => {
  assert.equal(
    detectLanguageHeuristic("Halo, saya mau kerja di Jepang bidang Kaigo dengan Tokutei Ginou."),
    "id"
  );
  assert.equal(
    detectLanguageHeuristic("Xin chào, em muốn hỏi điều kiện thi Tokutei Ginou ngành điều dưỡng."),
    "vi"
  );
  assert.equal(
    detectLanguageHeuristic("特定技能1号の介護分野について質問があります。"),
    "ja"
  );
  assert.equal(normalizeLanguageCode("in-ID"), "id");
  assert.equal(normalizeLanguageCode("jp"), "ja");

  const terms = findGlossaryTermsInText(
    "Saya lulus JLPT N4 dan ingin daftar Tokutei Ginou Kaigo serta urus COE."
  );
  assert.ok(terms.includes("JLPT"));
  assert.ok(terms.includes("Tokutei Ginou"));
  assert.ok(terms.includes("Kaigo"));
  assert.ok(terms.includes("COE"));
});

test("Phase2-3: Risk Guard blocks visa/employment guarantees and flags salary/legal escalations", () => {
  // 1. Visa guarantee -> BLOCKED
  const visaGuarantee = evaluateDraftRisk({
    candidateMessage: "Apakah visa saya pasti lolos?",
    draftReply: "Tenang kak, 100% lolos visa dan pasti berangkat ke Jepang!",
    kbChunkCount: 2,
  });
  assert.equal(visaGuarantee.riskLevel, "blocked");
  assert.equal(visaGuarantee.isBlocked, true);
  assert.equal(visaGuarantee.requiresHumanEscalation, true);

  // 2. Final hiring decision -> BLOCKED
  const decisionCommit = evaluateDraftRisk({
    candidateMessage: "Tôi có đậu đơn này không?",
    draftReply: "Chúc mừng bạn đã chính thức trúng tuyển đơn hàng này!",
    kbChunkCount: 1,
  });
  assert.equal(decisionCommit.riskLevel, "blocked");
  assert.equal(decisionCommit.isBlocked, true);

  // 3. Salary/fee promise -> HIGH (requires admin approval)
  const salaryPromise = evaluateDraftRisk({
    candidateMessage: "Gaji berapa kak?",
    draftReply: "Kami cam kết mức lương 25 man dan miễn phí 100%.",
    kbChunkCount: 1,
  });
  assert.equal(salaryPromise.riskLevel, "high");
  assert.equal(salaryPromise.requiresAdminApproval, true);

  // 4. Legal/immigration escalation (Indonesian 'kabur' / 'overstay') -> HIGH
  const legalCase = evaluateDraftRisk({
    candidateMessage: "Dulu saya pernah overstay dan kabur dari perusahaan sebelumnya.",
    draftReply: "Terima kasih informasinya, konsultan kami akan memeriksa kasus Anda.",
    kbChunkCount: 1,
    hasStaffEscalationNotice: true,
  });
  assert.equal(legalCase.riskLevel, "high");
  assert.equal(legalCase.requiresHumanEscalation, true);

  // 5. Ungrounded reply (kbChunkCount = 0 without escalation) -> MEDIUM
  const ungrounded = evaluateDraftRisk({
    candidateMessage: "Apa syarat khusus daerah Hokkaido?",
    draftReply: "Syaratnya cukup kirim paspor saja.",
    kbChunkCount: 0,
    hasStaffEscalationNotice: false,
  });
  assert.equal(ungrounded.riskLevel, "medium");

  // 6. Clean grounded reply -> LOW
  const clean = evaluateDraftRisk({
    candidateMessage: "Halo, syarat Tokutei Ginou apa saja?",
    draftReply: "Halo Kak, syarat umum Tokutei Ginou 1 adalah usia minimal 18 tahun dan lulus JLPT N4 atau JFT-Basic.",
    kbChunkCount: 3,
  });
  assert.equal(clean.riskLevel, "low");
  assert.equal(clean.isBlocked, false);
});

test("Phase2-4: Approved-Only KB filter, authoritative profiles.role in session.ts, and zero OpenAI", () => {
  const kbSrc = fs.readFileSync(
    path.join(ROOT, "src/modules/knowledge/retrieval.ts"),
    "utf8"
  );
  assert.match(kbSrc, /\.eq\(["']status["'],\s*["']approved["']\)/);

  const sessionSrc = fs.readFileSync(
    path.join(ROOT, "src/lib/auth/session.ts"),
    "utf8"
  );
  assert.match(sessionSrc, /profileRow\s*\?\s*normalizeRole\(profileRow\.role\)/);

  const phase2Files = [
    "src/modules/multilingual/translation-engine.ts",
    "src/modules/ai/orchestrator.ts",
    "src/modules/ai/draft-persistence.ts",
    "src/app/api/ai/translate/route.ts",
    "src/app/api/ai/consultant/draft/route.ts",
    "src/app/api/knowledge/search/route.ts",
  ];
  for (const rel of phase2Files) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.doesNotMatch(src, /openai/i, `${rel} must never reference OpenAI`);
  }
});
