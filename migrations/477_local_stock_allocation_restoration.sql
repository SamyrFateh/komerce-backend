-- @migration 477_local_stock_allocation_restoration.sql
-- @domain local-stock
-- @purpose Explicit reversal of a consumed allocation on early commercial cancellation.
-- No historical backfill: consumption remains immutable evidence.
ALTER TABLE public.local_stock_allocations ADD COLUMN IF NOT EXISTS restored_at timestamptz;
COMMENT ON COLUMN public.local_stock_allocations.restored_at IS
  'Restitution distincte après consommation, sous annulation commerciale avant preuve physique; consumed_at conservé.';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='local_stock_allocation_restored_valid' AND conrelid='public.local_stock_allocations'::regclass) THEN
    ALTER TABLE public.local_stock_allocations ADD CONSTRAINT local_stock_allocation_restored_valid
      CHECK (restored_at IS NULL OR (consumed_at IS NOT NULL AND released_at IS NULL AND restored_at >= consumed_at));
  END IF;
END $$;
