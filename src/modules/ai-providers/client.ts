import "server-only";
import { GoogleGenAI } from "@google/genai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getGeminiModel } from "@/lib/ai/gemini";
import { decryptApiKey } from "./crypto";
import type { AiProviderCode } from "./registry";

export interface ResolvedAiProvider {
  source: "user_custom" | "system_default";
  provider: AiProviderCode;
  label: string;
  modelName: string;
  apiKey: string;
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
  if (!systemKey) return null;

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
}): Promise<{ text: string; model: string }> {
  if (options.provider === "gemini") {
    const client = new GoogleGenAI({ apiKey: options.apiKey });
    const interaction = await client.interactions.create({
      model: options.modelName,
      ...(options.systemInstruction
        ? { system_instruction: options.systemInstruction }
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
    }),
  });

  const json = (await res.json().catch(() => ({}))) as {
    choices?: Array<{ message?: { content?: string } }>;
    error?: { message?: string };
  };

  if (!res.ok) {
    throw new Error(
      json.error?.message || `OpenRouter trả về lỗi HTTP ${res.status}.`
    );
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
