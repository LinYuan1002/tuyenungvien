-- ============================================================================
-- Migration 0007: Per-Account AI Personalization Profile
-- Allows each authenticated staff user to personalize their own AI assistant
-- (name, tone/persona, default language, contact signature, custom instructions)
-- strictly isolated by auth.uid() = user_id.
-- Safe, purely additive migration. Does NOT modify or drop existing tables.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.user_ai_profiles (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  assistant_name TEXT NOT NULL DEFAULT 'Trợ lý Recruitment OS',
  persona_style TEXT NOT NULL DEFAULT 'friendly' CHECK (
    persona_style IN ('friendly', 'professional', 'energetic', 'concise')
  ),
  default_language TEXT NOT NULL DEFAULT 'id' CHECK (
    default_language IN ('id', 'vi', 'ja', 'en')
  ),
  contact_signature TEXT,
  custom_instructions TEXT,
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_user_ai_profiles_updated_at ON public.user_ai_profiles;
CREATE TRIGGER trg_user_ai_profiles_updated_at
  BEFORE UPDATE ON public.user_ai_profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.user_ai_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_ai_profiles_select_own" ON public.user_ai_profiles;
CREATE POLICY "user_ai_profiles_select_own"
  ON public.user_ai_profiles FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "user_ai_profiles_insert_own" ON public.user_ai_profiles;
CREATE POLICY "user_ai_profiles_insert_own"
  ON public.user_ai_profiles FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "user_ai_profiles_update_own" ON public.user_ai_profiles;
CREATE POLICY "user_ai_profiles_update_own"
  ON public.user_ai_profiles FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "user_ai_profiles_delete_own" ON public.user_ai_profiles;
CREATE POLICY "user_ai_profiles_delete_own"
  ON public.user_ai_profiles FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

REVOKE ALL ON public.user_ai_profiles FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_ai_profiles TO authenticated;
GRANT ALL ON public.user_ai_profiles TO service_role;
