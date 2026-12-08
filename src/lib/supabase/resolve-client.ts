import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export interface ResolvedSupabaseContext {
  supabase: SupabaseClient;
  authMode: "user_rls" | "server_admin";
  userId: string | null;
}

/**
 * Resolves the appropriate server-side Supabase client:
 * - If a user is signed in via Supabase Auth cookies, uses the SSR Publishable-key client
 *   so PostgreSQL Row Level Security (RLS) is strictly enforced for that user's role.
 * - If no auth session cookie exists yet (internal admin console before Auth UI login),
 *   uses the server-only Secret-key client.
 */
export async function resolveServerSupabase(): Promise<ResolvedSupabaseContext> {
  try {
    const ssrClient = await createSupabaseServerClient();
    const {
      data: { user },
    } = await ssrClient.auth.getUser();

    if (user) {
      return {
        supabase: ssrClient,
        authMode: "user_rls",
        userId: user.id,
      };
    }
  } catch {
    // Fall through to server admin client if SSR cookie context is unavailable.
  }

  return {
    supabase: createSupabaseAdminClient(),
    authMode: "server_admin",
    userId: null,
  };
}
