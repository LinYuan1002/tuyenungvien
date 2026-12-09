# Database Design — Recruitment OS v2.0

> **Version:** 2.0.0  
> **Database:** Supabase PostgreSQL (RLS Enabled on All Tables)  
> **Rule:** Non-destructive additive evolution. Preserve all 9 existing v1.0 tables and live data.

---

## 1. Existing Schema Audit & Migration Conflict Analysis

Inspection of `supabase/migrations/202612080001_initial_schema.sql`, `0002_rls_and_rbac.sql`, and `0003_grants_for_roles.sql` confirmed **9 existing tables** currently live in Supabase:
`profiles`, `candidates`, `job_orders`, `applications`, `documents`, `conversations`, `activities`, `approvals`, `audit_logs`.

### Identified Conflicts & Safe Resolution Strategy

| # | Conflict Area | Current v1.0 State | v2.0 Requirement | Non-Destructive Resolution (Migration `0004`) |
| :-: | :--- | :--- | :--- | :--- |
| **C1** | `conversations` granularity | Currently **message-level** (`direction`, `sender_name`, `content` per row) | Must be **thread/session-level** parent of `messages`, `conversation_participants`, `conversation_summaries` | **Do NOT drop `conversations`.** Add thread columns (`channel_id`, `channel_account_id`, `thread_status`, `primary_language`, `human_takeover_active`, `assigned_staff_id`, `last_message_at`, `updated_at`), make legacy `direction`/`content` nullable, and backfill existing v1.0 rows into `messages` with a parent thread record. |
| **C2** | `conversations.channel` CHECK | Restricted to `('internal', 'zalo', 'line', 'facebook', 'email', 'phone', 'ai_copilot')` | Needs `'website_chat'`, `'whatsapp'`, `'messenger'`, `'instagram'`, `'zalo_oa'`, `'telegram'` | Drop legacy text CHECK and reference normalized `communication_channels(code)` while keeping existing channel strings mapped cleanly. |
| **C3** | `approvals` constraints & version binding | `entity_type` lacks `'ai_draft'` / `'profile_update'`; `approval_type` lacks `'outbound_reply'` / `'profile_update'`; `approval_status` lacks `'invalidated'` / `'expired'`; no hash columns | Approval must bind to exact `ai_draft_revisions` version (`content_sha256`) and auto-invalidate on edit | `ALTER TYPE public.approval_status ADD VALUE IF NOT EXISTS 'invalidated'`, `'expired'`; expand CHECK constraints; add `draft_revision_id`, `content_sha256`, `approved_content_snapshot`, `invalidated_at`, `invalidation_reason`. |
| **C4** | PostgreSQL `GRANT` privileges | Supabase SQL Editor tables require explicit `GRANT` to `service_role` & `authenticated` (learned in `0003`) | All 13 new tables must be accessible to `service_role` and RLS-governed `authenticated` roles | Include explicit `GRANT` statements in Migration `0005_v2_rls_and_grants.sql` + `NOTIFY pgrst, 'reload schema'`. |

---

## 2. Entity-Relationship Diagram (22 Tables: 9 Existing + 13 New)

```mermaid
erDiagram
    profiles ||--o{ candidates : assigns
    profiles ||--o{ approvals : decides
    candidates ||--o{ applications : submits
    job_orders ||--o{ applications : receives
    candidates ||--o{ documents : owns
    candidates ||--o| candidate_communication_profiles : has
    candidates ||--o{ conversations : participates_in

    communication_channels ||--o{ channel_accounts : configures
    channel_accounts ||--o{ conversations : hosts
    channel_accounts ||--o{ channel_webhook_events : receives

    conversations ||--o{ conversation_participants : includes
    conversations ||--o{ messages : contains
    conversations ||--o{ conversation_summaries : summarized_by

    messages ||--o{ message_translations : translated_into
    messages ||--o{ ai_tasks : triggers
    messages ||--o{ message_delivery_logs : delivered_via

    ai_tasks ||--o{ ai_draft_revisions : produces
    ai_draft_revisions ||--o{ approvals : bound_to
    approvals ||--o{ message_delivery_logs : authorizes

    knowledge_documents ||--o{ knowledge_chunks : splits_into
    candidates ||--o{ activities : logs
    profiles ||--o{ audit_logs : records
```

---

## 3. Specification of the 13 New Tables

### 3.1. Omnichannel & Conversation Tables

1. **`communication_channels`** *(Channel registry — config-driven)*
   - `id UUID PK`, `code TEXT UNIQUE NOT NULL` (`website_chat`, `whatsapp`, `messenger`, `instagram`, `zalo_oa`, `telegram`), `display_name TEXT NOT NULL`, `is_enabled BOOLEAN DEFAULT FALSE`, `official_api_only BOOLEAN DEFAULT TRUE`, `config_schema JSONB`, `created_at TIMESTAMPTZ`.
2. **`channel_accounts`** *(Official connected accounts — never stores raw secrets in DB; stores secret ref/env key name)*
   - `id UUID PK`, `channel_id UUID FK -> communication_channels(id)`, `account_name TEXT NOT NULL`, `external_account_id TEXT NOT NULL`, `credential_env_ref TEXT NOT NULL`, `webhook_verify_ref TEXT`, `status TEXT CHECK ('active','paused','disconnected')`, `metadata JSONB`, `UNIQUE(channel_id, external_account_id)`.
3. **`conversation_participants`** *(Who is in a thread)*
   - `id UUID PK`, `conversation_id UUID FK -> conversations(id) ON DELETE CASCADE`, `participant_type TEXT CHECK ('candidate','staff','system')`, `candidate_id UUID FK -> candidates(id)`, `profile_id UUID FK -> profiles(id)`, `external_user_id TEXT`, `joined_at TIMESTAMPTZ`, `UNIQUE(conversation_id, participant_type, COALESCE(candidate_id, profile_id))`.
4. **`messages`** *(Canonical message log — original content is immutable)*
   - `id UUID PK`, `conversation_id UUID FK -> conversations(id) ON DELETE CASCADE`, `candidate_id UUID FK -> candidates(id) ON DELETE CASCADE`, `direction TEXT CHECK ('inbound','outbound','system')`, `sender_type TEXT CHECK ('candidate','staff','ai_draft','system')`, `sender_profile_id UUID FK -> profiles(id)`, `external_message_id TEXT`, `original_content TEXT NOT NULL`, `original_language TEXT NOT NULL`, `content_type TEXT DEFAULT 'text'`, `approved_revision_id UUID FK -> ai_draft_revisions(id)`, `delivery_status TEXT CHECK ('received','draft','pending_approval','approved','queued','sent','delivered','failed')`, `metadata JSONB`, `created_at TIMESTAMPTZ`.
   - **Unique constraint:** `UNIQUE (conversation_id, external_message_id) WHERE external_message_id IS NOT NULL` (prevents duplicate inbound messages).
   - **Indexes:** `(conversation_id, created_at ASC)`, `(candidate_id, created_at DESC)`, `(delivery_status)`.
5. **`message_translations`** *(Immutable translation history preserving original)*
   - `id UUID PK`, `message_id UUID FK -> messages(id) ON DELETE CASCADE`, `source_language TEXT NOT NULL`, `target_language TEXT NOT NULL`, `translated_content TEXT NOT NULL`, `translator_type TEXT CHECK ('ai','human')`, `model_used TEXT`, `glossary_applied JSONB`, `quality_status TEXT CHECK ('unreviewed','verified','corrected')`, `created_by UUID FK -> profiles(id)`, `created_at TIMESTAMPTZ`.
   - **Index:** `(message_id, target_language, created_at DESC)`.
6. **`conversation_summaries`** *(Rolling AI/staff summaries)*
   - `id UUID PK`, `conversation_id UUID FK -> conversations(id) ON DELETE CASCADE`, `summary_vi TEXT NOT NULL`, `summary_candidate_lang TEXT`, `key_facts_json JSONB`, `last_message_id UUID FK -> messages(id)`, `ai_task_id UUID FK -> ai_tasks(id)`, `created_at TIMESTAMPTZ`.
7. **`candidate_communication_profiles`** *(Per-candidate language & channel preferences)*
   - `id UUID PK`, `candidate_id UUID UNIQUE FK -> candidates(id) ON DELETE CASCADE`, `preferred_language TEXT NOT NULL DEFAULT 'vi'`, `detected_languages TEXT[] DEFAULT '{}'`, `preferred_channel_code TEXT`, `opt_in_status TEXT CHECK ('opted_in','opted_out','pending') DEFAULT 'opted_in'`, `quiet_hours_tz TEXT DEFAULT 'Asia/Tokyo'`, `updated_at TIMESTAMPTZ`.

### 3.2. Approved Knowledge Base Tables

8. **`knowledge_documents`** *(Approved recruitment knowledge — source of truth)*
   - `id UUID PK`, `doc_code TEXT UNIQUE NOT NULL`, `title TEXT NOT NULL`, `category TEXT NOT NULL`, `tokutei_sector TEXT`, `language_code TEXT NOT NULL DEFAULT 'vi'`, `status TEXT CHECK ('draft','in_review','approved','archived') DEFAULT 'draft'`, `version INTEGER NOT NULL DEFAULT 1`, `approved_by UUID FK -> profiles(id)`, `approved_at TIMESTAMPTZ`, `effective_from DATE`, `effective_until DATE`, `created_at TIMESTAMPTZ`, `updated_at TIMESTAMPTZ`.
9. **`knowledge_chunks`** *(Retrievable text segments + optional embeddings)*
   - `id UUID PK`, `document_id UUID FK -> knowledge_documents(id) ON DELETE CASCADE`, `chunk_index INTEGER NOT NULL`, `content TEXT NOT NULL`, `token_count INTEGER`, `search_vector TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED`, `metadata JSONB`, `UNIQUE(document_id, chunk_index)`.
   - **Indexes:** GIN index on `search_vector`, B-tree on `(document_id)`. *(Ready for `vector(768)` column with HNSW index when `pgvector` semantic search is enabled.)*

### 3.3. AI Execution, Versioned Drafts & Delivery Reliability Tables

10. **`ai_tasks`** *(Audit & cost ledger for every Gemini invocation)*
    - `id UUID PK`, `task_type TEXT CHECK ('translate','consult','screen','summarize','followup','risk_check')`, `conversation_id UUID FK -> conversations(id)`, `message_id UUID FK -> messages(id)`, `candidate_id UUID FK -> candidates(id)`, `model TEXT NOT NULL`, `prompt_version TEXT NOT NULL`, `status TEXT CHECK ('queued','running','completed','failed')`, `input_tokens INTEGER`, `output_tokens INTEGER`, `latency_ms INTEGER`, `risk_level TEXT`, `output_json JSONB`, `error_code TEXT`, `created_at TIMESTAMPTZ`.
11. **`ai_draft_revisions`** *(Immutable versioned reply drafts & profile update suggestions)*
    - `id UUID PK`, `conversation_id UUID FK -> conversations(id) ON DELETE CASCADE`, `candidate_id UUID FK -> candidates(id) ON DELETE CASCADE`, `trigger_message_id UUID FK -> messages(id)`, `ai_task_id UUID FK -> ai_tasks(id)`, `draft_kind TEXT CHECK ('outbound_reply','profile_update','followup_reminder')`, `version_number INTEGER NOT NULL`, `parent_revision_id UUID FK -> ai_draft_revisions(id)`, `target_language TEXT NOT NULL`, `draft_content TEXT NOT NULL`, `staff_translation_vi TEXT NOT NULL`, `suggested_payload JSONB`, `content_sha256 TEXT NOT NULL`, `risk_level TEXT CHECK ('low','medium','high','blocked') NOT NULL`, `risk_flags JSONB DEFAULT '[]'::jsonb`, `kb_chunk_ids UUID[] DEFAULT '{}'`, `created_by_type TEXT CHECK ('ai','staff')`, `created_by_profile_id UUID FK -> profiles(id)`, `created_at TIMESTAMPTZ`.
    - **Unique constraint:** `UNIQUE (conversation_id, trigger_message_id, draft_kind, version_number)`.
    - **Index:** `(candidate_id, created_at DESC)`, `(content_sha256)`.
12. **`channel_webhook_events`** *(Strict webhook idempotency & replay defense)*
    - `id UUID PK`, `channel_code TEXT NOT NULL`, `channel_account_id UUID FK -> channel_accounts(id)`, `external_event_id TEXT NOT NULL`, `signature_valid BOOLEAN NOT NULL`, `payload_sha256 TEXT NOT NULL`, `raw_payload JSONB NOT NULL`, `processing_status TEXT CHECK ('received','processed','duplicate','failed')`, `error_message TEXT`, `received_at TIMESTAMPTZ DEFAULT NOW()`, `processed_at TIMESTAMPTZ`.
    - **Unique constraint:** `UNIQUE (channel_code, external_event_id)`.
13. **`message_delivery_logs`** *(Outbound delivery proof & retry tracking)*
    - `id UUID PK`, `message_id UUID FK -> messages(id) ON DELETE CASCADE`, `approval_id UUID NOT NULL FK -> approvals(id)`, `draft_revision_id UUID NOT NULL FK -> ai_draft_revisions(id)`, `verified_content_sha256 TEXT NOT NULL`, `channel_code TEXT NOT NULL`, `idempotency_key TEXT UNIQUE NOT NULL`, `attempt_number INTEGER NOT NULL DEFAULT 1`, `status TEXT CHECK ('queued','sent','delivered','failed')`, `provider_message_id TEXT`, `provider_response JSONB`, `error_message TEXT`, `created_at TIMESTAMPTZ DEFAULT NOW()`.

---

## 4. Row Level Security (RLS), RBAC & Data Retention

- **RLS on all 22 tables:** Zero anonymous access to operational tables.
- **Role Matrix Extension:**
  - `admin` / `manager`: Full operational read/write, approve/reject `approvals` & `knowledge_documents`, view `audit_logs` & `ai_tasks`.
  - `recruiter`: Read/write assigned `conversations`/`messages`, create `ai_draft_revisions` (edits), submit `approvals`; **cannot** self-approve `high`/`blocked` risk drafts or `candidate_deletion`.
  - `doc_specialist`: Read conversations, manage `documents`, suggest document-related replies (routed to approval).
  - `viewer`: Read-only aggregate views; **blocked** from `documents`, `messages` (PII), `channel_webhook_events`, and `audit_logs`.
- **Data Retention Policy:**
  - `channel_webhook_events`: Purge raw payloads after 90 days (keep hash & status metadata).
  - `audit_logs` & `approvals`: Retain minimum 3 years for Tokutei compliance (APPI Japan / Decree 13 Vietnam).
  - Candidate erasure requests: Anonymize PII fields in `candidates` & `messages` while preserving immutable anonymized compliance records in `audit_logs`.
