-- @migration 461_order_wave_close_all_handed_off.sql
-- @domain orders
-- @purpose V35 D1 #5239: a client wave stays open while units of the same client and relay remain to hand over.
ALTER TABLE public.order_delivery_waves DROP CONSTRAINT IF EXISTS chk_order_wave_close;
ALTER TABLE public.order_delivery_waves ADD CONSTRAINT chk_order_wave_close
  CHECK ((closed_at IS NULL AND close_reason IS NULL)
    OR (closed_at IS NOT NULL AND
        close_reason IN ('FIRST_HANDOFF','ALL_HANDED_OFF','EXPIRED','LAST_ORDER_CONFIRMED','ALL_CANCELLED')));
