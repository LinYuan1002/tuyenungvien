# Implementation Plan — Recruitment OS v2.0 (AI Recruitment Consultant)

> **Version:** 2.0.0 (Upgrade Plan — Pending Human Approval)  
> **Date:** 2026-12-08  
> **Baseline:** Recruitment OS v1.0 (Live on GitHub `LinYuan1002/tuyenungvien`, 7/7 Unit Tests & 7/7 Integration Tests passing)

---

## 1. Current Baseline Assessment (What Already Works in v1.0)

Before starting v2.0 implementation, the following v1.0 capabilities are live and MUST be preserved without regression:
- Next.js 15 App Router + TypeScript strict + Tailwind v4 SaaS Admin shell (8 pages, responsive Desktop & Mobile).
- Supabase PostgreSQL with 9 tables (`profiles`, `candidates`, `job_orders`, `applications`, `documents`, `conversations`, `activities`, `approvals`, `audit_logs`), RLS policies, RBAC helper functions, and role grants (`migrations 0001–0003`).
- Full Candidate Management CRUD (`/api/candidates*`), 4-filter search, 8-tab candidate detail view, consultation logs, care schedules, and RBAC deletion requests.
- Google Gemini API (`@google/genai@3.8.0`) server-only client, Communication AI sandbox (10/10 scenarios verified), and Screening AI with retry & model fallback.
- n8n Candidate Intake webhook (`/api/webhooks/n8n/candidate-intake`) with HMAC auth, Zod validation, 2-layer deduplication, execution logging, and sanitized workflow export.

---

## 2. Phased Upgrade Roadmap (v2.0)

```mermaid
flowchart LR
    P0["Phase 0\nAuth & RBAC Hardening"] --> P1["Phase 1\nNon-Destructive DB Upgrade\n(13 New Tables + RLS)"]
    P1 --> P2["Phase 2\nKnowledge Base &\nAI Orchestrator + Risk Guard"]
    P2 --> P3["Phase 3\nApproval Engine\n(Hash Binding & Invalidation)"]
    P3 --> P4["Phase 4\nOmnichannel Hub &\nWebsite Chat (First Channel)"]
    P4 --> P5["Phase 5\nMultilingual Consultant Inbox\n& Profile Update Suggestions"]
    P5 --> P6["Phase 6\nQA, Security Audit &\nVercel Production Cutover"]
```

---

## 3. Detailed Phases & Acceptance Criteria

### Phase 0: Authentication UI & RBAC Middleware Hardening *(Prerequisite for Approval-First)*
**Why first:** Human approval (`approvals.decided_by`) MUST be cryptographically tied to an authenticated Supabase Auth user (`auth.uid()`). The v1.0 `server_admin` fallback in `src/lib/supabase/resolve-client.ts` cannot remain active for staff actions.
- **Tasks:**
  1. Build `/login` page using Supabase Auth (`signInWithPassword` / Magic Link) and sign-out button in header account menu.
  2. Add `src/middleware.ts` to protect all `/(dashboard)/*` routes and redirect unauthenticated users to `/login`.
  3. Remove the unauthenticated `server_admin` fallback for interactive staff APIs (retain `createSupabaseAdminClient()` strictly for verified server-to-server webhooks like n8n and channel webhooks).
  4. Add `export const maxDuration = 60;` to AI & n8n routes for Vercel compatibility.
- **Acceptance Criteria:**
  - Unauthenticated access to `/` or `/api/candidates` is rejected/redirected.
  - Signed-in `admin`, `manager`, `recruiter`, `doc_specialist`, and `viewer` accounts enforce exact PostgreSQL RLS policies.

---

### Phase 1: Non-Destructive Database Schema Upgrade (Migrations `0004` & `0005`)
**Reference:** [docs/DATABASE_DESIGN.md](file:///Users/tranquyet/Projects/recruitment-os/docs/DATABASE_DESIGN.md)
- **Tasks:**
  1. Author additive Migration `0004_v2_consultant_and_omnichannel.sql`:
     - Evolve `conversations` cleanly to support thread headers while preserving existing v1.0 rows (backfill into `messages`).
     - Create 13 new tables: `communication_channels`, `channel_accounts`, `conversation_participants`, `messages`, `message_translations`, `conversation_summaries`, `candidate_communication_profiles`, `knowledge_documents`, `knowledge_chunks`, `ai_tasks`, `ai_draft_revisions`, `channel_webhook_events`, `message_delivery_logs`.
     - Extend `approvals` with `draft_revision_id`, `content_sha256`, `approved_content_snapshot`, `invalidated_at`, `invalidation_reason`, and expanded CHECK constraints.
  2. Author Migration `0005_v2_rls_and_grants.sql` enabling RLS, RBAC policies, and role grants on all 13 new tables.
  3. Present SQL to user for explicit approval before applying to Supabase.
- **Acceptance Criteria:**
  - Zero data loss on existing 9 tables.
  - All 22 tables have RLS enabled; `anon` cannot read/write PII or drafts.
  - Unique constraints prevent duplicate webhook processing (`channel_webhook_events`).

---

### Phase 2: Knowledge Retrieval Service, AI Orchestrator & Risk Guard
**Reference:** [docs/AI_RECRUITMENT_CONSULTANT.md](file:///Users/tranquyet/Projects/recruitment-os/docs/AI_RECRUITMENT_CONSULTANT.md) & [docs/MULTILINGUAL_DESIGN.md](file:///Users/tranquyet/Projects/recruitment-os/docs/MULTILINGUAL_DESIGN.md)
- **Tasks:**
  1. Implement `Knowledge Retrieval Service` backed by `knowledge_documents` & `knowledge_chunks` (strictly filtering `status = 'approved'`), with admin UI to add/approve KB articles.
  2. Build `AI Orchestrator` (`src/lib/ai/orchestrator.ts`) unifying `Translation Engine`, `Consultant Agent`, `Screening Agent`, and `Follow-up Agent` under `@google/genai` with `ai_tasks` persistence and token limits.
  3. Implement config-driven language registry (`id` Bahasa Indonesia, `vi` Vietnamese, `ja` Japanese + extensible config) with recruitment glossary preservation.
  4. Implement deterministic + model-assisted `Risk Guard` blocking salary/fee/visa promises, legal conclusions, and ungrounded replies.
- **Acceptance Criteria:**
  - AI retrieves ONLY approved KB chunks; unapproved/draft KB articles are never cited.
  - Bahasa Indonesia (`id`), Vietnamese (`vi`), and Japanese (`ja`) messages are accurately detected, translated to `vi` for staff, and replied to in the candidate's language.
  - Risk Guard flags 100% of test cases involving salary promises, visa guarantees, or legal rulings.

---

### Phase 3: Approval Engine (Content Version Hash Binding & Invalidation)
**Reference:** [docs/APPROVAL_WORKFLOW.md](file:///Users/tranquyet/Projects/recruitment-os/docs/APPROVAL_WORKFLOW.md)
- **Tasks:**
  1. Build `Approval Engine` (`src/modules/approvals/engine.ts`) computing canonical `SHA-256` hash over `(reply_text, target_language, candidate_id, conversation_id)`.
  2. Implement revision creation (`ai_draft_revisions`): any edit to an approved draft automatically creates `version + 1`, marks the prior approval `invalidated`, and requires re-approval.
  3. Upgrade `/approvals` (**Approval Center**) with side-by-side Original Message, Vietnamese Translation, Draft Reply (Candidate Language + VI Translation), Risk Flags, and **Approve / Edit & Re-approve / Reject** actions.
  4. Support staged Candidate Profile Update Suggestions (`profile_update` approvals) so AI never silently overwrites critical candidate fields.
- **Acceptance Criteria:**
  - Attempting to deliver an unapproved, rejected, or post-edit invalidated draft is hard-blocked (`403 APPROVAL_REQUIRED` / `409 APPROVAL_INVALIDATED`).
  - Every approval, edit, invalidation, and rejection writes an immutable `audit_logs` record.

---

### Phase 4: Omnichannel Communication Hub & Website Chat (First Channel)
**Reference:** [docs/OMNICHANNEL_DESIGN.md](file:///Users/tranquyet/Projects/recruitment-os/docs/OMNICHANNEL_DESIGN.md)
- **Tasks:**
  1. Define TypeScript `ChannelAdapter` interface and provider registry (`website_chat`, `whatsapp`, `messenger`, `instagram`, `zalo_oa`, `telegram`).
  2. Implement `WebsiteChatAdapter` first (embeddable/internal candidate chat endpoint + polling/realtime delivery) and `Message Delivery Service` gated by `Approval Engine`.
  3. Add stub adapter contracts (official APIs only, disabled until credentials configured) for WhatsApp Business Cloud API, Meta Messenger, Instagram Messaging, Zalo OA, and Telegram Bot API.
- **Acceptance Criteria:**
  - Website Chat candidate message → stored in `messages` → translated to `vi` → AI draft created → **held** until staff approves → delivered to candidate → logged in `message_delivery_logs`.
  - Zero outgoing messages are ever sent autonomously.

---

### Phase 5: Multilingual Consultant Inbox, Job Order CRUD & UI Polish
- **Tasks:**
  1. Build **Consultant Inbox** UI showing threaded conversations, language badges (`ID`/`VI`/`JA`), original + Vietnamese translation view, AI conversation summary (`conversation_summaries`), suggested profile updates, and inline approval/takeover controls.
  2. Complete remaining v1.0 QA items: Job Order CRUD API + modal UI (`/api/job-orders`), and fix the 3 minor UI wrapping issues noted in v1.0 Browser QA.
- **Acceptance Criteria:**
  - Vietnamese-speaking recruiter can consult an Indonesian candidate end-to-end without speaking Bahasa Indonesia, reviewing both the Indonesian draft and Vietnamese back-translation before approving delivery.

---

### Phase 6: End-to-End QA, Security Verification & Production Cutover
- **Tasks:**
  1. Expand Unit Tests (`tests/unit/`) for `ApprovalEngine` hash invalidation, `RiskGuard` rules, `TranslationEngine` glossary preservation, and `ChannelAdapter` contracts.
  2. Expand Integration Tests (`tests/integration/`) for full Website Chat → AI Draft → Edit (Invalidation) → Re-approve → Delivery lifecycle + RLS per role.
  3. Run `typecheck`, `lint`, `test:unit`, `test:integration`, `build`, and Browser QA (Desktop + Mobile).
  4. Verify Vercel environment variables & deployment protection.

---

## 4. Testing & Release Gates

No phase is considered complete unless:
1. `npm run typecheck` passes with 0 errors.
2. `npm run lint` passes with 0 errors.
3. All unit & integration tests pass with 0 skipped failures.
4. `npm run build` succeeds cleanly.
5. Approval-First invariant test passes: **0 autonomous outbound deliveries possible**.
