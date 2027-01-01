CREATE INDEX IF NOT EXISTS client_attendance_user_idx ON public.client_attendance (user_id);
CREATE INDEX IF NOT EXISTS client_outcomes_lead_idx ON public.client_outcomes (lead_id);