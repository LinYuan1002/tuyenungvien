import crypto from "crypto";
import { env } from "@/lib/env";

export function signN8nPayload(payload: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

export function verifyN8nSignature(
  payload: string,
  signatureHeader: string | null
): boolean {
  if (!env.N8N_WEBHOOK_SECRET || !signatureHeader) {
    return false;
  }

  const expected = signN8nPayload(payload, env.N8N_WEBHOOK_SECRET);
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(signatureHeader, "utf8");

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
  if (!env.N8N_WEBHOOK_BASE_URL || !env.N8N_WEBHOOK_SECRET) {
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
  });

  return {
    ok: response.ok,
    status: response.status,
    eventId,
  };
}
