import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  WA_WEB_MIN_SECRET_LENGTH,
  WA_WEB_THREAD_PREFIX,
  buildWhatsAppWebEventId,
  buildWhatsAppWebThreadId,
  isWhatsAppWebConversation,
  normalizeWhatsAppJid,
  parseWhatsAppWebThreadId,
  sanitizeBridgeSenderName,
  signWhatsAppWebBridgePayload,
  verifyWhatsAppWebBridgeSignature,
} from "../../src/modules/whatsapp-web/protocol.ts";
import { classifyRoute } from "../../src/lib/auth/route-policy.ts";
import {
  canAccessLocalPairing,
  isLoopbackHost,
} from "../../src/modules/whatsapp-web/local-pairing-access.ts";

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("WAWeb-1: JID normalization accepts direct chats only and rejects groups/broadcast/invalid input", () => {
  assert.equal(normalizeWhatsAppJid("6281234567890"), "6281234567890@s.whatsapp.net");
  assert.equal(
    normalizeWhatsAppJid(" 6281234567890@s.whatsapp.net "),
    "6281234567890@s.whatsapp.net"
  );
  assert.equal(normalizeWhatsAppJid("6281234567890@c.us"), "6281234567890@s.whatsapp.net");
  assert.equal(normalizeWhatsAppJid("123456789012345@lid"), "123456789012345@lid");

  assert.equal(normalizeWhatsAppJid("120363025246125486@g.us"), null);
  assert.equal(normalizeWhatsAppJid("status@broadcast"), null);
  assert.equal(normalizeWhatsAppJid("1234"), null);
  assert.equal(normalizeWhatsAppJid("abc12345@s.whatsapp.net"), null);
  assert.equal(normalizeWhatsAppJid("6281234567890@s.whatsapp.net\n"), "6281234567890@s.whatsapp.net");
  assert.equal(normalizeWhatsAppJid("6281234567890@evil.net"), null);
  assert.equal(normalizeWhatsAppJid(""), null);
  assert.equal(normalizeWhatsAppJid(null), null);
  assert.equal(normalizeWhatsAppJid(undefined), null);
});

test("WAWeb-2: Thread IDs round-trip and isolate WhatsApp Web from Official Cloud API threads", () => {
  const threadId = buildWhatsAppWebThreadId("6281234567890@c.us");
  assert.equal(threadId, `${WA_WEB_THREAD_PREFIX}6281234567890@s.whatsapp.net`);
  assert.equal(parseWhatsAppWebThreadId(threadId), "6281234567890@s.whatsapp.net");
  assert.equal(parseWhatsAppWebThreadId("6281234567890"), null);
  assert.equal(parseWhatsAppWebThreadId("waweb:123@g.us"), null);
  assert.equal(buildWhatsAppWebThreadId("120363025246125486@g.us"), null);

  // WA Web tagged by prefix or metadata
  assert.equal(isWhatsAppWebConversation({ external_thread_id: threadId }), true);
  assert.equal(
    isWhatsAppWebConversation({ external_thread_id: null, metadata: { transport: "wa_web" } }),
    true
  );
  // Official Cloud API thread (raw phone / wa_id, no waweb marker) stays on official transport
  assert.equal(
    isWhatsAppWebConversation({
      external_thread_id: "6281234567890",
      metadata: { channel_code: "whatsapp" },
    }),
    false
  );
  assert.equal(
    isWhatsAppWebConversation({
      external_thread_id: "waweb:not-a-jid",
      metadata: { transport: "cloud_api" },
    }),
    false
  );
  assert.equal(isWhatsAppWebConversation({}), false);
});

test("WAWeb-3: Event ID + sender sanitization strip control characters and cap length", () => {
  const eventId = buildWhatsAppWebEventId("  ABC\u0000DEF\u001fGHI  ");
  assert.equal(eventId, "waweb:ABCDEFGHI");
  assert.equal(buildWhatsAppWebEventId(""), "waweb:unknown");
  assert.ok(buildWhatsAppWebEventId("x".repeat(500)).length <= "waweb:".length + 120);

  const name = sanitizeBridgeSenderName("  Budi\n\tSantoso  ", "628123");
  assert.equal(name, "Budi Santoso");
  assert.equal(sanitizeBridgeSenderName("\u0000\u0001", "628123"), "628123");
  assert.equal(sanitizeBridgeSenderName(null, "628123"), "628123");
});

test("WAWeb-4: Bridge HMAC-SHA256 verification rejects tampering, wrong/missing/short secrets", () => {
  const secret = "wa_web_bridge_secret_0123456789";
  assert.ok(secret.length >= WA_WEB_MIN_SECRET_LENGTH);
  const body = JSON.stringify({
    jid: "6281234567890@s.whatsapp.net",
    messageId: "3EB0ABC123",
    content: "Halo kak",
  });
  const sig = signWhatsAppWebBridgePayload(secret, body);
  assert.equal(verifyWhatsAppWebBridgeSignature(body, sig, secret), true);
  assert.equal(verifyWhatsAppWebBridgeSignature(`${body} `, sig, secret), false);
  assert.equal(verifyWhatsAppWebBridgeSignature(body, sig, "another_secret_0123456789"), false);
  assert.equal(verifyWhatsAppWebBridgeSignature(body, null, secret), false);
  assert.equal(verifyWhatsAppWebBridgeSignature(body, "sha256=deadbeef", secret), false);
  assert.equal(verifyWhatsAppWebBridgeSignature(body, sig, "short_secret"), false);
  assert.equal(verifyWhatsAppWebBridgeSignature(body, sig, undefined), false);
  // Uppercase hex is normalized before timing-safe compare
  assert.equal(
    verifyWhatsAppWebBridgeSignature(body, `sha256=${sig.slice(7).toUpperCase()}`, secret),
    true
  );
});

test("WAWeb-5: Only /api/whatsapp-web/inbound is public; status/connect/disconnect remain protected", () => {
  assert.equal(classifyRoute("/api/whatsapp-web/inbound"), "public_route");
  assert.equal(classifyRoute("/api/whatsapp-web/status"), "protected_api");
  assert.equal(classifyRoute("/api/whatsapp-web/connect"), "protected_api");
  assert.equal(classifyRoute("/api/whatsapp-web/disconnect"), "protected_api");
  assert.equal(classifyRoute("/api/inbox/messages/123/translate"), "protected_api");
});

test("WAWeb-6: Inbound route fails closed, verifies raw-body HMAC, and validates direct JID", () => {
  const src = read("src/app/api/whatsapp-web/inbound/route.ts");
  assert.match(src, /WA_WEB_MIN_SECRET_LENGTH/);
  assert.match(src, /await request\.text\(\)/);
  assert.match(src, /verifyWhatsAppWebBridgeSignature\(rawBody, signature, secret\)/);
  assert.match(src, /normalizeWhatsAppJid\(parsed\.data\.jid\)/);
  assert.match(src, /buildWhatsAppWebThreadId\(jid\)/);
  assert.match(src, /buildWhatsAppWebEventId\(parsed\.data\.messageId\)/);
  assert.match(src, /transport:\s*"wa_web"/);
  assert.match(src, /signatureValid:\s*true/);
  // Verify HMAC check runs before JSON parse / ingest
  assert.ok(
    src.indexOf("verifyWhatsAppWebBridgeSignature") < src.indexOf("JSON.parse(rawBody)"),
    "HMAC verification must precede JSON parsing"
  );
  assert.ok(
    src.indexOf("verifyWhatsAppWebBridgeSignature(rawBody, signature, secret)") <
      src.indexOf("await ingestVerifiedWebhookMessage("),
    "HMAC verification must precede ingest"
  );
  assert.doesNotMatch(src, /createSupabaseAdminClient/);
});

test("WAWeb-7: QR control routes are admin-only, rate-limited, no-store, and never raw-deliver text", () => {
  for (const rel of [
    "src/app/api/whatsapp-web/status/route.ts",
    "src/app/api/whatsapp-web/connect/route.ts",
    "src/app/api/whatsapp-web/disconnect/route.ts",
  ]) {
    const src = read(rel);
    assert.match(src, /requireRole\(\["SUPER_ADMIN", "ADMIN"\]\)/, `${rel} must restrict to admins`);
    assert.match(src, /checkRateLimit\(/, `${rel} must rate-limit`);
    assert.match(src, /Cache-Control": "no-store"/, `${rel} must be no-store`);
    assert.doesNotMatch(src, /createSupabaseAdminClient/, `${rel} must use RLS-scoped ctx.supabase`);
  }
  const connect = read("src/app/api/whatsapp-web/connect/route.ts");
  const schemaBlock = connect.match(/const connectSchema = z\.object\(\{[\s\S]*?\}\);/)?.[0] ?? "";
  assert.match(schemaBlock, /forceNew:\s*z\.boolean\(\)/);
  assert.doesNotMatch(schemaBlock, /content|text|message/i, "connect schema must not accept message text");
  assert.doesNotMatch(connect, /draft_content|approved_revision_id/);
  const status = read("src/app/api/whatsapp-web/status/route.ts");
  assert.match(status, /response\.headers\.get\("Cache-Control"\)|NO_STORE_HEADERS/);
});

test("WAWeb-8: Delivery Service keeps Approval-First and dispatches wa_web only after DB gate", () => {
  const src = read("src/modules/omnichannel/delivery-service.ts");
  assert.match(src, /verifyApprovalForDelivery\(/);
  assert.match(src, /message_delivery_logs/);
  assert.match(src, /idempotencyKey/);
  assert.match(src, /sendViaWhatsAppWebBridge\(/);
  assert.match(src, /isWhatsAppWebConversation\(/);
  assert.match(src, /transport:\s*"wa_web"/);
  // WhatsApp Web bridge dispatch must happen strictly after gate checks + delivery log insert
  const bridgeCall = src.indexOf("sendViaWhatsAppWebBridge({");
  assert.ok(bridgeCall > src.indexOf("verifyApprovalForDelivery("));
  assert.ok(bridgeCall > src.indexOf('.from("message_delivery_logs")'));
  assert.ok(bridgeCall > src.indexOf("DB_DELIVERY_GATE_BLOCKED"));
  // Bridge client must remain server-only and only expose approved payload send
  const client = read("src/modules/whatsapp-web/bridge-client.ts");
  assert.match(client, /import "server-only"/);
  assert.match(client, /x-bridge-secret/);
  assert.match(client, /parseWhatsAppWebThreadId\(params\.externalThreadId\)/);
  assert.doesNotMatch(client, /createSupabaseAdminClient/);
});

test("WAWeb-9: Live translate route is RBAC-guarded, accepts only targetLanguage/force, RLS-scoped", () => {
  const route = read("src/app/api/inbox/messages/[id]/translate/route.ts");
  assert.match(route, /requirePermission\("conversations:write"\)/);
  assert.match(route, /checkRateLimit\(/);
  assert.match(route, /targetLanguage: z\.enum/);
  assert.doesNotMatch(route, /createSupabaseAdminClient/);

  const svc = read("src/modules/multilingual/message-translation.ts");
  assert.match(svc, /import "server-only"/);
  assert.match(svc, /hasPermission\(ctx\.role, "ai:consult"\)/);
  assert.match(svc, /ctx\.supabase/);
  assert.match(svc, /\.from\("messages"\)/);
  assert.match(svc, /\.from\("message_translations"\)/);
  assert.doesNotMatch(svc, /createSupabaseAdminClient/);
});

test("WAWeb-10: Inbound ingest degrades gracefully on AI failure and never allows autonomous send", () => {
  const src = read("src/modules/omnichannel/inbound-ingest.ts");
  assert.match(src, /autonomousSendAllowed:\s*false/);
  assert.match(src, /Auto-translation failed; continuing without blocking message ingest/);
  assert.match(src, /AI consultant draft failed; inbound message remains available in Inbox/);
  assert.match(src, /status:\s*"pending"/);
  assert.doesNotMatch(src, /deliverApprovedMessage/);
});

test("WAWeb-11: Bridge enforces secret, signs callbacks, rejects groups, and session dir is gitignored", () => {
  const bridge = read("scripts/wa-web-bridge.mjs");
  assert.match(bridge, /secret\.length < 16/);
  assert.match(bridge, /timingSafeEqual\(a, b\)/);
  assert.match(bridge, /x-wa-bridge-signature/);
  assert.match(bridge, /createHmac\("sha256", config\.secret\)/);
  assert.match(bridge, /^\s*if \(!key \|\| key\.fromMe\) continue;/m);
  assert.match(bridge, /ignore groups, status broadcast, newsletters, channels/);
  assert.match(bridge, /function pickDirectJid\(/);
  assert.match(bridge, /WA_WEB_AUTH_DIR/);
  assert.doesNotMatch(bridge, /process\.env\.\w*TOKEN/i);

  const gitignore = read(".gitignore");
  assert.match(gitignore, /\.wa-web-auth\//);
  assert.match(gitignore, /\.wa-web-data\//);
  assert.doesNotMatch(gitignore, /^!\.env\.local/m);

  const envExample = read(".env.example");
  assert.match(envExample, /WA_WEB_BRIDGE_SECRET=/);
  assert.doesNotMatch(envExample, /WA_WEB_BRIDGE_SECRET=[A-Za-z0-9]{16,}/, "no real secret in example");
});

test("WAWeb-12: Inbox UI supports live sync, auto Vietnamese translation, manual Dịch AI, and WhatsApp Web badge", () => {
  const ui = read("src/components/inbox/consultant-inbox-client.tsx");
  assert.match(ui, /Tự động dịch AI/);
  assert.match(ui, /Dịch AI/);
  assert.match(ui, /\/api\/inbox\/messages\/\$\{messageId\}\/translate/);
  assert.match(ui, /WhatsApp Web/);
  assert.match(ui, /setInterval\(/);
  assert.match(ui, /AI dịch Tiếng Việt/);
  assert.match(ui, /autoTranslateVi/);

  const panel = read("src/components/settings/whatsapp-web-panel.tsx");
  assert.match(panel, /không chính thức/);
  assert.match(panel, /Baileys/);
  assert.match(panel, /Cloud API/);
  assert.match(panel, /\/api\/whatsapp-web\/connect/);
  assert.match(panel, /\/api\/whatsapp-web\/disconnect/);
});

test("WAWeb-13: Built-in /wa-web pairing page fails closed, stays local-only, and never exposes bridge secret", () => {
  assert.equal(classifyRoute("/wa-web"), "public_route");
  assert.equal(classifyRoute("/api/whatsapp-web/status"), "protected_api");

  // Loopback host parsing rejects spoofed / public hostnames and LAN IPs
  assert.equal(isLoopbackHost("localhost:3000"), true);
  assert.equal(isLoopbackHost("127.0.0.1:3000"), true);
  assert.equal(isLoopbackHost("127.0.0.2"), true);
  assert.equal(isLoopbackHost("[::1]:3000"), true);
  assert.equal(isLoopbackHost("::1"), true);
  assert.equal(isLoopbackHost("LOCALHOST:3000"), true);
  assert.equal(isLoopbackHost("evil.com"), false);
  assert.equal(isLoopbackHost("localhost.evil.com"), false);
  assert.equal(isLoopbackHost("127.0.0.1.evil.com"), false);
  assert.equal(isLoopbackHost("192.168.0.105:3000"), false);
  assert.equal(isLoopbackHost("localhost:3000@evil.com"), false);
  assert.equal(isLoopbackHost(""), false);
  assert.equal(isLoopbackHost(null), false);
  assert.equal(isLoopbackHost(undefined), false);

  const prevAllow = process.env.WA_WEB_PAIRING_ALLOW_LOOPBACK;
  const prevToken = process.env.WA_WEB_PAIRING_TOKEN;
  try {
    process.env.WA_WEB_PAIRING_ALLOW_LOOPBACK = "1";
    delete process.env.WA_WEB_PAIRING_TOKEN;

    const mkHeaders = (map) => ({ get: (name) => map[name.toLowerCase()] ?? null });
    assert.equal(canAccessLocalPairing(mkHeaders({ host: "localhost:3000" })), true);
    assert.equal(canAccessLocalPairing(mkHeaders({ host: "127.0.0.1:3000" })), true);
    assert.equal(canAccessLocalPairing(mkHeaders({ host: "evil.com" })), false);
    assert.equal(
      canAccessLocalPairing(mkHeaders({ host: "localhost:3000", "x-forwarded-host": "evil.com" })),
      false
    );
    assert.equal(
      canAccessLocalPairing(mkHeaders({ host: "localhost:3000", "x-forwarded-for": "8.8.8.8" })),
      false
    );
    assert.equal(
      canAccessLocalPairing(
        mkHeaders({ host: "localhost:3000", "x-forwarded-for": "127.0.0.1, 10.0.0.5" })
      ),
      true
    );
    assert.equal(
      canAccessLocalPairing(
        mkHeaders({ host: "localhost:3000", "x-forwarded-for": "::ffff:127.0.0.1" })
      ),
      true
    );
    assert.equal(
      canAccessLocalPairing(
        mkHeaders({ host: "recruitment.example.com" }),
        "wrong-token-0123456789"
      ),
      false
    );

    process.env.WA_WEB_PAIRING_TOKEN = "pairing-token-0123456789abcdef";
    assert.equal(
      canAccessLocalPairing(mkHeaders({ host: "recruitment.example.com" }), "pairing-token-0123456789abcdef"),
      true
    );
    assert.equal(
      canAccessLocalPairing(mkHeaders({ host: "recruitment.example.com" }), "pairing-token-wrong"),
      false
    );
    assert.equal(canAccessLocalPairing(mkHeaders({ host: "recruitment.example.com" })), false);

    // Short configured tokens are rejected
    process.env.WA_WEB_PAIRING_TOKEN = "short";
    assert.equal(
      canAccessLocalPairing(mkHeaders({ host: "recruitment.example.com" }), "short"),
      false
    );
  } finally {
    if (prevAllow === undefined) delete process.env.WA_WEB_PAIRING_ALLOW_LOOPBACK;
    else process.env.WA_WEB_PAIRING_ALLOW_LOOPBACK = prevAllow;
    if (prevToken === undefined) delete process.env.WA_WEB_PAIRING_TOKEN;
    else process.env.WA_WEB_PAIRING_TOKEN = prevToken;
  }

  const page = read("src/app/wa-web/page.tsx");
  assert.match(page, /canAccessLocalPairing\(/);
  assert.match(page, /notFound\(\)/);
  assert.match(page, /getWhatsAppWebBridgeStatus\(/);
  assert.match(page, /robots:\s*\{\s*index:\s*false/);
  assert.doesNotMatch(page, /createSupabaseAdminClient/);
  assert.doesNotMatch(page, /WA_WEB_BRIDGE_SECRET/);

  const actions = read("src/app/wa-web/actions.ts");
  assert.match(actions, /^"use server";/);
  assert.match(actions, /canAccessLocalPairing\(/);
  assert.match(actions, /checkRateLimit\(/);
  assert.match(actions, /getWhatsAppWebBridgeStatus\(/);
  assert.match(actions, /connectWhatsAppWebBridge\(/);
  assert.match(actions, /disconnectWhatsAppWebBridge\(/);
  assert.doesNotMatch(actions, /createSupabaseAdminClient/);
  assert.doesNotMatch(actions, /WA_WEB_BRIDGE_SECRET/);
  assert.doesNotMatch(actions, /x-bridge-secret/);

  const client = read("src/components/whatsapp-web/whatsapp-web-connect-client.tsx");
  assert.match(client, /import type \{ WhatsAppWebBridgeStatus \} from "@\/modules\/whatsapp-web\/bridge-client"/);
  assert.match(client, /fetchBridgeStatusAction\(/);
  assert.match(client, /connectBridgeAction\(/);
  assert.match(client, /disconnectBridgeAction\(/);
  assert.match(client, /setInterval\(/);
  assert.doesNotMatch(client, /fetch\(\s*["'`]\/api\/whatsapp-web\//);
  assert.doesNotMatch(client, /x-bridge-secret/);
  assert.doesNotMatch(client, /process\.env\.WA_WEB_BRIDGE_SECRET/);
  assert.doesNotMatch(client, /process\.env\.WA_WEB_PAIRING_TOKEN/);
});
