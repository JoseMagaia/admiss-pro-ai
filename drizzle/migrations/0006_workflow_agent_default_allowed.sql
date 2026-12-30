ALTER TABLE public.workflows DROP CONSTRAINT IF EXISTS workflows_agent_id_fkey;
CREATE INDEX IF NOT EXISTS workflows_agent_id_idx ON public.workflows (agent_id);