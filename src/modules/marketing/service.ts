import "server-only";
import { GoogleGenAI } from "@google/genai";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  classifyGeminiError,
  GeminiServiceError,
  getGeminiClient,
  getGeminiModel,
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
import { resolveSocialCredentials } from "@/modules/omnichannel/channel-credentials";
import {
  buildMarketingContentSystemPrompt,
  buildMarketingContentUserPrompt,
  type MarketingContentRequest,
} from "./prompts";

export interface GeneratedMarketingContent {
  headline: string;
  caption: string;
  hashtags: string[];
  callToAction: string;
  vietnameseSummary: string;
  imagePrompt: string;
  videoPrompt: string;
  storyboard: Array<{
    second: string;
    visual: string;
    voiceover: string;
  }>;
  model: string;
}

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

export function parseMarketingContentJson(
  rawText: string,
  model: string
): GeneratedMarketingContent {
  const cleaned = stripJsonFences(rawText);
  let parsed: Partial<GeneratedMarketingContent> = {};

  const candidatesToTry = [cleaned];
  const braceMatch = cleaned.match(/\{[\s\S]*\}/);
  if (braceMatch && braceMatch[0] !== cleaned) {
    candidatesToTry.push(braceMatch[0]);
  }

  for (const candidate of candidatesToTry) {
    try {
      const normalized = candidate.replace(/,\s*([}\]])/g, "$1");
      const obj = JSON.parse(normalized);
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        parsed = obj as Partial<GeneratedMarketingContent>;
        break;
      }
    } catch {
      // Try next candidate or fall back cleanly to raw text
    }
  }

  return {
    headline:
      typeof parsed.headline === "string" && parsed.headline.trim()
        ? parsed.headline.trim()
        : "Cơ hội việc làm tại Nhật Bản",
    caption:
      typeof parsed.caption === "string" && parsed.caption.trim()
        ? parsed.caption.trim()
        : rawText.trim() || "Cơ hội việc làm Tokutei Ginou tại Nhật Bản.",
    hashtags: Array.isArray(parsed.hashtags)
      ? parsed.hashtags
          .filter((h): h is string => typeof h === "string" && h.trim().length > 0)
          .map((h) => (h.startsWith("#") ? h.trim() : `#${h.trim()}`))
      : ["#TokuteiGinou", "#KerjaDiJepang", "#RecruitmentOS"],
    callToAction:
      typeof parsed.callToAction === "string" && parsed.callToAction.trim()
        ? parsed.callToAction.trim()
        : "Nhắn tin ngay để được tư vấn miễn phí!",
    vietnameseSummary:
      typeof parsed.vietnameseSummary === "string" &&
      parsed.vietnameseSummary.trim()
        ? parsed.vietnameseSummary.trim()
        : "Nội dung tuyển dụng chuẩn hóa theo đơn hàng.",
    imagePrompt:
      typeof parsed.imagePrompt === "string" && parsed.imagePrompt.trim()
        ? parsed.imagePrompt.trim()
        : "Clean modern recruitment poster in Japan, bright natural daylight, smiling skilled workers in modern Japanese workplace, structured info badge layout, high resolution photography, no watermark",
    videoPrompt:
      typeof parsed.videoPrompt === "string" && parsed.videoPrompt.trim()
        ? parsed.videoPrompt.trim()
        : "Cinematic vertical 9:16 recruitment video in Japan, smooth camera motion showing modern workplace and clean Japanese cityscape in bright morning sunlight",
    storyboard: Array.isArray(parsed.storyboard)
      ? parsed.storyboard
          .filter(
            (s): s is { second: string; visual: string; voiceover: string } =>
              Boolean(s && typeof s.second === "string" && typeof s.visual === "string")
          )
          .map((s) => ({
            second: s.second,
            visual: s.visual,
            voiceover: typeof s.voiceover === "string" ? s.voiceover : "",
          }))
      : [],
    model,
  };
}

export async function generateMarketingContent(
  req: MarketingContentRequest,
  userContext?: { supabase: SupabaseClient; userId: string }
): Promise<GeneratedMarketingContent> {
  const userProfile = userContext
    ? await resolveUserAiProfile(userContext.supabase, userContext.userId)
    : null;
  const personalizationBlock = buildPersonalizationPromptBlock(userProfile);
  const systemInstruction = `${buildMarketingContentSystemPrompt()}${personalizationBlock}`;
  const userPrompt = buildMarketingContentUserPrompt(req);

  // If the logged-in user configured a custom default AI provider (Gemini or OpenRouter), honor it first!
  if (userContext) {
    const resolved = await resolveUserAiProvider(
      userContext.supabase,
      userContext.userId
    );
    if (resolved && resolved.source === "user_custom") {
      try {
        const customRes = await runCustomProviderText({
          provider: resolved.provider,
          apiKey: resolved.apiKey,
          modelName: resolved.modelName,
          systemInstruction,
          input: userPrompt,
          responseFormat:
            resolved.provider === "gemini"
              ? (MARKETING_CONTENT_RESPONSE_FORMAT as unknown as Record<string, unknown>)
              : undefined,
        });
        return parseMarketingContentJson(
          customRes.text,
          `${resolved.provider}:${customRes.model}`
        );
      } catch (err) {
        if (resolved.provider === "gemini") {
          throw classifyGeminiError(err, resolved.modelName);
        }
        throw new GeminiServiceError({
          code: "UNKNOWN_ERROR",
          message:
            err instanceof Error
              ? err.message
              : "Không thể tạo nội dung từ nhà cung cấp AI cá nhân.",
          httpStatus: 502,
          hint: "Kiểm tra lại API Key / Model cá nhân trong Settings → API Key AI.",
          cause: err,
        });
      }
    }
  }

  const primaryModel = getGeminiModel();
  const candidates = Array.from(
    new Set([primaryModel, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"])
  );

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const client = apiKey
    ? new GoogleGenAI({ apiKey, httpOptions: { timeout: 22_000 } })
    : getGeminiClient();

  let usedModel = primaryModel;
  let lastError: unknown = null;
  const startedAt = Date.now();
  const DEADLINE_MS = 45_000;

  try {
    for (const model of candidates) {
      if (Date.now() - startedAt > DEADLINE_MS) {
        break;
      }
      usedModel = model;
      try {
        const supportsLowThinking =
          model.startsWith("gemini-4-") || model.startsWith("gemini-3.5-");
        const interaction = await client.interactions.create({
          model,
          system_instruction: systemInstruction,
          input: userPrompt,
          response_format:
            MARKETING_CONTENT_RESPONSE_FORMAT as unknown as Record<string, unknown>,
          ...(supportsLowThinking
            ? { generation_config: { thinking_level: "low" } }
            : {}),
          store: false,
        });

        const rawText = (interaction.output_text ?? "").trim();
        return parseMarketingContentJson(rawText, model);
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message.toLowerCase() : "";
        const retryable =
          msg.includes("429") ||
          msg.includes("503") ||
          msg.includes("quota") ||
          msg.includes("high demand") ||
          msg.includes("service_unavailable") ||
          msg.includes("unusable") ||
          msg.includes("timeout") ||
          msg.includes("abort");
        if (!retryable) {
          throw err;
        }
      }
    }

    throw lastError ?? new Error("All Gemini content models are unavailable.");
  } catch (error) {
    throw classifyGeminiError(error, usedModel);
  }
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
            const mimeType = img.mime_type || "image/png";
            if (img.data) {
              return {
                mimeType,
                base64: img.data,
                dataUrl: `data:${mimeType};base64,${img.data}`,
                model,
              };
            }
            if (img.uri && img.uri.startsWith("https://")) {
              const mediaRes = await fetch(img.uri, {
                headers: { "x-goog-api-key": keyItem.apiKey },
              });
              if (mediaRes.ok) {
                const arrayBuffer = await mediaRes.arrayBuffer();
                const base64 = Buffer.from(arrayBuffer).toString("base64");
                const resolvedMime =
                  mediaRes.headers.get("content-type")?.split(";")[0]?.trim() ||
                  mimeType;
                return {
                  mimeType: resolvedMime,
                  base64,
                  dataUrl: `data:${resolvedMime};base64,${base64}`,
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
        const client = new GoogleGenAI({ apiKey: keyItem.apiKey });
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
        const client = new GoogleGenAI({ apiKey: keyItem.apiKey });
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
          const mimeType = vid.mime_type || "video/mp4";
          if (vid.data) {
            return {
              interactionId,
              status: "completed",
              mimeType,
              videoDataUrl: `data:${mimeType};base64,${vid.data}`,
            };
          }
          if (vid.uri) {
            if (vid.uri.startsWith("https://")) {
              const mediaRes = await fetch(vid.uri, {
                headers: { "x-goog-api-key": keyItem.apiKey },
              });
              if (mediaRes.ok) {
                const arrayBuffer = await mediaRes.arrayBuffer();
                const base64 = Buffer.from(arrayBuffer).toString("base64");
                return {
                  interactionId,
                  status: "completed",
                  mimeType,
                  videoDataUrl: `data:${mimeType};base64,${base64}`,
                };
              }
            }
            return {
              interactionId,
              status: "completed",
              mimeType,
              videoUri: vid.uri,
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
    n8n: Boolean(
      process.env.N8N_WEBHOOK_BASE_URL?.trim() &&
        process.env.N8N_WEBHOOK_SECRET?.trim()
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
      if (!baseUrl || !secret) {
        results.push({
          channel: "n8n",
          ok: false,
          status: "not_configured",
          message: "Chưa cấu hình N8N_WEBHOOK_BASE_URL hoặc N8N_WEBHOOK_SECRET.",
        });
        continue;
      }

      try {
        const res = await fetch(`${baseUrl}/marketing-publish`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-webhook-secret": secret,
          },
          body: JSON.stringify({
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
          }),
        });

        if (!res.ok) {
          const text = await res.text().catch(() => "");
          results.push({
            channel: "n8n",
            ok: false,
            status: "failed",
            message: `n8n webhook trả về HTTP ${res.status}${text ? `: ${text.slice(0, 120)}` : ""}`,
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
              ? `Lỗi kết nối n8n: ${err.message}`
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
              access_token: pageToken,
            }
          : {
              message: fullMessage,
              access_token: pageToken,
            };

        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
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
              data.error?.message ||
              `Meta Graph API trả về lỗi HTTP ${res.status}.`,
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
              ? `Lỗi kết nối Meta Graph API: ${err.message}`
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
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              image_url: input.imagePublicUrl,
              caption: fullMessage,
              access_token: pageToken,
            }),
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
            message:
              createData.error?.message ||
              "Không thể tạo media container trên Instagram.",
          });
          continue;
        }

        const publishRes = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(igAccountId)}/media_publish`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              creation_id: createData.id,
              access_token: pageToken,
            }),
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
            message:
              publishData.error?.message ||
              "Không thể xuất bản bài viết lên Instagram.",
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
              ? `Lỗi kết nối Instagram API: ${err.message}`
              : "Không thể kết nối Instagram Graph API.",
        });
      }
    }
  }

  return results;
}
