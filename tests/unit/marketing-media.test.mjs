import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

test("Marketing-1: Image & Video Interactions API requests use May 2026 v1 response_format schema (no removed image_config or response_modalities)", () => {
  const serviceSrc = fs.readFileSync(
    path.join(ROOT, "src/modules/marketing/service.ts"),
    "utf8"
  );

  // Must NOT send removed legacy fields that trigger HTTP 400 INVALID_ARGUMENT on Interactions API v1
  assert.doesNotMatch(
    serviceSrc,
    /image_config\s*:/,
    "marketing/service.ts must NOT use removed generation_config.image_config"
  );
  assert.doesNotMatch(
    serviceSrc,
    /response_modalities\s*:/,
    "marketing/service.ts must NOT use removed response_modalities"
  );

  // Must use polymorphic response_format with type: "image" and aspect_ratio
  assert.match(serviceSrc, /type:\s*"image"/);
  assert.match(serviceSrc, /aspect_ratio:\s*options\.aspectRatio/);
  assert.match(serviceSrc, /resolveGeminiApiKeys/);
});

test("Marketing-2: Image & Video API routes forward authenticated userContext for BYOK Gemini keys", () => {
  const routes = [
    "src/app/api/marketing/image/route.ts",
    "src/app/api/marketing/video/route.ts",
    "src/app/api/marketing/video/status/route.ts",
  ];

  for (const rel of routes) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.match(
      src,
      /userId:\s*ctx\.user\.id/,
      `${rel} must forward ctx.user.id so BYOK Gemini keys in /settings work`
    );
  }
});

test("Marketing-3: Gemini error classifier redacts raw API keys and distinguishes Free Tier limit:0 quota errors", () => {
  const geminiSrc = fs.readFileSync(
    path.join(ROOT, "src/lib/ai/gemini.ts"),
    "utf8"
  );

  assert.match(geminiSrc, /\[REDACTED_KEY\]/);
  assert.match(geminiSrc, /limit:\s*0/);
  assert.match(geminiSrc, /INVALID_REQUEST/);
  assert.match(geminiSrc, /SAFETY_BLOCKED/);
});
