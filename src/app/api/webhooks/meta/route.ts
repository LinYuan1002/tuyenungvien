import { NextRequest, NextResponse } from "next/server";
import {
  parseMetaWebhookEvents,
  verifyMetaHubSignature,
} from "@/modules/omnichannel/adapters/meta";
import { ingestVerifiedWebhookMessage } from "@/modules/omnichannel/inbound-ingest";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Meta Webhook Verification Handshake (WhatsApp Business Cloud API + Messenger + Instagram).
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");
  const expectedToken = process.env.META_WEBHOOK_VERIFY_TOKEN?.trim();

  if (mode === "subscribe" && expectedToken && token === expectedToken && challenge) {
    return new NextResponse(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  }

  return NextResponse.json(
    { ok: false, error: { code: "WEBHOOK_VERIFY_FAILED", message: "Invalid Meta verify token." } },
    { status: 403 }
  );
}

/**
 * Meta Unified Inbound Webhook (WhatsApp Business + Facebook Messenger + Instagram Messaging).
 * Strictly verifies X-Hub-Signature-256 (HMAC-SHA256) before ingesting.
 */
export async function POST(request: NextRequest) {
  const rawBody = await request.text();
  const signature = request.headers.get("x-hub-signature-256");
  const valid = verifyMetaHubSignature(rawBody, signature, process.env.META_APP_SECRET);

  if (!valid) {
    return NextResponse.json(
      { ok: false, error: { code: "INVALID_SIGNATURE", message: "Invalid X-Hub-Signature-256." } },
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

  const events = parseMetaWebhookEvents(payload);
  const results = [];

  for (const event of events) {
    const res = await ingestVerifiedWebhookMessage({
      event,
      rawPayload: payload,
      signatureValid: true,
    });
    results.push(res);
  }

  return NextResponse.json({
    ok: true,
    received: events.length,
    results,
  });
}
