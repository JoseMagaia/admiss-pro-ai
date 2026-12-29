CREATE INDEX IF NOT EXISTS idx_leads_space_phone_key ON public.leads (space_id, public.phone_key(phone_number));
CREATE INDEX IF NOT EXISTS idx_leads_space_stage_age ON public.leads (space_id, qualification_status, stage_entered_at);
CREATE INDEX IF NOT EXISTS idx_leads_space_owner ON public.leads (space_id, owner_user_id);
CREATE INDEX IF NOT EXISTS idx_leads_space_next_action ON public.leads (space_id, next_action_at) WHERE next_action_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_appointments_lead ON public.appointments (lead_id);
CREATE INDEX IF NOT EXISTS idx_appointments_space_date ON public.appointments (space_id, appointment_date);
CREATE INDEX IF NOT EXISTS idx_meeting_outcomes_appointment ON public.meeting_outcomes (appointment_id);
CREATE INDEX IF NOT EXISTS idx_meeting_outcomes_lead ON public.meeting_outcomes (lead_id);
UPDATE public.leads SET stage_entered_at = updated_at WHERE stage_entered_at IS NULL;
ALTER TABLE public.leads ALTER COLUMN stage_entered_at SET DEFAULT now();
WITH k AS (
  SELECT DISTINCT ON (space_id, public.phone_key(phone_number)) space_id, public.phone_key(phone_number) AS pk, id
  FROM public.leads WHERE length(public.phone_key(phone_number)) >= 7
  ORDER BY space_id, public.phone_key(phone_number), created_at
)
UPDATE public.appointments a SET lead_id = k.id
FROM k WHERE a.lead_id IS NULL AND k.space_id = a.space_id AND k.pk = public.phone_key(a.phone_number);