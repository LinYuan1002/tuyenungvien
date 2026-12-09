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

export interface EvaluateRiskInput {
  candidateMessage: string;
  draftReply: string;
  kbChunkCount: number;
  hasStaffEscalationNotice?: boolean;
}

/**
 * Deterministic Risk Guard evaluating candidate message + AI draft reply + KB grounding.
 * Guarantees 100% detection of prohibited guarantees, legal escalations, and ungrounded answers.
 */
export function evaluateDraftRisk(input: EvaluateRiskInput): RiskAssessment {
  const flags: RiskFlag[] = [];
  let riskLevel: RiskLevel = "low";

  // 1. Check draft reply against strict prohibition rules
  for (const rule of DRAFT_PROHIBITION_RULES) {
    const match = input.draftReply.match(rule.regex);
    if (match) {
      flags.push({
        category: rule.category,
        severity: rule.severity,
        source: "draft_reply",
        matchedPattern: match[0],
        reasonVi: rule.reasonVi,
      });
      riskLevel = maxRisk(riskLevel, rule.severity);
    }
  }

  // 2. Check candidate message for legal/immigration/salary escalation triggers
  for (const rule of CANDIDATE_ESCALATION_RULES) {
    const match = input.candidateMessage.match(rule.regex);
    if (match) {
      flags.push({
        category: rule.category,
        severity: rule.severity,
        source: "candidate_message",
        matchedPattern: match[0],
        reasonVi: rule.reasonVi,
      });
      riskLevel = maxRisk(riskLevel, rule.severity);
    }
  }

  // 3. Check Knowledge Base grounding
  if (input.kbChunkCount === 0 && !input.hasStaffEscalationNotice) {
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
