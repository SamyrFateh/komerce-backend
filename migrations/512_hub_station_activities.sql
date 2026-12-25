-- 512 · Hub Scan First : une activité par poste (Tri, Fermeture, Départ).
-- Additif. Les postes existants restent des postes de tri ; le responsable répartit les activités selon la charge.
ALTER TABLE public.hub_scan_stations ADD COLUMN IF NOT EXISTS activity text NOT NULL DEFAULT 'SORT';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hub_scan_stations_activity_check') THEN
    ALTER TABLE public.hub_scan_stations ADD CONSTRAINT hub_scan_stations_activity_check CHECK (activity IN ('SORT','PACK','SHIP'));
  END IF;
END $$;
-- Un poste sans pièce en main a un « pending » SQL NULL : le JSON null le faisait passer pour occupé et verrouillait les réglages.
UPDATE public.hub_scan_stations SET pending = NULL WHERE pending = 'null'::jsonb;
INSERT INTO public.hub_station_settings(id) VALUES (1) ON CONFLICT DO NOTHING;
