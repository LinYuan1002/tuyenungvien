import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";

import {
  parseMetaWebhookEvents,
  verifyMetaHubSignature,
} from "../../src/modules/omnichannel/adapters/meta.ts";
import {
  parseZaloOAWebhookEvent,
  verifyZaloOASignature,
} from "../../src/modules/omnichannel/adapters/zalo-oa.ts";
import { classifyRoute } from "../../src/lib/auth/route-policy.ts";

test("Social-1: Meta X-Hub-Signature-256 verification accepts valid HMAC and rejects tampered body", () => {
  const secret = "test_meta_app_secret_123";
  const body = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
  const sig = `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;

  assert.equal(verifyMetaHubSignature(body, sig, secret), true);
  assert.equal(verifyMetaHubSignature(`${body} `, sig, secret), false);
  assert.equal(verifyMetaHubSignature(body, "sha256=invalid", secret), false);
  assert.equal(verifyMetaHubSignature(body, null, secret), false);
});

test("Social-2: Meta webhook parser normalizes WhatsApp, Messenger, and Instagram events (ignoring echoes)", () => {
  // WhatsApp Business Cloud API
  const waEvents = parseMetaWebhookEvents({
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            value: {
              contacts: [{ profile: { name: "Budi Santoso" } }],
              messages: [
                {
                  id: "wamid.123",
                  from: "6281234567890",
                  timestamp: "1733700000",
                  type: "text",
                  text: { body: "Halo Kak, saya mau daftar Tokutei Ginou." },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  assert.equal(waEvents.length, 1);
  assert.equal(waEvents[0].channelCode, "whatsapp");
  assert.equal(waEvents[0].externalThreadId, "6281234567890");
  assert.equal(waEvents[0].senderName, "Budi Santoso");

  // Messenger (1 real + 1 echo ignored)
  const fbEvents = parseMetaWebhookEvents({
    object: "page",
    entry: [
      {
        messaging: [
          {
            sender: { id: "psid_998877" },
            timestamp: 1733700000000,
            message: { mid: "m_1", text: "Saya lulus JLPT N4" },
          },
          {
            sender: { id: "page_id" },
            timestamp: 1733700001000,
            message: { mid: "m_echo", text: "Echo", is_echo: true },
          },
        ],
      },
    ],
  });
  assert.equal(fbEvents.length, 1);
  assert.equal(fbEvents[0].channelCode, "messenger");
  assert.equal(fbEvents[0].externalMessageId, "m_1");

  // Instagram
  const igEvents = parseMetaWebhookEvents({
    object: "instagram",
    entry: [
      {
        messaging: [
          {
            sender: { id: "ig_554433" },
            timestamp: 1733700002000,
            message: { mid: "ig_m_1", text: "Info loker Jepang kak" },
          },
        ],
      },
    ],
  });
  assert.equal(igEvents.length, 1);
  assert.equal(igEvents[0].channelCode, "instagram");
});

test("Social-3: Zalo OA signature verification & user_send_text parser", () => {
  const appId = "123456789";
  const oaSecret = "zalo_secret_xyz";
  const timestamp = "1733700000000";
  const payload = {
    event_name: "user_send_text",
    timestamp,
    sender: { id: "zalo_uid_999" },
    message: { msg_id: "zmsg_01", text: "Em muốn hỏi đơn hàng Kaigo" },
  };
  const rawBody = JSON.stringify(payload);
  const mac = createHash("sha256")
    .update(`${appId}${rawBody}${timestamp}${oaSecret}`, "utf8")
    .digest("hex");

  assert.equal(
    verifyZaloOASignature({
      rawBody,
      signatureHeader: `mac=${mac}`,
      appId,
      oaSecretKey: oaSecret,
      timestamp,
    }),
    true
  );
  assert.equal(
    verifyZaloOASignature({
      rawBody: `${rawBody}tampered`,
      signatureHeader: `mac=${mac}`,
      appId,
      oaSecretKey: oaSecret,
      timestamp,
    }),
    false
  );

  const parsed = parseZaloOAWebhookEvent(payload);
  assert.ok(parsed);
  assert.equal(parsed.channelCode, "zalo_oa");
  assert.equal(parsed.externalThreadId, "zalo_uid_999");
  assert.equal(parsed.externalMessageId, "zmsg_01");
});

test("Social-4: Official webhook endpoints are classified as public_route for signature-authenticated delivery", () => {
  assert.equal(classifyRoute("/api/webhooks/meta"), "public_route");
  assert.equal(classifyRoute("/api/webhooks/zalo-oa"), "public_route");
});
