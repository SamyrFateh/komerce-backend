-- @migration 499_hub_task_leases.sql
-- Coordination opérationnelle Hub : aucune mutation des faits métier.
CREATE TABLE IF NOT EXISTS public.hub_task_leases (
  market_id uuid NOT NULL REFERENCES public.markets(id),
  task_kind text NOT NULL CHECK (task_kind IN ('purchase','receipt','labels','packing','shipping')),
  resource_key text NOT NULL CHECK (length(resource_key) BETWEEN 1 AND 160),
  actor_id uuid NOT NULL REFERENCES public.users(id),
  session_token uuid NOT NULL,
  acquired_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (market_id,task_kind,resource_key)
);
CREATE INDEX IF NOT EXISTS ix_hub_task_leases_expiry ON public.hub_task_leases(expires_at);
CREATE TABLE IF NOT EXISTS public.hub_task_lease_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  market_id uuid NOT NULL REFERENCES public.markets(id),
  task_kind text NOT NULL,
  resource_key text NOT NULL,
  actor_id uuid NOT NULL REFERENCES public.users(id),
  previous_actor_id uuid REFERENCES public.users(id),
  action text NOT NULL CHECK (action IN ('claim','release','takeover')),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
