import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";

const BASE_URL = process.env.QA_BASE_URL || "http://localhost:3000";
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const PUB_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const SEC_KEY = process.env.SUPABASE_SECRET_KEY;
const N8N_SECRET = process.env.N8N_WEBHOOK_SECRET;

const admin = createClient(SUPABASE_URL, SEC_KEY, {
  auth: { persistSession: false },
});
const pub = createClient(SUPABASE_URL, PUB_KEY, {
  auth: { persistSession: false },
});

test("P0-1: Unauthenticated API access MUST return HTTP 401 across all staff endpoints", async () => {
  const protectedEndpoints = [
    { method: "GET", path: "/api/auth/me" },
    { method: "GET", path: "/api/candidates" },
    { method: "POST", path: "/api/candidates" },
    { method: "GET", path: "/api/dashboard/overview" },
    { method: "GET", path: "/api/supabase/test" },
    { method: "GET", path: "/api/ai/test" },
    { method: "POST", path: "/api/ai/communication/chat" },
    { method: "POST", path: "/api/ai/communication/handoff" },
    { method: "POST", path: "/api/ai/communication/rate" },
    { method: "GET", path: "/api/webhooks/n8n/executions" },
    { method: "POST", path: "/api/ai/translate" },
    { method: "POST", path: "/api/ai/consultant/draft" },
    { method: "GET", path: "/api/knowledge/search?q=kaigo" },
    { method: "GET", path: "/api/approvals" },
    { method: "POST", path: "/api/approvals/00000000-0000-0000-0000-000000000000/decide" },
    { method: "POST", path: "/api/approvals/00000000-0000-0000-0000-000000000000/revise" },
    { method: "GET", path: "/api/channels" },
    { method: "POST", path: "/api/channels/website-chat/inbound" },
    { method: "POST", path: "/api/messages/deliver" },
    { method: "GET", path: "/api/inbox/threads" },
  ];

  for (const ep of protectedEndpoints) {
    const res = await fetch(`${BASE_URL}${ep.path}`, {
      method: ep.method,
      headers: { "Content-Type": "application/json" },
      body: ep.method === "POST" ? JSON.stringify({}) : undefined,
      redirect: "manual",
    });
    assert.equal(
      res.status,
      401,
      `Expected 401 for unauthenticated ${ep.method} ${ep.path}, got ${res.status}`
    );
  }
});

test("P0-2: Expired or tampered auth cookie MUST return HTTP 401 on API and redirect to /login on pages", async () => {
  const expiredApi = await fetch(`${BASE_URL}/api/candidates`, {
    headers: {
      Cookie: "sb-odkppsqdxialllbawmyb-auth-token=expired.invalid.jwt",
    },
    redirect: "manual",
  });
  assert.equal(expiredApi.status, 401);

  const expiredPage = await fetch(`${BASE_URL}/candidates`, {
    headers: {
      Cookie: "sb-odkppsqdxialllbawmyb-auth-token=expired.invalid.jwt",
    },
    redirect: "manual",
  });
  assert.ok(
    expiredPage.status === 307 || expiredPage.status === 302,
    `Expected redirect on protected page, got ${expiredPage.status}`
  );
  const location = expiredPage.headers.get("location") ?? "";
  assert.match(location, /\/login/);
  assert.match(location, /session_expired/);
});

test("P0-3: Public routes (/api/health and /login) remain accessible without session", async () => {
  const healthRes = await fetch(`${BASE_URL}/api/health`);
  assert.equal(healthRes.status, 200);
  const healthJson = await healthRes.json();
  assert.equal(healthJson.status, "ok");

  const loginRes = await fetch(`${BASE_URL}/login`, { redirect: "manual" });
  assert.equal(loginRes.status, 200);
});

test("P0-4 & QA-12: RLS blocks unauthenticated Publishable Key read & write + Cross-user isolation", async () => {
  const { data: anonRows } = await pub.from("candidates").select("id").limit(5);
  assert.equal((anonRows ?? []).length, 0, "Anon client must see 0 candidate rows");

  const { error: anonInsertErr } = await pub.from("candidates").insert({
    candidate_code: "QA-RLS-BLOCK",
    full_name: "Should Fail",
    tokutei_sector: "kaigo",
  });
  assert.ok(anonInsertErr, "Anon client must be blocked from inserting candidates");

  // Cross-user / PII documents table must also be empty to anon
  const { data: anonDocs } = await pub.from("documents").select("id").limit(5);
  assert.equal((anonDocs ?? []).length, 0);
});

test("QA-4 & QA-5: Database CRUD & Relations (Candidate <-> Job Order <-> Application + Cascade)", async () => {
  const tag = Date.now();

  const { data: job, error: jobErr } = await admin
    .from("job_orders")
    .insert({
      order_code: `QA-JO-${tag}`,
      title: "QA Kaigo Osaka",
      company_name: "QA Medical Corp",
      tokutei_sector: "kaigo",
      prefecture: "Osaka",
      required_jlpt: "N3",
      headcount: 2,
      base_salary_jpy: 210000,
      status: "open",
    })
    .select("*")
    .single();
  assert.ifError(jobErr);

  const { data: cand, error: candErr } = await admin
    .from("candidates")
    .insert({
      candidate_code: `QA-REL-${tag}`,
      full_name: "QA Relation Candidate",
      tokutei_sector: "kaigo",
      jlpt_level: "N3",
    })
    .select("*")
    .single();
  assert.ifError(candErr);

  const { data: app, error: appErr } = await admin
    .from("applications")
    .insert({
      candidate_id: cand.id,
      job_order_id: job.id,
      stage: "interview",
      ai_match_score: 91,
    })
    .select("id")
    .single();
  assert.ifError(appErr);

  const { error: dupAppErr } = await admin.from("applications").insert({
    candidate_id: cand.id,
    job_order_id: job.id,
  });
  assert.equal(dupAppErr?.code, "23505");

  await admin.from("candidates").delete().eq("id", cand.id);
  const { data: orphanApp } = await admin
    .from("applications")
    .select("id")
    .eq("id", app.id)
    .maybeSingle();
  assert.equal(orphanApp, null, "Deleting candidate must cascade-delete application");

  await admin.from("job_orders").delete().eq("id", job.id);
});

test("QA-8 & QA-10: n8n Webhook Auth (401 on bad secret, 201 on valid HMAC + Screening AI)", async () => {
  const endpoint = `${BASE_URL}/api/webhooks/n8n/candidate-intake`;

  const unauth = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-N8N-Webhook-Secret": "invalid-secret",
    },
    body: JSON.stringify({ full_name: "No Auth", tokutei_sector: "kaigo" }),
  });
  assert.equal(unauth.status, 401);

  const tag = Date.now();
  const payload = JSON.stringify({
    candidate_code: `QA-P0-N8N-${tag}`,
    full_name: "QA Phase0 Intake",
    email: `qa.p0.${tag}@example.com`,
    nationality: "Vietnam",
    jlpt_level: "N4",
    tokutei_sector: "food_service",
    tokutei_cert_passed: true,
  });
  const sig = crypto.createHmac("sha256", N8N_SECRET).update(payload).digest("hex");

  const okRes = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-RecruitmentOS-Signature": sig,
      "X-Idempotency-Key": `qa-p0-idem-${tag}`,
    },
    body: payload,
  });
  const okJson = await okRes.json();
  assert.equal(okRes.status, 201, `Intake failed: ${JSON.stringify(okJson)}`);
  assert.ok(okJson.screening?.eligibility_status);

  // Clean up test candidate
  await admin.from("candidates").delete().eq("id", okJson.candidate.id);
});

test("P6-1: Unauthenticated access to /inbox & /approvals redirects to /login and anon is blocked on v2.0 tables", async () => {
  for (const pagePath of ["/inbox", "/approvals"]) {
    const res = await fetch(`${BASE_URL}${pagePath}`, { redirect: "manual" });
    assert.ok(
      res.status === 307 || res.status === 302,
      `Expected redirect on ${pagePath}, got ${res.status}`
    );
    assert.match(res.headers.get("location") ?? "", /\/login/);
  }

  for (const table of [
    "messages",
    "message_translations",
    "ai_draft_revisions",
    "message_delivery_logs",
    "channel_accounts",
    "channel_webhook_events",
  ]) {
    const { data, error } = await pub.from(table).select("id").limit(1);
    assert.ok(
      Boolean(error) || (data ?? []).length === 0,
      `Anon client must be denied on ${table}`
    );
  }
});

test("P6-2: Live DB Approval-First & Delivery Gate rejects unapproved delivery and forged hash (zero rows written)", async () => {
  // 1. Forged delivery log with non-existent approval MUST be blocked by FK / trg_enforce_delivery_approval_gate
  const { error: delivErr } = await admin.from("message_delivery_logs").insert({
    message_id: "00000000-0000-0000-0000-000000000001",
    approval_id: "00000000-0000-0000-0000-000000000002",
    draft_revision_id: "00000000-0000-0000-0000-000000000003",
    verified_content_sha256: "a".repeat(64),
    channel_code: "website_chat",
    idempotency_key: `qa_gate_block_${Date.now()}`,
    status: "queued",
  });
  assert.ok(delivErr, "Delivery Gate MUST reject unapproved/non-existent approval_id");

  // 2. Forged draft revision hash MUST be rejected by trg_enforce_draft_revision_integrity
  const { error: revErr } = await admin.from("ai_draft_revisions").insert({
    conversation_id: "00000000-0000-0000-0000-000000000001",
    candidate_id: "00000000-0000-0000-0000-000000000002",
    draft_kind: "outbound_reply",
    version_number: 1,
    target_language: "id",
    draft_content: "Halo dunia",
    staff_translation_vi: "Xin chào",
    content_sha256: "b".repeat(64),
    created_by_type: "ai",
  });
  assert.ok(revErr, "DB trigger MUST reject forged content_sha256 on ai_draft_revisions");
});
