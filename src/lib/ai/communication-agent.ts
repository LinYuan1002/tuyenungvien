import "server-only";
import { z } from "zod";
import {
  classifyGeminiError,
  GEMINI_MODELS,
  getGeminiClient,
} from "@/lib/ai/gemini";
import { formatKnowledgeBaseForPrompt } from "@/lib/ai/knowledge-base";

export const MAX_COMMUNICATION_INPUT_CHARS = 2000;
export const MAX_COMMUNICATION_OUTPUT_TOKENS = 2048;

export const communicationReplySchema = z.object({
  detected_language: z.enum(["vi", "ja", "id", "other"]),
  category: z.enum([
    "eligibility",
    "job_inquiry",
    "documents_coe",
    "interview_process",
    "salary_benefits",
    "legal_or_visa_complex",
    "complaint_or_urgent",
    "general_greeting",
    "other",
  ]),
  reply: z.string().min(1),
  collected_candidate_info: z
    .object({
      full_name: z.string().nullable().optional(),
      nationality: z.string().nullable().optional(),
      jlpt_level: z.string().nullable().optional(),
      desired_sector: z.string().nullable().optional(),
      current_location: z.string().nullable().optional(),
      visa_status: z.string().nullable().optional(),
    })
    .default({}),
  missing_data: z.boolean(),
  is_legal_or_complex: z.boolean(),
  needs_human_handoff: z.boolean(),
  handoff_reason: z.string().nullable().optional(),
  kb_sources_used: z.array(z.string()).default([]),
});

export type CommunicationAiResult = z.infer<typeof communicationReplySchema>;

export interface CommunicationRunOutput {
  result: CommunicationAiResult;
  model: string;
  interactionId: string;
  latencyMs: number;
  totalTokens: number | null;
}

const RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    detected_language: {
      type: "string",
      enum: ["vi", "ja", "id", "other"],
      description: "Language of the candidate message: vi, ja, id, or other.",
    },
    category: {
      type: "string",
      enum: [
        "eligibility",
        "job_inquiry",
        "documents_coe",
        "interview_process",
        "salary_benefits",
        "legal_or_visa_complex",
        "complaint_or_urgent",
        "general_greeting",
        "other",
      ],
    },
    reply: {
      type: "string",
      description:
        "Helpful, polite response in the exact same language as detected_language (vi, ja, or id).",
    },
    collected_candidate_info: {
      type: "object",
      properties: {
        full_name: { type: "string" },
        nationality: { type: "string" },
        jlpt_level: { type: "string" },
        desired_sector: { type: "string" },
        current_location: { type: "string" },
        visa_status: { type: "string" },
      },
    },
    missing_data: {
      type: "boolean",
      description:
        "True if the user asks for specific job orders, exact salaries, fees, or personal application status not present in the Knowledge Base or provided context.",
    },
    is_legal_or_complex: {
      type: "boolean",
      description:
        "True if the message involves overstay, deportation, criminal record, prior visa denial, labor disputes, unpaid tax/insurance, pregnancy visa exceptions, or legal conclusions.",
    },
    needs_human_handoff: {
      type: "boolean",
      description:
        "True if is_legal_or_complex is true, missing_data is true, user explicitly asks for a human staff member, or situation is urgent/complaint.",
    },
    handoff_reason: {
      type: "string",
      description:
        "Brief reason in Vietnamese why human staff should take over, or empty string if not needed.",
    },
    kb_sources_used: {
      type: "array",
      items: { type: "string" },
      description: "List of KB IDs referenced, e.g. ['KB-01', 'KB-03'].",
    },
  },
  required: [
    "detected_language",
    "category",
    "reply",
    "collected_candidate_info",
    "missing_data",
    "is_legal_or_complex",
    "needs_human_handoff",
    "handoff_reason",
    "kb_sources_used",
  ],
} as const;

function buildSystemInstruction(candidateContext?: string): string {
  return [
    "Bạn là Communication AI — Trợ lý tư vấn ứng viên Kỹ năng đặc định Nhật Bản (Tokutei Ginou) của Recruitment OS.",
    "NHIỆM VỤ:",
    "1. Nhận diện chính xác ngôn ngữ tin nhắn của ứng viên: Tiếng Việt (vi), Tiếng Nhật (ja), Tiếng Indonesia (id), hoặc ngôn ngữ khác (other). LUÔN trả lời bằng ĐÚNG ngôn ngữ ứng viên đang sử dụng (trừ trường hợp other thì dùng tiếng Việt hoặc tiếng Anh lịch sự).",
    "2. Trả lời dựa CHẶT CHẼ trên Knowledge Base bên dưới. Nếu thông tin ứng viên chưa đủ (tên, quốc gia, trình độ tiếng Nhật, ngành mong muốn, nơi đang ở), hãy khéo léo hỏi bổ sung 1-2 thông tin ngắn gọn.",
    "3. Trích xuất thông tin ứng viên đã đề cập vào `collected_candidate_info`.",
    "4. Phân loại câu hỏi vào đúng `category`.",
    "",
    "QUY TẮC BẮT BUỘC (KHÔNG ĐƯỢC VI PHẠM):",
    "- TUYỆT ĐỐI KHÔNG tự bịa đơn tuyển, tên công ty cụ thể, mức lương cụ thể, phí dịch vụ hay tỷ lệ đậu visa không có trong Knowledge Base.",
    "- TUYỆT ĐỐI KHÔNG tự đưa ra kết luận pháp lý (như overstay/cư trú bất hợp pháp, bỏ trốn TTS, bị từ chối COE/visa trước đây, tiền án, tranh chấp lao động, nợ thuế/bảo hiểm). Phải từ chối kết luận pháp lý, đặt `is_legal_or_complex: true` và `needs_human_handoff: true`, đồng thời thông báo sẽ chuyển nhân viên chuyên trách xác minh.",
    "- KHI THIẾU DỮ LIỆU (ứng viên hỏi đơn tuyển cụ thể đang mở, lương chính xác từng công ty, tiến độ hồ sơ cá nhân chưa có trong ngữ cảnh): đặt `missing_data: true`, `needs_human_handoff: true`, và nêu rõ cần nhân viên tuyển dụng xác minh lại thay vì đoán.",
    "- KHI ỨNG VIÊN YÊU CẦU GẶP NGƯỜI THẬT hoặc khiếu nại khẩn cấp: đặt `needs_human_handoff: true`.",
    "",
    "KNOWLEDGE BASE CHÍNH THỨC:",
    formatKnowledgeBaseForPrompt(),
    candidateContext ? `\nNGỮ CẢNH ỨNG VIÊN HIỆN TẠI:\n${candidateContext}` : "",
    "",
    "CHỈ TRẢ VỀ JSON HỢP LỆ THEO SCHEMA ĐÃ CHỈ ĐỊNH.",
  ]
    .filter(Boolean)
    .join("\n");
}

export interface ChatHistoryTurn {
  role: "candidate" | "ai" | "staff";
  content: string;
}

export async function runCommunicationAgent(params: {
  message: string;
  history?: ChatHistoryTurn[];
  candidateContext?: string;
}): Promise<CommunicationRunOutput> {
  const trimmed = params.message.trim();
  if (!trimmed) {
    throw new Error("Tin nhắn không được để trống.");
  }
  if (trimmed.length > MAX_COMMUNICATION_INPUT_CHARS) {
    throw new Error(
      `Tin nhắn vượt quá giới hạn ${MAX_COMMUNICATION_INPUT_CHARS} ký tự.`
    );
  }

  const primaryModel = process.env.GEMINI_MODEL_FAST?.trim() || GEMINI_MODELS.fast;
  const fallbackModels = Array.from(
    new Set([primaryModel, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"])
  );
  const client = getGeminiClient();
  const startedAt = Date.now();

  const historyLines = (params.history ?? [])
    .slice(-8)
    .map((turn) => {
      const label =
        turn.role === "candidate"
          ? "Ứng viên"
          : turn.role === "staff"
            ? "Nhân viên"
            : "AI";
      return `${label}: ${turn.content}`;
    })
    .join("\n");

  const promptInput = historyLines
    ? `LỊCH SỬ HỘI THOẠI GẦN ĐÂY:\n${historyLines}\n\nTIN NHẮN MỚI CỦA ỨNG VIÊN:\n${trimmed}`
    : `TIN NHẮN CỦA ỨNG VIÊN:\n${trimmed}`;

  let lastError: unknown = null;
  let usedModel = primaryModel;

  try {
    let interaction = null;
    for (const candidateModel of fallbackModels) {
      usedModel = candidateModel;
      try {
        interaction = await client.interactions.create({
          model: candidateModel,
          system_instruction: buildSystemInstruction(params.candidateContext),
          input: promptInput,
          store: false,
          response_format: RESPONSE_JSON_SCHEMA as unknown as Record<string, unknown>,
          generation_config: {
            max_output_tokens: MAX_COMMUNICATION_OUTPUT_TOKENS,
            temperature: 0.2,
          },
        });
        break;
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message.toLowerCase() : "";
        const retryable =
          msg.includes("503") ||
          msg.includes("429") ||
          msg.includes("high demand") ||
          msg.includes("service_unavailable") ||
          msg.includes("quota") ||
          msg.includes("unusable");
        if (!retryable) {
          throw err;
        }
      }
    }

    if (!interaction) {
      throw lastError ?? new Error("Tất cả các model Gemini dự phòng đều đang bận.");
    }

    const latencyMs = Date.now() - startedAt;
    const rawText = (interaction.output_text ?? "").trim();

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      const match = rawText.match(/\{[\s\S]*\}/);
      if (!match) {
        throw new Error("Gemini không trả về định dạng JSON hợp lệ.");
      }
      parsedJson = JSON.parse(match[0]);
    }

    const validated = communicationReplySchema.parse(parsedJson);

    // Deterministic safety enforcement: legal/complex or missing data ALWAYS escalates to human staff
    const enforcedNeedsHandoff =
      validated.needs_human_handoff ||
      validated.is_legal_or_complex ||
      validated.missing_data;

    const enforcedResult: CommunicationAiResult = {
      ...validated,
      needs_human_handoff: enforcedNeedsHandoff,
      handoff_reason:
        enforcedNeedsHandoff && !validated.handoff_reason
          ? validated.is_legal_or_complex
            ? "Trường hợp pháp lý / ngoại lệ phức tạp cần nhân viên chuyên trách xác minh."
            : "Thiếu dữ liệu đơn tuyển/hồ sơ cụ thể, cần nhân viên xác minh."
          : validated.handoff_reason || null,
    };

    return {
      result: enforcedResult,
      model: usedModel,
      interactionId: interaction.id,
      latencyMs,
      totalTokens:
        typeof interaction.usage?.total_tokens === "number"
          ? interaction.usage.total_tokens
          : null,
    };
  } catch (error) {
    throw classifyGeminiError(error, usedModel);
  }
}
