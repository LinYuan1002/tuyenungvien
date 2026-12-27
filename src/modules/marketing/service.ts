import "server-only";
import { GoogleGenAI } from "@google/genai";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  classifyGeminiError,
  GeminiServiceError,
  getGeminiModel,
  sanitizeGeminiErrorDetail,
} from "@/lib/ai/gemini";
import {
  resolveGeminiApiKeys,
  resolveUserAiProvider,
  runCustomProviderText,
} from "@/modules/ai-providers/client";
import {
  buildPersonalizationPromptBlock,
  resolveUserAiProfile,
} from "@/modules/ai-providers/profile";
import { isUsableN8nSecret, signN8nPayload } from "@/lib/n8n/client";
import { resolveSocialCredentials } from "@/modules/omnichannel/channel-credentials";
import {
  buildMarketingContentSystemPrompt,
  buildMarketingContentUserPrompt,
  type GeneratedMarketingContent,
  type MarketingContentRequest,
  type StoryboardScene,
} from "./prompts";
import {
  buildLocalMarketingContent,
  LOCAL_FALLBACK_MODEL,
  LOCAL_QUICK_MODEL,
} from "./fallback";

export type { GeneratedMarketingContent } from "./prompts";

export interface GeneratedMarketingImage {
  mimeType: string;
  base64: string;
  dataUrl: string;
  model: string;
}

export interface StartedMarketingVideo {
  interactionId: string;
  status: string;
  model: string;
}

export interface MarketingVideoStatus {
  interactionId: string;
  status: "in_progress" | "completed" | "failed" | "cancelled" | string;
  mimeType?: string;
  videoDataUrl?: string;
  videoUri?: string;
  error?: string;
}

const OUTBOUND_MEDIA_TIMEOUT_MS = 12_000;
const MAX_MEDIA_BYTES = 20 * 1024 * 1024; // 20 MB
const ALLOWED_IMAGE_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const ALLOWED_VIDEO_MIME_TYPES = new Set(["video/mp4", "video/webm"]);

function normalizeAllowedMime(
  rawMime: string | undefined | null,
  fallback: string,
  allowed: Set<string>
): string {
  const base = (rawMime || "").split(";")[0]?.trim().toLowerCase();
  if (base && allowed.has(base)) return base;
  return fallback;
}

/**
 * Only Google-hosted Gemini media URIs are allowed. Never forward the API key
 * to an arbitrary https host returned inside model output (SSRF / key exfiltration).
 */
export function isAllowedGoogleMediaUri(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === "generativelanguage.googleapis.com" ||
      host.endsWith(".googleapis.com")
    );
  } catch {
    return false;
  }
}

async function fetchGeminiMediaAsBase64(
  uri: string,
  apiKey: string
): Promise<{ base64: string; contentType: string | null } | null> {
  if (!isAllowedGoogleMediaUri(uri)) return null;
  try {
    const res = await fetch(uri, {
      headers: { "x-goog-api-key": apiKey },
      redirect: "error",
      signal: AbortSignal.timeout(OUTBOUND_MEDIA_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const declaredLength = Number(res.headers.get("content-length") || "0");
    if (Number.isFinite(declaredLength) && declaredLength > MAX_MEDIA_BYTES) {
      return null;
    }
    const buf = await res.arrayBuffer();
    if (buf.byteLength === 0 || buf.byteLength > MAX_MEDIA_BYTES) return null;
    return {
      base64: Buffer.from(buf).toString("base64"),
      contentType:
        res.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ||
        null,
    };
  } catch {
    return null;
  }
}

function sanitizeHashtags(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return ["#TokuteiGinou", "#KerjaDiJepang", "#RecruitmentOS"];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const token = item
      .trim()
      .replace(/^#+/, "")
      .replace(/[^\p{L}\p{N}_]/gu, "");
    if (!token) continue;
    const tag = `#${token}`.slice(0, 60);
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= 10) break;
  }
  return out.length > 0
    ? out
    : ["#TokuteiGinou", "#KerjaDiJepang", "#RecruitmentOS"];
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("```")) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();
  }
  return trimmed;
}

const MARKETING_CONTENT_RESPONSE_FORMAT = {
  type: "text",
  mime_type: "application/json",
  schema: {
    type: "object",
    properties: {
      headline: { type: "string" },
      caption: { type: "string" },
      hashtags: { type: "array", items: { type: "string" } },
      callToAction: { type: "string" },
      vietnameseSummary: { type: "string" },
      imagePrompt: { type: "string" },
      videoPrompt: { type: "string" },
      storyboard: {
        type: "array",
        items: {
          type: "object",
          properties: {
            second: { type: "string" },
            visual: { type: "string" },
            voiceover: { type: "string" },
          },
          required: ["second", "visual", "voiceover"],
        },
      },
    },
    required: [
      "headline",
      "caption",
      "hashtags",
      "callToAction",
      "vietnameseSummary",
      "imagePrompt",
      "videoPrompt",
      "storyboard",
    ],
  },
} as const;

function extractJsonObject(rawText: string): Record<string, unknown> | null {
  const cleaned = stripJsonFences(rawText);
  const candidatesToTry = [cleaned];
  const braceMatch = cleaned.match(/\{[\s\S]*\}/);
  if (braceMatch && braceMatch[0] !== cleaned) {
    candidatesToTry.push(braceMatch[0]);
  }

  for (const candidate of candidatesToTry) {
    const attempts = [candidate, candidate.replace(/,\s*([}\]])/g, "$1")];
    for (const attempt of attempts) {
      try {
        const obj: unknown = JSON.parse(attempt);
        if (obj && typeof obj === "object" && !Array.isArray(obj)) {
          return obj as Record<string, unknown>;
        }
      } catch {
        // Try next candidate or fall back cleanly to safe defaults
      }
    }
  }
  return null;
}

function hasStructuredMarketingJson(rawText: string): boolean {
  const obj = extractJsonObject(rawText);
  if (!obj) return false;
  const headline = typeof obj.headline === "string" ? obj.headline.trim() : "";
  const caption = typeof obj.caption === "string" ? obj.caption.trim() : "";
  return headline.length >= 4 || caption.length >= 20;
}

function pickText(value: unknown, fallbackText: string): string {
  return typeof value === "string" && value.trim()
    ? value.trim()
    : fallbackText;
}

const MAX_PROMPT_LENGTH = 1480;

function clampMarketingPrompt(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= MAX_PROMPT_LENGTH) return trimmed;
  return `${trimmed.slice(0, MAX_PROMPT_LENGTH - 3).trimEnd()}...`;
}

const DEFAULT_MARKETING_IMAGE_PROMPT =
  "Clean modern recruitment poster in Japan, bright natural daylight, smiling skilled workers in modern Japanese workplace, structured info badge layout, high resolution photography, no watermark";

const DEFAULT_MARKETING_VIDEO_PROMPT =
  "Cinematic vertical 9:16 recruitment video in Japan, smooth camera motion showing modern workplace and clean Japanese cityscape in bright morning sunlight";

export function parseMarketingContentJson(
  rawText: string,
  model: string,
  req?: MarketingContentRequest | null,
  signature?: string | null
): GeneratedMarketingContent {
  const parsed = (extractJsonObject(rawText) ??
    {}) as Partial<GeneratedMarketingContent>;
  const localFallback = req
    ? buildLocalMarketingContent(req, { signature })
    : null;

  const parsedStoryboard: StoryboardScene[] = Array.isArray(parsed.storyboard)
    ? parsed.storyboard
        .filter(
          (s): s is StoryboardScene =>
            Boolean(
              s &&
                typeof s.second === "string" &&
                s.second.trim() &&
                typeof s.visual === "string" &&
                s.visual.trim()
            )
        )
        .slice(0, 5)
        .map((s) => ({
          second: s.second.trim(),
          visual: s.visual.trim(),
          voiceover: typeof s.voiceover === "string" ? s.voiceover.trim() : "",
        }))
    : [];

  const parsedHashtags =
    Array.isArray(parsed.hashtags) && parsed.hashtags.length > 0
      ? sanitizeHashtags(parsed.hashtags)
      : null;

  return {
    headline: pickText(
      parsed.headline,
      localFallback?.headline ?? "Cơ hội việc làm tại Nhật Bản"
    ),
    caption: pickText(
      parsed.caption,
      localFallback?.caption ?? "Cơ hội việc làm Tokutei Ginou tại Nhật Bản."
    ),
    hashtags:
      parsedHashtags ??
      localFallback?.hashtags ?? ["#TokuteiGinou", "#KerjaDiJepang", "#RecruitmentOS"],
    callToAction: pickText(
      parsed.callToAction,
      localFallback?.callToAction ?? "Nhắn tin ngay để được tư vấn miễn phí!"
    ),
    vietnameseSummary: pickText(
      parsed.vietnameseSummary,
      localFallback?.vietnameseSummary ?? "Nội dung tuyển dụng chuẩn hóa theo đơn hàng."
    ),
    imagePrompt: clampMarketingPrompt(
      pickText(
        parsed.imagePrompt,
        localFallback?.imagePrompt ?? DEFAULT_MARKETING_IMAGE_PROMPT
      )
    ),
    videoPrompt: clampMarketingPrompt(
      pickText(
        parsed.videoPrompt,
        localFallback?.videoPrompt ?? DEFAULT_MARKETING_VIDEO_PROMPT
      )
    ),
    storyboard:
      parsedStoryboard.length > 0
        ? parsedStoryboard
        : (localFallback?.storyboard ?? []),
    model,
  };
}

async function runGeminiContentAttempt(params: {
  apiKey: string;
  model: string;
  useSchema: boolean;
  systemInstruction: string;
  userPrompt: string;
  timeoutMs: number;
}): Promise<string> {
  const client = new GoogleGenAI({
    apiKey: params.apiKey,
    httpOptions: { timeout: params.timeoutMs },
  });
  const supportsLowThinking =
    params.model.startsWith("gemini-4-") ||
    params.model.startsWith("gemini-3.5-");

  const interaction = await client.interactions.create({
    model: params.model,
    system_instruction: params.systemInstruction,
    input: params.userPrompt,
    ...(params.useSchema
      ? {
          response_format:
            MARKETING_CONTENT_RESPONSE_FORMAT as unknown as Record<string, unknown>,
        }
      : {}),
    ...(supportsLowThinking
      ? { generation_config: { thinking_level: "low" } }
      : {}),
    store: false,
  });

  return (interaction.output_text ?? "").trim();
}

export async function generateMarketingContent(
  req: MarketingContentRequest,
  userContext?: { supabase: SupabaseClient; userId: string },
  options?: { quick?: boolean }
): Promise<GeneratedMarketingContent> {
  const userProfile = userContext
    ? await resolveUserAiProfile(
        userContext.supabase,
        userContext.userId
      ).catch(() => null)
    : null;
  const personalizationBlock = buildPersonalizationPromptBlock(userProfile);
  const signature = userProfile?.contactSignature?.trim() || null;

  // Instant offline mode: zero AI calls, always succeeds using job order data.
  if (options?.quick) {
    return buildLocalMarketingContent(req, {
      signature,
      model: LOCAL_QUICK_MODEL,
    });
  }

  const systemInstruction = `${buildMarketingContentSystemPrompt()}${personalizationBlock}`;
  const userPrompt = buildMarketingContentUserPrompt(req);

  const attemptLog: string[] = [];
  const errorNotes: string[] = [];

  let userDefault: Awaited<ReturnType<typeof resolveUserAiProvider>> = null;
  if (userContext) {
    try {
      userDefault = await resolveUserAiProvider(
        userContext.supabase,
        userContext.userId
      );
    } catch {
      userDefault = null;
    }
  }

  // 1. Honor a user-configured OpenRouter default first; if it fails, still try Gemini keys below.
  if (
    userContext &&
    userDefault &&
    userDefault.source === "user_custom" &&
    userDefault.provider === "openrouter"
  ) {
    try {
      const customRes = await runCustomProviderText({
        provider: "openrouter",
        apiKey: userDefault.apiKey,
        modelName: userDefault.modelName,
        systemInstruction,
        input: userPrompt,
        responseFormat: { type: "json_object" },
      });
      if (hasStructuredMarketingJson(customRes.text)) {
        return parseMarketingContentJson(
          customRes.text,
          `openrouter:${customRes.model}`,
          req,
          signature
        );
      }
      attemptLog.push(`openrouter:${userDefault.modelName}:json-không-hợp-lệ`);
      errorNotes.push("OpenRouter không trả về JSON hợp lệ.");
    } catch (err) {
      const safeDetail = sanitizeGeminiErrorDetail(
        err instanceof Error ? err.message : String(err)
      );
      attemptLog.push(`openrouter:${userDefault.modelName}:lỗi`);
      errorNotes.push(
        safeDetail
          ? `OpenRouter: ${safeDetail}`
          : "OpenRouter cá nhân không phản hồi."
      );
    }
  }

  // 2. Gemini chain across ALL usable keys: user's active BYOK keys first, then server key.
  let keyCandidates: Awaited<ReturnType<typeof resolveGeminiApiKeys>> = [];
  try {
    keyCandidates = await resolveGeminiApiKeys(userContext);
  } catch {
    keyCandidates = [];
  }

  const modelCandidates = Array.from(
    new Set(
      [
        userDefault?.source === "user_custom" && userDefault.provider === "gemini"
          ? userDefault.modelName
          : null,
        getGeminiModel(),
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
      ].filter((m): m is string => Boolean(m && m.trim()))
    )
  );

  if (keyCandidates.length === 0) {
    errorNotes.push(
      "Chưa có Gemini API Key hợp lệ (kiểm tra Settings → API Key AI hoặc biến GEMINI_API_KEY)."
    );
  }

  const startedAt = Date.now();
  const DEADLINE_MS = 45_000;
  let haltedForSafety = false;
  let lastUsedModel = modelCandidates[0] ?? getGeminiModel();
  let lastClassified: GeminiServiceError | null = null;

  for (const keyItem of keyCandidates) {
    if (haltedForSafety) break;
    let keyRejected = false;

    for (const model of modelCandidates) {
      if (haltedForSafety || keyRejected) break;
      if (DEADLINE_MS - (Date.now() - startedAt) < 5_000) break;

      lastUsedModel = model;
      let useSchema = true;
      let modelFinished = false;

      for (
        let attempt = 0;
        attempt < 2 && !modelFinished && !haltedForSafety && !keyRejected;
        attempt++
      ) {
        const remainingMs = DEADLINE_MS - (Date.now() - startedAt);
        if (remainingMs < 5_000) {
          modelFinished = true;
          break;
        }

        try {
          const rawText = await runGeminiContentAttempt({
            apiKey: keyItem.apiKey,
            model,
            useSchema,
            systemInstruction,
            userPrompt,
            timeoutMs: Math.min(22_000, remainingMs),
          });

          if (rawText && hasStructuredMarketingJson(rawText)) {
            const parsed = parseMarketingContentJson(
              rawText,
              `gemini:${model}`,
              req,
              signature
            );
            if (!parsed.imagePrompt.trim() || !parsed.videoPrompt.trim()) {
              const local = buildLocalMarketingContent(req, { signature });
              parsed.imagePrompt = parsed.imagePrompt.trim() || local.imagePrompt;
              parsed.videoPrompt = parsed.videoPrompt.trim() || local.videoPrompt;
              if (parsed.storyboard.length === 0) {
                parsed.storyboard = local.storyboard;
              }
            }
            return parsed;
          }

          attemptLog.push(`${model}:json-không-hợp-lệ`);
          modelFinished = true;
        } catch (err) {
          const classified = classifyGeminiError(err, model);
          lastClassified = classified;

          if (classified.code === "SAFETY_BLOCKED") {
            attemptLog.push(`${model}:SAFETY_BLOCKED`);
            haltedForSafety = true;
            modelFinished = true;
            break;
          }

          if (
            classified.code === "AUTH_ERROR" ||
            classified.code === "MISSING_API_KEY"
          ) {
            attemptLog.push(`${model}:${classified.code}`);
            keyRejected = true;
            modelFinished = true;
            break;
          }

          if (classified.code === "INVALID_REQUEST" && useSchema) {
            // Some models/keys reject strict JSON-schema response_format:
            // retry once on the same model with plain JSON instructions.
            attemptLog.push(`${model}:INVALID_REQUEST→plain-json`);
            useSchema = false;
            continue;
          }

          attemptLog.push(`${model}:${classified.code}`);
          modelFinished = true;
        }
      }
    }
  }

  if (haltedForSafety) {
    errorNotes.push("Gemini từ chối nội dung do bộ lọc an toàn.");
  } else if (lastClassified) {
    errorNotes.push(`Gemini (${lastUsedModel}): ${lastClassified.message}`);
  }

  if (attemptLog.length > 0) {
    errorNotes.push(`Chi tiết: ${attemptLog.slice(-6).join(", ")}`);
  }

  const reason = sanitizeGeminiErrorDetail(
    errorNotes.filter(Boolean).join(" · ") || "Gemini không phản hồi."
  );

  return buildLocalMarketingContent(req, {
    signature,
    model: LOCAL_FALLBACK_MODEL,
    isFallback: true,
    reason,
  });
}

export type ImageAspectRatio = "1:1" | "4:5" | "9:16" | "16:9";

export const MARKETING_IMAGE_MODELS = [
  "gemini-nano-banana-2.1",
  "gemini-3.1-flash-lite-image",
] as const;

export function buildImageInteractionRequest(options: {
  model: string;
  prompt: string;
  aspectRatio: ImageAspectRatio;
}) {
  return {
    model: options.model,
    input: options.prompt,
    response_format: {
      type: "image" as const,
      aspect_ratio: options.aspectRatio,
    },
  };
}

export async function generateMarketingImage(
  options: {
    prompt: string;
    aspectRatio: ImageAspectRatio;
  },
  userContext?: { supabase: SupabaseClient; userId: string }
): Promise<GeneratedMarketingImage> {
  const keyCandidates = await resolveGeminiApiKeys(userContext);
  if (keyCandidates.length === 0) {
    throw new GeminiServiceError({
      code: "MISSING_API_KEY",
      message: "Chưa cấu hình GEMINI_API_KEY trên server hoặc trong mục Settings.",
      httpStatus: 503,
      hint: "Vào mục Settings → API Key AI cá nhân để thêm Google Gemini API Key, hoặc cấu hình GEMINI_API_KEY trên Vercel.",
    });
  }

  let usedModel: string = MARKETING_IMAGE_MODELS[0];
  let lastError: unknown = null;
  const startedAt = Date.now();
  const DEADLINE_MS = 45_000;

  try {
    for (const keyItem of keyCandidates) {
      if (Date.now() - startedAt > DEADLINE_MS) {
        break;
      }

      const client = new GoogleGenAI({
        apiKey: keyItem.apiKey,
        httpOptions: { timeout: 25_000 },
      });

      for (const model of MARKETING_IMAGE_MODELS) {
        if (Date.now() - startedAt > DEADLINE_MS) {
          break;
        }

        usedModel = model;
        try {
          const interaction = await client.interactions.create(
            buildImageInteractionRequest({
              model,
              prompt: options.prompt,
              aspectRatio: options.aspectRatio,
            })
          );

          const imageBlocks: Array<{
            data?: string;
            uri?: string;
            mime_type?: string;
          }> = [];

          if (interaction.output_image) {
            imageBlocks.push(interaction.output_image);
          }

          for (const step of interaction.steps ?? []) {
            if (step.type === "model_output" && Array.isArray(step.content)) {
              for (const item of step.content) {
                if (item.type === "image") {
                  imageBlocks.push(item);
                }
              }
            }
          }

          for (const img of imageBlocks) {
            const mimeType = normalizeAllowedMime(
              img.mime_type,
              "image/png",
              ALLOWED_IMAGE_MIME_TYPES
            );
            if (img.data) {
              return {
                mimeType,
                base64: img.data,
                dataUrl: `data:${mimeType};base64,${img.data}`,
                model,
              };
            }
            if (img.uri) {
              const fetched = await fetchGeminiMediaAsBase64(
                img.uri,
                keyItem.apiKey
              );
              if (fetched) {
                const resolvedMime =
                  fetched.contentType &&
                  ALLOWED_IMAGE_MIME_TYPES.has(fetched.contentType)
                    ? fetched.contentType
                    : mimeType;
                return {
                  mimeType: resolvedMime,
                  base64: fetched.base64,
                  dataUrl: `data:${resolvedMime};base64,${fetched.base64}`,
                  model,
                };
              }
            }
          }

          throw new Error("Gemini không trả về dữ liệu ảnh.");
        } catch (err) {
          lastError = err;
          const msg = err instanceof Error ? err.message.toLowerCase() : "";

          // Stop IMMEDIATELY on safety/policy blocks (prompt itself needs adjustment)
          const isSafetyBlock =
            msg.includes("safety") ||
            msg.includes("prohibited") ||
            msg.includes("blocked") ||
            msg.includes("recitation");
          if (isSafetyBlock) {
            throw err;
          }

          // If the key itself is invalid/unauthenticated/free-tier-locked, skip remaining models on this key
          const shouldSwitchKey =
            msg.includes("api_key_invalid") ||
            msg.includes("api key not valid") ||
            msg.includes("invalid api key") ||
            msg.includes("unauthenticated") ||
            msg.includes("permission_denied") ||
            msg.includes("limit: 0") ||
            msg.includes("billing");
          if (shouldSwitchKey) {
            break;
          }

          // Otherwise (429 quota/free-tier limit:0, 503 overload, 404 model unavailable, 403 tier permission),
          // try the next Nano Banana fallback model (e.g. gemini-3.1-flash-lite-image)
        }
      }
    }

    throw lastError ?? new Error("Không thể tạo ảnh từ Gemini Image API.");
  } catch (error) {
    throw classifyGeminiError(error, usedModel);
  }
}

export async function startMarketingVideo(
  options: {
    prompt: string;
    aspectRatio: "9:16" | "16:9";
    durationSeconds: number;
  },
  userContext?: { supabase: SupabaseClient; userId: string }
): Promise<StartedMarketingVideo> {
  const keyCandidates = await resolveGeminiApiKeys(userContext);
  if (keyCandidates.length === 0) {
    throw new GeminiServiceError({
      code: "MISSING_API_KEY",
      message: "Chưa cấu hình GEMINI_API_KEY trên server hoặc trong mục Settings.",
      httpStatus: 503,
      hint: "Vào mục Settings → API Key AI cá nhân để thêm Google Gemini API Key, hoặc cấu hình GEMINI_API_KEY trên Vercel.",
    });
  }

  const model = "gemini-omni-1.2-flash";
  const duration = `${Math.min(15, Math.max(3, Math.round(options.durationSeconds)))}s`;
  let lastError: unknown = null;

  try {
    for (const keyItem of keyCandidates) {
      try {
        const client = new GoogleGenAI({
          apiKey: keyItem.apiKey,
          httpOptions: { timeout: 25_000 },
        });
        const interaction = await client.interactions.create({
          model,
          response_format: {
            type: "video",
            aspect_ratio: options.aspectRatio,
            duration,
            resolution: "720p",
          },
          input: options.prompt,
          background: true,
          store: true,
        });

        return {
          interactionId: interaction.id,
          status: interaction.status ?? "in_progress",
          model,
        };
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message.toLowerCase() : "";
        // Never retry another key for safety blocks or malformed requests.
        const nonRetryable =
          msg.includes("safety") ||
          msg.includes("prohibited") ||
          msg.includes("blocked") ||
          msg.includes("recitation") ||
          msg.includes("invalid_argument") ||
          msg.includes("invalid_request") ||
          msg.includes("invalid argument");
        if (nonRetryable) {
          throw err;
        }
      }
    }

    throw lastError ?? new Error("Không thể khởi chạy tạo video từ Gemini Omni API.");
  } catch (error) {
    throw classifyGeminiError(error, model);
  }
}

export async function getMarketingVideoStatus(
  interactionId: string,
  userContext?: { supabase: SupabaseClient; userId: string }
): Promise<MarketingVideoStatus> {
  const keyCandidates = await resolveGeminiApiKeys(userContext);
  if (keyCandidates.length === 0) {
    throw new GeminiServiceError({
      code: "MISSING_API_KEY",
      message: "Chưa cấu hình GEMINI_API_KEY trên server hoặc trong mục Settings.",
      httpStatus: 503,
      hint: "Vào mục Settings → API Key AI cá nhân để thêm Google Gemini API Key.",
    });
  }

  const model = "gemini-omni-1.2-flash";
  let lastError: unknown = null;

  try {
    for (const keyItem of keyCandidates) {
      try {
        const client = new GoogleGenAI({
          apiKey: keyItem.apiKey,
          httpOptions: { timeout: 25_000 },
        });
        const interaction = await client.interactions.get(interactionId);
        const status = interaction.status ?? "in_progress";

        if (status === "failed" || status === "cancelled") {
          return {
            interactionId,
            status,
            error: "Quá trình tạo video bị hủy hoặc gặp lỗi từ phía Gemini Omni API.",
          };
        }

        if (status !== "completed") {
          return {
            interactionId,
            status,
          };
        }

        const videoBlocks: Array<{
          data?: string;
          uri?: string;
          mime_type?: string;
        }> = [];

        if (interaction.output_video) {
          videoBlocks.push(interaction.output_video);
        }

        for (const step of interaction.steps ?? []) {
          if (step.type === "model_output" && Array.isArray(step.content)) {
            for (const item of step.content) {
              if (item.type === "video") {
                videoBlocks.push(item);
              }
            }
          }
        }

        for (const vid of videoBlocks) {
          const mimeType = normalizeAllowedMime(
            vid.mime_type,
            "video/mp4",
            ALLOWED_VIDEO_MIME_TYPES
          );
          if (vid.data) {
            return {
              interactionId,
              status: "completed",
              mimeType,
              videoDataUrl: `data:${mimeType};base64,${vid.data}`,
            };
          }
          if (vid.uri) {
            const fetched = await fetchGeminiMediaAsBase64(
              vid.uri,
              keyItem.apiKey
            );
            if (fetched) {
              const resolvedMime =
                fetched.contentType &&
                ALLOWED_VIDEO_MIME_TYPES.has(fetched.contentType)
                  ? fetched.contentType
                  : mimeType;
              return {
                interactionId,
                status: "completed",
                mimeType: resolvedMime,
                videoDataUrl: `data:${resolvedMime};base64,${fetched.base64}`,
              };
            }
            return {
              interactionId,
              status: "failed",
              error:
                "Không thể tải luồng dữ liệu video từ máy chủ Google hợp lệ.",
            };
          }
        }

        return {
          interactionId,
          status: "failed",
          error: "Video đã hoàn tất nhưng không tìm thấy luồng dữ liệu video trả về.",
        };
      } catch (err) {
        lastError = err;
      }
    }

    throw lastError ?? new Error("Không thể kiểm tra trạng thái tiến trình tạo video.");
  } catch (error) {
    throw classifyGeminiError(error, model);
  }
}

export interface SocialPublishChannelResult {
  channel: "n8n" | "facebook" | "instagram";
  ok: boolean;
  status: "published" | "dispatched_to_n8n" | "not_configured" | "failed";
  externalId?: string;
  message: string;
}

export async function getMarketingIntegrationFlags(userContext?: {
  supabase: SupabaseClient;
  userId: string;
}) {
  const [fbCreds, igCreds, geminiKeys] = await Promise.all([
    resolveSocialCredentials("messenger"),
    resolveSocialCredentials("instagram"),
    resolveGeminiApiKeys(userContext),
  ]);

  return {
    gemini: geminiKeys.length > 0,
    geminiUserKeyCount: geminiKeys.filter((k) => k.source === "user_custom").length,
    geminiHasSystemKey: geminiKeys.some((k) => k.source === "system_default"),
    n8n: Boolean(
      process.env.N8N_WEBHOOK_BASE_URL?.trim() &&
        isUsableN8nSecret(process.env.N8N_WEBHOOK_SECRET)
    ),
    facebook: Boolean(fbCreds),
    instagram: Boolean(igCreds),
  };
}

export async function dispatchMarketingPublish(input: {
  channels: Array<"n8n" | "facebook" | "instagram">;
  headline: string;
  caption: string;
  hashtags: string[];
  language: string;
  jobOrderId?: string | null;
  jobOrderCode?: string | null;
  imageDataUrl?: string | null;
  imagePublicUrl?: string | null;
  videoInteractionId?: string | null;
  approvedByEmail: string;
}): Promise<SocialPublishChannelResult[]> {
  const fullMessage = [
    input.headline.trim(),
    "",
    input.caption.trim(),
    "",
    input.hashtags.join(" "),
  ]
    .join("\n")
    .trim();

  const results: SocialPublishChannelResult[] = [];

  for (const channel of input.channels) {
    if (channel === "n8n") {
      const baseUrl = process.env.N8N_WEBHOOK_BASE_URL?.trim().replace(/\/+$/, "");
      const secret = process.env.N8N_WEBHOOK_SECRET?.trim();
      if (!baseUrl || !isUsableN8nSecret(secret)) {
        results.push({
          channel: "n8n",
          ok: false,
          status: "not_configured",
          message: "Chưa cấu hình N8N_WEBHOOK_BASE_URL hoặc N8N_WEBHOOK_SECRET.",
        });
        continue;
      }

      try {
        const payloadBody = JSON.stringify({
          event: "marketing.post.approved",
          approvedAt: new Date().toISOString(),
          approvedBy: input.approvedByEmail,
          jobOrderId: input.jobOrderId ?? null,
          jobOrderCode: input.jobOrderCode ?? null,
          language: input.language,
          headline: input.headline,
          caption: input.caption,
          hashtags: input.hashtags,
          fullMessage,
          hasImage: Boolean(input.imageDataUrl || input.imagePublicUrl),
          imagePublicUrl: input.imagePublicUrl ?? null,
          imageDataUrl: input.imageDataUrl ?? null,
          videoInteractionId: input.videoInteractionId ?? null,
        });
        const signature = signN8nPayload(payloadBody, secret);
        const res = await fetch(`${baseUrl}/marketing-publish`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-RecruitmentOS-Signature": signature,
          },
          body: payloadBody,
          signal: AbortSignal.timeout(15_000),
        });

        if (!res.ok) {
          const text = await res.text().catch(() => "");
          results.push({
            channel: "n8n",
            ok: false,
            status: "failed",
            message: `n8n webhook trả về HTTP ${res.status}${text ? `: ${sanitizeGeminiErrorDetail(text).slice(0, 120)}` : ""}`,
          });
        } else {
          results.push({
            channel: "n8n",
            ok: true,
            status: "dispatched_to_n8n",
            message: "Đã gửi bài viết sang n8n workflow (/marketing-publish) để đăng tự động.",
          });
        }
      } catch (err) {
        results.push({
          channel: "n8n",
          ok: false,
          status: "failed",
          message:
            err instanceof Error
              ? `Lỗi kết nối n8n: ${sanitizeGeminiErrorDetail(err.message)}`
              : "Không thể kết nối tới n8n webhook.",
        });
      }
      continue;
    }

    if (channel === "facebook") {
      const fbCreds = await resolveSocialCredentials("messenger");
      const pageId = fbCreds?.externalAccountId;
      const pageToken = fbCreds?.accessToken;
      if (!pageId || !pageToken) {
        results.push({
          channel: "facebook",
          ok: false,
          status: "not_configured",
          message:
            "Chưa kết nối Facebook Page. Hãy vào mục Settings → Kết nối Mạng xã hội để thêm Page ID & Access Token.",
        });
        continue;
      }

      try {
        const endpoint = input.imagePublicUrl
          ? `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/photos`
          : `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/feed`;

        const payload = input.imagePublicUrl
          ? {
              url: input.imagePublicUrl,
              caption: fullMessage,
            }
          : {
              message: fullMessage,
            };

        const res = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${pageToken}`,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(15_000),
        });

        const data = (await res.json().catch(() => ({}))) as {
          id?: string;
          post_id?: string;
          error?: { message?: string };
        };

        if (!res.ok || data.error) {
          results.push({
            channel: "facebook",
            ok: false,
            status: "failed",
            message:
              sanitizeGeminiErrorDetail(
                data.error?.message ||
                  `Meta Graph API trả về lỗi HTTP ${res.status}.`
              ),
          });
        } else {
          results.push({
            channel: "facebook",
            ok: true,
            status: "published",
            externalId: data.post_id || data.id,
            message: "Đã đăng thành công lên Facebook Page.",
          });
        }
      } catch (err) {
        results.push({
          channel: "facebook",
          ok: false,
          status: "failed",
          message:
            err instanceof Error
              ? `Lỗi kết nối Meta Graph API: ${sanitizeGeminiErrorDetail(err.message)}`
              : "Không thể kết nối Meta Graph API.",
        });
      }
      continue;
    }

    if (channel === "instagram") {
      const igCreds = await resolveSocialCredentials("instagram");
      const igAccountId = igCreds?.externalAccountId;
      const pageToken = igCreds?.accessToken;
      if (!igAccountId || !pageToken) {
        results.push({
          channel: "instagram",
          ok: false,
          status: "not_configured",
          message:
            "Chưa kết nối Instagram Business. Hãy vào mục Settings → Kết nối Mạng xã hội để thêm IG Account ID & Access Token.",
        });
        continue;
      }
      if (!input.imagePublicUrl) {
        results.push({
          channel: "instagram",
          ok: false,
          status: "failed",
          message:
            "Instagram Graph API yêu cầu URL ảnh công khai (HTTPS). Hãy dùng kênh n8n hoặc cung cấp URL ảnh công khai.",
        });
        continue;
      }

      try {
        const createRes = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(igAccountId)}/media`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${pageToken}`,
            },
            body: JSON.stringify({
              image_url: input.imagePublicUrl,
              caption: fullMessage,
            }),
            signal: AbortSignal.timeout(15_000),
          }
        );
        const createData = (await createRes.json().catch(() => ({}))) as {
          id?: string;
          error?: { message?: string };
        };
        if (!createRes.ok || !createData.id) {
          results.push({
            channel: "instagram",
            ok: false,
            status: "failed",
            message: sanitizeGeminiErrorDetail(
              createData.error?.message ||
                "Không thể tạo media container trên Instagram."
            ),
          });
          continue;
        }

        const publishRes = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(igAccountId)}/media_publish`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${pageToken}`,
            },
            body: JSON.stringify({
              creation_id: createData.id,
            }),
            signal: AbortSignal.timeout(15_000),
          }
        );
        const publishData = (await publishRes.json().catch(() => ({}))) as {
          id?: string;
          error?: { message?: string };
        };

        if (!publishRes.ok || !publishData.id) {
          results.push({
            channel: "instagram",
            ok: false,
            status: "failed",
            message: sanitizeGeminiErrorDetail(
              publishData.error?.message ||
                "Không thể xuất bản bài viết lên Instagram."
            ),
          });
        } else {
          results.push({
            channel: "instagram",
            ok: true,
            status: "published",
            externalId: publishData.id,
            message: "Đã đăng thành công lên Instagram Business.",
          });
        }
      } catch (err) {
        results.push({
          channel: "instagram",
          ok: false,
          status: "failed",
          message:
            err instanceof Error
              ? `Lỗi kết nối Instagram API: ${sanitizeGeminiErrorDetail(err.message)}`
              : "Không thể kết nối Instagram Graph API.",
        });
      }
    }
  }

  return results;
}
