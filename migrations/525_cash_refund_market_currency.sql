-- @migration 525_cash_refund_market_currency.sql
-- @domain    refunds
-- @purpose   Remboursement en espèces dans la monnaie du marché (XAF…), et non plus seulement en KMF.
--            amount_minor / currency : somme rendue au client. amount_kmf : même dette dans le grand livre et la garde.
--            Aucune conversion ici : les deux montants viennent du paiement d'origine figé sur la commande.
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
       OR v_source.payment_mode<>'cash_relais'
       OR NOT EXISTS (SELECT 1 FROM public.markets m WHERE m.id=v_source.market_id AND m.currency=v_source.currency AND m.minor_unit=v_source.minor_unit)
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
     OR r.payment_mode<>'cash_relais'
     OR NOT EXISTS (SELECT 1 FROM public.markets m WHERE m.id=r.market_id AND m.currency=r.currency AND m.minor_unit=r.minor_unit)
     OR NEW.amount_kmf<>r.amount_kmf OR (r.currency='KMF' AND NEW.amount_kmf<>r.amount_minor::numeric) THEN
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

-- La liste « fait par une seule personne » montre la somme réellement rendue.
CREATE OR REPLACE VIEW public.v_solo_operations AS
 SELECT 'CASH_REFUND'::text AS kind,
    a.id AS ref_id,
    a.market_id,
    a.approved_by AS actor_id,
    p.disbursed_at AS occurred_at,
    o.reference AS label,
    r.amount_minor::numeric / power(10::double precision, r.minor_unit::double precision)::numeric AS amount,
    r.currency
   FROM local_cash_refund_authorizations a
     JOIN local_cash_refund_payouts p ON p.authorization_id = a.id
     JOIN local_item_refund_reservations r ON r.id = a.reservation_id
     JOIN orders o ON o.id = a.order_id
  WHERE a.approved_by = p.paid_by
UNION ALL
 SELECT 'MOBILE_REFUND'::text AS kind,
    h.reservation_id AS ref_id,
    r.market_id,
    h.confirmed_by AS actor_id,
    h.confirmed_at AS occurred_at,
    o.reference AS label,
    h.settled_amount_minor::numeric / power(10::double precision, r.minor_unit::double precision)::numeric AS amount,
    h.settled_currency AS currency
   FROM local_mobile_refund_handoffs h
     JOIN local_item_refund_reservations r ON r.id = h.reservation_id
     JOIN orders o ON o.id = r.order_id
  WHERE h.status = 'settled'::text AND (h.confirmed_by = h.approved_by OR h.confirmed_by = h.operator_id)
UNION ALL
 SELECT 'CASH_CONTROL'::text AS kind,
    c.id AS ref_id,
    d.market_id,
    c.actor_id,
    c.created_at AS occurred_at,
    d.deposit_ref AS label,
    d.declared_amount::numeric AS amount,
    d.declared_currency AS currency
   FROM cash_custody_receipts c
     JOIN cash_deposits d ON d.id = c.deposit_id
     JOIN cash_custody_receipts rc ON rc.deposit_id = d.id AND rc.kind = 'RECEIVED'::text
  WHERE c.kind = 'CONTROL'::text AND (c.actor_id = d.agent_id OR c.actor_id = rc.actor_id)
UNION ALL
 SELECT 'CASH_DESTINATION'::text AS kind,
    m.id AS ref_id,
    m.market_id,
    m.activated_by AS actor_id,
    m.activated_at AS occurred_at,
    m.label,
    NULL::numeric AS amount,
    m.currency
   FROM market_cash_destinations m
  WHERE m.activated_by = m.proposed_by
UNION ALL
 SELECT 'BOX_HANDOVER'::text AS kind,
    a.id AS ref_id,
    s.market_id,
    a.actor_id,
    a.occurred_at,
    s.reference AS label,
    NULL::numeric AS amount,
    NULL::text AS currency
   FROM hub_box_custody_scans a
     JOIN hub_box_custody_scans h ON h.shipment_id = a.shipment_id AND h.box_unit_id = a.box_unit_id AND h.event_type = 'HUB_HANDOVER'::text AND h.actor_id = a.actor_id
     JOIN international_shipments s ON s.id = a.shipment_id
  WHERE a.event_type = 'CARRIER_ACCEPTED'::text;
