import "server-only";
import { sanitizeGeminiErrorDetail } from "@/lib/ai/gemini";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { decryptApiKey } from "@/modules/ai-providers/crypto";

const OUTBOUND_FETCH_TIMEOUT_MS = 10_000;

export interface ResolvedSocialCredentials {
  source: "database" | "env";
  channelCode: "whatsapp" | "messenger" | "instagram" | "zalo_oa";
  accountName: string;
  externalAccountId: string;
  accessToken: string;
  appSecret?: string;
  verifyToken?: string;
}

export async function resolveSocialCredentials(
  channelCode: "whatsapp" | "messenger" | "instagram" | "zalo_oa"
): Promise<ResolvedSocialCredentials | null> {
  // 1. Check active encrypted account in public.channel_accounts (server-only)
  try {
    const admin = createSupabaseAdminClient();
    if (admin) {
      const { data: channelRow } = await admin
        .from("communication_channels")
        .select("id")
        .eq("code", channelCode)
        .maybeSingle();

      if (channelRow?.id) {
        const { data: accountRow } = await admin
          .from("channel_accounts")
          .select("account_name, external_account_id, metadata")
          .eq("channel_id", channelRow.id)
          .eq("status", "active")
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        const meta =
          accountRow?.metadata && typeof accountRow.metadata === "object"
            ? (accountRow.metadata as Record<string, unknown>)
            : null;

        if (
          accountRow &&
          meta &&
          typeof meta.encrypted_token === "string" &&
          meta.encrypted_token.length > 0
        ) {
          const accessToken = decryptApiKey(meta.encrypted_token);
          const appSecret =
            typeof meta.encrypted_app_secret === "string" &&
            meta.encrypted_app_secret.length > 0
              ? decryptApiKey(meta.encrypted_app_secret)
              : undefined;
          const verifyToken =
            typeof meta.encrypted_verify_token === "string" &&
            meta.encrypted_verify_token.length > 0
              ? decryptApiKey(meta.encrypted_verify_token)
              : typeof meta.verify_token === "string" && meta.verify_token.trim()
                ? meta.verify_token.trim() // legacy rows (pre-hardening plaintext)
                : undefined;

          return {
            source: "database",
            channelCode,
            accountName: accountRow.account_name as string,
            externalAccountId: accountRow.external_account_id as string,
            accessToken,
            appSecret,
            verifyToken,
          };
        }
      }
    }
  } catch {
    // Fall through cleanly to environment variables
  }

  // 2. Fallback to Vercel server environment variables
  if (channelCode === "messenger") {
    const token = process.env.META_PAGE_ACCESS_TOKEN?.trim();
    const pageId = process.env.META_PAGE_ID?.trim();
    if (token && pageId) {
      return {
        source: "env",
        channelCode,
        accountName: "Facebook Page (Env)",
        externalAccountId: pageId,
        accessToken: token,
        appSecret: process.env.META_APP_SECRET?.trim(),
        verifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN?.trim(),
      };
    }
  }

  if (channelCode === "instagram") {
    const token =
      process.env.META_PAGE_ACCESS_TOKEN?.trim() ||
      process.env.INSTAGRAM_PAGE_ACCESS_TOKEN?.trim();
    const igId = process.env.META_INSTAGRAM_ACCOUNT_ID?.trim();
    if (token && igId) {
      return {
        source: "env",
        channelCode,
        accountName: "Instagram Business (Env)",
        externalAccountId: igId,
        accessToken: token,
        appSecret: process.env.META_APP_SECRET?.trim(),
        verifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN?.trim(),
      };
    }
  }

  if (channelCode === "whatsapp") {
    const token =
      process.env.WHATSAPP_ACCESS_TOKEN?.trim() ||
      process.env.WHATSAPP_CLOUD_ACCESS_TOKEN?.trim();
    const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
    if (token && phoneId) {
      return {
        source: "env",
        channelCode,
        accountName: "WhatsApp Business (Env)",
        externalAccountId: phoneId,
        accessToken: token,
        appSecret: process.env.META_APP_SECRET?.trim(),
        verifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN?.trim(),
      };
    }
  }

  if (channelCode === "zalo_oa") {
    const token = process.env.ZALO_OA_ACCESS_TOKEN?.trim();
    if (token) {
      return {
        source: "env",
        channelCode,
        accountName: "Zalo OA (Env)",
        externalAccountId: process.env.ZALO_OA_ID?.trim() || "zalo_oa",
        accessToken: token,
        appSecret:
          process.env.ZALO_OA_SECRET_KEY?.trim() ||
          process.env.ZALO_OA_APP_SECRET?.trim(),
      };
    }
  }

  return null;
}

export async function testSocialCredentialsLive(
  creds: Pick<
    ResolvedSocialCredentials,
    "channelCode" | "externalAccountId" | "accessToken"
  >
): Promise<{ ok: boolean; displayInfo?: string; message: string }> {
  try {
    if (creds.channelCode === "whatsapp") {
      const res = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(creds.externalAccountId)}?fields=id,display_phone_number,verified_name`,
        {
          headers: { Authorization: `Bearer ${creds.accessToken}` },
          signal: AbortSignal.timeout(OUTBOUND_FETCH_TIMEOUT_MS),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        display_phone_number?: string;
        verified_name?: string;
        error?: { message?: string };
      };
      if (!res.ok || data.error) {
        return {
          ok: false,
          message: sanitizeGeminiErrorDetail(
            data.error?.message ||
              `WhatsApp Graph API trả về HTTP ${res.status}.`
          ),
        };
      }
      const info =
        [data.verified_name, data.display_phone_number]
          .filter(Boolean)
          .join(" · ") || creds.externalAccountId;
      return {
        ok: true,
        displayInfo: info,
        message: `Kết nối WhatsApp Business thành công (${info}).`,
      };
    }

    if (creds.channelCode === "messenger" || creds.channelCode === "instagram") {
      const fields =
        creds.channelCode === "instagram" ? "id,username,name" : "id,name";
      // Send the access token in an Authorization header (never in the query string,
      // which would leak into access logs / proxies / browser history).
      const res = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(creds.externalAccountId)}?fields=${fields}`,
        {
          headers: { Authorization: `Bearer ${creds.accessToken}` },
          signal: AbortSignal.timeout(OUTBOUND_FETCH_TIMEOUT_MS),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        name?: string;
        username?: string;
        error?: { message?: string };
      };
      if (!res.ok || data.error) {
        return {
          ok: false,
          message: sanitizeGeminiErrorDetail(
            data.error?.message || `Meta Graph API trả về HTTP ${res.status}.`
          ),
        };
      }
      const info = data.name || data.username || creds.externalAccountId;
      return {
        ok: true,
        displayInfo: info,
        message: `Kết nối ${creds.channelCode === "instagram" ? "Instagram Business" : "Facebook Page"} thành công (${info}).`,
      };
    }

    if (creds.channelCode === "zalo_oa") {
      const res = await fetch("https://openapi.zalo.me/v2.0/oa/getoa", {
        headers: { access_token: creds.accessToken },
        signal: AbortSignal.timeout(OUTBOUND_FETCH_TIMEOUT_MS),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: number;
        message?: string;
        data?: { name?: string; oa_id?: string };
      };
      if (!res.ok || (typeof data.error === "number" && data.error !== 0)) {
        return {
          ok: false,
          message: sanitizeGeminiErrorDetail(
            data.message || `Zalo OA Open API trả về mã lỗi ${data.error ?? res.status}.`
          ),
        };
      }
      const info = data.data?.name || creds.externalAccountId;
      return {
        ok: true,
        displayInfo: info,
        message: `Kết nối Zalo Official Account thành công (${info}).`,
      };
    }

    return { ok: false, message: "Kênh chưa hỗ trợ kiểm tra trực tiếp." };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? `Lỗi kết nối mạng: ${sanitizeGeminiErrorDetail(err.message)}`
          : "Không thể kết nối tới máy chủ mạng xã hội.",
    };
  }
}
