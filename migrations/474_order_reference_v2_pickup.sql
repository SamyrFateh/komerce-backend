-- @migration 474_order_reference_v2_pickup.sql
-- @domain orders
-- @purpose Exact V2 pickup proof in the existing authenticated client x relay session.
ALTER TABLE public.pickup_client_session_items ADD COLUMN IF NOT EXISTS reference_ordinal smallint;
ALTER TABLE public.pickup_client_session_items ADD COLUMN IF NOT EXISTS collection_scan_id uuid REFERENCES public.scans(id) ON DELETE RESTRICT;
ALTER TABLE public.pickup_client_session_items DROP CONSTRAINT IF EXISTS pickup_v2_received_unit_fk;
ALTER TABLE public.pickup_client_session_items ADD CONSTRAINT pickup_v2_received_unit_fk
 FOREIGN KEY(order_id,order_item_id,reference_ordinal)
 REFERENCES public.order_reference_unit_receipts(order_id,order_item_id,ordinal) ON DELETE RESTRICT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_pickup_v2_unit_once
 ON public.pickup_client_session_items(order_id,reference_ordinal) WHERE reference_ordinal IS NOT NULL;

CREATE OR REPLACE FUNCTION public.pickup_v2_session_unit_guard()
RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE session_status text;
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.reference_ordinal IS NOT NULL THEN
      SELECT status INTO session_status FROM public.pickup_client_sessions WHERE id=OLD.session_id;
      IF session_status='CONSUMED' OR OLD.collection_scan_id IS NOT NULL THEN
        RAISE EXCEPTION 'PICKUP_V2_UNIT_IMMUTABLE' USING ERRCODE='23514';
      END IF;
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' AND OLD.reference_ordinal IS NOT NULL THEN
    IF NEW.order_id IS DISTINCT FROM OLD.order_id OR NEW.order_item_id IS DISTINCT FROM OLD.order_item_id
      OR NEW.reference_ordinal IS DISTINCT FROM OLD.reference_ordinal OR NEW.label_id IS DISTINCT FROM OLD.label_id
      OR NEW.session_id IS DISTINCT FROM OLD.session_id OR NEW.scanned_by IS DISTINCT FROM OLD.scanned_by
      OR NEW.scanned_at IS DISTINCT FROM OLD.scanned_at OR OLD.collection_scan_id IS NOT NULL
      OR NEW.collection_scan_id IS NULL THEN
      RAISE EXCEPTION 'PICKUP_V2_UNIT_IMMUTABLE' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.scans c JOIN public.pickup_client_sessions s ON s.id=NEW.session_id
      WHERE c.id=NEW.collection_scan_id AND c.order_id=NEW.order_id
        AND c.step='collected' AND c.pickup_relais_id=s.relais_id AND s.status='CONSUMED'
    ) THEN RAISE EXCEPTION 'PICKUP_V2_COLLECTION_PROOF_INVALID' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF EXISTS(SELECT 1 FROM public.orders o WHERE o.id=NEW.order_id AND o.reference_v2_unit_count IS NOT NULL) THEN
    IF TG_OP<>'INSERT' OR NEW.reference_ordinal IS NULL OR NEW.collection_scan_id IS NOT NULL OR NOT EXISTS (
      SELECT 1 FROM public.order_reference_unit_receipts r
      JOIN public.orders o ON o.id=r.order_id
      JOIN public.pickup_client_sessions s ON s.id=NEW.session_id AND s.relais_id=o.relais_id AND s.user_id=o.user_id
      LEFT JOIN public.order_reference_unit_labels b ON b.order_id=r.order_id AND b.ordinal=r.ordinal
      WHERE r.order_id=NEW.order_id AND r.order_item_id=NEW.order_item_id AND r.ordinal=NEW.reference_ordinal
        AND s.status='OPEN' AND NEW.scanned_by IS NOT NULL
        AND ((r.shipment_receipt_id IS NOT NULL AND NEW.label_id=b.label_id)
          OR (r.local_scan_id IS NOT NULL AND NEW.label_id IS NULL))
    ) THEN RAISE EXCEPTION 'PICKUP_V2_EXACT_UNIT_REQUIRED' USING ERRCODE='23514'; END IF;
  ELSIF NEW.reference_ordinal IS NOT NULL OR NEW.collection_scan_id IS NOT NULL THEN
    RAISE EXCEPTION 'PICKUP_V2_LEGACY_UNIT_INVALID' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS pickup_v2_session_unit_guard ON public.pickup_client_session_items;
CREATE TRIGGER pickup_v2_session_unit_guard BEFORE INSERT OR UPDATE OR DELETE ON public.pickup_client_session_items
 FOR EACH ROW EXECUTE FUNCTION public.pickup_v2_session_unit_guard();

CREATE OR REPLACE FUNCTION public.pickup_v2_consumed_session_guard()
RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
 IF NEW.status='CONSUMED' AND EXISTS (
   SELECT 1 FROM public.pickup_client_session_items i WHERE i.session_id=NEW.id
   AND i.reference_ordinal IS NOT NULL AND i.collection_scan_id IS NULL
 ) THEN RAISE EXCEPTION 'PICKUP_V2_COLLECTION_PROOF_REQUIRED' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS pickup_v2_consumed_session_guard ON public.pickup_client_sessions;
CREATE CONSTRAINT TRIGGER pickup_v2_consumed_session_guard AFTER UPDATE ON public.pickup_client_sessions
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.pickup_v2_consumed_session_guard();

-- Prevent legacy quantity-only collection paths from bypassing the exact unit proof.
CREATE OR REPLACE FUNCTION public.pickup_v2_parcel_quantity_guard()
RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE parent_id uuid; total bigint; proof_count bigint;
BEGIN
 IF TG_OP='INSERT' AND COALESCE(NEW.qty_collected,0)=0 THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NEW.qty_collected IS NOT DISTINCT FROM OLD.qty_collected THEN RETURN NEW; END IF;
 SELECT o.id INTO parent_id FROM public.order_items i JOIN public.orders o ON o.id=i.order_id
  WHERE i.id=NEW.order_item_id AND o.reference_v2_unit_count IS NOT NULL FOR UPDATE OF o;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NEW.qty_collected<OLD.qty_collected THEN
   RAISE EXCEPTION 'PICKUP_V2_COLLECTION_PROOF_IMMUTABLE' USING ERRCODE='23514';
 END IF;
 SELECT COALESCE(SUM(pi.qty_collected),0)+NEW.qty_collected INTO total
  FROM public.parcel_items pi JOIN public.parcels p ON p.id=pi.parcel_id
  WHERE pi.order_item_id=NEW.order_item_id AND pi.id IS DISTINCT FROM NEW.id AND p.cancelled_at IS NULL;
 SELECT count(*) INTO proof_count FROM public.pickup_client_session_items i
  JOIN public.pickup_client_sessions s ON s.id=i.session_id AND s.status='CONSUMED'
  WHERE i.order_id=parent_id AND i.order_item_id=NEW.order_item_id AND i.reference_ordinal IS NOT NULL AND i.collection_scan_id IS NOT NULL;
 IF total>proof_count THEN RAISE EXCEPTION 'PICKUP_V2_COLLECTION_PROOF_REQUIRED' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS pickup_v2_parcel_quantity_guard ON public.parcel_items;
CREATE TRIGGER pickup_v2_parcel_quantity_guard BEFORE INSERT OR UPDATE OF qty_collected ON public.parcel_items
 FOR EACH ROW EXECUTE FUNCTION public.pickup_v2_parcel_quantity_guard();
CREATE OR REPLACE FUNCTION public.pickup_v2_order_completion_guard()
RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
 IF NEW.reference_v2_unit_count IS NOT NULL AND NEW.status::text IN ('collected','delivered')
 AND NEW.status IS DISTINCT FROM OLD.status
 AND (SELECT count(*) FROM public.pickup_client_session_items i
 JOIN public.pickup_client_sessions s ON s.id=i.session_id AND s.status='CONSUMED'
 WHERE i.order_id=NEW.id AND i.reference_ordinal IS NOT NULL AND i.collection_scan_id IS NOT NULL)<>NEW.reference_v2_unit_count
 THEN RAISE EXCEPTION 'PICKUP_V2_COLLECTION_PROOF_REQUIRED' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS pickup_v2_order_completion_guard ON public.orders;
CREATE TRIGGER pickup_v2_order_completion_guard BEFORE UPDATE OF status ON public.orders
 FOR EACH ROW EXECUTE FUNCTION public.pickup_v2_order_completion_guard();
