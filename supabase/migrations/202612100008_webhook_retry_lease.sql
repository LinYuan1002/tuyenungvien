-- Track webhook processing leases so failed or abandoned deliveries can be retried safely.
ALTER TABLE public.channel_webhook_events
  ADD COLUMN IF NOT EXISTS processing_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS attempt_count INTEGER NOT NULL DEFAULT 1;

UPDATE public.channel_webhook_events
SET processing_started_at = received_at
WHERE processing_status = 'received'
  AND processing_started_at IS NULL;

DO $$ BEGIN
  ALTER TABLE public.channel_webhook_events
    ADD CONSTRAINT channel_webhook_events_attempt_count_positive
    CHECK (attempt_count > 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
