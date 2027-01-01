-- lovable-cron-fallback-reviewed: User selected four daily conversion checks; this low-frequency reconciliation allows up to six hours for queued events while avoiding continuous polling.
ALTER TABLE public.conversion_events DROP CONSTRAINT IF EXISTS conversion_events_event_name_check;
ALTER TABLE public.conversion_events ADD CONSTRAINT conversion_events_event_name_check
  CHECK (event_name IN ('conversation_started', 'lead_submitted', 'lead_qualified', 'meeting_booked'));
DO $$
DECLARE
  worker_command text;
BEGIN
  SELECT command INTO worker_command FROM cron.job WHERE jobname = 'process-workflows' AND active;
  IF worker_command IS NULL THEN
    RAISE EXCEPTION 'No active processor command is available to configure conversion processing';
  END IF;
  worker_command := replace(worker_command, '/api/public/process-workflows', '/api/public/process-conversions');
  IF worker_command = (SELECT command FROM cron.job WHERE jobname = 'process-workflows' AND active) THEN
    RAISE EXCEPTION 'Could not derive the conversion processor route from the existing scheduled worker';
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'process-conversions') THEN
    PERFORM cron.unschedule('process-conversions');
  END IF;
  PERFORM cron.schedule('process-conversions', '0 */6 * * *', worker_command);
END $$;