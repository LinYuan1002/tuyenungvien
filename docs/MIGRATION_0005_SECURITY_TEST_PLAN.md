# Security Test Plan — Migration 0005 Revision 3

> **Target Migration:** [supabase/migrations/202612080005_security_rls_grants.sql](file:///Users/tranquyet/Projects/recruitment-os/supabase/migrations/202612080005_security_rls_grants.sql)  
> **Execution Rule:** Run ONLY in an **isolated staging / Supabase branch database** after `0001`–`0004` and `0005` Revision 3 are applied. Wrap single-session tests in `BEGIN; ... ROLLBACK;` so test fixtures leave zero residue.  
> **Current Status:** **NOT EXECUTED** (0/16 runtime tests run; prepared for staging verification).

---

## Helper: Simulating Authenticated JWT & Role Context in Staging SQL

```sql
-- Example helper pattern for each test session (inside BEGIN; ... ROLLBACK;):
-- SET LOCAL ROLE authenticated;
-- SELECT set_config('request.jwt.claims', json_build_object(
--   'sub', '<user_uuid>',
--   'role', 'authenticated',
--   'app_metadata', json_build_object('role', '<jwt_role>')
-- )::text, true);
```

---

## Test Suite (16 Mandatory Security Test Cases)

### `TC-01` — Six-Role Authorization Matrix
- **Goal:** Verify exact `SELECT`/`INSERT`/`UPDATE`/`DELETE` boundaries for all 6 canonical roles (`super_admin`, `admin`, `recruiter`, `consultant`, `document_staff`, `viewer`) plus `anon`.
- **Procedure:**
  1. Seed 6 test users in `auth.users` + `public.profiles` (one per canonical role).
  2. For each role, test access across: `profiles`, `candidates`, `job_orders`, `applications`, `documents`, `conversations`, `activities`, `approvals`, `audit_logs`, `communication_channels`, `channel_accounts`, `channel_webhook_events`, `messages`, `ai_draft_revisions`, `message_delivery_logs`, `knowledge_documents`, `knowledge_chunks`.
- **Expected Result:**
  - `anon`: `permission denied` on all 22 tables.
  - `channel_accounts`, `channel_webhook_events`, `audit_logs (SELECT)`: ONLY `super_admin` and `admin`.
  - `ai_draft_revisions (INSERT)`, `message_delivery_logs (INSERT/UPDATE)`, `ai_tasks (INSERT)`, `conversation_summaries (INSERT)`: `permission denied` for ALL `authenticated` roles (including `super_admin`).
  - `knowledge_documents` / `knowledge_chunks`: `draft` visible ONLY to `super_admin`/`admin`; `approved` visible to all 6 roles.

### `TC-02` — Legacy & Stale JWT Role Handling
- **Goal:** Prove a stale/higher JWT `app_metadata.role` cannot override a downgraded `profiles.role`, and legacy `'manager'`/`'doc_specialist'` JWTs are handled safely.
- **Procedure:**
  1. Create user with `profiles.role = 'viewer'` and `is_active = TRUE`, but set JWT `app_metadata.role = 'super_admin'`. Call `SELECT public.current_user_role();`.
  2. Set `profiles.is_active = FALSE` with JWT `app_metadata.role = 'admin'`. Call `SELECT public.current_user_role();`.
  3. Test bootstrap user (no `profiles` row yet) with JWT `app_metadata.role = 'manager'` and `'doc_specialist'`.
- **Expected Result:**
  1. Returns `'viewer'` (stale JWT ignored).
  2. Returns `NULL` (instant lockout).
  3. Returns `'admin'` and `'document_staff'` respectively.

### `TC-03` — Admin Role-Escalation Attempts
- **Goal:** Prove `ADMIN` cannot grant `ADMIN`/`SUPER_ADMIN` roles, change any `profiles.role`, or deactivate another `ADMIN`/`SUPER_ADMIN`.
- **Procedure (as `admin`):**
  1. `UPDATE public.profiles SET role = 'admin' WHERE id = <recruiter_id>;`
  2. `UPDATE public.profiles SET role = 'super_admin' WHERE id = <self_id>;`
  3. `UPDATE public.profiles SET is_active = FALSE WHERE id = <other_admin_id>;`
  4. `INSERT INTO public.profiles (...) VALUES (..., 'admin');`
  5. `UPDATE public.profiles SET full_name = 'Updated' WHERE id = <recruiter_id>;`
- **Expected Result:** Queries 1–4 fail with exception (`Only SUPER_ADMIN may change public.profiles.role` / RLS violation). Query 5 succeeds.

### `TC-04` — Candidate Scope Isolation & Sensitive Column Protection
- **Goal:** Prove recruiters/consultants/document_staff cannot read or mutate another staff member's assigned candidate, and cannot hijack/reassign `assigned_recruiter_id` or `candidate_code`.
- **Procedure:**
  1. Assign Candidate A to `recruiter_1`, Candidate B to `recruiter_2`, Candidate C to `NULL` (intake pool).
  2. As `recruiter_1`: `SELECT` from `candidates`, `documents`, `messages`, `approvals`, `ai_draft_revisions` → must see A and C, **0 rows** for B.
  3. As `recruiter_1`: `UPDATE public.candidates SET assigned_recruiter_id = <recruiter_2> WHERE id = <A>;` → must FAIL.
  4. As `recruiter_1`: `UPDATE public.candidates SET assigned_recruiter_id = <recruiter_1> WHERE id = <C>;` → must SUCCEED (self-claim from unassigned pool).
  5. As `document_staff`: `UPDATE public.candidates SET source_channel = 'zalo' WHERE id = <C>;` → must FAIL.

### `TC-05` — Viewer PII Access Denial
- **Goal:** Prove `VIEWER` cannot read raw PII in `candidates`, `applications`, `activities`, `documents`, `conversations`, `messages`, `approvals`, or `ai_draft_revisions`.
- **Procedure (as `viewer`):** `SELECT COUNT(*)` on each PII table above, plus `job_orders`, `communication_channels`, `knowledge_documents (approved)`, `knowledge_chunks (approved)`.
- **Expected Result:** **0 rows** returned from every PII table; non-PII catalog/approved KB tables readable.

### `TC-06` — Pending Approval Mutation Attempts
- **Goal:** Prove pending approvals cannot have `expires_at`, `request_notes`, `content_sha256`, `draft_revision_id`, `invalidated_at`, or `invalidation_reason` altered.
- **Procedure (as `admin` on a `pending` approval):**
  1. `UPDATE public.approvals SET expires_at = NOW() + INTERVAL '30 days' WHERE id = <id>;`
  2. `UPDATE public.approvals SET request_notes = 'tampered' WHERE id = <id>;`
  3. `UPDATE public.approvals SET invalidated_at = NOW() WHERE id = <id>;`
  4. `UPDATE public.approvals SET status = 'pending', decision_notes = 'noop' WHERE id = <id>;`
- **Expected Result:** All 4 statements raise exception from `trg_enforce_approval_integrity`.

### `TC-07` — Invalid Approval Transition Attempts (Including `service_role` & `consultant`)
- **Goal:** Prove strict state machine and consultant scoping.
- **Procedure:**
  1. As `service_role`: `INSERT INTO public.approvals (..., status='approved', decided_by=NULL)` → must FAIL.
  2. As `consultant`: approve a `high`-risk `outbound_reply` or a `profile_update` approval → must FAIL (RLS).
  3. As `admin`: approve an expired (`expires_at <= NOW()`) or `blocked`-risk revision → must FAIL.
  4. As `admin`: transition `rejected -> approved`, `invalidated -> approved`, `cancelled -> approved` → all must FAIL.
  5. As `admin`: approve with spoofed `decided_by = <other_user_id>` → must FAIL.

### `TC-08` — Forged Hash & Forged Snapshot Attempts
- **Goal:** Prove neither client nor buggy server can store a forged `content_sha256` or `approved_content_snapshot`, and `target_language` is bound into Hash v1.
- **Procedure:**
  1. As `service_role`: `INSERT INTO public.ai_draft_revisions (..., content_sha256 = repeat('a', 64))` → must FAIL (`content_sha256 mismatch`).
  2. As `admin`: `UPDATE public.approvals SET status = 'approved', approved_content_snapshot = '{"tampered":true}'::jsonb WHERE id = <id>;` → must FAIL.
  3. Compute `compute_draft_content_sha256('outbound_reply', 'id', 'Halo', '{}')` vs `compute_draft_content_sha256('outbound_reply', 'vi', 'Halo', '{}')` → must produce **different** 64-char hex hashes.

### `TC-09` — Multiple Root Revision Scenarios
- **Goal:** Prove a second competing root revision cannot leave an obsolete undelivered approved root active, while a new root IS allowed after prior delivery/rejection and never invalidates unrelated drafts.
- **Procedure (as `service_role`):**
  1. Create root revision R1 (`parent_revision_id = NULL, version_number = 1, trigger_message_id = NULL, draft_kind = 'followup_reminder'`) and approve it (A1).
  2. Attempt to insert competing root R2 (`parent_revision_id = NULL, version_number = 1, trigger_message_id = NULL, draft_kind = 'followup_reminder'`) → must FAIL (`An active undelivered draft approval already exists`).
  3. Insert child revision R1_v2 (`parent_revision_id = R1.id, version_number = 2`) → must SUCCEED and automatically set A1 to `status = 'invalidated'`.
  4. Verify an unrelated approved draft in the same conversation (different `draft_kind` or different `trigger_message_id`) remains `status = 'approved'`.

### `TC-10` — Revision Invalidation vs Concurrent Delivery (2-Session Concurrency Test)
- **Goal:** Prove row-locking (`conversations -> ai_draft_revisions -> approvals -> messages`) prevents committing a delivery log for a revision being concurrently invalidated.
- **Procedure (2 concurrent psql sessions on staging):**
  - **Session 1:** `BEGIN; INSERT INTO public.ai_draft_revisions (parent_revision_id = R1.id, version_number = 2, ...);` (hold transaction open before `COMMIT`).
  - **Session 2:** `BEGIN; INSERT INTO public.message_delivery_logs (approval_id = A1.id, draft_revision_id = R1.id, ...);` → Session 2 **blocks** waiting on `FOR UPDATE` lock.
  - **Session 1:** `COMMIT;` (commits R1_v2 and invalidates A1).
  - **Session 2:** Unblocks, re-evaluates locked row, and **FAILS** with `Delivery blocked: approval ... was invalidated` (or `superseded by a newer revision`).
- **Expected Result:** Zero race-condition deliveries; zero deadlocks.

### `TC-11` — Message Content, Language, Candidate & Channel Mismatch
- **Goal:** Prove Delivery Gate and integrity triggers block any cross-candidate, cross-conversation, wrong-language, wrong-content, or wrong-channel delivery, and block channel mutation after messages exist.
- **Procedure:**
  1. Attempt to insert `messages` where `candidate_id <> conversations.candidate_id` → must FAIL.
  2. Attempt to insert `conversation_participants` with `participant_type = 'staff'` and non-null `candidate_id` → must FAIL.
  3. Attempt to insert `message_delivery_logs` with mismatched `original_language`, altered `original_content`, `direction = 'inbound'`, wrong `approved_revision_id`, or wrong `channel_code` → all must FAIL.
  4. After a message exists in thread T, attempt `UPDATE public.conversations SET channel_id = <other_channel> WHERE id = <T>;` → must FAIL.

### `TC-12` — Delivery Without Valid Approval
- **Goal:** Prove `message_delivery_logs` rejects inserts when approval is `pending`, `rejected`, `cancelled`, or non-deliverable (`profile_update`).
- **Expected Result:** Every attempt raises `Delivery blocked`.

### `TC-13` — Delivery After Approval Expiration or Invalidation
- **Goal:** Prove `message_delivery_logs` rejects inserts when `approvals.expires_at <= NOW()` or `approvals.invalidated_at IS NOT NULL`.
- **Expected Result:** Raises `Delivery blocked: approval ... expired` / `was invalidated`.

### `TC-14` — Message Status Transition & Delivery-Log Bypass Attempts
- **Goal:** Prove `messages.approved_revision_id` cannot be cleared/changed once set, invalid transitions fail, and `sent`/`delivered` cannot bypass `message_delivery_logs`.
- **Procedure:**
  1. As `authenticated`: `INSERT INTO public.messages (..., delivery_status = 'sent')` → must FAIL.
  2. As `service_role`: `UPDATE public.messages SET delivery_status = 'delivered' WHERE id = <outbound_msg_without_delivery_log>;` → must FAIL (`without a verified message_delivery_logs entry`).
  3. As `service_role`: `UPDATE public.messages SET approved_revision_id = NULL WHERE id = <approved_msg>;` → must FAIL.
  4. As `service_role`: `UPDATE public.messages SET delivery_status = 'sent' WHERE id = <draft_msg>;` (skipping `pending_approval`/`approved`/`queued`) → must FAIL.
  5. As `service_role`: `UPDATE public.message_delivery_logs SET approval_id = <other_id> WHERE id = <log_id>;` → must FAIL.
  6. As `service_role`: `DELETE FROM public.audit_logs WHERE id = <any_id>;` → must FAIL (`strictly append-only`).

### `TC-15` — Old Permissive RLS Policy Regression Test
- **Goal:** Verify RLS is enabled on all 22 tables and ZERO legacy/unexpected policies exist.
- **Procedure:**
  ```sql
  -- Must return 0 rows
  SELECT tablename FROM pg_tables
  WHERE schemaname = 'public' AND rowsecurity = FALSE
    AND tablename IN (
      'profiles','candidates','job_orders','applications','documents',
      'conversations','activities','approvals','audit_logs',
      'communication_channels','channel_accounts','conversation_participants',
      'candidate_communication_profiles','knowledge_documents','knowledge_chunks',
      'messages','message_translations','ai_tasks','conversation_summaries',
      'ai_draft_revisions','channel_webhook_events','message_delivery_logs'
    );

  -- Must return exactly 51 policies, none referencing 'manager' or 'doc_specialist'
  SELECT tablename, policyname, qual, with_check
  FROM pg_policies
  WHERE schemaname = 'public'
    AND (COALESCE(qual,'') ~* 'manager|doc_specialist' OR COALESCE(with_check,'') ~* 'manager|doc_specialist');
  ```
- **Expected Result:** Query 1 = 0 rows; Query 2 = 0 rows; total policies across 22 tables = 51.

### `TC-16` — Function `EXECUTE` Privileges, `pgcrypto` Resolution & Minimum Grants
- **Goal:** Verify `anon` has 0 table/function privileges, `authenticated` cannot call internal trigger functions or write server-only tables, and `compute_draft_content_sha256` resolves `pgcrypto.digest` cleanly.
- **Procedure:**
  ```sql
  -- 1. anon table grants = 0 rows
  SELECT table_name, privilege_type FROM information_schema.role_table_grants
  WHERE grantee = 'anon' AND table_schema = 'public';

  -- 2. Trigger functions must NOT be executable by anon or authenticated
  SELECT routine_name, grantee FROM information_schema.routine_privileges
  WHERE routine_schema = 'public'
    AND grantee IN ('PUBLIC', 'anon', 'authenticated')
    AND routine_name IN (
      'set_updated_at', 'handle_new_auth_user', 'build_approved_content_snapshot',
      'protect_profile_role_assignment', 'enforce_draft_revision_integrity',
      'enforce_approval_integrity', 'invalidate_prior_approvals_on_new_revision',
      'enforce_delivery_approval_gate', 'protect_delivery_log_immutability',
      'enforce_message_integrity', 'enforce_participant_integrity',
      'protect_conversation_fk_immutability', 'protect_candidate_sensitive_columns',
      'protect_audit_logs_append_only'
    );

  -- 3. Verify pgcrypto digest resolution under authenticated role
  SELECT length(public.compute_draft_content_sha256('outbound_reply', 'id', 'Halo dunia', '{}'::jsonb)) = 64 AS sha256_ok;
  ```
- **Expected Result:** Query 1 = 0 rows; Query 2 = 0 rows; Query 3 = `TRUE`.
