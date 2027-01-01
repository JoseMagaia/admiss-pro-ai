-- Client portal: per-Space configuration, the delivered-outcomes ledger and
-- client-side attendance marks. Service-role only (no authenticated grants or
-- policies): the portal server functions validate the caller's role + Space and
-- return an explicit allowlist of fields, never raw rows.

-- 1) Per-Space portal configuration: monthly goal, commercial upgrade flags
--    (all off by default) and client-facing branding overrides.
CREATE TABLE IF NOT EXISTS public.space_client_portal (
  space_id uuid PRIMARY KEY REFERENCES public.spaces(id) ON DELETE CASCADE,
  monthly_goal integer NOT NULL DEFAULT 0 CHECK (monthly_goal >= 0),
  dispute_window_days integer NOT NULL DEFAULT 7 CHECK (dispute_window_days BETWEEN 0 AND 90),
  plan_flags jsonb NOT NULL DEFAULT '{}'::jsonb,
  branding jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.space_client_portal TO service_role;
ALTER TABLE public.space_client_portal ENABLE ROW LEVEL SECURITY;

-- 2) Delivered outcomes ledger. Rows are created and resolved by the FLIQ team;
--    the client can dispute within the configured window and mark invoiced
--    outcomes as paid. Financial and operational internals never leak here.
CREATE TABLE IF NOT EXISTS public.client_outcomes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  appointment_id uuid,
  client_name text NOT NULL,
  service_label text,
  status text NOT NULL DEFAULT 'delivered'
    CHECK (status IN ('delivered', 'confirmed', 'invoiced', 'paid', 'disputed', 'no_show')),
  amount numeric(12,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  currency text,
  delivered_at timestamptz NOT NULL DEFAULT now(),
  dispute_reason text,
  disputed_at timestamptz,
  resolved_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS client_outcomes_space_time_idx
  ON public.client_outcomes (space_id, delivered_at DESC);
CREATE INDEX IF NOT EXISTS client_outcomes_space_status_idx
  ON public.client_outcomes (space_id, status);
GRANT ALL ON public.client_outcomes TO service_role;
ALTER TABLE public.client_outcomes ENABLE ROW LEVEL SECURITY;

-- 3) Client-side attendance marks (Compareceu / Não compareceu). Stored apart
--    from internal tables so a client action never mutates internal state; the
--    team reads them from the admin surface.
CREATE TABLE IF NOT EXISTS public.client_attendance (
  appointment_id uuid PRIMARY KEY,
  space_id uuid NOT NULL REFERENCES public.spaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  attended boolean NOT NULL,
  marked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS client_attendance_space_idx ON public.client_attendance (space_id, marked_at DESC);
GRANT ALL ON public.client_attendance TO service_role;
ALTER TABLE public.client_attendance ENABLE ROW LEVEL SECURITY;

-- updated_at triggers
CREATE OR REPLACE FUNCTION public.set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END $$LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS space_client_portal_set_updated_at ON public.space_client_portal;
CREATE TRIGGER space_client_portal_set_updated_at BEFORE UPDATE ON public.space_client_portal
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS client_outcomes_set_updated_at ON public.client_outcomes;
CREATE TRIGGER client_outcomes_set_updated_at BEFORE UPDATE ON public.client_outcomes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
