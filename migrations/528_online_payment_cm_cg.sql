-- Décision du propriétaire, 01/01/2027 : les pays ouverts acceptent Stripe et PayPal comme les Comores,
-- sur les mêmes comptes marchands Komerce. Un pays en préparation reste décidé à son ouverture.
-- Une autorisation retirée volontairement n'est pas rétablie.
-- Rollback : UPDATE market_central_collection_modes SET revoked_at=now() WHERE evidence_ref='decision-proprietaire:2027-01-01';
INSERT INTO market_central_collection_modes (market_id, payment_mode, evidence_ref)
SELECT m.id, v.payment_mode, 'decision-proprietaire:2027-01-01'
  FROM markets m
 CROSS JOIN (VALUES ('stripe_eur'), ('paypal_eur')) AS v(payment_mode)
 WHERE m.code IN ('CM', 'CG')
ON CONFLICT (market_id, payment_mode) DO NOTHING;
