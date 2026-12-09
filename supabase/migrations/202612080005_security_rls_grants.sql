-- ============================================================================
-- Migration 0005: Security, Approval-First DB Triggers, 6-Role RLS & Minimum Grants
--                 (Security Revision 3)
--
-- PRECONDITION:
--   Migration 0004 MUST have already committed so 'super_admin', 'consultant',
--   'document_staff', 'invalidated', and 'expired' exist in public.app_role
--   and public.approval_status.
--
-- CANONICAL 6-ROLE CONTRACT (aligned 1:1 with src/lib/auth/roles.ts):
--   SUPER_ADMIN    <-> 'super_admin'
--   ADMIN          <-> 'admin'
--   RECRUITER      <-> 'recruiter'
--   CONSULTANT     <-> 'consultant'
--   DOCUMENT_STAFF <-> 'document_staff'
--   VIEWER         <-> 'viewer'
--   Canonical Source of Truth: public.profiles.role (when profile exists).
--   Stale JWT app_metadata.role can NEVER override a downgraded profiles.role.
--
-- CANONICAL HASH SPECIFICATION (v1 · UTF-8 · SHA-256 via pgcrypto):
--   - Text normalization: CRLF/CR -> LF (\n), trim leading/trailing whitespace.
--   - Domain-separated preimage:
--       outbound_reply / followup_reminder:
--         'v1|' || lower(trim(draft_kind)) || '|' || lower(trim(target_language)) || '|' || canonical_text
--       profile_update:
--         'v1|' || lower(trim(draft_kind)) || '|' || lower(trim(target_language)) || '|' || canonical_text || '|' || jsonb::text
--   - Digest: encode(digest(convert_to(preimage, 'UTF8'), 'sha256'), 'hex')
--
-- CONCURRENCY & LOCK ORDERING (Deadlock-Free):
--   1. public.conversations (FOR KEY SHARE)
--   2. public.ai_draft_revisions (FOR UPDATE, ORDER BY id)
--   3. public.approvals (FOR UPDATE, ORDER BY id)
--   4. public.messages (FOR UPDATE)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. CANONICAL 6-ROLE MIGRATION, AUTHORITATIVE ROLE RESOLUTION & SCOPE HELPER
-- ----------------------------------------------------------------------------

-- 1a. Safely migrate any v1.0 legacy roles in public.profiles to the 6 canonical values
UPDATE public.profiles SET role = 'admin' WHERE role = 'manager';
UPDATE public.profiles SET role = 'document_staff' WHERE role = 'doc_specialist';

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS chk_profiles_canonical_role;
ALTER TABLE public.profiles ADD CONSTRAINT chk_profiles_canonical_role CHECK (
  role IN ('super_admin', 'admin', 'recruiter', 'consultant', 'document_staff', 'viewer')
);

-- 1b. Authoritative role resolver:
--     1) Requires authenticated auth.uid().
--     2) Queries public.profiles FIRST:
--        - If profile exists and is_active = FALSE -> return NULL (instant lockout).
--        - If profile exists and is_active = TRUE  -> profiles.role is AUTHORITATIVE
--          (a stale/higher JWT app_metadata.role can NEVER override a downgraded profile).
--     3) Only when no profiles row exists yet (initial bootstrap edge case), falls back
--        to server-managed JWT app_metadata.role (never user_metadata), safely mapping
--        legacy 'manager' -> 'admin' and 'doc_specialist' -> 'document_staff'.
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS public.app_role
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_profile_role TEXT;
  v_is_active BOOLEAN;
  v_jwt_role TEXT;
  v_raw TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT p.role::TEXT, p.is_active
    INTO v_profile_role, v_is_active
  FROM public.profiles p
  WHERE p.id = v_uid
  LIMIT 1;

  IF FOUND THEN
    IF v_is_active IS FALSE THEN
      RETURN NULL;
    END IF;
    v_raw := LOWER(BTRIM(COALESCE(v_profile_role, '')));
  ELSE
    -- Bootstrap fallback only when profile row does not yet exist
    v_jwt_role := NULLIF(BTRIM(COALESCE(auth.jwt() -> 'app_metadata' ->> 'role', '')), '');
    v_raw := LOWER(COALESCE(v_jwt_role, ''));
  END IF;

  RETURN CASE v_raw
    WHEN 'super_admin' THEN 'super_admin'::public.app_role
    WHEN 'admin' THEN 'admin'::public.app_role
    WHEN 'manager' THEN 'admin'::public.app_role
    WHEN 'recruiter' THEN 'recruiter'::public.app_role
    WHEN 'consultant' THEN 'consultant'::public.app_role
    WHEN 'document_staff' THEN 'document_staff'::public.app_role
    WHEN 'doc_specialist' THEN 'document_staff'::public.app_role
    WHEN 'viewer' THEN 'viewer'::public.app_role
    ELSE NULL
  END;
END;
$$;

CREATE OR REPLACE FUNCTION public.has_role(allowed_roles public.app_role[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() = ANY(allowed_roles), FALSE);
$$;

-- 1c. Candidate ownership & access boundary helper (6 canonical roles only):
--     - super_admin, admin: access all candidates
--     - recruiter, consultant, document_staff: assigned candidates OR unassigned intake pool
--     - viewer / unrecognized: FALSE (blocked from raw PII)
CREATE OR REPLACE FUNCTION public.can_access_candidate(target_candidate_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    CASE
      WHEN target_candidate_id IS NULL THEN FALSE
      WHEN public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]) THEN TRUE
      WHEN public.has_role(ARRAY['recruiter', 'consultant', 'document_staff']::public.app_role[]) THEN
        EXISTS (
          SELECT 1
          FROM public.candidates c
          WHERE c.id = target_candidate_id
            AND (c.assigned_recruiter_id IS NULL OR c.assigned_recruiter_id = auth.uid())
        )
      ELSE FALSE
    END;
$$;

-- 1d. Restrict role assignment on public.profiles strictly to SUPER_ADMIN (or service_role)
--     Prevents ADMIN from granting ADMIN or SUPER_ADMIN privileges or modifying peer admins.
CREATE OR REPLACE FUNCTION public.protect_profile_role_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role public.app_role;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  v_caller_role := public.current_user_role();

  IF v_caller_role = 'super_admin' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'Only SUPER_ADMIN may create staff profiles or assign roles';
  END IF;

  -- TG_OP = 'UPDATE': non-super_admin cannot change ANY role or modify admin/super_admin profiles
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Only SUPER_ADMIN may change public.profiles.role';
  END IF;

  IF OLD.role IN ('super_admin', 'admin') AND OLD.id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'ADMIN cannot modify or deactivate another ADMIN or SUPER_ADMIN profile';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_role_assignment ON public.profiles;
CREATE TRIGGER trg_protect_profile_role_assignment
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_role_assignment();

-- ----------------------------------------------------------------------------
-- 2. CANONICAL CONTENT HASHING (v1) & APPROVAL-FIRST INTEGRITY TRIGGERS
-- ----------------------------------------------------------------------------

-- 2a. Canonical UTF-8 text normalization (CRLF/CR -> LF + trim)
CREATE OR REPLACE FUNCTION public.canonicalize_draft_text(raw_text TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT BTRIM(regexp_replace(COALESCE(raw_text, ''), E'\r\n?', E'\n', 'g'));
$$;

-- 2b. Authoritative domain-separated SHA-256 over UTF-8 canonical payload (includes target_language)
CREATE OR REPLACE FUNCTION public.compute_draft_content_sha256(
  p_draft_kind TEXT,
  p_target_language TEXT,
  p_draft_content TEXT,
  p_suggested_payload JSONB DEFAULT '{}'::jsonb
)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, extensions
AS $$
DECLARE
  v_kind TEXT;
  v_lang TEXT;
  v_canonical TEXT;
  v_preimage TEXT;
BEGIN
  v_kind := LOWER(BTRIM(COALESCE(p_draft_kind, '')));
  v_lang := LOWER(BTRIM(COALESCE(p_target_language, '')));
  v_canonical := public.canonicalize_draft_text(p_draft_content);

  IF v_kind = 'profile_update' THEN
    v_preimage := 'v1|' || v_kind || '|' || v_lang || '|' || v_canonical || '|' || COALESCE(p_suggested_payload, '{}'::jsonb)::TEXT;
  ELSE
    v_preimage := 'v1|' || v_kind || '|' || v_lang || '|' || v_canonical;
  END IF;

  RETURN encode(digest(convert_to(v_preimage, 'UTF8'), 'sha256'), 'hex');
END;
$$;

-- 2c. Canonical snapshot builder bound to an exact ai_draft_revisions row
CREATE OR REPLACE FUNCTION public.build_approved_content_snapshot(p_revision public.ai_draft_revisions)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'hash_version', 'v1',
    'revision_id', p_revision.id,
    'conversation_id', p_revision.conversation_id,
    'candidate_id', p_revision.candidate_id,
    'draft_kind', p_revision.draft_kind,
    'version_number', p_revision.version_number,
    'target_language', LOWER(BTRIM(p_revision.target_language)),
    'draft_content', p_revision.draft_content,
    'staff_translation_vi', p_revision.staff_translation_vi,
    'suggested_payload', p_revision.suggested_payload,
    'content_sha256', p_revision.content_sha256
  );
$$;

-- 2d. Draft revision integrity, lineage validation & multiple-root protection
--     (BEFORE INSERT on public.ai_draft_revisions)
CREATE OR REPLACE FUNCTION public.enforce_draft_revision_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_canonical TEXT;
  v_norm_lang TEXT;
  v_computed_hash TEXT;
  v_conv_candidate UUID;
  v_conv_kind TEXT;
  v_msg_conv UUID;
  v_msg_candidate UUID;
  v_parent public.ai_draft_revisions%ROWTYPE;
  v_active_root_exists BOOLEAN;
BEGIN
  v_canonical := public.canonicalize_draft_text(NEW.draft_content);
  IF length(v_canonical) = 0 THEN
    RAISE EXCEPTION 'draft_content cannot be empty after canonicalization';
  END IF;
  NEW.draft_content := v_canonical;

  v_norm_lang := LOWER(BTRIM(COALESCE(NEW.target_language, '')));
  IF length(v_norm_lang) = 0 THEN
    RAISE EXCEPTION 'target_language cannot be empty';
  END IF;
  NEW.target_language := v_norm_lang;

  v_computed_hash := public.compute_draft_content_sha256(
    NEW.draft_kind,
    NEW.target_language,
    NEW.draft_content,
    NEW.suggested_payload
  );

  IF NEW.content_sha256 IS NOT NULL AND NEW.content_sha256 <> '' AND NEW.content_sha256 <> v_computed_hash THEN
    RAISE EXCEPTION 'content_sha256 mismatch: supplied hash does not match canonical UTF-8 payload (v1)';
  END IF;
  NEW.content_sha256 := v_computed_hash;

  -- Lock conversation thread (Lock Order #1) & verify ownership
  SELECT c.candidate_id, c.record_kind
    INTO v_conv_candidate, v_conv_kind
  FROM public.conversations c
  WHERE c.id = NEW.conversation_id
  FOR KEY SHARE;

  IF NOT FOUND OR v_conv_kind IS DISTINCT FROM 'thread' THEN
    RAISE EXCEPTION 'draft revision must reference an existing thread conversation';
  END IF;
  IF v_conv_candidate IS DISTINCT FROM NEW.candidate_id THEN
    RAISE EXCEPTION 'draft revision candidate_id does not match conversation candidate_id';
  END IF;

  -- Verify trigger_message_id (when provided) belongs to the same conversation & candidate
  IF NEW.trigger_message_id IS NOT NULL THEN
    SELECT m.conversation_id, m.candidate_id
      INTO v_msg_conv, v_msg_candidate
    FROM public.messages m
    WHERE m.id = NEW.trigger_message_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Referenced trigger_message_id % does not exist', NEW.trigger_message_id;
    END IF;
    IF v_msg_conv IS DISTINCT FROM NEW.conversation_id OR v_msg_candidate IS DISTINCT FROM NEW.candidate_id THEN
      RAISE EXCEPTION 'trigger_message_id does not belong to the same conversation and candidate';
    END IF;
  END IF;

  -- Validate revision chain & prevent competing undelivered root revisions
  IF NEW.parent_revision_id IS NULL THEN
    IF NEW.version_number <> 1 THEN
      RAISE EXCEPTION 'Root draft revision (parent_revision_id IS NULL) must have version_number = 1';
    END IF;

    -- Prevent creating a competing second root revision while an undelivered pending/approved
    -- approval already exists for the same (conversation_id, trigger_message_id, draft_kind).
    -- Replacement drafts MUST chain via parent_revision_id so prior approvals are invalidated.
    SELECT EXISTS (
      SELECT 1
      FROM public.ai_draft_revisions existing
      JOIN public.approvals a ON a.draft_revision_id = existing.id
      WHERE existing.conversation_id = NEW.conversation_id
        AND existing.draft_kind = NEW.draft_kind
        AND existing.trigger_message_id IS NOT DISTINCT FROM NEW.trigger_message_id
        AND a.status IN ('pending', 'approved')
        AND a.invalidated_at IS NULL
        AND (a.expires_at IS NULL OR a.expires_at > NOW())
        AND NOT EXISTS (
          SELECT 1
          FROM public.message_delivery_logs dl
          WHERE dl.draft_revision_id = existing.id
            AND dl.status IN ('sent', 'delivered')
        )
    ) INTO v_active_root_exists;

    IF v_active_root_exists THEN
      RAISE EXCEPTION 'An active undelivered draft approval already exists for this conversation/trigger/draft_kind; create a child revision using parent_revision_id instead of a new root';
    END IF;
  ELSE
    -- Lock parent revision (Lock Order #2)
    SELECT * INTO v_parent
    FROM public.ai_draft_revisions r
    WHERE r.id = NEW.parent_revision_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Parent revision % does not exist', NEW.parent_revision_id;
    END IF;
    IF v_parent.conversation_id IS DISTINCT FROM NEW.conversation_id THEN
      RAISE EXCEPTION 'Parent revision belongs to a different conversation';
    END IF;
    IF v_parent.candidate_id IS DISTINCT FROM NEW.candidate_id THEN
      RAISE EXCEPTION 'Parent revision belongs to a different candidate';
    END IF;
    IF v_parent.draft_kind IS DISTINCT FROM NEW.draft_kind THEN
      RAISE EXCEPTION 'Parent revision has a different draft_kind';
    END IF;
    IF v_parent.trigger_message_id IS DISTINCT FROM NEW.trigger_message_id THEN
      RAISE EXCEPTION 'Parent revision references a different trigger_message_id';
    END IF;
    IF NEW.version_number <> v_parent.version_number + 1 THEN
      RAISE EXCEPTION 'Invalid version_number: expected % (parent + 1), got %', v_parent.version_number + 1, NEW.version_number;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_draft_revision_integrity ON public.ai_draft_revisions;
CREATE TRIGGER trg_enforce_draft_revision_integrity
  BEFORE INSERT ON public.ai_draft_revisions
  FOR EACH ROW EXECUTE FUNCTION public.enforce_draft_revision_integrity();

-- 2e. Enforce strict Approval-First integrity & state machine on public.approvals
--     (BEFORE INSERT OR UPDATE — covers BOTH authenticated clients AND service_role)
CREATE OR REPLACE FUNCTION public.enforce_approval_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_rev public.ai_draft_revisions%ROWTYPE;
  v_recomputed_hash TEXT;
  v_expected_snapshot JSONB;
  v_is_draft_bound BOOLEAN;
BEGIN
  v_is_draft_bound := NEW.approval_type IN ('outbound_reply', 'profile_update', 'followup_reminder');

  IF TG_OP = 'INSERT' THEN
    -- Authenticated clients can ONLY insert pending requests with clean decision/invalidation fields
    IF auth.uid() IS NOT NULL THEN
      IF NEW.status IS DISTINCT FROM 'pending' THEN
        RAISE EXCEPTION 'Authenticated clients may only insert approvals with status = pending';
      END IF;
      IF NEW.decided_by IS NOT NULL
         OR NEW.decided_at IS NOT NULL
         OR NEW.decision_notes IS NOT NULL
         OR NEW.approved_content_snapshot IS NOT NULL
         OR NEW.invalidated_at IS NOT NULL
         OR NEW.invalidation_reason IS NOT NULL THEN
        RAISE EXCEPTION 'Cannot pre-populate decision, snapshot, or invalidation fields on insert';
      END IF;
    ELSE
      -- Even service_role inserts must satisfy full decision metadata if inserting decided rows
      IF NEW.status IN ('approved', 'rejected') THEN
        IF NEW.decided_by IS NULL THEN
          RAISE EXCEPTION 'decided_by is required when inserting an approval with status = %', NEW.status;
        END IF;
        NEW.decided_at := COALESCE(NEW.decided_at, NOW());
      END IF;
      IF NEW.status = 'approved' THEN
        IF NEW.invalidated_at IS NOT NULL THEN
          RAISE EXCEPTION 'Cannot insert approved record with invalidated_at set';
        END IF;
        IF NEW.expires_at IS NOT NULL AND NEW.expires_at <= NOW() THEN
          RAISE EXCEPTION 'Cannot insert already-expired approved record';
        END IF;
      END IF;
    END IF;

    IF v_is_draft_bound THEN
      IF NEW.draft_revision_id IS NULL THEN
        RAISE EXCEPTION 'draft_revision_id is required for approval_type %', NEW.approval_type;
      END IF;

      SELECT * INTO v_rev
      FROM public.ai_draft_revisions r
      WHERE r.id = NEW.draft_revision_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Referenced draft_revision_id % does not exist', NEW.draft_revision_id;
      END IF;
      IF v_rev.draft_kind IS DISTINCT FROM NEW.approval_type THEN
        RAISE EXCEPTION 'Approval type % does not match revision draft_kind %', NEW.approval_type, v_rev.draft_kind;
      END IF;
      IF v_rev.risk_level = 'blocked' THEN
        RAISE EXCEPTION 'Cannot create approval for a blocked draft revision';
      END IF;

      IF NEW.candidate_id IS NULL THEN
        NEW.candidate_id := v_rev.candidate_id;
      ELSIF NEW.candidate_id IS DISTINCT FROM v_rev.candidate_id THEN
        RAISE EXCEPTION 'Approval candidate_id does not match draft revision candidate_id';
      END IF;

      v_recomputed_hash := public.compute_draft_content_sha256(
        v_rev.draft_kind,
        v_rev.target_language,
        v_rev.draft_content,
        v_rev.suggested_payload
      );
      IF v_rev.content_sha256 IS DISTINCT FROM v_recomputed_hash THEN
        RAISE EXCEPTION 'Draft revision content_sha256 integrity check failed';
      END IF;
      IF NEW.content_sha256 IS NOT NULL AND NEW.content_sha256 IS DISTINCT FROM v_recomputed_hash THEN
        RAISE EXCEPTION 'Supplied content_sha256 does not match revision canonical SHA-256 (v1)';
      END IF;
      NEW.content_sha256 := v_recomputed_hash;

      IF NEW.status = 'approved' THEN
        v_expected_snapshot := public.build_approved_content_snapshot(v_rev);
        IF NEW.approved_content_snapshot IS NOT NULL AND NEW.approved_content_snapshot IS DISTINCT FROM v_expected_snapshot THEN
          RAISE EXCEPTION 'approved_content_snapshot does not match canonical revision snapshot';
        END IF;
        NEW.approved_content_snapshot := v_expected_snapshot;
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE': protect immutable identity, binding, request & expiry columns across ALL states
  IF NEW.entity_type IS DISTINCT FROM OLD.entity_type
     OR NEW.entity_id IS DISTINCT FROM OLD.entity_id
     OR NEW.approval_type IS DISTINCT FROM OLD.approval_type
     OR NEW.candidate_id IS DISTINCT FROM OLD.candidate_id
     OR NEW.draft_revision_id IS DISTINCT FROM OLD.draft_revision_id
     OR NEW.requested_by IS DISTINCT FROM OLD.requested_by
     OR NEW.request_notes IS DISTINCT FROM OLD.request_notes
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR NEW.content_sha256 IS DISTINCT FROM OLD.content_sha256
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Cannot mutate approval identity, binding, expiry, request_notes, or content_sha256 after creation';
  END IF;

  -- Authenticated clients can never directly set invalidation fields
  IF auth.uid() IS NOT NULL THEN
    IF NEW.invalidated_at IS DISTINCT FROM OLD.invalidated_at
       OR NEW.invalidation_reason IS DISTINCT FROM OLD.invalidation_reason THEN
      RAISE EXCEPTION 'Authenticated clients cannot directly mutate invalidated_at or invalidation_reason';
    END IF;
  END IF;

  -- Enforce strict state machine once OLD.status <> 'pending'
  IF OLD.status <> 'pending' THEN
    IF NEW.approved_content_snapshot IS DISTINCT FROM OLD.approved_content_snapshot
       OR NEW.decided_by IS DISTINCT FROM OLD.decided_by
       OR NEW.decided_at IS DISTINCT FROM OLD.decided_at
       OR NEW.decision_notes IS DISTINCT FROM OLD.decision_notes THEN
      RAISE EXCEPTION 'Cannot mutate snapshot, decider, or decision_notes after approval decision';
    END IF;

    IF OLD.status = 'approved' THEN
      IF NEW.status = 'approved' THEN
        RETURN NEW;
      ELSIF NEW.status = 'invalidated' THEN
        IF auth.uid() IS NOT NULL THEN
          RAISE EXCEPTION 'Authenticated clients cannot directly transition approved -> invalidated';
        END IF;
        NEW.invalidated_at := COALESCE(NEW.invalidated_at, NOW());
        IF NEW.invalidation_reason IS NULL OR BTRIM(NEW.invalidation_reason) = '' THEN
          RAISE EXCEPTION 'invalidation_reason is required when invalidating an approval';
        END IF;
        RETURN NEW;
      ELSIF NEW.status = 'expired' THEN
        IF OLD.expires_at IS NULL OR OLD.expires_at > NOW() THEN
          RAISE EXCEPTION 'Cannot mark approval expired before expires_at';
        END IF;
        RETURN NEW;
      ELSE
        RAISE EXCEPTION 'Approved record may only transition to invalidated or expired (got %)', NEW.status;
      END IF;
    ELSE
      -- rejected, cancelled, invalidated, expired are strictly terminal
      IF NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'Terminal approval status % cannot transition to %', OLD.status, NEW.status;
      END IF;
      RETURN NEW;
    END IF;
  END IF;

  -- OLD.status = 'pending': disallow no-op mutations of pending rows by authenticated clients
  IF NEW.status = 'pending' THEN
    IF auth.uid() IS NOT NULL THEN
      RAISE EXCEPTION 'Pending approval rows cannot be modified without recording a valid decision transition';
    END IF;
    RETURN NEW;
  END IF;

  -- Valid transitions from pending: approved | rejected | cancelled | expired | invalidated
  IF NEW.status = 'approved' THEN
    IF OLD.expires_at IS NOT NULL AND OLD.expires_at <= NOW() THEN
      RAISE EXCEPTION 'Cannot approve expired approval request';
    END IF;
    IF NEW.invalidated_at IS NOT NULL THEN
      RAISE EXCEPTION 'Cannot approve while invalidated_at is set';
    END IF;

    IF v_is_draft_bound THEN
      IF NEW.draft_revision_id IS NULL THEN
        RAISE EXCEPTION 'draft_revision_id is required when approving %', NEW.approval_type;
      END IF;

      SELECT * INTO v_rev
      FROM public.ai_draft_revisions r
      WHERE r.id = NEW.draft_revision_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Referenced draft_revision_id % does not exist', NEW.draft_revision_id;
      END IF;
      IF v_rev.draft_kind IS DISTINCT FROM NEW.approval_type THEN
        RAISE EXCEPTION 'Approval type % does not match revision draft_kind %', NEW.approval_type, v_rev.draft_kind;
      END IF;
      IF v_rev.risk_level = 'blocked' THEN
        RAISE EXCEPTION 'Cannot approve a blocked draft revision';
      END IF;
      IF NEW.candidate_id IS DISTINCT FROM v_rev.candidate_id THEN
        RAISE EXCEPTION 'Approval candidate_id does not match draft revision candidate_id';
      END IF;

      v_recomputed_hash := public.compute_draft_content_sha256(
        v_rev.draft_kind,
        v_rev.target_language,
        v_rev.draft_content,
        v_rev.suggested_payload
      );
      IF v_rev.content_sha256 IS DISTINCT FROM v_recomputed_hash OR NEW.content_sha256 IS DISTINCT FROM v_recomputed_hash THEN
        RAISE EXCEPTION 'Approval content_sha256 does not match canonical revision SHA-256 (v1)';
      END IF;

      v_expected_snapshot := public.build_approved_content_snapshot(v_rev);
      IF NEW.approved_content_snapshot IS NOT NULL AND NEW.approved_content_snapshot IS DISTINCT FROM v_expected_snapshot THEN
        RAISE EXCEPTION 'approved_content_snapshot does not match canonical revision snapshot';
      END IF;
      NEW.approved_content_snapshot := v_expected_snapshot;
    END IF;

  ELSIF NEW.status IN ('rejected', 'cancelled') THEN
    IF NEW.approved_content_snapshot IS NOT NULL THEN
      RAISE EXCEPTION 'approved_content_snapshot must be NULL when status = %', NEW.status;
    END IF;

  ELSIF NEW.status = 'expired' THEN
    IF OLD.expires_at IS NULL OR OLD.expires_at > NOW() THEN
      RAISE EXCEPTION 'Cannot mark pending approval expired before expires_at';
    END IF;
    IF NEW.approved_content_snapshot IS NOT NULL THEN
      RAISE EXCEPTION 'approved_content_snapshot must be NULL when status = expired';
    END IF;

  ELSIF NEW.status = 'invalidated' THEN
    IF auth.uid() IS NOT NULL THEN
      RAISE EXCEPTION 'Authenticated clients cannot directly transition pending -> invalidated';
    END IF;
    NEW.invalidated_at := COALESCE(NEW.invalidated_at, NOW());
    IF NEW.invalidation_reason IS NULL OR BTRIM(NEW.invalidation_reason) = '' THEN
      RAISE EXCEPTION 'invalidation_reason is required when invalidating an approval';
    END IF;
  END IF;

  -- Enforce actor identity & decision timestamp on approved/rejected transitions
  IF NEW.status IN ('approved', 'rejected') THEN
    IF auth.uid() IS NOT NULL THEN
      IF NEW.decided_by IS NULL THEN
        NEW.decided_by := auth.uid();
      ELSIF NEW.decided_by IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'decided_by must match authenticated user auth.uid()';
      END IF;
    ELSIF NEW.decided_by IS NULL THEN
      RAISE EXCEPTION 'decided_by is required when recording an approval decision';
    END IF;
    NEW.decided_at := COALESCE(NEW.decided_at, NOW());
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_approval_integrity ON public.approvals;
CREATE TRIGGER trg_enforce_approval_integrity
  BEFORE INSERT OR UPDATE ON public.approvals
  FOR EACH ROW EXECUTE FUNCTION public.enforce_approval_integrity();

-- 2f. Concurrency-safe lineage-only invalidation (AFTER INSERT on public.ai_draft_revisions)
--     Acquires deterministic row locks (Lock Order #2: revisions -> #3: approvals) so
--     invalidation and concurrent delivery serialize cleanly under READ COMMITTED.
CREATE OR REPLACE FUNCTION public.invalidate_prior_approvals_on_new_revision()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ancestor_ids UUID[];
  v_approval_ids UUID[];
BEGIN
  IF NEW.parent_revision_id IS NOT NULL THEN
    WITH RECURSIVE lineage AS (
      SELECT r.id, r.parent_revision_id
      FROM public.ai_draft_revisions r
      WHERE r.id = NEW.parent_revision_id
      UNION ALL
      SELECT parent.id, parent.parent_revision_id
      FROM public.ai_draft_revisions parent
      JOIN lineage child ON parent.id = child.parent_revision_id
    )
    SELECT ARRAY_AGG(id ORDER BY id)
      INTO v_ancestor_ids
    FROM lineage;

    IF v_ancestor_ids IS NOT NULL AND array_length(v_ancestor_ids, 1) > 0 THEN
      -- Lock ancestor revisions in deterministic ID order (Lock Order #2)
      PERFORM 1
      FROM public.ai_draft_revisions r
      WHERE r.id = ANY(v_ancestor_ids)
      ORDER BY r.id
      FOR UPDATE;

      -- Lock target pending/approved approvals in deterministic ID order (Lock Order #3)
      SELECT ARRAY_AGG(a.id ORDER BY a.id)
        INTO v_approval_ids
      FROM (
        SELECT id
        FROM public.approvals
        WHERE draft_revision_id = ANY(v_ancestor_ids)
          AND status IN ('pending', 'approved')
          AND invalidated_at IS NULL
        ORDER BY id
        FOR UPDATE
      ) a;

      IF v_approval_ids IS NOT NULL AND array_length(v_approval_ids, 1) > 0 THEN
        UPDATE public.approvals
        SET
          status = 'invalidated',
          invalidated_at = NOW(),
          invalidation_reason = 'Superseded by draft revision v' || NEW.version_number || ' (' || NEW.id::TEXT || ')'
        WHERE id = ANY(v_approval_ids);
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_invalidate_prior_approvals ON public.ai_draft_revisions;
CREATE TRIGGER trg_invalidate_prior_approvals
  AFTER INSERT ON public.ai_draft_revisions
  FOR EACH ROW EXECUTE FUNCTION public.invalidate_prior_approvals_on_new_revision();

-- 2g. Hard Concurrency-Safe DB Delivery Gate (BEFORE INSERT on public.message_delivery_logs)
--     Follows strict Lock Order: conversations (#1) -> ai_draft_revisions (#2) ->
--     approvals (#3) -> messages (#4) to eliminate invalidation/delivery race conditions.
CREATE OR REPLACE FUNCTION public.enforce_delivery_approval_gate()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_conv_id UUID;
  v_conv public.conversations%ROWTYPE;
  v_rev public.ai_draft_revisions%ROWTYPE;
  v_appr public.approvals%ROWTYPE;
  v_msg public.messages%ROWTYPE;
  v_conv_channel_code TEXT;
  v_recomputed_hash TEXT;
  v_msg_hash TEXT;
  v_expected_snapshot JSONB;
  v_superseded BOOLEAN;
BEGIN
  -- Resolve conversation_id first so we lock in canonical deadlock-free order
  SELECT r.conversation_id INTO v_conv_id
  FROM public.ai_draft_revisions r
  WHERE r.id = NEW.draft_revision_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Delivery blocked: draft_revision_id % does not exist', NEW.draft_revision_id;
  END IF;

  -- Lock #1: conversation thread
  SELECT * INTO v_conv
  FROM public.conversations
  WHERE id = v_conv_id
    AND record_kind = 'thread'
  FOR KEY SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Delivery blocked: revision does not belong to a valid thread conversation';
  END IF;

  -- Lock #2: draft revision (serializes with child-revision invalidation)
  SELECT * INTO v_rev
  FROM public.ai_draft_revisions
  WHERE id = NEW.draft_revision_id
  FOR UPDATE;

  -- Lock #3: approval row (serializes with invalidation & expiry updates)
  SELECT * INTO v_appr
  FROM public.approvals
  WHERE id = NEW.approval_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Delivery blocked: approval % does not exist', NEW.approval_id;
  END IF;

  -- Lock #4: outbound message row
  SELECT * INTO v_msg
  FROM public.messages
  WHERE id = NEW.message_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Delivery blocked: message % does not exist', NEW.message_id;
  END IF;

  -- Verify approval is valid, active, non-invalidated, non-expired, and deliverable
  IF v_appr.status IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION 'Delivery blocked: approval % is not approved (status=%)', NEW.approval_id, v_appr.status;
  END IF;
  IF v_appr.invalidated_at IS NOT NULL THEN
    RAISE EXCEPTION 'Delivery blocked: approval % was invalidated at %', NEW.approval_id, v_appr.invalidated_at;
  END IF;
  IF v_appr.expires_at IS NOT NULL AND v_appr.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Delivery blocked: approval % expired at %', NEW.approval_id, v_appr.expires_at;
  END IF;
  IF v_appr.approval_type NOT IN ('outbound_reply', 'followup_reminder') THEN
    RAISE EXCEPTION 'Delivery blocked: approval_type % is not deliverable', v_appr.approval_type;
  END IF;
  IF v_appr.draft_revision_id IS DISTINCT FROM NEW.draft_revision_id THEN
    RAISE EXCEPTION 'Delivery blocked: draft_revision_id does not match approval %', NEW.approval_id;
  END IF;

  -- Verify no newer child revision has already superseded this revision
  SELECT EXISTS (
    SELECT 1 FROM public.ai_draft_revisions child
    WHERE child.parent_revision_id = NEW.draft_revision_id
  ) INTO v_superseded;

  IF v_superseded THEN
    RAISE EXCEPTION 'Delivery blocked: draft_revision_id % has been superseded by a newer revision', NEW.draft_revision_id;
  END IF;

  -- Recompute authoritative UTF-8 SHA-256 (v1, including target_language) & snapshot
  v_recomputed_hash := public.compute_draft_content_sha256(
    v_rev.draft_kind,
    v_rev.target_language,
    v_rev.draft_content,
    v_rev.suggested_payload
  );

  IF v_rev.content_sha256 IS DISTINCT FROM v_recomputed_hash
     OR v_appr.content_sha256 IS DISTINCT FROM v_recomputed_hash
     OR NEW.verified_content_sha256 IS DISTINCT FROM v_recomputed_hash THEN
    RAISE EXCEPTION 'Delivery blocked: canonical SHA-256 (v1) mismatch across revision, approval, and delivery log';
  END IF;

  v_expected_snapshot := public.build_approved_content_snapshot(v_rev);
  IF v_appr.approved_content_snapshot IS DISTINCT FROM v_expected_snapshot THEN
    RAISE EXCEPTION 'Delivery blocked: approved_content_snapshot does not match revision content';
  END IF;

  -- Validate outbound message ownership, revision binding, language & exact content
  IF v_msg.direction IS DISTINCT FROM 'outbound' THEN
    RAISE EXCEPTION 'Delivery blocked: message % is not outbound (direction=%)', NEW.message_id, v_msg.direction;
  END IF;
  IF v_msg.candidate_id IS DISTINCT FROM v_rev.candidate_id
     OR v_msg.candidate_id IS DISTINCT FROM v_appr.candidate_id
     OR v_msg.candidate_id IS DISTINCT FROM v_conv.candidate_id THEN
    RAISE EXCEPTION 'Delivery blocked: candidate_id mismatch across message, revision, approval, and conversation';
  END IF;
  IF v_msg.conversation_id IS DISTINCT FROM v_rev.conversation_id THEN
    RAISE EXCEPTION 'Delivery blocked: message conversation_id does not match revision conversation_id';
  END IF;
  IF v_msg.approved_revision_id IS DISTINCT FROM NEW.draft_revision_id THEN
    RAISE EXCEPTION 'Delivery blocked: messages.approved_revision_id does not match approved draft_revision_id';
  END IF;
  IF LOWER(BTRIM(COALESCE(v_msg.original_language, ''))) IS DISTINCT FROM LOWER(BTRIM(v_rev.target_language)) THEN
    RAISE EXCEPTION 'Delivery blocked: outbound message language (%) does not match approved target_language (%)',
      v_msg.original_language, v_rev.target_language;
  END IF;

  v_msg_hash := public.compute_draft_content_sha256(
    v_rev.draft_kind,
    v_msg.original_language,
    v_msg.original_content,
    v_rev.suggested_payload
  );
  IF v_msg_hash IS DISTINCT FROM v_recomputed_hash
     OR public.canonicalize_draft_text(v_msg.original_content) IS DISTINCT FROM public.canonicalize_draft_text(v_rev.draft_content) THEN
    RAISE EXCEPTION 'Delivery blocked: outbound message content does not match approved revision content';
  END IF;

  -- Validate conversation channel consistency
  SELECT cc.code INTO v_conv_channel_code
  FROM public.communication_channels cc
  WHERE cc.id = v_conv.channel_id;

  IF v_conv_channel_code IS NULL OR v_conv_channel_code IS DISTINCT FROM NEW.channel_code THEN
    RAISE EXCEPTION 'Delivery blocked: delivery channel_code (%) does not match conversation channel (%)', NEW.channel_code, v_conv_channel_code;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_delivery_approval_gate ON public.message_delivery_logs;
CREATE TRIGGER trg_enforce_delivery_approval_gate
  BEFORE INSERT ON public.message_delivery_logs
  FOR EACH ROW EXECUTE FUNCTION public.enforce_delivery_approval_gate();

-- 2h. Protect immutable audit/linking fields on message_delivery_logs after creation
CREATE OR REPLACE FUNCTION public.protect_delivery_log_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.message_id IS DISTINCT FROM OLD.message_id
     OR NEW.approval_id IS DISTINCT FROM OLD.approval_id
     OR NEW.draft_revision_id IS DISTINCT FROM OLD.draft_revision_id
     OR NEW.verified_content_sha256 IS DISTINCT FROM OLD.verified_content_sha256
     OR NEW.channel_code IS DISTINCT FROM OLD.channel_code
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.attempt_number IS DISTINCT FROM OLD.attempt_number
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Cannot mutate immutable audit/linking fields on message_delivery_logs';
  END IF;

  -- Enforce monotonic delivery log status transitions
  IF OLD.status = 'delivered' AND NEW.status IS DISTINCT FROM 'delivered' THEN
    RAISE EXCEPTION 'Delivered log entry cannot transition back to %', NEW.status;
  END IF;
  IF OLD.status = 'sent' AND NEW.status NOT IN ('sent', 'delivered', 'failed') THEN
    RAISE EXCEPTION 'Sent delivery log cannot transition to %', NEW.status;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_delivery_log_immutability ON public.message_delivery_logs;
CREATE TRIGGER trg_protect_delivery_log_immutability
  BEFORE UPDATE ON public.message_delivery_logs
  FOR EACH ROW EXECUTE FUNCTION public.protect_delivery_log_immutability();

-- 2i. Message integrity & strict delivery-state machine (BEFORE INSERT OR UPDATE on public.messages)
CREATE OR REPLACE FUNCTION public.enforce_message_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_conv_candidate UUID;
  v_conv_kind TEXT;
  v_has_valid_approval BOOLEAN;
  v_has_delivery_log BOOLEAN;
BEGIN
  SELECT c.candidate_id, c.record_kind
    INTO v_conv_candidate, v_conv_kind
  FROM public.conversations c
  WHERE c.id = NEW.conversation_id;

  IF NOT FOUND OR v_conv_kind IS DISTINCT FROM 'thread' THEN
    RAISE EXCEPTION 'Message must belong to an existing thread conversation';
  END IF;
  IF v_conv_candidate IS DISTINCT FROM NEW.candidate_id THEN
    RAISE EXCEPTION 'Message candidate_id does not match conversation candidate_id';
  END IF;

  -- Authenticated clients can never set delivery states beyond draft/pending_approval or touch approved_revision_id
  IF auth.uid() IS NOT NULL THEN
    IF NEW.delivery_status NOT IN ('received', 'draft', 'pending_approval') THEN
      RAISE EXCEPTION 'Authenticated clients cannot set delivery_status = %', NEW.delivery_status;
    END IF;
    IF NEW.approved_revision_id IS NOT NULL THEN
      RAISE EXCEPTION 'Authenticated clients cannot set approved_revision_id directly';
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Protect immutable message identity, content, and assigned approved_revision_id
    IF NEW.conversation_id IS DISTINCT FROM OLD.conversation_id
       OR NEW.candidate_id IS DISTINCT FROM OLD.candidate_id
       OR NEW.direction IS DISTINCT FROM OLD.direction
       OR NEW.original_content IS DISTINCT FROM OLD.original_content
       OR NEW.original_language IS DISTINCT FROM OLD.original_language
       OR NEW.legacy_conversation_id IS DISTINCT FROM OLD.legacy_conversation_id THEN
      RAISE EXCEPTION 'Cannot mutate immutable fields on public.messages';
    END IF;

    IF OLD.approved_revision_id IS NOT NULL AND NEW.approved_revision_id IS DISTINCT FROM OLD.approved_revision_id THEN
      RAISE EXCEPTION 'Cannot clear or change messages.approved_revision_id once assigned';
    END IF;

    -- Enforce valid delivery_status state machine
    IF NEW.delivery_status IS DISTINCT FROM OLD.delivery_status THEN
      IF OLD.delivery_status IN ('received', 'delivered', 'legacy_unverified') THEN
        RAISE EXCEPTION 'Terminal message delivery_status % cannot transition to %', OLD.delivery_status, NEW.delivery_status;
      ELSIF OLD.delivery_status = 'draft' AND NEW.delivery_status NOT IN ('pending_approval') THEN
        RAISE EXCEPTION 'Invalid message transition: draft -> %', NEW.delivery_status;
      ELSIF OLD.delivery_status = 'pending_approval' AND NEW.delivery_status NOT IN ('approved', 'draft') THEN
        RAISE EXCEPTION 'Invalid message transition: pending_approval -> %', NEW.delivery_status;
      ELSIF OLD.delivery_status = 'approved' AND NEW.delivery_status NOT IN ('queued', 'failed') THEN
        RAISE EXCEPTION 'Invalid message transition: approved -> %', NEW.delivery_status;
      ELSIF OLD.delivery_status = 'queued' AND NEW.delivery_status NOT IN ('sent', 'failed') THEN
        RAISE EXCEPTION 'Invalid message transition: queued -> %', NEW.delivery_status;
      ELSIF OLD.delivery_status = 'sent' AND NEW.delivery_status NOT IN ('delivered', 'failed') THEN
        RAISE EXCEPTION 'Invalid message transition: sent -> %', NEW.delivery_status;
      ELSIF OLD.delivery_status = 'failed' AND NEW.delivery_status NOT IN ('queued') THEN
        RAISE EXCEPTION 'Invalid message transition: failed -> %', NEW.delivery_status;
      END IF;
    END IF;
  END IF;

  -- Outbound non-legacy messages entering approved/queued/sent/delivered require active approval
  IF NEW.direction = 'outbound'
     AND NEW.legacy_conversation_id IS NULL
     AND NEW.delivery_status IN ('approved', 'queued', 'sent', 'delivered') THEN
    IF NEW.approved_revision_id IS NULL THEN
      RAISE EXCEPTION 'Outbound message cannot enter % without approved_revision_id', NEW.delivery_status;
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.approvals a
      WHERE a.draft_revision_id = NEW.approved_revision_id
        AND a.candidate_id = NEW.candidate_id
        AND a.status = 'approved'
        AND a.invalidated_at IS NULL
        AND (a.expires_at IS NULL OR a.expires_at > NOW())
    ) INTO v_has_valid_approval;

    IF NOT v_has_valid_approval THEN
      RAISE EXCEPTION 'Outbound message cannot enter % without an active, non-invalidated approval', NEW.delivery_status;
    END IF;

    -- sent/delivered CANNOT bypass the verified message_delivery_logs gate
    IF NEW.delivery_status IN ('sent', 'delivered') THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.message_delivery_logs dl
        WHERE dl.message_id = NEW.id
          AND dl.draft_revision_id = NEW.approved_revision_id
          AND dl.status IN ('queued', 'sent', 'delivered')
      ) INTO v_has_delivery_log;

      IF NOT v_has_delivery_log THEN
        RAISE EXCEPTION 'Outbound message cannot be marked % without a verified message_delivery_logs entry', NEW.delivery_status;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_message_integrity ON public.messages;
CREATE TRIGGER trg_enforce_message_integrity
  BEFORE INSERT OR UPDATE ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.enforce_message_integrity();

-- 2j. Conversation participants integrity trigger (validates ALL 3 participant types)
CREATE OR REPLACE FUNCTION public.enforce_participant_integrity()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_conv_candidate UUID;
  v_conv_kind TEXT;
BEGIN
  SELECT c.candidate_id, c.record_kind
    INTO v_conv_candidate, v_conv_kind
  FROM public.conversations c
  WHERE c.id = NEW.conversation_id;

  IF NOT FOUND OR v_conv_kind IS DISTINCT FROM 'thread' THEN
    RAISE EXCEPTION 'Participant must reference an existing thread conversation';
  END IF;

  IF NEW.participant_type = 'candidate' THEN
    IF NEW.candidate_id IS NULL OR NEW.candidate_id IS DISTINCT FROM v_conv_candidate THEN
      RAISE EXCEPTION 'Candidate participant candidate_id must match conversation candidate_id';
    END IF;
    IF NEW.profile_id IS NOT NULL THEN
      RAISE EXCEPTION 'Candidate participant cannot have profile_id set';
    END IF;
  ELSIF NEW.participant_type = 'staff' THEN
    IF NEW.profile_id IS NULL THEN
      RAISE EXCEPTION 'Staff participant must have profile_id set';
    END IF;
    IF NEW.candidate_id IS NOT NULL THEN
      RAISE EXCEPTION 'Staff participant must have candidate_id = NULL';
    END IF;
  ELSIF NEW.participant_type = 'system' THEN
    IF NEW.candidate_id IS NOT NULL OR NEW.profile_id IS NOT NULL THEN
      RAISE EXCEPTION 'System participant must have candidate_id = NULL and profile_id = NULL';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_participant_integrity ON public.conversation_participants;
CREATE TRIGGER trg_enforce_participant_integrity
  BEFORE INSERT OR UPDATE ON public.conversation_participants
  FOR EACH ROW EXECUTE FUNCTION public.enforce_participant_integrity();

-- 2k. Conversation FK & channel/account immutability trigger
--     - Authenticated users cannot change record_kind or candidate_id
--     - Once messages exist in a thread, channel, channel_id, and channel_account_id are locked
CREATE OR REPLACE FUNCTION public.protect_conversation_fk_immutability()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_has_messages BOOLEAN;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    IF NEW.record_kind IS DISTINCT FROM OLD.record_kind THEN
      RAISE EXCEPTION 'Authenticated clients cannot change conversations.record_kind';
    END IF;
    IF NEW.candidate_id IS DISTINCT FROM OLD.candidate_id THEN
      RAISE EXCEPTION 'Authenticated clients cannot re-assign conversations.candidate_id';
    END IF;
  END IF;

  IF OLD.record_kind = 'thread'
     AND (
       NEW.channel IS DISTINCT FROM OLD.channel
       OR NEW.channel_id IS DISTINCT FROM OLD.channel_id
       OR NEW.channel_account_id IS DISTINCT FROM OLD.channel_account_id
     ) THEN
    SELECT EXISTS (
      SELECT 1 FROM public.messages m WHERE m.conversation_id = OLD.id
    ) INTO v_has_messages;

    IF v_has_messages THEN
      RAISE EXCEPTION 'Cannot change conversation channel, channel_id, or channel_account_id after messages exist';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_conversation_fk_immutability ON public.conversations;
CREATE TRIGGER trg_protect_conversation_fk_immutability
  BEFORE UPDATE ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.protect_conversation_fk_immutability();

-- 2l. Restrict sensitive candidate column updates by role (BEFORE UPDATE on public.candidates)
CREATE OR REPLACE FUNCTION public.protect_candidate_sensitive_columns()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role public.app_role;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  v_role := public.current_user_role();

  IF v_role IN ('super_admin', 'admin') THEN
    RETURN NEW;
  END IF;

  -- Non-admin roles cannot alter immutable provenance or candidate_code once assigned
  IF NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Only SUPER_ADMIN/ADMIN may modify candidate provenance fields';
  END IF;

  IF OLD.candidate_code IS NOT NULL AND NEW.candidate_code IS DISTINCT FROM OLD.candidate_code THEN
    RAISE EXCEPTION 'Only SUPER_ADMIN/ADMIN may change an assigned candidate_code';
  END IF;

  -- Recruiter/Consultant may only claim an unassigned intake lead for themselves; never reassign
  IF NEW.assigned_recruiter_id IS DISTINCT FROM OLD.assigned_recruiter_id THEN
    IF v_role IN ('recruiter', 'consultant')
       AND OLD.assigned_recruiter_id IS NULL
       AND NEW.assigned_recruiter_id = auth.uid() THEN
      -- Allowed self-claim from unassigned intake pool
      NULL;
    ELSE
      RAISE EXCEPTION 'Role % cannot reassign assigned_recruiter_id', v_role;
    END IF;
  END IF;

  -- Document staff cannot alter source_channel
  IF v_role = 'document_staff' AND NEW.source_channel IS DISTINCT FROM OLD.source_channel THEN
    RAISE EXCEPTION 'DOCUMENT_STAFF cannot modify candidates.source_channel';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_candidate_sensitive_columns ON public.candidates;
CREATE TRIGGER trg_protect_candidate_sensitive_columns
  BEFORE UPDATE ON public.candidates
  FOR EACH ROW EXECUTE FUNCTION public.protect_candidate_sensitive_columns();

-- 2m. Enforce strict append-only immutability on public.audit_logs (preserves audit history)
CREATE OR REPLACE FUNCTION public.protect_audit_logs_append_only()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'public.audit_logs is strictly append-only; % is prohibited', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_audit_logs_append_only ON public.audit_logs;
CREATE TRIGGER trg_protect_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.protect_audit_logs_append_only();

-- ----------------------------------------------------------------------------
-- 3. ENABLE RLS ON ALL 22 TABLES & EXHAUSTIVELY CLEAR ALL PRIOR POLICIES
--    Dynamic cleanup guarantees ZERO legacy or out-of-band permissive policies survive.
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.communication_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.candidate_communication_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.knowledge_chunks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_translations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversation_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_draft_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.message_delivery_logs ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  v_pol RECORD;
BEGIN
  FOR v_pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'profiles', 'candidates', 'job_orders', 'applications', 'documents',
        'conversations', 'activities', 'approvals', 'audit_logs',
        'communication_channels', 'channel_accounts', 'conversation_participants',
        'candidate_communication_profiles', 'knowledge_documents', 'knowledge_chunks',
        'messages', 'message_translations', 'ai_tasks', 'conversation_summaries',
        'ai_draft_revisions', 'channel_webhook_events', 'message_delivery_logs'
      )
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I;', v_pol.policyname, v_pol.schemaname, v_pol.tablename);
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 4. RLS POLICIES FOR ALL 9 v1.0 TABLES (6 Canonical Roles · Strict PII Isolation)
-- ----------------------------------------------------------------------------

-- 4.1 profiles (SUPER_ADMIN manages all & roles; ADMIN can update non-admin/non-role fields only)
CREATE POLICY "profiles_select_self_or_admin"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (
    id = auth.uid()
    OR public.has_role(ARRAY['super_admin', 'admin']::public.app_role[])
  );

CREATE POLICY "profiles_manage_super_admin"
  ON public.profiles FOR ALL
  TO authenticated
  USING (public.has_role(ARRAY['super_admin']::public.app_role[]))
  WITH CHECK (public.has_role(ARRAY['super_admin']::public.app_role[]));

CREATE POLICY "profiles_update_admin_non_admin_staff"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (
    public.has_role(ARRAY['admin']::public.app_role[])
    AND role NOT IN ('super_admin', 'admin')
  )
  WITH CHECK (
    public.has_role(ARRAY['admin']::public.app_role[])
    AND role NOT IN ('super_admin', 'admin')
  );

-- 4.2 candidates (PII — VIEWER denied; strict candidate scope)
CREATE POLICY "candidates_select_scoped"
  ON public.candidates FOR SELECT
  TO authenticated
  USING (public.can_access_candidate(id));

CREATE POLICY "candidates_insert_ops"
  ON public.candidates FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_role(ARRAY['super_admin', 'admin', 'recruiter', 'consultant']::public.app_role[])
    AND (
      public.has_role(ARRAY['super_admin', 'admin']::public.app_role[])
      OR assigned_recruiter_id IS NULL
      OR assigned_recruiter_id = auth.uid()
    )
  );

CREATE POLICY "candidates_update_ops"
  ON public.candidates FOR UPDATE
  TO authenticated
  USING (public.can_access_candidate(id))
  WITH CHECK (public.can_access_candidate(id));

CREATE POLICY "candidates_delete_admin"
  ON public.candidates FOR DELETE
  TO authenticated
  USING (
    public.has_role(ARRAY['super_admin', 'admin']::public.app_role[])
    AND public.can_access_candidate(id)
  );

-- 4.3 job_orders (Non-PII catalog: readable by all 6 canonical roles; managed by super_admin/admin)
CREATE POLICY "job_orders_select_staff"
  ON public.job_orders FOR SELECT
  TO authenticated
  USING (
    public.has_role(ARRAY['super_admin', 'admin', 'recruiter', 'consultant', 'document_staff', 'viewer']::public.app_role[])
  );

CREATE POLICY "job_orders_manage_admin"
  ON public.job_orders FOR ALL
  TO authenticated
  USING (public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]))
  WITH CHECK (public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]));

-- 4.4 applications (Candidate-linked PII — VIEWER denied; strict candidate scope)
CREATE POLICY "applications_select_scoped"
  ON public.applications FOR SELECT
  TO authenticated
  USING (public.can_access_candidate(candidate_id));

CREATE POLICY "applications_write_ops"
  ON public.applications FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_role(ARRAY['super_admin', 'admin', 'recruiter', 'consultant']::public.app_role[])
    AND public.can_access_candidate(candidate_id)
  );

CREATE POLICY "applications_update_ops"
  ON public.applications FOR UPDATE
  TO authenticated
  USING (public.can_access_candidate(candidate_id))
  WITH CHECK (public.can_access_candidate(candidate_id));

CREATE POLICY "applications_delete_admin"
  ON public.applications FOR DELETE
  TO authenticated
  USING (
    public.has_role(ARRAY['super_admin', 'admin']::public.app_role[])
    AND public.can_access_candidate(candidate_id)
  );

-- 4.5 documents (Sensitive PII — VIEWER denied; DELETE scoped by admin role + candidate scope)
CREATE POLICY "documents_select_ops"
  ON public.documents FOR SELECT
  TO authenticated
  USING (public.can_access_candidate(candidate_id));

CREATE POLICY "documents_write_ops"
  ON public.documents FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_role(ARRAY['super_admin', 'admin', 'recruiter', 'consultant', 'document_staff']::public.app_role[])
    AND public.can_access_candidate(candidate_id)
  );

CREATE POLICY "documents_update_ops"
  ON public.documents FOR UPDATE
  TO authenticated
  USING (
    public.has_role(ARRAY['super_admin', 'admin', 'document_staff']::public.app_role[])
    AND public.can_access_candidate(candidate_id)
  )
  WITH CHECK (
    public.has_role(ARRAY['super_admin', 'admin', 'document_staff']::public.app_role[])
    AND public.can_access_candidate(candidate_id)
  );

CREATE POLICY "documents_delete_admin"
  ON public.documents FOR DELETE
  TO authenticated
  USING (
    public.has_role(ARRAY['super_admin', 'admin']::public.app_role[])
    AND public.can_access_candidate(candidate_id)
  );

-- 4.6 conversations (admin/super_admin can inspect unmapped candidate_id IS NULL; updates restricted to threads)
CREATE POLICY "conversations_select_ops"
  ON public.conversations FOR SELECT
  TO authenticated
  USING (
    (candidate_id IS NULL AND public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]))
    OR (candidate_id IS NOT NULL AND public.can_access_candidate(candidate_id))
  );

CREATE POLICY "conversations_insert_ops"
  ON public.conversations FOR INSERT
  TO authenticated
  WITH CHECK (
    candidate_id IS NOT NULL
    AND public.can_access_candidate(candidate_id)
  );

CREATE POLICY "conversations_update_ops"
  ON public.conversations FOR UPDATE
  TO authenticated
  USING (
    record_kind = 'thread'
    AND (
      (candidate_id IS NULL AND public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]))
      OR (candidate_id IS NOT NULL AND public.can_access_candidate(candidate_id))
    )
  )
  WITH CHECK (
    record_kind = 'thread'
    AND (
      (candidate_id IS NULL AND public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]))
      OR (candidate_id IS NOT NULL AND public.can_access_candidate(candidate_id))
    )
  );

-- 4.7 activities (Candidate-linked operational logs — VIEWER denied; strict candidate scope)
CREATE POLICY "activities_select_scoped"
  ON public.activities FOR SELECT
  TO authenticated
  USING (
    public.has_role(ARRAY['super_admin', 'admin']::public.app_role[])
    OR (candidate_id IS NOT NULL AND public.can_access_candidate(candidate_id))
  );

CREATE POLICY "activities_insert_ops"
  ON public.activities FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_role(ARRAY['super_admin', 'admin']::public.app_role[])
    OR (
      public.has_role(ARRAY['recruiter', 'consultant', 'document_staff']::public.app_role[])
      AND candidate_id IS NOT NULL
      AND public.can_access_candidate(candidate_id)
    )
  );

-- 4.8 approvals (Candidate-scoped + strict consultant guard: type, scope, risk_level, status, expiry)
CREATE POLICY "approvals_select_ops"
  ON public.approvals FOR SELECT
  TO authenticated
  USING (
    public.has_role(ARRAY['super_admin', 'admin']::public.app_role[])
    OR (
      public.has_role(ARRAY['recruiter', 'consultant', 'document_staff']::public.app_role[])
      AND (
        (candidate_id IS NOT NULL AND public.can_access_candidate(candidate_id))
        OR entity_type = 'job_order'
      )
    )
  );

CREATE POLICY "approvals_insert_ops"
  ON public.approvals FOR INSERT
  TO authenticated
  WITH CHECK (
    status = 'pending'
    AND decided_by IS NULL
    AND decided_at IS NULL
    AND decision_notes IS NULL
    AND approved_content_snapshot IS NULL
    AND invalidated_at IS NULL
    AND invalidation_reason IS NULL
    AND (
      public.has_role(ARRAY['super_admin', 'admin']::public.app_role[])
      OR (
        public.has_role(ARRAY['recruiter', 'consultant', 'document_staff']::public.app_role[])
        AND candidate_id IS NOT NULL
        AND public.can_access_candidate(candidate_id)
      )
    )
  );

CREATE POLICY "approvals_decide_staff"
  ON public.approvals FOR UPDATE
  TO authenticated
  USING (
    status = 'pending'
    AND invalidated_at IS NULL
    AND (expires_at IS NULL OR expires_at > NOW())
    AND (
      public.has_role(ARRAY['super_admin', 'admin']::public.app_role[])
      OR (
        public.has_role(ARRAY['consultant']::public.app_role[])
        AND approval_type = 'outbound_reply'
        AND candidate_id IS NOT NULL
        AND public.can_access_candidate(candidate_id)
        AND draft_revision_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.ai_draft_revisions r
          WHERE r.id = draft_revision_id
            AND r.candidate_id = approvals.candidate_id
            AND r.draft_kind = 'outbound_reply'
            AND r.risk_level IN ('low', 'medium')
        )
      )
    )
  )
  WITH CHECK (
    (decided_by IS NULL OR decided_by = auth.uid())
    AND (
      (
        public.has_role(ARRAY['super_admin', 'admin']::public.app_role[])
        AND status IN ('approved', 'rejected', 'cancelled')
      )
      OR (
        public.has_role(ARRAY['consultant']::public.app_role[])
        AND status IN ('approved', 'rejected')
        AND approval_type = 'outbound_reply'
        AND candidate_id IS NOT NULL
        AND public.can_access_candidate(candidate_id)
        AND draft_revision_id IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM public.ai_draft_revisions r
          WHERE r.id = draft_revision_id
            AND r.candidate_id = approvals.candidate_id
            AND r.draft_kind = 'outbound_reply'
            AND r.risk_level IN ('low', 'medium')
        )
      )
    )
  );

-- 4.9 audit_logs (Strictly append-only; read by super_admin/admin only)
CREATE POLICY "audit_logs_select_admin"
  ON public.audit_logs FOR SELECT
  TO authenticated
  USING (public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]));

CREATE POLICY "audit_logs_insert_authenticated"
  ON public.audit_logs FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_role(ARRAY['super_admin', 'admin', 'recruiter', 'consultant', 'document_staff']::public.app_role[])
  );

-- ----------------------------------------------------------------------------
-- 5. RLS POLICIES FOR ALL 13 NEW TABLES (6 Canonical Roles · Explicit Per-Command)
-- ----------------------------------------------------------------------------

-- 5.1 communication_channels
CREATE POLICY "comm_channels_select_staff"
  ON public.communication_channels FOR SELECT
  TO authenticated
  USING (public.has_role(ARRAY['super_admin', 'admin', 'recruiter', 'consultant', 'document_staff', 'viewer']::public.app_role[]));

CREATE POLICY "comm_channels_insert_admin"
  ON public.communication_channels FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]));

CREATE POLICY "comm_channels_update_admin"
  ON public.communication_channels FOR UPDATE
  TO authenticated
  USING (public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]))
  WITH CHECK (public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]));

-- 5.2 channel_accounts (STRICT: super_admin & admin ONLY)
CREATE POLICY "channel_accounts_select_admin"
  ON public.channel_accounts FOR SELECT
  TO authenticated
  USING (public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]));

CREATE POLICY "channel_accounts_insert_admin"
  ON public.channel_accounts FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]));

CREATE POLICY "channel_accounts_update_admin"
  ON public.channel_accounts FOR UPDATE
  TO authenticated
  USING (public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]))
  WITH CHECK (public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]));

-- 5.3 channel_webhook_events (STRICT: super_admin/admin SELECT only; writes service_role ONLY)
CREATE POLICY "webhook_events_select_admin_only"
  ON public.channel_webhook_events FOR SELECT
  TO authenticated
  USING (public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]));

-- 5.4 conversation_participants (Scoped via thread conversation + candidate_id strictly validated)
CREATE POLICY "conv_participants_select_scoped"
  ON public.conversation_participants FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = conversation_id
        AND c.record_kind = 'thread'
        AND c.candidate_id IS NOT NULL
        AND public.can_access_candidate(c.candidate_id)
    )
  );

CREATE POLICY "conv_participants_insert_ops"
  ON public.conversation_participants FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_role(ARRAY['super_admin', 'admin', 'recruiter', 'consultant']::public.app_role[])
    AND EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = conversation_id
        AND c.record_kind = 'thread'
        AND c.candidate_id IS NOT NULL
        AND public.can_access_candidate(c.candidate_id)
        AND (
          (participant_type = 'candidate' AND candidate_id = c.candidate_id AND profile_id IS NULL)
          OR (participant_type = 'staff' AND profile_id IS NOT NULL AND candidate_id IS NULL)
          OR (participant_type = 'system' AND candidate_id IS NULL AND profile_id IS NULL)
        )
    )
  );

-- 5.5 candidate_communication_profiles
CREATE POLICY "cand_comm_profiles_select_scoped"
  ON public.candidate_communication_profiles FOR SELECT
  TO authenticated
  USING (public.can_access_candidate(candidate_id));

CREATE POLICY "cand_comm_profiles_insert_scoped"
  ON public.candidate_communication_profiles FOR INSERT
  TO authenticated
  WITH CHECK (
    public.has_role(ARRAY['super_admin', 'admin', 'recruiter', 'consultant']::public.app_role[])
    AND public.can_access_candidate(candidate_id)
  );

CREATE POLICY "cand_comm_profiles_update_scoped"
  ON public.candidate_communication_profiles FOR UPDATE
  TO authenticated
  USING (
    public.has_role(ARRAY['super_admin', 'admin', 'recruiter', 'consultant']::public.app_role[])
    AND public.can_access_candidate(candidate_id)
  )
  WITH CHECK (
    public.has_role(ARRAY['super_admin', 'admin', 'recruiter', 'consultant']::public.app_role[])
    AND public.can_access_candidate(candidate_id)
  );

-- 5.6 messages
CREATE POLICY "messages_select_scoped"
  ON public.messages FOR SELECT
  TO authenticated
  USING (
    public.can_access_candidate(candidate_id)
    AND EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = conversation_id
        AND c.record_kind = 'thread'
        AND c.candidate_id = messages.candidate_id
    )
  );

CREATE POLICY "messages_insert_draft_or_internal_only"
  ON public.messages FOR INSERT
  TO authenticated
  WITH CHECK (
    public.can_access_candidate(candidate_id)
    AND delivery_status IN ('received', 'draft', 'pending_approval')
    AND approved_revision_id IS NULL
    AND EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = conversation_id
        AND c.record_kind = 'thread'
        AND c.candidate_id = messages.candidate_id
    )
  );

-- 5.7 message_translations
CREATE POLICY "msg_translations_select_scoped"
  ON public.message_translations FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.id = message_id AND public.can_access_candidate(m.candidate_id)
    )
  );

CREATE POLICY "msg_translations_insert_ops"
  ON public.message_translations FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.id = message_id AND public.can_access_candidate(m.candidate_id)
    )
  );

-- 5.8 conversation_summaries (SELECT only for scoped staff; writes service_role only)
CREATE POLICY "conv_summaries_select_scoped"
  ON public.conversation_summaries FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = conversation_id
        AND c.record_kind = 'thread'
        AND c.candidate_id IS NOT NULL
        AND public.can_access_candidate(c.candidate_id)
    )
  );

-- 5.9 knowledge_documents & knowledge_chunks (Symmetrical role + status check)
CREATE POLICY "kb_docs_select_approved_or_admin"
  ON public.knowledge_documents FOR SELECT
  TO authenticated
  USING (
    (status = 'approved' AND public.has_role(ARRAY['super_admin', 'admin', 'recruiter', 'consultant', 'document_staff', 'viewer']::public.app_role[]))
    OR public.has_role(ARRAY['super_admin', 'admin']::public.app_role[])
  );

CREATE POLICY "kb_docs_manage_admin"
  ON public.knowledge_documents FOR ALL
  TO authenticated
  USING (public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]))
  WITH CHECK (public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]));

CREATE POLICY "kb_chunks_select_approved_or_admin"
  ON public.knowledge_chunks FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.knowledge_documents d
      WHERE d.id = document_id
        AND (
          (d.status = 'approved' AND public.has_role(ARRAY['super_admin', 'admin', 'recruiter', 'consultant', 'document_staff', 'viewer']::public.app_role[]))
          OR public.has_role(ARRAY['super_admin', 'admin']::public.app_role[])
        )
    )
  );

CREATE POLICY "kb_chunks_manage_admin"
  ON public.knowledge_chunks FOR ALL
  TO authenticated
  USING (public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]))
  WITH CHECK (public.has_role(ARRAY['super_admin', 'admin']::public.app_role[]));

-- 5.10 ai_tasks (SELECT only; writes service_role ONLY)
CREATE POLICY "ai_tasks_select_scoped"
  ON public.ai_tasks FOR SELECT
  TO authenticated
  USING (
    public.has_role(ARRAY['super_admin', 'admin']::public.app_role[])
    OR (candidate_id IS NOT NULL AND public.can_access_candidate(candidate_id))
  );

-- 5.11 ai_draft_revisions (SELECT only; INSERT restricted to server-side service_role ONLY)
CREATE POLICY "draft_revisions_select_scoped"
  ON public.ai_draft_revisions FOR SELECT
  TO authenticated
  USING (
    public.can_access_candidate(candidate_id)
    AND EXISTS (
      SELECT 1 FROM public.conversations c
      WHERE c.id = conversation_id
        AND c.record_kind = 'thread'
        AND c.candidate_id = ai_draft_revisions.candidate_id
    )
  );

-- 5.12 message_delivery_logs (SELECT only; INSERT/UPDATE restricted to server-side service_role ONLY)
CREATE POLICY "delivery_logs_select_scoped"
  ON public.message_delivery_logs FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.id = message_id AND public.can_access_candidate(m.candidate_id)
    )
  );

-- ----------------------------------------------------------------------------
-- 6. SCOPED MINIMUM GRANTS (EXACTLY 22 TABLES · NO WILDCARD GRANTS) & EXECUTE LOCKDOWN
-- ----------------------------------------------------------------------------

-- 6a. Clean-slate revoke on all 22 Recruitment OS tables (plus baseline anon revoke)
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;

REVOKE ALL ON
  public.profiles, public.candidates, public.job_orders, public.applications,
  public.documents, public.conversations, public.activities, public.approvals,
  public.audit_logs, public.communication_channels, public.channel_accounts,
  public.channel_webhook_events, public.conversation_participants,
  public.candidate_communication_profiles, public.knowledge_documents,
  public.knowledge_chunks, public.messages, public.message_translations,
  public.conversation_summaries, public.ai_tasks, public.ai_draft_revisions,
  public.message_delivery_logs
FROM authenticated, service_role;

GRANT USAGE ON SCHEMA public TO authenticated, service_role;

-- 6b. Service role: scoped explicitly to the 22 Recruitment OS tables
--     (audit_logs & message_delivery_logs & ai_draft_revisions remain delete-free even for service_role)
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.profiles, public.candidates, public.job_orders, public.applications,
  public.documents, public.conversations, public.activities, public.approvals,
  public.communication_channels, public.channel_accounts,
  public.channel_webhook_events, public.conversation_participants,
  public.candidate_communication_profiles, public.knowledge_documents,
  public.knowledge_chunks, public.messages, public.message_translations,
  public.conversation_summaries, public.ai_tasks
TO service_role;

GRANT SELECT, INSERT ON public.audit_logs TO service_role;
GRANT SELECT, INSERT ON public.ai_draft_revisions TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.message_delivery_logs TO service_role;

-- 6c. Authenticated role: exact minimum per-table privileges matching RLS policies 1:1
--     (All 22 tables use UUID primary keys via gen_random_uuid(); zero sequence grants required)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.candidates TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.job_orders TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.applications TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.documents TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.conversations TO authenticated;
GRANT SELECT, INSERT ON public.activities TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.approvals TO authenticated;
GRANT SELECT, INSERT ON public.audit_logs TO authenticated;

GRANT SELECT, INSERT, UPDATE ON public.communication_channels TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.channel_accounts TO authenticated;
GRANT SELECT ON public.channel_webhook_events TO authenticated;
GRANT SELECT, INSERT ON public.conversation_participants TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.candidate_communication_profiles TO authenticated;
GRANT SELECT, INSERT ON public.messages TO authenticated;
GRANT SELECT, INSERT ON public.message_translations TO authenticated;
GRANT SELECT ON public.conversation_summaries TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.knowledge_documents TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.knowledge_chunks TO authenticated;
GRANT SELECT ON public.ai_tasks TO authenticated;
GRANT SELECT ON public.ai_draft_revisions TO authenticated;
GRANT SELECT ON public.message_delivery_logs TO authenticated;

-- 6d. Function EXECUTE lockdown (revoke default PUBLIC & anon access on every function)
REVOKE ALL ON FUNCTION public.set_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_role(public.app_role[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_access_candidate(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.canonicalize_draft_text(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.compute_draft_content_sha256(TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.build_approved_content_snapshot(public.ai_draft_revisions) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_profile_role_assignment() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_draft_revision_integrity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_approval_integrity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.invalidate_prior_approvals_on_new_revision() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_delivery_approval_gate() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_delivery_log_immutability() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_message_integrity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_participant_integrity() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_conversation_fk_immutability() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_candidate_sensitive_columns() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_audit_logs_append_only() FROM PUBLIC, anon, authenticated;

-- Grant EXECUTE strictly on helper functions required by RLS/queries
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_role(public.app_role[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_access_candidate(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.canonicalize_draft_text(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.compute_draft_content_sha256(TEXT, TEXT, TEXT, JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.build_approved_content_snapshot(public.ai_draft_revisions) TO service_role;

NOTIFY pgrst, 'reload schema';
