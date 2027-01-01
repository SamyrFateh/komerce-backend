-- @komerce-arch-lite
-- @role lab-snapshot-sanitizer
-- @domain recette
-- @layer ops
-- @owner backend-core
-- @purpose Assainir une copie restaurée du staging AVANT export vers les laboratoires locaux des agents.
-- @impact-areas recette, staging-only
--
-- Exécuté UNIQUEMENT sur la copie restaurée dans le runner (jamais sur le staging).
-- Fail-closed : le bloc final lève une exception si une donnée personnelle ou un secret subsiste.
-- Variable psql requise : :'lab_hash' (bcrypt du mot de passe de laboratoire, commun à tous les comptes).
\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('lab.hash', :'lab_hash', true);
-- Copie jetable du runner : les déclencheurs métier (machines d'état) ne doivent pas bloquer l'assainissement.
SET LOCAL session_replication_role = replica;

-- 1. Secrets, sessions, messages et journaux de sortie : vidés.
TRUNCATE otp_codes, sms_log, notification_log, client_notifications,
         client_request_consultations, conversation_attachments, conversation_messages, credential_action_tokens,
         market_team_invitations, pickup_client_session_items, pickup_client_sessions,
         pickup_print_tokens, pickup_verify_attempts, revoked_tokens, webauthn_credentials,
         supplier_oauth_connections, paypal_events_processed, stripe_events_processed;

-- 2. Identifiants et coordonnées : remplacés par des valeurs fictives déterministes.
CREATE TEMP TABLE lab_keep_email AS
  SELECT u.id FROM users u JOIN e2e_test_accounts e ON e.user_id = u.id;
CREATE FUNCTION pg_temp.fake_phone(seed text) RETURNS text LANGUAGE sql IMMUTABLE AS
  $$ SELECT '+999' || translate(substr(md5(seed), 1, 9), 'abcdef', '123456') $$;

UPDATE users SET
  email = CASE WHEN id IN (SELECT id FROM lab_keep_email) THEN email
               ELSE 'u-' || substr(md5(id::text), 1, 12) || '@lab.invalid' END,
  phone = CASE WHEN phone IS NULL THEN NULL ELSE pg_temp.fake_phone(id::text || 'p') END,
  phone_payer = CASE WHEN phone_payer IS NULL THEN NULL ELSE pg_temp.fake_phone(id::text || 'pp') END,
  whatsapp_phone = CASE WHEN whatsapp_phone IS NULL THEN NULL ELSE pg_temp.fake_phone(id::text || 'w') END,
  full_name = CASE WHEN id IN (SELECT id FROM lab_keep_email) THEN full_name
                   ELSE 'Compte ' || substr(md5(id::text), 1, 6) END,
  password_hash = :'lab_hash',
  magic_token = NULL, magic_token_expires_at = NULL;

UPDATE orders SET
  tracking_phone = CASE WHEN tracking_phone IS NULL THEN NULL ELSE pg_temp.fake_phone(id::text || 't') END,
  tracking_phone_secondary = NULL,
  pickup_secret_hash = NULL, pickup_secret_salt = NULL, pickup_secret_last4 = NULL, qr_token = NULL,
  paypal_payer_email = NULL, paypal_payer_id = NULL, stripe_receipt_email = NULL, stripe_card_last4 = NULL,
  payer_name = NULL, payer_id_type = NULL, payer_id_number = NULL, payer_note = NULL, mobile_money_payer_name = NULL;

UPDATE recipients SET full_name = 'Destinataire ' || substr(md5(id::text), 1, 6),
  phone = CASE WHEN phone IS NULL THEN NULL ELSE pg_temp.fake_phone(id::text) END;
UPDATE parcels SET recipient_name = CASE WHEN recipient_name IS NULL THEN NULL ELSE 'Destinataire' END,
  recipient_phone = CASE WHEN recipient_phone IS NULL THEN NULL ELSE pg_temp.fake_phone(id::text) END;
UPDATE invoices SET client_name = 'Client', client_phone = pg_temp.fake_phone(id::text), public_token = NULL;
UPDATE inquiries SET requester_phone = pg_temp.fake_phone(id::text);
UPDATE client_requests SET verified_callback_phone = NULL;
UPDATE user_pickup_authorizations SET authorized_given_names = 'Prenom', normalized_given_names = 'PRENOM',
  authorized_family_name = 'Nom', normalized_family_name = 'NOM';
UPDATE partners SET contact_name = NULL, contact_phone = NULL, contact_email = NULL, email = NULL, phone = NULL, whatsapp_url = NULL;
UPDATE carriers SET contact_name = NULL, contact_phone = NULL, contact_email = NULL;
UPDATE suppliers SET contact_name = NULL, contact_phone = NULL, contact_email = NULL, secure_transport_contact = NULL,
  api_key_enc = NULL, api_secret_enc = NULL;
UPDATE providers SET phone = pg_temp.fake_phone(id::text), public_phone = NULL, public_whatsapp = NULL;
UPDATE relais SET phone = CASE WHEN phone IS NULL THEN NULL ELSE pg_temp.fake_phone(id::text) END;
-- provider_credentials.credential_ref est une clé primaire opaque (cred_<hex>) sans secret : conservée.
UPDATE sourcing_sources SET credential_ref = NULL;
UPDATE market_payment_accounts SET credentials_ref = CASE WHEN credentials_ref IS NULL THEN NULL ELSE 'lab:disabled' END, account_holder = 'Titulaire';
UPDATE shared_carts SET token = md5(id::text);
UPDATE cart_shares SET share_token = md5(id::text);

-- 3. Filet générique : e-mails et téléphones internationaux résiduels dans tout texte ou JSON.
DO $$
DECLARE c record; email_re text := '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}';
        phone_re text := '\+(?!999)[0-9][0-9 .-]{7,16}[0-9]';
BEGIN
  FOR c IN SELECT k.table_name, k.column_name, k.data_type FROM information_schema.columns k
           JOIN information_schema.tables t USING (table_schema, table_name)
           WHERE k.table_schema = 'public' AND t.table_type = 'BASE TABLE'
             AND k.data_type IN ('text', 'character varying', 'jsonb', 'json')
             AND NOT (k.table_name = 'users' AND k.column_name = 'email')
             AND k.is_generated = 'NEVER' AND k.is_updatable = 'YES'
  LOOP
    IF c.data_type IN ('jsonb', 'json') THEN
      EXECUTE format($f$UPDATE %I SET %I = regexp_replace(regexp_replace(%I::text, %L, 'x@lab.invalid', 'g'), %L, '+999000000', 'g')::%s
                       WHERE %I::text ~ %L OR %I::text ~ %L$f$,
        c.table_name, c.column_name, c.column_name, email_re, phone_re, c.data_type,
        c.column_name, email_re, c.column_name, phone_re);
    ELSE
      EXECUTE format($f$UPDATE %I SET %I = regexp_replace(regexp_replace(%I, %L, 'x@lab.invalid', 'g'), %L, '+999000000', 'g')
                       WHERE %I ~ %L OR %I ~ %L$f$,
        c.table_name, c.column_name, c.column_name, email_re, phone_re,
        c.column_name, email_re, c.column_name, phone_re);
    END IF;
  END LOOP;
END $$;

-- 4. Vérification fail-closed (comptages seulement, jamais de valeurs).
DO $$
DECLARE n bigint;
BEGIN
  SELECT count(*) INTO n FROM users WHERE password_hash IS DISTINCT FROM current_setting('lab.hash')
     OR magic_token IS NOT NULL OR (phone IS NOT NULL AND phone !~ '^\+999');
  IF n > 0 THEN RAISE EXCEPTION 'LAB_SANITIZE_USERS_RESIDUE %', n; END IF;
  SELECT count(*) INTO n FROM users u WHERE email !~ '@lab\.invalid$'
     AND NOT EXISTS (SELECT 1 FROM e2e_test_accounts e WHERE e.user_id = u.id);
  IF n > 0 THEN RAISE EXCEPTION 'LAB_SANITIZE_EMAIL_RESIDUE %', n; END IF;
  SELECT count(*) INTO n FROM orders WHERE pickup_secret_hash IS NOT NULL OR payer_id_number IS NOT NULL
     OR (tracking_phone IS NOT NULL AND tracking_phone !~ '^\+999');
  IF n > 0 THEN RAISE EXCEPTION 'LAB_SANITIZE_ORDERS_RESIDUE %', n; END IF;
  SELECT (SELECT count(*) FROM otp_codes) + (SELECT count(*) FROM sms_log) + (SELECT count(*) FROM webauthn_credentials)
       + (SELECT count(*) FROM supplier_oauth_connections) + (SELECT count(*) FROM pickup_client_sessions) INTO n;
  IF n > 0 THEN RAISE EXCEPTION 'LAB_SANITIZE_SECRETS_RESIDUE %', n; END IF;
END $$;

COMMIT;
