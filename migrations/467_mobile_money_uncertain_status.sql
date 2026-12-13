-- @migration 467_mobile_money_uncertain_status.sql
-- @domain payment
-- @purpose Autorise le statut `uncertain` (initiation sans réponse KartaPay/Orange Money) ; idempotent, aucune donnée modifiée.
-- Retour arrière (manuel, uniquement si aucune ligne `uncertain` n'existe) :
--   ALTER TABLE mobile_money_transactions DROP CONSTRAINT mobile_money_status_chk;
--   ALTER TABLE mobile_money_transactions ADD CONSTRAINT mobile_money_status_chk
--     CHECK (status IN ('initiated','pending','succeeded','failed','expired'));
ALTER TABLE mobile_money_transactions
  DROP CONSTRAINT IF EXISTS mobile_money_status_chk;
ALTER TABLE mobile_money_transactions
  ADD CONSTRAINT mobile_money_status_chk
  CHECK (status IN ('initiated', 'pending', 'uncertain', 'succeeded', 'failed', 'expired'));
