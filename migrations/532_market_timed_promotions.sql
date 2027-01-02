-- @migration 532_market_timed_promotions.sql
-- @domain    market-autonomy
-- @purpose   Promo datée : un prix plus bas, par pays, avec début et fin, sur un produit déjà en vente.
--            Le prix normal revient seul à la fin. Sans effet tant que l'interrupteur dated_promo est éteint.
CREATE TABLE IF NOT EXISTS public.market_timed_promotions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  market_id         uuid NOT NULL REFERENCES public.markets(id) ON DELETE CASCADE,
  product_id        uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  amount            numeric(14,2) NOT NULL CHECK (amount > 0),
  currency          text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  starts_at         timestamptz NOT NULL,
  ends_at           timestamptz NOT NULL,
  economics         jsonb NOT NULL,
  risk_acknowledged boolean NOT NULL DEFAULT false,
  created_by        uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at        timestamptz NOT NULL DEFAULT now(),
  cancelled_by      uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  cancelled_at      timestamptz,
  CHECK (ends_at > starts_at),
  CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL))
);
CREATE INDEX IF NOT EXISTS market_timed_promotions_live_idx
  ON public.market_timed_promotions (market_id, product_id, ends_at) WHERE cancelled_at IS NULL;
