import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAuth, type AuthenticatedContext } from "@/lib/auth/session";
import type { AppRole } from "@/lib/auth/roles";

export interface ResolvedSupabaseContext {
  supabase: SupabaseClient;
  authMode: "user_rls";
  userId: string;
  role: AppRole;
  auth: AuthenticatedContext;
}

/**
 * Strictly resolves the authenticated user's RLS-enforced Supabase client.
 * Unauthenticated calls always throw AuthError (HTTP 401); no privileged fallback exists.
 */
export async function resolveServerSupabase(): Promise<ResolvedSupabaseContext> {
  const auth = await requireAuth();
  return {
    supabase: auth.supabase,
    authMode: "user_rls",
    userId: auth.user.id,
    role: auth.role,
    auth,
  };
}
