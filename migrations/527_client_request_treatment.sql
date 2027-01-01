-- @migration 527_client_request_treatment.sql
-- @domain    market-delegation
-- @purpose   Traitement d'une demande cliente par l'agent : éléments suffisants ou non, prise en charge ou fournisseur,
--            et consultations avec la réponse reçue. Aucun prix de vente ici : le coût fournisseur reste interne.
ALTER TABLE public.client_requests
  ADD COLUMN IF NOT EXISTS qualification text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS handling text;
ALTER TABLE public.client_requests
  DROP CONSTRAINT IF EXISTS client_requests_qualification_check,
  DROP CONSTRAINT IF EXISTS client_requests_handling_check,
  ADD CONSTRAINT client_requests_qualification_check CHECK (qualification IN ('pending','more','sufficient')),
  ADD CONSTRAINT client_requests_handling_check CHECK (handling IN ('manual','supplier'));

ALTER TABLE public.conversation_messages DROP CONSTRAINT IF EXISTS conversation_messages_event_type_check;
ALTER TABLE public.conversation_messages ADD CONSTRAINT conversation_messages_event_type_check
  CHECK (event_type IN ('message','hub_shared','hub_revoked','started','closed','reopened','callback','qualified','forwarded','supplier_reply'));

CREATE TABLE IF NOT EXISTS public.client_request_consultations (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id       uuid NOT NULL REFERENCES public.client_requests(id) ON DELETE RESTRICT,
  supplier_id      uuid REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  channel          text NOT NULL CHECK (channel IN ('whatsapp','email','other','manual')),
  sent_by          uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  sent_at          timestamptz NOT NULL DEFAULT now(),
  outcome          text CHECK (outcome IN ('confirmed','more','unavailable')),
  item_label       text CHECK (char_length(item_label) BETWEEN 1 AND 300),
  cost_amount      numeric(14,2) CHECK (cost_amount > 0),
  cost_currency    text CHECK (cost_currency ~ '^[A-Z]{3}$'),
  weight_kg        numeric(8,3) CHECK (weight_kg > 0),
  delay_days       integer CHECK (delay_days BETWEEN 1 AND 365),
  valid_until      timestamptz,
  safety_critical  boolean,
  reply_message_id uuid REFERENCES public.conversation_messages(id) ON DELETE RESTRICT,
  replied_by       uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  replied_at       timestamptz,
  CHECK ((supplier_id IS NULL) = (channel = 'manual')),
  CHECK ((outcome IS NULL) = (replied_at IS NULL) AND (outcome IS NULL) = (replied_by IS NULL) AND (outcome IS NULL) = (reply_message_id IS NULL)),
  CHECK (outcome IS DISTINCT FROM 'confirmed' OR (item_label IS NOT NULL AND cost_amount IS NOT NULL AND cost_currency IS NOT NULL
    AND weight_kg IS NOT NULL AND delay_days IS NOT NULL AND valid_until IS NOT NULL AND safety_critical IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS client_request_consultations_request_idx ON public.client_request_consultations (request_id, sent_at DESC, id);

-- Une réponse enregistrée est un fait : une correction passe par une nouvelle consultation.
CREATE OR REPLACE FUNCTION public.client_request_consultation_guard() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF OLD.outcome IS NOT NULL OR NEW.request_id <> OLD.request_id OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id
     OR NEW.channel <> OLD.channel OR NEW.sent_by <> OLD.sent_by OR NEW.sent_at <> OLD.sent_at THEN
    RAISE EXCEPTION 'CLIENT_REQUEST_CONSULTATION_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS trg_client_request_consultation_guard ON public.client_request_consultations;
CREATE TRIGGER trg_client_request_consultation_guard BEFORE UPDATE ON public.client_request_consultations
  FOR EACH ROW EXECUTE FUNCTION public.client_request_consultation_guard();
