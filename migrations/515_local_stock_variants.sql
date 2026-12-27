-- 515 · Stock local par variante. `local_stock` reste le total du produit ; ce registre dit combien il y en a par taille ou couleur.
-- Un produit à plusieurs variantes ne peut réserver que des pièces réceptionnées dans la variante commandée.
CREATE TABLE IF NOT EXISTS public.local_stock_variants (
  local_stock_id uuid NOT NULL REFERENCES public.local_stock(id) ON DELETE CASCADE,
  sku_id uuid NOT NULL REFERENCES public.product_skus(id) ON DELETE RESTRICT,
  qty_physical integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT local_stock_variants_pkey PRIMARY KEY (local_stock_id, sku_id),
  CONSTRAINT local_stock_variants_qty_non_negatif CHECK (qty_physical >= 0)
);
COMMENT ON TABLE public.local_stock_variants IS 'Répartition du stock local par SKU. Écrit par local-stock-service uniquement, dans la transaction de réception, de consommation ou de restitution.';
ALTER TABLE public.local_stock_allocations ADD COLUMN IF NOT EXISTS sku_id uuid NULL REFERENCES public.product_skus(id) ON DELETE RESTRICT;
COMMENT ON COLUMN public.local_stock_allocations.sku_id IS 'Variante réservée. NULL : allocation antérieure à la migration 515 ou produit sans SKU.';
CREATE INDEX IF NOT EXISTS idx_local_stock_allocations_sku_active ON public.local_stock_allocations (local_stock_id, sku_id) WHERE consumed_at IS NULL AND released_at IS NULL;
