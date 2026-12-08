import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env, getSupabaseSecretKey } from "@/lib/env";
import { SupabaseServiceError } from "@/lib/supabase/errors";

let cachedAdminClient: SupabaseClient | null = null;
let cachedSecretKey: string | null = null;

/**
 * Server-only privileged Supabase client using the Secret Key (bypasses RLS).
 * MUST NEVER be imported or executed in client components.
 * Use strictly for trusted server-side workflows (webhooks, audit logging, admin tasks).
 */
export function createSupabaseAdminClient(): SupabaseClient {
  if (typeof window !== "undefined") {
    throw new Error("Supabase Secret Key client must only be used on the server side.");
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || env.NEXT_PUBLIC_SUPABASE_URL;
  const secretKey = getSupabaseSecretKey();

  if (
    !url ||
    !secretKey ||
    url.includes("your-project-id") ||
    secretKey.includes("your-key")
  ) {
    throw new SupabaseServiceError({
      code: "MISSING_CONFIG",
      message: "Thiếu cấu hình NEXT_PUBLIC_SUPABASE_URL hoặc SUPABASE_SECRET_KEY trên server.",
      httpStatus: 503,
      hint: "Thêm SUPABASE_SECRET_KEY vào file .env.local (không dùng tiền tố NEXT_PUBLIC_) rồi khởi động lại server.",
    });
  }

  if (!cachedAdminClient || cachedSecretKey !== secretKey) {
    cachedAdminClient = createClient(url, secretKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
    cachedSecretKey = secretKey;
  }

  return cachedAdminClient;
}
