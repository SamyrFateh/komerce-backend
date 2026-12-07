-- @migration 468_e2e_recette_requests.sql
-- @domain market-delegation
-- @purpose Bind requests to verified canonical session, exact shipment and audit.
CREATE TABLE public.e2e_recette_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  operator_role text NOT NULL CHECK (operator_role IN ('admin','market_operator')),
  membership_id uuid REFERENCES public.assignment_memberships(id) ON DELETE RESTRICT,
  market_id uuid NOT NULL REFERENCES public.markets(id) ON DELETE RESTRICT,
  shipment_id uuid NOT NULL REFERENCES public.international_shipments(id) ON DELETE RESTRICT,
  parent_jti uuid NOT NULL,
  parent_auth_time bigint NOT NULL CHECK (parent_auth_time > 0),
  parent_expires_at timestamptz NOT NULL,
  simulation_scope text NOT NULL CHECK (simulation_scope ~ '^[A-Z][A-Z0-9-]{1,31}$'),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  requested_at timestamptz NOT NULL DEFAULT now(),
  grant_id uuid UNIQUE REFERENCES public.e2e_recette_grants(id) ON DELETE RESTRICT,
  CHECK ((operator_role='market_operator')=(membership_id IS NOT NULL)),
  CHECK (parent_expires_at > requested_at)
);
CREATE INDEX e2e_recette_requests_operator_idx ON public.e2e_recette_requests(operator_id,requested_at);
CREATE TABLE public.e2e_recette_action_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grant_id uuid NOT NULL REFERENCES public.e2e_recette_grants(id) ON DELETE RESTRICT,
  operator_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  actor_role text NOT NULL CHECK (actor_role IN ('agent_hub','agent_transitaire')),
  shipment_id uuid NOT NULL REFERENCES public.international_shipments(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('HUB_HANDOVER','CARRIER_ACCEPTED','CARRIER_LOADED','CARRIER_DEPARTED','handed_over','forwarder_received','in_transit','arrived')),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  result jsonb NOT NULL CHECK (jsonb_typeof(result)='object')
);
CREATE FUNCTION public.guard_e2e_recette_request() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'E2E requests cannot be deleted'; END IF;
  IF OLD.grant_id IS NOT NULL OR NEW.grant_id IS NULL OR
      (to_jsonb(NEW)-'grant_id') IS DISTINCT FROM (to_jsonb(OLD)-'grant_id') THEN
    RAISE EXCEPTION 'E2E requests only allow one approval';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_e2e_recette_request BEFORE UPDATE OR DELETE ON public.e2e_recette_requests
FOR EACH ROW EXECUTE FUNCTION public.guard_e2e_recette_request();
CREATE FUNCTION public.guard_e2e_recette_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'E2E action audit is append-only';
END;
$$;
CREATE TRIGGER guard_e2e_recette_audit BEFORE UPDATE OR DELETE ON public.e2e_recette_action_audit
FOR EACH ROW EXECUTE FUNCTION public.guard_e2e_recette_audit();
