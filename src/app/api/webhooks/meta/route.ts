import { createHash, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  parseMetaWebhookEvents,
  verifyMetaHubSignature,
} from "@/modules/omnichannel/adapters/meta";
import { resolveSocialCredentials } from "@/modules/omnichannel/channel-credentials";
import { ingestVerifiedWebhookMessage } from "@/modules/omnichannel/inbound-ingest";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Constant-time string comparison (hash-first so lengths never leak). */
function safeEqual(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a, "utf8").digest();
  const hb = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(ha, hb);
}

/**
 * Meta Webhook Verification Handshake (WhatsApp Business Cloud API + Messenger + Instagram).
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");
  const expectedTokens: string[] = [];
  const envVerifyToken = process.env.META_WEBHOOK_VERIFY_TOKEN?.trim();
  if (envVerifyToken) expectedTokens.push(envVerifyToken);

  try {
    const credsList = await Promise.all([
      resolveSocialCredentials("messenger"),
      resolveSocialCredentials("whatsapp"),
      resolveSocialCredentials("instagram"),
    ]);
    for (const creds of credsList) {
      const dbToken = creds?.verifyToken?.trim();
      if (dbToken) expectedTokens.push(dbToken);
    }
  } catch {
    // DB lookup is best-effort; env tokens still work.
  }

  if (
    mode === "subscribe" &&
    expectedTokens.length > 0 &&
    token &&
    challenge &&
    expectedTokens.some((expected) => safeEqual(token, expected))
  ) {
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

  // Accept the env app secret and/or app secrets stored (encrypted) via Settings.
  const appSecrets: string[] = [];
  const envAppSecret = process.env.META_APP_SECRET?.trim();
  if (envAppSecret) appSecrets.push(envAppSecret);
  try {
    const credsList = await Promise.all([
      resolveSocialCredentials("messenger"),
      resolveSocialCredentials("whatsapp"),
      resolveSocialCredentials("instagram"),
    ]);
    for (const creds of credsList) {
      const dbSecret = creds?.appSecret?.trim();
      if (dbSecret) appSecrets.push(dbSecret);
    }
  } catch {
    // DB lookup is best-effort; env app secret still works.
  }

  const valid = appSecrets.some((secret) =>
    verifyMetaHubSignature(rawBody, signature, secret)
  );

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
