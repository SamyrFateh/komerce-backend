-- 511 — Hub Scan First (maquette V6 du 24/12/2026, décisions D1–D7 de #5427).
-- Additif. Les autorités ne changent pas : allocations, placements, custody et réceptions restent celles de HUB-001 ;
-- ici seulement l'identité réservée dès la PO, les voies, l'état du poste et le résultat de contrôle de chaque pièce.

-- 1. Identité unitaire réservée à la validation de la PO, activée une seule fois à la réception conforme.
ALTER TABLE public.hub_scan_labels
  ADD COLUMN IF NOT EXISTS purchase_line_id uuid REFERENCES public.purchase_lines(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS activated_at timestamptz,
  ADD COLUMN IF NOT EXISTS retired_at timestamptz,
  ADD COLUMN IF NOT EXISTS retired_reason text,
  ADD COLUMN IF NOT EXISTS replaces_label_id uuid REFERENCES public.hub_scan_labels(id) ON DELETE RESTRICT;
UPDATE public.hub_scan_labels SET activated_at = created_at WHERE activated_at IS NULL AND purchase_line_id IS NULL;
ALTER TABLE public.hub_scan_labels ALTER COLUMN activated_at SET DEFAULT now();
ALTER TABLE public.hub_scan_labels DROP CONSTRAINT IF EXISTS chk_hub_scan_label_target;
ALTER TABLE public.hub_scan_labels ADD CONSTRAINT chk_hub_scan_label_target CHECK (
  (target_type='ARTICLE' AND unit_number IS NOT NULL AND physical_unit_id IS NULL
    AND (allocation_id IS NOT NULL OR (purchase_line_id IS NOT NULL AND activated_at IS NULL)))
  OR (target_type='COMBOX' AND physical_unit_id IS NOT NULL AND allocation_id IS NULL
    AND unit_number IS NULL AND purchase_line_id IS NULL)
);
ALTER TABLE public.hub_scan_labels DROP CONSTRAINT IF EXISTS chk_hub_scan_label_retired;
ALTER TABLE public.hub_scan_labels ADD CONSTRAINT chk_hub_scan_label_retired
  CHECK ((retired_at IS NULL) = (retired_reason IS NULL));
CREATE UNIQUE INDEX IF NOT EXISTS uq_hub_label_purchase_line_unit
  ON public.hub_scan_labels(purchase_line_id, unit_number) WHERE purchase_line_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.hub_scan_label_identity_immutable() RETURNS trigger AS $$
BEGIN
  IF NEW.qr_value IS DISTINCT FROM OLD.qr_value OR NEW.short_alias IS DISTINCT FROM OLD.short_alias
     OR NEW.target_type IS DISTINCT FROM OLD.target_type OR NEW.physical_unit_id IS DISTINCT FROM OLD.physical_unit_id
     OR (OLD.allocation_id IS NOT NULL AND NEW.allocation_id IS DISTINCT FROM OLD.allocation_id)
     OR NEW.purchase_line_id IS DISTINCT FROM OLD.purchase_line_id
     OR NEW.replaces_label_id IS DISTINCT FROM OLD.replaces_label_id
     OR NEW.unit_number IS DISTINCT FROM OLD.unit_number
     OR NEW.market_id IS DISTINCT FROM OLD.market_id THEN
    RAISE EXCEPTION 'HUB_LABEL_IDENTITY_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF OLD.retired_at IS NOT NULL AND (NEW.retired_at IS DISTINCT FROM OLD.retired_at
     OR NEW.activated_at IS DISTINCT FROM OLD.activated_at) THEN
    RAISE EXCEPTION 'HUB_LABEL_RETIRED_FINAL' USING ERRCODE='23514';
  END IF;
  IF OLD.relais_id IS NOT NULL AND NEW.relais_id IS DISTINCT FROM OLD.relais_id THEN
    RAISE EXCEPTION 'HUB_LABEL_BOX_DESTINATION_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

-- L'ordinal client suit la pièce qui le couvre : il ne change d'étiquette que si l'ancienne est retirée
-- (pièce non conforme ou réaffectation décidée). Jamais d'effacement.
CREATE OR REPLACE FUNCTION public.order_reference_unit_label_guard() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.order_id = OLD.order_id AND NEW.order_item_id = OLD.order_item_id
     AND NEW.ordinal = OLD.ordinal AND NEW.label_id IS DISTINCT FROM OLD.label_id
     AND EXISTS (SELECT 1 FROM public.hub_scan_labels l WHERE l.id = OLD.label_id AND l.retired_at IS NOT NULL) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'ORDER_REFERENCE_V2_UNIT_IMMUTABLE' USING ERRCODE='23514';
END $f$;
DROP TRIGGER IF EXISTS order_reference_unit_labels_immutable ON public.order_reference_unit_labels;
CREATE TRIGGER order_reference_unit_labels_immutable BEFORE UPDATE OR DELETE
  ON public.order_reference_unit_labels FOR EACH ROW EXECUTE FUNCTION public.order_reference_unit_label_guard();

-- 2. KOMBOX pleine : fait déclaré au scan, sans capacité à paramétrer.
ALTER TABLE public.hub_physical_units ADD COLUMN IF NOT EXISTS full_at timestamptz;

-- 3. Réglages du responsable (deux paramètres, plus l'imprimante) et voies.
CREATE TABLE IF NOT EXISTS public.hub_station_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  direct_box_allowed boolean NOT NULL DEFAULT true,
  lanes_allowed boolean NOT NULL DEFAULT true,
  printer_available boolean NOT NULL DEFAULT true,
  updated_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.hub_station_settings(id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.hub_sort_lanes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^VOIE [0-9]{2,3}$'),
  market_id uuid NOT NULL REFERENCES public.markets(id) ON DELETE RESTRICT,
  relais_id uuid NOT NULL REFERENCES public.relais(id) ON DELETE RESTRICT,
  transport_rail text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  full_at timestamptz,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 4. Colis fournisseur ouvert à un poste : lien vers l'unité physique canonique et la PO, jamais une seconde réception.
CREATE TABLE IF NOT EXISTS public.hub_station_parcels (
  unit_id uuid PRIMARY KEY REFERENCES public.hub_physical_units(id) ON DELETE RESTRICT,
  purchase_order_id uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE RESTRICT,
  market_id uuid NOT NULL REFERENCES public.markets(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  opened_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  closed_at timestamptz,
  closings integer NOT NULL DEFAULT 0,
  reopened_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  reopen_reason text,
  CHECK ((status = 'CLOSED') = (closed_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_hub_station_parcels_po ON public.hub_station_parcels(purchase_order_id, status);

-- 5. Poste agent : état persistant, donc reprise exacte après coupure.
CREATE TABLE IF NOT EXISTS public.hub_scan_stations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^POSTE [0-9]{2}$'),
  parcel_unit_id uuid UNIQUE REFERENCES public.hub_station_parcels(unit_id) ON DELETE RESTRICT,
  pending jsonb,
  mode jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_result_id uuid,
  actor_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  last_scan_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 6. Résultat du contrôle, une ligne par pièce physique. Jamais effacé : annulé, corrigé ou résolu avec trace.
CREATE TABLE IF NOT EXISTS public.hub_piece_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id uuid NOT NULL REFERENCES public.hub_scan_stations(id) ON DELETE RESTRICT,
  parcel_unit_id uuid NOT NULL REFERENCES public.hub_station_parcels(unit_id) ON DELETE RESTRICT,
  purchase_order_id uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE RESTRICT,
  market_id uuid NOT NULL REFERENCES public.markets(id) ON DELETE RESTRICT,
  piece_ref text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('CONFORMING','DEFECT','DISPUTE','UNKNOWN','EXCESS','DUPLICATE')),
  label_id uuid REFERENCES public.hub_scan_labels(id) ON DELETE RESTRICT,
  product_sku_id uuid REFERENCES public.product_skus(id) ON DELETE RESTRICT,
  counted boolean NOT NULL,
  physical_unit_id uuid REFERENCES public.hub_physical_units(id) ON DELETE RESTRICT,
  bin text CHECK (bin IN ('BAC ROUGE','BAC JAUNE')),
  destination_code text NOT NULL,
  defect_reason text,
  photo_url text,
  photo_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  photo_at timestamptz,
  accepted_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  check_id uuid REFERENCES public.hub_supplier_receipt_checks(id) ON DELETE RESTRICT,
  voided_at timestamptz,
  voided_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  void_reason text,
  resolved_at timestamptz,
  resolved_by uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  resolution text CHECK (resolution IN ('REPLACEMENT_EXPECTED','SUPPLIER_RETURN','BACK_TO_SORT','RELABELLED','KEPT_ASIDE')),
  resolution_note text,
  CONSTRAINT chk_hub_piece_counted CHECK (counted = (kind IN ('CONFORMING','DEFECT'))),
  CONSTRAINT chk_hub_piece_place CHECK (
    (kind = 'CONFORMING' AND physical_unit_id IS NOT NULL AND bin IS NULL AND label_id IS NOT NULL)
    OR (kind = 'DEFECT' AND bin = 'BAC ROUGE' AND label_id IS NOT NULL)
    OR (kind IN ('DISPUTE','UNKNOWN','EXCESS','DUPLICATE') AND bin = 'BAC JAUNE')),
  CONSTRAINT chk_hub_piece_photo CHECK ((photo_url IS NULL) = (photo_at IS NULL)),
  CONSTRAINT chk_hub_piece_void CHECK ((voided_at IS NULL) = (void_reason IS NULL)),
  CONSTRAINT chk_hub_piece_resolution CHECK ((resolved_at IS NULL) = (resolution IS NULL))
);
-- Une identité ne produit jamais deux réceptions, même scannée au même instant sur deux postes.
CREATE UNIQUE INDEX IF NOT EXISTS uq_hub_piece_counted_label
  ON public.hub_piece_results(label_id) WHERE counted AND voided_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_hub_piece_results_po ON public.hub_piece_results(purchase_order_id, accepted_at);
CREATE INDEX IF NOT EXISTS idx_hub_piece_results_bin
  ON public.hub_piece_results(bin, accepted_at) WHERE bin IS NOT NULL AND voided_at IS NULL AND resolved_at IS NULL;

CREATE OR REPLACE FUNCTION public.hub_piece_result_guard() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'HUB_PIECE_RESULT_APPEND_ONLY' USING ERRCODE='23514'; END IF;
  IF (NEW.id, NEW.parcel_unit_id, NEW.purchase_order_id, NEW.piece_ref, NEW.kind, NEW.counted, NEW.accepted_by, NEW.accepted_at, NEW.destination_code)
     IS DISTINCT FROM
     (OLD.id, OLD.parcel_unit_id, OLD.purchase_order_id, OLD.piece_ref, OLD.kind, OLD.counted, OLD.accepted_by, OLD.accepted_at, OLD.destination_code)
     OR NEW.label_id IS DISTINCT FROM OLD.label_id OR NEW.bin IS DISTINCT FROM OLD.bin
     OR NEW.physical_unit_id IS DISTINCT FROM OLD.physical_unit_id
     OR (OLD.voided_at IS NOT NULL AND NEW IS DISTINCT FROM OLD)
     OR (OLD.resolved_at IS NOT NULL AND NEW.resolved_at IS DISTINCT FROM OLD.resolved_at)
     OR (OLD.photo_url IS NOT NULL AND NEW.photo_url IS NULL) THEN
    RAISE EXCEPTION 'HUB_PIECE_RESULT_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS hub_piece_results_guard ON public.hub_piece_results;
CREATE TRIGGER hub_piece_results_guard BEFORE UPDATE OR DELETE ON public.hub_piece_results
  FOR EACH ROW EXECUTE FUNCTION public.hub_piece_result_guard();

-- 7. Alias unitaire fournisseur : un numéro de pièce posé par le fournisseur renvoie à une seule identité KOMERCE.
CREATE TABLE IF NOT EXISTS public.hub_unit_supplier_aliases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE RESTRICT,
  code text NOT NULL CHECK (code = upper(btrim(code)) AND length(code) BETWEEN 3 AND 128),
  label_id uuid NOT NULL UNIQUE REFERENCES public.hub_scan_labels(id) ON DELETE RESTRICT,
  created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (purchase_order_id, code)
);

-- 8. D6 : changer le client servi est une décision explicite du responsable, avec ses conséquences figées.
CREATE TABLE IF NOT EXISTS public.hub_piece_reassignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  result_id uuid NOT NULL REFERENCES public.hub_piece_results(id) ON DELETE RESTRICT,
  new_result_id uuid NOT NULL REFERENCES public.hub_piece_results(id) ON DELETE RESTRICT,
  from_label_id uuid NOT NULL REFERENCES public.hub_scan_labels(id) ON DELETE RESTRICT,
  to_label_id uuid NOT NULL REFERENCES public.hub_scan_labels(id) ON DELETE RESTRICT,
  from_order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  to_order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 6 AND 500),
  consequences jsonb NOT NULL,
  decided_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  decided_at timestamptz NOT NULL DEFAULT now()
);

-- 9. Journal des scans : un renvoi réseau reçoit la même réponse, sans second effet.
CREATE TABLE IF NOT EXISTS public.hub_station_scans (
  request_key uuid PRIMARY KEY,
  station_id uuid NOT NULL REFERENCES public.hub_scan_stations(id) ON DELETE RESTRICT,
  actor_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  code text NOT NULL,
  signal text NOT NULL CHECK (signal IN ('good','warn','bad')),
  message text NOT NULL,
  result_id uuid REFERENCES public.hub_piece_results(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_hub_station_scans_station ON public.hub_station_scans(station_id, created_at DESC);

COMMENT ON COLUMN public.hub_scan_labels.activated_at IS 'NULL = identité réservée à la PO, pièce pas encore reçue conforme (D1/D4).';
COMMENT ON TABLE public.hub_piece_results IS 'Résultat de contrôle par pièce ; le stock conforme reste écrit par la réception canonique HUB-001.';
COMMENT ON TABLE public.hub_scan_stations IS 'Poste agent à la douchette ; état présenté, sans autorité métier.';
