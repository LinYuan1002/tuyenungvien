export type AiProviderCode = "gemini" | "openrouter";

export interface AiProviderDefinition {
  code: AiProviderCode;
  name: string;
  description: string;
  keyPrefixHint: string;
  docsUrl: string;
  defaultModel: string;
  presetModels: ReadonlyArray<{
    id: string;
    label: string;
  }>;
}

export const AI_PROVIDER_DEFINITIONS: Record<
  AiProviderCode,
  AiProviderDefinition
> = {
  gemini: {
    code: "gemini",
    name: "Google Gemini (AI Studio)",
    description:
      "Dùng trực tiếp Gemini API key cá nhân từ Google AI Studio (hỗ trợ Content, Tư vấn, Dịch 2 chiều, Ảnh & Video).",
    keyPrefixHint: "AIza...",
    docsUrl: "https://aistudio.google.com/apikey",
    defaultModel: "gemini-4-hydrogen",
    presetModels: [
      { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen (Khuyên dùng)" },
      { id: "gemini-4-neon", label: "Gemini 4 Neon (Mạnh / Suy luận)" },
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite (Nhanh, tiết kiệm)" },
      { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash-Lite (Siêu nhẹ)" },
    ],
  },
  openrouter: {
    code: "openrouter",
    name: "OpenRouter (Đa nhà cung cấp)",
    description:
      "Chỉ cần 1 API key OpenRouter để gọi Claude, DeepSeek, Llama, Qwen, Gemini... linh hoạt theo chi phí và chất lượng.",
    keyPrefixHint: "sk-or-v1-...",
    docsUrl: "https://openrouter.ai/keys",
    defaultModel: "deepseek/deepseek-chat-v3-0324",
    presetModels: [
      { id: "deepseek/deepseek-chat-v3-0324", label: "DeepSeek V3 (Rất rẻ, dịch & viết mượt)" },
      { id: "anthropic/claude-3.7-sonnet", label: "Claude 3.7 Sonnet (Viết Content & tư vấn rất tự nhiên)" },
      { id: "google/gemini-2.5-pro", label: "Google Gemini 2.5 Pro (qua OpenRouter)" },
      { id: "meta-llama/llama-3.3-70b-instruct", label: "Llama 3.3 70B Instruct" },
      { id: "qwen/qwen-2.5-72b-instruct", label: "Qwen 2.5 72B Instruct (Mạnh tiếng Á)" },
    ],
  },
};

export const AI_PROVIDERS_LIST: readonly AiProviderDefinition[] = [
  AI_PROVIDER_DEFINITIONS.gemini,
  AI_PROVIDER_DEFINITIONS.openrouter,
];
