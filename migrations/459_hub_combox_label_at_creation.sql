-- @migration 459_hub_combox_label_at_creation.sql
-- @domain logistics
-- @purpose V35 #5239: the KOMBOX QR identity exists from box creation and never changes; destination relay is bound once at first fill.
-- A box has no destination before its first article is placed, so relais_id becomes nullable for COMBOX labels only.
ALTER TABLE public.hub_scan_labels ALTER COLUMN relais_id DROP NOT NULL;
ALTER TABLE public.hub_scan_labels DROP CONSTRAINT IF EXISTS chk_hub_scan_label_relay_required;
ALTER TABLE public.hub_scan_labels ADD CONSTRAINT chk_hub_scan_label_relay_required
  CHECK (target_type='COMBOX' OR relais_id IS NOT NULL);

CREATE OR REPLACE FUNCTION public.hub_scan_label_identity_immutable() RETURNS trigger AS $$
BEGIN
  IF NEW.qr_value IS DISTINCT FROM OLD.qr_value OR NEW.short_alias IS DISTINCT FROM OLD.short_alias
     OR NEW.target_type IS DISTINCT FROM OLD.target_type OR NEW.physical_unit_id IS DISTINCT FROM OLD.physical_unit_id
     OR NEW.allocation_id IS DISTINCT FROM OLD.allocation_id OR NEW.unit_number IS DISTINCT FROM OLD.unit_number
     OR NEW.market_id IS DISTINCT FROM OLD.market_id THEN
    RAISE EXCEPTION 'HUB_LABEL_IDENTITY_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF OLD.relais_id IS NOT NULL AND NEW.relais_id IS DISTINCT FROM OLD.relais_id THEN
    RAISE EXCEPTION 'HUB_LABEL_BOX_DESTINATION_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS hub_scan_labels_identity_immutable ON public.hub_scan_labels;
CREATE TRIGGER hub_scan_labels_identity_immutable BEFORE UPDATE ON public.hub_scan_labels
  FOR EACH ROW EXECUTE FUNCTION public.hub_scan_label_identity_immutable();
COMMENT ON COLUMN public.hub_scan_labels.relais_id IS
  'Relais de destination ; NULL seulement pour une COMBOX encore vide, lié une seule fois au premier remplissage.';

-- V35: poids brut positif de la KOMBOX, saisi à la fermeture (refus applicatif si absent ou <= 0).
ALTER TABLE public.hub_physical_units ADD COLUMN IF NOT EXISTS gross_weight_kg numeric(9,3);
ALTER TABLE public.hub_physical_units DROP CONSTRAINT IF EXISTS chk_hub_physical_units_gross_weight_positive;
ALTER TABLE public.hub_physical_units ADD CONSTRAINT chk_hub_physical_units_gross_weight_positive
  CHECK (gross_weight_kg IS NULL OR gross_weight_kg > 0);
