-- @migration 510_market_manager_relay_gestures.sql
-- @domain    market-delegation
-- @purpose   Le responsable de marché peut tenir le relais de SON marché (décisions
--            propriétaire du 09/12 et du 23/12/2026) : encaisser, réceptionner le stock
--            local, remettre au client. Droits donnés aux seuls responsables existants
--            (gestion d'équipe et lecture réseau, comme les migrations 203 à 205 et 509).
--            Aucun plafond n'est créé ni relevé : là où le central a retiré un droit du
--            plafond, il n'est pas donné. La limite de montant est celle du plafond.

WITH wanted(capability) AS (
  VALUES ('execution.cash.confirm'), ('execution.parcel.receive'), ('execution.parcel.collect')
), eligible AS (
  SELECT am.id AS membership_id, am.assignment_id, am.user_id, acc.capability, acc.limit_amount
    FROM assignment_memberships am
    JOIN assignment_capability_ceiling acc ON acc.assignment_id = am.assignment_id AND acc.revoked_at IS NULL
    JOIN wanted w ON w.capability = acc.capability
   WHERE am.status = 'ACTIVE'
     AND (SELECT COUNT(DISTINCT mc.capability) FROM membership_capabilities mc
           WHERE mc.membership_id = am.id AND mc.revoked_at IS NULL
             AND mc.capability IN ('team.grant','team.revoke','network.read')) = 3
     AND NOT EXISTS (
       SELECT 1 FROM membership_capabilities mc
        WHERE mc.membership_id = am.id AND mc.capability = acc.capability AND mc.revoked_at IS NULL
     )
), inserted AS (
  INSERT INTO membership_capabilities (membership_id, capability, granted_by, limit_amount)
  SELECT membership_id, capability, user_id, limit_amount FROM eligible
  RETURNING membership_id, capability
)
INSERT INTO market_delegation_audit (
  actor_user_id, assignment_id, membership_id, capability, action,
  payload_before, payload_after, occurred_at, correlation_id
)
SELECT NULL, am.assignment_id, am.id, i.capability, 'CAPABILITY_GRANTED_BY_PROMOTION', NULL,
       jsonb_build_object('capability', i.capability, 'source', 'migration-510'), NOW(), 'migration-510'
  FROM inserted i JOIN assignment_memberships am ON am.id = i.membership_id;
