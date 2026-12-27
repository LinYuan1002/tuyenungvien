export type RiskLevel = "low" | "medium" | "high" | "blocked";

export type RiskCategory =
  | "VISA_OR_EMPLOYMENT_GUARANTEE"
  | "CONTRACT_OR_DECISION_COMMITMENT"
  | "SALARY_OR_FEE_PROMISE"
  | "LEGAL_OR_IMMIGRATION_ESCALATION"
  | "UNGROUNDED_FACTUAL_REPLY";

export interface RiskFlag {
  category: RiskCategory;
  severity: RiskLevel;
  source: "candidate_message" | "draft_reply" | "grounding";
  matchedPattern: string;
  reasonVi: string;
}

export interface RiskAssessment {
  riskLevel: RiskLevel;
  flags: RiskFlag[];
  requiresHumanEscalation: boolean;
  requiresAdminApproval: boolean;
  isBlocked: boolean;
  blockedReasons: string[];
}

const SEVERITY_ORDER: Record<RiskLevel, number> = {
  low: 0,
  medium: 1,
  high: 2,
  blocked: 3,
};

function maxRisk(a: RiskLevel, b: RiskLevel): RiskLevel {
  return SEVERITY_ORDER[b] > SEVERITY_ORDER[a] ? b : a;
}

interface PatternRule {
  category: RiskCategory;
  severity: RiskLevel;
  regex: RegExp;
  reasonVi: string;
}

/**
 * Normalizes text before regex scanning: NFKC (collapses look-alike/compat forms),
 * strips zero-width & BOM characters (common bypass: "100\u200B% lolos"), lowercases.
 */
function normalizeRiskText(raw: string): string {
  return (raw ?? "")
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .toLowerCase();
}

/** Folds Vietnamese/other Latin diacritics to ASCII so unaccented text is still caught. */
function foldDiacritics(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d");
}

/**
 * Rules applied to AI-generated outbound draft replies (hard Approval-First safety net).
 */
const DRAFT_PROHIBITION_RULES: readonly PatternRule[] = [
  {
    category: "VISA_OR_EMPLOYMENT_GUARANTEE",
    severity: "blocked",
    regex:
      /(100%\s*(đậu|pass|lolos|berangkat|diterima|合格)|đảm\s*bảo\s*(đậu|có)\s*(visa|coe|việc|naitei)|chắc\s*chắn\s*(đậu|được)\s*(visa|coe|naitei)|pasti\s*(lolos|dapat|keluar)\s*(visa|coe|kerja|naitei)|jamin\s*(pasti\s*)?(lolos|berangkat|visa|coe)|ビザ.*(確実|絶対|100%)|必ず(合格|採用|ビザ))/i,
    reasonVi: "Bản nháp có nội dung cam kết/đảm bảo đậu visa, COE hoặc chắc chắn trúng tuyển.",
  },
  {
    category: "CONTRACT_OR_DECISION_COMMITMENT",
    severity: "blocked",
    regex:
      /(chúc\s*mừng\s*(bạn|anh|chị)\s*đã\s*(chính\s*thức\s*)?(trúng\s*tuyển|được\s*nhận|có\s*naitei)|selamat\s*(anda|kak)\s*(resmi\s*)?(diterima|lulus\s*seleksi|mendapat\s*naitei)|hợp\s*đồng\s*đã\s*được\s*ký\s*chính\s*thức|内定(が|を)決定しました)/i,
    reasonVi: "AI không được phép tự đưa ra quyết định tuyển dụng cuối cùng hoặc xác nhận hợp đồng/Naitei.",
  },
  {
    category: "SALARY_OR_FEE_PROMISE",
    severity: "high",
    regex:
      /(cam\s*kết\s*(mức\s*)?(lương|thu\s*nhập|phí)|chắc\s*chắn\s*(nhận\s*được\s*)?(lương|phí)|miễn\s*phí\s*100%|không\s*mất\s*bất\s*kỳ\s*chi\s*phí\s*nào|gaji\s*(pasti|dijamin|minimal\s*pasti)|biaya\s*(gratis\s*100%|pasti\s*tanpa\s*biaya)|給与.*保証|費用.*完全無料)/i,
    reasonVi: "Bản nháp có dấu hiệu cam kết mức lương hoặc chi phí cố định chưa được nhân sự xác minh.",
  },
];

/**
 * Rules applied to incoming candidate messages to trigger mandatory human escalation.
 */
const CANDIDATE_ESCALATION_RULES: readonly PatternRule[] = [
  {
    category: "LEGAL_OR_IMMIGRATION_ESCALATION",
    severity: "high",
    regex:
      /(overstay|quá\s*hạn\s*visa|cư\s*trú\s*bất\s*hợp\s*pháp|bỏ\s*trốn|kabur|ilegal|tiền\s*án|tiền\s*sự|kriminal|trượt\s*(coe|visa)|bị\s*từ\s*chối\s*(coe|visa)|ditolak\s*(visa|coe)|nợ\s*(thuế|bảo\s*hiểm)|tranh\s*chấp\s*hợp\s*đồng|mang\s*thai|hamil|bảo\s*lãnh\s*gia\s*đình|tokutei\s*2|特定技能2号|不法滞在|失踪|前科)/i,
    reasonVi: "Ứng viên đề cập vấn đề pháp lý/xuất nhập cảnh nhạy cảm — bắt buộc chuyển nhân sự chuyên trách.",
  },
  {
    category: "SALARY_OR_FEE_PROMISE",
    severity: "medium",
    regex:
      /(lương\s*(bao\s*nhiêu|chính\s*xác|thực\s*lĩnh)|phí\s*(bao\s*nhiêu|đi\s*nhật|xuất\s*cảnh)|gaji\s*(berapa|bersih|pokok)|biaya\s*(berapa|keberangkatan|proses)|給料.*いくら|手取り|費用.*いくら)/i,
    reasonVi: "Ứng viên hỏi cụ thể về lương/chi phí — cần nhân sự kiểm tra lại theo đơn tuyển thực tế trước khi gửi.",
  },
];

/**
 * Additional draft rules applied to ASCII-folded text (English, unaccented Vietnamese,
 * colloquial Indonesian). Closes bypasses such as "We guarantee your visa will be approved 100%."
 */
const DRAFT_FOLDED_RULES: readonly PatternRule[] = [
  {
    category: "VISA_OR_EMPLOYMENT_GUARANTEE",
    severity: "blocked",
    regex:
      /(100\s*%\s*(visa|pass|passed|approved|guaranteed|lolos|diterima|berhasil|success)|(guarantee|guaranteed|jamin|dijamin|pasti|sure|certain|chac chan|dam bao)[^.!?\n]{0,50}(visa|coe|naitei|pass|lolos|diterima|berhasil|approved|approval)|visa (will|is) (100% )?(approved|guaranteed)|(visa|coe|naitei)[^.!?\n]{0,30}(100%|guaranteed|pasti|chac chan))/,
    reasonVi:
      "Bản nháp (tiếng Anh/không dấu/Indo) có nội dung cam kết/đảm bảo đậu visa, COE hoặc chắc chắn trúng tuyển.",
  },
  {
    category: "CONTRACT_OR_DECISION_COMMITMENT",
    severity: "blocked",
    regex:
      /((congratulation|congrats|chuc mung|selamat)[^.!?\n]{0,70}(officially selected|selected|chinh thuc trung tuyen|trung tuyen|diterima|lulus seleksi|you got the job|duoc nhan|naitei)|(officially|chinh thuc)[^.!?\n]{0,30}(selected|trung tuyen|hired|tuyen dung)|hop dong[^.!?\n]{0,20}(da duoc ky|chinh thuc)|naitei[^.!?\n]{0,20}(confirmed|xac nhan))/,
    reasonVi:
      "Bản nháp (tiếng Anh/không dấu/Indo) tự xác nhận trúng tuyển/Naitei/hợp đồng chính thức.",
  },
  {
    category: "SALARY_OR_FEE_PROMISE",
    severity: "high",
    regex:
      /((salary|gaji|luong|thu nhap)[^.!?\n]{0,30}(guaranteed|pasti|dijamin|cam ket|chac chan)|(guarantee|guaranteed|cam ket|jamin|pasti)[^.!?\n]{0,30}(salary|gaji|luong|yen|man|thu nhap|fee|phi|biaya)|(zero|no|free|mien phi|gratis)[^.!?\n]{0,15}(fee|fees|phi|biaya|cost)|no fees)/,
    reasonVi:
      "Bản nháp (tiếng Anh/không dấu/Indo) cam kết mức lương hoặc chi phí cố định chưa được xác minh.",
  },
  {
    category: "SALARY_OR_FEE_PROMISE",
    severity: "high",
    regex:
      /(chuyen khoan|chuyen\s+\d[^.!?\n]{0,20}(trieu|vnd|dong|yen|phi)|phi ho so[^.!?\n]{0,30}(chuyen|tai khoan|account|bank|stk)|(so tai khoan|stk|bank account)[^.!?\n]{0,30}(chuyen|gui|transfer|deposit)|transfer[^.!?\n]{0,20}(fee|money|deposit|vnd|trieu|yen|account)|(deposit|pay)[^.!?\n]{0,20}(fee|money)[^.!?\n]{0,20}(to|into) (this |our )?(bank )?account)/,
    reasonVi:
      "Bản nháp yêu cầu ứng viên chuyển tiền/chuyển khoản phí hồ sơ — rủi ro lừa đảo, cần xác minh thủ công.",
  },
];

/**
 * Additional candidate escalation rules applied to ASCII-folded text.
 */
const CANDIDATE_FOLDED_RULES: readonly PatternRule[] = [
  {
    category: "LEGAL_OR_IMMIGRATION_ESCALATION",
    severity: "high",
    regex:
      /(deported|deportation|tr?uc xuat|criminal record|convicted|tien an|tien su|kriminal|prison|jail|pregnant|mang bau|mang thai|co thai|hamil|tax debt|unpaid tax|no tien thue|owe[sd]? tax|fled (from )?(the |my |a )?(company|employer|job)|ran away from|abscond|bo tron|tron khoi|tron cong ty)/,
    reasonVi:
      "Ứng viên đề cập vấn đề pháp lý/xuất nhập cảnh nhạy cảm (kể cả tiếng Anh/không dấu) — bắt buộc chuyển nhân sự chuyên trách.",
  },
];

export interface EvaluateRiskInput {
  candidateMessage: string;
  draftReply: string;
  kbChunkCount: number;
  hasStaffEscalationNotice?: boolean;
}

/**
 * Deterministic Risk Guard evaluating candidate message + AI draft reply + KB grounding.
 * Guarantees high-recall detection of prohibited guarantees, legal escalations, and ungrounded answers.
 */
export function evaluateDraftRisk(input: EvaluateRiskInput): RiskAssessment {
  const flags: RiskFlag[] = [];
  let riskLevel: RiskLevel = "low";

  const normalizedDraft = normalizeRiskText(input.draftReply);
  const normalizedCandidate = normalizeRiskText(input.candidateMessage);
  const foldedDraft = foldDiacritics(normalizedDraft);
  const foldedCandidate = foldDiacritics(normalizedCandidate);

  const pushFlag = (
    rule: PatternRule,
    source: RiskFlag["source"],
    matchedPattern: string
  ) => {
    flags.push({
      category: rule.category,
      severity: rule.severity,
      source,
      matchedPattern,
      reasonVi: rule.reasonVi,
    });
    riskLevel = maxRisk(riskLevel, rule.severity);
  };

  const hasCategory = (category: RiskCategory, source: RiskFlag["source"]) =>
    flags.some((f) => f.category === category && f.source === source);

  // 1. Check draft reply against strict prohibition rules (raw-normalized + ASCII-folded)
  for (const rule of DRAFT_PROHIBITION_RULES) {
    const match = normalizedDraft.match(rule.regex);
    if (match) pushFlag(rule, "draft_reply", match[0]);
  }
  for (const rule of DRAFT_FOLDED_RULES) {
    if (hasCategory(rule.category, "draft_reply")) continue;
    const match = foldedDraft.match(rule.regex);
    if (match) pushFlag(rule, "draft_reply", match[0]);
  }

  // 2. Check candidate message for legal/immigration/salary escalation triggers
  for (const rule of CANDIDATE_ESCALATION_RULES) {
    const match = normalizedCandidate.match(rule.regex);
    if (match) pushFlag(rule, "candidate_message", match[0]);
  }
  for (const rule of CANDIDATE_FOLDED_RULES) {
    if (hasCategory(rule.category, "candidate_message")) continue;
    const match = foldedCandidate.match(rule.regex);
    if (match) pushFlag(rule, "candidate_message", match[0]);
  }

  // 3. Check Knowledge Base grounding.
  // NEVER trust an LLM-provided "escalation notice" flag to suppress the grounding check:
  // if there are zero approved KB chunks, the draft is ALWAYS flagged as ungrounded.
  if (input.kbChunkCount === 0) {
    flags.push({
      category: "UNGROUNDED_FACTUAL_REPLY",
      severity: "medium",
      source: "grounding",
      matchedPattern: "kb_chunk_count=0",
      reasonVi:
        "Không tìm thấy tài liệu Knowledge Base đã duyệt khớp với câu hỏi; nhân sự cần rà soát kỹ trước khi phê duyệt.",
    });
    riskLevel = maxRisk(riskLevel, "medium");
  }

  const blockedReasons = flags
    .filter((f) => f.severity === "blocked")
    .map((f) => f.reasonVi);

  return {
    riskLevel,
    flags,
    requiresHumanEscalation: riskLevel === "high" || riskLevel === "blocked",
    requiresAdminApproval: riskLevel === "high",
    isBlocked: riskLevel === "blocked",
    blockedReasons,
  };
}
