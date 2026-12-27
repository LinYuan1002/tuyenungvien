import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

test("UI-1: Design system tokens, fluid type, and reduced-motion fallback live in globals.css", () => {
  const css = read("src/app/globals.css");
  assert.match(css, /--color-slate-50:\s*#f8f5ef/i);
  assert.match(css, /--font-heading:\s*var\(--font-be-vietnam\)/);
  assert.match(css, /clamp\(/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /\.surface-card\s*\{/);
  assert.match(css, /\.btn-primary\s*\{/);
  assert.match(css, /:focus-visible/);
});

test("UI-2: /landing is public and uses GSAP entrance, mouse parallax, and ScrollTrigger reveals", () => {
  const policy = read("src/lib/auth/route-policy.ts");
  assert.match(policy, /["']\/landing["']/);

  const page = read("src/app/landing/page.tsx");
  assert.match(page, /LandingPageClient/);

  const client = read("src/components/landing/landing-page-client.tsx");
  assert.match(client, /gsap\.registerPlugin\(ScrollTrigger\)/);
  assert.match(client, /gsap\.set\(/);
  assert.match(client, /ScrollTrigger\.batch\(/);
  assert.match(client, /gsap\.context\(/);
  assert.match(client, /ctx\.revert\(\)/);
  assert.match(client, /prefers-reduced-motion/);
  assert.match(client, /pointer:\s*fine/);
  assert.match(client, /<RecruitmentOrbitScene/);
});

test("UI-3: Three.js orbit scene is deterministic, DPR-capped, paused off-screen, and fully disposed", () => {
  const scene = read("src/components/visuals/recruitment-orbit-scene.tsx");
  assert.match(scene, /Math\.min\(window\.devicePixelRatio \|\| 1,\s*2\)/);
  assert.match(scene, /setAnimationLoop\(frame\)/);
  assert.match(scene, /setAnimationLoop\(null\)/);
  assert.match(scene, /IntersectionObserver/);
  assert.match(scene, /visibilitychange/);
  assert.match(scene, /prefers-reduced-motion:\s*reduce/);
  assert.match(scene, /mulberry32/);
  assert.match(scene, /geometry\.dispose\(\)/);
  assert.match(scene, /renderer\.dispose\(\)/);
  assert.match(scene, /forceContextLoss/);
  assert.doesNotMatch(scene, /Math\.random\(/);
});

test("UI-4: Dashboard shell keeps /inbox navigation and adopts the dark-ink sidebar + landing link", () => {
  const shell = read("src/components/layout/dashboard-shell.tsx");
  assert.match(shell, /href:\s*["']\/inbox["']/);
  assert.match(shell, /bg-\[#12211e\]/);
  assert.match(shell, /href="\/landing"/);
  assert.doesNotMatch(shell, /service_role/);
});
