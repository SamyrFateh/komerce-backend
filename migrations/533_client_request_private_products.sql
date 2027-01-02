-- @migration 533_client_request_private_products.sql
-- @domain    market-delegation
-- @purpose   Fiche réservée à la demande d'un client : créée après acceptation d'une proposition,
--            jamais listée en boutique, commandable par ce seul client.
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS reserved_request_id uuid;
-- Sans clé étrangère : la remise à zéro de recette vide les demandes mais garde le catalogue. Une fiche
-- orpheline reste invisible et non commandable.
CREATE UNIQUE INDEX IF NOT EXISTS products_reserved_request_idx ON public.products (reserved_request_id) WHERE reserved_request_id IS NOT NULL;
