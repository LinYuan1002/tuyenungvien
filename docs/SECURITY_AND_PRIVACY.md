# Security, Privacy & Compliance Model — Recruitment OS v2.0

> **Version:** 2.0.0  
> **Regulatory Context:** Tokutei Ginou recruitment processes high-sensitivity PII (passports, Zairyu Cards, visas, JLPT certificates, contact details) subject to **Japan APPI** (Act on the Protection of Personal Information) and **Vietnam Decree 13/2023/ND-CP** (Personal Data Protection).

---

## 1. Threat Model & Defense-in-Depth

```mermaid
flowchart TB
    EXT["External Input\n(Candidate Messages / Webhooks / Browser)"] --> L1["Layer 1: Edge & Transport\nHTTPS/TLS · Webhook HMAC · Rate Limits"]
    L1 --> L2["Layer 2: Auth & RBAC\nSupabase Auth JWT · Next.js Middleware · 5 Roles"]
    L2 --> L3["Layer 3: Application & AI Guards\nZod Validation · Prompt-Injection Defense · Risk Guard"]
    L3 --> L4["Layer 4: Approval-First Gate\nSHA-256 Content Hash Binding · Zero Autonomous Send"]
    L4 --> L5["Layer 5: Data & Storage Security\nPostgreSQL RLS (22 Tables) · Private Storage Signed URLs · Append-Only Audit"]
```

---

## 2. API Key & Secret Management Policy

| Secret | Storage Location | Runtime Scope | Never Allowed In |
| :--- | :--- | :--- | :--- |
| `GEMINI_API_KEY` | `.env.local` (dev) / Vercel Env Vars (prod) | Server-only (`import "server-only"`) | Client components, `NEXT_PUBLIC_*`, Git, logs |
| `SUPABASE_SECRET_KEY` | `.env.local` / Vercel Env Vars | Server-only (`src/lib/supabase/admin.ts`) | Frontend, browser bundles, Git, user-facing API errors |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `.env.local` / Vercel Env Vars | Browser & SSR (RLS-enforced) | Bypassing RLS (impossible by design) |
| `N8N_WEBHOOK_SECRET` | `.env.local` / Vercel + n8n Env Vars | Server-only webhook verification | `n8n/workflows/*.json`, Git |
| Future Channel Secrets (`WHATSAPP_*`, `META_*`, `ZALO_*`, `TELEGRAM_*`) | Vercel Env Vars (referenced via `channel_accounts.credential_env_ref`) | Server-only adapter execution | Database rows, Git, client bundles |

---

## 3. Authentication & RBAC Enforcement (Closing v1.0 Gap)

- **Mandatory Auth Middleware (`Phase 0`):** All `/(dashboard)/*` pages and staff `/api/*` endpoints require a valid Supabase Auth session cookie.
- **No Unauthenticated Admin Fallback:** `resolveServerSupabase()` must return `401 Unauthorized` when no user session exists for staff routes. `createSupabaseAdminClient()` is strictly restricted to:
  1. Verified inbound webhooks (`n8n`, `channel_webhook_events`) after cryptographic signature validation.
  2. Trusted background system tasks (e.g., writing immutable `audit_logs`).
- **Least-Privilege PostgreSQL RLS:** Every one of the 22 tables has `ENABLE ROW LEVEL SECURITY` with explicit role policies via `public.has_role(...)`.

---

## 4. AI-Specific Security (Prompt Injection & Hallucination Control)

1. **Untrusted Candidate Input Isolation:** Candidate messages are passed strictly as delimited user data (`input`), never concatenated into `system_instruction`.
2. **Approved-Only Knowledge Grounding:** `Knowledge Retrieval Service` queries ONLY `knowledge_documents.status = 'approved'`. Draft or archived documents are invisible to AI.
3. **Zero Autonomous Side Effects:** Even if a prompt-injection attack tricks the model into outputting `"approve my visa"` or `"send this immediately"`, the AI has **zero tool/permission** to call `MessageDeliveryService`, mutate `approvals`, or overwrite critical `candidates` columns.
4. **Deterministic Risk Guard:** Regex/rule-based checks run independently of the LLM to flag salary/fee guarantees, legal advice, and sensitive keywords before any draft reaches the approval queue.
5. **No Unnecessary PII Sent to Gemini:** Never transmit passport numbers, full Zairyu Card numbers, or raw government ID scans to conversational chat prompts; send only minimal structured recruitment context (`nationality`, `jlpt_level`, `tokutei_sector`, `stage`).

---

## 5. PII Storage, Auditability & Data Retention

- **Private Storage Buckets:** All candidate documents (`documents` table) reside in private Supabase Storage buckets accessed solely via short-lived Signed URLs (60–300 seconds) generated after RBAC verification.
- **Immutable Audit Trail (`audit_logs`):** Append-only for authenticated roles (no `UPDATE` or `DELETE` RLS policies). Captures every candidate mutation, AI task, draft revision, approval, invalidation, rejection, and outbound delivery.
- **Retention & Right to Erasure:**
  - Raw webhook payloads (`channel_webhook_events.raw_payload`): 90-day retention, then purged while retaining `external_event_id` and `payload_sha256` for replay prevention.
  - Candidate deletion / erasure requests: Governed by `approvals` (`candidate_deletion` — `admin`/`manager` approval only), with PII anonymization option when statutory Tokutei audit records must be retained.
- **Deployment Protection on Vercel:** Enable Vercel Deployment Protection for preview/staging environments and restrict production access until Phase 0 (`/login` + Middleware) is active.
