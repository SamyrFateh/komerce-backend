-- Audit du retrait des autorités globales Catalogue, Tableau de bord, Signal de décision et Prix (comme 475 pour Sourcing).
-- Additif, nullable, idempotent.
ALTER TABLE public.catalog_global_access_grants ADD COLUMN IF NOT EXISTS revoked_by uuid, ADD COLUMN IF NOT EXISTS revoke_reason text;
ALTER TABLE public.dashboard_global_access_grants ADD COLUMN IF NOT EXISTS revoked_by uuid, ADD COLUMN IF NOT EXISTS revoke_reason text;
ALTER TABLE public.decision_signal_global_access_grants ADD COLUMN IF NOT EXISTS revoked_by uuid, ADD COLUMN IF NOT EXISTS revoke_reason text;
ALTER TABLE public.pricing_global_access_grants ADD COLUMN IF NOT EXISTS revoked_by uuid, ADD COLUMN IF NOT EXISTS revoke_reason text;
