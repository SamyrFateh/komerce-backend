-- Audit du retrait de l'accès Sourcing global : acteur et motif (le grant porte déjà granted_by / granted_at / reason).
-- Additif, nullable, idempotent. Même table, aucune autre.
ALTER TABLE public.sourcing_global_access_grants
  ADD COLUMN IF NOT EXISTS revoked_by uuid,
  ADD COLUMN IF NOT EXISTS revoke_reason text;
