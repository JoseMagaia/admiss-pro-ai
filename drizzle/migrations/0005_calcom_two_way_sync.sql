ALTER TABLE public.education_settings
  ADD COLUMN IF NOT EXISTS calcom_booking_url text,
  ADD COLUMN IF NOT EXISTS calcom_webhook_secret text;
ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS attendee_email text,
  ADD COLUMN IF NOT EXISTS source text;
CREATE INDEX IF NOT EXISTS idx_appointments_external_uid ON public.appointments (space_id, external_booking_uid) WHERE external_booking_uid IS NOT NULL;