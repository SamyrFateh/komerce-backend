-- @migration 463_hub_scan_label_box_scans_removable.sql
-- @domain logistics
-- @purpose V42 (C9) #5239: retirer un article d'une KOMBOX ouverte sans effacer l'historique. La preuve de placement
-- (hub_scan_label_box_scans) devient append-only avec removed_at/removed_by, comme hub_physical_unit_placements : une étiquette
-- ne peut justifier qu'UN placement actif, mais peut être replacée après un retrait tracé. Aucune ligne n'est supprimée.
-- Additive, idempotente. Les lignes existantes restent actives (removed_at NULL) ; le comportement reste identique tant qu'aucun retrait n'a lieu.
ALTER TABLE public.hub_scan_label_box_scans
  ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid();
ALTER TABLE public.hub_scan_label_box_scans
  ADD COLUMN IF NOT EXISTS removed_at timestamptz NULL;
ALTER TABLE public.hub_scan_label_box_scans
  ADD COLUMN IF NOT EXISTS removed_by uuid NULL REFERENCES public.users(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'public.hub_scan_label_box_scans'::regclass
       AND conname = 'hub_scan_label_box_scans_pkey'
       AND pg_get_constraintdef(oid) = 'PRIMARY KEY (label_id)'
  ) THEN
    ALTER TABLE public.hub_scan_label_box_scans DROP CONSTRAINT hub_scan_label_box_scans_pkey;
    ALTER TABLE public.hub_scan_label_box_scans ADD CONSTRAINT hub_scan_label_box_scans_pkey PRIMARY KEY (id);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_hub_scan_label_box_scans_active_label
  ON public.hub_scan_label_box_scans (label_id) WHERE removed_at IS NULL;

ALTER TABLE public.hub_scan_label_box_scans
  DROP CONSTRAINT IF EXISTS chk_hub_scan_label_box_scans_removal_pair;
ALTER TABLE public.hub_scan_label_box_scans
  ADD CONSTRAINT chk_hub_scan_label_box_scans_removal_pair
  CHECK (removed_by IS NULL OR removed_at IS NOT NULL);

COMMENT ON COLUMN public.hub_scan_label_box_scans.removed_at IS
  'Retrait canonique de l''article de la KOMBOX ouverte (V42 C9) ; la ligne est conservée, la preuve n''est plus active.';
