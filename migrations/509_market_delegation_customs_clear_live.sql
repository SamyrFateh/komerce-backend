-- @migration 509_market_delegation_customs_clear_live.sql
-- @domain    market-delegation
-- @purpose   La douane relève du responsable de marché (décision propriétaire 23/12/2026,
--            après D6b et la mainlevée du 16/11/2026) : dossier douanier, droits constatés,
--            mainlevée et livraison locale, sur SON marché seulement. Les responsables
--            existants reçoivent le droit ; les futurs l'ont par le modèle de plafond.
--            Fret, frais, rapprochement et clôture restent centraux.

INSERT INTO capability_registry (
  capability, class, domain, authority_scope, delegation_mode, requires_audit, status, effect, amount_bearing
) VALUES (
  'customs.clear','DELEGATION','operations','MARKET','DELEGABLE',TRUE,'LIVE','ACT',FALSE
)
ON CONFLICT (capability) DO UPDATE SET
  class = EXCLUDED.class,
  domain = EXCLUDED.domain,
  authority_scope = EXCLUDED.authority_scope,
  delegation_mode = EXCLUDED.delegation_mode,
  requires_audit = EXCLUDED.requires_audit,
  status = EXCLUDED.status,
  effect = EXCLUDED.effect,
  amount_bearing = EXCLUDED.amount_bearing,
  updated_at = NOW();

INSERT INTO ceiling_template_capabilities (template_id, capability)
SELECT ct.id, 'customs.clear'
  FROM ceiling_templates ct
 WHERE ct.is_current = TRUE
ON CONFLICT DO NOTHING;

-- Les anciens assignments doivent pouvoir déléguer la capability avant que
-- leur responsable la reçoive. Les ceilings futurs l'ont déjà via le template.
INSERT INTO assignment_capability_ceiling (assignment_id, capability, granted_by)
SELECT a.id, 'customs.clear', a.granted_by
  FROM market_operating_assignments a
 WHERE a.status = 'ACTIVE'
   AND NOT EXISTS (
     SELECT 1
       FROM assignment_capability_ceiling acc
      WHERE acc.assignment_id = a.id
        AND acc.capability = 'customs.clear'
        AND acc.revoked_at IS NULL
   );

-- Même signal manager que les migrations 203/204/205 : gestion d'équipe et lecture
-- réseau. Ni lecteur, ni agent, ni rôle global.
WITH eligible AS (
  SELECT am.id AS membership_id, am.assignment_id, am.user_id
    FROM assignment_memberships am
   WHERE am.status = 'ACTIVE'
     AND EXISTS (
       SELECT 1 FROM membership_capabilities mc
        WHERE mc.membership_id = am.id
          AND mc.capability = 'team.grant'
          AND mc.revoked_at IS NULL
     )
     AND EXISTS (
       SELECT 1 FROM membership_capabilities mc
        WHERE mc.membership_id = am.id
          AND mc.capability = 'team.revoke'
          AND mc.revoked_at IS NULL
     )
     AND EXISTS (
       SELECT 1 FROM membership_capabilities mc
        WHERE mc.membership_id = am.id
          AND mc.capability = 'network.read'
          AND mc.revoked_at IS NULL
     )
), inserted AS (
  INSERT INTO membership_capabilities (membership_id, capability, granted_by)
  SELECT e.membership_id, 'customs.clear', e.user_id
    FROM eligible e
   WHERE NOT EXISTS (
     SELECT 1 FROM membership_capabilities mc
      WHERE mc.membership_id = e.membership_id
        AND mc.capability = 'customs.clear'
        AND mc.revoked_at IS NULL
   )
  RETURNING membership_id
)
INSERT INTO market_delegation_audit (
  actor_user_id,
  assignment_id,
  membership_id,
  capability,
  action,
  payload_before,
  payload_after,
  occurred_at,
  correlation_id
)
SELECT NULL,
       am.assignment_id,
       am.id,
       'customs.clear',
       'CAPABILITY_GRANTED_BY_PROMOTION',
       NULL,
       jsonb_build_object('capability', 'customs.clear', 'source', 'migration-509'),
       NOW(),
       'migration-509'
  FROM inserted i
  JOIN assignment_memberships am ON am.id = i.membership_id;
