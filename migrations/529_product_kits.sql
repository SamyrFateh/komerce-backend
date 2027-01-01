-- Kits : listes prêtes de produits déjà au catalogue, composées dans l'Atelier. Un kit n'a ni stock ni prix propre :
-- chaque article garde son prix local et part en ligne de commande ordinaire.
-- owner_market_id NULL = Direction.
CREATE TABLE IF NOT EXISTS product_kits (
 id UUID PRIMARY KEY,
 kit_ref TEXT NOT NULL UNIQUE,
 owner_market_id UUID REFERENCES markets(id),
 name TEXT NOT NULL DEFAULT '' CHECK (char_length(name) <= 120),
 description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
 revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
 created_by UUID NOT NULL REFERENCES users(id),
 updated_by UUID NOT NULL REFERENCES users(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- included = coché d'avance ; sinon proposé en plus. Le client change les deux librement.
CREATE TABLE IF NOT EXISTS product_kit_items (
 kit_id UUID NOT NULL REFERENCES product_kits(id) ON DELETE CASCADE,
 product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
 quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 99),
 included BOOLEAN NOT NULL DEFAULT TRUE,
 position INTEGER NOT NULL,
 PRIMARY KEY (kit_id, product_id)
);
CREATE INDEX IF NOT EXISTS product_kit_items_product ON product_kit_items(product_id);
-- Une ligne = kit en vente dans ce marché.
CREATE TABLE IF NOT EXISTS product_kit_markets (
 kit_id UUID NOT NULL REFERENCES product_kits(id) ON DELETE CASCADE,
 market_id UUID NOT NULL REFERENCES markets(id),
 published_by UUID NOT NULL REFERENCES users(id),
 published_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY (kit_id, market_id)
);
CREATE INDEX IF NOT EXISTS product_kit_markets_market ON product_kit_markets(market_id);
