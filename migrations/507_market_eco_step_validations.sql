-- @migration 507_market_eco_step_validations.sql
-- @domain economic-engine
-- @purpose Record the ECO.03-ECO.07 preparatory validations independently of the final policy approval (ECO.08). Append-only, additive.
CREATE TABLE IF NOT EXISTS public.market_eco_step_validations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  market_id uuid NOT NULL REFERENCES public.markets(id) ON DELETE RESTRICT,
  step_key text NOT NULL CHECK (step_key IN ('charges', 'coefficient', 'floor', 'margin', 'simulation')),
  justification text NOT NULL CHECK (char_length(btrim(justification)) BETWEEN 10 AND 1000),
  evidence_ref text NOT NULL CHECK (char_length(btrim(evidence_ref)) BETWEEN 3 AND 1000),
  observed jsonb NOT NULL CHECK (jsonb_typeof(observed) = 'object'),
  recorded_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS market_eco_step_validations_latest_idx
  ON public.market_eco_step_validations (market_id, step_key, recorded_at DESC);
CREATE OR REPLACE FUNCTION public.market_eco_step_validations_append_only()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'market_eco_step_validations is append-only' USING ERRCODE = '55000';
END;
$$;
DROP TRIGGER IF EXISTS market_eco_step_validations_append_only ON public.market_eco_step_validations;
CREATE TRIGGER market_eco_step_validations_append_only
  BEFORE UPDATE OR DELETE ON public.market_eco_step_validations
  FOR EACH ROW EXECUTE FUNCTION public.market_eco_step_validations_append_only();
COMMENT ON TABLE public.market_eco_step_validations IS
  'Market-lead validations of ECO.03-ECO.07 with the server observations at record time. Never rewritten; the policy attestations (ECO.08) remain a separate, later approval.';
