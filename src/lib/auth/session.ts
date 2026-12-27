import "server-only";
import { cache } from "react";
import { NextResponse } from "next/server";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  hasPermission,
  isRoleAllowed,
  normalizeRole,
  type AppRole,
  type Permission,
} from "@/lib/auth/roles";

export type AuthErrorCode =
  | "UNAUTHENTICATED"
  | "SESSION_EXPIRED"
  | "ACCOUNT_INACTIVE"
  | "FORBIDDEN";

export class AuthError extends Error {
  readonly code: AuthErrorCode;
  readonly httpStatus: 401 | 403;

  constructor(code: AuthErrorCode, message: string, httpStatus: 401 | 403) {
    super(message);
    this.name = "AuthError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface StaffProfile {
  id: string;
  email: string;
  fullName: string;
  role: AppRole;
  rawDbRole: string | null;
  isActive: boolean;
}

export interface AuthenticatedContext {
  supabase: SupabaseClient;
  user: User;
  profile: StaffProfile;
  role: AppRole;
  authMode: "user_rls";
}

/**
 * Strictly requires a verified Supabase Auth session.
 * NEVER falls back to service_role / server_admin.
 *
 * Wrapped in React `cache()` so layout + page + nested queries inside the same
 * Server Component render share ONE getUser()/profiles round-trip. Route handlers
 * and other non-RSC callers have no React cache dispatcher and execute uncached.
 */
async function resolveAuthContext(): Promise<AuthenticatedContext> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    throw new AuthError(
      error?.message?.toLowerCase().includes("expired")
        ? "SESSION_EXPIRED"
        : "UNAUTHENTICATED",
      "Phiên đăng nhập không tồn tại hoặc đã hết hạn. Vui lòng đăng nhập lại.",
      401
    );
  }

  // Fetch staff profile using the user's own RLS-scoped client (profiles_select_self_or_admin_manager)
  const { data: profileRow, error: profileErr } = await supabase
    .from("profiles")
    .select("id, email, full_name, role, is_active")
    .eq("id", user.id)
    .maybeSingle();

  if (profileErr) {
    throw new AuthError(
      "FORBIDDEN",
      "Không thể xác minh hồ sơ phân quyền của tài khoản.",
      403
    );
  }

  if (profileRow && profileRow.is_active === false) {
    throw new AuthError(
      "ACCOUNT_INACTIVE",
      "Tài khoản của bạn đã bị vô hiệu hóa. Liên hệ quản trị viên.",
      403
    );
  }

  // Authoritative source of truth: public.profiles.role (matches DB Migration 0005 Rev 3).
  // Stale JWT app_metadata.role can NEVER override a downgraded profile role.
  // Fallback to server-managed app_metadata.role ONLY when no profile row exists yet.
  // Never read user_metadata (user-editable!).
  const resolvedRole = profileRow
    ? normalizeRole(profileRow.role)
    : normalizeRole(user.app_metadata?.role);

  if (!resolvedRole) {
    throw new AuthError(
      "FORBIDDEN",
      "Tài khoản chưa được gán vai trò hợp lệ trong hệ thống.",
      403
    );
  }

  const profile: StaffProfile = {
    id: user.id,
    email: profileRow?.email ?? user.email ?? "",
    fullName:
      profileRow?.full_name ??
      (typeof user.user_metadata?.full_name === "string"
        ? user.user_metadata.full_name
        : user.email?.split("@")[0] ?? "Nhân sự"),
    role: resolvedRole,
    rawDbRole: profileRow?.role ?? null,
    isActive: profileRow?.is_active ?? true,
  };

  return {
    supabase,
    user,
    profile,
    role: resolvedRole,
    authMode: "user_rls",
  };
}

const getCachedAuthContext = cache(resolveAuthContext);

export async function requireAuth(): Promise<AuthenticatedContext> {
  return getCachedAuthContext();
}

export async function requirePermission(
  permission: Permission
): Promise<AuthenticatedContext> {
  const ctx = await requireAuth();
  if (!hasPermission(ctx.role, permission)) {
    throw new AuthError(
      "FORBIDDEN",
      `Vai trò ${ctx.role} không có quyền thực hiện thao tác (${permission}).`,
      403
    );
  }
  return ctx;
}

export async function requireRole(
  allowedRoles: readonly AppRole[]
): Promise<AuthenticatedContext> {
  const ctx = await requireAuth();
  if (!isRoleAllowed(ctx.role, allowedRoles)) {
    throw new AuthError(
      "FORBIDDEN",
      `Vai trò ${ctx.role} không nằm trong danh sách được phép truy cập.`,
      403
    );
  }
  return ctx;
}

export function authErrorToResponse(error: AuthError) {
  return NextResponse.json(
    {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
      },
    },
    { status: error.httpStatus }
  );
}
