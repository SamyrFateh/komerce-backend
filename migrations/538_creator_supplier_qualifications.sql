-- @migration 538_creator_supplier_qualifications.sql
-- @domain    catalog
-- @purpose   Visa Créateur : qualification d'un fournisseur pour UN créateur et UN marché, acquise sur son premier
--            produit approuvé. Historique conservé (une revisa crée une ligne). Aucun droit accordé. Additif, table vide.
CREATE TABLE IF NOT EXISTS creator_supplier_qualifications (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_user_id UUID NOT NULL REFERENCES users(id),
  supplier_id     UUID NOT NULL REFERENCES suppliers(id),
  market_id       UUID NOT NULL REFERENCES markets(id),
  product_id      UUID NOT NULL REFERENCES products(id),
  draft_id        UUID NOT NULL, -- trace de la fiche d'origine, sans FK : le brouillon peut disparaître
  status          TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACTIVE','REVOKED')),
  requested_by    UUID NOT NULL REFERENCES users(id),
  requested_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by      UUID REFERENCES users(id),
  decided_at      TIMESTAMPTZ,
  revoked_by      UUID REFERENCES users(id),
  revoked_at      TIMESTAMPTZ,
  revoke_reason   TEXT,
  CONSTRAINT creator_supplier_qualifications_proof CHECK (
    (status <> 'ACTIVE' OR (decided_by IS NOT NULL AND decided_at IS NOT NULL))
    AND (status <> 'REVOKED' OR (revoked_by IS NOT NULL AND revoked_at IS NOT NULL AND revoke_reason IS NOT NULL)))
);
CREATE UNIQUE INDEX IF NOT EXISTS creator_supplier_qualifications_open
  ON creator_supplier_qualifications (creator_user_id, supplier_id, market_id) WHERE status IN ('PENDING','ACTIVE');
