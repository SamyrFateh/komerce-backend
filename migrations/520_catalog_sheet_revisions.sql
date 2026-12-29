-- Private version proposal for an already qualified canonical product.
-- Neither draft creation nor storage changes exposure, identity or inventory.
CREATE TABLE IF NOT EXISTS catalog_sheet_revisions (
  id BIGSERIAL PRIMARY KEY,
  product_id UUID NOT NULL REFERENCES products(id),
  version INTEGER NOT NULL CHECK (version > 0),
  base_token TEXT NOT NULL CHECK (length(base_token)=64),
  before_snapshot JSONB NOT NULL,
  payload JSONB NOT NULL,
  saved_by UUID NOT NULL REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  applied_at TIMESTAMPTZ,
  applied_by UUID REFERENCES users(id),
  CHECK ((applied_at IS NULL) = (applied_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS catalog_sheet_revisions_one_draft
  ON catalog_sheet_revisions(product_id) WHERE applied_at IS NULL;
CREATE INDEX IF NOT EXISTS catalog_sheet_revisions_history
  ON catalog_sheet_revisions(product_id, applied_at DESC) WHERE applied_at IS NOT NULL;
