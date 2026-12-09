import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();

test("Auth-1: No staff-facing API or resolve-client falls back to createSupabaseAdminClient", () => {
  const staffFiles = [
    "src/lib/supabase/resolve-client.ts",
    "src/lib/dashboard/queries.ts",
    "src/app/api/candidates/route.ts",
    "src/app/api/candidates/[id]/route.ts",
    "src/app/api/candidates/[id]/conversations/route.ts",
    "src/app/api/candidates/[id]/activities/route.ts",
    "src/app/api/candidates/[id]/delete-request/route.ts",
    "src/app/api/dashboard/overview/route.ts",
    "src/app/api/supabase/test/route.ts",
    "src/app/api/ai/test/route.ts",
    "src/app/api/ai/communication/chat/route.ts",
    "src/app/api/ai/communication/handoff/route.ts",
    "src/app/api/ai/communication/rate/route.ts",
    "src/app/api/webhooks/n8n/executions/route.ts",
  ];

  for (const rel of staffFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.doesNotMatch(
      src,
      /createSupabaseAdminClient/,
      `${rel} MUST NOT import or call createSupabaseAdminClient`
    );
    assert.doesNotMatch(
      src,
      /server_admin/,
      `${rel} MUST NOT contain server_admin fallback`
    );
  }
});

test("Auth-2: All 6 required RBAC roles are defined and enforced", () => {
  const rolesSrc = fs.readFileSync(
    path.join(ROOT, "src/lib/auth/roles.ts"),
    "utf8"
  );
  const requiredRoles = [
    "SUPER_ADMIN",
    "ADMIN",
    "RECRUITER",
    "CONSULTANT",
    "DOCUMENT_STAFF",
    "VIEWER",
  ];
  for (const role of requiredRoles) {
    assert.match(rolesSrc, new RegExp(`"${role}"`), `Missing role ${role}`);
  }
});

test("Auth-3: Privilege escalation prevention — VIEWER and DOCUMENT_STAFF cannot delete candidates or approve decisions", () => {
  const rolesSrc = fs.readFileSync(
    path.join(ROOT, "src/lib/auth/roles.ts"),
    "utf8"
  );
  // Extract VIEWER permissions block
  const viewerMatch = rolesSrc.match(/VIEWER:\s*\[([^\]]+)\]/);
  assert.ok(viewerMatch, "VIEWER role block must exist");
  assert.doesNotMatch(viewerMatch[1], /candidates:create/);
  assert.doesNotMatch(viewerMatch[1], /candidates:delete/);
  assert.doesNotMatch(viewerMatch[1], /approvals:decide/);
  assert.doesNotMatch(viewerMatch[1], /ai:approve_outbound/);

  // Extract RECRUITER permissions block
  const recruiterMatch = rolesSrc.match(/RECRUITER:\s*\[([^\]]+)\]/);
  assert.ok(recruiterMatch, "RECRUITER role block must exist");
  assert.doesNotMatch(recruiterMatch[1], /candidates:delete/);
  assert.doesNotMatch(recruiterMatch[1], /approvals:decide/);
  assert.doesNotMatch(recruiterMatch[1], /system:diagnostics/);

  // Extract DOCUMENT_STAFF permissions block
  const docMatch = rolesSrc.match(/DOCUMENT_STAFF:\s*\[([^\]]+)\]/);
  assert.ok(docMatch, "DOCUMENT_STAFF role block must exist");
  assert.doesNotMatch(docMatch[1], /candidates:delete/);
  assert.doesNotMatch(docMatch[1], /approvals:decide/);
});

test("Auth-4: Session helper never trusts editable user_metadata for role authorization", () => {
  const sessionSrc = fs.readFileSync(
    path.join(ROOT, "src/lib/auth/session.ts"),
    "utf8"
  );
  assert.match(sessionSrc, /import ["']server-only["']/);
  assert.match(sessionSrc, /auth\.getUser\(\)/);
  assert.doesNotMatch(sessionSrc, /user_metadata\?\.role/);
  assert.doesNotMatch(sessionSrc, /getSession\(\)/);
});

test("Auth-5: Middleware uses getUser(), protects dashboard & API, and guards open redirects", () => {
  const mwSrc = fs.readFileSync(path.join(ROOT, "src/middleware.ts"), "utf8");
  assert.match(mwSrc, /supabase\.auth\.getUser\(\)/);
  assert.match(mwSrc, /status:\s*401/);
  assert.match(mwSrc, /\/login/);

  const policySrc = fs.readFileSync(
    path.join(ROOT, "src/lib/auth/route-policy.ts"),
    "utf8"
  );
  assert.match(policySrc, /startsWith\("\/\/"\)/);
});

test("Auth-6: Vercel maxDuration = 60 is scoped ONLY to long-running AI/n8n routes", () => {
  const longRoutes = [
    "src/app/api/ai/communication/chat/route.ts",
    "src/app/api/ai/test/route.ts",
    "src/app/api/webhooks/n8n/candidate-intake/route.ts",
  ];
  for (const rel of longRoutes) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.match(src, /export const maxDuration = 60;/);
  }

  const fastRoutes = [
    "src/app/api/health/route.ts",
    "src/app/api/candidates/route.ts",
    "src/app/api/auth/me/route.ts",
    "src/app/api/auth/logout/route.ts",
  ];
  for (const rel of fastRoutes) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.doesNotMatch(src, /maxDuration/);
  }
});
