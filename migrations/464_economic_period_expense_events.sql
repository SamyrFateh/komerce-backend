-- @migration 464_economic_period_expense_events.sql
-- @domain economic-engine
-- @purpose V13 documented non-transactional period expense, split without double count.
-- New authority for the variable period component only. The fixed component
-- remains an economic_structure_cost_events fact; its link is mandatory.
-- No seed, no legacy amount migration, no activation or allocation to SKUs.
ALTER TABLE public.economic_cost_posts DROP CONSTRAINT economic_cost_post_structure_fixed;
ALTER TABLE public.economic_cost_posts ADD CONSTRAINT economic_cost_post_structure_component
  CHECK (structure_charge_id IS NULL OR economic_nature IN ('FIXED','MIXED'));

CREATE TABLE public.economic_period_expense_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.economic_cost_posts(id) ON DELETE RESTRICT,
  market_id uuid REFERENCES public.markets(id) ON DELETE RESTRICT,
  period_start date NOT NULL CHECK (EXTRACT(DAY FROM period_start)=1),
  event_kind text NOT NULL CHECK (event_kind IN ('ACCRUAL','REVERSAL')),
  adjusts_event_id uuid UNIQUE REFERENCES public.economic_period_expense_events(id) ON DELETE RESTRICT,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  total_native numeric(18,4) NOT NULL,
  fixed_native numeric(18,4) NOT NULL,
  variable_native numeric(18,4) NOT NULL,
  total_kmf numeric(18,2) NOT NULL,
  fixed_kmf numeric(18,2) NOT NULL,
  variable_kmf numeric(18,2) NOT NULL,
  fx_rate_to_kmf numeric(18,6) NOT NULL CHECK (fx_rate_to_kmf>0 AND fx_rate_to_kmf<>'NaN'::numeric),
  fx_legs jsonb NOT NULL CHECK (jsonb_typeof(fx_legs)='array'),
  fx_as_of timestamptz NOT NULL,
  fixed_event_id uuid UNIQUE REFERENCES public.economic_structure_cost_events(id) ON DELETE RESTRICT,
  evidence_ref text NOT NULL UNIQUE CHECK (char_length(btrim(evidence_ref)) BETWEEN 3 AND 1000),
  split_evidence_ref text NOT NULL CHECK (char_length(btrim(split_evidence_ref)) BETWEEN 3 AND 1000),
  non_overlap_evidence_ref text NOT NULL CHECK (char_length(btrim(non_overlap_evidence_ref)) BETWEEN 3 AND 1000),
  recorded_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CHECK (total_native<>'NaN'::numeric AND fixed_native<>'NaN'::numeric AND variable_native<>'NaN'::numeric
    AND total_kmf<>'NaN'::numeric AND fixed_kmf<>'NaN'::numeric AND variable_kmf<>'NaN'::numeric),
  CHECK (total_native=fixed_native+variable_native AND total_kmf=fixed_kmf+variable_kmf),
  CHECK ((fixed_native=0 AND fixed_kmf=0 AND fixed_event_id IS NULL)
    OR (fixed_native<>0 AND fixed_kmf<>0 AND fixed_event_id IS NOT NULL)),
  CHECK ((variable_native=0)=(variable_kmf=0)),
  CHECK (currency<>'KMF' OR (fx_rate_to_kmf=1 AND total_native=total_kmf AND fixed_native=fixed_kmf AND variable_native=variable_kmf)),
  CHECK ((event_kind='ACCRUAL' AND adjusts_event_id IS NULL AND total_native>0 AND total_kmf>0
      AND fixed_native>=0 AND variable_native>=0 AND fixed_kmf>=0 AND variable_kmf>=0)
    OR (event_kind='REVERSAL' AND adjusts_event_id IS NOT NULL AND total_native<0 AND total_kmf<0
      AND fixed_native<=0 AND variable_native<=0 AND fixed_kmf<=0 AND variable_kmf<=0))
);
CREATE INDEX idx_economic_period_expense_scope_period ON public.economic_period_expense_events(market_id,period_start,post_id);
COMMENT ON TABLE public.economic_period_expense_events IS 'Canonical variable period residual and conserved split proof. fixed_kmf and total_kmf are reconciliation metadata; only variable_kmf is additive to the existing N3 fixed journal.';

CREATE FUNCTION public.reject_period_expense_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'economic_period_expense_append_only' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER trg_period_expense_immutable BEFORE UPDATE OR DELETE ON public.economic_period_expense_events
FOR EACH ROW EXECUTE FUNCTION public.reject_period_expense_mutation();

-- Serialize document-line identity against the existing fixed journal too.
-- A period expense may share evidence only with its paired N3 component.
CREATE FUNCTION public.lock_structure_expense_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.evidence_ref,5280));
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_structure_expense_evidence_lock BEFORE INSERT ON public.economic_structure_cost_events
FOR EACH ROW EXECUTE FUNCTION public.lock_structure_expense_evidence();

-- Exact document-line reuse across canonical sources is a conflict, not a
-- new allocation. Human review still covers aliases/non-identical source refs.
CREATE FUNCTION public.period_expense_operational_conflict(proof text) RETURNS boolean
LANGUAGE sql STABLE AS $period_proof$
  SELECT EXISTS(SELECT 1 FROM public.international_shipment_charges WHERE proof_ref=proof)
    OR EXISTS(SELECT 1 FROM public.supplier_payment_settlements WHERE proof_ref=proof)
    OR EXISTS(SELECT 1 FROM public.economic_risk_cost_events WHERE evidence_ref=proof)
    OR EXISTS(SELECT 1 FROM public.order_cost_entry_events WHERE event_type IN ('manual_cost_entered','manual_cost_corrected')
      AND (provenance=proof OR reason=proof))
    OR EXISTS(SELECT 1 FROM public.order_item_real_cost_allocations WHERE is_actual AND provenance=proof);
$period_proof$;
CREATE FUNCTION public.guard_period_expense() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  post_nature text;
  owner_market uuid;
  charge uuid;
  fact public.economic_structure_cost_events%ROWTYPE;
  original public.economic_period_expense_events%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.evidence_ref,5280));
  SELECT p.economic_nature,c.market_id,p.structure_charge_id INTO STRICT post_nature,owner_market,charge
    FROM public.economic_cost_posts p JOIN public.economic_cost_centers c ON c.id=p.center_id
    WHERE p.id=NEW.post_id FOR SHARE OF p,c;
  IF post_nature NOT IN ('MIXED','VARIABLE') OR owner_market IS DISTINCT FROM NEW.market_id
    OR (post_nature='VARIABLE' AND (NEW.fixed_native<>0 OR NEW.fixed_kmf<>0 OR NEW.fixed_event_id IS NOT NULL)) THEN
    RAISE EXCEPTION 'economic_period_expense_scope_mismatch' USING ERRCODE='23514';
  END IF;
  IF NEW.event_kind='ACCRUAL' AND public.period_expense_operational_conflict(NEW.evidence_ref) THEN
    RAISE EXCEPTION 'economic_period_expense_operational_overlap' USING ERRCODE='23514';
  END IF;
  IF NEW.fixed_event_id IS NOT NULL THEN
    SELECT * INTO STRICT fact FROM public.economic_structure_cost_events WHERE id=NEW.fixed_event_id;
    IF fact.charge_id IS DISTINCT FROM charge OR fact.market_id IS DISTINCT FROM NEW.market_id
      OR fact.scope_kind<>(CASE WHEN NEW.market_id IS NULL THEN 'GROUP' ELSE 'MARKET_DIRECT' END)
      OR fact.event_kind<>NEW.event_kind OR fact.currency<>NEW.currency
      OR fact.amount_original<>NEW.fixed_native OR fact.amount_kmf<>NEW.fixed_kmf
      OR fact.fx_rate_to_kmf<>NEW.fx_rate_to_kmf OR fact.evidence_ref<>NEW.evidence_ref
      OR fact.recorded_by<>NEW.recorded_by
      OR fact.economic_from<>(NEW.period_start::timestamp AT TIME ZONE 'UTC')
      OR fact.economic_to<>((NEW.period_start+interval '1 month') AT TIME ZONE 'UTC') THEN
      RAISE EXCEPTION 'economic_period_expense_fixed_component_mismatch' USING ERRCODE='23514';
    END IF;
  END IF;
  IF EXISTS(SELECT 1 FROM public.economic_structure_cost_events e WHERE e.evidence_ref=NEW.evidence_ref
      AND e.id IS DISTINCT FROM NEW.fixed_event_id) THEN
    RAISE EXCEPTION 'economic_period_expense_evidence_already_recognized' USING ERRCODE='23514';
  END IF;
  IF NEW.event_kind='REVERSAL' THEN
    SELECT * INTO STRICT original FROM public.economic_period_expense_events WHERE id=NEW.adjusts_event_id FOR SHARE;
    IF original.event_kind<>'ACCRUAL' OR original.post_id<>NEW.post_id
      OR original.market_id IS DISTINCT FROM NEW.market_id OR original.period_start<>NEW.period_start
      OR original.currency<>NEW.currency OR original.fx_rate_to_kmf<>NEW.fx_rate_to_kmf
      OR original.fx_legs<>NEW.fx_legs OR original.fx_as_of<>NEW.fx_as_of
      OR NEW.total_native<>-original.total_native OR NEW.fixed_native<>-original.fixed_native
      OR NEW.variable_native<>-original.variable_native OR NEW.total_kmf<>-original.total_kmf
      OR NEW.fixed_kmf<>-original.fixed_kmf OR NEW.variable_kmf<>-original.variable_kmf
      OR (NEW.fixed_event_id IS NOT NULL AND fact.adjusts_event_id IS DISTINCT FROM original.fixed_event_id) THEN
      RAISE EXCEPTION 'economic_period_expense_reversal_mismatch' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_period_expense_guard BEFORE INSERT ON public.economic_period_expense_events
FOR EACH ROW EXECUTE FUNCTION public.guard_period_expense();

-- Defer until both components of the same transaction exist. Generic N3
-- routes cannot silently post an unsplit actual on a mixed V13 reference.
CREATE FUNCTION public.guard_structure_expense_pair() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM public.economic_cost_posts p WHERE p.structure_charge_id=NEW.charge_id AND p.economic_nature='MIXED')
     AND NOT EXISTS(SELECT 1 FROM public.economic_period_expense_events e WHERE e.fixed_event_id=NEW.id) THEN
    RAISE EXCEPTION 'economic_mixed_structure_requires_period_pair' USING ERRCODE='23514';
  END IF;
  IF EXISTS(SELECT 1 FROM public.economic_period_expense_events e WHERE e.evidence_ref=NEW.evidence_ref
     AND e.fixed_event_id IS DISTINCT FROM NEW.id) THEN
    RAISE EXCEPTION 'economic_period_expense_evidence_already_recognized' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE CONSTRAINT TRIGGER trg_structure_expense_pair AFTER INSERT ON public.economic_structure_cost_events
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.guard_structure_expense_pair();

CREATE FUNCTION public.guard_period_post_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM public.economic_period_expense_events e WHERE e.post_id=OLD.id)
    AND (NEW.center_id<>OLD.center_id OR NEW.family_id<>OLD.family_id OR NEW.code<>OLD.code
      OR NEW.economic_nature<>OLD.economic_nature OR
      (OLD.structure_charge_id IS NOT NULL AND NEW.structure_charge_id IS DISTINCT FROM OLD.structure_charge_id)) THEN
    RAISE EXCEPTION 'economic_period_post_identity_immutable' USING ERRCODE='23514';
  END IF;
  IF NEW.economic_nature='MIXED' AND NEW.structure_charge_id IS NOT NULL
    AND NEW.structure_charge_id IS DISTINCT FROM OLD.structure_charge_id
    AND EXISTS(SELECT 1 FROM public.economic_structure_cost_events e WHERE e.charge_id=NEW.structure_charge_id
      AND NOT EXISTS(SELECT 1 FROM public.economic_period_expense_events p WHERE p.fixed_event_id=e.id AND p.post_id=NEW.id)) THEN
    RAISE EXCEPTION 'economic_mixed_reference_has_unpaired_facts' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_period_post_identity BEFORE UPDATE OF center_id,family_id,code,economic_nature,structure_charge_id ON public.economic_cost_posts
FOR EACH ROW EXECUTE FUNCTION public.guard_period_post_identity();

-- Explicit month/scope review of the immutable variable period fact set.
CREATE TABLE public.economic_period_expense_reviews (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  market_id uuid REFERENCES public.markets(id) ON DELETE RESTRICT,
  period_start date NOT NULL CHECK (EXTRACT(DAY FROM period_start)=1),
  evidence_hash text NOT NULL CHECK (evidence_hash ~ '^[a-f0-9]{64}$'),
  evidence_ref text NOT NULL CHECK (char_length(btrim(evidence_ref)) BETWEEN 3 AND 1000),
  recorded_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE NULLS NOT DISTINCT (market_id,period_start,evidence_hash)
);
CREATE TRIGGER trg_period_expense_review_immutable BEFORE UPDATE OR DELETE ON public.economic_period_expense_reviews
FOR EACH ROW EXECUTE FUNCTION public.reject_period_expense_mutation();
-- Mixed invoices must be matched whole, not via a second consumption of N3.
CREATE FUNCTION public.guard_mixed_commitment_consumption() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.kind='CONSUME_STRUCTURE' AND EXISTS(
    SELECT 1 FROM public.economic_period_expense_events e WHERE e.fixed_event_id=NEW.structure_event_id
  ) THEN
    RAISE EXCEPTION 'economic_mixed_commitment_requires_whole_fact' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_mixed_commitment_consumption BEFORE INSERT ON public.economic_cost_commitment_movements
FOR EACH ROW EXECUTE FUNCTION public.guard_mixed_commitment_consumption();

-- Extend the existing commitment journal (not a parallel commitment writer).
ALTER TABLE public.economic_cost_commitment_movements
  ADD COLUMN period_expense_event_id uuid REFERENCES public.economic_period_expense_events(id) ON DELETE RESTRICT;
ALTER TABLE public.economic_cost_commitment_movements
  DROP CONSTRAINT economic_cost_commitment_movements_kind_check,
  DROP CONSTRAINT economic_cost_commitment_movements_check,
  ADD CONSTRAINT economic_cost_commitment_movement_kind_v13 CHECK (kind IN ('RELEASE','CONSUME_STRUCTURE','CONSUME_PERIOD_EXPENSE')),
  ADD CONSTRAINT economic_cost_commitment_movement_fact_v13 CHECK (
    (kind='RELEASE' AND structure_event_id IS NULL AND period_expense_event_id IS NULL)
    OR (kind='CONSUME_STRUCTURE' AND structure_event_id IS NOT NULL AND period_expense_event_id IS NULL)
    OR (kind='CONSUME_PERIOD_EXPENSE' AND structure_event_id IS NULL AND period_expense_event_id IS NOT NULL));
CREATE INDEX idx_economic_commitment_period_fact ON public.economic_cost_commitment_movements(period_expense_event_id);
-- The old trigger continues to enforce commitment capacity for every kind.
-- The new trigger checks whole-invoice capacity and scope under a fact lock.
CREATE FUNCTION public.guard_period_commitment_fact() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  k public.economic_cost_commitments%ROWTYPE;
  fact public.economic_period_expense_events%ROWTYPE;
  owner_market uuid;
  used numeric;
BEGIN
  IF NEW.kind<>'CONSUME_PERIOD_EXPENSE' THEN RETURN NEW; END IF;
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'economic_commitment_isolation_unsupported' USING ERRCODE='23514';
  END IF;
  SELECT * INTO STRICT k FROM public.economic_cost_commitments WHERE id=NEW.commitment_id FOR UPDATE;
  SELECT * INTO STRICT fact FROM public.economic_period_expense_events WHERE id=NEW.period_expense_event_id FOR UPDATE;
  SELECT c.market_id INTO STRICT owner_market FROM public.economic_cost_posts p
    JOIN public.economic_cost_centers c ON c.id=p.center_id WHERE p.id=k.post_id;
  IF fact.post_id<>k.post_id OR fact.market_id IS DISTINCT FROM owner_market OR fact.period_start<>k.period_start
    OR fact.currency<>k.currency OR fact.event_kind<>'ACCRUAL'
    OR EXISTS(SELECT 1 FROM public.economic_period_expense_events e WHERE e.adjusts_event_id=fact.id) THEN
    RAISE EXCEPTION 'economic_commitment_fact_mismatch_or_correction' USING ERRCODE='23514';
  END IF;
  SELECT COALESCE(SUM(amount_native),0) INTO used FROM public.economic_cost_commitment_movements WHERE period_expense_event_id=fact.id;
  IF used+NEW.amount_native>fact.total_native THEN
    RAISE EXCEPTION 'economic_commitment_fact_overallocation' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trg_period_commitment_fact BEFORE INSERT ON public.economic_cost_commitment_movements
FOR EACH ROW EXECUTE FUNCTION public.guard_period_commitment_fact();
