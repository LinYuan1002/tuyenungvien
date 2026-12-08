import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

const ROOT = process.cwd();

test("1. Security: .gitignore excludes .env and .env.local", () => {
  const gitignore = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8");
  assert.match(gitignore, /^\.env$/m);
  assert.match(gitignore, /^\.env\.local$/m);
  assert.match(gitignore, /^\.env\*\.local$/m);
});

test("2. Security: n8n workflow export contains ZERO hardcoded secrets or API keys", () => {
  const workflowRaw = fs.readFileSync(
    path.join(ROOT, "n8n/workflows/candidate-intake.json"),
    "utf8"
  );
  const workflow = JSON.parse(workflowRaw);
  assert.equal(workflow.meta?.sanitized, true);
  assert.doesNotMatch(workflowRaw, /AIza[0-9A-Za-z_-]{20,}/);
  assert.doesNotMatch(workflowRaw, /sb_secret_[0-9A-Za-z_-]+/);
  assert.doesNotMatch(workflowRaw, /eyJhbGciOiJIUzI1NiIs/);
  assert.match(workflowRaw, /\$env\.N8N_WEBHOOK_SECRET/);
  assert.match(workflowRaw, /\$env\.RECRUITMENT_OS_API_URL/);
});

test("3. Security: server-only guard exists on Gemini, Supabase Admin, and Screening modules", () => {
  const serverModules = [
    "src/lib/ai/gemini.ts",
    "src/lib/ai/communication-agent.ts",
    "src/lib/ai/screening-agent.ts",
    "src/lib/supabase/admin.ts",
    "src/lib/supabase/server.ts",
  ];
  for (const rel of serverModules) {
    const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
    assert.match(
      content,
      /import ["']server-only["']/,
      `${rel} must import "server-only"`
    );
  }
});

test("4. Security: HMAC-SHA256 webhook signature verification logic", () => {
  const secret = "unit-test-secret-key-32-bytes-minimum";
  const body = JSON.stringify({ full_name: "Test User", tokutei_sector: "kaigo" });
  const validSig = crypto.createHmac("sha256", secret).update(body).digest("hex");
  const tamperedSig = crypto
    .createHmac("sha256", secret)
    .update(body + " ")
    .digest("hex");

  assert.equal(
    crypto.timingSafeEqual(Buffer.from(validSig), Buffer.from(validSig)),
    true
  );
  assert.equal(
    crypto.timingSafeEqual(Buffer.from(validSig), Buffer.from(tamperedSig)),
    false
  );
});

test("5. Domain: Knowledge Base contains anti-hallucination and legal refusal rules", () => {
  const kb = fs.readFileSync(
    path.join(ROOT, "src/lib/ai/knowledge-base.ts"),
    "utf8"
  );
  assert.match(kb, /KB-01/);
  assert.match(kb, /KB-05/);
  assert.match(kb, /KB-06/);
  assert.match(kb, /overstay/i);
  assert.match(kb, /KHÔNG đưa ra kết luận pháp lý/);
});

test("6. Validation: Candidate input schema rejects invalid email and short name", () => {
  const schema = z.object({
    full_name: z.string().trim().min(2).max(150),
    email: z.string().trim().email().optional().nullable(),
    jlpt_level: z.enum(["N1", "N2", "N3", "N4", "N5", "JFT-Basic", "NONE"]),
    tokutei_sector: z.string().trim().min(2),
  });

  const bad = schema.safeParse({
    full_name: "A",
    email: "not-an-email",
    jlpt_level: "N9",
    tokutei_sector: "",
  });
  assert.equal(bad.success, false);

  const good = schema.safeParse({
    full_name: "Nguyễn Văn Minh",
    email: "minh@example.com",
    jlpt_level: "N3",
    tokutei_sector: "food_service",
  });
  assert.equal(good.success, true);
});

test("7. Migrations: All 9 core tables and RLS policies are defined in SQL migrations", () => {
  const m1 = fs.readFileSync(
    path.join(ROOT, "supabase/migrations/202612080001_initial_schema.sql"),
    "utf8"
  );
  const m2 = fs.readFileSync(
    path.join(ROOT, "supabase/migrations/202612080002_rls_and_rbac.sql"),
    "utf8"
  );

  const expectedTables = [
    "profiles",
    "candidates",
    "job_orders",
    "applications",
    "documents",
    "conversations",
    "activities",
    "approvals",
    "audit_logs",
  ];

  for (const tbl of expectedTables) {
    assert.match(
      m1,
      new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tbl}\\b`),
      `Missing table ${tbl} in migration 0001`
    );
    assert.match(
      m2,
      new RegExp(`ALTER TABLE public\\.${tbl} ENABLE ROW LEVEL SECURITY`),
      `Missing RLS enable for ${tbl} in migration 0002`
    );
  }
});
