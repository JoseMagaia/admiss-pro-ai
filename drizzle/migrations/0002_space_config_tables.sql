CREATE OR REPLACE FUNCTION public.phone_key(p text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT right(regexp_replace(coalesce(p, ''), '\D', '', 'g'), 9)
$$;

CREATE TABLE public.space_settings (
  space_id uuid PRIMARY KEY REFERENCES public.spaces(id) ON DELETE CASCADE,
  blueprint_code text,
  locale text NOT NULL DEFAULT 'en',
  timezone text NOT NULL DEFAULT 'UTC',
  currency text NOT NULL DEFAULT 'USD',
  terminology jsonb NOT NULL DEFAULT '{}'::jsonb,
  rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.space_settings TO authenticated;
GRANT ALL ON public.space_settings TO service_role;
ALTER TABLE public.space_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Space members read space_settings" ON public.space_settings FOR SELECT TO authenticated
  USING ((select private.is_space_member(space_id, (select auth.uid()))) OR (select private.is_super_admin((select auth.uid()))));

CREATE TABLE public.custom_fields (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  object text NOT NULL DEFAULT 'record',
  code text NOT NULL,
  labels jsonb NOT NULL DEFAULT '{}'::jsonb,
  field_type text NOT NULL DEFAULT 'text',
  group_code text NOT NULL DEFAULT 'details',
  group_labels jsonb NOT NULL DEFAULT '{}'::jsonb,
  taxonomy text,
  source_column text,
  required boolean NOT NULL DEFAULT false,
  show_in_list boolean NOT NULL DEFAULT false,
  show_in_card boolean NOT NULL DEFAULT false,
  show_in_workspace boolean NOT NULL DEFAULT true,
  filterable boolean NOT NULL DEFAULT false,
  reportable boolean NOT NULL DEFAULT false,
  visible_roles text[],
  validation jsonb NOT NULL DEFAULT '{}'::jsonb,
  position integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, object, code)
);
GRANT SELECT ON public.custom_fields TO authenticated;
GRANT ALL ON public.custom_fields TO service_role;
ALTER TABLE public.custom_fields ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Space members read custom_fields" ON public.custom_fields FOR SELECT TO authenticated
  USING ((select private.is_space_member(space_id, (select auth.uid()))) OR (select private.is_super_admin((select auth.uid()))));

CREATE TABLE public.taxonomy_values (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  taxonomy text NOT NULL,
  code text NOT NULL,
  labels jsonb NOT NULL DEFAULT '{}'::jsonb,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  position integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (space_id, taxonomy, code)
);
GRANT SELECT ON public.taxonomy_values TO authenticated;
GRANT ALL ON public.taxonomy_values TO service_role;
ALTER TABLE public.taxonomy_values ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Space members read taxonomy_values" ON public.taxonomy_values FOR SELECT TO authenticated
  USING ((select private.is_space_member(space_id, (select auth.uid()))) OR (select private.is_super_admin((select auth.uid()))));

CREATE TABLE public.activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  lead_id uuid REFERENCES public.leads(id) ON DELETE CASCADE,
  phone_number text,
  event_type text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  actor_type text NOT NULL DEFAULT 'system',
  actor_id uuid,
  actor_label text,
  channel text,
  disposition_code text,
  summary text,
  metadata jsonb NOT NULL DEFAULT '{"v":1}'::jsonb,
  source_table text,
  source_id text,
  backfilled boolean NOT NULL DEFAULT false,
  pinned boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_activities_lead_time ON public.activities (lead_id, occurred_at DESC);
CREATE INDEX idx_activities_space_type_time ON public.activities (space_id, event_type, occurred_at DESC);
CREATE UNIQUE INDEX idx_activities_source ON public.activities (source_table, source_id, event_type) WHERE source_id IS NOT NULL;
GRANT SELECT, INSERT ON public.activities TO authenticated;
GRANT ALL ON public.activities TO service_role;
ALTER TABLE public.activities ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Space members read activities" ON public.activities FOR SELECT TO authenticated
  USING ((select private.is_space_member(space_id, (select auth.uid()))) OR (select private.is_super_admin((select auth.uid()))));
CREATE POLICY "Space members add activities" ON public.activities FOR INSERT TO authenticated
  WITH CHECK ((select private.is_space_member(space_id, (select auth.uid()))) OR (select private.is_super_admin((select auth.uid()))));

ALTER TABLE public.pipeline_stages
  ADD COLUMN IF NOT EXISTS stage_type text NOT NULL DEFAULT 'open',
  ADD COLUMN IF NOT EXISTS sla_hours integer,
  ADD COLUMN IF NOT EXISTS funnel_step text,
  ADD COLUMN IF NOT EXISTS labels jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS owner_user_id uuid,
  ADD COLUMN IF NOT EXISTS next_action text,
  ADD COLUMN IF NOT EXISTS next_action_at timestamptz,
  ADD COLUMN IF NOT EXISTS stage_entered_at timestamptz,
  ADD COLUMN IF NOT EXISTS score integer,
  ADD COLUMN IF NOT EXISTS source text,
  ADD COLUMN IF NOT EXISTS custom_values jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS change_actor text;
COMMENT ON COLUMN public.leads.change_actor IS 'Transient: "user|<uuid>|<label>" or "ai|<label>" set with an update so the timeline trigger knows who changed stage/owner; cleared by the trigger.';
COMMENT ON COLUMN public.leads.stage_entered_at IS 'When the record entered its current stage. Values before the timeline existed were estimated from updated_at.';

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL;

ALTER TABLE public.meeting_outcomes
  ADD COLUMN IF NOT EXISTS appointment_id uuid REFERENCES public.appointments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "values" jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS override_reason text;