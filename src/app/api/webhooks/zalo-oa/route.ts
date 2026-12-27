import { NextRequest, NextResponse } from "next/server";
import {
  parseZaloOAWebhookEvent,
  verifyZaloOASignature,
  ZaloOAAdapter,
} from "@/modules/omnichannel/adapters/zalo-oa";
import { resolveSocialCredentials } from "@/modules/omnichannel/channel-credentials";
import { ingestVerifiedWebhookMessage } from "@/modules/omnichannel/inbound-ingest";

export const runtime = "nodejs";
export const maxDuration = 60;

const zaloAdapter = new ZaloOAAdapter();

/**
 * Zalo Official Account Open API Inbound Webhook.
 * Strictly verifies X-ZEvent-Signature (SHA-256) before ingesting.
 */
export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-zevent-signature");
  let valid = zaloAdapter.verifyWebhookSignature(rawBody, signature);

  // Fallback: app secret saved (encrypted) via Settings when env is not configured.
  if (!valid) {
    try {
      const zaloCreds = await resolveSocialCredentials("zalo_oa");
      const appId = process.env.ZALO_OA_APP_ID?.trim();
      if (zaloCreds?.appSecret && appId) {
        let timestamp: string | null = null;
        try {
          const parsedBody = JSON.parse(rawBody) as Record<string, unknown>;
          if (parsedBody.timestamp !== undefined) {
            timestamp = String(parsedBody.timestamp);
          }
        } catch {
          timestamp = null;
        }
        valid = verifyZaloOASignature({
          rawBody,
          signatureHeader: signature,
          appId,
          oaSecretKey: zaloCreds.appSecret,
          timestamp,
        });
      }
    } catch {
      valid = false;
    }
  }

  if (!valid) {
    return NextResponse.json(
      { ok: false, error: { code: "INVALID_SIGNATURE", message: "Invalid X-ZEvent-Signature." } },
      { status: 401 }
    );
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json(
      { ok: false, error: { code: "INVALID_JSON", message: "Malformed JSON payload." } },
      { status: 400 }
    );
  }

  const event = parseZaloOAWebhookEvent(payload);
  if (!event) {
    // Non-text or system event acknowledged cleanly
    return NextResponse.json({ ok: true, received: 0 });
  }

  const result = await ingestVerifiedWebhookMessage({
    event,
    rawPayload: payload,
    signatureValid: true,
  });

  return NextResponse.json({ ok: true, received: 1, result });
}
