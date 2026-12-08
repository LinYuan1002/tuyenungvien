import "server-only";
import { z } from "zod";
import {
  classifyGeminiError,
  GEMINI_MODELS,
  getGeminiClient,
} from "@/lib/ai/gemini";
import { formatKnowledgeBaseForPrompt } from "@/lib/ai/knowledge-base";

export const screeningResultSchema = z.object({
  eligibility_status: z.enum([
    "QUALIFIED",
    "NEEDS_VERIFICATION",
    "NOT_ELIGIBLE",
  ]),
  match_score: z.number().min(0).max(100),
  recommended_stage: z.enum(["sourcing", "screening", "rirekisho"]),
  priority: z.enum(["high", "medium", "low"]),
  summary_vi: z.string().min(1),
  summary_ja: z.string().min(1),
  missing_requirements: z.array(z.string()).default([]),
  risk_flags: z.array(z.string()).default([]),
});

export type ScreeningResult = z.infer<typeof screeningResultSchema>;

export interface ScreeningRunOutput {
  result: ScreeningResult;
  model: string;
  attempts: number;
  latencyMs: number;
  totalTokens: number | null;
}

const SCREENING_JSON_SCHEMA = {
  type: "object",
  properties: {
    eligibility_status: {
      type: "string",
      enum: ["QUALIFIED", "NEEDS_VERIFICATION", "NOT_ELIGIBLE"],
    },
    match_score: { type: "number" },
    recommended_stage: {
      type: "string",
      enum: ["sourcing", "screening", "rirekisho"],
    },
    priority: {
      type: "string",
      enum: ["high", "medium", "low"],
    },
    summary_vi: { type: "string" },
    summary_ja: { type: "string" },
    missing_requirements: {
      type: "array",
      items: { type: "string" },
    },
    risk_flags: {
      type: "array",
      items: { type: "string" },
    },
  },
  required: [
    "eligibility_status",
    "match_score",
    "recommended_stage",
    "priority",
    "summary_vi",
    "summary_ja",
    "missing_requirements",
    "risk_flags",
  ],
} as const;

export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  options: { maxAttempts?: number; baseDelayMs?: number } = {}
): Promise<{ value: T; attempts: number }> {
  const maxAttempts = options.maxAttempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 600;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const value = await fn(attempt);
      return { value, attempts: attempt };
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message.toLowerCase() : "";
      const isTransient =
        msg.includes("503") ||
        msg.includes("429") ||
        msg.includes("high demand") ||
        msg.includes("service_unavailable") ||
        msg.includes("unusable") ||
        msg.includes("fetch failed") ||
        msg.includes("timeout");

      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, baseDelayMs * attempt));
    }
  }

  throw lastError;
}

export async function runCandidateScreeningAI(candidate: {
  candidate_code?: string | null;
  full_name: string;
  nationality: string;
  jlpt_level: string;
  tokutei_sector: string;
  tokutei_cert_passed: boolean;
  location_status: string;
  current_prefecture?: string | null;
  visa_expires_at?: string | null;
  notes?: string | null;
}): Promise<ScreeningRunOutput> {
  const primaryModel =
    process.env.GEMINI_MODEL_FAST?.trim() || GEMINI_MODELS.fast;
  const models = Array.from(
    new Set([primaryModel, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"])
  );

  const client = getGeminiClient();
  const startedAt = Date.now();
  let usedModel = primaryModel;

  const systemInstruction = [
    "Bạn là Screening AI của Recruitment OS chuyên sàng lọc hồ sơ ứng viên Kỹ năng đặc định Nhật Bản (Tokutei Ginou).",
    "NHIỆM VỤ: Đánh giá nhanh điều kiện cơ bản Tokutei dựa trên Knowledge Base, chấm điểm mức độ sẵn sàng (0-100), đề xuất giai đoạn pipeline ban đầu (`sourcing`, `screening`, hoặc `rirekisho`), và tóm tắt ngắn gọn song ngữ Việt-Nhật.",
    "QUY TẮC:",
    "- Không tự bịa thông tin không có trong hồ sơ.",
    "- Không đưa ra kết luận pháp lý; nếu thấy rủi ro visa/thiếu chứng chỉ thì ghi vào `risk_flags` và chọn `NEEDS_VERIFICATION`.",
    "- CHỈ TRẢ VỀ JSON HỢP LỆ THEO SCHEMA.",
    "",
    "KNOWLEDGE BASE:",
    formatKnowledgeBaseForPrompt(),
  ].join("\n");

  const input = [
    `HỌ TÊN: ${candidate.full_name}`,
    `MÃ HỒ SƠ: ${candidate.candidate_code ?? "N/A"}`,
    `QUỐC TỊCH: ${candidate.nationality}`,
    `TIẾNG NHẬT: ${candidate.jlpt_level}`,
    `NGÀNH TOKUTEI: ${candidate.tokutei_sector}`,
    `CHỨNG CHỈ TAY NGHỀ: ${candidate.tokutei_cert_passed ? "Đã đỗ" : "Chưa có / chưa xác minh"}`,
    `TÌNH TRẠNG CƯ TRÚ: ${candidate.location_status}${candidate.current_prefecture ? ` (${candidate.current_prefecture})` : ""}`,
    `HẠN VISA: ${candidate.visa_expires_at ?? "Không có"}`,
    `GHI CHÚ: ${candidate.notes ?? "Không có"}`,
  ].join("\n");

  try {
    const { value: interaction, attempts } = await withRetry(
      async (attempt) => {
        const model = models[Math.min(attempt - 1, models.length - 1)] ?? primaryModel;
        usedModel = model;
        return client.interactions.create({
          model,
          system_instruction: systemInstruction,
          input,
          store: false,
          response_format: SCREENING_JSON_SCHEMA as unknown as Record<string, unknown>,
          generation_config: {
            max_output_tokens: 1024,
            temperature: 0.1,
          },
        });
      },
      { maxAttempts: 3, baseDelayMs: 700 }
    );

    const raw = (interaction.output_text ?? "").trim();
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      const match = raw.match(/\{[\s\S]*\}/);
      if (!match) {
        throw new Error("Screening AI không trả về JSON hợp lệ.");
      }
      parsed = JSON.parse(match[0]);
    }

    const result = screeningResultSchema.parse(parsed);

    return {
      result,
      model: usedModel,
      attempts,
      latencyMs: Date.now() - startedAt,
      totalTokens:
        typeof interaction.usage?.total_tokens === "number"
          ? interaction.usage.total_tokens
          : null,
    };
  } catch (error) {
    throw classifyGeminiError(error, usedModel);
  }
}
