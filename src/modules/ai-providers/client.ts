import "server-only";
import { GoogleGenAI } from "@google/genai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getGeminiModel, sanitizeGeminiErrorDetail } from "@/lib/ai/gemini";
import { decryptApiKey } from "./crypto";
import type { AiProviderCode } from "./registry";

export interface ResolvedAiProvider {
  source: "user_custom" | "system_default";
  provider: AiProviderCode;
  label: string;
  modelName: string;
  apiKey: string;
}

export interface ResolvedGeminiKeyCandidate {
  source: "user_custom" | "system_default";
  label: string;
  apiKey: string;
}

const PLACEHOLDER_GEMINI_KEY_PATTERN =
  /^(your[-_ ]?|replace[-_ ]?|changeme|placeholder|example|dummy|test[-_ ]?key|<.*>)/i;

/**
 * Filters empty, placeholder, or obviously malformed Gemini keys so the app skips
 * guaranteed 401/403 round-trips and falls back cleanly (e.g. to user BYOK keys or local templates).
 * Real Google Gemini keys are long tokens (AIza... or AQ....).
 */
export function isUsableGeminiApiKey(raw: string | null | undefined): boolean {
  const key = (raw ?? "").trim();
  if (!key || key.length < 20) return false;
  if (/\s/.test(key)) return false;
  if (PLACEHOLDER_GEMINI_KEY_PATTERN.test(key)) return false;
  return true;
}

/**
 * Resolves ordered Gemini API keys for native multimodal endpoints (Nano Banana Image & Omni Video).
 * Honors the signed-in user's active Gemini BYOK key(s) in `user_ai_connections` first
 * (even when their default text provider is OpenRouter), then falls back to server `GEMINI_API_KEY`.
 */
export async function resolveGeminiApiKeys(userContext?: {
  supabase: SupabaseClient;
  userId: string;
}): Promise<ResolvedGeminiKeyCandidate[]> {
  const results: ResolvedGeminiKeyCandidate[] = [];
  const seenKeys = new Set<string>();

  if (userContext?.supabase && userContext.userId) {
    try {
      const { data, error } = await userContext.supabase
        .from("user_ai_connections")
        .select("label, encrypted_api_key, is_default")
        .eq("user_id", userContext.userId)
        .eq("provider", "gemini")
        .eq("is_active", true)
        .order("is_default", { ascending: false })
        .order("updated_at", { ascending: false });

      if (!error && Array.isArray(data)) {
        for (const row of data) {
          if (!row?.encrypted_api_key) continue;
          try {
            const decrypted = decryptApiKey(row.encrypted_api_key as string).trim();
            if (isUsableGeminiApiKey(decrypted) && !seenKeys.has(decrypted)) {
              seenKeys.add(decrypted);
              results.push({
                source: "user_custom",
                label: (row.label as string) || "Gemini cá nhân",
                apiKey: decrypted,
              });
            }
          } catch {
            // Skip undecryptable key row and continue to next candidate
          }
        }
      }
    } catch {
      // Table may not be migrated yet -> safely continue to system GEMINI_API_KEY
    }
  }

  const systemKey = process.env.GEMINI_API_KEY?.trim();
  if (systemKey && isUsableGeminiApiKey(systemKey) && !seenKeys.has(systemKey)) {
    seenKeys.add(systemKey);
    results.push({
      source: "system_default",
      label: "Gemini hệ thống",
      apiKey: systemKey,
    });
  }

  return results;
}

export async function resolveUserAiProvider(
  supabase: SupabaseClient,
  userId: string
): Promise<ResolvedAiProvider | null> {
  try {
    const { data, error } = await supabase
      .from("user_ai_connections")
      .select("provider, label, model_name, encrypted_api_key")
      .eq("user_id", userId)
      .eq("is_default", true)
      .eq("is_active", true)
      .maybeSingle();

    if (!error && data?.encrypted_api_key) {
      const decrypted = decryptApiKey(data.encrypted_api_key as string);
      if (decrypted) {
        return {
          source: "user_custom",
          provider: data.provider as AiProviderCode,
          label: data.label as string,
          modelName: data.model_name as string,
          apiKey: decrypted,
        };
      }
    }
  } catch {
    // Table may not be migrated yet or decrypt failed -> safely fall back to system Gemini
  }

  const systemKey = process.env.GEMINI_API_KEY?.trim();
  if (!systemKey || !isUsableGeminiApiKey(systemKey)) return null;

  return {
    source: "system_default",
    provider: "gemini",
    label: "Gemini hệ thống",
    modelName: getGeminiModel(),
    apiKey: systemKey,
  };
}

export async function runCustomProviderText(options: {
  provider: AiProviderCode;
  apiKey: string;
  modelName: string;
  systemInstruction?: string;
  input: string;
  responseFormat?: Record<string, unknown>;
}): Promise<{ text: string; model: string }> {
  if (options.provider === "gemini") {
    const client = new GoogleGenAI({
      apiKey: options.apiKey,
      httpOptions: { timeout: 35_000 },
    });
    const supportsLowThinking =
      options.modelName.startsWith("gemini-4-") ||
      options.modelName.startsWith("gemini-3.5-");
    const interaction = await client.interactions.create({
      model: options.modelName,
      ...(options.systemInstruction
        ? { system_instruction: options.systemInstruction }
        : {}),
      ...(options.responseFormat
        ? { response_format: options.responseFormat }
        : {}),
      ...(supportsLowThinking
        ? { generation_config: { thinking_level: "low" } }
        : {}),
      input: options.input,
      store: false,
    });
    return {
      text: (interaction.output_text ?? "").trim(),
      model: options.modelName,
    };
  }

  // OpenRouter unified chat completions API
  const messages: Array<{ role: "system" | "user"; content: string }> = [];
  if (options.systemInstruction) {
    messages.push({ role: "system", content: options.systemInstruction });
  }
  messages.push({ role: "user", content: options.input });

  const appUrl =
    process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://tuyenungvien.vercel.app";

  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    signal: AbortSignal.timeout(35_000),
    headers: {
      Authorization: `Bearer ${options.apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": appUrl,
      "X-Title": "Recruitment OS",
    },
    body: JSON.stringify({
      model: options.modelName,
      messages,
      temperature: 0.4,
      ...(options.responseFormat
        ? { response_format: { type: "json_object" } }
        : {}),
    }),
  });

  const json = (await res.json().catch(() => ({}))) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { message?: string };
  };

  if (!res.ok) {
    const rawDetail =
      json.error?.message || `OpenRouter trả về lỗi HTTP ${res.status}.`;
    throw new Error(sanitizeGeminiErrorDetail(rawDetail));
  }

  const text = json.choices?.[0]?.message?.content?.trim() ?? "";
  if (!text) {
    throw new Error("OpenRouter không trả về nội dung văn bản.");
  }

  return { text, model: options.modelName };
}

export async function testProviderConnection(options: {
  provider: AiProviderCode;
  apiKey: string;
  modelName: string;
}): Promise<{ ok: true; latencyMs: number; model: string; reply: string }> {
  const startedAt = Date.now();
  const res = await runCustomProviderText({
    provider: options.provider,
    apiKey: options.apiKey,
    modelName: options.modelName,
    input: 'Reply with exactly "OK" to confirm API connection.',
  });
  return {
    ok: true,
    latencyMs: Date.now() - startedAt,
    model: res.model,
    reply: res.text || "OK",
  };
}
