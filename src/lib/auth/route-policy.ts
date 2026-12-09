export type RouteClassification =
  | "public_asset"
  | "public_route"
  | "protected_api"
  | "protected_page";

const PUBLIC_EXACT_ROUTES = new Set([
  "/login",
  "/api/health",
  "/api/auth/logout",
  "/api/webhooks/n8n/candidate-intake",
  "/api/webhooks/meta",
  "/api/webhooks/zalo-oa",
]);

export function classifyRoute(pathname: string): RouteClassification {
  if (
    pathname.startsWith("/_next/") ||
    pathname.startsWith("/favicon") ||
    /\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map)$/i.test(pathname)
  ) {
    return "public_asset";
  }

  if (PUBLIC_EXACT_ROUTES.has(pathname)) {
    return "public_route";
  }

  if (pathname.startsWith("/api/")) {
    return "protected_api";
  }

  return "protected_page";
}

export function sanitizeNextPath(nextParam: string | null | undefined): string {
  if (!nextParam) return "/";
  // Prevent open redirects (must start with single "/" and not "//")
  if (nextParam.startsWith("/") && !nextParam.startsWith("//")) {
    return nextParam;
  }
  return "/";
}
