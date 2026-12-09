import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  classifyGeminiError,
  getGeminiClient,
  getGeminiModel,
} from "@/lib/ai/gemini";
import {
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
      const customRes = await runCustomProviderText({
        provider: resolved.provider,
        apiKey: resolved.apiKey,
        modelName: resolved.modelName,
        systemInstruction,
        input: userPrompt,
      });
      const cleaned = stripJsonFences(customRes.text);
      const parsed = JSON.parse(cleaned) as Partial<GeneratedMarketingContent>;
      return {
        headline:
          typeof parsed.headline === "string" && parsed.headline.trim()
            ? parsed.headline.trim()
            : "Cơ hội việc làm tại Nhật Bản",
        caption:
          typeof parsed.caption === "string" && parsed.caption.trim()
            ? parsed.caption.trim()
            : customRes.text,
        hashtags: Array.isArray(parsed.hashtags)
          ? parsed.hashtags
              .filter(
                (h): h is string => typeof h === "string" && h.trim().length > 0
              )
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
            : "Clean modern recruitment visual in Japan, bright natural daylight, smiling skilled workers in modern Japanese workplace, high resolution photography, no text overlay",
        videoPrompt:
          typeof parsed.videoPrompt === "string" && parsed.videoPrompt.trim()
            ? parsed.videoPrompt.trim()
            : "Cinematic vertical 9:16 recruitment video in Japan, smooth camera motion showing modern workplace and clean Japanese cityscape in bright morning sunlight",
        storyboard: Array.isArray(parsed.storyboard)
          ? parsed.storyboard
              .filter(
                (s): s is { second: string; visual: string; voiceover: string } =>
                  Boolean(
                    s &&
                      typeof s.second === "string" &&
                      typeof s.visual === "string"
                  )
              )
              .map((s) => ({
                second: s.second,
                visual: s.visual,
                voiceover: typeof s.voiceover === "string" ? s.voiceover : "",
              }))
          : [],
        model: `${resolved.provider}:${customRes.model}`,
      };
    }
  }

  const client = getGeminiClient();
  const primaryModel = getGeminiModel();
  const candidates = Array.from(
    new Set([primaryModel, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"])
  );

  let usedModel = primaryModel;
  let lastError: unknown = null;

  try {
    for (const model of candidates) {
      usedModel = model;
      try {
        const interaction = await client.interactions.create({
          model,
          system_instruction: systemInstruction,
          input: userPrompt,
          store: false,
        });

        const rawText = (interaction.output_text ?? "").trim();
        const cleaned = stripJsonFences(rawText);
        const parsed = JSON.parse(cleaned) as Partial<GeneratedMarketingContent>;

        return {
          headline:
            typeof parsed.headline === "string" && parsed.headline.trim()
              ? parsed.headline.trim()
              : "Cơ hội việc làm tại Nhật Bản",
          caption:
            typeof parsed.caption === "string" && parsed.caption.trim()
              ? parsed.caption.trim()
              : rawText,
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
              : "Clean modern recruitment visual in Japan, bright natural daylight, smiling skilled workers in modern Japanese workplace, high resolution photography, no text overlay",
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

    throw lastError ?? new Error("All Gemini content models are unavailable.");
  } catch (error) {
    throw classifyGeminiError(error, usedModel);
  }
}

export type ImageAspectRatio = "1:1" | "4:5" | "9:16" | "16:9";

export async function generateMarketingImage(options: {
  prompt: string;
  aspectRatio: ImageAspectRatio;
}): Promise<GeneratedMarketingImage> {
  const client = getGeminiClient();
  const candidates = [
    "gemini-nano-banana-2.1",
    "gemini-3.1-flash-lite-image",
  ] as const;

  let usedModel: string = candidates[0];
  let lastError: unknown = null;

  try {
    for (const model of candidates) {
      usedModel = model;
      try {
        const interaction = await client.interactions.create({
          model,
          response_modalities: ["image"],
          input: options.prompt,
          generation_config: {
            image_config: {
              aspect_ratio: options.aspectRatio,
            },
          },
          store: false,
        });

        const img = interaction.output_image;
        if (img?.data) {
          const mimeType = img.mime_type || "image/png";
          return {
            mimeType,
            base64: img.data,
            dataUrl: `data:${mimeType};base64,${img.data}`,
            model,
          };
        }

        // Fallback: inspect steps directly
        for (const step of interaction.steps ?? []) {
          if (step.type === "model_output" && Array.isArray(step.content)) {
            for (const item of step.content) {
              if (item.type === "image" && item.data) {
                const mimeType = item.mime_type || "image/png";
                return {
                  mimeType,
                  base64: item.data,
                  dataUrl: `data:${mimeType};base64,${item.data}`,
                  model,
                };
              }
            }
          }
        }

        throw new Error("Gemini không trả về dữ liệu ảnh.");
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message.toLowerCase() : "";
        const retryable =
          msg.includes("429") ||
          msg.includes("503") ||
          msg.includes("quota") ||
          msg.includes("high demand") ||
          msg.includes("unavailable") ||
          msg.includes("not found");
        if (!retryable) {
          throw err;
        }
      }
    }

    throw lastError ?? new Error("Không thể tạo ảnh từ Gemini Image API.");
  } catch (error) {
    throw classifyGeminiError(error, usedModel);
  }
}

export async function startMarketingVideo(options: {
  prompt: string;
  aspectRatio: "9:16" | "16:9";
  durationSeconds: number;
}): Promise<StartedMarketingVideo> {
  const client = getGeminiClient();
  const model = "gemini-omni-1.2-flash";
  const duration = `${Math.min(15, Math.max(3, Math.round(options.durationSeconds)))}s`;

  try {
    const interaction = await client.interactions.create({
      model,
      response_modalities: ["video"],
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
  } catch (error) {
    throw classifyGeminiError(error, model);
  }
}

export async function getMarketingVideoStatus(
  interactionId: string
): Promise<MarketingVideoStatus> {
  const client = getGeminiClient();
  const model = "gemini-omni-1.2-flash";

  try {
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

    // Extract video output from steps
    for (const step of interaction.steps ?? []) {
      if (step.type === "model_output" && Array.isArray(step.content)) {
        for (const item of step.content) {
          if (item.type === "video") {
            const mimeType = item.mime_type || "video/mp4";
            if (item.data) {
              return {
                interactionId,
                status: "completed",
                mimeType,
                videoDataUrl: `data:${mimeType};base64,${item.data}`,
              };
            }
            if (item.uri) {
              return {
                interactionId,
                status: "completed",
                mimeType,
                videoUri: item.uri,
              };
            }
          }
        }
      }
    }

    return {
      interactionId,
      status: "failed",
      error: "Video đã hoàn tất nhưng không tìm thấy luồng dữ liệu video trả về.",
    };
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

export async function getMarketingIntegrationFlags() {
  const [fbCreds, igCreds] = await Promise.all([
    resolveSocialCredentials("messenger"),
    resolveSocialCredentials("instagram"),
  ]);

  return {
    gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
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
