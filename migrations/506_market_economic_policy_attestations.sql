-- @migration 506_market_economic_policy_attestations.sql
-- @domain economic-engine
-- @purpose Record the ECO.03-ECO.07 validations with the existing append-only market policy (additive, nullable).
ALTER TABLE public.pricing_market_decision_policy_events
  ADD COLUMN IF NOT EXISTS eco_attestations jsonb
  CHECK (eco_attestations IS NULL OR jsonb_typeof(eco_attestations) = 'object');

COMMENT ON COLUMN public.pricing_market_decision_policy_events.eco_attestations IS
  'Optional, versioned market-lead validations of the economic diagnostic steps. Older policy events keep NULL and are never rewritten.';
