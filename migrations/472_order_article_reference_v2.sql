-- @migration 472_order_article_reference_v2.sql
-- @domain orders
-- @purpose Nomenclature V2 #5741 / doctrine #5740. Reservation atomique, identites
--         unitaires immuables, rattachement explicite aux QR recus. Aucun backfill.
--         Migration additive ; les references K+6, V1 et G6 restent inchangees.

-- The legacy three-character group stays valid. A V2 internal wave uses a
-- letter and UUID-derived token, never the commercial order root.
ALTER TABLE public.order_delivery_waves DROP CONSTRAINT IF EXISTS chk_order_wave_client_code;
ALTER TABLE public.order_delivery_waves ADD CONSTRAINT chk_order_wave_client_code
  CHECK (client_code ~ '^[A-Z]([A-HJ-NP-Z2-9]{2}|:[0-9a-f]{32})$');

-- Freeze the total purchased count on the parent. Legacy orders keep NULL.
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS reference_v2_unit_count smallint;
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS order_reference_v2_count_shape;
ALTER TABLE public.orders ADD CONSTRAINT order_reference_v2_count_shape CHECK (
  (reference ~ '^[A-Z]{2}-[A-Z]{2}(0[1-9]|[1-9][0-9])-[A-Z][A-HJ-NP-Z2-9]{4}00$'
     AND reference_v2_unit_count IS NOT NULL AND reference_v2_unit_count BETWEEN 1 AND 99)
  OR (reference !~ '^[A-Z]{2}-[A-Z]{2}(0[1-9]|[1-9][0-9])-[A-Z][A-HJ-NP-Z2-9]{4}00$'
     AND reference_v2_unit_count IS NULL)
);

CREATE TABLE IF NOT EXISTS public.order_reference_v2_cursors (
  market_id uuid NOT NULL REFERENCES public.markets(id) ON DELETE RESTRICT,
  relais_id uuid NOT NULL REFERENCES public.relais(id) ON DELETE RESTRICT,
  letter text NOT NULL CHECK (letter ~ '^[A-Z]$'),
  next_index integer NOT NULL CHECK (next_index BETWEEN 1 AND 1048576),
  code_offset integer NOT NULL CHECK (code_offset BETWEEN 0 AND 1048575),
  PRIMARY KEY (market_id,relais_id,letter)
);

CREATE OR REPLACE FUNCTION public.order_reference_v2_cursor_guard()
RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF TG_OP='DELETE' THEN
    RAISE EXCEPTION 'ORDER_REFERENCE_V2_CURSOR_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' THEN
    IF NEW.next_index<>1 OR NOT EXISTS (
      SELECT 1 FROM public.relais r WHERE r.id=NEW.relais_id AND r.market_id=NEW.market_id
    ) THEN
      RAISE EXCEPTION 'ORDER_REFERENCE_V2_CURSOR_SCOPE_INVALID' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.market_id IS DISTINCT FROM OLD.market_id OR
        NEW.relais_id IS DISTINCT FROM OLD.relais_id OR
        NEW.letter IS DISTINCT FROM OLD.letter OR
        NEW.code_offset IS DISTINCT FROM OLD.code_offset OR
        NEW.next_index<>OLD.next_index+1 THEN
    RAISE EXCEPTION 'ORDER_REFERENCE_V2_CURSOR_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS order_reference_v2_cursor_guard ON public.order_reference_v2_cursors;
CREATE TRIGGER order_reference_v2_cursor_guard
BEFORE INSERT OR UPDATE OR DELETE ON public.order_reference_v2_cursors
FOR EACH ROW EXECUTE FUNCTION public.order_reference_v2_cursor_guard();

-- One planned unit per sold quantity; a physical label is NOT issued here.
-- The commercial reference is derived only from orders.reference + ordinal.
CREATE TABLE IF NOT EXISTS public.order_reference_units (
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  order_item_id uuid NOT NULL REFERENCES public.order_items(id) ON DELETE RESTRICT,
  ordinal smallint NOT NULL CHECK (ordinal BETWEEN 1 AND 99),
  item_ordinal smallint NOT NULL CHECK (item_ordinal BETWEEN 1 AND 99),
  PRIMARY KEY(order_id,ordinal),
  UNIQUE(order_item_id,item_ordinal),
  UNIQUE(order_id,order_item_id,ordinal)
);

CREATE TABLE IF NOT EXISTS public.order_reference_unit_labels (
  order_id uuid NOT NULL,
  order_item_id uuid NOT NULL,
  ordinal smallint NOT NULL,
  label_id uuid NOT NULL UNIQUE REFERENCES public.hub_scan_labels(id) ON DELETE RESTRICT,
  PRIMARY KEY(order_id,ordinal),
  FOREIGN KEY(order_id,order_item_id,ordinal)
    REFERENCES public.order_reference_units(order_id,order_item_id,ordinal) ON DELETE RESTRICT
);

CREATE OR REPLACE FUNCTION public.order_reference_v2_identity_immutable()
RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  RAISE EXCEPTION 'ORDER_REFERENCE_V2_UNIT_IMMUTABLE' USING ERRCODE='23514';
END $f$;
DROP TRIGGER IF EXISTS order_reference_units_immutable ON public.order_reference_units;
CREATE TRIGGER order_reference_units_immutable BEFORE UPDATE OR DELETE
ON public.order_reference_units FOR EACH ROW EXECUTE FUNCTION public.order_reference_v2_identity_immutable();
DROP TRIGGER IF EXISTS order_reference_unit_labels_immutable ON public.order_reference_unit_labels;
CREATE TRIGGER order_reference_unit_labels_immutable BEFORE UPDATE OR DELETE
ON public.order_reference_unit_labels FOR EACH ROW EXECUTE FUNCTION public.order_reference_v2_identity_immutable();

CREATE OR REPLACE FUNCTION public.order_reference_unit_scope_guard()
RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.order_items i JOIN public.orders o ON o.id=i.order_id
     WHERE i.id=NEW.order_item_id AND o.id=NEW.order_id
       AND o.reference ~ '^[A-Z]{2}-[A-Z]{2}(0[1-9]|[1-9][0-9])-[A-Z][A-HJ-NP-Z2-9]{4}00$'
       AND NEW.item_ordinal<=i.quantity
  ) THEN
    RAISE EXCEPTION 'ORDER_REFERENCE_V2_UNIT_SCOPE_INVALID' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS order_reference_unit_scope_guard ON public.order_reference_units;
CREATE TRIGGER order_reference_unit_scope_guard BEFORE INSERT ON public.order_reference_units
FOR EACH ROW EXECUTE FUNCTION public.order_reference_unit_scope_guard();

CREATE OR REPLACE FUNCTION public.order_reference_unit_label_scope_guard()
RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.hub_scan_labels l
    JOIN public.hub_purchase_allocations a ON a.id=l.allocation_id
    JOIN public.orders o ON o.id=a.order_id
    WHERE l.id=NEW.label_id AND l.target_type='ARTICLE'
      AND a.order_id=NEW.order_id AND a.order_item_id=NEW.order_item_id
      AND l.market_id=a.market_id AND l.market_id=o.market_id AND l.relais_id=o.relais_id
  ) THEN
    RAISE EXCEPTION 'ORDER_REFERENCE_V2_LABEL_SCOPE_MISMATCH' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS order_reference_unit_label_scope_guard ON public.order_reference_unit_labels;
CREATE TRIGGER order_reference_unit_label_scope_guard BEFORE INSERT ON public.order_reference_unit_labels
FOR EACH ROW EXECUTE FUNCTION public.order_reference_unit_label_scope_guard();

-- The final checkout boundary refuses a V2 parent without precisely one
-- reserved ordinal per sold unit, including a split across order lines.
CREATE OR REPLACE FUNCTION public.order_reference_v2_checkout_guard()
RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE
  expected integer;
  actual integer;
  last_ordinal integer;
  parent public.orders%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME='orders' THEN
    SELECT * INTO parent FROM public.orders WHERE id=NEW.id;
  ELSE
    SELECT * INTO parent FROM public.orders WHERE id=NEW.order_id;
  END IF;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF parent.reference !~ '^[A-Z]{2}-[A-Z]{2}(0[1-9]|[1-9][0-9])-[A-Z][A-HJ-NP-Z2-9]{4}00$' THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.relais r
    JOIN public.markets m ON m.id=r.market_id
    JOIN public.order_delivery_waves w ON w.id=parent.delivery_wave_id
    WHERE r.id=parent.relais_id AND m.id=parent.market_id
      AND m.code=left(parent.reference,2) AND r.short_code=substr(parent.reference,4,4)
      AND w.relais_id=r.id AND w.market_id=m.id AND w.subject_recipient_id=parent.recipient_id
      AND left(w.client_code,1)=substr(parent.reference,9,1)
  ) THEN
    RAISE EXCEPTION 'ORDER_REFERENCE_V2_SCOPE_MISMATCH' USING ERRCODE='23514';
  END IF;
  SELECT COALESCE(sum(quantity),0)::integer INTO expected
    FROM public.order_items WHERE order_id=parent.id;
  SELECT count(*)::integer,COALESCE(max(ordinal),0)::integer INTO actual,last_ordinal
    FROM public.order_reference_units WHERE order_id=parent.id;
  IF expected NOT BETWEEN 1 AND 99 OR expected IS DISTINCT FROM parent.reference_v2_unit_count
     OR actual<>expected OR last_ordinal<>expected
     OR EXISTS (
       SELECT 1 FROM public.order_items i LEFT JOIN public.order_reference_units u
         ON u.order_item_id=i.id AND u.order_id=i.order_id
       WHERE i.order_id=parent.id GROUP BY i.id,i.quantity
       HAVING count(u.ordinal)<>i.quantity
     ) THEN
    RAISE EXCEPTION 'ORDER_REFERENCE_V2_UNIT_COVERAGE_INVALID' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS order_reference_v2_checkout_guard ON public.orders;
CREATE CONSTRAINT TRIGGER order_reference_v2_checkout_guard
AFTER INSERT ON public.orders DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.order_reference_v2_checkout_guard();
DROP TRIGGER IF EXISTS order_reference_v2_line_coverage_guard ON public.order_items;
CREATE CONSTRAINT TRIGGER order_reference_v2_line_coverage_guard
AFTER INSERT ON public.order_items DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.order_reference_v2_checkout_guard();

CREATE OR REPLACE FUNCTION public.order_reference_v2_parent_guard()
RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF OLD.reference ~ '^[A-Z]{2}-[A-Z]{2}(0[1-9]|[1-9][0-9])-[A-Z][A-HJ-NP-Z2-9]{4}00$' THEN
    IF TG_OP='DELETE' THEN
      RAISE EXCEPTION 'ORDER_REFERENCE_V2_PARENT_IMMUTABLE' USING ERRCODE='23514';
    END IF;
    IF NEW.reference IS DISTINCT FROM OLD.reference OR NEW.market_id IS DISTINCT FROM OLD.market_id
       OR NEW.relais_id IS DISTINCT FROM OLD.relais_id OR NEW.delivery_wave_id IS DISTINCT FROM OLD.delivery_wave_id
       OR NEW.recipient_id IS DISTINCT FROM OLD.recipient_id OR NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.reference_v2_unit_count IS DISTINCT FROM OLD.reference_v2_unit_count THEN
      RAISE EXCEPTION 'ORDER_REFERENCE_V2_PARENT_IMMUTABLE' USING ERRCODE='23514';
    END IF;
  ELSIF TG_OP='UPDATE' AND NEW.reference ~ '^[A-Z]{2}-[A-Z]{2}(0[1-9]|[1-9][0-9])-[A-Z][A-HJ-NP-Z2-9]{4}00$' THEN
    RAISE EXCEPTION 'ORDER_REFERENCE_V2_NO_RETROACTIVE_REFERENCE' USING ERRCODE='23514';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS order_reference_v2_parent_guard ON public.orders;
CREATE TRIGGER order_reference_v2_parent_guard
BEFORE UPDATE OF reference,market_id,relais_id,delivery_wave_id,recipient_id,user_id,reference_v2_unit_count OR DELETE ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.order_reference_v2_parent_guard();

CREATE OR REPLACE FUNCTION public.order_reference_v2_line_guard()
RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF TG_OP='UPDATE' AND (NEW.order_id IS DISTINCT FROM OLD.order_id OR NEW.quantity IS DISTINCT FROM OLD.quantity)
     AND EXISTS (SELECT 1 FROM public.order_reference_units u WHERE u.order_item_id=OLD.id) THEN
    RAISE EXCEPTION 'ORDER_REFERENCE_V2_SOLD_QUANTITY_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS order_reference_v2_line_guard ON public.order_items;
CREATE TRIGGER order_reference_v2_line_guard BEFORE UPDATE OF order_id,quantity ON public.order_items
FOR EACH ROW EXECUTE FUNCTION public.order_reference_v2_line_guard();

COMMENT ON TABLE public.order_reference_v2_cursors IS
  'Monotonic non-recycled V2 order root allocation per market/relay/letter, no buyer identity.';
COMMENT ON TABLE public.order_reference_units IS
  'Immutable ordinal per sold unit reserved at checkout; not physical receipt or a pickup secret.';
COMMENT ON TABLE public.order_reference_unit_labels IS
  'Immutable verified mapping from one reserved unit to one received opaque ARTICLE label.';
