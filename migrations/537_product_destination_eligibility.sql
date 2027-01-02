-- @migration 537_product_destination_eligibility.sql
-- @domain    catalog
-- @purpose   « Livraison France », lot 1 : autoriser un produit pour une destination, indépendamment de son
--            exposition marché. Absence de ligne = non autorisé. Aucun prix ni vente. Additif, table vide.
CREATE TABLE IF NOT EXISTS product_destination_eligibility (
  product_id       UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  destination_code TEXT NOT NULL CHECK (destination_code IN ('FR')),
  enabled          BOOLEAN NOT NULL DEFAULT FALSE,
  excluded_sku_ids UUID[] NOT NULL DEFAULT '{}',
  decided_by       UUID NOT NULL REFERENCES users(id),
  decided_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, destination_code)
);
