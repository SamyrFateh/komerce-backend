-- @migration 523_invoice_native_amounts.sql
-- @domain    orders, documents
-- @purpose   Garder le prix unitaire réellement accepté dans la monnaie du marché, et figer sur la
--            facture chaque paiement (wallet, espèces, carte…) dans sa propre monnaie.
--            Aucun rattrapage : NULL pour les commandes et factures antérieures, jamais une conversion.
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS market_unit_price NUMERIC(14,3);
ALTER TABLE public.order_items ADD COLUMN IF NOT EXISTS market_currency TEXT;
ALTER TABLE public.invoices    ADD COLUMN IF NOT EXISTS payment_breakdown JSONB;

COMMENT ON COLUMN public.order_items.market_unit_price IS
  'Prix unitaire effectif accepté, promotion incluse, en market_currency. price_kmf reste le grand livre.';
COMMENT ON COLUMN public.order_items.market_currency IS 'Monnaie de market_unit_price. NULL = commande antérieure ou sans prix local.';
COMMENT ON COLUMN public.invoices.payment_breakdown IS
  'Paiements figés à l''émission : [{method, amount, currency, minor_unit}]. NULL pour les factures antérieures à la migration 523.';
