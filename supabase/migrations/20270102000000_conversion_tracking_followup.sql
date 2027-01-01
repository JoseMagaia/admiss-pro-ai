-- Conversion tracking follow-up (click-to-WhatsApp, up to booking).
-- 1) Allow the conversation_started event in the outbox: the first inbound WhatsApp
--    message of a record, one per lead, deduped by key. Never sent for historical
--    leads because it is only emitted from the live webhook path.
-- 2) Schedule the conversion sender worker, like the other processor routes.

-- 1) event_name CHECK: drop and recreate with conversation_started included.
DO $$
DECLARE
  constraint_exists boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.conversion_events'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%event_name%'
  ) INTO constraint_exists;
  IF NOT constraint_exists THEN
    RAISE EXCEPTION 'conversion_events event_name check constraint not found';
  END IF;
END $$;

ALTER TABLE public.conversion_events DROP CONSTRAINT IF EXISTS conversion_events_event_name_check;
ALTER TABLE public.conversion_events ADD CONSTRAINT conversion_events_event_name_check
  CHECK (event_name IN ('conversation_started', 'lead_submitted', 'lead_qualified', 'meeting_booked'));

-- 2) cron job to send due conversion events to Meta (per-Space dry_run/send_enabled).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'process-conversions') THEN
    PERFORM cron.unschedule('process-conversions');
  END IF;
END $$;

SELECT cron.schedule(
  'process-conversions',
  '* * * * *',
  $$
  SELECT net.http_post(
    url := 'https://project--e01e4fe6-fbb9-4991-917e-e1bd97b5a9f3.lovable.app/api/public/process-conversions',
    headers := '{"Content-Type":"application/json","apikey":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB6Y3lsa3VkemN2dW5hc3lpdHF2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA0Mjg1MzUsImV4cCI6MjA5NjAwNDUzNX0.eUM8-wiVhzmFZRZN1dkHaHO94qP3Yx2WnI2CVLzeDGk"}'::jsonb,
    body := '{}'::jsonb
  );
  $$
);
