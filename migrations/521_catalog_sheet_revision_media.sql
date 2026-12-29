-- Private upload staging; only requalification creates canonical media.
CREATE TABLE IF NOT EXISTS catalog_sheet_revision_media (
 id UUID PRIMARY KEY, revision_id BIGINT NOT NULL REFERENCES catalog_sheet_revisions(id),
 sku_id UUID REFERENCES product_skus(id), option_values JSONB NOT NULL DEFAULT '{}'::jsonb,
 mime_type TEXT NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp','image/gif')),
 file_name TEXT NOT NULL, sha256 TEXT NOT NULL CHECK(length(sha256)=64),
 content BYTEA CHECK(content IS NULL OR octet_length(content) BETWEEN 1 AND 5242880),
 uploaded_by UUID NOT NULL REFERENCES users(id), created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 published_media_id UUID REFERENCES catalog_media(id), UNIQUE(revision_id,sha256)
);
CREATE INDEX IF NOT EXISTS catalog_sheet_revision_media_revision ON catalog_sheet_revision_media(revision_id,created_at);
