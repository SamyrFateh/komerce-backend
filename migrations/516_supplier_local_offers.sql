-- 516 · Circuit local des fournisseurs, sur le registre unique `suppliers`.
-- Le circuit est porté par l'offre : `product_suppliers` = achat via Hub, `supplier_local_offers` = achat dans un marché.
-- Tables distinctes : aucune commande d'achat du Hub ne peut lire une offre locale.
ALTER TABLE public.suppliers ADD COLUMN IF NOT EXISTS owner_market_id uuid NULL REFERENCES public.markets(id) ON DELETE RESTRICT;
ALTER TABLE public.suppliers DROP CONSTRAINT IF EXISTS suppliers_owner_scope_check;
ALTER TABLE public.suppliers ADD CONSTRAINT suppliers_owner_scope_check CHECK (
  (owner_scope IS NULL AND owner_market_id IS NULL)
  OR (owner_scope = 'hub' AND owner_market_id IS NULL AND platform IN ('local','whatsapp') AND auto_order = FALSE)
  OR (owner_scope = 'market' AND owner_market_id IS NOT NULL AND platform IN ('local','whatsapp') AND auto_order = FALSE));
COMMENT ON COLUMN public.suppliers.owner_market_id IS 'Marché du responsable qui gère ce fournisseur local ; exclu des achats du Hub par owner_scope.';

CREATE TABLE IF NOT EXISTS public.supplier_market_scopes (
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE CASCADE,
  market_id uuid NOT NULL REFERENCES public.markets(id) ON DELETE CASCADE,
  granted_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT supplier_market_scopes_pkey PRIMARY KEY (supplier_id, market_id)
);
COMMENT ON TABLE public.supplier_market_scopes IS 'Marchés où un fournisseur central manuel peut aussi vendre en circuit local.';

CREATE TABLE IF NOT EXISTS public.supplier_local_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  market_id uuid NOT NULL REFERENCES public.markets(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  sku_id uuid NOT NULL REFERENCES public.product_skus(id) ON DELETE RESTRICT,
  supplier_sku text NOT NULL,
  unit_price numeric(14,2) NULL,
  currency text NULL,
  quantity_available integer NULL,
  proof_ref text NULL,
  status text NOT NULL DEFAULT 'TO_CONFIRM',
  created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  confirmed_by uuid NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  confirmed_at timestamptz NULL,
  approved_by uuid NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  approved_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT supplier_local_offers_unit_key UNIQUE (supplier_id, market_id, sku_id),
  CONSTRAINT supplier_local_offers_supplier_sku_check CHECK (btrim(supplier_sku) <> ''),
  CONSTRAINT supplier_local_offers_status_check CHECK (status IN ('TO_CONFIRM','CONFIRMED','APPROVED')),
  CONSTRAINT supplier_local_offers_facts_check CHECK (status = 'TO_CONFIRM' OR (
    unit_price > 0 AND currency ~ '^[A-Z]{3}$' AND quantity_available >= 0 AND btrim(proof_ref) <> '' AND confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL)),
  CONSTRAINT supplier_local_offers_approval_check CHECK ((status = 'APPROVED') = (approved_by IS NOT NULL AND approved_at IS NOT NULL))
);
COMMENT ON TABLE public.supplier_local_offers IS 'Offre d''achat locale : un fournisseur, une variante, un marché. Ni commande Hub, ni prix de vente. Historique dans market_delegation_audit.';
CREATE INDEX IF NOT EXISTS idx_supplier_local_offers_market ON public.supplier_local_offers (market_id, supplier_id);
