-- @migration 531_client_request_proposals.sql
-- @domain    market-delegation
-- @purpose   Proposition commerciale faite au client sur sa demande, et interrupteurs d'activation par marché
--            (éteints tant qu'aucune ligne ne les allume). Le coût et les planchers restent internes.
CREATE TABLE IF NOT EXISTS public.market_feature_switches (
  market_id  uuid NOT NULL REFERENCES public.markets(id) ON DELETE CASCADE,
  feature    text NOT NULL CHECK (feature ~ '^[a-z_]{3,60}$'),
  enabled    boolean NOT NULL,
  updated_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (market_id, feature)
);

CREATE TABLE IF NOT EXISTS public.client_request_proposals (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id          uuid NOT NULL REFERENCES public.client_requests(id) ON DELETE RESTRICT,
  consultation_id     uuid NOT NULL REFERENCES public.client_request_consultations(id) ON DELETE RESTRICT,
  version             integer NOT NULL CHECK (version > 0),
  status              text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent','accepted','declined','withdrawn')),
  label               text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 300),
  amount              numeric(14,2) NOT NULL CHECK (amount > 0),
  currency            text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  delay_days          integer NOT NULL CHECK (delay_days BETWEEN 1 AND 365),
  expires_at          timestamptz NOT NULL,
  economics           jsonb NOT NULL,
  risk_acknowledged   boolean NOT NULL DEFAULT false,
  safety_professional text CHECK (char_length(safety_professional) BETWEEN 2 AND 200),
  sent_by             uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  sent_at             timestamptz NOT NULL DEFAULT now(),
  decided_by          uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  decided_at          timestamptz,
  UNIQUE (request_id, version),
  CHECK ((status = 'sent') = (decided_at IS NULL) AND (status = 'sent') = (decided_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS client_request_proposals_open_idx
  ON public.client_request_proposals (request_id) WHERE status = 'sent';

-- Ce qui a été proposé ne se réécrit pas : seule la décision s'inscrit, une fois.
CREATE OR REPLACE FUNCTION public.client_request_proposal_guard() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF OLD.status <> 'sent'
     OR (to_jsonb(NEW) - 'status' - 'decided_by' - 'decided_at') <> (to_jsonb(OLD) - 'status' - 'decided_by' - 'decided_at') THEN
    RAISE EXCEPTION 'CLIENT_REQUEST_PROPOSAL_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS trg_client_request_proposal_guard ON public.client_request_proposals;
CREATE TRIGGER trg_client_request_proposal_guard BEFORE UPDATE ON public.client_request_proposals
  FOR EACH ROW EXECUTE FUNCTION public.client_request_proposal_guard();
