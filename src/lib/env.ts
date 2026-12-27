import "server-only";
import { z } from "zod";

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  NEXT_PUBLIC_APP_NAME: z.string().min(1).default("Recruitment OS"),
  NEXT_PUBLIC_APP_URL: z.string().url().default("http://localhost:3000"),
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().optional(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1).optional(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1).optional(),
  SUPABASE_SECRET_KEY: z.string().min(1).optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
  GEMINI_API_KEY: z.string().min(1).optional(),
  GEMINI_MODEL: z.string().min(1).default("gemini-4-hydrogen"),
  GEMINI_MODEL_FAST: z.string().min(1).default("gemini-3.5-flash-lite"),
  GEMINI_MODEL_REASONING: z.string().min(1).default("gemini-4-neon"),
  N8N_WEBHOOK_BASE_URL: z.string().url().optional(),
  N8N_WEBHOOK_SECRET: z.string().min(1).optional(),
  // Optional server-side integration secrets (also may be configured in Settings).
  AI_KEY_ENCRYPTION_SECRET: z.string().min(1).optional(),
  META_APP_SECRET: z.string().min(1).optional(),
  META_WEBHOOK_VERIFY_TOKEN: z.string().min(1).optional(),
  META_PAGE_ID: z.string().min(1).optional(),
  META_PAGE_ACCESS_TOKEN: z.string().min(1).optional(),
  META_INSTAGRAM_ACCOUNT_ID: z.string().min(1).optional(),
  INSTAGRAM_PAGE_ACCESS_TOKEN: z.string().min(1).optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().min(1).optional(),
  WHATSAPP_CLOUD_ACCESS_TOKEN: z.string().min(1).optional(),
  WHATSAPP_ACCESS_TOKEN: z.string().min(1).optional(),
  ZALO_OA_APP_ID: z.string().min(1).optional(),
  ZALO_OA_SECRET_KEY: z.string().min(1).optional(),
  ZALO_OA_ACCESS_TOKEN: z.string().min(1).optional(),
  ZALO_OA_ID: z.string().min(1).optional(),
  // Optional self-hosted WhatsApp Web (QR linked-device) bridge (unofficial).
  WA_WEB_BRIDGE_URL: z.string().url().optional(),
  WA_WEB_BRIDGE_SECRET: z.string().min(1).optional(),
  WA_BRIDGE_CALLBACK_URL: z.string().url().optional(),
  WA_WEB_PAIRING_TOKEN: z.string().min(1).optional(),
  WA_WEB_PAIRING_ALLOW_LOOPBACK: z.string().optional(),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

function parseEnv(): ServerEnv {
  const parsed = serverEnvSchema.safeParse({
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_APP_NAME: process.env.NEXT_PUBLIC_APP_NAME,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL || undefined,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || undefined,
    NEXT_PUBLIC_SUPABASE_ANON_KEY:
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || undefined,
    SUPABASE_SECRET_KEY: process.env.SUPABASE_SECRET_KEY || undefined,
    SUPABASE_SERVICE_ROLE_KEY:
      process.env.SUPABASE_SERVICE_ROLE_KEY || undefined,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY || undefined,
    GEMINI_MODEL: process.env.GEMINI_MODEL || undefined,
    GEMINI_MODEL_FAST: process.env.GEMINI_MODEL_FAST || undefined,
    GEMINI_MODEL_REASONING: process.env.GEMINI_MODEL_REASONING || undefined,
    N8N_WEBHOOK_BASE_URL: process.env.N8N_WEBHOOK_BASE_URL || undefined,
    N8N_WEBHOOK_SECRET: process.env.N8N_WEBHOOK_SECRET || undefined,
    AI_KEY_ENCRYPTION_SECRET:
      process.env.AI_KEY_ENCRYPTION_SECRET || undefined,
    META_APP_SECRET: process.env.META_APP_SECRET || undefined,
    META_WEBHOOK_VERIFY_TOKEN:
      process.env.META_WEBHOOK_VERIFY_TOKEN || undefined,
    META_PAGE_ID: process.env.META_PAGE_ID || undefined,
    META_PAGE_ACCESS_TOKEN: process.env.META_PAGE_ACCESS_TOKEN || undefined,
    META_INSTAGRAM_ACCOUNT_ID:
      process.env.META_INSTAGRAM_ACCOUNT_ID || undefined,
    INSTAGRAM_PAGE_ACCESS_TOKEN:
      process.env.INSTAGRAM_PAGE_ACCESS_TOKEN || undefined,
    WHATSAPP_PHONE_NUMBER_ID: process.env.WHATSAPP_PHONE_NUMBER_ID || undefined,
    WHATSAPP_CLOUD_ACCESS_TOKEN:
      process.env.WHATSAPP_CLOUD_ACCESS_TOKEN || undefined,
    WHATSAPP_ACCESS_TOKEN: process.env.WHATSAPP_ACCESS_TOKEN || undefined,
    ZALO_OA_APP_ID: process.env.ZALO_OA_APP_ID || undefined,
    ZALO_OA_SECRET_KEY: process.env.ZALO_OA_SECRET_KEY || undefined,
    ZALO_OA_ACCESS_TOKEN: process.env.ZALO_OA_ACCESS_TOKEN || undefined,
    ZALO_OA_ID: process.env.ZALO_OA_ID || undefined,
    WA_WEB_BRIDGE_URL: process.env.WA_WEB_BRIDGE_URL || undefined,
    WA_WEB_BRIDGE_SECRET: process.env.WA_WEB_BRIDGE_SECRET || undefined,
    WA_BRIDGE_CALLBACK_URL: process.env.WA_BRIDGE_CALLBACK_URL || undefined,
    WA_WEB_PAIRING_TOKEN: process.env.WA_WEB_PAIRING_TOKEN || undefined,
    WA_WEB_PAIRING_ALLOW_LOOPBACK: process.env.WA_WEB_PAIRING_ALLOW_LOOPBACK || undefined,
  });

  if (!parsed.success) {
    const formatted = parsed.error.flatten().fieldErrors;
    throw new Error(
      `Invalid environment configuration: ${JSON.stringify(formatted)}`
    );
  }

  return parsed.data;
}

export const env = parseEnv();

export function getSupabasePublishableKey(): string | undefined {
  return (
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

export function getSupabaseSecretKey(): string | undefined {
  return (
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    env.SUPABASE_SECRET_KEY ||
    env.SUPABASE_SERVICE_ROLE_KEY
  );
}

export function getIntegrationStatus() {
  return {
    supabase: Boolean(
      (process.env.NEXT_PUBLIC_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL) &&
        getSupabasePublishableKey()
    ),
    gemini: Boolean(process.env.GEMINI_API_KEY || env.GEMINI_API_KEY),
    n8n: Boolean(
      (process.env.N8N_WEBHOOK_BASE_URL || env.N8N_WEBHOOK_BASE_URL) &&
        (process.env.N8N_WEBHOOK_SECRET || env.N8N_WEBHOOK_SECRET)
    ),
  };
}
