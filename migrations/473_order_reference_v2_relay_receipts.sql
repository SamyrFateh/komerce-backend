-- @migration 473_order_reference_v2_relay_receipts.sql
-- @domain orders
-- @purpose Bind each reserved V2 unit to its actual relay receipt, never inferred from partial quantities.
CREATE TABLE IF NOT EXISTS public.order_reference_unit_receipts (
  order_id uuid NOT NULL,
  order_item_id uuid NOT NULL,
  ordinal smallint NOT NULL,
  shipment_receipt_id uuid REFERENCES public.international_shipment_relay_receipts(id) ON DELETE RESTRICT,
  local_scan_id uuid REFERENCES public.scans(id) ON DELETE RESTRICT,
  PRIMARY KEY(order_id,ordinal),
  UNIQUE(order_id,order_item_id,ordinal),
  FOREIGN KEY(order_id,order_item_id,ordinal)
    REFERENCES public.order_reference_units(order_id,order_item_id,ordinal) ON DELETE RESTRICT,
  CHECK ((shipment_receipt_id IS NULL) <> (local_scan_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_order_reference_unit_receipts_shipment ON public.order_reference_unit_receipts(shipment_receipt_id)
  WHERE shipment_receipt_id IS NOT NULL;
CREATE OR REPLACE FUNCTION public.order_reference_v2_receipt_scope_guard()
RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF NEW.shipment_receipt_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.international_shipment_relay_receipts r
      JOIN public.order_reference_unit_labels b ON b.order_id=NEW.order_id
        AND b.order_item_id=NEW.order_item_id AND b.ordinal=NEW.ordinal
      JOIN public.hub_scan_label_box_scans bs ON bs.label_id=b.label_id AND bs.removed_at IS NULL
      JOIN public.international_shipment_hub_units h ON h.shipment_id=r.shipment_id AND h.physical_unit_id=bs.box_unit_id
      JOIN public.orders o ON o.id=b.order_id
      JOIN public.order_items i ON i.id=b.order_item_id AND i.order_id=o.id
      JOIN public.hub_scan_labels l ON l.id=b.label_id AND l.allocation_id=bs.allocation_id
      WHERE r.id=NEW.shipment_receipt_id AND r.order_item_id=i.id AND r.received_qty>0
        AND r.relais_id=o.relais_id AND l.relais_id=o.relais_id AND l.market_id=o.market_id
        AND i.fulfillment_source='IMPORT' AND (r.box_unit_id IS NULL OR r.box_unit_id=bs.box_unit_id)
    ) THEN
      RAISE EXCEPTION 'ORDER_REFERENCE_V2_IMPORT_RECEIPT_SCOPE_INVALID' USING ERRCODE='23514';
    END IF;
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.scans s
    JOIN public.parcels p ON p.id=s.parcel_id AND p.order_id=s.order_id
    JOIN public.parcel_items pi ON pi.parcel_id=p.id AND pi.order_item_id=NEW.order_item_id
    JOIN public.orders o ON o.id=s.order_id
    JOIN public.order_items i ON i.id=pi.order_item_id AND i.order_id=o.id
    WHERE s.id=NEW.local_scan_id AND s.order_id=NEW.order_id AND s.step='relais_received'
      AND s.scanned_by IS NOT NULL AND p.relais_id=o.relais_id
      AND i.fulfillment_source='LOCAL_STOCK' AND pi.qty_received=i.quantity
      AND pi.quantity=i.quantity AND pi.qty_shipped=0
  ) THEN
    RAISE EXCEPTION 'ORDER_REFERENCE_V2_LOCAL_RECEIPT_SCOPE_INVALID' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS order_reference_v2_receipt_scope_guard ON public.order_reference_unit_receipts;
CREATE TRIGGER order_reference_v2_receipt_scope_guard BEFORE INSERT ON public.order_reference_unit_receipts
FOR EACH ROW EXECUTE FUNCTION public.order_reference_v2_receipt_scope_guard();
DROP TRIGGER IF EXISTS order_reference_v2_receipt_immutable ON public.order_reference_unit_receipts;
CREATE TRIGGER order_reference_v2_receipt_immutable BEFORE UPDATE OR DELETE ON public.order_reference_unit_receipts
FOR EACH ROW EXECUTE FUNCTION public.order_reference_v2_identity_immutable();

-- For every new V2 imported receipt the exact set must cover the attested quantity.
CREATE OR REPLACE FUNCTION public.order_reference_v2_receipt_coverage_guard()
RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE receipt public.international_shipment_relay_receipts%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME='international_shipment_relay_receipts' THEN
    receipt:=NEW;
  ELSE
    IF NEW.shipment_receipt_id IS NULL THEN RETURN NEW; END IF;
    SELECT * INTO receipt FROM public.international_shipment_relay_receipts WHERE id=NEW.shipment_receipt_id;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.order_items i JOIN public.orders o ON o.id=i.order_id
    WHERE i.id=receipt.order_item_id AND o.reference_v2_unit_count IS NOT NULL
  ) AND (SELECT count(*) FROM public.order_reference_unit_receipts u WHERE u.shipment_receipt_id=receipt.id)<>receipt.received_qty THEN
    RAISE EXCEPTION 'ORDER_REFERENCE_V2_RECEIPT_COVERAGE_INVALID' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS order_reference_v2_receipt_coverage_guard ON public.international_shipment_relay_receipts;
CREATE CONSTRAINT TRIGGER order_reference_v2_receipt_coverage_guard AFTER INSERT ON public.international_shipment_relay_receipts
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.order_reference_v2_receipt_coverage_guard();
DROP TRIGGER IF EXISTS order_reference_v2_unit_receipt_coverage_guard ON public.order_reference_unit_receipts;
CREATE CONSTRAINT TRIGGER order_reference_v2_unit_receipt_coverage_guard AFTER INSERT ON public.order_reference_unit_receipts
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.order_reference_v2_receipt_coverage_guard();
COMMENT ON TABLE public.order_reference_unit_receipts IS
 'Orders-owned immutable link between a reserved V2 unit and its actual canonical import or local relay receipt.';
