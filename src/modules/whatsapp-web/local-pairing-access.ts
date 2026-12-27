import { timingSafeEqual } from "node:crypto";

/**
 * Access guard for the built-in local WhatsApp Web pairing page (`/wa-web`).
 *
 * The page and its Server Actions can drive the bridge QR session, so they must
 * NEVER be reachable on a public deployment without an explicit access token:
 *   1. `WA_WEB_PAIRING_TOKEN` (>= 16 chars) supplied as `?token=...` — works anywhere.
 *   2. Loopback-only bypass (`localhost` / `127.0.0.1` / `::1`) for local
 *      development (`NODE_ENV !== "production"`) or when explicitly enabled via
 *      `WA_WEB_PAIRING_ALLOW_LOOPBACK=1`.
 */

const IPV4_LOOPBACK_RE = /^127(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

type HeaderReader = Pick<Headers, "get">;

function stripLoopbackIpv4(hostname: string): boolean {
  return IPV4_LOOPBACK_RE.test(hostname);
}

export function isLoopbackHost(hostHeader: string | null | undefined): boolean {
  if (typeof hostHeader !== "string") return false;
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed || !/^[a-z0-9.\-:\[\]]+$/.test(trimmed)) return false;

  let hostname: string;
  if (trimmed.startsWith("[")) {
    const closing = trimmed.indexOf("]");
    if (closing <= 1) return false;
    const rest = trimmed.slice(closing + 1);
    if (rest && !/^:\d{1,5}$/.test(rest)) return false;
    hostname = trimmed.slice(1, closing);
  } else {
    const colonCount = (trimmed.match(/:/g) ?? []).length;
    if (colonCount === 0) {
      hostname = trimmed;
    } else if (colonCount === 1) {
      const separator = trimmed.indexOf(":");
      const hostPart = trimmed.slice(0, separator);
      const portPart = trimmed.slice(separator + 1);
      if (!hostPart || !/^\d{1,5}$/.test(portPart)) return false;
      hostname = hostPart;
    } else {
      // Bare IPv6 literal such as "::1".
      hostname = trimmed;
    }
  }

  if (hostname === "localhost" || hostname === "::1") return true;
  return stripLoopbackIpv4(hostname);
}

export function hasValidPairingToken(provided: string | null | undefined): boolean {
  const expected = process.env.WA_WEB_PAIRING_TOKEN?.trim() || "";
  if (expected.length < 16 || !provided) return false;
  const a = Buffer.from(provided.trim(), "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function isLoopbackClientIp(ip: string | null | undefined): boolean {
  const value = ip?.trim().toLowerCase() || "";
  if (!value) return false;
  if (value === "::1" || value === "127.0.0.1") return true;
  // IPv4-mapped IPv6 loopback (Node/Next on Windows may report ::ffff:127.0.0.1)
  if (value.startsWith("::ffff:")) {
    return stripLoopbackIpv4(value.slice("::ffff:".length));
  }
  return stripLoopbackIpv4(value);
}

export function canAccessLocalPairing(
  requestHeaders: HeaderReader,
  token?: string | null
): boolean {
  if (hasValidPairingToken(token)) return true;

  const allowLoopbackBypass =
    process.env.NODE_ENV !== "production" ||
    process.env.WA_WEB_PAIRING_ALLOW_LOOPBACK?.trim() === "1";
  if (!allowLoopbackBypass) return false;

  const host = requestHeaders.get("host");
  if (!isLoopbackHost(host)) return false;

  const forwardedHost = requestHeaders.get("x-forwarded-host");
  if (forwardedHost && !isLoopbackHost(forwardedHost)) return false;

  const forwardedFor = requestHeaders.get("x-forwarded-for");
  if (forwardedFor) {
    const firstHop = forwardedFor.split(",")[0]?.trim() || "";
    if (!isLoopbackClientIp(firstHop)) return false;
  }

  const realIp = requestHeaders.get("x-real-ip");
  if (realIp && !isLoopbackClientIp(realIp)) return false;

  return true;
}
