# Migration 0005 Review — Security, Approval-First Triggers, 6-Role RLS & Minimum Grants (Security Revision 2)

> **File:** [supabase/migrations/202612080005_security_rls_grants.sql](file:///Users/tranquyet/Projects/recruitment-os/supabase/migrations/202612080005_security_rls_grants.sql)  
> **Status (updated 2026-12-10):** This Revision 2 review is superseded by [Migration 0005 Revision 3 review](MIGRATION_0005_REVISION_3_REVIEW.md). The production catalog matches the Revision 3 object inventory and migration history records `202612080005` as applied after read-only checks; this does not prove that this Revision 2 SQL file was executed. Runtime security tests remain pending.

---

## 1. Preconditions

1. Migration `202612080004_schema_expansion.sql` MUST have already completed and committed so `'super_admin'`, `'consultant'`, `'document_staff'`, `'invalidated'`, and `'expired'` exist in `public.app_role` and `public.approval_status`.
2. Every v1.0 policy from `0002_rls_and_rbac.sql` (25 policies) and every Revision 1 policy name is explicitly dropped via `DROP POLICY IF EXISTS` before creating Revision 2 policies.

---

## 2. Canonical 6-Role Contract (TypeScript ↔ PostgreSQL)

| TypeScript (`src/lib/auth/roles.ts`) | PostgreSQL (`public.app_role`) | Legacy Migration in `0005` |
| :--- | :--- | :--- |
| `SUPER_ADMIN` | `'super_admin'` | — |
| `ADMIN` | `'admin'` | `profiles.role = 'manager'` → `'admin'` |
| `RECRUITER` | `'recruiter'` | — |
| `CONSULTANT` | `'consultant'` | — |
| `DOCUMENT_STAFF` | `'document_staff'` | `profiles.role = 'doc_specialist'` → `'document_staff'` |
| `VIEWER` | `'viewer'` | — |

- `public.profiles` receives `chk_profiles_canonical_role` restricting values strictly to these 6 roles.
- `public.current_user_role()` enforces `profiles.is_active = TRUE`, reads server-managed `auth.jwt() -> 'app_metadata' ->> 'role'` first (matching `src/lib/auth/session.ts`, never `user_metadata`), falls back to `profiles.role`, and returns `NULL` (default-deny) for any unrecognized value.
- Zero RLS policies reference `'manager'` or `'doc_specialist'`.

---

## 3. Security & RBAC Matrix Across All 6 Canonical Roles

| Table | `super_admin` / `admin` | `recruiter` | `consultant` | `document_staff` | `viewer` | `anon` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `profiles` | R/W *(admin cannot touch `super_admin`)* | Self R | Self R | Self R | Self R | **NONE** |
| `candidates` *(PII)* | R/W/D | R/I/U *(owned/pool)* | R/I/U *(owned/pool)* | R/U *(owned/pool)* | **NONE** | **NONE** |
| `job_orders` *(non-PII)* | R/W/D | R | R | R | R | **NONE** |
| `applications` *(PII)* | R/W/D | R/I/U *(owned)* | R/I/U *(owned)* | R/U *(owned)* | **NONE** | **NONE** |
| `documents` *(PII)* | R/W/D *(scoped)* | R/I *(owned)* | R/I *(owned)* | R/I/U *(owned)* | **NONE** | **NONE** |
| `activities` *(PII)* | R/I | R/I *(owned)* | R/I *(owned)* | R/I *(owned)* | **NONE** | **NONE** |
| `conversations` | R/I/U *(threads)* | R/I/U *(owned threads)* | R/I/U *(owned threads)* | R/I/U *(owned threads)* | **NONE** | **NONE** |
| `communication_channels` | R/I/U | R | R | R | R | **NONE** |
| `channel_accounts` *(env refs)* | **R/I/U** | **NONE** | **NONE** | **NONE** | **NONE** | **NONE** |
| `channel_webhook_events` | **R** *(W: `service_role`)* | **NONE** | **NONE** | **NONE** | **NONE** | **NONE** |
| `conversation_participants` | R/I *(thread-matched)* | R/I *(owned)* | R/I *(owned)* | R *(owned)* | **NONE** | **NONE** |
| `candidate_communication_profiles` | R/I/U | R/I/U *(owned)* | R/I/U *(owned)* | R *(owned)* | **NONE** | **NONE** |
| `messages` *(PII)* | R/Draft | R/Draft *(owned)* | R/Draft *(owned)* | R/Draft *(owned)* | **NONE** | **NONE** |
| `message_translations` | R/I | R/I *(owned)* | R/I *(owned)* | R/I *(owned)* | **NONE** | **NONE** |
| `conversation_summaries` | R *(W: `service_role`)* | R *(owned)* | R *(owned)* | R *(owned)* | **NONE** | **NONE** |
| `knowledge_documents` / `chunks` | R/W/D | R *(approved)* | R *(approved)* | R *(approved)* | R *(approved)* | **NONE** |
| `ai_tasks` | R *(W: `service_role`)* | R *(owned)* | R *(owned)* | R *(owned)* | **NONE** | **NONE** |
| `ai_draft_revisions` *(immutable)* | **R** *(I: `service_role` only)* | **R** *(owned)* | **R** *(owned)* | **R** *(owned)* | **NONE** | **NONE** |
| `approvals` | R/I/Decide (`pending`) | R/I (`pending`, owned) | R/I + Decide `outbound_reply` (`low`/`medium`, `pending`, owned) | R/I (`pending`, owned) | **NONE** | **NONE** |
| `message_delivery_logs` | **R** *(W: `service_role`)* | **R** *(owned)* | **R** *(owned)* | **R** *(owned)* | **NONE** | **NONE** |
| `audit_logs` *(append-only)* | R/I | I | I | I | **NONE** | **NONE** |

> **Note on `VIEWER` Dashboard Metrics:** Raw PII access on `candidates`, `applications`, and `activities` is explicitly removed from `VIEWER`. Aggregate dashboard counters for `VIEWER` should be served via a dedicated non-PII summary view/RPC in a later phase.

---

## 4. Database-Enforced Triggers (8 Triggers)

1. **`trg_enforce_draft_revision_integrity`** (`BEFORE INSERT` on `ai_draft_revisions`): Canonicalizes `draft_content` (CRLF/CR → LF + trim), computes authoritative UTF-8 SHA-256 via `pgcrypto.digest`, rejects forged hashes, verifies `conversation` (thread) ↔ `candidate` ↔ `trigger_message` consistency, and validates `parent_revision_id` chain (`conversation_id`, `candidate_id`, `draft_kind`, `trigger_message_id`, `version_number = parent + 1`).
2. **`trg_enforce_approval_integrity`** (`BEFORE INSERT OR UPDATE` on `approvals`): Prevents pre-baked decisions/snapshots on INSERT, recomputes canonical SHA-256 from `ai_draft_revisions`, builds & enforces exact `approved_content_snapshot`, blocks approving expired/invalidated/`blocked` revisions, enforces terminal state machine, and enforces `decided_by = auth.uid()`.
3. **`trg_invalidate_prior_approvals`** (`AFTER INSERT` on `ai_draft_revisions`): Uses `WITH RECURSIVE lineage` over `parent_revision_id` to invalidate ONLY prior `approved` ancestors in the same revision lineage (never touches unrelated drafts).
4. **`trg_enforce_delivery_approval_gate`** (`BEFORE INSERT` on `message_delivery_logs`): Independently verifies approval status/expiry/invalidation, canonical SHA-256 across revision/approval/delivery log, exact `approved_content_snapshot`, outbound message direction/candidate/conversation/`approved_revision_id`, exact outbound content match, and conversation `channel_code` consistency.
5. **`trg_protect_delivery_log_immutability`** (`BEFORE UPDATE` on `message_delivery_logs`): Blocks mutating `message_id`, `approval_id`, `draft_revision_id`, `verified_content_sha256`, `channel_code`, `idempotency_key`, `attempt_number`, `created_at`.
6. **`trg_enforce_message_integrity`** (`BEFORE INSERT OR UPDATE` on `messages`): Verifies `conversation_id` is a thread belonging to `candidate_id`, blocks authenticated clients from setting `sent`/`delivered`/`approved`/`queued`/`failed` or `approved_revision_id`, protects immutable fields on `UPDATE`, and requires active approval for outbound `queued`/`sent`/`delivered`.
7. **`trg_enforce_participant_integrity`** (`BEFORE INSERT OR UPDATE` on `conversation_participants`): Verifies thread conversation and `candidate_id = conversation.candidate_id` when `participant_type = 'candidate'`.
8. **`trg_protect_conversation_fk_immutability`** (`BEFORE UPDATE` on `conversations`): Prevents authenticated clients from changing `record_kind` or re-pointing `candidate_id` to another candidate.

---

## 5. Post-Migration Validation Queries

```sql
-- 1. Confirm ALL 22 Recruitment OS tables have RLS enabled (expected: 0 rows)
SELECT tablename, rowsecurity
FROM pg_tables
WHERE schemaname = 'public'
  AND tablename IN (
    'profiles', 'candidates', 'job_orders', 'applications', 'documents',
    'conversations', 'activities', 'approvals', 'audit_logs',
    'communication_channels', 'channel_accounts', 'conversation_participants',
    'candidate_communication_profiles', 'knowledge_documents', 'knowledge_chunks',
    'messages', 'message_translations', 'ai_tasks', 'conversation_summaries',
    'ai_draft_revisions', 'channel_webhook_events', 'message_delivery_logs'
  )
  AND rowsecurity = FALSE;

-- 2. Confirm all 8 security/integrity triggers exist (expected: 8 rows)
SELECT trigger_name, event_object_table
FROM information_schema.triggers
WHERE trigger_schema = 'public'
  AND trigger_name IN (
    'trg_enforce_draft_revision_integrity',
    'trg_enforce_approval_integrity',
    'trg_invalidate_prior_approvals',
    'trg_enforce_delivery_approval_gate',
    'trg_protect_delivery_log_immutability',
    'trg_enforce_message_integrity',
    'trg_enforce_participant_integrity',
    'trg_protect_conversation_fk_immutability'
  )
ORDER BY trigger_name;

-- 3. Confirm zero legacy roles remain in public.profiles (expected: 0 rows)
SELECT id, email, role FROM public.profiles
WHERE role::TEXT NOT IN ('super_admin', 'admin', 'recruiter', 'consultant', 'document_staff', 'viewer');

-- 4. Confirm anon has ZERO table privileges in schema public (expected: 0 rows)
SELECT table_name, privilege_type
FROM information_schema.role_table_grants
WHERE grantee = 'anon' AND table_schema = 'public';

-- 5. Confirm authenticated has NO write grants on server-only / append-only tables (expected: 0 rows)
SELECT table_name, privilege_type
FROM information_schema.role_table_grants
WHERE grantee = 'authenticated'
  AND table_schema = 'public'
  AND (
    (table_name IN ('ai_draft_revisions', 'message_delivery_logs', 'ai_tasks', 'conversation_summaries', 'channel_webhook_events')
      AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE'))
    OR (table_name IN ('messages', 'message_translations', 'conversation_participants', 'activities', 'audit_logs')
      AND privilege_type IN ('UPDATE', 'DELETE'))
    OR (table_name IN ('conversations', 'approvals', 'communication_channels', 'channel_accounts', 'candidate_communication_profiles')
      AND privilege_type = 'DELETE')
  );
```
