-- Fiches commencées : gardées même incomplètes, hors du catalogue. La sortie (Hub ou marché) se choisit à la fin.
-- destination_market_id NULL = Hub.
CREATE TABLE IF NOT EXISTS product_sheet_drafts (
 id UUID PRIMARY KEY,
 destination_market_id UUID REFERENCES markets(id),
 payload JSONB NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND octet_length(payload::text) <= 262144),
 revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
 created_by UUID NOT NULL REFERENCES users(id),
 updated_by UUID NOT NULL REFERENCES users(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS product_sheet_drafts_owner ON product_sheet_drafts(created_by, updated_at DESC);
CREATE INDEX IF NOT EXISTS product_sheet_drafts_destination ON product_sheet_drafts(destination_market_id, updated_at DESC);
-- Images et justificatifs restent privés en base ; seule la vidéo, trop lourde, va au stockage.
CREATE TABLE IF NOT EXISTS product_sheet_draft_files (
 draft_id UUID NOT NULL REFERENCES product_sheet_drafts(id) ON DELETE CASCADE,
 file_key TEXT NOT NULL CHECK (file_key ~ '^(n[0-9]{1,6}|p[0-9]{1,2}|video)$'),
 file_name TEXT NOT NULL,
 mime_type TEXT NOT NULL,
 content BYTEA CHECK (content IS NULL OR octet_length(content) BETWEEN 1 AND 5242880),
 storage_url TEXT,
 storage_file_id TEXT,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY (draft_id, file_key),
 CHECK ((content IS NULL) <> (storage_url IS NULL))
);
