import crypto from "crypto";
import { env } from "@/lib/env";

const PLACEHOLDER_N8N_SECRETS = new Set([
  "change-me-to-a-strong-random-secret",
  "change-me",
  "changeme",
  "secret",
]);
const MIN_N8N_SECRET_LENGTH = 16;
export const N8N_FETCH_TIMEOUT_MS = 15_000;

/**
 * Reject missing, placeholder, or trivially short n8n shared secrets so a
 * default copied from .env.example can never authenticate production traffic.
 */
export function isUsableN8nSecret(secret?: string | null): secret is string {
  const trimmed = secret?.trim();
  if (!trimmed) return false;
  if (PLACEHOLDER_N8N_SECRETS.has(trimmed.toLowerCase())) return false;
  return trimmed.length >= MIN_N8N_SECRET_LENGTH;
}

export function signN8nPayload(payload: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

export function verifyN8nSignature(
  payload: string,
  signatureHeader: string | null,
  secretOverride?: string | null
): boolean {
  const secret = secretOverride?.trim() || env.N8N_WEBHOOK_SECRET?.trim();
  if (!isUsableN8nSecret(secret) || !signatureHeader) {
    return false;
  }

  const expected = signN8nPayload(payload, secret);
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(signatureHeader.trim(), "utf8");

  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export interface N8nDispatchResult {
  ok: boolean;
  status: number;
  eventId: string;
}

export async function dispatchN8nWebhook(
  path: string,
  data: Record<string, unknown>,
  eventId: string = crypto.randomUUID()
): Promise<N8nDispatchResult> {
  if (
    !env.N8N_WEBHOOK_BASE_URL ||
    !isUsableN8nSecret(env.N8N_WEBHOOK_SECRET)
  ) {
    throw new Error("n8n webhook environment variables are not configured.");
  }

  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const url = `${env.N8N_WEBHOOK_BASE_URL.replace(/\/$/, "")}${normalizedPath}`;
  const body = JSON.stringify({
    eventId,
    timestamp: new Date().toISOString(),
    data,
  });

  const signature = signN8nPayload(body, env.N8N_WEBHOOK_SECRET);

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-RecruitmentOS-Event-Id": eventId,
      "X-RecruitmentOS-Signature": signature,
    },
    body,
    signal: AbortSignal.timeout(N8N_FETCH_TIMEOUT_MS),
  });

  return {
    ok: response.ok,
    status: response.status,
    eventId,
  };
}
