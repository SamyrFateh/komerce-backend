CREATE OR REPLACE FUNCTION public.hub_guard_physical_unit_update() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  active_count integer;
  market_count integer;
  destination_count integer;
  resolved_market_id uuid;
  resolved_destination_ref text;
  transition_ok boolean;
  resume_state text;
BEGIN
  IF OLD.market_id IS NOT NULL AND NEW.market_id IS DISTINCT FROM OLD.market_id THEN
    RAISE EXCEPTION 'hub_physical_unit_market_immutable';
  END IF;

  IF OLD.outcome_type IS NOT NULL AND NEW.outcome_type IS DISTINCT FROM OLD.outcome_type THEN
    RAISE EXCEPTION 'hub_physical_outcome_immutable';
  END IF;

  IF NEW.market_id IS DISTINCT FROM OLD.market_id AND NEW.state NOT IN ('PACKED', 'DISPATCHED') THEN IF NOT (OLD.market_id IS NULL AND NEW.market_id IS NOT NULL AND OLD.unit_type = 'MARKET_PARCEL' AND NEW.unit_type = OLD.unit_type AND OLD.state = 'RECEIVED' AND NEW.state = OLD.state AND OLD.created_by IS NOT NULL AND NEW.created_by = OLD.created_by AND OLD.outcome_type IS NULL AND NEW.outcome_type IS NULL AND EXISTS (SELECT 1 FROM markets m WHERE m.id = NEW.market_id) AND NOT EXISTS (SELECT 1 FROM hub_box_effective_placements p WHERE p.box_unit_id = OLD.id) AND (SELECT COUNT(*) FROM hub_custody_events e WHERE e.physical_unit_id = OLD.id AND e.details->>'creation' = 'true') = 1 AND EXISTS (SELECT 1 FROM hub_custody_events e WHERE e.physical_unit_id = OLD.id AND e.event_type = 'STATE_TRANSITION' AND e.from_state IS NULL AND e.to_state = 'RECEIVED' AND e.actor_id = OLD.created_by AND e.details->>'creation' = 'true' AND e.details->>'operator_created' = 'true' AND ((e.details->'workshop'->>'market_id' = NEW.market_id::text AND NULLIF(e.details->'workshop'->>'relay','') IS NOT NULL AND NULLIF(e.details->'workshop'->>'rail','') IS NOT NULL) OR (NOT (e.details ? 'workshop') AND e.details->>'authorized_market_id' = NEW.market_id::text)))) IS TRUE THEN RAISE EXCEPTION 'hub_market_only_derived_at_outbound'; END IF; END IF;

  IF NEW.state IS DISTINCT FROM OLD.state THEN
    IF OLD.state = 'QUARANTINED' THEN
      IF OLD.outcome_type IS NOT NULL THEN
        RAISE EXCEPTION 'hub_destructive_outcome_quarantine_terminal';
      END IF;

      IF EXISTS (
        SELECT 1
          FROM incidents i
         WHERE i.status IN ('open', 'investigating')
           AND i.details->>'physical_unit_id' = OLD.id::text
      ) THEN
        RAISE EXCEPTION 'hub_quarantine_incident_active';
      END IF;

      SELECT COALESCE(NULLIF(e.from_state, 'QUARANTINED'), 'RECEIVED')
        INTO resume_state
        FROM hub_custody_events e
       WHERE e.physical_unit_id = OLD.id
         AND e.event_type = 'QUARANTINE'
       ORDER BY e.created_at DESC, e.id DESC
       LIMIT 1;

      resume_state := COALESCE(resume_state, 'RECEIVED');
      transition_ok := NEW.state = resume_state;
    ELSE
      transition_ok := CASE OLD.state
        WHEN 'RECEIVED'        THEN NEW.state IN ('IDENTIFIED', 'QUARANTINED', 'SUPERSEDED')
        WHEN 'IDENTIFIED'      THEN NEW.state IN ('QUALITY_CHECKED', 'QUARANTINED', 'SUPERSEDED')
        WHEN 'QUALITY_CHECKED' THEN NEW.state IN ('LOCATED', 'QUARANTINED', 'SUPERSEDED')
        WHEN 'LOCATED'         THEN NEW.state IN ('ALLOCATED', 'QUARANTINED', 'SUPERSEDED')
        WHEN 'ALLOCATED'       THEN NEW.state IN ('PICKED', 'QUARANTINED', 'SUPERSEDED')
        WHEN 'PICKED'          THEN NEW.state IN ('PACKED', 'QUARANTINED', 'SUPERSEDED')
        WHEN 'PACKED'          THEN NEW.state IN ('DISPATCHED', 'QUARANTINED')
        WHEN 'DISPATCHED'      THEN NEW.state = 'QUARANTINED'
        ELSE false
      END;
    END IF;

    IF NOT transition_ok THEN
      RAISE EXCEPTION 'hub_physical_state_transition_invalid:%->%', OLD.state, NEW.state;
    END IF;
  END IF;

  IF NEW.state IN ('PACKED', 'DISPATCHED') THEN
    SELECT COUNT(*)::integer,
           COUNT(DISTINCT a.market_id)::integer,
           COUNT(DISTINCT a.destination_ref)::integer,
           MIN(a.market_id::text)::uuid,
           MIN(a.destination_ref)
      INTO active_count, market_count, destination_count, resolved_market_id, resolved_destination_ref
      FROM (
        SELECT p.allocation_id, p.quantity
          FROM hub_physical_unit_placements p
         WHERE NEW.unit_type = 'HANDLING_UNIT'
           AND p.physical_unit_id = NEW.id AND p.removed_at IS NULL
        UNION ALL
        SELECT p.allocation_id, p.quantity
          FROM hub_box_effective_placements p
         WHERE NEW.unit_type = 'MARKET_PARCEL' AND p.box_unit_id = NEW.id
      ) p
      JOIN hub_purchase_allocations a ON a.id = p.allocation_id;

    IF active_count = 0 THEN
      RAISE EXCEPTION 'hub_outbound_unit_empty';
    END IF;
    IF market_count <> 1 THEN
      RAISE EXCEPTION 'hub_outbound_market_not_homogeneous';
    END IF;
    IF destination_count <> 1 OR resolved_destination_ref IS NULL THEN
      RAISE EXCEPTION 'hub_outbound_destination_not_homogeneous';
    END IF;
    IF NEW.market_id IS NOT NULL AND NEW.market_id IS DISTINCT FROM resolved_market_id THEN
      RAISE EXCEPTION 'hub_outbound_market_snapshot_mismatch';
    END IF;

    NEW.market_id := resolved_market_id;
  END IF;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;
