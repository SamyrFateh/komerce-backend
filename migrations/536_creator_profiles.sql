-- @migration 536_creator_profiles.sql
-- @domain    catalog
-- @purpose   Profil « Créateur », lot 1 : rattachement explicite d'une identité existante à UN marché.
--            Aucun rôle ni capability d'autorité n'est accordé ; aucune rémunération. Additif, table vide.
CREATE TABLE IF NOT EXISTS creator_profiles (
  user_id    UUID PRIMARY KEY REFERENCES users(id),
  market_id  UUID NOT NULL REFERENCES markets(id),
  granted_by UUID NOT NULL REFERENCES users(id),
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ
);
