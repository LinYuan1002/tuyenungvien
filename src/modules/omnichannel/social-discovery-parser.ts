/**
 * Pure parsers for social account auto-discovery (no server-only imports, unit-testable).
 *
 * Goal: let an admin paste ONE access token and automatically detect the
 * Facebook Page / Instagram Business / WhatsApp phone numbers / Zalo OA
 * without manually hunting for numeric IDs in developer dashboards.
 */

export type DiscoverableChannelCode =
  | "messenger"
  | "instagram"
  | "whatsapp"
  | "zalo_oa";

export type SocialDiscoveryRequestCode = "meta" | DiscoverableChannelCode;

export interface DiscoveredSocialAccount {
  channelCode: DiscoverableChannelCode;
  accountName: string;
  externalAccountId: string;
  /**
   * Only set when the provider returns a per-Page token that differs from the
   * pasted input token. When omitted, the client reuses the pasted token.
   */
  accessToken?: string;
  tokenSource: "input" | "page";
  detail?: string;
}

export interface SocialDiscoveryParseResult {
  candidates: DiscoveredSocialAccount[];
  warnings: string[];
}

export interface MetaDiscoveryRawPayload {
  me?: unknown;
  pages?: unknown;
  businesses?: unknown;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function asText(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function instagramFromPage(
  page: Record<string, unknown> | null
): { id: string; label: string } | null {
  const ig = asRecord(page?.instagram_business_account);
  const id = asText(ig?.id);
  if (!id) return null;
  const username = asText(ig?.username);
  const name = asText(ig?.name);
  const label = username ? `@${username.replace(/^@/, "")}` : name || `Instagram ${id}`;
  return { id, label };
}

/**
 * Normalizes Graph API responses from:
 *  - GET /me (token belongs to a Page)            → messenger + optional instagram
 *  - GET /me/accounts (token belongs to a User/System User) → pages + IG
 *  - GET /me/businesses (best-effort)             → WhatsApp phone numbers
 */
export function parseMetaDiscoveryPayload(
  raw: MetaDiscoveryRawPayload,
  inputToken: string
): SocialDiscoveryParseResult {
  const candidates: DiscoveredSocialAccount[] = [];
  const warnings: string[] = [];
  const seen = new Set<string>();

  const add = (candidate: DiscoveredSocialAccount) => {
    const key = `${candidate.channelCode}:${candidate.externalAccountId}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(candidate);
  };

  const tokenForPage = (pageToken: string | null): Pick<DiscoveredSocialAccount, "accessToken" | "tokenSource"> => {
    if (pageToken && pageToken !== inputToken) {
      return { accessToken: pageToken, tokenSource: "page" };
    }
    return { tokenSource: "input" };
  };

  // 1. Pasted token is already a Page Access Token → /me is that Page.
  const me = asRecord(raw.me);
  const meId = asText(me?.id);
  const meName = asText(me?.name);
  const meIg = instagramFromPage(me);
  const meLooksLikePage = Boolean(asText(me?.category)) || Boolean(meIg);

  if (meLooksLikePage && meId) {
    add({
      channelCode: "messenger",
      accountName: meName || `Facebook Page ${meId}`,
      externalAccountId: meId,
      tokenSource: "input",
    });
    if (meIg) {
      add({
        channelCode: "instagram",
        accountName: meIg.label,
        externalAccountId: meIg.id,
        tokenSource: "input",
        detail: `Liên kết với Fanpage ${meName || meId}`,
      });
    }
  }

  // 2. User / System User token → list managed Pages (each has its own Page token).
  const pages = asArray(asRecord(raw.pages)?.data);
  for (const item of pages) {
    const page = asRecord(item);
    const pageId = asText(page?.id);
    if (!pageId) continue;
    const pageName = asText(page?.name) || `Facebook Page ${pageId}`;
    const pageToken = asText(page?.access_token);
    const tokenInfo = tokenForPage(pageToken);

    add({
      channelCode: "messenger",
      accountName: pageName,
      externalAccountId: pageId,
      ...tokenInfo,
    });

    const ig = instagramFromPage(page);
    if (ig) {
      add({
        channelCode: "instagram",
        accountName: ig.label,
        externalAccountId: ig.id,
        ...tokenInfo,
        detail: `Liên kết với Fanpage ${pageName}`,
      });
    }
  }

  // 3. Best-effort WhatsApp Business phone numbers from /me/businesses.
  const businesses = asArray(asRecord(raw.businesses)?.data);
  for (const bizItem of businesses) {
    const biz = asRecord(bizItem);
    if (!biz) continue;
    for (const edge of [
      "owned_whatsapp_business_accounts",
      "client_whatsapp_business_accounts",
    ]) {
      const wabas = asArray(asRecord(biz[edge])?.data);
      for (const wabaItem of wabas) {
        const waba = asRecord(wabaItem);
        const wabaName = asText(waba?.name);
        const phones = asArray(asRecord(waba?.phone_numbers)?.data);
        for (const phoneItem of phones) {
          const phone = asRecord(phoneItem);
          const phoneId = asText(phone?.id);
          if (!phoneId) continue;
          const verifiedName = asText(phone?.verified_name);
          const displayPhone = asText(phone?.display_phone_number);
          const baseName = verifiedName || wabaName || "WhatsApp Business";
          add({
            channelCode: "whatsapp",
            accountName: displayPhone ? `${baseName} · ${displayPhone}` : baseName,
            externalAccountId: phoneId,
            tokenSource: "input",
            ...(wabaName ? { detail: `WABA: ${wabaName}` } : {}),
          });
        }
      }
    }
  }

  if (candidates.length === 0) {
    warnings.push(
      "Không tìm thấy tài khoản Meta nào từ Access Token này. Hãy chắc chắn token có quyền pages_show_list, pages_messaging, instagram_basic / instagram_manage_messages (hoặc dán trực tiếp Page Access Token). Với WhatsApp, bạn có thể nhập Phone Number ID thủ công."
    );
  }

  return { candidates, warnings };
}

/** Zalo OA Open API: GET https://openapi.zalo.me/v2.0/oa/getoa (header access_token). */
export function parseZaloOADiscoveryPayload(
  payload: unknown
): SocialDiscoveryParseResult {
  const root = asRecord(payload);
  const data = asRecord(root?.data);
  const errorCode = root?.error;
  if (typeof errorCode === "number" && errorCode !== 0) {
    const msg = asText(root?.message) || `Mã lỗi Zalo ${errorCode}`;
    return {
      candidates: [],
      warnings: [`Zalo Open API từ chối Access Token: ${msg}`],
    };
  }

  const oaId = asText(data?.oa_id ?? data?.id);
  if (!oaId) {
    return {
      candidates: [],
      warnings: ["Không đọc được Zalo OA ID từ phản hồi Open API."],
    };
  }
  const name = asText(data?.name) || `Zalo OA ${oaId}`;
  return {
    candidates: [
      {
        channelCode: "zalo_oa",
        accountName: name,
        externalAccountId: oaId,
        tokenSource: "input",
      },
    ],
    warnings: [],
  };
}

/**
 * Filter discovery results to the provider / channel the admin selected.
 * "meta" returns everything (Page + Instagram + WhatsApp); a specific channel
 * returns only that channel and adds a targeted hint when nothing matches.
 */
export function filterDiscoveryCandidates(
  result: SocialDiscoveryParseResult,
  requested: SocialDiscoveryRequestCode
): SocialDiscoveryParseResult {
  if (requested === "meta") return result;
  const candidates = result.candidates.filter(
    (c) => c.channelCode === requested
  );
  if (candidates.length > 0) {
    return { candidates, warnings: result.warnings.filter((w) => !w.includes("Không tìm thấy tài khoản Meta nào")) };
  }
  if (requested === "zalo_oa") return { candidates: [], warnings: result.warnings };

  const label: Record<Exclude<DiscoverableChannelCode, "zalo_oa">, string> = {
    messenger: "Facebook Page / Messenger",
    instagram: "Instagram Business",
    whatsapp: "WhatsApp Business",
  };
  const hint =
    requested === "whatsapp"
      ? "Không tìm thấy số WhatsApp Business nào từ token này. Bạn có thể dùng form thủ công để nhập Phone Number ID + Access Token."
      : `Không tìm thấy tài khoản ${label[requested]} nào từ Access Token này. Kiểm tra quyền của token hoặc dùng form thủ công.`;
  return { candidates: [], warnings: [hint] };
}
