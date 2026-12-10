-- @migration 471_partners_island_nullable.sql
-- @domain    market-delegation
-- @purpose   RM5712 t2-1 : creer un partenaire d'un marche hors KM echouait (400 not_null sur partners.island, DEFAULT 'Anjouan' NOT NULL,
--            artefact mono-marche comme relais.island, migration 200). island devient nullable, sans valeur geographique par defaut. Idempotent.
-- Retour arriere (manuel) : aucun (les lignes sans ile ne peuvent pas etre rebasculees en NOT NULL sans choisir une ile).
ALTER TABLE partners ALTER COLUMN island DROP DEFAULT;
ALTER TABLE partners ALTER COLUMN island DROP NOT NULL;
