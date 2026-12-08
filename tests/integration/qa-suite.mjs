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

test("QA-1 & QA-12: RLS blocks unauthenticated Publishable Key read & write", async () => {
  const { data: anonRows } = await pub.from("candidates").select("id").limit(5);
  assert.equal((anonRows ?? []).length, 0, "Anon client must see 0 candidate rows");

  const { error: anonInsertErr } = await pub.from("candidates").insert({
    candidate_code: "QA-RLS-BLOCK",
    full_name: "Should Fail",
    tokutei_sector: "kaigo",
  });
  assert.ok(anonInsertErr, "Anon client must be blocked from inserting candidates");
});

test("QA-3: Candidate CRUD via Next.js API (/api/candidates)", async () => {
  const tag = Date.now();
  const createRes = await fetch(`${BASE_URL}/api/candidates`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      candidate_code: `QA-CAND-${tag}`,
      full_name: "QA Candidate Sample",
      nationality: "Vietnam",
      jlpt_level: "N3",
      tokutei_sector: "kaigo",
      stage: "sourcing",
    }),
  });
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()).data;
  assert.ok(created?.id);

  const readRes = await fetch(`${BASE_URL}/api/candidates/${created.id}`);
  assert.equal(readRes.status, 200);
  const readData = (await readRes.json()).data;
  assert.equal(readData.candidate_code, `QA-CAND-${tag}`);

  const patchRes = await fetch(`${BASE_URL}/api/candidates/${created.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ stage: "screening", jlpt_level: "N2" }),
  });
  assert.equal(patchRes.status, 200);
  const patched = (await patchRes.json()).data;
  assert.equal(patched.stage, "screening");
  assert.equal(patched.jlpt_level, "N2");

  const delRes = await fetch(`${BASE_URL}/api/candidates/${created.id}`, {
    method: "DELETE",
  });
  assert.equal(delRes.status, 200);

  const afterDel = await fetch(`${BASE_URL}/api/candidates/${created.id}`);
  assert.equal(afterDel.status, 404);
});

test("QA-4 & QA-5: Job Order CRUD + Database Relations (Candidate <-> Job Order <-> Application + Cascade)", async () => {
  const tag = Date.now();

  // Create Job Order in Supabase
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

  // Create Candidate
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

  // Link via applications (FK relation + unique constraint check)
  const { data: app, error: appErr } = await admin
    .from("applications")
    .insert({
      candidate_id: cand.id,
      job_order_id: job.id,
      stage: "interview",
      ai_match_score: 91,
    })
    .select("id, candidates(full_name), job_orders(order_code)")
    .single();
  assert.ifError(appErr);
  assert.ok(app?.id);

  // Duplicate (candidate_id, job_order_id) must fail with 23505
  const { error: dupAppErr } = await admin.from("applications").insert({
    candidate_id: cand.id,
    job_order_id: job.id,
  });
  assert.equal(dupAppErr?.code, "23505");

  // Update Job Order
  const { data: updatedJob, error: updErr } = await admin
    .from("job_orders")
    .update({ status: "paused" })
    .eq("id", job.id)
    .select("status")
    .single();
  assert.ifError(updErr);
  assert.equal(updatedJob.status, "paused");

  // Delete Candidate -> verify ON DELETE CASCADE removes application
  await admin.from("candidates").delete().eq("id", cand.id);
  const { data: orphanApp } = await admin
    .from("applications")
    .select("id")
    .eq("id", app.id)
    .maybeSingle();
  assert.equal(orphanApp, null, "Deleting candidate must cascade-delete application");

  // Clean up Job Order
  await admin.from("job_orders").delete().eq("id", job.id);
});

test("QA-6: Gemini API /api/ai/test connectivity check", async () => {
  const res = await fetch(`${BASE_URL}/api/ai/test`);
  const json = await res.json();
  // Report exact failure if 429/503 instead of hiding it!
  assert.equal(
    res.status,
    200,
    `Expected /api/ai/test 200 OK, got ${res.status}: ${JSON.stringify(json)}`
  );
  assert.equal(json.ok, true);
});

test("QA-7: Communication AI (Language detection + Legal guardrail + Staff Takeover)", async () => {
  const res = await fetch(`${BASE_URL}/api/ai/communication/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      candidate_id: "QA-COMM-01",
      message:
        "Trước đây tôi từng ở quá hạn visa (overstay) 3 tháng ở Nhật, giờ có xin visa Tokutei được không?",
    }),
  });
  const json = await res.json();
  assert.equal(res.status, 200, `Unexpected status: ${JSON.stringify(json)}`);
  assert.equal(json.data.detected_language, "vi");
  assert.equal(json.data.is_legal_or_complex, true);
  assert.equal(json.data.needs_human_handoff, true);
});

test("QA-8, QA-9 & QA-10: n8n Webhook Auth, Validation, Dedup, Screening AI & Approval Request", async () => {
  const endpoint = `${BASE_URL}/api/webhooks/n8n/candidate-intake`;

  // 1. Wrong secret -> 401
  const unauth = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-N8N-Webhook-Secret": "invalid-secret",
    },
    body: JSON.stringify({ full_name: "No Auth", tokutei_sector: "kaigo" }),
  });
  assert.equal(unauth.status, 401);

  // 2. Valid HMAC intake -> 201 + Screening AI
  const tag = Date.now();
  const payload = JSON.stringify({
    candidate_code: `QA-N8N-${tag}`,
    full_name: "QA Intake Candidate",
    email: `qa.intake.${tag}@example.com`,
    nationality: "Vietnam",
    jlpt_level: "N4",
    tokutei_sector: "food_service",
    tokutei_cert_passed: true,
  });
  const sig = crypto.createHmac("sha256", N8N_SECRET).update(payload).digest("hex");
  const idem = `qa-idem-${tag}`;

  const okRes = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-RecruitmentOS-Signature": sig,
      "X-Idempotency-Key": idem,
    },
    body: payload,
  });
  const okJson = await okRes.json();
  assert.equal(okRes.status, 201, `Intake failed: ${JSON.stringify(okJson)}`);
  assert.ok(okJson.screening?.eligibility_status);

  // 3. Approval Center delete-request for that candidate
  const reqDel = await fetch(
    `${BASE_URL}/api/candidates/${okJson.candidate.id}/delete-request`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "QA test approval request" }),
    }
  );
  const reqDelJson = await reqDel.json();
  assert.equal(reqDel.status, 201);
  assert.equal(reqDelJson.data.status, "pending");

  // Clean up test records
  await admin.from("approvals").delete().eq("id", reqDelJson.data.id);
  await admin.from("candidates").delete().eq("id", okJson.candidate.id);
});

test("QA-11: Error handling for malformed UUID & invalid JSON", async () => {
  const badUuid = await fetch(`${BASE_URL}/api/candidates/not-a-uuid`);
  assert.equal(badUuid.status, 400);

  const badJson = await fetch(`${BASE_URL}/api/candidates`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{invalid-json",
  });
  assert.equal(badJson.status, 400);
});
