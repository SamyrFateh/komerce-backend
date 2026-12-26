-- 514 · Lien « Voir la démonstration du produit », porté par le profil éditorial 1:1 du produit.
-- Choisi et confirmé par une personne ; aucun import ne l'écrit. Montré au client seulement sans vidéo fournisseur validée.
ALTER TABLE public.product_content_profile ADD COLUMN IF NOT EXISTS demonstration_url text;
ALTER TABLE public.product_content_profile ADD COLUMN IF NOT EXISTS demonstration_confirmed_by text;
ALTER TABLE public.product_content_profile ADD COLUMN IF NOT EXISTS demonstration_confirmed_at timestamptz;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'product_content_profile_demonstration_check') THEN
    ALTER TABLE public.product_content_profile ADD CONSTRAINT product_content_profile_demonstration_check CHECK (
      (demonstration_url IS NULL AND demonstration_confirmed_by IS NULL AND demonstration_confirmed_at IS NULL)
      OR (demonstration_url ~ '^https://' AND demonstration_confirmed_by IS NOT NULL AND demonstration_confirmed_at IS NOT NULL));
  END IF;
END $$;
