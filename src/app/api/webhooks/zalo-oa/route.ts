import { NextRequest, NextResponse } from "next/server";
import {
  parseZaloOAWebhookEvent,
  ZaloOAAdapter,
} from "@/modules/omnichannel/adapters/zalo-oa";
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
  const valid = zaloAdapter.verifyWebhookSignature(rawBody, signature);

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
