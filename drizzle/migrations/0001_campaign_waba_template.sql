ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS waba_template_id uuid REFERENCES public.waba_templates(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS template_variables jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS idx_campaigns_waba_template ON public.campaigns(waba_template_id);