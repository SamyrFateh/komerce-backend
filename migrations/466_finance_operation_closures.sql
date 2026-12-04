-- @migration 466_finance_operation_closures.sql
-- @domain settlement
-- @purpose Durable terminal keys for abandoned V43 operations; no monetary mutation.
CREATE TABLE public.finance_operation_closures (
  namespace text NOT NULL CHECK (namespace IN ('market-settlement-ready','market-settlement-transition','supplier-settlement','cash-deposit-create','cash-custody-receipt','cash-deposit-review','cash-custody-reversal')),
  operation_key text NOT NULL CHECK (length(operation_key) BETWEEN 16 AND 237),
  actor_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  market_id uuid REFERENCES public.markets(id) ON DELETE RESTRICT,
  assignment_id uuid REFERENCES public.market_operating_assignments(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('READY','REQUESTED','PAID','RECEIVED','SUPPLIER_SETTLEMENT','CASH_DECLARE','CASH_RECEIPT','CASH_CONTROL','CASH_VERIFY','CASH_DISPUTE','CASH_REVERSAL','CASH_LOSS','CASH_REVERSE_LOSS')),
  request jsonb NOT NULL CHECK (jsonb_typeof(request)='object'),
  closed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(namespace,operation_key),
  CHECK ((namespace='market-settlement-ready')=(action='READY')),
  CHECK ((namespace='supplier-settlement')=(action='SUPPLIER_SETTLEMENT')),
  CHECK (CASE WHEN namespace='supplier-settlement' THEN market_id IS NULL AND assignment_id IS NULL
    WHEN namespace LIKE 'cash-%' THEN market_id IS NOT NULL AND assignment_id IS NULL AND operation_key LIKE actor_id::text||':'||market_id::text||':%' AND length(operation_key)=110
    ELSE market_id IS NOT NULL AND assignment_id IS NOT NULL AND operation_key ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{15,127}$' END),
  CHECK (CASE namespace WHEN 'cash-deposit-create' THEN action='CASH_DECLARE' WHEN 'cash-custody-receipt' THEN action IN ('CASH_RECEIPT','CASH_CONTROL') WHEN 'cash-deposit-review' THEN action IN ('CASH_VERIFY','CASH_DISPUTE') WHEN 'cash-custody-reversal' THEN action IN ('CASH_REVERSAL','CASH_LOSS','CASH_REVERSE_LOSS') ELSE action NOT LIKE 'CASH_%' END)
);
CREATE FUNCTION public.guard_finance_operation_closure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'finance_operation_closures are append-only';
END;
$$;
CREATE TRIGGER guard_finance_operation_closure BEFORE UPDATE OR DELETE ON public.finance_operation_closures
FOR EACH ROW EXECUTE FUNCTION public.guard_finance_operation_closure();
