import "server-only";
import { classifyGeminiError, getGeminiClient, getGeminiModel } from "@/lib/ai/gemini";
import {
  detectLanguageHeuristic,
  findGlossaryTermsInText,
  getLanguageConfig,
  normalizeLanguageCode,
  RECRUITMENT_GLOSSARY,
} from "@/modules/multilingual/config";

export interface TranslationRequest {
  text: string;
  sourceLanguage?: string | null;
  targetLanguage: string;
  contextNote?: string;
}

export interface TranslationResult {
  originalText: string;
  detectedLanguage: string;
  targetLanguage: string;
  translatedText: string;
  glossaryApplied: string[];
  modelUsed: string;
  latencyMs: number;
  skippedSameLanguage: boolean;
}

function buildTranslationPrompt(params: {
  text: string;
  sourceHint: string;
  targetLangCode: string;
  contextNote?: string;
}): string {
  const targetCfg = getLanguageConfig(params.targetLangCode);
  const glossaryLines = RECRUITMENT_GLOSSARY.map((g) => {
    if (targetCfg.code === "id") {
      return `- ${g.term} → ${g.meaningId}`;
    }
    if (targetCfg.code === "vi") {
      return `- ${g.term} → ${g.meaningVi}`;
    }
    return `- ${g.term} (keep official recruitment term)`;
  }).join("\n");

  return [
    "You are the official Multilingual Translation Engine for Recruitment OS (Tokutei Ginou / 特定技能 recruitment).",
    "Translate the input message accurately into the target language while strictly obeying these rules:",
    "1. PRESERVE exact personal names, dates, numbers, phone numbers, currency amounts (JPY/VND/IDR), and official recruitment terms.",
    "2. DO NOT add new promises, opinions, or information that is not in the source text.",
    "3. Return ONLY valid JSON with exact keys: {\"detected_language\": \"<iso-639-1>\", \"translated_text\": \"<string>\"}.",
    `4. Target language: ${targetCfg.name} (${targetCfg.nativeName}, code="${targetCfg.code}"). Tone: ${targetCfg.toneGuideline}`,
    targetCfg.code !== "vi"
      ? `4b. STRICT LANGUAGE PURITY: translated_text MUST be 100% in ${targetCfg.name}. NEVER leave any Vietnamese words, Vietnamese diacritics, or Vietnamese parenthetical notes (e.g., NEVER write "(Điều dưỡng)" or "(Thực tập sinh)") in the output.`
      : "",
    `5. Heuristic source language hint: "${params.sourceHint}" (verify and return the actual ISO 639-1 code).`,
    params.contextNote ? `6. Context: ${params.contextNote}` : "",
    "",
    "Recruitment Glossary to preserve:",
    glossaryLines,
    "",
    "Input message:",
    params.text,
  ]
    .filter(Boolean)
    .join("\n");
}

function parseTranslationJson(raw: string, fallbackLang: string): {
  detectedLanguage: string;
  translatedText: string;
} {
  const trimmed = raw.trim();
  const jsonMatch = trimmed.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
      const detected =
        typeof parsed.detected_language === "string"
          ? normalizeLanguageCode(parsed.detected_language)
          : fallbackLang;
      const translated =
        typeof parsed.translated_text === "string" ? parsed.translated_text.trim() : "";
      if (translated) {
        return { detectedLanguage: detected, translatedText: translated };
      }
    } catch {
      // Fall through to plain text fallback
    }
  }
  return {
    detectedLanguage: fallbackLang,
    translatedText: trimmed,
  };
}

/**
 * Translates a message between any supported language pair (e.g., id <-> vi, ja <-> vi)
 * using the official @google/genai SDK with automatic fast-model fallback.
 */
export async function translateMessage(
  request: TranslationRequest
): Promise<TranslationResult> {
  const startedAt = Date.now();
  const originalText = request.text.trim();
  const targetLanguage = normalizeLanguageCode(request.targetLanguage);
  const sourceHint = request.sourceLanguage
    ? normalizeLanguageCode(request.sourceLanguage)
    : detectLanguageHeuristic(originalText);
  const glossaryApplied = findGlossaryTermsInText(originalText);

  if (!originalText) {
    return {
      originalText: "",
      detectedLanguage: sourceHint,
      targetLanguage,
      translatedText: "",
      glossaryApplied: [],
      modelUsed: "none",
      latencyMs: 0,
      skippedSameLanguage: true,
    };
  }

  // Short-circuit when source is explicitly known and equals target language
  if (request.sourceLanguage && sourceHint === targetLanguage) {
    return {
      originalText,
      detectedLanguage: sourceHint,
      targetLanguage,
      translatedText: originalText,
      glossaryApplied,
      modelUsed: "passthrough",
      latencyMs: Date.now() - startedAt,
      skippedSameLanguage: true,
    };
  }

  const client = getGeminiClient();
  const primaryModel = getGeminiModel();
  const modelCandidates = Array.from(
    new Set([primaryModel, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"])
  );

  const prompt = buildTranslationPrompt({
    text: originalText,
    sourceHint,
    targetLangCode: targetLanguage,
    contextNote: request.contextNote,
  });

  let usedModel = primaryModel;
  let lastError: unknown = null;

  try {
    for (const candidateModel of modelCandidates) {
      usedModel = candidateModel;
      try {
        const interaction = await client.interactions.create({
          model: candidateModel,
          input: prompt,
          store: false,
        });

        const rawOutput = (interaction.output_text ?? "").trim();
        const parsed = parseTranslationJson(rawOutput, sourceHint);
        const vietnameseDiacritic =
          /[ăâđêôơưàáạảãầấậẩẫằắặẳẵèéẹẻẽềếệểễìíịỉĩòóọỏõồốộổỗờớợởỡùúụủũừứựửữỳýỵỷỹ]/i;
        const cleanedTranslation =
          targetLanguage !== "vi"
            ? (parsed.translatedText || originalText)
                .replace(/\s*\(([^()]{1,80})\)/g, (full, inner: string) =>
                  vietnameseDiacritic.test(inner) ? "" : full
                )
                .replace(/[ \t]{2,}/g, " ")
                .replace(/\s+([,.;:!?])/g, "$1")
                .trim()
            : parsed.translatedText || originalText;

        return {
          originalText,
          detectedLanguage: parsed.detectedLanguage,
          targetLanguage,
          translatedText: cleanedTranslation,
          glossaryApplied,
          modelUsed: candidateModel,
          latencyMs: Date.now() - startedAt,
          skippedSameLanguage: parsed.detectedLanguage === targetLanguage,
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

    throw lastError ?? new Error("All Gemini translation models are unavailable.");
  } catch (error) {
    throw classifyGeminiError(error, usedModel);
  }
}
