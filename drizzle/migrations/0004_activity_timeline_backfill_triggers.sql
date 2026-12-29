INSERT INTO public.activities (space_id, lead_id, phone_number, event_type, occurred_at, actor_type, source_table, source_id, backfilled)
SELECT space_id, id, phone_number, 'record_created', created_at, 'system', 'leads', id::text, true
FROM public.leads WHERE space_id IS NOT NULL;

INSERT INTO public.activities (space_id, lead_id, phone_number, event_type, occurred_at, actor_type, metadata, source_table, source_id, backfilled)
SELECT space_id, lead_id, phone_number, 'appointment_booked', created_at, 'system',
  jsonb_build_object('v', 1, 'appointment_date', appointment_date, 'appointment_type', appointment_type, 'provider', external_provider),
  'appointments', id::text, true
FROM public.appointments WHERE space_id IS NOT NULL;

INSERT INTO public.activities (space_id, lead_id, phone_number, event_type, occurred_at, actor_type, metadata, source_table, source_id, backfilled)
SELECT space_id, lead_id, phone_number, 'appointment_cancelled', updated_at, 'system',
  jsonb_build_object('v', 1, 'appointment_date', appointment_date), 'appointments', id::text, true
FROM public.appointments WHERE space_id IS NOT NULL AND status = 'cancelled';

WITH k AS (
  SELECT DISTINCT ON (space_id, public.phone_key(phone_number)) space_id, public.phone_key(phone_number) AS pk, id
  FROM public.leads ORDER BY space_id, public.phone_key(phone_number), created_at
), n AS (
  SELECT n.*, (n.body LIKE '[Touchpoint]%') AS is_call, btrim(substr(n.body, 13)) AS rest
  FROM public.lead_notes n WHERE n.space_id IS NOT NULL
)
INSERT INTO public.activities (space_id, lead_id, phone_number, event_type, occurred_at, actor_type, actor_id, actor_label, channel, disposition_code, summary, source_table, source_id, backfilled)
SELECT n.space_id, coalesce(n.lead_id, k.id), n.phone_number,
  CASE WHEN n.is_call THEN CASE WHEN lower(split_part(n.rest, ' — ', 1)) = 'answered' THEN 'call_completed' ELSE 'call_attempted' END ELSE 'note_added' END,
  n.created_at, 'user', n.author_user_id, n.author_label,
  CASE WHEN n.is_call THEN 'phone' END,
  CASE WHEN n.is_call THEN btrim(regexp_replace(lower(split_part(n.rest, ' — ', 1)), '[^a-z0-9]+', '_', 'g'), '_') END,
  CASE WHEN n.is_call THEN nullif(btrim(split_part(n.rest, ' — ', 2)), '') ELSE n.body END,
  'lead_notes', n.id::text, true
FROM n LEFT JOIN k ON k.space_id = n.space_id AND k.pk = public.phone_key(n.phone_number) AND length(k.pk) >= 7;

INSERT INTO public.activities (space_id, lead_id, phone_number, event_type, occurred_at, actor_type, actor_label, disposition_code, summary, metadata, source_table, source_id, backfilled)
SELECT m.space_id, m.lead_id, m.phone_number, 'outcome_recorded', m.created_at, 'user', m.recorded_by, m.outcome, m.internal_notes,
  jsonb_build_object('v', 1, 'readiness', m.commitment_level, 'obstacle', m.main_obstacle, 'next_step', m.next_action, 'follow_up_date', m.follow_up_date, 'meeting_date', m.meeting_date),
  'meeting_outcomes', m.id::text, true
FROM public.meeting_outcomes m
WHERE m.space_id IS NOT NULL AND (m.lead_id IS NULL OR EXISTS (SELECT 1 FROM public.leads l WHERE l.id = m.lead_id));

INSERT INTO public.activities (space_id, lead_id, event_type, occurred_at, actor_type, actor_label, metadata, source_table, source_id, backfilled)
SELECT a.space_id, a.entity_id, 'stage_changed', a.created_at, 'ai', a.actor_email,
  jsonb_build_object('v', 1) || coalesce(a.details, '{}'::jsonb), 'audit_logs', a.id::text, true
FROM public.audit_logs a
WHERE a.space_id IS NOT NULL AND a.action = 'ai_lead_stage_changed' AND a.entity_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM public.leads l WHERE l.id = a.entity_id);

CREATE OR REPLACE FUNCTION public.tg_leads_timeline() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  parts text[];
  a_type text := 'system';
  a_id uuid;
  a_label text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.space_id IS NOT NULL THEN
      INSERT INTO public.activities (space_id, lead_id, phone_number, event_type, occurred_at, actor_type, channel, source_table, source_id)
      VALUES (NEW.space_id, NEW.id, NEW.phone_number, 'record_created', coalesce(NEW.created_at, now()), 'system', NEW.source, 'leads', NEW.id::text)
      ON CONFLICT DO NOTHING;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.change_actor IS NOT NULL THEN
    parts := string_to_array(NEW.change_actor, '|');
    a_type := coalesce(nullif(parts[1], ''), 'system');
    IF a_type = 'user' THEN
      BEGIN a_id := parts[2]::uuid; EXCEPTION WHEN others THEN a_id := NULL; END;
      a_label := parts[3];
    ELSE
      a_label := parts[2];
    END IF;
  END IF;
  NEW.change_actor := NULL;

  IF NEW.qualification_status IS DISTINCT FROM OLD.qualification_status THEN
    NEW.stage_entered_at := now();
    IF NEW.space_id IS NOT NULL THEN
      INSERT INTO public.activities (space_id, lead_id, phone_number, event_type, actor_type, actor_id, actor_label, metadata)
      VALUES (NEW.space_id, NEW.id, NEW.phone_number, 'stage_changed', a_type, a_id, a_label,
        jsonb_build_object('v', 1, 'from', OLD.qualification_status, 'to', NEW.qualification_status));
    END IF;
  END IF;
  IF NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id AND NEW.space_id IS NOT NULL THEN
    INSERT INTO public.activities (space_id, lead_id, phone_number, event_type, actor_type, actor_id, actor_label, metadata)
    VALUES (NEW.space_id, NEW.id, NEW.phone_number, 'owner_changed', a_type, a_id, a_label,
      jsonb_build_object('v', 1, 'from', OLD.owner_user_id, 'to', NEW.owner_user_id));
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.tg_leads_timeline() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER leads_timeline_ins AFTER INSERT ON public.leads FOR EACH ROW EXECUTE FUNCTION public.tg_leads_timeline();
CREATE TRIGGER leads_timeline_upd BEFORE UPDATE ON public.leads FOR EACH ROW EXECUTE FUNCTION public.tg_leads_timeline();

CREATE OR REPLACE FUNCTION public.tg_appointments_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.lead_id IS NULL AND NEW.space_id IS NOT NULL AND length(public.phone_key(NEW.phone_number)) >= 7 THEN
    SELECT l.id INTO NEW.lead_id FROM public.leads l
    WHERE l.space_id = NEW.space_id AND public.phone_key(l.phone_number) = public.phone_key(NEW.phone_number)
    ORDER BY l.created_at LIMIT 1;
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.tg_appointments_link() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER appointments_link BEFORE INSERT ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.tg_appointments_link();

CREATE OR REPLACE FUNCTION public.tg_appointments_timeline() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ev text;
BEGIN
  IF NEW.space_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    ev := 'appointment_booked';
  ELSIF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'cancelled' THEN
    ev := 'appointment_cancelled';
  ELSIF NEW.status IS DISTINCT FROM OLD.status AND NEW.status = 'no_show' THEN
    ev := 'appointment_no_show';
  ELSIF NEW.appointment_date IS DISTINCT FROM OLD.appointment_date AND OLD.appointment_date IS NOT NULL THEN
    ev := 'appointment_rescheduled';
  ELSE
    RETURN NEW;
  END IF;
  INSERT INTO public.activities (space_id, lead_id, phone_number, event_type, actor_type, metadata, source_table, source_id)
  VALUES (NEW.space_id, NEW.lead_id, NEW.phone_number, ev, 'system',
    jsonb_build_object('v', 1, 'appointment_id', NEW.id, 'appointment_date', NEW.appointment_date, 'appointment_type', NEW.appointment_type, 'provider', NEW.external_provider),
    'appointments', CASE WHEN ev = 'appointment_booked' THEN NEW.id::text END)
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.tg_appointments_timeline() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER appointments_timeline AFTER INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.tg_appointments_timeline();

CREATE OR REPLACE FUNCTION public.tg_lead_notes_timeline() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  lid uuid := NEW.lead_id;
  is_call boolean := NEW.body LIKE '[Touchpoint]%';
  rest text;
  label text;
BEGIN
  IF NEW.space_id IS NULL THEN RETURN NEW; END IF;
  IF lid IS NULL THEN
    SELECT l.id INTO lid FROM public.leads l
    WHERE l.space_id = NEW.space_id AND public.phone_key(l.phone_number) = public.phone_key(NEW.phone_number)
    ORDER BY l.created_at LIMIT 1;
  END IF;
  IF is_call THEN
    rest := btrim(substr(NEW.body, 13));
    label := split_part(rest, ' — ', 1);
    INSERT INTO public.activities (space_id, lead_id, phone_number, event_type, occurred_at, actor_type, actor_id, actor_label, channel, disposition_code, summary, source_table, source_id)
    VALUES (NEW.space_id, lid, NEW.phone_number,
      CASE WHEN lower(label) = 'answered' THEN 'call_completed' ELSE 'call_attempted' END,
      NEW.created_at, 'user', NEW.author_user_id, NEW.author_label, 'phone',
      btrim(regexp_replace(lower(label), '[^a-z0-9]+', '_', 'g'), '_'),
      nullif(btrim(split_part(rest, ' — ', 2)), ''), 'lead_notes', NEW.id::text)
    ON CONFLICT DO NOTHING;
  ELSE
    INSERT INTO public.activities (space_id, lead_id, phone_number, event_type, occurred_at, actor_type, actor_id, actor_label, summary, source_table, source_id)
    VALUES (NEW.space_id, lid, NEW.phone_number, 'note_added', NEW.created_at, 'user', NEW.author_user_id, NEW.author_label, NEW.body, 'lead_notes', NEW.id::text)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.tg_lead_notes_timeline() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER lead_notes_timeline AFTER INSERT ON public.lead_notes FOR EACH ROW EXECUTE FUNCTION public.tg_lead_notes_timeline();

CREATE OR REPLACE FUNCTION public.tg_meeting_outcomes_timeline() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.space_id IS NULL THEN RETURN NEW; END IF;
  INSERT INTO public.activities (space_id, lead_id, phone_number, event_type, occurred_at, actor_type, actor_label, disposition_code, summary, metadata, source_table, source_id)
  VALUES (NEW.space_id, NEW.lead_id, NEW.phone_number, 'outcome_recorded', NEW.created_at, 'user', NEW.recorded_by, NEW.outcome, NEW.internal_notes,
    jsonb_build_object('v', 1, 'readiness', NEW.commitment_level, 'obstacle', NEW.main_obstacle, 'next_step', NEW.next_action,
      'follow_up_date', NEW.follow_up_date, 'meeting_date', NEW.meeting_date, 'appointment_id', NEW.appointment_id,
      'values', NEW."values", 'override_reason', NEW.override_reason),
    'meeting_outcomes', NEW.id::text)
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.tg_meeting_outcomes_timeline() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER meeting_outcomes_timeline AFTER INSERT ON public.meeting_outcomes FOR EACH ROW EXECUTE FUNCTION public.tg_meeting_outcomes_timeline();