-- @migration 508a_market_delegation_customs_clear_ceiling.sql
-- @domain    market-delegation
-- @purpose   Prérequis de la 509, qui échoue dès qu'un responsable actif appartient à une
--            affectation suspendue ou en préparation : elle lui donne customs.clear alors
--            que le plafond n'est relevé que pour les affectations ACTIVE (garde
--            enforce_membership_capability_within_ceiling). La 509 est fusionnée, donc
--            immuable : le plafond est relevé ici, avant elle.
--            Aucun droit n'est donné par cette migration ; un marché non actif refuse
--            toujours les gestes (resolveAuthorization).

INSERT INTO capability_registry (
  capability, class, domain, authority_scope, delegation_mode, requires_audit, status, effect, amount_bearing
) VALUES (
  'customs.clear','DELEGATION','operations','MARKET','DELEGABLE',TRUE,'LIVE','ACT',FALSE
)
ON CONFLICT (capability) DO NOTHING;

INSERT INTO assignment_capability_ceiling (assignment_id, capability, granted_by)
SELECT a.id, 'customs.clear', a.granted_by
  FROM market_operating_assignments a
 WHERE EXISTS (
     SELECT 1 FROM assignment_memberships am
      WHERE am.assignment_id = a.id AND am.status = 'ACTIVE'
   )
   AND NOT EXISTS (
     SELECT 1 FROM assignment_capability_ceiling acc
      WHERE acc.assignment_id = a.id
        AND acc.capability = 'customs.clear'
        AND acc.revoked_at IS NULL
   );
