-- Conversion tracking up to booking: click-to-WhatsApp attribution -> qualified -> booked.
-- Additive only. No existing column is dropped, renamed or rewritten. Historical leads
-- keep NULL first_touch/last_touch, which the app reports as "unknown attribution".

-- 1) Append-only touch log: every inbound touch with a known or unknown source.
CREATE TABLE IF NOT EXISTS public.lead_attribution_touches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  conversation_id uuid,
  channel text NOT NULL DEFAULT 'whatsapp',
  source_method text NOT NULL CHECK (source_method IN ('ctwa_referral', 'keyword', 'unknown')),
  ctwa_clid text,
  ad_id text,
  source_type text,
  source_url text,
  headline text,
  body text,
  keyword text,
  segment_label text,
  campaign_label text,
  raw_referral jsonb,
  source_message_id text,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS lead_attribution_touches_msg_uidx
  ON public.lead_attribution_touches (space_id, source_message_id)
  WHERE source_message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS lead_attribution_touches_lead_idx
  ON public.lead_attribution_touches (space_id, lead_id, first_seen_at DESC);
GRANT SELECT ON public.lead_attribution_touches TO authenticated;
GRANT ALL ON public.lead_attribution_touches TO service_role;
ALTER TABLE public.lead_attribution_touches ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'lead_attribution_touches' AND policyname = 'Space members read lead_attribution_touches'
  ) THEN
    CREATE POLICY "Space members read lead_attribution_touches" ON public.lead_attribution_touches FOR SELECT TO authenticated
      USING ((select private.is_space_member(space_id, (select auth.uid()))) OR (select private.is_super_admin((select auth.uid()))));
  END IF;
END $$;

-- 2) Immutable first touch + moving last touch on the lead and the conversation.
--    No backfill: old rows stay NULL and count as unknown attribution.
ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS first_touch jsonb,
  ADD COLUMN IF NOT EXISTS last_touch jsonb,
  ADD COLUMN IF NOT EXISTS first_touch_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_touch_at timestamptz;
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS first_touch jsonb,
  ADD COLUMN IF NOT EXISTS last_touch jsonb,
  ADD COLUMN IF NOT EXISTS first_touch_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_touch_at timestamptz;

-- 3) Conversion event outbox (append-only). One row per dedupe_key per Space.
CREATE TABLE IF NOT EXISTS public.conversion_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
  space_id uuid NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  conversation_id uuid,
  event_name text NOT NULL CHECK (event_name IN ('lead_submitted', 'lead_qualified', 'meeting_booked')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  source_table text,
  source_id text,
  actor text,
  stage_snapshot text,
  outcome_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  attribution_snapshot jsonb,
  dedupe_key text NOT NULL,
  meta_event_name text,
  send_status text NOT NULL DEFAULT 'pending'
    CHECK (send_status IN ('pending', 'dry_run', 'sent', 'failed', 'dead_letter', 'skipped_no_ctwa_clid', 'skipped_expired', 'skipped_cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  next_attempt_at timestamptz,
  sent_at timestamptz,
  cancelled_at timestamptz,
  cancelled_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS conversion_events_due_idx
  ON public.conversion_events (space_id, send_status, next_attempt_at);
CREATE INDEX IF NOT EXISTS conversion_events_lead_idx
  ON public.conversion_events (space_id, lead_id);
CREATE INDEX IF NOT EXISTS conversion_events_time_idx
  ON public.conversion_events (space_id, occurred_at DESC);
GRANT SELECT ON public.conversion_events TO authenticated;
GRANT ALL ON public.conversion_events TO service_role;
ALTER TABLE public.conversion_events ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'conversion_events' AND policyname = 'Space members read conversion_events'
  ) THEN
    CREATE POLICY "Space members read conversion_events" ON public.conversion_events FOR SELECT TO authenticated
      USING ((select private.is_space_member(space_id, (select auth.uid()))) OR (select private.is_super_admin((select auth.uid()))));
  END IF;
END $$;
DROP TRIGGER IF EXISTS conversion_events_set_updated_at ON public.conversion_events;
CREATE TRIGGER conversion_events_set_updated_at BEFORE UPDATE ON public.conversion_events
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4) Per-Space Meta conversion settings. Server-only: no authenticated grants/policies
--    because access_token lives here. send_enabled=false and dry_run=true by default.
CREATE TABLE IF NOT EXISTS public.space_conversion_settings (
  space_id uuid PRIMARY KEY REFERENCES public.spaces(id) ON DELETE CASCADE,
  capture_enabled boolean NOT NULL DEFAULT true,
  send_enabled boolean NOT NULL DEFAULT false,
  dry_run boolean NOT NULL DEFAULT true,
  dataset_id text,
  whatsapp_business_account_id text,
  page_id text,
  test_event_code text,
  access_token text,
  event_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  keyword_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  hashed_fallback_enabled boolean NOT NULL DEFAULT false,
  hashed_fallback_consent boolean NOT NULL DEFAULT false,
  max_attempts integer NOT NULL DEFAULT 5,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.space_conversion_settings TO service_role;
ALTER TABLE public.space_conversion_settings ENABLE ROW LEVEL SECURITY;
DROP TRIGGER IF EXISTS space_conversion_settings_set_updated_at ON public.space_conversion_settings;
CREATE TRIGGER space_conversion_settings_set_updated_at BEFORE UPDATE ON public.space_conversion_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
