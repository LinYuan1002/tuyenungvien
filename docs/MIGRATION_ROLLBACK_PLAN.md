# Migration Rollback & Recovery Plan (Migrations 0004 & 0005 — Revision 2)

> **Scope:** Dependency-ordered, safety-gated rollback and forward-recovery procedures for [202612080004_schema_expansion.sql](file:///Users/tranquyet/Projects/recruitment-os/supabase/migrations/202612080004_schema_expansion.sql) and [202612080005_security_rls_grants.sql](file:///Users/tranquyet/Projects/recruitment-os/supabase/migrations/202612080005_security_rls_grants.sql), verified directly against v1.0 baseline migrations [0001](file:///Users/tranquyet/Projects/recruitment-os/supabase/migrations/202612080001_initial_schema.sql), [0002](file:///Users/tranquyet/Projects/recruitment-os/supabase/migrations/202612080002_rls_and_rbac.sql), and [0003](file:///Users/tranquyet/Projects/recruitment-os/supabase/migrations/202612080003_grants_for_roles.sql).  
> **Status:** Reference Runbook (**DO NOT execute automatically; every destructive step requires explicit human approval and verified backups**).

---

## 0. Mandatory Backup, Recording & STOP Conditions (Before ANY Rollback)

Before running **Scenario A**, **Scenario B**, or **Scenario C**:

### 0.1 Backup & Verification Checklist
- [ ] **Full Database Backup Taken:** Capture a fresh Supabase point-in-time snapshot AND a logical SQL dump (`pg_dump --schema=public`) immediately before touching the database.
- [ ] **Backup Integrity Verified:** Confirm the dump file exists, is non-zero in size, has no error trailer, and is accessible by the operator.
- [ ] **Restore Test (Recommended):** Where a staging/branch Supabase project is available, restore the dump into the isolated environment and verify row counts before executing any destructive command in production.
- [ ] **Pre-Rollback Metadata Recorded:**
  - `backup_timestamp_utc`: `__________________________`
  - `migration_0004_completed_at_utc`: `__________________________` *(required for Scenario B preflight)*
  - `migration_0005_completed_at_utc`: `__________________________`
  - `operator_name` & `approver_name`: `__________________________`
- [ ] **Export Pre-Rollback Row-Count Baseline** across all 22 tables (run read-only query below and save output):

```sql
SELECT table_name,
       (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM public.%I', table_name), false, true, '')))[1]::text::int AS row_count
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'profiles', 'candidates', 'job_orders', 'applications', 'documents',
    'conversations', 'activities', 'approvals', 'audit_logs',
    'communication_channels', 'channel_accounts', 'conversation_participants',
    'candidate_communication_profiles', 'knowledge_documents', 'knowledge_chunks',
    'messages', 'message_translations', 'ai_tasks', 'conversation_summaries',
    'ai_draft_revisions', 'channel_webhook_events', 'message_delivery_logs'
  )
ORDER BY table_name;
```

### 0.2 Hard STOP Conditions (Abort Immediately If Any Trigger)
1. **STOP** if no verified backup exists or backup accessibility cannot be confirmed.
2. **STOP** if any `DROP FUNCTION` dependency check returns `> 0` dependent objects (**NEVER** use `DROP ... CASCADE` to force deletion).
3. **STOP** Scenario B if `migration_0004_completed_at_utc` is unknown (cannot distinguish backfill writes from post-migration production writes).
4. **STOP** Scenario B if **any** preflight check in Section 2.1 returns `> 0` (v2.0 production data or post-backfill mutations exist → switch to **Scenario C: Forward Recovery**).
5. **STOP** if pre-migration schema inspection reveals any `ADD COLUMN IF NOT EXISTS` column already existed in production prior to `0004`.

---

## 1. Scenario A: Revert Migration 0005 Only (Restore v1.0 Security, Functions, RLS & Grants)

Use Scenario A when `0004` schema remains in place, and only `0005` triggers, policies, role constraints, or grants need to be reverted to v1.0 behavior.

### 1.1 Exact Inventory of Objects Created or Replaced by Migration 0005

| Category | Count | Details & Rollback Rule |
| :--- | :---: | :--- |
| **Triggers (NEW in `0005` Rev 3)** | 11 | `trg_protect_profile_role_assignment`, `trg_enforce_draft_revision_integrity`, `trg_enforce_approval_integrity`, `trg_invalidate_prior_approvals`, `trg_enforce_delivery_approval_gate`, `trg_protect_delivery_log_immutability`, `trg_enforce_message_integrity`, `trg_enforce_participant_integrity`, `trg_protect_conversation_fk_immutability`, `trg_protect_candidate_sensitive_columns`, `trg_protect_audit_logs_append_only`. **Safe to DROP.** |
| **Functions (NEW in `0005` Rev 3)** | 15 | `can_access_candidate(UUID)`, `canonicalize_draft_text(TEXT)`, `compute_draft_content_sha256(TEXT,TEXT,TEXT,JSONB)`, `build_approved_content_snapshot(public.ai_draft_revisions)`, and the 11 trigger functions (`protect_*`, `enforce_*`, `invalidate_*`). **DROP only AFTER dependency check = 0 (NO `CASCADE`).** |
| **Functions (PRE-EXISTING in `0002`, REPLACED by `0005`)** | 2 | `public.current_user_role()` and `public.has_role(public.app_role[])`. **DO NOT DROP!** Must be restored in-place via `CREATE OR REPLACE FUNCTION` using their exact `0002` definitions. |
| **Policies (Created by `0005` Rev 3)** | 51 | 27 policies on the 9 v1.0 tables + 24 policies on the 13 v2.0 tables. **Explicitly DROP all 51** before re-creating the 25 v1.0 policies from `0002`. |
| **Constraints (NEW in `0005`)** | 1 | `chk_profiles_canonical_role` on `public.profiles`. **Safe to DROP.** |
| **Data Mutation (`profiles.role`)** | Irreversible without snapshot | `0005` migrated `'manager' -> 'admin'` and `'doc_specialist' -> 'document_staff'`. See Section 1.4 for role recovery limitations. |

### 1.2 Step-by-Step SQL for Scenario A

#### Step A1 — Drop All 11 Triggers Added by `0005` (Rev 3)
```sql
DROP TRIGGER IF EXISTS trg_protect_audit_logs_append_only ON public.audit_logs;
DROP TRIGGER IF EXISTS trg_protect_candidate_sensitive_columns ON public.candidates;
DROP TRIGGER IF EXISTS trg_protect_profile_role_assignment ON public.profiles;
DROP TRIGGER IF EXISTS trg_protect_conversation_fk_immutability ON public.conversations;
DROP TRIGGER IF EXISTS trg_enforce_participant_integrity ON public.conversation_participants;
DROP TRIGGER IF EXISTS trg_enforce_message_integrity ON public.messages;
DROP TRIGGER IF EXISTS trg_protect_delivery_log_immutability ON public.message_delivery_logs;
DROP TRIGGER IF EXISTS trg_enforce_delivery_approval_gate ON public.message_delivery_logs;
DROP TRIGGER IF EXISTS trg_invalidate_prior_approvals ON public.ai_draft_revisions;
DROP TRIGGER IF EXISTS trg_enforce_approval_integrity ON public.approvals;
DROP TRIGGER IF EXISTS trg_enforce_draft_revision_integrity ON public.ai_draft_revisions;
```

#### Step A2 — Drop All 51 Policies Created by `0005` (24 on v2.0 Tables + 27 on v1.0 Tables)
```sql
-- 13 v2.0 tables (24 policies)
DROP POLICY IF EXISTS "comm_channels_select_staff" ON public.communication_channels;
DROP POLICY IF EXISTS "comm_channels_insert_admin" ON public.communication_channels;
DROP POLICY IF EXISTS "comm_channels_update_admin" ON public.communication_channels;
DROP POLICY IF EXISTS "channel_accounts_select_admin" ON public.channel_accounts;
DROP POLICY IF EXISTS "channel_accounts_insert_admin" ON public.channel_accounts;
DROP POLICY IF EXISTS "channel_accounts_update_admin" ON public.channel_accounts;
DROP POLICY IF EXISTS "webhook_events_select_admin_only" ON public.channel_webhook_events;
DROP POLICY IF EXISTS "conv_participants_select_scoped" ON public.conversation_participants;
DROP POLICY IF EXISTS "conv_participants_insert_ops" ON public.conversation_participants;
DROP POLICY IF EXISTS "cand_comm_profiles_select_scoped" ON public.candidate_communication_profiles;
DROP POLICY IF EXISTS "cand_comm_profiles_insert_scoped" ON public.candidate_communication_profiles;
DROP POLICY IF EXISTS "cand_comm_profiles_update_scoped" ON public.candidate_communication_profiles;
DROP POLICY IF EXISTS "messages_select_scoped" ON public.messages;
DROP POLICY IF EXISTS "messages_insert_draft_or_internal_only" ON public.messages;
DROP POLICY IF EXISTS "msg_translations_select_scoped" ON public.message_translations;
DROP POLICY IF EXISTS "msg_translations_insert_ops" ON public.message_translations;
DROP POLICY IF EXISTS "conv_summaries_select_scoped" ON public.conversation_summaries;
DROP POLICY IF EXISTS "kb_docs_select_approved_or_admin" ON public.knowledge_documents;
DROP POLICY IF EXISTS "kb_docs_manage_admin" ON public.knowledge_documents;
DROP POLICY IF EXISTS "kb_chunks_select_approved_or_admin" ON public.knowledge_chunks;
DROP POLICY IF EXISTS "kb_chunks_manage_admin" ON public.knowledge_chunks;
DROP POLICY IF EXISTS "ai_tasks_select_scoped" ON public.ai_tasks;
DROP POLICY IF EXISTS "draft_revisions_select_scoped" ON public.ai_draft_revisions;
DROP POLICY IF EXISTS "delivery_logs_select_scoped" ON public.message_delivery_logs;

-- 9 v1.0 tables (27 policies)
DROP POLICY IF EXISTS "profiles_select_self_or_admin" ON public.profiles;
DROP POLICY IF EXISTS "profiles_manage_super_admin" ON public.profiles;
DROP POLICY IF EXISTS "profiles_update_admin_non_admin_staff" ON public.profiles;
DROP POLICY IF EXISTS "profiles_manage_admin_only" ON public.profiles;
DROP POLICY IF EXISTS "candidates_select_scoped" ON public.candidates;
DROP POLICY IF EXISTS "candidates_insert_ops" ON public.candidates;
DROP POLICY IF EXISTS "candidates_update_ops" ON public.candidates;
DROP POLICY IF EXISTS "candidates_delete_admin" ON public.candidates;
DROP POLICY IF EXISTS "job_orders_select_staff" ON public.job_orders;
DROP POLICY IF EXISTS "job_orders_manage_admin" ON public.job_orders;
DROP POLICY IF EXISTS "applications_select_scoped" ON public.applications;
DROP POLICY IF EXISTS "applications_write_ops" ON public.applications;
DROP POLICY IF EXISTS "applications_update_ops" ON public.applications;
DROP POLICY IF EXISTS "applications_delete_admin" ON public.applications;
DROP POLICY IF EXISTS "documents_select_ops" ON public.documents;
DROP POLICY IF EXISTS "documents_write_ops" ON public.documents;
DROP POLICY IF EXISTS "documents_update_ops" ON public.documents;
DROP POLICY IF EXISTS "documents_delete_admin" ON public.documents;
DROP POLICY IF EXISTS "conversations_select_ops" ON public.conversations;
DROP POLICY IF EXISTS "conversations_insert_ops" ON public.conversations;
DROP POLICY IF EXISTS "conversations_update_ops" ON public.conversations;
DROP POLICY IF EXISTS "activities_select_scoped" ON public.activities;
DROP POLICY IF EXISTS "activities_insert_ops" ON public.activities;
DROP POLICY IF EXISTS "approvals_select_ops" ON public.approvals;
DROP POLICY IF EXISTS "approvals_insert_ops" ON public.approvals;
DROP POLICY IF EXISTS "approvals_decide_staff" ON public.approvals;
DROP POLICY IF EXISTS "audit_logs_select_admin" ON public.audit_logs;
DROP POLICY IF EXISTS "audit_logs_insert_authenticated" ON public.audit_logs;
```

#### Step A3 — Dependency Check BEFORE Dropping the 15 New Functions (NO `CASCADE`)
Run this read-only query and verify **0 rows** are returned before executing Step A4. If any row is returned, **STOP** and resolve that dependent object explicitly.
```sql
SELECT
  p.proname AS target_function,
  d.classid::regclass AS dependent_catalog,
  d.objid AS dependent_oid,
  d.deptype
FROM pg_depend d
JOIN pg_proc p ON p.oid = d.refobjid
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'can_access_candidate',
    'canonicalize_draft_text',
    'compute_draft_content_sha256',
    'build_approved_content_snapshot',
    'protect_profile_role_assignment',
    'protect_candidate_sensitive_columns',
    'protect_audit_logs_append_only',
    'enforce_draft_revision_integrity',
    'enforce_approval_integrity',
    'invalidate_prior_approvals_on_new_revision',
    'enforce_delivery_approval_gate',
    'protect_delivery_log_immutability',
    'enforce_message_integrity',
    'enforce_participant_integrity',
    'protect_conversation_fk_immutability'
  )
  AND d.deptype IN ('n', 'a')
  AND d.objid <> p.oid;
```

#### Step A4 — Drop ONLY the 15 Functions Added by `0005` (Reverse Dependency Order, NO `CASCADE`) & Drop `chk_profiles_canonical_role`
> **DO NOT DROP** `public.current_user_role()` or `public.has_role(public.app_role[])` — both existed in `0002`.
```sql
DROP FUNCTION IF EXISTS public.protect_audit_logs_append_only();
DROP FUNCTION IF EXISTS public.protect_candidate_sensitive_columns();
DROP FUNCTION IF EXISTS public.protect_profile_role_assignment();
DROP FUNCTION IF EXISTS public.protect_conversation_fk_immutability();
DROP FUNCTION IF EXISTS public.enforce_participant_integrity();
DROP FUNCTION IF EXISTS public.enforce_message_integrity();
DROP FUNCTION IF EXISTS public.protect_delivery_log_immutability();
DROP FUNCTION IF EXISTS public.enforce_delivery_approval_gate();
DROP FUNCTION IF EXISTS public.invalidate_prior_approvals_on_new_revision();
DROP FUNCTION IF EXISTS public.enforce_approval_integrity();
DROP FUNCTION IF EXISTS public.enforce_draft_revision_integrity();
DROP FUNCTION IF EXISTS public.build_approved_content_snapshot(public.ai_draft_revisions);
DROP FUNCTION IF EXISTS public.compute_draft_content_sha256(TEXT, TEXT, TEXT, JSONB);
DROP FUNCTION IF EXISTS public.canonicalize_draft_text(TEXT);
DROP FUNCTION IF EXISTS public.can_access_candidate(UUID);

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS chk_profiles_canonical_role;
```

#### Step A5 — Restore Pre-`0005` Functions, v1.0 Policies, and Exact Pre-`0005` Privileges

> **Why we do NOT blindly re-run `0003_grants_for_roles.sql` when `0004` tables still exist:**  
> 1. `0003` runs `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;`, which would grant broad write privileges on the **13 unpolicied v2.0 tables** if `0004` has not been rolled back.  
> 2. `0005` ran `REVOKE ALL ON ALL TABLES/SEQUENCES IN SCHEMA public FROM anon;` and `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon;`. In v1.0 (`0002` + `0003`), `anon` had **zero** table policies and **zero** explicit table grants (`0003` granted `USAGE ON SCHEMA public` to `anon`, and `SELECT, INSERT, UPDATE, DELETE` only to `authenticated`, plus `ALL` to `service_role`).  
> Therefore, after re-running `202612080002_rls_and_rbac.sql` (which restores `current_user_role()`, `has_role()`, and all 25 v1.0 policies), execute the **exact privilege restoration script below** instead of raw `0003`:

```sql
-- 1. First, execute 202612080002_rls_and_rbac.sql in full (restores current_user_role(),
--    has_role(public.app_role[]), and all 25 v1.0 RLS policies on the 9 v1.0 tables).

-- 2. Restore exact schema privileges (matching 0003)
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- 3. Restore exact service_role privileges (matching 0003)
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- 4. Restore exact authenticated privileges scoped STRICTLY to the 9 v1.0 tables
--    (keeps all 13 v2.0 tables fail-closed with zero authenticated/anon grants)
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.profiles,
  public.candidates,
  public.job_orders,
  public.applications,
  public.documents,
  public.conversations,
  public.activities,
  public.approvals,
  public.audit_logs
TO authenticated;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- 5. Restore exact function EXECUTE privileges (matching 0003; anon/PUBLIC remain revoked)
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_role(public.app_role[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_role(public.app_role[]) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
```

### 1.3 Limitation on `profiles.role` After Reverting `0005`
- `0005` converted `profiles.role = 'manager'` → `'admin'` and `'doc_specialist'` → `'document_staff'`.
- Under restored `0002` policies, `'document_staff'` is **not** recognized by v1.0 policies (which check `'doc_specialist'`). After reverting `0005`, map `'document_staff'` back to `'doc_specialist'` if v1.0 code is still running:
  ```sql
  UPDATE public.profiles SET role = 'doc_specialist' WHERE role = 'document_staff';
  ```
- Any former `'manager'` rows cannot be distinguished from original `'admin'` rows without your pre-`0005` `profiles(id, role)` backup snapshot.

---

## 2. Scenario B: Revert Stage A Schema & Backfill (Migration 0004)

> **STRICT PRECONDITION:** Scenario B may ONLY be executed **after Scenario A** AND **only when ZERO v2.0 production activity exists**. If **any** preflight check in Section 2.1 fails, or if `migration_0004_completed_at_utc` was not recorded, **Scenario B is BLOCKED — use Scenario C instead.**

### 2.1 Comprehensive Preflight Gate (ALL Checks Must Return `0`)

Replace `:migration_completed_at` with the exact UTC timestamp recorded when `0004` finished (e.g., `'2026-12-08T15:00:00Z'::timestamptz`).

```sql
WITH params AS (
  SELECT TIMESTAMPTZ 'REPLACE_WITH_MIGRATION_0004_COMPLETED_AT_UTC' AS m_done
)
SELECT check_name, violation_count
FROM (
  -- A. All 13 new v2.0 tables: check new or modified rows
  SELECT '1_comm_channels_non_seed_or_modified' AS check_name, COUNT(*) AS violation_count
  FROM public.communication_channels
  WHERE code NOT IN ('website_chat','whatsapp','messenger','instagram','zalo_oa','telegram','line','email','phone','ai_copilot','internal')
     OR updated_at > created_at

  UNION ALL
  SELECT '2_channel_accounts_rows', COUNT(*) FROM public.channel_accounts

  UNION ALL
  SELECT '3_channel_webhook_events_rows', COUNT(*) FROM public.channel_webhook_events

  UNION ALL
  SELECT '4_conv_participants_non_backfill', COUNT(*)
  FROM public.conversation_participants cp
  LEFT JOIN public.conversations c ON c.id = cp.conversation_id
  WHERE cp.participant_type <> 'candidate'
     OR cp.external_user_id IS NOT NULL
     OR c.id IS NULL
     OR c.record_kind <> 'thread'
     OR COALESCE(c.metadata ->> 'provenance', '') <> 'v1_legacy_backfill'
     OR cp.joined_at IS DISTINCT FROM c.created_at

  UNION ALL
  SELECT '5_candidate_comm_profiles_rows', COUNT(*) FROM public.candidate_communication_profiles

  UNION ALL
  SELECT '6_knowledge_documents_rows', COUNT(*) FROM public.knowledge_documents

  UNION ALL
  SELECT '7_knowledge_chunks_rows', COUNT(*) FROM public.knowledge_chunks

  UNION ALL
  SELECT '8_messages_new_or_mutated', COUNT(*)
  FROM public.messages
  WHERE legacy_conversation_id IS NULL
     OR approved_revision_id IS NOT NULL
     OR external_message_id IS NOT NULL
     OR delivery_status NOT IN ('received', 'legacy_unverified')

  UNION ALL
  SELECT '9_message_translations_rows', COUNT(*) FROM public.message_translations

  UNION ALL
  SELECT '10_conversation_summaries_rows', COUNT(*) FROM public.conversation_summaries

  UNION ALL
  SELECT '11_ai_tasks_rows', COUNT(*) FROM public.ai_tasks

  UNION ALL
  SELECT '12_ai_draft_revisions_rows', COUNT(*) FROM public.ai_draft_revisions

  UNION ALL
  SELECT '13_message_delivery_logs_rows', COUNT(*) FROM public.message_delivery_logs

  -- B. approvals: check any v2.0 types, statuses, columns, or post-migration decisions
  UNION ALL
  SELECT '14_approvals_v2_data_or_post_migration_activity', COUNT(*)
  FROM public.approvals, params
  WHERE entity_type IN ('ai_draft', 'message', 'profile_update')
     OR approval_type IN ('outbound_reply', 'profile_update', 'followup_reminder')
     OR status::TEXT IN ('invalidated', 'expired')
     OR draft_revision_id IS NOT NULL
     OR content_sha256 IS NOT NULL
     OR approved_content_snapshot IS NOT NULL
     OR invalidated_at IS NOT NULL
     OR invalidation_reason IS NOT NULL
     OR expires_at IS NOT NULL
     OR created_at > params.m_done
     OR updated_at > params.m_done

  -- C. conversations: new threads, mutated backfill threads, or mutated legacy rows
  UNION ALL
  SELECT '15_conversations_non_backfill_threads', COUNT(*)
  FROM public.conversations
  WHERE record_kind = 'thread'
    AND COALESCE(metadata ->> 'provenance', '') <> 'v1_legacy_backfill'

  UNION ALL
  SELECT '16_conversations_mutated_backfill_threads', COUNT(*)
  FROM public.conversations, params
  WHERE record_kind = 'thread'
    AND metadata ->> 'provenance' = 'v1_legacy_backfill'
    AND (
      updated_at > params.m_done
      OR thread_status <> 'open'
      OR human_takeover_active = TRUE
      OR assigned_staff_id IS NOT NULL
      OR channel_account_id IS NOT NULL
      OR primary_language <> 'vi'
    )

  UNION ALL
  SELECT '17_conversations_legacy_rows_mutated_post_migration', COUNT(*)
  FROM public.conversations, params
  WHERE record_kind = 'legacy_message'
    AND updated_at > params.m_done
) checks
WHERE violation_count > 0;
```

> **GATE RULE:** Expected result is **0 rows**. If ANY row is returned, **ABORT Scenario B immediately** and execute **Scenario C (Forward Recovery)**.

### 2.2 Protection of Original v1.0 Schema (`0001` vs `0004` Direct Audit)

Verified directly against [202612080001_initial_schema.sql](file:///Users/tranquyet/Projects/recruitment-os/supabase/migrations/202612080001_initial_schema.sql):

| Table | Columns Confirmed Added ONLY by `0004` | Original v1.0 Columns (NEVER DROP) | Trigger Side-Effect Warning |
| :--- | :--- | :--- | :--- |
| `public.conversations` | `record_kind`, `channel_id`, `channel_account_id`, `thread_status`, `primary_language`, `human_takeover_active`, `assigned_staff_id`, `last_message_at`, `updated_at`, `migrated_to_thread_id`, `legacy_migrated_at` | `id`, `candidate_id`, `application_id`, `channel`, `external_thread_id`, `direction`, `sender_name`, `content`, `metadata`, `created_by`, `created_at` | `0001` did **not** have `conversations.updated_at`. However, if an out-of-band manual hotfix added `conversations.updated_at` prior to `0004`, **do NOT drop `updated_at`**; note that `0004` Section 10c triggered `trg_conversations_updated_at` and overwrote `updated_at = NOW()` on migrated legacy rows (recoverable only via backup/PITR). |
| `public.approvals` | `candidate_id`, `draft_revision_id`, `content_sha256`, `approved_content_snapshot`, `invalidated_at`, `invalidation_reason`, `expires_at` | `id`, `entity_type`, `entity_id`, `approval_type`, `status`, `requested_by`, `decided_by`, `request_notes`, `decision_notes`, `decided_at`, `created_at`, `updated_at` | `0001` **already had** `trg_approvals_updated_at`. When `0004` Section 8 backfilled `approvals.candidate_id`, `approvals.updated_at` on those rows was updated to `NOW()`. Dropping `candidate_id` does **not** restore prior `approvals.updated_at` timestamps; use pre-migration backup/PITR if exact historical `updated_at` is required. |

### 2.3 Step-by-Step SQL for Scenario B (Only After Preflight = 0 Violations)

```sql
-- Step B1: Drop all 13 v2.0 tables in strict reverse FK order (NO CASCADE)
DROP TABLE IF EXISTS public.message_delivery_logs;
DROP TABLE IF EXISTS public.channel_webhook_events;
DROP TABLE IF EXISTS public.conversation_summaries;
DROP TABLE IF EXISTS public.message_translations;

-- Remove FK columns on approvals & messages before dropping ai_draft_revisions
DROP INDEX IF EXISTS public.idx_approvals_pending_queue;
DROP INDEX IF EXISTS public.idx_approvals_entity_status;
DROP INDEX IF EXISTS public.idx_approvals_candidate_status;
DROP INDEX IF EXISTS public.idx_approvals_draft_hash;

ALTER TABLE public.approvals
  DROP COLUMN IF EXISTS candidate_id,
  DROP COLUMN IF EXISTS draft_revision_id,
  DROP COLUMN IF EXISTS content_sha256,
  DROP COLUMN IF EXISTS approved_content_snapshot,
  DROP COLUMN IF EXISTS invalidated_at,
  DROP COLUMN IF EXISTS invalidation_reason,
  DROP COLUMN IF EXISTS expires_at;

-- Restore original v1.0 CHECK constraints on public.approvals (verified safe by Preflight #14)
ALTER TABLE public.approvals DROP CONSTRAINT IF EXISTS approvals_entity_type_check;
ALTER TABLE public.approvals ADD CONSTRAINT approvals_entity_type_check CHECK (
  entity_type IN ('candidate', 'application', 'document', 'job_order')
);

ALTER TABLE public.approvals DROP CONSTRAINT IF EXISTS approvals_approval_type_check;
ALTER TABLE public.approvals ADD CONSTRAINT approvals_approval_type_check CHECK (
  approval_type IN ('rirekisho_release', 'employer_submission', 'naitei_offer', 'coe_submission', 'candidate_deletion', 'ai_override')
);

ALTER TABLE public.messages DROP COLUMN IF EXISTS approved_revision_id;
DROP TABLE IF EXISTS public.ai_draft_revisions;
DROP TABLE IF EXISTS public.ai_tasks;
DROP TABLE IF EXISTS public.messages;
DROP TABLE IF EXISTS public.knowledge_chunks;
DROP TABLE IF EXISTS public.knowledge_documents;
DROP TABLE IF EXISTS public.candidate_communication_profiles;
DROP TABLE IF EXISTS public.conversation_participants;

-- Step B2: Clear provenance pointers on legacy rows (drop trigger first so updated_at is not touched again)
DROP TRIGGER IF EXISTS trg_conversations_updated_at ON public.conversations;

UPDATE public.conversations
SET migrated_to_thread_id = NULL, legacy_migrated_at = NULL
WHERE record_kind = 'legacy_message';

-- Step B3: Delete ONLY provably untouched backfilled thread headers (strict proof predicates)
--          NEVER delete based on provenance alone!
DELETE FROM public.conversations t
WHERE t.record_kind = 'thread'
  AND t.metadata ->> 'provenance' = 'v1_legacy_backfill'
  AND t.thread_status = 'open'
  AND t.human_takeover_active = FALSE
  AND t.assigned_staff_id IS NULL
  AND t.channel_account_id IS NULL
  AND t.primary_language = 'vi'
  AND t.updated_at <= TIMESTAMPTZ 'REPLACE_WITH_MIGRATION_0004_COMPLETED_AT_UTC'
  AND NOT EXISTS (
    SELECT 1 FROM public.conversations child
    WHERE child.migrated_to_thread_id = t.id
  );

-- Verify 0 thread rows remain before dropping v2.0 columns (STOP if count > 0!)
SELECT COUNT(*) AS remaining_thread_rows
FROM public.conversations
WHERE record_kind = 'thread';

-- Step B4: Drop v2.0 indexes and columns confirmed added ONLY by 0004
--          (If conversations.updated_at existed pre-0004 via manual hotfix, REMOVE updated_at from DROP list!)
DROP INDEX IF EXISTS public.uq_conversations_thread_group;
DROP INDEX IF EXISTS public.idx_conversations_assigned_staff;
DROP INDEX IF EXISTS public.idx_conversations_thread_lookup;
DROP INDEX IF EXISTS public.idx_conversations_record_kind;

ALTER TABLE public.conversations
  DROP COLUMN IF EXISTS record_kind,
  DROP COLUMN IF EXISTS channel_id,
  DROP COLUMN IF EXISTS channel_account_id,
  DROP COLUMN IF EXISTS thread_status,
  DROP COLUMN IF EXISTS primary_language,
  DROP COLUMN IF EXISTS human_takeover_active,
  DROP COLUMN IF EXISTS assigned_staff_id,
  DROP COLUMN IF EXISTS last_message_at,
  DROP COLUMN IF EXISTS updated_at,
  DROP COLUMN IF EXISTS migrated_to_thread_id,
  DROP COLUMN IF EXISTS legacy_migrated_at;

DROP TABLE IF EXISTS public.channel_accounts;
DROP TABLE IF EXISTS public.communication_channels;

NOTIFY pgrst, 'reload schema';
```

> **PostgreSQL Enum Note:** PostgreSQL does not support `ALTER TYPE ... DROP VALUE`. Unused enum values (`'super_admin'`, `'consultant'`, `'document_staff'`, `'invalidated'`, `'expired'`) remaining in `public.app_role` and `public.approval_status` are harmless.

### 2.4 Post-Rollback Row-Count Verification
Re-run the row-count baseline query from Section 0.1 for the 9 v1.0 tables and confirm exact equality with pre-rollback counts (except `conversations`, which must match the pre-`0004` legacy message count).

---

## 3. Scenario C: Forward Recovery (Mandatory Once Production v2.0 Writes Exist)

Once **any** v2.0 data has been written (or preflight detects post-migration activity), **never drop tables or delete threads**. Follow this sequence:

1. **Application Rollback Assessment (Vercel):**
   - If the incident is caused by a Next.js / API regression, promote the previous known-good Vercel deployment.
   - **Compatibility Check:** Verify the older code works with the current v2.0 schema & RLS (specifically: `VIEWER` no longer reads `candidates`/`applications`/`activities`, `ai_draft_revisions` requires `service_role` insert, and `profiles.role` uses `'document_staff'` instead of `'doc_specialist'`).
   - **Security Warning:** Rolling back Vercel code does **NOT** revert database RLS policies, triggers, or grants. Never assume an app rollback fixes a database security defect.
2. **Additive Hotfix Migration (`0006_hotfix_<incident>.sql`):**
   - Write a targeted, non-destructive forward migration to fix the specific policy, trigger, constraint, or grant issue.
   - Review the hotfix SQL against Approval-First and 6-role RBAC invariants before execution.
3. **Post-Hotfix Security Verification:**
   - Re-run all 5 validation queries in [MIGRATION_0005_REVIEW.md](file:///Users/tranquyet/Projects/recruitment-os/docs/MIGRATION_0005_REVIEW.md#L73-L120) to verify:
     - RLS enabled on 22/22 tables
     - All 8 Approval-First & integrity triggers active
     - Exact 6-role alignment and zero legacy roles
     - Zero `anon` grants and zero unauthorized `authenticated` write grants
     - Delivery Gate & SHA-256 verification intact
4. **Point-in-Time Recovery (PITR) — Last Resort Only:**
   - Use PITR **only** for catastrophic data corruption or accidental destructive mutation that cannot be forward-fixed.
   - **Required PITR Governance:**
     1. Define exact target recovery timestamp (`T_target`) strictly before the corrupting event.
     2. Quantify the **data-loss window** (`[T_target, T_now]`): list all candidate intakes, messages, approvals, and deliveries in that window that will be lost or require replay from n8n/webhook logs.
     3. Restore to an **isolated Supabase branch/project first** (never overwrite production blind).
     4. Verify row counts, RLS, triggers, and latest valid records on the restored instance before cutover.
