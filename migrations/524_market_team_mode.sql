-- @migration 524_market_team_mode.sql
-- @domain    market-control-plane
-- @purpose   Un réglage par marché : « En équipe » (défaut) exige deux personnes sur cinq gestes sensibles ;
--            « Seul » laisse une même personne aller au bout. Montants, devises, preuves et soldes restent contrôlés.
--            Ce qui est fait seul se lit dans v_solo_operations, calculé depuis les faits : rien à déclarer, rien à effacer.
CREATE TABLE IF NOT EXISTS public.market_team_modes (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  market_id  uuid NOT NULL REFERENCES public.markets(id) ON DELETE RESTRICT,
  mode       text NOT NULL CHECK (mode IN ('SOLO','TEAM')),
  set_by     uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  set_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_market_team_modes_current ON public.market_team_modes (market_id, id DESC);
COMMENT ON TABLE public.market_team_modes IS 'Historique des réglages ; la dernière ligne d''un marché fait foi, aucune ligne = TEAM.';

CREATE TABLE IF NOT EXISTS public.solo_operation_reviews (
  kind        text NOT NULL CHECK (kind IN ('CASH_REFUND','MOBILE_REFUND','CASH_CONTROL','CASH_DESTINATION','BOX_HANDOVER')),
  ref_id      uuid NOT NULL,
  reviewed_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, ref_id)
);

CREATE OR REPLACE FUNCTION public.market_team_facts_immutable() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  RAISE EXCEPTION 'MARKET_TEAM_FACT_IMMUTABLE' USING ERRCODE = '23514';
END $f$;
DROP TRIGGER IF EXISTS trg_market_team_modes_immutable ON public.market_team_modes;
CREATE TRIGGER trg_market_team_modes_immutable BEFORE UPDATE OR DELETE ON public.market_team_modes
  FOR EACH ROW EXECUTE FUNCTION public.market_team_facts_immutable();
DROP TRIGGER IF EXISTS trg_solo_operation_reviews_immutable ON public.solo_operation_reviews;
CREATE TRIGGER trg_solo_operation_reviews_immutable BEFORE UPDATE OR DELETE ON public.solo_operation_reviews
  FOR EACH ROW EXECUTE FUNCTION public.market_team_facts_immutable();

CREATE OR REPLACE FUNCTION public.market_solo(p_market uuid) RETURNS boolean LANGUAGE sql STABLE AS $f$
  SELECT COALESCE((SELECT mode = 'SOLO' FROM public.market_team_modes WHERE market_id = p_market ORDER BY id DESC LIMIT 1), false)
$f$;

-- 1. Compte de dépôt : la règle des deux personnes passe de la contrainte au déclencheur, qui connaît le réglage.
ALTER TABLE public.market_cash_destinations DROP CONSTRAINT IF EXISTS market_cash_destinations_two_actors_chk;
ALTER TABLE public.market_cash_destinations DROP CONSTRAINT IF EXISTS market_cash_destinations_activation_chk;
ALTER TABLE public.market_cash_destinations ADD CONSTRAINT market_cash_destinations_activation_chk CHECK (
  (activated_by IS NULL AND activated_at IS NULL AND status IN ('PROPOSED', 'CLOSED'))
  OR (activated_by IS NOT NULL AND activated_at IS NOT NULL)
);
CREATE OR REPLACE FUNCTION public.market_cash_destinations_team_guard() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF NEW.activated_by = NEW.proposed_by AND NEW.activated_by IS DISTINCT FROM OLD.activated_by
     AND NOT public.market_solo(NEW.market_id) THEN
    RAISE EXCEPTION 'market_cash_destinations: le proposant n''active pas lui-même sa destination' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS trg_market_cash_destinations_team ON public.market_cash_destinations;
CREATE TRIGGER trg_market_cash_destinations_team BEFORE UPDATE ON public.market_cash_destinations
  FOR EACH ROW EXECUTE FUNCTION public.market_cash_destinations_team_guard();

-- 2. Espèces déposées : réception finale et contrôle.
CREATE OR REPLACE FUNCTION public.cash_custody_receipts_enforce()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  dep cash_deposits%ROWTYPE;
  rec cash_custody_receipts%ROWTYPE;
  tgt cash_custody_receipts%ROWTYPE;
  ctl cash_custody_receipts%ROWTYPE;
  reversed numeric;
  net_recv numeric;
  ctl_net numeric;
BEGIN
  SELECT * INTO dep FROM cash_deposits WHERE id = NEW.deposit_id FOR UPDATE;
  IF NOT FOUND OR dep.movement_kind = 'LEGACY' THEN
    RAISE EXCEPTION 'cash_custody_receipts: remise inconnue ou historique (aucune réception possible)' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM cash_custody_lock(dep.agent_id, dep.recipient_user_id);
  NEW.market_id := dep.market_id;

  IF NEW.kind IN ('RECEIVED', 'REFUSED') THEN
    IF dep.status <> 'pending' THEN
      RAISE EXCEPTION 'cash_custody_receipts: remise déjà résolue (%)', dep.status USING ERRCODE = 'check_violation';
    END IF;
    IF dep.movement_kind = 'TRANSFER' THEN
      IF NEW.actor_id <> dep.recipient_user_id THEN
        RAISE EXCEPTION 'cash_custody_receipts: seul le destinataire désigné reçoit ou refuse' USING ERRCODE = 'check_violation';
      END IF;
    ELSIF (NEW.actor_id = dep.agent_id AND NOT public.market_solo(dep.market_id))
       OR NOT (cash_custody_authorized(NEW.actor_id, dep.market_id)
               OR (public.market_solo(dep.market_id) AND EXISTS (SELECT 1 FROM public.users WHERE id = NEW.actor_id AND role = 'admin'))) THEN
      RAISE EXCEPTION 'cash_custody_receipts: réception finale par un tiers habilité, distinct du remettant' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.kind = 'RECEIVED' THEN
      IF NEW.received_currency IS NOT NULL AND NEW.received_currency <> dep.declared_currency THEN
        RAISE EXCEPTION 'cash_custody_receipts: devise figée % (reçu en %)', dep.declared_currency, NEW.received_currency USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.received_amount > dep.declared_amount THEN
        RAISE EXCEPTION 'cash_custody_receipts: reçu (%) > annoncé (%)', NEW.received_amount, dep.declared_amount USING ERRCODE = 'check_violation';
      END IF;
      NEW.received_currency := dep.declared_currency;
      NEW.fx_rate_to_kmf := dep.fx_rate_to_kmf;
      NEW.amount_kmf := CASE WHEN NEW.received_amount = dep.declared_amount THEN dep.amount_kmf
                             ELSE round(NEW.received_amount * dep.fx_rate_to_kmf, 2) END;
      IF NEW.amount_kmf > dep.amount_kmf OR NEW.amount_kmf <= 0 THEN
        RAISE EXCEPTION 'cash_custody_receipts: montant reçu en KMF hors bornes' USING ERRCODE = 'check_violation';
      END IF;
      IF dep.movement_kind = 'FINAL' AND char_length(btrim(COALESCE(NEW.proof_ref, ''))) < 3 THEN
        RAISE EXCEPTION 'cash_custody_receipts: preuve (référence) requise pour une réception finale' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  ELSIF NEW.kind = 'CONTROL' THEN
    IF dep.movement_kind <> 'FINAL' THEN
      RAISE EXCEPTION 'cash_custody_receipts: seul un transfert final se contrôle' USING ERRCODE = 'check_violation';
    END IF;
    SELECT * INTO rec FROM cash_custody_receipts WHERE deposit_id = dep.id AND kind = 'RECEIVED';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'cash_custody_receipts: aucune réception finale à contrôler' USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW.actor_id = dep.agent_id OR NEW.actor_id = rec.actor_id) AND NOT public.market_solo(dep.market_id) THEN
      RAISE EXCEPTION 'cash_custody_receipts: le contrôle exige un acteur distinct du remettant et du receveur' USING ERRCODE = 'check_violation';
    END IF;
    SELECT COALESCE(SUM(x.amount_kmf), 0) INTO reversed FROM cash_custody_receipts x WHERE x.reverses_id = rec.id;
    net_recv := rec.amount_kmf - reversed;
    IF NEW.amount_kmf > net_recv THEN
      RAISE EXCEPTION 'cash_custody_receipts: contrôlé (%) > reçu net (%)', NEW.amount_kmf, net_recv USING ERRCODE = 'check_violation';
    END IF;
  ELSE -- REVERSAL
    SELECT * INTO tgt FROM cash_custody_receipts WHERE id = NEW.reverses_id FOR UPDATE;
    IF NOT FOUND OR tgt.deposit_id <> dep.id OR tgt.kind NOT IN ('RECEIVED', 'CONTROL') THEN
      RAISE EXCEPTION 'cash_custody_receipts: contre-écriture d''une réception ou d''un contrôle de la même remise uniquement' USING ERRCODE = 'check_violation';
    END IF;
    SELECT COALESCE(SUM(x.amount_kmf), 0) INTO reversed FROM cash_custody_receipts x WHERE x.reverses_id = tgt.id;
    IF NEW.amount_kmf > tgt.amount_kmf - reversed THEN
      RAISE EXCEPTION 'cash_custody_receipts: contre-écriture (%) > reste de la cible (%)', NEW.amount_kmf, tgt.amount_kmf - reversed USING ERRCODE = 'check_violation';
    END IF;
    IF tgt.kind = 'RECEIVED' AND dep.movement_kind = 'FINAL' THEN
      SELECT * INTO ctl FROM cash_custody_receipts WHERE deposit_id = dep.id AND kind = 'CONTROL';
      IF FOUND THEN
        SELECT ctl.amount_kmf - COALESCE(SUM(x.amount_kmf), 0) INTO ctl_net FROM cash_custody_receipts x WHERE x.reverses_id = ctl.id;
        IF tgt.amount_kmf - reversed - NEW.amount_kmf < ctl_net THEN
          RAISE EXCEPTION 'cash_custody_receipts: contre-passer d''abord le contrôle (reçu net < contrôlé)' USING ERRCODE = 'check_violation';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END
$function$;

-- 3. Remboursement en espèces : l'administrateur peut autoriser et remettre, s'il détient vraiment les espèces.
ALTER TABLE public.local_cash_refund_authorizations DROP CONSTRAINT IF EXISTS cash_refund_dual_actor;
CREATE OR REPLACE FUNCTION public.guard_cash_refund_authorization()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE v_source public.local_item_refund_reservations%ROWTYPE;
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'CASH_REFUND_AUTH_APPEND_ONLY' USING ERRCODE='23514'; END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.status <> 'approved' THEN
      RAISE EXCEPTION 'CASH_REFUND_AUTH_MUST_START_APPROVED' USING ERRCODE='23514';
    END IF;
    SELECT * INTO v_source FROM public.local_item_refund_reservations WHERE id=NEW.reservation_id;
    IF v_source.id IS NULL OR v_source.order_id<>NEW.order_id OR v_source.market_id<>NEW.market_id
       OR v_source.payment_mode<>'cash_relais' OR v_source.currency<>'KMF' OR v_source.minor_unit<>0
       OR v_source.status<>'reserved' THEN
      RAISE EXCEPTION 'CASH_REFUND_INVALID_SOURCE' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=NEW.approved_by AND role='admin') THEN
      RAISE EXCEPTION 'CASH_REFUND_ADMIN_APPROVAL_REQUIRED' USING ERRCODE='23514';
    END IF;
    IF NEW.holder_id = NEW.approved_by THEN
      IF NOT public.market_solo(NEW.market_id) THEN
        RAISE EXCEPTION 'CASH_REFUND_DUAL_ACTOR' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.users u JOIN public.relais rel ON rel.id=u.relais_id
                   WHERE u.id=NEW.holder_id AND u.role='agent_relais' AND rel.market_id=NEW.market_id) THEN
      RAISE EXCEPTION 'CASH_REFUND_HOLDER_WRONG_MARKET' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.id,NEW.reservation_id,NEW.order_id,NEW.market_id,NEW.holder_id,NEW.approved_by,
      NEW.original_payer_proof_ref,NEW.identity_check_proof_ref,NEW.authorized_at)
     IS DISTINCT FROM
     (OLD.id,OLD.reservation_id,OLD.order_id,OLD.market_id,OLD.holder_id,OLD.approved_by,
      OLD.original_payer_proof_ref,OLD.identity_check_proof_ref,OLD.authorized_at) THEN
    RAISE EXCEPTION 'CASH_REFUND_AUTH_PROOF_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF OLD.status='approved' AND NEW.status='handoff_pending'
    AND NEW.handoff_started_at IS NOT NULL AND NEW.settled_at IS NULL THEN
    PERFORM public.cash_custody_lock(NEW.holder_id,NULL);
    RETURN NEW;
  END IF;
  IF OLD.status='handoff_pending' AND NEW.status='settled'
    AND NEW.handoff_started_at IS NOT DISTINCT FROM OLD.handoff_started_at
    AND NEW.settled_at IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.local_cash_refund_payouts WHERE authorization_id=NEW.id)
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'CASH_REFUND_AUTH_TRANSITION_FORBIDDEN' USING ERRCODE='23514';
END $function$;
CREATE OR REPLACE FUNCTION public.guard_cash_refund_payout()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE a public.local_cash_refund_authorizations%ROWTYPE;
        r public.local_item_refund_reservations%ROWTYPE;
        balance_kmf numeric;
BEGIN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'CASH_REFUND_PAYOUT_IMMUTABLE' USING ERRCODE='23514'; END IF;
  -- Order row is locked by the service before this row. Direct SQL must not bypass it.
  PERFORM 1 FROM public.orders WHERE id=NEW.order_id FOR UPDATE;
  SELECT * INTO a FROM public.local_cash_refund_authorizations WHERE id=NEW.authorization_id FOR UPDATE;
  SELECT * INTO r FROM public.local_item_refund_reservations WHERE id=NEW.reservation_id;
  IF a.id IS NULL OR r.id IS NULL OR a.status<>'handoff_pending' OR a.reservation_id<>r.id
     OR a.order_id<>NEW.order_id OR a.market_id<>NEW.market_id OR a.holder_id<>NEW.holder_id
     OR (a.approved_by=NEW.paid_by AND NOT public.market_solo(a.market_id)) OR NEW.paid_by<>NEW.holder_id
     OR r.order_id<>NEW.order_id OR r.market_id<>NEW.market_id
     OR r.payment_mode<>'cash_relais' OR r.currency<>'KMF' OR r.minor_unit<>0
     OR NEW.amount_kmf<>r.amount_kmf OR NEW.amount_kmf<>r.amount_minor::numeric THEN
    RAISE EXCEPTION 'CASH_REFUND_PAYOUT_INVALID_OR_UNATTESTED' USING ERRCODE='23514';
  END IF;
  PERFORM public.cash_custody_lock(NEW.holder_id,NULL);
  SELECT COALESCE(SUM(delta_kmf),0) INTO balance_kmf FROM public.cash_custody_movements
   WHERE holder_id=NEW.holder_id AND market_id=NEW.market_id;
  IF balance_kmf<NEW.amount_kmf THEN
    RAISE EXCEPTION 'CASH_REFUND_HOLDER_INSUFFICIENT_CUSTODY' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $function$;

-- 4. Remboursement Mobile Money : autoriser, envoyer, vérifier.
DO $d$
DECLARE c text;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint WHERE conrelid = 'public.local_mobile_refund_handoffs'::regclass
            AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%approved_by <> operator_id%' LOOP
    EXECUTE format('ALTER TABLE public.local_mobile_refund_handoffs DROP CONSTRAINT %I', c);
  END LOOP;
END $d$;
CREATE OR REPLACE FUNCTION public.guard_local_mobile_refund_handoff()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE r public.local_item_refund_reservations%ROWTYPE;
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'LOCAL_MOBILE_REFUND_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  SELECT * INTO r FROM public.local_item_refund_reservations WHERE id=NEW.reservation_id;
  PERFORM 1 FROM public.orders WHERE id=r.order_id AND payment_status='paid' FOR UPDATE;
  IF NOT FOUND OR r.payment_mode<>'mobile_money' OR NOT EXISTS (
    SELECT 1 FROM public.mobile_money_transactions t
     WHERE t.id::text=r.capture_ref AND t.order_id=r.order_id AND t.market_id=r.market_id
       AND t.provider=NEW.provider AND t.status='succeeded'
       AND t.currency=r.currency AND t.minor_unit=r.minor_unit AND t.amount_minor>=r.amount_minor
       AND t.external_transaction_id=NEW.source_capture_ref
       AND NULLIF(btrim(t.external_transaction_id),'') IS NOT NULL
       AND lower(btrim(t.external_transaction_id)) IS DISTINCT FROM lower(btrim(NEW.transfer_ref))
  ) THEN
    RAISE EXCEPTION 'LOCAL_MOBILE_REFUND_CAPTURE_INVALID' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.status='approved' AND
       (SELECT COUNT(*) FROM public.users WHERE role='admin' AND id IN (NEW.approved_by,NEW.operator_id))
         = 2 - (NEW.approved_by=NEW.operator_id AND public.market_solo(r.market_id))::int
    THEN RETURN NEW; END IF;
  ELSE
    IF (NEW.reservation_id,NEW.approved_by,NEW.operator_id,NEW.provider,NEW.payer_fingerprint,NEW.original_payer_proof_ref,NEW.source_capture_ref)
       IS DISTINCT FROM
       (OLD.reservation_id,OLD.approved_by,OLD.operator_id,OLD.provider,OLD.payer_fingerprint,OLD.original_payer_proof_ref,OLD.source_capture_ref)
    THEN RAISE EXCEPTION 'LOCAL_MOBILE_REFUND_APPROVAL_IMMUTABLE' USING ERRCODE='23514'; END IF;
    IF OLD.status='approved' AND NEW.status='transfer_pending' THEN RETURN NEW; END IF;
    IF OLD.status='transfer_pending' AND NEW.status='settled' AND NEW.started_at=OLD.started_at
       AND NEW.transfer_proof_ref<>NEW.original_payer_proof_ref
       AND NEW.transfer_ref<>NEW.source_capture_ref
       AND NEW.operator_verification_ref NOT IN (NEW.original_payer_proof_ref, NEW.transfer_proof_ref)
       AND (public.market_solo(r.market_id) OR (NEW.confirmed_by<>NEW.approved_by AND NEW.confirmed_by<>NEW.operator_id))
       AND NEW.settled_amount_minor=r.amount_minor AND NEW.settled_currency=r.currency
       AND NEW.settled_payee_fingerprint=NEW.payer_fingerprint
       AND EXISTS (SELECT 1 FROM public.users WHERE id=NEW.confirmed_by AND role='admin')
    THEN RETURN NEW; END IF;
  END IF;
  RAISE EXCEPTION 'LOCAL_MOBILE_REFUND_TRANSITION_FORBIDDEN' USING ERRCODE='23514';
END $function$;

-- 5. Remise du Hub au transitaire : règle tenue par services/hub-box-custody-scans.js.

-- Ce qu'une seule personne a fait de bout en bout, lu dans les faits eux-mêmes.
CREATE OR REPLACE VIEW public.v_solo_operations AS
  SELECT 'CASH_REFUND'::text AS kind, a.id AS ref_id, a.market_id, a.approved_by AS actor_id, p.disbursed_at AS occurred_at,
         o.reference AS label, p.amount_kmf::numeric AS amount, 'KMF'::text AS currency
    FROM public.local_cash_refund_authorizations a
    JOIN public.local_cash_refund_payouts p ON p.authorization_id = a.id
    JOIN public.orders o ON o.id = a.order_id
   WHERE a.approved_by = p.paid_by
  UNION ALL
  SELECT 'MOBILE_REFUND', h.reservation_id, r.market_id, h.confirmed_by, h.confirmed_at, o.reference,
         h.settled_amount_minor::numeric / power(10, r.minor_unit)::numeric, h.settled_currency
    FROM public.local_mobile_refund_handoffs h
    JOIN public.local_item_refund_reservations r ON r.id = h.reservation_id
    JOIN public.orders o ON o.id = r.order_id
   WHERE h.status = 'settled' AND h.confirmed_by IN (h.approved_by, h.operator_id)
  UNION ALL
  SELECT 'CASH_CONTROL', c.id, d.market_id, c.actor_id, c.created_at, d.deposit_ref, d.declared_amount::numeric, d.declared_currency
    FROM public.cash_custody_receipts c
    JOIN public.cash_deposits d ON d.id = c.deposit_id
    JOIN public.cash_custody_receipts rc ON rc.deposit_id = d.id AND rc.kind = 'RECEIVED'
   WHERE c.kind = 'CONTROL' AND c.actor_id IN (d.agent_id, rc.actor_id)
  UNION ALL
  SELECT 'CASH_DESTINATION', m.id, m.market_id, m.activated_by, m.activated_at, m.label, NULL::numeric, m.currency
    FROM public.market_cash_destinations m WHERE m.activated_by = m.proposed_by
  UNION ALL
  SELECT 'BOX_HANDOVER', a.id, s.market_id, a.actor_id, a.occurred_at, s.reference, NULL::numeric, NULL::text
    FROM public.hub_box_custody_scans a
    JOIN public.hub_box_custody_scans h ON h.shipment_id = a.shipment_id AND h.box_unit_id = a.box_unit_id
         AND h.event_type = 'HUB_HANDOVER' AND h.actor_id = a.actor_id
    JOIN public.international_shipments s ON s.id = a.shipment_id
   WHERE a.event_type = 'CARRIER_ACCEPTED';
COMMENT ON VIEW public.v_solo_operations IS 'Gestes sensibles menés par une seule personne ; à relire.';
