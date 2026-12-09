import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

test("Phase5-1: Consultant Inbox routes enforce conversations:write and never send autonomously", () => {
  const routes = [
    "src/app/api/inbox/threads/route.ts",
    "src/app/api/inbox/threads/[id]/route.ts",
    "src/app/api/inbox/threads/[id]/compose/route.ts",
  ];
  for (const rel of routes) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.match(src, /requirePermission\(["']conversations:write["']\)/);
  }

  const composeSrc = fs.readFileSync(
    path.join(ROOT, "src/app/api/inbox/threads/[id]/compose/route.ts"),
    "utf8"
  );
  assert.match(composeSrc, /autonomousSendAllowed:\s*false/);
  assert.match(composeSrc, /evaluateDraftRisk/);
  assert.match(composeSrc, /computeDraftContentSha256/);
});

test("Phase5-2: Consultant Inbox is wired in sidebar navigation", () => {
  const shellSrc = fs.readFileSync(
    path.join(ROOT, "src/components/layout/dashboard-shell.tsx"),
    "utf8"
  );
  assert.match(shellSrc, /href:\s*["']\/inbox["']/);
});
