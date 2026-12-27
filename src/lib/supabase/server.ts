import "server-only";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies } from "next/headers";
import { env, getSupabasePublishableKey } from "@/lib/env";
import { SupabaseServiceError } from "@/lib/supabase/errors";

type CookieToSet = {
  name: string;
  value: string;
  options: CookieOptions;
};

/**
 * Server-side SSR Supabase client bound to the current user's session cookies.
 * Uses the Publishable Key so all queries enforce Row Level Security (RLS) for the signed-in user.
 */
export async function createSupabaseServerClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = getSupabasePublishableKey();

  if (!url || !publishableKey || url.includes("your-project-id")) {
    throw new SupabaseServiceError({
      code: "MISSING_CONFIG",
      message: "Thiếu cấu hình NEXT_PUBLIC_SUPABASE_URL hoặc NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
      httpStatus: 503,
      hint: "Cập nhật URL và Publishable Key trong file .env.local rồi khởi động lại server.",
    });
  }

  const cookieStore = await cookies();

  return createServerClient(url, publishableKey, {
    cookieOptions: {
      path: "/",
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: CookieToSet[]) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          );
        } catch {
          // Called from a Server Component where mutating cookies is not allowed.
        }
      },
    },
  });
}
