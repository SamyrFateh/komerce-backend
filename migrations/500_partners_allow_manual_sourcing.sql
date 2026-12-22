-- @migration 500_partners_allow_manual_sourcing.sql
-- @domain catalog
-- @purpose Align the historical partner type CHECK with the existing manual Sourcing supplier writer.
-- Preserve the six existing permitted types. Do not recategorize existing rows.
BEGIN;
ALTER TABLE public.partners DROP CONSTRAINT IF EXISTS chk_partners_partner_type;
ALTER TABLE public.partners ADD CONSTRAINT chk_partners_partner_type
  CHECK (partner_type IN (
    'relais_simple', 'relais_showroom', 'partenaire_avance',
    'atelier_couture', 'artisan_retouche', 'franchise_s5', 'sourcing'
  ));
COMMIT;
