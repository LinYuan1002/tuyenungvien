export const APP_ROLES = [
  "SUPER_ADMIN",
  "ADMIN",
  "RECRUITER",
  "CONSULTANT",
  "DOCUMENT_STAFF",
  "VIEWER",
] as const;

export type AppRole = (typeof APP_ROLES)[number];

export type Permission =
  | "dashboard:view"
  | "candidates:read"
  | "candidates:create"
  | "candidates:update"
  | "candidates:delete"
  | "candidates:request_delete"
  | "conversations:write"
  | "activities:write"
  | "ai:consult"
  | "ai:approve_outbound"
  | "approvals:read"
  | "approvals:decide"
  | "n8n:view_executions"
  | "system:diagnostics";

const ROLE_PERMISSIONS: Record<AppRole, readonly Permission[]> = {
  SUPER_ADMIN: [
    "dashboard:view",
    "candidates:read",
    "candidates:create",
    "candidates:update",
    "candidates:delete",
    "candidates:request_delete",
    "conversations:write",
    "activities:write",
    "ai:consult",
    "ai:approve_outbound",
    "approvals:read",
    "approvals:decide",
    "n8n:view_executions",
    "system:diagnostics",
  ],
  ADMIN: [
    "dashboard:view",
    "candidates:read",
    "candidates:create",
    "candidates:update",
    "candidates:delete",
    "candidates:request_delete",
    "conversations:write",
    "activities:write",
    "ai:consult",
    "ai:approve_outbound",
    "approvals:read",
    "approvals:decide",
    "n8n:view_executions",
    "system:diagnostics",
  ],
  RECRUITER: [
    "dashboard:view",
    "candidates:read",
    "candidates:create",
    "candidates:update",
    "candidates:request_delete",
    "conversations:write",
    "activities:write",
    "ai:consult",
    "approvals:read",
    "n8n:view_executions",
  ],
  CONSULTANT: [
    "dashboard:view",
    "candidates:read",
    "candidates:create",
    "candidates:update",
    "candidates:request_delete",
    "conversations:write",
    "activities:write",
    "ai:consult",
    "ai:approve_outbound",
    "approvals:read",
  ],
  DOCUMENT_STAFF: [
    "dashboard:view",
    "candidates:read",
    "candidates:update",
    "candidates:request_delete",
    "conversations:write",
    "activities:write",
    "approvals:read",
  ],
  VIEWER: ["dashboard:view", "candidates:read"],
};

const LEGACY_DB_ROLE_MAP: Record<string, AppRole> = {
  super_admin: "SUPER_ADMIN",
  admin: "ADMIN",
  manager: "ADMIN",
  recruiter: "RECRUITER",
  consultant: "CONSULTANT",
  doc_specialist: "DOCUMENT_STAFF",
  document_staff: "DOCUMENT_STAFF",
  viewer: "VIEWER",
};

/**
 * Normalizes canonical uppercase roles and legacy v1.0 PostgreSQL enum roles.
 * Returns null for unrecognized values (default-deny).
 */
export function normalizeRole(raw: unknown): AppRole | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const upper = trimmed.toUpperCase();
  if ((APP_ROLES as readonly string[]).includes(upper)) {
    return upper as AppRole;
  }

  return LEGACY_DB_ROLE_MAP[trimmed.toLowerCase()] ?? null;
}

export function hasPermission(role: AppRole | null, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function isRoleAllowed(
  role: AppRole | null,
  allowedRoles: readonly AppRole[]
): boolean {
  if (!role) return false;
  return allowedRoles.includes(role);
}
