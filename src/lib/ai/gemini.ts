import "server-only";
import { ApiError, GoogleGenAI } from "@google/genai";
import { env } from "@/lib/env";

/**
 * Current officially supported Gemini model IDs (verified from Gemini API docs).
 * Legacy models (gemini-2.5-*, gemini-2.0-*, gemini-1.5-*) are deprecated.
 */
export const SUPPORTED_GEMINI_MODELS = [
  "gemini-4-hydrogen",
  "gemini-4-neon",
  "gemini-4-argon",
  "gemini-4-carbon",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
] as const;

export const DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen" as const;

export const GEMINI_MODELS = {
  default: env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
  fast: env.GEMINI_MODEL_FAST,
  reasoning: env.GEMINI_MODEL_REASONING,
} as const;

export type GeminiErrorCode =
  | "MISSING_API_KEY"
  | "AUTH_ERROR"
  | "QUOTA_EXCEEDED"
  | "MODEL_UNAVAILABLE"
  | "NETWORK_ERROR"
  | "UNKNOWN_ERROR";

export class GeminiServiceError extends Error {
  readonly code: GeminiErrorCode;
  readonly httpStatus: number;
  readonly hint: string;

  constructor(options: {
    code: GeminiErrorCode;
    message: string;
    httpStatus: number;
    hint: string;
    cause?: unknown;
  }) {
    super(options.message, { cause: options.cause });
    this.name = "GeminiServiceError";
    this.code = options.code;
    this.httpStatus = options.httpStatus;
    this.hint = options.hint;
  }
}

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | null = null;

function assertServerRuntime(): void {
  if (typeof window !== "undefined") {
    throw new Error(
      "Gemini client must only be initialized on the server side."
    );
  }
}

export function getGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
}

/**
 * Returns a server-side singleton GoogleGenAI client initialized from GEMINI_API_KEY.
 */
export function getGeminiClient(): GoogleGenAI {
  assertServerRuntime();

  const apiKey = process.env.GEMINI_API_KEY?.trim() || env.GEMINI_API_KEY?.trim();

  if (!apiKey || apiKey === "your-gemini-api-key") {
    throw new GeminiServiceError({
      code: "MISSING_API_KEY",
      message: "Thiếu biến môi trường GEMINI_API_KEY trên server.",
      httpStatus: 503,
      hint: "Thêm GEMINI_API_KEY vào file .env.local ở thư mục gốc dự án rồi khởi động lại server (npm run dev).",
    });
  }

  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({ apiKey });
    cachedApiKey = apiKey;
  }

  return cachedClient;
}

function extractStatusCode(error: unknown): number | undefined {
  if (error instanceof ApiError) {
    return error.status;
  }
  if (typeof error === "object" && error !== null) {
    const record = error as Record<string, unknown>;
    if (typeof record.status === "number") return record.status;
    if (typeof record.statusCode === "number") return record.statusCode;
  }
  return undefined;
}

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

/**
 * Classifies Gemini SDK / HTTP errors into actionable, safe application errors
 * without leaking sensitive credentials.
 */
export function classifyGeminiError(
  error: unknown,
  model: string
): GeminiServiceError {
  if (error instanceof GeminiServiceError) {
    return error;
  }

  const status = extractStatusCode(error);
  const rawMessage = extractErrorMessage(error);
  const lower = rawMessage.toLowerCase();

  // 1. Authentication / API key invalid or permission denied
  if (
    status === 401 ||
    status === 403 ||
    lower.includes("api_key_invalid") ||
    lower.includes("api key not valid") ||
    lower.includes("invalid api key") ||
    lower.includes("unauthenticated") ||
    lower.includes("permission_denied") ||
    lower.includes("permission denied")
  ) {
    return new GeminiServiceError({
      code: "AUTH_ERROR",
      message: "Xác thực Gemini API thất bại (API key không hợp lệ hoặc không có quyền truy cập).",
      httpStatus: 401,
      hint: "Kiểm tra lại GEMINI_API_KEY trong .env.local và trạng thái key tại Google AI Studio.",
      cause: error,
    });
  }

  // 2. Quota / Rate limit exceeded
  if (
    status === 429 ||
    lower.includes("resource_exhausted") ||
    lower.includes("quota") ||
    lower.includes("rate limit") ||
    lower.includes("too many requests")
  ) {
    return new GeminiServiceError({
      code: "QUOTA_EXCEEDED",
      message: "Đã vượt quá hạn mức (quota) hoặc giới hạn tần suất gọi Gemini API.",
      httpStatus: 429,
      hint: "Chờ một lát rồi thử lại, hoặc kiểm tra hạn mức billing/quota trong Google AI Studio.",
      cause: error,
    });
  }

  // 3. Model not found / unsupported / unavailable / transient high demand
  if (
    status === 404 ||
    status === 503 ||
    lower.includes("not found") ||
    lower.includes("model is not found") ||
    lower.includes("model not supported") ||
    lower.includes("unsupported model") ||
    lower.includes("overloaded") ||
    lower.includes("high demand") ||
    lower.includes("service_unavailable") ||
    lower.includes("unusable") ||
    lower.includes("unavailable")
  ) {
    const isTransient =
      status === 503 ||
      lower.includes("overloaded") ||
      lower.includes("high demand") ||
      lower.includes("service_unavailable") ||
      lower.includes("unusable");

    return new GeminiServiceError({
      code: "MODEL_UNAVAILABLE",
      message: isTransient
        ? `Model "${model}" đang quá tải hoặc tạm gián đoạn từ phía Google Gemini API.`
        : `Model "${model}" không tồn tại, không được hỗ trợ hoặc hiện không khả dụng.`,
      httpStatus: isTransient ? 503 : 404,
      hint: `Kiểm tra lại GEMINI_MODEL trong .env.local. Khuyến nghị dùng: ${SUPPORTED_GEMINI_MODELS.slice(0, 5).join(", ")}.`,
      cause: error,
    });
  }

  // 4. Network / connection errors
  if (
    lower.includes("fetch failed") ||
    lower.includes("econnrefused") ||
    lower.includes("enotfound") ||
    lower.includes("etimedout") ||
    lower.includes("network")
  ) {
    return new GeminiServiceError({
      code: "NETWORK_ERROR",
      message: "Không thể kết nối tới máy chủ Google Gemini API.",
      httpStatus: 502,
      hint: "Kiểm tra kết nối mạng hoặc tường lửa/proxy của máy chủ.",
      cause: error,
    });
  }

  // 5. Fallback
  return new GeminiServiceError({
    code: "UNKNOWN_ERROR",
    message: "Đã xảy ra lỗi không xác định khi gọi Gemini API.",
    httpStatus: status && status >= 400 && status < 600 ? status : 500,
    hint: "Kiểm tra log server để xem chi tiết kỹ thuật.",
    cause: error,
  });
}

export interface GeminiConnectionTestResult {
  ok: true;
  model: string;
  requestedModel: string;
  fallbackUsed: boolean;
  interactionId: string;
  reply: string;
  latencyMs: number;
  usage?: {
    totalTokens?: number;
  };
}

/**
 * Executes a minimal Interactions API request (store: false) to verify connectivity.
 * Falls back to fast models if the primary model hits transient overload/rate limits.
 */
export async function testGeminiConnection(
  modelOverride?: string
): Promise<GeminiConnectionTestResult> {
  const requestedModel = modelOverride?.trim() || getGeminiModel();
  const candidates = Array.from(
    new Set([requestedModel, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"])
  );
  const client = getGeminiClient();
  const startedAt = Date.now();
  let usedModel = requestedModel;
  let lastError: unknown = null;

  try {
    for (const candidateModel of candidates) {
      usedModel = candidateModel;
      try {
        const interaction = await client.interactions.create({
          model: candidateModel,
          input: 'Reply with exactly "OK" to confirm Recruitment OS Gemini connection.',
          store: false,
        });

        const latencyMs = Date.now() - startedAt;
        const reply = (interaction.output_text ?? "").trim();

        return {
          ok: true,
          model: candidateModel,
          requestedModel,
          fallbackUsed: candidateModel !== requestedModel,
          interactionId: interaction.id,
          reply: reply || "OK",
          latencyMs,
          usage:
            typeof interaction.usage?.total_tokens === "number"
              ? { totalTokens: interaction.usage.total_tokens }
              : undefined,
        };
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message.toLowerCase() : "";
        const retryable =
          msg.includes("429") ||
          msg.includes("503") ||
          msg.includes("quota") ||
          msg.includes("high demand") ||
          msg.includes("service_unavailable") ||
          msg.includes("unusable");
        if (!retryable) {
          throw err;
        }
      }
    }

    throw lastError ?? new Error("All Gemini test models are unavailable.");
  } catch (error) {
    throw classifyGeminiError(error, usedModel);
  }
}
