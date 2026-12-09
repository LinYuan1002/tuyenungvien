import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type AiPersonaStyle = "friendly" | "professional" | "energetic" | "concise";

export interface UserAiProfile {
  assistantName: string;
  personaStyle: AiPersonaStyle;
  defaultLanguage: "id" | "vi" | "ja" | "en";
  contactSignature: string | null;
  customInstructions: string | null;
  isEnabled: boolean;
}

export const DEFAULT_USER_AI_PROFILE: UserAiProfile = {
  assistantName: "Trợ lý Recruitment OS",
  personaStyle: "friendly",
  defaultLanguage: "id",
  contactSignature: null,
  customInstructions: null,
  isEnabled: true,
};

const PERSONA_GUIDELINES: Record<AiPersonaStyle, string> = {
  friendly: "Warm, empathetic, approachable, and trustworthy (like a caring senior consultant).",
  professional: "Formal, structured, corporate Japanese recruitment tone with high precision.",
  energetic: "Upbeat, motivating, persuasive yet honest and respectful.",
  concise: "Short, direct, bullet-pointed, easy to read quickly on mobile.",
};

export async function resolveUserAiProfile(
  supabase: SupabaseClient,
  userId: string
): Promise<UserAiProfile | null> {
  try {
    const { data, error } = await supabase
      .from("user_ai_profiles")
      .select(
        "assistant_name, persona_style, default_language, contact_signature, custom_instructions, is_enabled"
      )
      .eq("user_id", userId)
      .maybeSingle();

    if (error || !data || !data.is_enabled) {
      return null;
    }

    return {
      assistantName: (data.assistant_name as string) || DEFAULT_USER_AI_PROFILE.assistantName,
      personaStyle: (data.persona_style as AiPersonaStyle) || "friendly",
      defaultLanguage:
        (data.default_language as "id" | "vi" | "ja" | "en") || "id",
      contactSignature: (data.contact_signature as string | null) ?? null,
      customInstructions: (data.custom_instructions as string | null) ?? null,
      isEnabled: Boolean(data.is_enabled),
    };
  } catch {
    return null;
  }
}

/**
 * Formats the user's personalized AI instructions into a safe prompt block.
 * Safety guardrails always take precedence over user personalization.
 */
export function buildPersonalizationPromptBlock(
  profile: UserAiProfile | null
): string {
  if (!profile || !profile.isEnabled) return "";

  const lines: string[] = [
    "",
    "ACCOUNT PERSONALIZATION (Apply this persona & style, WITHOUT ever violating safety/compliance rules above):",
    `- Assistant / Consultant Name: ${profile.assistantName}`,
    `- Communication Style: ${PERSONA_GUIDELINES[profile.personaStyle]}`,
  ];

  if (profile.contactSignature?.trim()) {
    lines.push(
      `- Contact Signature / CTA to include naturally when appropriate: ${profile.contactSignature.trim()}`
    );
  }

  if (profile.customInstructions?.trim()) {
    lines.push(
      `- Custom Instructions from this account owner: ${profile.customInstructions.trim()}`
    );
  }

  return lines.join("\n");
}
