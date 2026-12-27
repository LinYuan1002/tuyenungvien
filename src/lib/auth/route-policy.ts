export type RouteClassification =
  | "public_asset"
  | "public_route"
  | "protected_api"
  | "protected_page";

const PUBLIC_EXACT_ROUTES = new Set([
  "/landing",
  "/login",
  // Built-in local WhatsApp Web QR pairing page. The page itself fails closed
  // via `canAccessLocalPairing` (loopback-only in dev / explicit token).
  "/wa-web",
  "/api/health",
  "/api/auth/logout",
  "/api/webhooks/n8n/candidate-intake",
  "/api/webhooks/meta",
  "/api/webhooks/zalo-oa",
  "/api/whatsapp-web/inbound",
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
  // Prevent open redirects: must start with a single "/" and never "//"
  if (!nextParam.startsWith("/") || nextParam.startsWith("//")) {
    return "/";
  }
  // Reject backslashes and control characters: WHATWG URL treats "/\evil.com"
  // and "/\t/evil.com" as protocol-relative URLs ("//evil.com").
  if (/[\\\u0000-\u001f\u007f]/.test(nextParam)) {
    return "/";
  }
  try {
    const parsed = new URL(nextParam, "http://internal.invalid");
    if (parsed.origin !== "http://internal.invalid") {
      return "/";
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/";
  }
}
