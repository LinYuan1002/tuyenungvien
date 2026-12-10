# Migration 0004 Review — Schema Expansion & Safe Conversations Backfill (Security Revision 2)

> **File:** [supabase/migrations/202612080004_schema_expansion.sql](file:///Users/tranquyet/Projects/recruitment-os/supabase/migrations/202612080004_schema_expansion.sql)  
> **Status (updated 2026-12-10):** The production catalog contains the expected 0004 schema objects and migration history records `202612080004` as applied after read-only checks. Migration `202612100009_backfill_legacy_conversations.sql` subsequently completed the 7 legacy rows created on 2026-12-09, preserving the source rows and marking outbound history `legacy_unverified`. This confirms observed database state, not statement-by-statement execution of this exact file. See [the migration history recovery report](SUPABASE_MIGRATION_HISTORY_RECOVERY.md).

---

## 1. Preconditions

1. Migrations `0001_initial_schema.sql`, `0002_rls_and_rbac.sql`, and `0003_grants_for_roles.sql` must already be applied (`pgcrypto` extension is enabled by `0001`).
2. **PostgreSQL Transaction Requirement:** Section 1 (`ALTER TYPE ... ADD VALUE IF NOT EXISTS`) MUST run outside an explicit `BEGIN; ... COMMIT;` block (standard Supabase SQL Editor auto-commits each statement). Newly added enum values (`super_admin`, `consultant`, `document_staff`, `invalidated`, `expired`) are **never** referenced inside `0004` to avoid PostgreSQL error `55P04`; they are consumed only in `0005` after commit.
3. Take a Supabase point-in-time snapshot or SQL dump before running in production.

---

## 2. Operation-by-Operation Explanation

| Section | Operation | Purpose & Safety (Revision 2 Updates) |
| :---: | :--- | :--- |
| **1** | `ALTER TYPE public.app_role` & `public.approval_status` | Safely appends `'super_admin'`, `'consultant'`, `'document_staff'` (completing the exact 6 canonical roles aligned with `src/lib/auth/roles.ts`), plus `'invalidated'`, `'expired'`. |
| **2** | Create `communication_channels` & `channel_accounts` | Seeds 11 official/legacy channels covering 100% of v2.0 channels (`website_chat`, `whatsapp`, `messenger`, `instagram`, `zalo_oa`, `telegram`) and all 7 v1.0 legacy channels (`internal`, `zalo -> zalo_oa`, `line -> line`, `facebook -> messenger`, `email -> email`, `phone -> phone`, `ai_copilot -> ai_copilot`). `channel_accounts` stores ONLY `credential_env_ref` and enforces `official_api_only = TRUE`. |
| **3** | Additive `ALTER TABLE public.conversations` (Stage A) | Preserves all legacy columns (`direction`, `content`, `channel` CHECK) untouched. Adds `record_kind ('legacy_message' \| 'thread')`, `channel_id`, `channel_account_id`, `thread_status`, `primary_language`, `human_takeover_active`, `assigned_staff_id`, `migrated_to_thread_id`, `legacy_migrated_at`, and `uq_conversations_thread_group`. |
| **4** | Create `conversation_participants` & `candidate_communication_profiles` | Enforces strict mutual exclusivity on `chk_participant_ref` (`candidate` has only `candidate_id`; `staff` has only `profile_id`; `system` has neither). |
| **5** | Create `knowledge_documents` & `knowledge_chunks` | Stores approved-only recruitment knowledge with generated `tsvector` GIN full-text index (`simple` config for multilingual `id`/`vi`/`ja`). |
| **6** | Create `messages` & `message_translations` | Immutable original message log (`legacy_conversation_id UNIQUE` prevents duplicate backfill). Adds `'legacy_unverified'` to `delivery_status` CHECK so historical messages are never falsely marked `'delivered'`. |
| **7** | Create `ai_tasks`, `conversation_summaries`, `ai_draft_revisions` | Enforces strict lowercase 64-hex SHA-256 regex (`^[0-9a-f]{64}$`), root/child version constraint (`chk_draft_revision_root_or_child`), and lineage-safe unique indexes (`uq_draft_revisions_trigger_version`, `uq_draft_revisions_parent_child`) + `messages.approved_revision_id ON DELETE RESTRICT`. |
| **8** | Extend `public.approvals` | Adds `candidate_id` (idempotently backfilled from `candidate`/`application`/`document`), expands `entity_type` & `approval_type`, adds `draft_revision_id`, strict 64-hex `content_sha256`, `approved_content_snapshot`, `invalidated_at`, `invalidation_reason`, `expires_at`, and lookup indexes. |
| **9** | Create `channel_webhook_events` & `message_delivery_logs` | Enforces webhook idempotency (`UNIQUE (channel_code, external_event_id)`), strict 64-hex SHA-256 checks, and `ON DELETE RESTRICT` on `message_id`, `approval_id`, `draft_revision_id`. |
| **10** | Stage A Idempotent Backfill | Groups legacy `conversations` (`candidate_id IS NOT NULL`) by `(candidate_id, channel, COALESCE(external_thread_id, 'default'))`; maps all 7 v1.0 channels deterministically and flags any unknown channel with `channel_id = NULL` + `metadata.channel_mapping_status = 'needs_review'`; marks legacy outbound/system rows `delivery_status = 'legacy_unverified'` (never `'delivered'`); preserves `ai_copilot` outbound `sender_type = 'ai_draft'`; records provenance and seeds `conversation_participants`. |

---

## 3. Foreign Key Deletion Behavior Audit

- **`ON DELETE RESTRICT` (Audit & Approval Integrity):**
  - `messages.approved_revision_id` → `ai_draft_revisions(id)`
  - `approvals.draft_revision_id` → `ai_draft_revisions(id)`
  - `ai_draft_revisions.parent_revision_id` → `ai_draft_revisions(id)`
  - `message_delivery_logs.message_id` → `messages(id)`
  - `message_delivery_logs.approval_id` → `approvals(id)`
  - `message_delivery_logs.draft_revision_id` → `ai_draft_revisions(id)`
  - `channel_accounts.channel_id` → `communication_channels(id)`
- **`ON DELETE CASCADE` (Candidate Lifecycle):**
  - `messages`, `message_translations`, `conversation_summaries`, `candidate_communication_profiles`, `ai_draft_revisions`, `ai_tasks` cascade cleanly unless locked by a delivered `RESTRICT` record (which requires PII anonymization instead of hard delete).
- **`ON DELETE SET NULL` (Staff Offboarding):**
  - All `created_by` / `assigned_staff_id` / `approved_by` references to `profiles(id)` set null.

---

## 4. Expected Row Counts & Post-Migration Validation Queries

Run these read-only queries immediately after applying `0004`:

```sql
-- 1. Verify all 13 new tables exist (expected: 13 rows)
SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'public'
  AND table_name IN (
    'communication_channels', 'channel_accounts', 'conversation_participants',
    'candidate_communication_profiles', 'knowledge_documents', 'knowledge_chunks',
    'messages', 'message_translations', 'ai_tasks', 'conversation_summaries',
    'ai_draft_revisions', 'channel_webhook_events', 'message_delivery_logs'
  )
ORDER BY table_name;

-- 2. Verify seeded channels (expected: 11 rows)
SELECT code, is_enabled, official_api_only
FROM public.communication_channels
ORDER BY code;

-- 3. Verify lossless backfill count & zero fabricated 'delivered' status on legacy rows
SELECT
  (SELECT COUNT(*) FROM public.conversations WHERE record_kind = 'legacy_message' AND candidate_id IS NOT NULL) AS legacy_mappable_rows,
  (SELECT COUNT(*) FROM public.messages WHERE legacy_conversation_id IS NOT NULL) AS backfilled_messages,
  (SELECT COUNT(*) FROM public.messages WHERE legacy_conversation_id IS NOT NULL AND delivery_status = 'delivered') AS invalid_legacy_delivered_count,
  (SELECT COUNT(*) FROM public.conversations WHERE record_kind = 'thread') AS created_threads;

-- 4. Report UNMAPPED legacy rows (candidate_id IS NULL) for manual review
SELECT id, channel, direction, sender_name, LEFT(content, 80) AS preview, created_at
FROM public.conversations
WHERE record_kind = 'legacy_message'
  AND (candidate_id IS NULL OR migrated_to_thread_id IS NULL);

-- 5. Report any threads with UNKNOWN/UNMAPPED channels needing manual review (expected: 0 rows)
SELECT id, candidate_id, channel, channel_id, metadata ->> 'channel_mapping_status' AS mapping_status, created_at
FROM public.conversations
WHERE record_kind = 'thread'
  AND (channel_id IS NULL OR metadata ->> 'channel_mapping_status' = 'needs_review');
```

---

## 5. Risks & Mitigations

| Risk | Mitigation |
| :--- | :--- |
| **PostgreSQL `55P04` enum error** | Enum `ADD VALUE` statements run in `0004` and are never referenced until `0005`. |
| **Duplicate backfill if `0004` is re-run** | Prevented by `uq_conversations_thread_group` partial unique index and `messages.legacy_conversation_id UNIQUE` + `ON CONFLICT DO NOTHING`. |
| **False delivery proof on legacy outbound rows** | Legacy outbound/system rows are marked `delivery_status = 'legacy_unverified'` (never `'delivered'`). |
| **Unknown legacy channel silently collapsed** | All 7 v1.0 channels have explicit 1:1 mappings; unrecognized values receive `channel_id = NULL` and `channel_mapping_status = 'needs_review'` for review via Validation Query #5. |
| **Breaking v1.0 code during transition** | Legacy `direction`, `content`, and `channel` CHECK constraints remain intact until Stage B (`0006`, after v2.0 code cutover). |
