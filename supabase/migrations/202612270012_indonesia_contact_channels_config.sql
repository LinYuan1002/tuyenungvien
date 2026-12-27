-- Recruitment scope & contact-channel configuration for Indonesia-only Tokutei Ginou intake.
-- Additive and idempotent: keeps all existing candidate and conversation rows intact,
-- and keeps legacy conversation channel values valid for backward compatibility.

-- ---------------------------------------------------------------------------
-- 1) Candidate defaults
--    New candidates default to Indonesia. `location_status` intentionally keeps
--    the legacy enum key 'vietnam', which the UI renders as:
--    "Tại Indonesia / Ngoài Nhật (chưa sang Nhật)".
-- ---------------------------------------------------------------------------
ALTER TABLE public.candidates
  ALTER COLUMN nationality SET DEFAULT 'Indonesia';

ALTER TABLE public.candidates
  ALTER COLUMN location_status SET DEFAULT 'vietnam';

-- ---------------------------------------------------------------------------
-- 2) Allow the three candidate contact channels directly in conversations.channel
--    (whatsapp / messenger / instagram) while preserving all legacy values.
-- ---------------------------------------------------------------------------
ALTER TABLE public.conversations
  DROP CONSTRAINT IF EXISTS conversations_channel_check;

ALTER TABLE public.conversations
  ADD CONSTRAINT conversations_channel_check
  CHECK (
    channel IN (
      'internal',
      'zalo',
      'line',
      'facebook',
      'email',
      'phone',
      'ai_copilot',
      'whatsapp',
      'messenger',
      'instagram'
    )
  );

-- ---------------------------------------------------------------------------
-- 3) Enable WhatsApp, Messenger, Instagram in communication_channels.
--    Other channel rows are left untouched so existing inbox/webchat features
--    continue working.
-- ---------------------------------------------------------------------------
INSERT INTO public.communication_channels (code, display_name, is_enabled, official_api_only)
VALUES
  ('whatsapp', 'WhatsApp', TRUE, TRUE),
  ('messenger', 'Messenger', TRUE, TRUE),
  ('instagram', 'Instagram', TRUE, TRUE)
ON CONFLICT (code) DO UPDATE
  SET is_enabled = TRUE;

-- Ask PostgREST (Supabase API) to pick up schema/constraint changes immediately.
NOTIFY pgrst, 'reload schema';
