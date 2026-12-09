-- @migration 468_purchasing_bounded_retry.sql
-- @domain purchasing
-- @purpose Lot B : etat de relance borne par article d'achat en echec (table dediee), depart prevu d'expedition (nullable),
--          delai fournisseur->Hub par fournisseur (nullable), marge Hub et delai par defaut en business_rules. Idempotent, aucune donnee metier modifiee.
-- Retour arriere (manuel ; retirer d'abord les evenements planned_departure_set) :
--   DROP TABLE IF EXISTS purchasing_retry_state;
--   ALTER TABLE international_shipments DROP COLUMN IF EXISTS planned_departure_at;
--   ALTER TABLE suppliers DROP COLUMN IF EXISTS hub_transit_hours;
--   (restaurer les 2 contraintes international_shipment_events sans 'planned_departure_set')
--   DELETE FROM business_rules WHERE key IN ('PURCHASING_SUPPLIER_TO_HUB_DEFAULT_HOURS','PURCHASING_HUB_MARGIN_HOURS');
CREATE TABLE IF NOT EXISTS purchasing_retry_state (
  order_item_id     uuid PRIMARY KEY REFERENCES order_items(id) ON DELETE CASCADE,
  order_id          uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  first_failed_at   timestamptz NOT NULL,
  attempts          integer NOT NULL DEFAULT 1 CHECK (attempts >= 1),
  next_retry_at     timestamptz,
  last_outcome      text NOT NULL CHECK (last_outcome IN ('retry', 'definitive')),
  last_error_class  text,
  last_error_message text,
  deadline_at       timestamptz NOT NULL,
  stopped_at        timestamptz,
  fallback_alerted_at timestamptz,
  blocked_alerted_at  timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_purchasing_retry_state_due
  ON purchasing_retry_state (next_retry_at) WHERE stopped_at IS NULL;

ALTER TABLE international_shipments ADD COLUMN IF NOT EXISTS planned_departure_at timestamptz;
ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS hub_transit_hours integer CHECK (hub_transit_hours IS NULL OR hub_transit_hours >= 0);

INSERT INTO business_rules (key, category, label_fr, description, value, value_type, min_value, max_value, is_active)
SELECT v.key, 'purchasing', v.label_fr, v.description, v.value::jsonb, 'number', 0, 720, TRUE
FROM (VALUES
  ('PURCHASING_SUPPLIER_TO_HUB_DEFAULT_HOURS', 'Delai fournisseur vers Hub par defaut (h)',
   'Utilise pour l''echeance des relances d''achat quand le fournisseur n''a pas de delai propre.', '{"value": 120}'),
  ('PURCHASING_HUB_MARGIN_HOURS', 'Marge Hub avant depart (h)',
   'Marge retiree de l''echeance des relances d''achat avant le depart prevu de l''expedition.', '{"value": 48}')
) AS v(key, label_fr, description, value)
WHERE NOT EXISTS (SELECT 1 FROM business_rules b WHERE b.key = v.key);

-- Audit du depart previsionnel : nouvel evenement, sans preuve exigee (comme opened/box_*).
ALTER TABLE international_shipment_events DROP CONSTRAINT IF EXISTS international_shipment_events_event_type_check;
ALTER TABLE international_shipment_events ADD CONSTRAINT international_shipment_events_event_type_check
  CHECK (event_type = ANY (ARRAY['created','opened','box_attached','box_detached','stage_changed','tracking_updated','freight_recorded','customs_linked','customs_amount_confirmed','planned_departure_set']));
ALTER TABLE international_shipment_events DROP CONSTRAINT IF EXISTS chk_international_events_evidence;
ALTER TABLE international_shipment_events ADD CONSTRAINT chk_international_events_evidence
  CHECK (((event_type = ANY (ARRAY['opened','box_attached','box_detached','planned_departure_set']) AND proof_ref IS NULL)
      OR (event_type <> ALL (ARRAY['opened','box_attached','box_detached','planned_departure_set']) AND proof_ref IS NOT NULL AND length(btrim(proof_ref)) > 0)));
