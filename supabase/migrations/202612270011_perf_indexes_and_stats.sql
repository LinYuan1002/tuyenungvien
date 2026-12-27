-- Performance migration: aggregate RPC + focused indexes for hot dashboard/inbox queries.
-- Safe to run on Supabase (PostgreSQL 15+). All statements are idempotent.

-- ---------------------------------------------------------------------------
-- 1. Single-call candidate statistics used by Overview & Analytics.
--    Replaces downloading the whole candidates table to count stages/sectors.
--    SECURITY INVOKER keeps Row Level Security enforced for the calling user.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_candidate_overview_stats()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'total', COALESCE((SELECT count(*)::int FROM public.candidates), 0),
    'stages', COALESCE((
      SELECT jsonb_object_agg(s.stage, s.cnt)
      FROM (
        SELECT stage, count(*)::int AS cnt
        FROM public.candidates
        GROUP BY stage
      ) s
    ), '{}'::jsonb),
    'sectors', COALESCE((
      SELECT jsonb_object_agg(sec.tokutei_sector, sec.cnt)
      FROM (
        SELECT tokutei_sector, count(*)::int AS cnt
        FROM public.candidates
        GROUP BY tokutei_sector
      ) sec
    ), '{}'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.get_candidate_overview_stats() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_candidate_overview_stats() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Indexes for hot list/filter/order paths.
-- ---------------------------------------------------------------------------
-- Inbox thread list: WHERE record_kind = 'thread' ORDER BY last_message_at DESC
CREATE INDEX IF NOT EXISTS idx_conversations_threads_last_message
  ON public.conversations(last_message_at DESC)
  WHERE record_kind = 'thread';

-- Dashboard recent activities: ORDER BY created_at DESC LIMIT 6/20
CREATE INDEX IF NOT EXISTS idx_activities_created_at
  ON public.activities(created_at DESC);

-- Marketing publish log: WHERE activity_type = 'n8n_event' ORDER BY created_at DESC
CREATE INDEX IF NOT EXISTS idx_activities_type_created_at
  ON public.activities(activity_type, created_at DESC);

-- Applications workspace: ORDER BY created_at DESC LIMIT 100
CREATE INDEX IF NOT EXISTS idx_applications_created_at
  ON public.applications(created_at DESC);

-- Candidate list default nationality filter + newest-first ordering
CREATE INDEX IF NOT EXISTS idx_candidates_nationality_created
  ON public.candidates(nationality, created_at DESC);

-- ---------------------------------------------------------------------------
-- 3. Trigram indexes for candidate quick search (ILIKE '%q%').
--    Speeds up full_name / candidate_code / phone / email search from the
--    Candidates toolbar (GET /api/candidates?q=...).
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;

CREATE INDEX IF NOT EXISTS idx_candidates_full_name_trgm
  ON public.candidates USING gin (full_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_candidates_candidate_code_trgm
  ON public.candidates USING gin (candidate_code gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_candidates_phone_trgm
  ON public.candidates USING gin (phone gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_candidates_email_trgm
  ON public.candidates USING gin (email gin_trgm_ops);

-- Ask PostgREST (Supabase API) to pick up the new RPC immediately.
NOTIFY pgrst, 'reload schema';
