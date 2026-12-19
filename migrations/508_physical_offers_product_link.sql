-- @migration 508_physical_offers_product_link.sql
-- @domain market-delegation
-- @purpose Link a local physical offer to its exact catalogue product and (optional) SKU. Additive and nullable: existing offers are untouched, no stock is implied, nothing is published.
ALTER TABLE public.physical_offers ADD COLUMN IF NOT EXISTS product_id uuid REFERENCES public.products(id) ON DELETE RESTRICT;
ALTER TABLE public.physical_offers ADD COLUMN IF NOT EXISTS sku_id uuid REFERENCES public.product_skus(id) ON DELETE RESTRICT;
ALTER TABLE public.physical_offers DROP CONSTRAINT IF EXISTS physical_offers_sku_requires_product;
ALTER TABLE public.physical_offers ADD CONSTRAINT physical_offers_sku_requires_product CHECK (sku_id IS NULL OR product_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_physical_offers_product ON public.physical_offers (market_id, product_id) WHERE product_id IS NOT NULL;
