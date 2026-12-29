-- Optional planning assumptions attached to immutable budget revisions.
-- No realized cost, price or existing budget is changed.
ALTER TABLE public.economic_cost_budget_revisions
 ADD COLUMN IF NOT EXISTS forecast jsonb;
ALTER TABLE public.economic_cost_budget_revisions
 ADD CONSTRAINT economic_cost_budget_forecast_shape
 CHECK (forecast IS NULL OR (jsonb_typeof(forecast)='object'
 AND forecast ?& ARRAY['assumptions','amountNative','currency']
 AND jsonb_typeof(forecast->'assumptions')='object'
 AND jsonb_typeof(forecast->'amountNative')='string'
 AND (forecast->>'amountNative') ~ '^[0-9]{1,14}(\.[0-9]{1,4})?$'
 AND forecast->>'currency'=currency));
