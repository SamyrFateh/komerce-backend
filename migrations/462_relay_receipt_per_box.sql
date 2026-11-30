-- @migration 462_relay_receipt_per_box.sql
-- @domain logistics
-- @purpose V35 #5239: l'attestation de réception relais devient additive par (expédition, article, KOMBOX).
-- Une même ligne de commande répartie sur deux KOMBOX qui arrivent à des moments différents se reçoit box par box,
-- sans attendre l'autre : la disponibilité reste la somme attestée moins ce qui est remis (lecteurs existants : SUM par article).
-- Les attestations historiques gardent box_unit_id NULL (attestation d'article pour toutes les KOMBOX de l'expédition).
ALTER TABLE public.international_shipment_relay_receipts
  ADD COLUMN IF NOT EXISTS box_unit_id uuid NULL REFERENCES public.hub_physical_units(id) ON DELETE RESTRICT;

-- Rétro-renseignement des attestations historiques dont l'article n'est que dans UNE KOMBOX de l'expédition.
-- (box_unit_id passe de NULL à une valeur, seule évolution autorisée par le trigger d'immuabilité ci-dessous.)
CREATE OR REPLACE FUNCTION public.shipment_relay_receipts_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE'
     OR NEW.shipment_id IS DISTINCT FROM OLD.shipment_id OR NEW.order_item_id IS DISTINCT FROM OLD.order_item_id
     OR NEW.relais_id IS DISTINCT FROM OLD.relais_id OR NEW.expected_qty IS DISTINCT FROM OLD.expected_qty
     OR NEW.received_qty IS DISTINCT FROM OLD.received_qty OR NEW.proof_ref IS DISTINCT FROM OLD.proof_ref
     OR NEW.received_at IS DISTINCT FROM OLD.received_at
     OR (OLD.box_unit_id IS NOT NULL AND NEW.box_unit_id IS DISTINCT FROM OLD.box_unit_id) THEN
    RAISE EXCEPTION 'shipment_relay_receipt_immutable: une attestation de réception relais ne se modifie ni ne se supprime' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

UPDATE public.international_shipment_relay_receipts r
   SET box_unit_id = x.box_unit_id
  FROM (
    SELECT rr.id, (array_agg(DISTINCT h.physical_unit_id))[1] AS box_unit_id, COUNT(DISTINCT h.physical_unit_id) AS boxes
      FROM public.international_shipment_relay_receipts rr
      JOIN public.international_shipment_hub_units h ON h.shipment_id = rr.shipment_id
      JOIN public.hub_box_effective_placements pl ON pl.box_unit_id = h.physical_unit_id
      JOIN public.hub_purchase_allocations a ON a.id = pl.allocation_id AND a.order_item_id = rr.order_item_id
     WHERE rr.box_unit_id IS NULL
     GROUP BY rr.id
  ) x
 WHERE r.id = x.id AND x.boxes = 1 AND r.box_unit_id IS NULL;

ALTER TABLE public.international_shipment_relay_receipts DROP CONSTRAINT IF EXISTS uq_shipment_relay_receipt;
CREATE UNIQUE INDEX IF NOT EXISTS uq_shipment_relay_receipt_box
  ON public.international_shipment_relay_receipts (shipment_id, order_item_id, COALESCE(box_unit_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- Garde : une attestation d'article sans KOMBOX (historique) exclut toute attestation par KOMBOX du même article, et inversement,
-- pour que la somme attestée ne compte jamais deux fois la même unité.
CREATE OR REPLACE FUNCTION public.shipment_relay_receipts_scope_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.box_unit_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.international_shipment_relay_receipts
                WHERE shipment_id = NEW.shipment_id AND order_item_id = NEW.order_item_id AND box_unit_id IS NOT NULL) THEN
      RAISE EXCEPTION 'shipment_relay_receipt_scope: attestation par KOMBOX déjà posée pour cet article' USING ERRCODE = '23514';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.international_shipment_relay_receipts
                 WHERE shipment_id = NEW.shipment_id AND order_item_id = NEW.order_item_id AND box_unit_id IS NULL) THEN
    RAISE EXCEPTION 'shipment_relay_receipt_scope: attestation d''article (sans KOMBOX) déjà posée' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_shipment_relay_receipts_scope ON public.international_shipment_relay_receipts;
CREATE TRIGGER trg_shipment_relay_receipts_scope
  BEFORE INSERT ON public.international_shipment_relay_receipts
  FOR EACH ROW EXECUTE FUNCTION public.shipment_relay_receipts_scope_guard();

CREATE INDEX IF NOT EXISTS idx_shipment_relay_receipts_box ON public.international_shipment_relay_receipts (box_unit_id) WHERE box_unit_id IS NOT NULL;
