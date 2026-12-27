import "server-only";
import { hasPermission } from "@/lib/auth/roles";
import { AuthError, type AuthenticatedContext } from "@/lib/auth/session";
import {
  STAFF_REVIEW_LANGUAGE,
  normalizeLanguageCode,
} from "@/modules/multilingual/config";
import { translateMessage } from "@/modules/multilingual/translation-engine";

export class MessageTranslationError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(code: string, message: string, httpStatus: number) {
    super(message);
    this.name = "MessageTranslationError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface InboxMessageTranslationResult {
  messageId: string;
  targetLanguage: string;
  sourceLanguage: string;
  detectedLanguage: string;
  translatedContent: string;
  translatorType: "ai";
  modelUsed: string;
  glossaryApplied: string[];
  cached: boolean;
  persisted: boolean;
  createdAt: string | null;
}

/**
 * Translates a single persisted inbox message on demand (live AI translation)
 * under the caller's RLS scope, and persists the result in `message_translations`
 * so every staff member sees the cached translation without extra Gemini calls.
 *
 * The original message content is immutable — translations are always stored
 * separately in `message_translations`.
 */
export async function translateInboxMessage(params: {
  ctx: AuthenticatedContext;
  messageId: string;
  targetLanguage?: string | null;
  force?: boolean;
}): Promise<InboxMessageTranslationResult> {
  const { ctx, messageId } = params;

  if (!hasPermission(ctx.role, "ai:consult")) {
    throw new AuthError(
      "FORBIDDEN",
      `Vai trò ${ctx.role} không có quyền dịch tin nhắn bằng AI (ai:consult).`,
      403
    );
  }

  const targetLanguage = normalizeLanguageCode(
    params.targetLanguage || STAFF_REVIEW_LANGUAGE
  );

  const { data: msg, error: msgErr } = await ctx.supabase
    .from("messages")
    .select("id, conversation_id, candidate_id, original_content, original_language, direction")
    .eq("id", messageId)
    .maybeSingle();

  if (msgErr || !msg) {
    throw new MessageTranslationError(
      "MESSAGE_NOT_FOUND",
      "Không tìm thấy tin nhắn trong phạm vi quyền của bạn.",
      404
    );
  }

  const originalText = String(msg.original_content ?? "").trim();
  if (!originalText) {
    throw new MessageTranslationError(
      "EMPTY_MESSAGE",
      "Tin nhắn rỗng, không có nội dung để dịch.",
      400
    );
  }

  const originalLang = normalizeLanguageCode(
    (msg.original_language as string | null) || undefined
  );

  // Same-language message -> passthrough without burning an AI call.
  if (originalLang === targetLanguage && !params.force) {
    return {
      messageId,
      targetLanguage,
      sourceLanguage: originalLang,
      detectedLanguage: originalLang,
      translatedContent: originalText,
      translatorType: "ai",
      modelUsed: "passthrough",
      glossaryApplied: [],
      cached: true,
      persisted: false,
      createdAt: null,
    };
  }

  // Reuse an existing persisted translation for this language unless force=true.
  if (!params.force) {
    const { data: existing } = await ctx.supabase
      .from("message_translations")
      .select(
        "id, source_language, target_language, translated_content, model_used, glossary_applied, created_at"
      )
      .eq("message_id", messageId)
      .eq("target_language", targetLanguage)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing) {
      const glossary = Array.isArray(existing.glossary_applied)
        ? (existing.glossary_applied as unknown[]).filter(
            (item): item is string => typeof item === "string"
          )
        : [];
      return {
        messageId,
        targetLanguage,
        sourceLanguage: (existing.source_language as string | null) ?? originalLang,
        detectedLanguage: (existing.source_language as string | null) ?? originalLang,
        translatedContent: existing.translated_content as string,
        translatorType: "ai",
        modelUsed: (existing.model_used as string | null) ?? "cached",
        glossaryApplied: glossary,
        cached: true,
        persisted: true,
        createdAt: (existing.created_at as string | null) ?? null,
      };
    }
  }

  const result = await translateMessage({
    text: originalText,
    sourceLanguage: (msg.original_language as string | null) || undefined,
    targetLanguage,
    contextNote:
      targetLanguage === "vi"
        ? `Inbox ${msg.direction} message translation for Vietnamese staff review.`
        : `Inbox ${msg.direction} message translation.`,
  });

  const nowIso = new Date().toISOString();
  // If Gemini detects the message is already in the target language, avoid
  // inserting a redundant duplicate row.
  if (
    result.translatedText.trim() === originalText &&
    result.detectedLanguage === targetLanguage
  ) {
    return {
      messageId,
      targetLanguage,
      sourceLanguage: result.detectedLanguage,
      detectedLanguage: result.detectedLanguage,
      translatedContent: originalText,
      translatorType: "ai",
      modelUsed: result.modelUsed,
      glossaryApplied: result.glossaryApplied,
      cached: false,
      persisted: false,
      createdAt: null,
    };
  }

  const { data: inserted, error: insertErr } = await ctx.supabase
    .from("message_translations")
    .insert({
      message_id: messageId,
      source_language: result.detectedLanguage,
      target_language: targetLanguage,
      translated_content: result.translatedText,
      translator_type: "ai",
      model_used: result.modelUsed,
      glossary_applied: result.glossaryApplied,
      created_by: ctx.profile.id,
    })
    .select("id, created_at")
    .single();

  if (insertErr) {
    // Do not fail the live translation response if audit persistence is unavailable;
    // the caller still receives the translated text for immediate display.
    console.error(
      "[message-translation] Failed to persist message_translations row:",
      insertErr.message
    );
  }

  return {
    messageId,
    targetLanguage,
    sourceLanguage: result.detectedLanguage,
    detectedLanguage: result.detectedLanguage,
    translatedContent: result.translatedText,
    translatorType: "ai",
    modelUsed: result.modelUsed,
    glossaryApplied: result.glossaryApplied,
    cached: false,
    persisted: !insertErr && Boolean(inserted),
    createdAt: (inserted?.created_at as string | null) ?? nowIso,
  };
}
