-- @migration 466_finance_operation_closures.sql
-- @domain settlement
-- @purpose Durable terminal keys for abandoned V43 operations; no monetary mutation.
CREATE TABLE public.finance_operation_closures (
  namespace text NOT NULL CHECK (namespace IN ('market-settlement-ready','market-settlement-transition')),
  operation_key text NOT NULL CHECK (operation_key ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{15,127}$'),
  actor_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  market_id uuid NOT NULL REFERENCES public.markets(id) ON DELETE RESTRICT,
  assignment_id uuid NOT NULL REFERENCES public.market_operating_assignments(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('READY','REQUESTED','PAID','RECEIVED')),
  request jsonb NOT NULL CHECK (jsonb_typeof(request)='object'),
  closed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(namespace,operation_key),
  CHECK ((namespace='market-settlement-ready')=(action='READY'))
);
CREATE FUNCTION public.guard_finance_operation_closure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'finance_operation_closures are append-only';
END;
$$;
CREATE TRIGGER guard_finance_operation_closure BEFORE UPDATE OR DELETE ON public.finance_operation_closures
FOR EACH ROW EXECUTE FUNCTION public.guard_finance_operation_closure();
