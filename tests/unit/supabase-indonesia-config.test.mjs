import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

test("Supabase-Config-1: migration configures Indonesia candidate defaults, contact channels, and enabled channels", () => {
  const sql = read("supabase/migrations/202612270012_indonesia_contact_channels_config.sql");

  assert.match(sql, /ALTER COLUMN nationality SET DEFAULT 'Indonesia'/);
  assert.match(sql, /ALTER COLUMN location_status SET DEFAULT 'vietnam'/);
  assert.match(sql, /DROP CONSTRAINT IF EXISTS conversations_channel_check/);
  assert.match(sql, /ADD CONSTRAINT conversations_channel_check/);
  for (const channel of ["internal", "facebook", "email", "phone", "ai_copilot", "whatsapp", "messenger", "instagram"]) {
    assert.match(sql, new RegExp(`'${channel}'`));
  }
  assert.match(sql, /INSERT INTO public\.communication_channels/);
  assert.match(sql, /ON CONFLICT \(code\) DO UPDATE[\s\S]*SET is_enabled = TRUE/);
});

test("Supabase-Config-2: app persists canonical contact channels with legacy fallback and channel_id-based thread lookup", () => {
  const persistence = read("src/modules/omnichannel/thread-persistence.ts");
  assert.match(persistence, /DIRECT_CONTACT_CHANNELS = new Set\(\["whatsapp", "messenger", "instagram"\]\)/);
  assert.match(persistence, /resolveStoredConversationChannel/);
  assert.match(persistence, /createError\?\.code === "23514"/);
  assert.match(persistence, /\.eq\("channel_id", channel\.id\)/);
  assert.doesNotMatch(persistence, /\.eq\("channel", legacyChannel\)/);

  const inbound = read("src/modules/omnichannel/inbound-ingest.ts");
  assert.match(inbound, /mapToConversationChannel/);
  assert.match(inbound, /primary: "whatsapp", legacyFallback: "internal"/);
  assert.match(inbound, /primary: "messenger", legacyFallback: "facebook"/);
  assert.match(inbound, /primary: "instagram", legacyFallback: "facebook"/);
  assert.match(inbound, /threadErr\?\.code === "23514"/);
});
