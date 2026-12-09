-- @migration 469_provider_health.sql
-- @domain purchasing
-- @purpose Lot D tranche 1 : sante des prestataires externes. Compteurs horaires par prestataire/operation (jamais de corps,
--          en-tete, URL ni donnee personnelle), etat vert/orange/rouge par prestataire, seuils dans business_rules. Idempotent.
-- Retour arriere (manuel) :
--   DROP TABLE IF EXISTS provider_health_hourly; DROP TABLE IF EXISTS provider_health_state;
--   DELETE FROM business_rules WHERE key LIKE 'PROVIDER_HEALTH_%';
CREATE TABLE IF NOT EXISTS provider_health_hourly (
  provider          text NOT NULL CHECK (provider ~ '^[a-z0-9_]{1,40}$'),
  operation         text NOT NULL CHECK (operation ~ '^[a-z0-9_]{1,40}$'),
  hour              timestamptz NOT NULL,
  success_count     integer NOT NULL DEFAULT 0,
  retry_count       integer NOT NULL DEFAULT 0,
  definitive_count  integer NOT NULL DEFAULT 0,
  refused_count     integer NOT NULL DEFAULT 0,
  latency_ms_sum    bigint NOT NULL DEFAULT 0,
  call_count        integer NOT NULL DEFAULT 0,
  PRIMARY KEY (provider, operation, hour)
);
CREATE INDEX IF NOT EXISTS idx_provider_health_hourly_hour ON provider_health_hourly (hour);

CREATE TABLE IF NOT EXISTS provider_health_state (
  provider          text PRIMARY KEY CHECK (provider ~ '^[a-z0-9_]{1,40}$'),
  status            text NOT NULL CHECK (status IN ('green', 'orange', 'red')),
  since             timestamptz NOT NULL,
  last_success_at   timestamptz,
  last_error_kind   text,
  recent            jsonb NOT NULL DEFAULT '[]'::jsonb,
  red_alerted_at    timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

INSERT INTO business_rules (key, category, label_fr, description, value, value_type, min_value, max_value, is_active)
SELECT v.key, 'purchasing', v.label_fr, v.description, v.value::jsonb, 'number', v.min_v, v.max_v, TRUE
FROM (VALUES
  ('PROVIDER_HEALTH_RED_CONSECUTIVE', 'Prestataire rouge : echecs consecutifs',
   'Un prestataire passe rouge quand ses N derniers appels sont en echec (retry ou definitif, hors refus metier 4xx).', '{"value": 5}', 2, 50),
  ('PROVIDER_HEALTH_ORANGE_RATE_PCT', 'Prestataire orange : taux d''echec (%)',
   'Un prestataire passe orange quand son taux d''echec depasse ce seuil sur la fenetre.', '{"value": 20}', 1, 100),
  ('PROVIDER_HEALTH_WINDOW_MIN', 'Fenetre de taux d''echec (min)',
   'Fenetre glissante du calcul du taux d''echec.', '{"value": 15}', 1, 240),
  ('PROVIDER_HEALTH_MIN_SAMPLES', 'Appels minimum pour le taux d''echec',
   'Sous ce nombre d''appels dans la fenetre, aucun passage en orange.', '{"value": 5}', 1, 100)
) AS v(key, label_fr, description, value, min_v, max_v)
WHERE NOT EXISTS (SELECT 1 FROM business_rules b WHERE b.key = v.key);
