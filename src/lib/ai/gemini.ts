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
  | "INVALID_REQUEST"
  | "SAFETY_BLOCKED"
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
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { timeout: 35_000 },
    });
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
 * Redacts any accidental API keys, tokens, or query secrets from provider error strings.
 */
export function sanitizeGeminiErrorDetail(raw: string): string {
  return (raw || "")
    .replace(/AIza[0-9A-Za-z_-]{25,}/g, "[REDACTED_KEY]")
    .replace(/AQ\.[0-9A-Za-z_-]{20,}/g, "[REDACTED_KEY]")
    .replace(/\bsk-or-v1-[0-9A-Za-z_-]{16,}/g, "[REDACTED_KEY]")
    .replace(/\bsk-[0-9A-Za-z_-]{16,}/g, "[REDACTED_KEY]")
    .replace(/ya29\.[0-9A-Za-z_.-]+/g, "[REDACTED_TOKEN]")
    .replace(/(x-goog-api-key["':\s=]+)[^\s,"']+/gi, "$1[REDACTED_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9_.-]+/gi, "Bearer [REDACTED_TOKEN]")
    .replace(
      /([?&](?:key|api_key|apiKey|access_token|token)=)[^&\s"']+/gi,
      "$1[REDACTED]"
    )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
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

  // 2. Quota / Rate limit / Free-tier 0-limit exceeded
  if (
    status === 429 ||
    lower.includes("resource_exhausted") ||
    lower.includes("quota") ||
    lower.includes("rate limit") ||
    lower.includes("too many requests") ||
    lower.includes("billing")
  ) {
    const isZeroFreeTierLimit =
      lower.includes("limit: 0") ||
      lower.includes("free_tier") ||
      lower.includes("free tier") ||
      lower.includes("paid tier") ||
      lower.includes("billing");

    return new GeminiServiceError({
      code: "QUOTA_EXCEEDED",
      message: isZeroFreeTierLimit
        ? `API Key Gemini hiện tại không có hạn mức (Free Tier limit: 0) cho model "${model}".`
        : "Đã vượt quá hạn mức (quota) hoặc giới hạn tần suất gọi Gemini API.",
      httpStatus: 429,
      hint: isZeroFreeTierLimit
        ? "Model tạo ảnh/video yêu cầu Gemini API Key thuộc Google Cloud Project đã bật Billing (Paid Tier). Hãy thêm key cá nhân có Billing tại Settings → API Key AI, hoặc bấm 'Copy Prompt' bên dưới để tạo trên Gemini Web rồi tải ảnh lên."
        : "Chờ một lát rồi thử lại, hoặc thêm API Key Gemini cá nhân trong mục Settings → API Key AI.",
      cause: error,
    });
  }

  // 2b. Safety / policy filter blocked prompt or media output
  if (
    lower.includes("safety") ||
    lower.includes("prohibited") ||
    lower.includes("blocked") ||
    lower.includes("recitation")
  ) {
    return new GeminiServiceError({
      code: "SAFETY_BLOCKED",
      message: "Mô tả ảnh/nội dung bị bộ lọc an toàn của Google Gemini từ chối xử lý.",
      httpStatus: 400,
      hint: "Hãy điều chỉnh lại câu mô tả (tránh từ ngữ nhạy cảm, khuôn mặt người thật cụ thể hoặc nhãn hiệu có bản quyền) rồi thử lại.",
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

  // 4b. Invalid request / schema mismatch (HTTP 400)
  if (status === 400 || lower.includes("invalid_argument") || lower.includes("invalid_request")) {
    const safeDetail = sanitizeGeminiErrorDetail(rawMessage);
    return new GeminiServiceError({
      code: "INVALID_REQUEST",
      message: `Yêu cầu gửi tới Gemini API (${model}) không hợp lệ.`,
      httpStatus: 400,
      hint: safeDetail
        ? `Chi tiết từ Gemini: ${safeDetail}`
        : "Kiểm tra lại tham số model, độ dài prompt hoặc định dạng đầu ra.",
      cause: error,
    });
  }

  // 5. Fallback
  const safeFallbackDetail = sanitizeGeminiErrorDetail(rawMessage);
  return new GeminiServiceError({
    code: "UNKNOWN_ERROR",
    message: "Đã xảy ra lỗi khi gọi Gemini API.",
    httpStatus: status && status >= 400 && status < 600 ? status : 500,
    hint: safeFallbackDetail
      ? `Chi tiết kỹ thuật: ${safeFallbackDetail}`
      : "Kiểm tra log server hoặc cấu hình GEMINI_API_KEY.",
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
