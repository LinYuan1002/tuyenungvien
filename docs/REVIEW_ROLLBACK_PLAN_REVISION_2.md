# Review Report — Migration Rollback Plan Revision 2

> **Date:** 2026-12-08  
> **Reviewed Document:** [docs/MIGRATION_ROLLBACK_PLAN.md](file:///Users/tranquyet/Projects/recruitment-os/docs/MIGRATION_ROLLBACK_PLAN.md)  
> **Baseline SQL Audited (Read-Only):** `0001_initial_schema.sql`, `0002_rls_and_rbac.sql`, `0003_grants_for_roles.sql`, `0004_schema_expansion.sql`, `0005_security_rls_grants.sql`  
> **Execution Status:** **NO SQL executed**, no Supabase connection made, no migrations modified.

---

## 1. Issues Identified & Fixes Applied

| # | Area | Old Issue in Previous Rollback Plan | Fix Applied in Revision 2 | Target Section in `MIGRATION_ROLLBACK_PLAN.md` |
| :-: | :--- | :--- | :--- | :--- |
| **1** | **Scenario A — Missing Function Inventory & Dependency Check** | Did not distinguish the 2 pre-existing `0002` functions (`current_user_role()`, `has_role()`) from the 12 new `0005` functions, and lacked a `pg_depend` verification query before `DROP FUNCTION`. | Added full inventory table (8 triggers, 12 new functions, 2 pre-existing functions restored via `CREATE OR REPLACE` from `0002`, 50 policies, 1 constraint). Added Step A3 `pg_depend` check requiring 0 dependent objects before Step A4 drops the 12 new functions (zero `CASCADE`). | Section 1.1 & Steps A1–A4 |
| **2** | **Scenario A — Overly Broad Grant Restoration via `0003`** | Instructed operators to re-run `202612080003_grants_for_roles.sql` directly. Because `0003` executes `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated`, running it while `0004` tables still exist would grant broad table privileges on the 13 unpolicied v2.0 tables. Also did not document `0005`'s `REVOKE ALL ... FROM anon` and function `EXECUTE` revocations. | Replaced raw `0003` re-run with explicit Step A5 privilege restoration SQL: restores schema `USAGE`, `service_role` full privileges, `authenticated` privileges strictly scoped to the **9 v1.0 tables only** (keeping the 13 v2.0 tables fail-closed), sequence privileges, and exact `EXECUTE` privileges on `current_user_role()` & `has_role(public.app_role[])` (`PUBLIC`/`anon` remain revoked). | Step A5 |
| **3** | **Scenario A — Irreversible `profiles.role` Mapping Under-Documented** | Only mentioned `document_staff` briefly; did not explain that `manager -> admin` cannot be distinguished without a pre-`0005` snapshot or provide exact `document_staff -> doc_specialist` restoration SQL for v1.0 `0002` compatibility. | Added Section 1.3 detailing the exact `profiles.role` recovery boundary and providing the `document_staff -> doc_specialist` restoration statement when reverting to `0002`. | Section 1.3 |
| **4** | **Scenario B — Insufficient 3-Table Preflight** | Only checked 3 counts (`messages WHERE legacy_conversation_id IS NULL`, `ai_draft_revisions`, `message_delivery_logs`), completely missing the other 10 new tables, mutated backfilled rows, `approvals` v2.0 activity, and mutated `conversations` threads/legacy rows. | Replaced with a **17-check comprehensive preflight query** covering all 13 new tables (new or modified rows), `approvals` (v2.0 types/statuses/columns & post-migration timestamps), and `conversations` (non-backfill threads, mutated backfill threads, and mutated legacy rows). Hard STOP rule blocks Scenario B if any check > 0 or if `migration_0004_completed_at_utc` was not recorded. | Section 2.1 |
| **5** | **Scenario B — v1.0 Schema Protection & `updated_at` Side Effects** | Dropped `conversations.updated_at`, `approvals.candidate_id`, and other columns without auditing `0001`, missed dropping `trg_conversations_updated_at` and v2.0 indexes, and did not restore v1.0 `approvals` CHECK constraints. | Audited `0001` vs `0004` directly: confirmed `conversations.updated_at` and `approvals.candidate_id` did **not** exist in `0001`. Documented two critical trigger side effects (`trg_conversations_updated_at` on `conversations` if added out-of-band, and pre-existing `trg_approvals_updated_at` overwriting `approvals.updated_at` during `0004` Section 8 backfill). Added explicit drops for `trg_conversations_updated_at`, all 8 v2.0 indexes on `conversations`/`approvals`, and restoration of v1.0 `approvals` CHECK constraints. | Sections 2.2 & 2.3 (Steps B1–B4) |
| **6** | **Scenario B — Unsafe Thread Deletion by Provenance Alone** | Deleted threads solely on `record_kind = 'thread' AND metadata ->> 'provenance' = 'v1_legacy_backfill'`, risking loss of backfilled threads that later received v2.0 activity. | Added strict proof predicates in both Preflight (#15–#16) and Step B3 `DELETE` (`thread_status = 'open'`, `human_takeover_active = FALSE`, `assigned_staff_id IS NULL`, `channel_account_id IS NULL`, `primary_language = 'vi'`, `updated_at <= :migration_completed_at`, and `NOT EXISTS` dependent legacy pointer) + mandatory `remaining_thread_rows = 0` check before dropping columns. | Section 2.1 (#15–#16) & Step B3 |
| **7** | **Scenario C — Thin Forward-Recovery & PITR Procedure** | Only had a 3-bullet summary without code/schema compatibility warnings, post-hotfix security verification, or PITR RPO/data-loss governance. | Expanded Scenario C with Vercel compatibility check, explicit warning that app rollback does not revert DB security, additive hotfix workflow, 5-point post-hotfix security verification, and staged PITR governance (target timestamp, data-loss window, isolated branch restore before cutover). | Section 3 |
| **8** | **Backup & Verification Governance Missing** | Only had a 1-line note about exporting backups. | Added Section 0 with full backup verification checklist, staging restore recommendation, metadata recording fields, 22-table pre/post row-count baseline query, and 5 explicit hard STOP conditions. | Sections 0.1, 0.2 & 2.4 |

---

## 2. Unverified Assumptions (Must Be Verified Against Live Supabase Before Any Execution)

1. **Out-of-Band Manual Schema Changes:** Our audit verified `0001`–`0003` from repository files, but cannot inspect live production Supabase (per Strict Safety). Before running Scenario B, the operator must confirm via `information_schema.columns` / pre-migration schema dump that no manual hotfix added `conversations.updated_at` or `approvals.candidate_id` prior to `0004`.
2. **Pre-`0005` Supabase Default `anon` / `PUBLIC` Grants:** `0003` did not grant table privileges to `anon`, and `0002` had zero `anon` RLS policies. If Supabase dashboard default privileges ever granted `anon` table/sequence access outside migrations, Scenario A intentionally keeps `anon` revoked (fail-closed) rather than restoring permissive defaults.
3. **Exact `migration_0004_completed_at_utc` Timestamp:** Scenario B preflight relies on the operator recording the exact UTC completion timestamp when `0004` is applied. If that timestamp is not captured during deployment, Scenario B **must be treated as BLOCKED**.
4. **Live `profiles.role` Distribution:** Without querying production, we do not know whether any live `profiles` rows currently hold `'manager'` or `'doc_specialist'`. Capture `SELECT id, email, role FROM public.profiles;` before running `0005`.

---

## 3. Operations That MUST NEVER Be Executed Automatically

1. **NEVER** execute `DROP TABLE`, `ALTER TABLE ... DROP COLUMN`, `DELETE FROM public.conversations`, or any Scenario A/B SQL automatically or without explicit human sign-off.
2. **NEVER** use `DROP ... CASCADE` to bypass PostgreSQL dependency errors on functions, tables, or constraints.
3. **NEVER** run Scenario B (destructive rollback) if any of the 17 preflight checks returns `> 0` or if `migration_0004_completed_at_utc` is unavailable.
4. **NEVER** overwrite production with Supabase PITR directly without first restoring and verifying on an isolated staging/branch instance and signing off on the data-loss window.
5. **NEVER** assume rolling back a Vercel deployment restores database RLS, triggers, or grants.
