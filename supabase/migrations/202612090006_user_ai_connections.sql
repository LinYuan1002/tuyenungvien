-- ============================================================================
-- Migration 0006: Per-Account Multi-Provider AI Connections (BYOK)
-- Allows each authenticated staff user to store their own encrypted AI API
-- keys (Gemini, OpenRouter) isolated strictly by auth.uid() = user_id.
-- Safe, purely additive migration. Does NOT modify or drop existing tables.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.user_ai_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('gemini', 'openrouter')),
  label TEXT NOT NULL,
  model_name TEXT NOT NULL,
  encrypted_api_key TEXT NOT NULL,
  masked_key TEXT NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_ai_connections_user
  ON public.user_ai_connections(user_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_user_ai_connections_one_default
  ON public.user_ai_connections(user_id)
  WHERE is_default = TRUE;

DROP TRIGGER IF EXISTS trg_user_ai_connections_updated_at ON public.user_ai_connections;
CREATE TRIGGER trg_user_ai_connections_updated_at
  BEFORE UPDATE ON public.user_ai_connections
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.user_ai_connections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_ai_connections_select_own" ON public.user_ai_connections;
CREATE POLICY "user_ai_connections_select_own"
  ON public.user_ai_connections FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "user_ai_connections_insert_own" ON public.user_ai_connections;
CREATE POLICY "user_ai_connections_insert_own"
  ON public.user_ai_connections FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "user_ai_connections_update_own" ON public.user_ai_connections;
CREATE POLICY "user_ai_connections_update_own"
  ON public.user_ai_connections FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "user_ai_connections_delete_own" ON public.user_ai_connections;
CREATE POLICY "user_ai_connections_delete_own"
  ON public.user_ai_connections FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

REVOKE ALL ON public.user_ai_connections FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_ai_connections TO authenticated;
GRANT ALL ON public.user_ai_connections TO service_role;
