-- 513 · Vidéo fournisseur portée par catalog_media (aucun référentiel parallèle).
-- `url` reste une image : la couverture. La ligne vidéo reste is_active = FALSE pour toujours, donc aucune galerie, carte ou
-- revue d'image existante ne la voit. Seul `video_state` décide de sa lecture par le client, après validation humaine.
ALTER TABLE public.catalog_media ADD COLUMN IF NOT EXISTS video_url text;
ALTER TABLE public.catalog_media ADD COLUMN IF NOT EXISTS video_state text;
ALTER TABLE public.catalog_media ADD COLUMN IF NOT EXISTS video_reviewed_by text;
ALTER TABLE public.catalog_media ADD COLUMN IF NOT EXISTS video_reviewed_at timestamptz;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'catalog_media_video_check') THEN
    ALTER TABLE public.catalog_media ADD CONSTRAINT catalog_media_video_check CHECK (
      (video_url IS NULL AND video_state IS NULL AND video_reviewed_by IS NULL AND video_reviewed_at IS NULL)
      OR (video_url ~ '^https://' AND is_active = FALSE AND video_state IS NOT NULL AND (
        (video_state = 'PENDING' AND video_reviewed_by IS NULL AND video_reviewed_at IS NULL)
        OR (video_state IN ('APPROVED','REJECTED') AND video_reviewed_by IS NOT NULL AND video_reviewed_at IS NOT NULL))));
  END IF;
END $$;
-- Une vidéo au plus par produit.
CREATE UNIQUE INDEX IF NOT EXISTS ux_catalog_media_video ON public.catalog_media (product_id) WHERE video_url IS NOT NULL;

-- Reprise : les produits AliExpress déjà importés ont leur vidéo dans la réponse brute conservée. Elle entre à valider.
INSERT INTO public.catalog_media (product_id, source_media_id, url, role, alt, option_values, is_active, video_url, video_state)
SELECT DISTINCT ON (sc.product_id) sc.product_id, 'video:' || (v.item->>'media_id'), v.item->>'poster_url', 'OTHER', NULL, '{}'::jsonb, FALSE, v.item->>'media_url', 'PENDING'
  FROM public.sourcing_candidates sc
 CROSS JOIN LATERAL jsonb_path_query(sc.raw_payload, 'lax $.aliexpress.detail.ae_multimedia_info_dto.ae_video_dtos.** ? (exists(@.media_url))') AS v(item)
 WHERE sc.product_id IS NOT NULL AND sc.state = 'imported_to_catalog'
   AND jsonb_typeof(v.item) = 'object' AND v.item->>'media_status' = 'approved' AND v.item->>'media_id' IS NOT NULL
   AND v.item->>'media_url' ~ '^https://video\.aliexpress-media\.com/' AND v.item->>'poster_url' ~ '^https://'
 ORDER BY sc.product_id, sc.updated_at DESC NULLS LAST
ON CONFLICT DO NOTHING;
