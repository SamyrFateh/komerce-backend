-- @migration 522_invoice_legal_seller.sql
-- @domain    documents
-- @purpose   Chaque facture porte le vendeur légal du marché de la commande, figé à l'émission.
--            Noms décidés par le propriétaire le 31/12/2026 ; immatriculation, numéro fiscal et
--            adresse restent absents tant qu'ils n'ont pas été fournis — jamais inventés.
--            Aucun rattrapage : une facture déjà émise reste immuable.
ALTER TABLE public.markets  ADD COLUMN IF NOT EXISTS legal_seller JSONB;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS seller_snapshot JSONB;

UPDATE public.markets
   SET legal_seller = CASE code
         WHEN 'KM' THEN '{"name":"KOMERCE SARL","address":"Moroni, Comores"}'::jsonb
         WHEN 'CG' THEN '{"name":"Komerce Congo"}'::jsonb
         WHEN 'CM' THEN '{"name":"Komerce Cameroun"}'::jsonb
       END
 WHERE legal_seller IS NULL AND code IN ('KM','CG','CM');

COMMENT ON COLUMN public.markets.legal_seller IS
  'Vendeur légal du marché : name, legal_form, registration_number, tax_number, address, phone, email. NULL = non décidé.';
COMMENT ON COLUMN public.invoices.seller_snapshot IS
  'Vendeur légal et nom du marché figés à l''émission. NULL pour les factures antérieures à la migration 522.';
