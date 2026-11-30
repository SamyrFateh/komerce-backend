-- @migration 460_pickup_client_sessions.sql
-- @domain logistics
-- @purpose V35 #5239 R3: one opaque client credential (QR or code) opens one pickup session per client x relay.
-- Only hashes are stored. A credential is single-use (ISSUED -> OPEN -> CONSUMED|CANCELLED|EXPIRED|REVOKED).
CREATE TABLE IF NOT EXISTS public.pickup_client_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  relais_id uuid NOT NULL REFERENCES public.relais(id) ON DELETE RESTRICT,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  code_hash text NOT NULL UNIQUE CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  status text NOT NULL DEFAULT 'ISSUED'
    CHECK (status IN ('ISSUED','OPEN','CONSUMED','CANCELLED','EXPIRED','REVOKED')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at timestamptz NOT NULL,
  opened_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  opened_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pickup_client_sessions_scope
  ON public.pickup_client_sessions(user_id, relais_id, status);
-- At most one live credential per client and relay: a new one revokes the old QR.
CREATE UNIQUE INDEX IF NOT EXISTS uq_pickup_client_sessions_live
  ON public.pickup_client_sessions(user_id, relais_id) WHERE status IN ('ISSUED','OPEN');

CREATE TABLE IF NOT EXISTS public.pickup_client_session_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES public.pickup_client_sessions(id) ON DELETE RESTRICT,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  order_item_id uuid NOT NULL REFERENCES public.order_items(id) ON DELETE RESTRICT,
  -- Unité importée : étiquette QR article (une seule remise). Stock local : NULL, identité = code SKU existant.
  label_id uuid REFERENCES public.hub_scan_labels(id) ON DELETE RESTRICT,
  scanned_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  scanned_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pickup_client_session_items_session ON public.pickup_client_session_items(session_id);
-- Une unité étiquetée ne peut être attestée qu'une fois (les sessions annulées suppriment leurs items).
CREATE UNIQUE INDEX IF NOT EXISTS uq_pickup_client_session_items_label
  ON public.pickup_client_session_items(label_id) WHERE label_id IS NOT NULL;
COMMENT ON TABLE public.pickup_client_sessions IS
  'Session de retrait V35 : justificatif opaque (hash), expirant, consommation atomique ; aucun montant.';
