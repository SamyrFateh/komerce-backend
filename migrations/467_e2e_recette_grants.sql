-- @migration 467_e2e_recette_grants.sql
-- @domain market-delegation
-- @purpose Temporary staging E2E authorization storage. No bootstrap, no business mutation.
-- Not sufficient to authorize any action: future writers must validate live role,
-- membership, parent session, environment and campaign objects in their transaction.
CREATE TABLE public.e2e_recette_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  operator_role text NOT NULL CHECK (operator_role IN ('admin','market_operator')),
  granted_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  market_id uuid NOT NULL REFERENCES public.markets(id) ON DELETE RESTRICT,
  membership_id uuid REFERENCES public.assignment_memberships(id) ON DELETE RESTRICT,
  parent_jti uuid NOT NULL,
  simulation_scope text NOT NULL CHECK (simulation_scope ~ '^[A-Z][A-Z0-9-]{1,31}$'),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  revocation_reason text,
  CHECK ((operator_role = 'market_operator') = (membership_id IS NOT NULL)),
  CHECK (expires_at > issued_at AND expires_at <= issued_at + interval '8 hours'),
  CHECK ((revoked_at IS NULL AND revoked_by IS NULL AND revocation_reason IS NULL) OR
    (revoked_at IS NOT NULL AND revoked_by IS NOT NULL AND revocation_reason IS NOT NULL
      AND length(btrim(revocation_reason)) BETWEEN 3 AND 500 AND revoked_at >= issued_at))
);
CREATE INDEX e2e_recette_grants_operator_active_idx ON public.e2e_recette_grants
  (operator_id, market_id, expires_at) WHERE revoked_at IS NULL;
CREATE INDEX e2e_recette_grants_parent_idx ON public.e2e_recette_grants
  (parent_jti) WHERE revoked_at IS NULL;

CREATE FUNCTION public.guard_e2e_recette_grant() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'e2e recette grant history cannot be deleted';
  END IF;
  IF OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR
     (to_jsonb(NEW) - ARRAY['revoked_at','revoked_by','revocation_reason']) IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['revoked_at','revoked_by','revocation_reason']) THEN
    RAISE EXCEPTION 'e2e recette grants only allow one-way revocation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_e2e_recette_grant BEFORE UPDATE OR DELETE ON public.e2e_recette_grants
FOR EACH ROW EXECUTE FUNCTION public.guard_e2e_recette_grant();
COMMENT ON TABLE public.e2e_recette_grants IS
  'Temporary E2E grant history; never a canonical role, session or business capability. No default grants.';
