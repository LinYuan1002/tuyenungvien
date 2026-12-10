-- Complete the non-destructive 0004 backfill for legacy conversations created later.
-- Preserve source rows and delivery uncertainty; never fabricate delivery proof.

-- Production retained the older constraint without the status declared by 0004.
-- Add the explicit legacy state before inserting historical outbound/system rows.
ALTER TABLE public.messages
  DROP CONSTRAINT IF EXISTS messages_delivery_status_check;
ALTER TABLE public.messages
  ADD CONSTRAINT messages_delivery_status_check
  CHECK (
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
  );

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
  'migration_0009',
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
  t.id,
  l.candidate_id,
  l.direction,
  CASE
    WHEN l.direction = 'inbound' THEN 'candidate'
    WHEN l.direction = 'system' THEN 'system'
    WHEN l.channel = 'ai_copilot' AND l.direction = 'outbound' THEN 'ai_draft'
    ELSE 'staff'
  END,
  l.created_by,
  l.sender_name,
  l.content,
  COALESCE(l.metadata ->> 'detected_language', 'vi'),
  'text',
  CASE
    WHEN l.direction = 'inbound' THEN 'received'
    ELSE 'legacy_unverified'
  END,
  l.id,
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

UPDATE public.conversations l
SET
  migrated_to_thread_id = m.conversation_id,
  legacy_migrated_at = COALESCE(l.legacy_migrated_at, NOW())
FROM public.messages m
WHERE m.legacy_conversation_id = l.id
  AND l.record_kind = 'legacy_message'
  AND l.migrated_to_thread_id IS NULL;

UPDATE public.conversations t
SET last_message_at = GREATEST(t.last_message_at, backfill.latest_message_at)
FROM (
  SELECT conversation_id, MAX(created_at) AS latest_message_at
  FROM public.messages
  WHERE legacy_conversation_id IS NOT NULL
  GROUP BY conversation_id
) backfill
WHERE t.id = backfill.conversation_id
  AND t.record_kind = 'thread'
  AND (t.last_message_at IS NULL OR t.last_message_at < backfill.latest_message_at);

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
