import "server-only";
import { sanitizeGeminiErrorDetail } from "@/lib/ai/gemini";
import {
  filterDiscoveryCandidates,
  parseMetaDiscoveryPayload,
  parseZaloOADiscoveryPayload,
  type DiscoveredSocialAccount,
  type SocialDiscoveryParseResult,
  type SocialDiscoveryRequestCode,
} from "./social-discovery-parser.ts";

const GRAPH_API_BASE = "https://graph.facebook.com/v21.0";
const ZALO_OA_API_URL = "https://openapi.zalo.me/v2.0/oa/getoa";
const DISCOVERY_TIMEOUT_MS = 10_000;

export class SocialDiscoveryError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "SocialDiscoveryError";
    this.code = code;
  }
}

interface GraphResponse {
  ok: boolean;
  status: number;
  body: unknown;
}

function graphErrorMessage(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const error = (body as Record<string, unknown>).error;
  if (!error || typeof error !== "object") return null;
  const message = (error as Record<string, unknown>).message;
  return typeof message === "string" && message.trim()
    ? sanitizeGeminiErrorDetail(message)
    : null;
}

async function fetchJson(
  url: URL | string,
  headers: Record<string, string>
): Promise<{ ok: boolean; status: number; body: unknown }> {
  const res = await fetch(url, {
    method: "GET",
    headers: { Accept: "application/json", ...headers },
    cache: "no-store",
    signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
  });
  const body = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, body };
}

function buildGraphUrl(path: string, fields?: string, limit?: number): URL {
  const url = new URL(`${GRAPH_API_BASE}${path}`);
  if (fields) url.searchParams.set("fields", fields);
  if (limit) url.searchParams.set("limit", String(limit));
  return url;
}

async function discoverMetaAccounts(
  accessToken: string
): Promise<SocialDiscoveryParseResult> {
  const authHeaders = { Authorization: `Bearer ${accessToken}` };

  const [meRes, pagesRes, businessesRes] = await Promise.all([
    fetchJson(
      buildGraphUrl(
        "/me",
        "id,name,category,instagram_business_account{id,username,name}"
      ),
      authHeaders
    ),
    fetchJson(
      buildGraphUrl(
        "/me/accounts",
        "id,name,access_token,instagram_business_account{id,username,name}",
        25
      ),
      authHeaders
    ).catch(() => ({ ok: false, status: 0, body: null }) as GraphResponse),
    fetchJson(
      buildGraphUrl(
        "/me/businesses",
        "id,name,owned_whatsapp_business_accounts{id,name,phone_numbers{id,display_phone_number,verified_name}},client_whatsapp_business_accounts{id,name,phone_numbers{id,display_phone_number,verified_name}}",
        10
      ),
      authHeaders
    ).catch(() => ({ ok: false, status: 0, body: null }) as GraphResponse),
  ]);

  if (!meRes.ok) {
    const detail = graphErrorMessage(meRes.body);
    throw new SocialDiscoveryError(
      "META_TOKEN_INVALID",
      detail
        ? `Meta Graph API từ chối Access Token: ${detail}`
        : "Access Token Meta không hợp lệ hoặc đã hết hạn."
    );
  }

  return parseMetaDiscoveryPayload(
    {
      me: meRes.body,
      pages: pagesRes.ok ? pagesRes.body : null,
      businesses: businessesRes.ok ? businessesRes.body : null,
    },
    accessToken
  );
}

async function discoverZaloAccount(
  accessToken: string
): Promise<SocialDiscoveryParseResult> {
  let res: { ok: boolean; status: number; body: unknown };
  try {
    res = await fetchJson(ZALO_OA_API_URL, { access_token: accessToken });
  } catch (err) {
    throw new SocialDiscoveryError(
      "ZALO_NETWORK_ERROR",
      err instanceof Error
        ? `Lỗi kết nối Zalo Open API: ${sanitizeGeminiErrorDetail(err.message)}`
        : "Không thể kết nối Zalo Open API."
    );
  }
  if (!res.ok) {
    throw new SocialDiscoveryError(
      "ZALO_TOKEN_INVALID",
      `Zalo Open API trả về HTTP ${res.status}. Kiểm tra lại Access Token.`
    );
  }
  const parsed = parseZaloOADiscoveryPayload(res.body);
  if (
    parsed.candidates.length === 0 &&
    parsed.warnings.length > 0
  ) {
    // Token error returned with HTTP 200 (Zalo returns { error: -216, ... })
    const rootError =
      res.body && typeof res.body === "object"
        ? (res.body as Record<string, unknown>).error
        : undefined;
    if (typeof rootError === "number" && rootError !== 0) {
      throw new SocialDiscoveryError(
        "ZALO_TOKEN_INVALID",
        sanitizeGeminiErrorDetail(parsed.warnings[0] ?? "Zalo từ chối Access Token.")
      );
    }
  }
  return parsed;
}

/**
 * Auto-detect social accounts from a single pasted Access Token.
 * Tokens are ALWAYS sent in Authorization headers, never in query strings.
 */
export async function discoverSocialAccounts(input: {
  channelCode: SocialDiscoveryRequestCode;
  accessToken: string;
}): Promise<SocialDiscoveryParseResult> {
  let result: SocialDiscoveryParseResult;
  if (input.channelCode === "zalo_oa") {
    result = await discoverZaloAccount(input.accessToken);
  } else {
    result = await discoverMetaAccounts(input.accessToken);
  }
  return filterDiscoveryCandidates(result, input.channelCode);
}

/**
 * Full candidate shape returned to the admin UI. We omit `accessToken` when it
 * is identical to the input token so the pasted token is never echoed back.
 */
export async function discoverSocialAccountsForUi(input: {
  channelCode: SocialDiscoveryRequestCode;
  accessToken: string;
}): Promise<{
  candidates: DiscoveredSocialAccount[];
  warnings: string[];
}> {
  const parsed = await discoverSocialAccounts(input);
  return {
    candidates: parsed.candidates,
    warnings: parsed.warnings,
  };
}
