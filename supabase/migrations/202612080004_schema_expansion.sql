-- ============================================================================
-- Migration 0004: Schema Expansion for Recruitment OS v2.0 (Security Revision 2)
--                 (AI Recruitment Consultant · Approval-First · Omnichannel)
--
-- EXECUTION NOTE (PostgreSQL Enum Transaction Rule):
--   ALTER TYPE ... ADD VALUE statements at Section 1 MUST run outside an
--   explicit BEGIN/COMMIT transaction block. Do NOT reference newly added
--   enum values ('super_admin', 'consultant', 'document_staff', 'invalidated',
--   'expired') inside this file; they are consumed in Migration 0005 after commit.
--
-- SAFETY GUARANTEE:
--   - Non-destructive: Does NOT drop/truncate existing tables or data.
--   - Staged conversations migration (Stage A): Preserves legacy NOT NULL and
--     CHECK constraints until backfill counts & channel mapping are validated.
--   - Idempotent: Safe to re-run without creating duplicate threads/messages.
--   - No fabricated delivery proof: Legacy outbound/system messages are marked
--     delivery_status = 'legacy_unverified' (never 'delivered').
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. SAFE ENUM EXPANSIONS (Must auto-commit before Migration 0005)
--    Canonical 6 roles: super_admin, admin, recruiter, consultant,
--    document_staff, viewer (aligned 1:1 with src/lib/auth/roles.ts).
-- ----------------------------------------------------------------------------
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'super_admin';
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'consultant';
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'document_staff';

ALTER TYPE public.approval_status ADD VALUE IF NOT EXISTS 'invalidated';
ALTER TYPE public.approval_status ADD VALUE IF NOT EXISTS 'expired';

-- ----------------------------------------------------------------------------
-- 2. COMMUNICATION CHANNELS & CHANNEL ACCOUNTS (Official APIs Only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.communication_channels (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  official_api_only BOOLEAN NOT NULL DEFAULT TRUE CHECK (official_api_only = TRUE),
  config_schema JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_communication_channels_updated_at ON public.communication_channels;
CREATE TRIGGER trg_communication_channels_updated_at
  BEFORE UPDATE ON public.communication_channels
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Seed all v2.0 official channels + complete deterministic mapping for all 7 v1.0 legacy channels:
--   v1.0 'internal'   -> 'internal'
--   v1.0 'zalo'       -> 'zalo_oa'
--   v1.0 'line'       -> 'line'
--   v1.0 'facebook'   -> 'messenger'
--   v1.0 'email'      -> 'email'
--   v1.0 'phone'      -> 'phone'
--   v1.0 'ai_copilot' -> 'ai_copilot'
INSERT INTO public.communication_channels (code, display_name, is_enabled, official_api_only)
VALUES
  ('website_chat', 'Website Chat (First-Party)', TRUE, TRUE),
  ('whatsapp', 'WhatsApp Business Cloud API', FALSE, TRUE),
  ('messenger', 'Meta Messenger Platform API', FALSE, TRUE),
  ('instagram', 'Instagram Messaging API', FALSE, TRUE),
  ('zalo_oa', 'Zalo Official Account Open API', FALSE, TRUE),
  ('telegram', 'Telegram Bot API', FALSE, TRUE),
  ('line', 'LINE Official Account Messaging API', FALSE, TRUE),
  ('email', 'Email (Official Provider API)', FALSE, TRUE),
  ('phone', 'Phone Call Log (Manual / Official)', FALSE, TRUE),
  ('ai_copilot', 'AI Copilot Consultation Thread', TRUE, TRUE),
  ('internal', 'Internal Staff Consultation Log', TRUE, TRUE)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.channel_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id UUID NOT NULL REFERENCES public.communication_channels(id) ON DELETE RESTRICT,
  account_name TEXT NOT NULL,
  external_account_id TEXT NOT NULL,
  -- Stores ONLY the server environment variable reference name, NEVER raw secrets
  credential_env_ref TEXT NOT NULL,
  webhook_verify_ref TEXT,
  status TEXT NOT NULL DEFAULT 'paused' CHECK (status IN ('active', 'paused', 'disconnected')),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_channel_accounts_channel_external UNIQUE (channel_id, external_account_id)
);

CREATE INDEX IF NOT EXISTS idx_channel_accounts_channel ON public.channel_accounts(channel_id);
CREATE INDEX IF NOT EXISTS idx_channel_accounts_status ON public.channel_accounts(status);

DROP TRIGGER IF EXISTS trg_channel_accounts_updated_at ON public.channel_accounts;
CREATE TRIGGER trg_channel_accounts_updated_at
  BEFORE UPDATE ON public.channel_accounts
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 3. STAGED EVOLUTION OF EXISTING public.conversations (Stage A — Additive Only)
--    Legacy columns (direction, content, channel CHECK) remain intact until
--    backfill counts & provenance are verified.
-- ----------------------------------------------------------------------------
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS record_kind TEXT NOT NULL DEFAULT 'legacy_message'
    CHECK (record_kind IN ('legacy_message', 'thread')),
  ADD COLUMN IF NOT EXISTS channel_id UUID REFERENCES public.communication_channels(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS channel_account_id UUID REFERENCES public.channel_accounts(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS thread_status TEXT NOT NULL DEFAULT 'open'
    CHECK (thread_status IN ('open', 'pending_approval', 'human_takeover', 'closed', 'archived')),
  ADD COLUMN IF NOT EXISTS primary_language TEXT NOT NULL DEFAULT 'vi',
  ADD COLUMN IF NOT EXISTS human_takeover_active BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS assigned_staff_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS last_message_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS migrated_to_thread_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS legacy_migrated_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_conversations_record_kind ON public.conversations(record_kind);
CREATE INDEX IF NOT EXISTS idx_conversations_thread_lookup
  ON public.conversations(candidate_id, thread_status, last_message_at DESC)
  WHERE record_kind = 'thread';
CREATE INDEX IF NOT EXISTS idx_conversations_assigned_staff
  ON public.conversations(assigned_staff_id)
  WHERE record_kind = 'thread';

-- Deterministic uniqueness for thread headers (prevents duplicate threads during backfill or live ingest)
CREATE UNIQUE INDEX IF NOT EXISTS uq_conversations_thread_group
  ON public.conversations (candidate_id, channel, COALESCE(external_thread_id, 'default'))
  WHERE record_kind = 'thread' AND candidate_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_conversations_updated_at ON public.conversations;
CREATE TRIGGER trg_conversations_updated_at
  BEFORE UPDATE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. CONVERSATION PARTICIPANTS & CANDIDATE COMMUNICATION PROFILES
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.conversation_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  participant_type TEXT NOT NULL CHECK (participant_type IN ('candidate', 'staff', 'system')),
  candidate_id UUID REFERENCES public.candidates(id) ON DELETE CASCADE,
  profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  external_user_id TEXT,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_participant_ref CHECK (
    (participant_type = 'candidate' AND candidate_id IS NOT NULL AND profile_id IS NULL)
    OR (participant_type = 'staff' AND profile_id IS NOT NULL AND candidate_id IS NULL)
    OR (participant_type = 'system' AND candidate_id IS NULL AND profile_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_conv_participants_conversation ON public.conversation_participants(conversation_id);
CREATE INDEX IF NOT EXISTS idx_conv_participants_candidate ON public.conversation_participants(candidate_id) WHERE candidate_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_conv_participants_profile ON public.conversation_participants(profile_id) WHERE profile_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_conv_participants_candidate
  ON public.conversation_participants(conversation_id, candidate_id)
  WHERE participant_type = 'candidate' AND candidate_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_conv_participants_staff
  ON public.conversation_participants(conversation_id, profile_id)
  WHERE participant_type = 'staff' AND profile_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.candidate_communication_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id UUID NOT NULL UNIQUE REFERENCES public.candidates(id) ON DELETE CASCADE,
  preferred_language TEXT NOT NULL DEFAULT 'vi',
  detected_languages TEXT[] NOT NULL DEFAULT ARRAY['vi']::TEXT[],
  preferred_channel_code TEXT REFERENCES public.communication_channels(code) ON DELETE SET NULL,
  opt_in_status TEXT NOT NULL DEFAULT 'opted_in' CHECK (opt_in_status IN ('opted_in', 'opted_out', 'pending')),
  quiet_hours_tz TEXT NOT NULL DEFAULT 'Asia/Tokyo',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cand_comm_profiles_lang ON public.candidate_communication_profiles(preferred_language);

DROP TRIGGER IF EXISTS trg_cand_comm_profiles_updated_at ON public.candidate_communication_profiles;
CREATE TRIGGER trg_cand_comm_profiles_updated_at
  BEFORE UPDATE ON public.candidate_communication_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. KNOWLEDGE BASE (Approved-Only Retrieval)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.knowledge_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  tokutei_sector TEXT,
  language_code TEXT NOT NULL DEFAULT 'vi',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_review', 'approved', 'archived')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  effective_from DATE,
  effective_until DATE,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_knowledge_docs_status ON public.knowledge_documents(status);
CREATE INDEX IF NOT EXISTS idx_knowledge_docs_sector_lang ON public.knowledge_documents(tokutei_sector, language_code);

DROP TRIGGER IF EXISTS trg_knowledge_docs_updated_at ON public.knowledge_documents;
CREATE TRIGGER trg_knowledge_docs_updated_at
  BEFORE UPDATE ON public.knowledge_documents
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TABLE IF NOT EXISTS public.knowledge_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES public.knowledge_documents(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
  content TEXT NOT NULL,
  token_count INTEGER CHECK (token_count IS NULL OR token_count >= 0),
  search_vector TSVECTOR GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_knowledge_chunks_doc_idx UNIQUE (document_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_doc ON public.knowledge_chunks(document_id);
CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_search ON public.knowledge_chunks USING GIN (search_vector);

-- ----------------------------------------------------------------------------
-- 6. MESSAGES, TRANSLATIONS & CONVERSATION SUMMARIES
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound', 'system')),
  sender_type TEXT NOT NULL CHECK (sender_type IN ('candidate', 'staff', 'ai_draft', 'system')),
  sender_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  sender_name TEXT,
  external_message_id TEXT,
  original_content TEXT NOT NULL,
  original_language TEXT NOT NULL DEFAULT 'vi',
  content_type TEXT NOT NULL DEFAULT 'text' CHECK (content_type IN ('text', 'image', 'file', 'audio', 'system')),
  delivery_status TEXT NOT NULL DEFAULT 'received' CHECK (
    delivery_status IN (
      'received',
      'draft',
      'pending_approval',
      'approved',
      'queued',
      'sent',
      'delivered',
      'failed',
      'legacy_unverified'
    )
  ),
  -- Provenance link for 100% idempotent backfill from v1.0 public.conversations
  legacy_conversation_id UUID UNIQUE REFERENCES public.conversations(id) ON DELETE SET NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_time ON public.messages(conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_messages_candidate_time ON public.messages(candidate_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_delivery_status ON public.messages(delivery_status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_messages_conv_external_id
  ON public.messages(conversation_id, external_message_id)
  WHERE external_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.message_translations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id UUID NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  source_language TEXT NOT NULL,
  target_language TEXT NOT NULL,
  translated_content TEXT NOT NULL,
  translator_type TEXT NOT NULL CHECK (translator_type IN ('ai', 'human')),
  model_used TEXT,
  glossary_applied JSONB NOT NULL DEFAULT '[]'::jsonb,
  quality_status TEXT NOT NULL DEFAULT 'unreviewed' CHECK (quality_status IN ('unreviewed', 'verified', 'corrected')),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_msg_translations_lookup ON public.message_translations(message_id, target_language, created_at DESC);

-- ----------------------------------------------------------------------------
-- 7. AI TASKS, VERSIONED DRAFT REVISIONS & CONVERSATION SUMMARIES
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_type TEXT NOT NULL CHECK (task_type IN ('translate', 'consult', 'screen', 'summarize', 'followup', 'risk_check')),
  conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
  message_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
  candidate_id UUID REFERENCES public.candidates(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  prompt_version TEXT NOT NULL DEFAULT 'v2.0',
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  input_tokens INTEGER,
  output_tokens INTEGER,
  latency_ms INTEGER,
  risk_level TEXT CHECK (risk_level IS NULL OR risk_level IN ('low', 'medium', 'high', 'blocked')),
  output_json JSONB,
  error_code TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_ai_tasks_candidate ON public.ai_tasks(candidate_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_tasks_conversation ON public.ai_tasks(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_tasks_status ON public.ai_tasks(status);

CREATE TABLE IF NOT EXISTS public.conversation_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  summary_vi TEXT NOT NULL,
  summary_candidate_lang TEXT,
  key_facts_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_message_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
  ai_task_id UUID REFERENCES public.ai_tasks(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conv_summaries_conversation ON public.conversation_summaries(conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.ai_draft_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES public.candidates(id) ON DELETE CASCADE,
  trigger_message_id UUID REFERENCES public.messages(id) ON DELETE SET NULL,
  ai_task_id UUID REFERENCES public.ai_tasks(id) ON DELETE SET NULL,
  draft_kind TEXT NOT NULL CHECK (draft_kind IN ('outbound_reply', 'profile_update', 'followup_reminder')),
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  parent_revision_id UUID REFERENCES public.ai_draft_revisions(id) ON DELETE RESTRICT,
  target_language TEXT NOT NULL,
  draft_content TEXT NOT NULL,
  staff_translation_vi TEXT NOT NULL,
  suggested_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- Always verified/computed by DB trigger in 0005 using canonical UTF-8 SHA-256
  content_sha256 TEXT NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  risk_level TEXT NOT NULL DEFAULT 'medium' CHECK (risk_level IN ('low', 'medium', 'high', 'blocked')),
  risk_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  kb_chunk_ids UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  created_by_type TEXT NOT NULL CHECK (created_by_type IN ('ai', 'staff')),
  created_by_profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_draft_revision_root_or_child CHECK (
    (parent_revision_id IS NULL AND version_number = 1)
    OR (parent_revision_id IS NOT NULL AND version_number > 1)
  )
);

CREATE INDEX IF NOT EXISTS idx_draft_revisions_conversation ON public.ai_draft_revisions(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_draft_revisions_candidate ON public.ai_draft_revisions(candidate_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_draft_revisions_parent ON public.ai_draft_revisions(parent_revision_id) WHERE parent_revision_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_draft_revisions_hash ON public.ai_draft_revisions(content_sha256);

-- Replace older coalesced index with lineage-safe partial unique indexes:
--   1) Trigger-bound replies cannot collide on (conversation_id, trigger_message_id, draft_kind, version_number)
--   2) Child revisions form a linear chain per parent_revision_id (no ambiguous forks at same version)
DROP INDEX IF EXISTS public.uq_draft_revisions_version;
CREATE UNIQUE INDEX IF NOT EXISTS uq_draft_revisions_trigger_version
  ON public.ai_draft_revisions(conversation_id, trigger_message_id, draft_kind, version_number)
  WHERE trigger_message_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_draft_revisions_parent_child
  ON public.ai_draft_revisions(parent_revision_id)
  WHERE parent_revision_id IS NOT NULL;

-- Link outbound messages to their exact approved revision (RESTRICT prevents deleting delivered revision)
ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS approved_revision_id UUID REFERENCES public.ai_draft_revisions(id) ON DELETE RESTRICT;

-- ----------------------------------------------------------------------------
-- 8. EXTEND public.approvals FOR VERSION-BOUND APPROVAL-FIRST GOVERNANCE
-- ----------------------------------------------------------------------------
ALTER TABLE public.approvals DROP CONSTRAINT IF EXISTS approvals_entity_type_check;
ALTER TABLE public.approvals ADD CONSTRAINT approvals_entity_type_check CHECK (
  entity_type IN ('candidate', 'application', 'document', 'job_order', 'ai_draft', 'message', 'profile_update')
);

ALTER TABLE public.approvals DROP CONSTRAINT IF EXISTS approvals_approval_type_check;
ALTER TABLE public.approvals ADD CONSTRAINT approvals_approval_type_check CHECK (
  approval_type IN (
    'rirekisho_release',
    'employer_submission',
    'naitei_offer',
    'coe_submission',
    'candidate_deletion',
    'ai_override',
    'outbound_reply',
    'profile_update',
    'followup_reminder'
  )
);

ALTER TABLE public.approvals
  ADD COLUMN IF NOT EXISTS candidate_id UUID REFERENCES public.candidates(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS draft_revision_id UUID REFERENCES public.ai_draft_revisions(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS content_sha256 TEXT CHECK (content_sha256 IS NULL OR content_sha256 ~ '^[0-9a-f]{64}$'),
  ADD COLUMN IF NOT EXISTS approved_content_snapshot JSONB,
  ADD COLUMN IF NOT EXISTS invalidated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS invalidation_reason TEXT,
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

-- Safe idempotent backfill of approvals.candidate_id for existing v1.0 rows
UPDATE public.approvals a
SET candidate_id = a.entity_id
WHERE a.candidate_id IS NULL
  AND a.entity_type = 'candidate'
  AND EXISTS (SELECT 1 FROM public.candidates c WHERE c.id = a.entity_id);

UPDATE public.approvals a
SET candidate_id = app.candidate_id
FROM public.applications app
WHERE a.candidate_id IS NULL
  AND a.entity_type = 'application'
  AND app.id = a.entity_id;

UPDATE public.approvals a
SET candidate_id = d.candidate_id
FROM public.documents d
WHERE a.candidate_id IS NULL
  AND a.entity_type = 'document'
  AND d.id = a.entity_id;

CREATE INDEX IF NOT EXISTS idx_approvals_pending_queue
  ON public.approvals(created_at DESC)
  WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_approvals_entity_status
  ON public.approvals(entity_type, entity_id, status);
CREATE INDEX IF NOT EXISTS idx_approvals_candidate_status
  ON public.approvals(candidate_id, status)
  WHERE candidate_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_approvals_draft_hash
  ON public.approvals(draft_revision_id, content_sha256)
  WHERE draft_revision_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 9. WEBHOOK IDEMPOTENCY & OUTBOUND MESSAGE DELIVERY LOGS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.channel_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_code TEXT NOT NULL REFERENCES public.communication_channels(code) ON DELETE RESTRICT,
  channel_account_id UUID REFERENCES public.channel_accounts(id) ON DELETE SET NULL,
  external_event_id TEXT NOT NULL,
  signature_valid BOOLEAN NOT NULL,
  payload_sha256 TEXT NOT NULL CHECK (payload_sha256 ~ '^[0-9a-f]{64}$'),
  raw_payload JSONB NOT NULL,
  processing_status TEXT NOT NULL DEFAULT 'received' CHECK (processing_status IN ('received', 'processed', 'duplicate', 'failed')),
  error_message TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  CONSTRAINT uq_webhook_events_channel_external UNIQUE (channel_code, external_event_id)
);

CREATE INDEX IF NOT EXISTS idx_webhook_events_status ON public.channel_webhook_events(processing_status, received_at DESC);

CREATE TABLE IF NOT EXISTS public.message_delivery_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id UUID NOT NULL REFERENCES public.messages(id) ON DELETE RESTRICT,
  approval_id UUID NOT NULL REFERENCES public.approvals(id) ON DELETE RESTRICT,
  draft_revision_id UUID NOT NULL REFERENCES public.ai_draft_revisions(id) ON DELETE RESTRICT,
  verified_content_sha256 TEXT NOT NULL CHECK (verified_content_sha256 ~ '^[0-9a-f]{64}$'),
  channel_code TEXT NOT NULL REFERENCES public.communication_channels(code) ON DELETE RESTRICT,
  idempotency_key TEXT NOT NULL UNIQUE,
  attempt_number INTEGER NOT NULL DEFAULT 1 CHECK (attempt_number > 0),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'delivered', 'failed')),
  provider_message_id TEXT,
  provider_response JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_delivery_logs_message ON public.message_delivery_logs(message_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_delivery_logs_approval ON public.message_delivery_logs(approval_id);

-- ----------------------------------------------------------------------------
-- 10. STAGE A IDEMPOTENT BACKFILL: LEGACY public.conversations -> threads + messages
--     - Deterministic grouping by (candidate_id, channel, COALESCE(external_thread_id, 'default'))
--     - Complete 1:1 channel mapping for all 7 v1.0 channels; unknown channels are
--       flagged with channel_id = NULL & metadata.channel_mapping_status = 'needs_review'
--     - Unmappable rows (candidate_id IS NULL) are untouched & surfaced via review query
--     - Legacy outbound/system rows get delivery_status = 'legacy_unverified' (NEVER 'delivered')
--     - Re-running produces 0 duplicates thanks to uq_conversations_thread_group
--       and messages.legacy_conversation_id UNIQUE
-- ----------------------------------------------------------------------------

-- 10a. Create 1 thread header row per legacy (candidate_id, channel, external_thread_id) group
INSERT INTO public.conversations (
  candidate_id,
  application_id,
  channel,
  external_thread_id,
  direction,
  sender_name,
  content,
  metadata,
  created_at,
  record_kind,
  channel_id,
  thread_status,
  primary_language,
  last_message_at
)
SELECT
  l.candidate_id,
  (ARRAY_AGG(l.application_id ORDER BY l.created_at DESC) FILTER (WHERE l.application_id IS NOT NULL))[1],
  l.channel,
  NULLIF(COALESCE(l.external_thread_id, 'default'), 'default'),
  'system',
  'migration_0004',
  '[THREAD_HEADER_V2]',
  jsonb_build_object(
    'provenance', 'v1_legacy_backfill',
    'legacy_channel', l.channel,
    'legacy_message_count', COUNT(*),
    'channel_mapping_status', CASE l.channel
      WHEN 'internal' THEN 'mapped'
      WHEN 'zalo' THEN 'mapped'
      WHEN 'line' THEN 'mapped'
      WHEN 'facebook' THEN 'mapped'
      WHEN 'email' THEN 'mapped'
      WHEN 'phone' THEN 'mapped'
      WHEN 'ai_copilot' THEN 'mapped'
      ELSE 'needs_review'
    END
  ),
  MIN(l.created_at),
  'thread',
  (
    SELECT cc.id
    FROM public.communication_channels cc
    WHERE cc.code = CASE l.channel
      WHEN 'internal' THEN 'internal'
      WHEN 'zalo' THEN 'zalo_oa'
      WHEN 'line' THEN 'line'
      WHEN 'facebook' THEN 'messenger'
      WHEN 'email' THEN 'email'
      WHEN 'phone' THEN 'phone'
      WHEN 'ai_copilot' THEN 'ai_copilot'
      ELSE NULL
    END
    LIMIT 1
  ),
  'open',
  'vi',
  MAX(l.created_at)
FROM public.conversations l
WHERE l.record_kind = 'legacy_message'
  AND l.candidate_id IS NOT NULL
GROUP BY l.candidate_id, l.channel, COALESCE(l.external_thread_id, 'default')
ON CONFLICT DO NOTHING;

-- 10b. Backfill every mapped legacy message row into public.messages
--      NOTE: Never mark historical outbound/system messages as 'delivered' without proof;
--      use 'legacy_unverified' so audit queries distinguish verified v2.0 deliveries.
INSERT INTO public.messages (
  conversation_id,
  candidate_id,
  direction,
  sender_type,
  sender_profile_id,
  sender_name,
  original_content,
  original_language,
  content_type,
  delivery_status,
  legacy_conversation_id,
  metadata,
  created_at
)
SELECT
  t.id AS conversation_id,
  l.candidate_id,
  l.direction,
  CASE
    WHEN l.direction = 'inbound' THEN 'candidate'
    WHEN l.direction = 'system' THEN 'system'
    WHEN l.channel = 'ai_copilot' AND l.direction = 'outbound' THEN 'ai_draft'
    ELSE 'staff'
  END AS sender_type,
  l.created_by,
  l.sender_name,
  l.content,
  COALESCE(l.metadata ->> 'detected_language', 'vi'),
  'text',
  CASE
    WHEN l.direction = 'inbound' THEN 'received'
    ELSE 'legacy_unverified'
  END AS delivery_status,
  l.id AS legacy_conversation_id,
  COALESCE(l.metadata, '{}'::jsonb) || jsonb_build_object(
    'provenance', 'migrated_from_conversations_v1',
    'legacy_channel', l.channel,
    'legacy_conversation_id', l.id
  ),
  l.created_at
FROM public.conversations l
JOIN public.conversations t
  ON t.record_kind = 'thread'
  AND t.candidate_id = l.candidate_id
  AND t.channel = l.channel
  AND COALESCE(t.external_thread_id, 'default') = COALESCE(l.external_thread_id, 'default')
WHERE l.record_kind = 'legacy_message'
  AND l.candidate_id IS NOT NULL
ON CONFLICT (legacy_conversation_id) DO NOTHING;

-- 10c. Mark migrated legacy rows with provenance pointer (non-destructive)
UPDATE public.conversations l
SET
  migrated_to_thread_id = m.conversation_id,
  legacy_migrated_at = COALESCE(l.legacy_migrated_at, NOW())
FROM public.messages m
WHERE m.legacy_conversation_id = l.id
  AND l.record_kind = 'legacy_message'
  AND l.migrated_to_thread_id IS NULL;

-- 10d. Seed conversation_participants for backfilled threads
INSERT INTO public.conversation_participants (
  conversation_id,
  participant_type,
  candidate_id,
  joined_at
)
SELECT
  t.id,
  'candidate',
  t.candidate_id,
  t.created_at
FROM public.conversations t
WHERE t.record_kind = 'thread'
  AND t.candidate_id IS NOT NULL
ON CONFLICT DO NOTHING;
