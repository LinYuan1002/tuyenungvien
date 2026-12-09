import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  getChannelAdapter,
  listChannelAdapters,
} from "../../src/modules/omnichannel/registry.ts";

const ROOT = process.cwd();

test("Phase4-1: Provider Registry covers all 7 official channels; only website_chat is active", async () => {
  const list = listChannelAdapters();
  assert.equal(list.length, 7);

  const codes = list.map((c) => c.code);
  for (const expected of [
    "website_chat",
    "whatsapp",
    "messenger",
    "instagram",
    "zalo_oa",
    "telegram",
    "line",
  ]) {
    assert.ok(codes.includes(expected), `Missing official channel ${expected}`);
  }

  const implementedCodes = new Set([
    "website_chat",
    "whatsapp",
    "messenger",
    "instagram",
    "zalo_oa",
  ]);
  for (const ch of list) {
    assert.equal(ch.officialApiOnly, true, `${ch.code} must enforce officialApiOnly=true`);
    if (implementedCodes.has(ch.code)) {
      assert.equal(ch.isImplemented, true, `${ch.code} adapter should be implemented`);
    } else {
      assert.equal(ch.isImplemented, false, `${ch.code} stub must stay disabled until configured`);
      assert.ok(ch.requiredEnvRefs.length > 0, `${ch.code} must declare requiredEnvRefs`);
    }
  }

  // Disabled stub (telegram) refuses delivery safely
  const tg = getChannelAdapter("telegram");
  assert.ok(tg);
  const stubRes = await tg.sendApprovedMessage({
    conversationId: "conv-1",
    candidateId: "cand-1",
    messageId: "msg-1",
    approvalId: "appr-1",
    draftRevisionId: "rev-1",
    verifiedContentSha256: "a".repeat(64),
    channelCode: "telegram",
    content: "Halo",
    targetLanguage: "id",
    idempotencyKey: "key-1",
  });
  assert.equal(stubRes.ok, false);
  assert.equal(stubRes.deliveryStatus, "failed");
});

test("Phase4-2: WebsiteChatAdapter dispatches verified approved payload cleanly", async () => {
  const webchat = getChannelAdapter("website_chat");
  assert.ok(webchat);

  const res = await webchat.sendApprovedMessage({
    conversationId: "conv-1",
    candidateId: "cand-1",
    messageId: "msg-1234567890ab",
    approvalId: "appr-1",
    draftRevisionId: "rev-1",
    verifiedContentSha256: "b".repeat(64),
    channelCode: "website_chat",
    content: "Halo Kak, terima kasih sudah menghubungi kami.",
    targetLanguage: "id",
    idempotencyKey: "key-2",
  });

  assert.equal(res.ok, true);
  assert.equal(res.deliveryStatus, "delivered");
  assert.ok(res.providerMessageId?.startsWith("webchat_"));
  assert.equal(res.providerResponse.verified_sha256, "b".repeat(64));
});

test("Phase4-3: Delivery endpoint never accepts raw text and website-chat never sends autonomously", () => {
  const deliverRoute = fs.readFileSync(
    path.join(ROOT, "src/app/api/messages/deliver/route.ts"),
    "utf8"
  );
  assert.match(deliverRoute, /requirePermission\(["']ai:approve_outbound["']\)/);
  assert.match(deliverRoute, /approvalId:\s*z\.string\(\)\.uuid/);
  assert.doesNotMatch(deliverRoute, /draftContent|messageContent|rawText/);

  const inboundSvc = fs.readFileSync(
    path.join(ROOT, "src/modules/omnichannel/website-chat-service.ts"),
    "utf8"
  );
  assert.match(inboundSvc, /autonomousSendAllowed:\s*false/);
  assert.doesNotMatch(inboundSvc, /sendApprovedMessage/);
});
