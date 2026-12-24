/**
 * @komerce-arch
 * @role          market-delegation-write-service
 * @domain        market-delegation
 * @layer         service
 * @criticality   high
 * @inputs        assignment, ceiling, memberships, member_capabilities, actor
 * @outputs       delegated_market_authority
 * @depends       services/capability-registry.js
 * @used-by       middleware/require-market-delegated-capability.js, middleware/require-market-execution-capability.js, routes/admin-action-center.js, routes/admin-dashboard-market.js, routes/admin-finance-accounting-workspace.js, routes/admin-market-control-plane.js, routes/admin-market-settlement.js, routes/admin-order-360.js, routes/admin-pricing-workspace.js, routes/admin-shipping-customs-workspace.js, routes/hub.js, routes/market-delegation-catalog.js, routes/market-delegation-market-config.js, routes/scan-terminal.js, services/cash-custody-service.js, services/cash-deposit-service.js, services/central-market-operation-service.js, services/central-user-operation-service.js, services/dashboard-admin-context.js, services/economic-cost-center-read-model.js, services/economic-cost-reference-service.js, services/economic-cost-write-authority.js, services/finance-accounting-workspace.js, services/management-preparation-fence.js, services/market-cash-control-policy-service.js, services/market-control-plane.js, services/market-delegation-catalog-service.js, services/market-delegation-client-case-service.js, services/market-delegation-client-request-service.js, services/market-delegation-local-offer-service.js, services/market-delegation-local-stock-service.js, services/market-delegation-network-operation-service.js, services/market-delegation-network-service.js, services/market-delegation-provider-service.js, services/market-delegation-read-authority.js, services/market-delegation-settlement-service.js, services/market-delegation-structure-event-service.js, services/market-delegation-team-service.js, services/market-delivery-proof-service.js, services/market-operator-provisioning.js, services/market-payment-account-service.js, services/market-provisioning-service.js, services/market-transport-sale-rate-command.js, services/order-read-authorization.js, services/relay-dashboard-queries.js, services/relay-order-task-leases.js
 * @used-by-note  market-delegation routes, market-scope-projector, team service
 * @db-read       markets, users, capability_registry, ceiling_templates, ceiling_template_capabilities, market_operating_assignments, assignment_capability_ceiling, assignment_memberships, membership_capabilities
 * @db-write      market_operating_assignments, assignment_capability_ceiling, assignment_memberships, membership_capabilities, market_delegation_audit
 * @db-txn        caller-owned
 * @doctrine      one_active_assignment_per_market, delegated_rights_subset, keep_one_team_grantor
 * @impact-areas  market, authorization, delegation
 * @version       2026-09
 */
'use strict';

const { validateCeilingCapabilities } = require('./capability-registry');

function requireExecutor(executor) {
  if (!executor || typeof executor.query !== 'function') throw new TypeError('market-delegation-service: executor.query requis');
  return executor;
}

function normalizeCapabilities(capabilities) {
  return [...new Set((capabilities || []).filter(Boolean).map(String))].sort();
}

function delegationError(code, message, status = 403) {
  const error = new Error(message || code);
  error.code = code;
  error.status = status;
  return error;
}

function normalizeMarketCode(value) {
  const code = String(value || '').trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

// Closed list: preparation is not commercial or financial operation.
const PREPARATION_CAPABILITIES = Object.freeze([
  'team.read', 'team.invite', 'team.grant', 'team.revoke',
  'network.read', 'network.create', 'network.update', 'network.suspend',
  'market_config.read',
]);

const PREPARATION_PRICING_CAPABILITIES = Object.freeze(['pricing.read','pricing.decide']);
const PREPARATION_REFERENCE_CAPABILITIES = Object.freeze(['pricing.read','pricing.cost_component.update','structure.event.record','pricing.policy.set']);

async function resolveActiveAssignmentByMarketCode(executor, marketCode, { allowProvisioning = false } = {}) {
  const db = requireExecutor(executor);
  const code = normalizeMarketCode(marketCode);
  if (!code) throw delegationError('MARKET_CODE_INVALID', 'Code marché invalide.', 400);

  const { rows } = await db.query(
    `SELECT m.id AS market_id,
            m.code AS market_code,
            m.name AS market_name,
            m.currency,
            m.lifecycle_status,
            a.id AS assignment_id,
            a.status AS assignment_status
       FROM markets m
       LEFT JOIN market_operating_assignments a
         ON a.market_id = m.id AND a.status = 'ACTIVE'
      WHERE m.code = $1
        AND m.lifecycle_status IN ('ACTIVE','SUSPENDED'${allowProvisioning === true ? ",'PROVISIONING'" : ''})
      LIMIT 1`,
    [code]
  );
  const row = rows[0];
  if (!row || (row.lifecycle_status === 'PROVISIONING' && allowProvisioning !== true)) throw delegationError('MARKET_NOT_FOUND', `Marché ${code} introuvable ou inactif.`, 404);
  if (!row.assignment_id) {
    throw delegationError('MARKET_ASSIGNMENT_NOT_ACTIVE', `Aucun Market Operating Assignment actif pour ${code}.`, 409);
  }
  return row;
}

async function audit(db, { actorUserId = null, marketId = null, assignmentId = null, membershipId = null, capability = null, action, before = null, after = null, correlationId = null }) {
  await db.query(
    `INSERT INTO market_delegation_audit
      (actor_user_id, assignment_id, membership_id, capability, action, payload_before, payload_after, correlation_id, market_id)
     VALUES ($1::uuid,$2::uuid,$3::uuid,$4,$5,$6::jsonb,$7::jsonb,$8,$9::uuid)`,
    [actorUserId, assignmentId, membershipId, capability, action,
      before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after), correlationId, marketId]
  );
}

async function currentTemplate(db) {
  const { rows } = await db.query(`SELECT id, name, version FROM ceiling_templates WHERE is_current = TRUE LIMIT 1`);
  if (!rows[0]) throw new Error('market_delegation_current_ceiling_template_missing');
  return rows[0];
}

async function createAssignment(executor, { marketId, actorUserId = null, effectiveFrom = null, effectiveUntil = null, status = 'DRAFT', templateId = null, correlationId = null }) {
  const db = requireExecutor(executor);
  const template = templateId ? { id: templateId } : await currentTemplate(db);
  const { rows } = await db.query(
    `INSERT INTO market_operating_assignments (market_id,status,effective_from,effective_until,granted_by)
     VALUES ($1::uuid,$2,COALESCE($3::timestamptz,NOW()),$4::timestamptz,$5::uuid)
     RETURNING *`, [marketId, status, effectiveFrom, effectiveUntil, actorUserId]
  );
  const assignment = rows[0];
  await db.query(
    `INSERT INTO assignment_capability_ceiling (assignment_id, capability, granted_by)
     SELECT $1::uuid, ctc.capability, $2::uuid
       FROM ceiling_template_capabilities ctc
       JOIN capability_registry cr ON cr.capability = ctc.capability
      WHERE ctc.template_id = $3::uuid
        AND cr.authority_scope = 'MARKET'
        AND cr.delegation_mode = 'DELEGABLE'
     ON CONFLICT DO NOTHING`, [assignment.id, actorUserId, template.id]
  );
  await audit(db, { actorUserId, marketId, assignmentId: assignment.id, action: 'ASSIGNMENT_CREATED', after: { market_id: marketId, status, template_id: template.id }, correlationId });
  return assignment;
}

async function setAssignmentStatus(executor, { assignmentId, status, reason = null, actorUserId = null, correlationId = null }) {
  const db = requireExecutor(executor);
  const { rows: beforeRows } = await db.query(`SELECT id, market_id, status FROM market_operating_assignments WHERE id=$1::uuid FOR UPDATE`, [assignmentId]);
  if (!beforeRows[0]) return null;
  const { rows } = await db.query(
    `UPDATE market_operating_assignments SET status=$2, updated_at=NOW() WHERE id=$1::uuid RETURNING *`,
    [assignmentId, status]
  );
  await audit(db, { actorUserId, assignmentId, action: 'ASSIGNMENT_STATUS_CHANGED', before: beforeRows[0], after: reason ? { status, reason } : { status }, correlationId });
  return rows[0];
}

async function replaceCeiling(executor, { assignmentId, capabilities, actorUserId = null, correlationId = null }) {
  const db = requireExecutor(executor);
  const requested = normalizeCapabilities(capabilities);
  const validation = await validateCeilingCapabilities(db, requested);
  if (!validation.ok) {
    const error = new Error(`market_delegation_invalid_ceiling:${validation.invalid.join(',')}`);
    error.code = 'MARKET_DELEGATION_INVALID_CEILING';
    throw error;
  }

  const { rows: previousRows } = await db.query(
    `SELECT capability FROM assignment_capability_ceiling
      WHERE assignment_id=$1::uuid AND revoked_at IS NULL
      FOR UPDATE`, [assignmentId]
  );
  const previous = previousRows.map(row => row.capability);
  const requestedSet = new Set(requested);
  const removed = previous.filter(capability => !requestedSet.has(capability));

  if (removed.length) {
    const { rows: revokedGrants } = await db.query(
      `UPDATE membership_capabilities mc
          SET revoked_at=NOW(), revoked_by=$2::uuid
         FROM assignment_memberships am
        WHERE mc.membership_id=am.id
          AND am.assignment_id=$1::uuid
          AND am.status='ACTIVE'
          AND mc.revoked_at IS NULL
          AND mc.capability = ANY($3::text[])
      RETURNING mc.membership_id, mc.capability`,
      [assignmentId, actorUserId, removed]
    );
    for (const grant of revokedGrants) {
      await audit(db, {
        actorUserId,
        assignmentId,
        membershipId: grant.membership_id,
        capability: grant.capability,
        action: 'CAPABILITY_REVOKED_BY_CEILING',
        correlationId,
      });
    }
  }

  await db.query(
    `UPDATE assignment_capability_ceiling
        SET revoked_at=NOW(), revoked_by=$2::uuid
      WHERE assignment_id=$1::uuid
        AND revoked_at IS NULL
        AND NOT (capability = ANY($3::text[]))`,
    [assignmentId, actorUserId, requested]
  );

  for (const capability of requested) {
    await db.query(
      `INSERT INTO assignment_capability_ceiling (assignment_id, capability, granted_by)
       SELECT $1::uuid,$2,$3::uuid
       WHERE NOT EXISTS (
         SELECT 1 FROM assignment_capability_ceiling
          WHERE assignment_id=$1::uuid AND capability=$2 AND revoked_at IS NULL
       )`,
      [assignmentId, capability, actorUserId]
    );
  }

  await audit(db, { actorUserId, assignmentId, action: 'CEILING_REPLACED', before: previous, after: requested, correlationId });
  return requested;
}

async function activeMembershipForUser(executor, assignmentId, userId) {
  const db = requireExecutor(executor);
  const { rows } = await db.query(
    `SELECT id, assignment_id, user_id, status
       FROM assignment_memberships
      WHERE assignment_id=$1::uuid AND user_id=$2::uuid AND status='ACTIVE'
      LIMIT 1`, [assignmentId, userId]
  );
  return rows[0] || null;
}

async function activeMembershipCapabilities(executor, membershipId) {
  const db = requireExecutor(executor);
  const { rows } = await db.query(
    `SELECT capability
       FROM membership_capabilities
      WHERE membership_id=$1::uuid AND revoked_at IS NULL
      ORDER BY capability`, [membershipId]
  );
  return rows.map(row => row.capability);
}

async function grantableCapabilitiesForActor(executor, { assignmentId, actorUserId = null, actorIsCentral = false }) {
  const db = requireExecutor(executor);
  const { rows: ceilingRows } = await db.query(
    `SELECT acc.capability, registry.class, registry.status
       FROM assignment_capability_ceiling acc
       JOIN capability_registry registry ON registry.capability = acc.capability
      WHERE acc.assignment_id=$1::uuid
        AND acc.revoked_at IS NULL
      ORDER BY acc.capability`,
    [assignmentId]
  );
  if (actorIsCentral) {
    return ceilingRows.filter(row => row.status === 'LIVE').map(row => row.capability);
  }
  const membership = await activeMembershipForUser(db, assignmentId, actorUserId);
  if (!membership) {
    const error = new Error('market_delegation_grantor_membership_required');
    error.code = 'MARKET_DELEGATION_GRANTOR_MEMBERSHIP_REQUIRED';
    throw error;
  }
  const actorCaps = new Set(await activeMembershipCapabilities(db, membership.id));
  const canDelegateExecution = actorCaps.has('team.grant');
  return ceilingRows
    .filter(row => actorCaps.has(row.capability) || (
      canDelegateExecution && row.class === 'EXECUTION' && row.status === 'LIVE'
    ))
    .map(row => row.capability);
}

// Porte d'entrée générique de toute route market-delegation : résout le
// marché → l'assignment ACTIVE → la membership de l'appelant → vérifie que la
// capability requise est à la fois détenue par le membre et toujours dans le
// ceiling actif de l'assignment. Utilisée par team/network/provider — un seul
// point de vérité pour "qui peut faire quoi sur quel marché".
async function listAuthorizedMarketsForCapability(executor, { userId, requiredCapability }) {
  const db = requireExecutor(executor);
  if (!userId) throw delegationError('AUTH_REQUIRED', 'Authentification requise.', 401);
  if (!requiredCapability) throw new TypeError('requiredCapability requis');

  const { rows } = await db.query(
    `SELECT m.id AS market_id,
            m.code AS market_code,
            m.name AS market_name,
            m.currency,
            a.id AS assignment_id,
            am.id AS membership_id
       FROM assignment_memberships am
       JOIN market_operating_assignments a
         ON a.id = am.assignment_id
        AND a.status = 'ACTIVE'
       JOIN markets m
         ON m.id = a.market_id
        AND (m.lifecycle_status IN ('ACTIVE','SUSPENDED') OR ($3::boolean AND m.lifecycle_status = 'PROVISIONING'))
       JOIN membership_capabilities mc
         ON mc.membership_id = am.id
        AND mc.capability = $2
        AND mc.revoked_at IS NULL
       JOIN assignment_capability_ceiling acc
         ON acc.assignment_id = a.id
        AND acc.capability = $2
        AND acc.revoked_at IS NULL
       JOIN capability_registry cr
         ON cr.capability = acc.capability
        AND (m.lifecycle_status = 'ACTIVE' OR cr.effect = 'READ' OR ($3::boolean AND m.lifecycle_status = 'PROVISIONING'))
      WHERE am.user_id = $1::uuid
        AND am.status = 'ACTIVE'
      ORDER BY m.code`,
    [userId, requiredCapability, PREPARATION_CAPABILITIES.includes(requiredCapability)]
  );
  return rows;
}

async function resolveSingleMarketAuthorization(executor, { userId, requiredCapability }) {
  const db = requireExecutor(executor);
  if (!userId) throw delegationError('AUTH_REQUIRED', 'Authentification requise.', 401);
  if (!requiredCapability) throw new TypeError('requiredCapability requis');

  const { rows } = await db.query(
    `SELECT m.id AS market_id,
            m.code AS market_code,
            m.name AS market_name,
            m.currency,
            a.id AS assignment_id,
            am.id AS membership_id,
            am.user_id AS membership_user_id,
            EXISTS (
              SELECT 1
                FROM membership_capabilities mc
                JOIN assignment_capability_ceiling acc
                  ON acc.assignment_id = a.id
                 AND acc.capability = mc.capability
                 AND acc.revoked_at IS NULL
                JOIN capability_registry cr
                  ON cr.capability = acc.capability
                 AND (m.lifecycle_status = 'ACTIVE' OR cr.effect = 'READ')
               WHERE mc.membership_id = am.id
                 AND mc.capability = $2
                 AND mc.revoked_at IS NULL
            ) AS has_capability
       FROM assignment_memberships am
       JOIN market_operating_assignments a
         ON a.id = am.assignment_id
        AND a.status = 'ACTIVE'
       JOIN markets m
         ON m.id = a.market_id
        AND m.lifecycle_status IN ('ACTIVE','SUSPENDED')
      WHERE am.user_id = $1::uuid
        AND am.status = 'ACTIVE'
      ORDER BY m.code`,
    [userId, requiredCapability]
  );

  if (!rows.length) {
    throw delegationError(
      'MARKET_CAPABILITY_REQUIRED',
      `Capability ${requiredCapability} requise sur une membership marché active.`,
      403
    );
  }
  if (rows.length !== 1) {
    throw delegationError(
      'MARKET_SINGLE_ASSIGNMENT_REQUIRED',
      'Cette fonction opérationnelle exige exactement un marché actif.',
      409
    );
  }
  if (!rows[0].has_capability) {
    throw delegationError(
      'MARKET_CAPABILITY_REQUIRED',
      `Capability ${requiredCapability} requise sur une membership marché active.`,
      403
    );
  }
  const { has_capability: _proof, ...authorization } = rows[0];
  return authorization;
}

async function resolveAuthorization(executor, { userId, marketCode, requiredCapability, allowProvisioningProjection = false, allowPreparationPricing = false, allowPreparationReference = false }) {
  const db = requireExecutor(executor);
  if (!userId) throw delegationError('AUTH_REQUIRED', 'Authentification requise.', 401);
  const preparationPricing = allowPreparationPricing === true && PREPARATION_PRICING_CAPABILITIES.includes(requiredCapability);
  const preparationReference = allowPreparationReference === true && PREPARATION_REFERENCE_CAPABILITIES.includes(requiredCapability);
  const allowProvisioning = PREPARATION_CAPABILITIES.includes(requiredCapability) || preparationPricing || preparationReference ||
    (!requiredCapability && allowProvisioningProjection === true);
  const assignment = await resolveActiveAssignmentByMarketCode(db, marketCode, { allowProvisioning });
  const membership = await activeMembershipForUser(db, assignment.assignment_id, userId);
  if (!membership) {
    throw delegationError('MARKET_MEMBERSHIP_REQUIRED', 'Aucune membership active sur ce Market ID.', 403);
  }

  const granted = await activeMembershipCapabilities(db, membership.id);
  const capabilities = assignment.lifecycle_status === 'PROVISIONING'
    ? granted.filter(capability => PREPARATION_CAPABILITIES.includes(capability) ||
      ((preparationPricing || allowProvisioningProjection === true) && PREPARATION_PRICING_CAPABILITIES.includes(capability)) ||
      (preparationReference && PREPARATION_REFERENCE_CAPABILITIES.includes(capability))) : granted;
  if (requiredCapability && !capabilities.includes(requiredCapability)) {
    throw delegationError(
      'MARKET_CAPABILITY_REQUIRED',
      `Capability ${requiredCapability} requise.`,
      403
    );
  }

  if (requiredCapability) {
    const { rows } = await db.query(
      `SELECT cr.effect
         FROM assignment_capability_ceiling acc
         JOIN capability_registry cr ON cr.capability = acc.capability
        WHERE acc.assignment_id=$1::uuid
          AND acc.capability=$2
          AND acc.revoked_at IS NULL
        LIMIT 1`,
      [assignment.assignment_id, requiredCapability]
    );
    if (!rows[0]) {
      throw delegationError('MARKET_CAPABILITY_OUTSIDE_CEILING', 'Capability absente du ceiling actif.', 403);
    }
    if (assignment.lifecycle_status === 'SUSPENDED' && rows[0].effect !== 'READ') {
      throw delegationError(
        'MARKET_SUSPENDED',
        'Marché suspendu : seules les capabilities READ restent autorisées.',
        409
      );
    }
  }

  return {
    ...assignment,
    membership_id: membership.id,
    membership_user_id: membership.user_id,
    capabilities,
  };
}

async function assertGrantAllowed(db, { assignmentId, capabilities, actorUserId = null, actorIsCentral = false }) {
  const requested = normalizeCapabilities(capabilities);
  if (!requested.length) return { requested, grantorMembership: null };

  const { rows: ceilingRows } = await db.query(
    `SELECT acc.capability, registry.class, registry.status
       FROM assignment_capability_ceiling acc
       JOIN capability_registry registry ON registry.capability = acc.capability
      WHERE acc.assignment_id=$1::uuid
        AND acc.revoked_at IS NULL
        AND acc.capability = ANY($2::text[])`,
    [assignmentId, requested]
  );
  const ceiling = new Map(ceilingRows.map(row => [row.capability, row]));
  const aboveCeiling = requested.filter(capability => !ceiling.has(capability));
  if (aboveCeiling.length) {
    const error = new Error(`market_delegation_capability_above_ceiling:${aboveCeiling.join(',')}`);
    error.code = 'MARKET_DELEGATION_CAPABILITY_ABOVE_CEILING';
    throw error;
  }

  if (actorIsCentral) return { requested, grantorMembership: null };

  const grantorMembership = await activeMembershipForUser(db, assignmentId, actorUserId);
  if (!grantorMembership) {
    const error = new Error('market_delegation_grantor_membership_required');
    error.code = 'MARKET_DELEGATION_GRANTOR_MEMBERSHIP_REQUIRED';
    throw error;
  }
  const grantorCaps = new Set(await activeMembershipCapabilities(db, grantorMembership.id));
  const canDelegateExecution = grantorCaps.has('team.grant');
  const forbidden = requested.filter(capability => {
    if (grantorCaps.has(capability)) return false;
    const meta = ceiling.get(capability);
    return !(canDelegateExecution && meta && meta.class === 'EXECUTION' && meta.status === 'LIVE');
  });
  if (forbidden.length) {
    // Refus métier explicite (4xx) : un droit non détenu ne peut pas être délégué. Le détail liste les droits refusés.
    const error = new Error(`Droit non détenu, délégation refusée : ${forbidden.join(', ')}.`);
    error.code = 'MARKET_DELEGATION_GRANT_EXCEEDS_GRANTOR';
    error.status = 403;
    error.forbidden_capabilities = forbidden;
    throw error;
  }
  return { requested, grantorMembership };
}

async function addMembership(executor, { assignmentId, userId, actorUserId = null, capabilities = [], capabilityLimits = {}, actorIsCentral = false, correlationId = null }) {
  const db = requireExecutor(executor);
  const existing = await activeMembershipForUser(db, assignmentId, userId);
  if (existing) {
    await grantMembershipCapabilities(db, { membershipId: existing.id, capabilities, capabilityLimits, actorUserId, actorIsCentral, correlationId });
    return existing;
  }

  const { rows: [targetUser] } = await db.query(
    `SELECT role,
            EXISTS (
              SELECT 1
                FROM assignment_memberships other
               WHERE other.user_id = $1::uuid
                 AND other.status = 'ACTIVE'
                 AND other.assignment_id <> $2::uuid
            ) AS has_other_active_market
       FROM users
      WHERE id = $1::uuid
      LIMIT 1`,
    [userId, assignmentId]
  );
  if (targetUser && targetUser.role === 'agent_transitaire' && targetUser.has_other_active_market) {
    throw delegationError(
      'TRANSITAIRE_MARKET_MEMBERSHIP_CONFLICT',
      'Un transitaire ne peut être affecté qu’à un seul marché actif.',
      409
    );
  }

  await assertGrantAllowed(db, { assignmentId, capabilities, actorUserId, actorIsCentral });
  const { rows } = await db.query(
    `INSERT INTO assignment_memberships (assignment_id,user_id,status,granted_by)
     VALUES ($1::uuid,$2::uuid,'ACTIVE',$3::uuid)
     RETURNING *`, [assignmentId, userId, actorUserId]
  );
  const membership = rows[0];
  await grantMembershipCapabilities(db, { membershipId: membership.id, capabilities, capabilityLimits, actorUserId, actorIsCentral, correlationId });
  await audit(db, { actorUserId, assignmentId, membershipId: membership.id, action: 'MEMBERSHIP_CREATED', after: { user_id: userId }, correlationId });
  return membership;
}

async function grantMembershipCapabilities(executor, { membershipId, capabilities, capabilityLimits = {}, actorUserId = null, actorIsCentral = false, correlationId = null }) {
  const db = requireExecutor(executor);
  const { rows: targetRows } = await db.query(
    `SELECT id, assignment_id FROM assignment_memberships
      WHERE id=$1::uuid AND status='ACTIVE' LIMIT 1`, [membershipId]
  );
  const target = targetRows[0];
  if (!target) {
    const error = new Error('market_delegation_membership_not_active');
    error.code = 'MARKET_DELEGATION_MEMBERSHIP_NOT_ACTIVE';
    throw error;
  }
  const { requested } = await assertGrantAllowed(db, {
    assignmentId: target.assignment_id,
    capabilities,
    actorUserId,
    actorIsCentral,
  });

  for (const capability of requested) {
    const { rowCount } = await db.query(
      `INSERT INTO membership_capabilities (membership_id, capability, granted_by, limit_amount)
       SELECT $1::uuid,$2,$3::uuid,$4
       WHERE NOT EXISTS (
         SELECT 1 FROM membership_capabilities
          WHERE membership_id=$1::uuid AND capability=$2 AND revoked_at IS NULL
       )`,
      [membershipId, capability, actorUserId,
        Object.prototype.hasOwnProperty.call(capabilityLimits || {}, capability)
          ? Number(capabilityLimits[capability])
          : null]
    );
    if (rowCount) {
      await audit(db, { actorUserId, assignmentId: target.assignment_id, membershipId, capability, action: 'CAPABILITY_GRANTED', correlationId });
    }
  }
  return requested;
}

async function assertTeamGrantContinuity(db, { assignmentId, targetMembershipId, removingCapabilities }) {
  if (!removingCapabilities.includes('team.grant')) return;
  const { rows } = await db.query(
    `SELECT EXISTS (
       SELECT 1
         FROM assignment_memberships am
         JOIN membership_capabilities mc ON mc.membership_id = am.id
        WHERE am.assignment_id=$1::uuid
          AND am.status='ACTIVE'
          AND am.id <> $2::uuid
          AND mc.capability='team.grant'
          AND mc.revoked_at IS NULL
     ) AS has_other_grantor`,
    [assignmentId, targetMembershipId]
  );
  if (!rows[0]?.has_other_grantor) {
    const error = new Error('market_delegation_last_team_grantor');
    error.code = 'MARKET_DELEGATION_LAST_TEAM_GRANTOR';
    throw error;
  }
}

async function replaceMembershipCapabilities(executor, { membershipId, capabilities, capabilityLimits = {}, actorUserId = null, actorIsCentral = false, correlationId = null }) {
  const db = requireExecutor(executor);
  const { rows: targetRows } = await db.query(
    `SELECT id, assignment_id, user_id
       FROM assignment_memberships
      WHERE id=$1::uuid AND status='ACTIVE'
      LIMIT 1 FOR UPDATE`, [membershipId]
  );
  const target = targetRows[0];
  if (!target) {
    const error = new Error('market_delegation_membership_not_active');
    error.code = 'MARKET_DELEGATION_MEMBERSHIP_NOT_ACTIVE';
    throw error;
  }

  const { requested } = await assertGrantAllowed(db, {
    assignmentId: target.assignment_id,
    capabilities,
    actorUserId,
    actorIsCentral,
  });
  const previous = await activeMembershipCapabilities(db, membershipId);
  const requestedSet = new Set(requested);
  const previousSet = new Set(previous);
  const removed = previous.filter(capability => !requestedSet.has(capability));
  const added = requested.filter(capability => !previousSet.has(capability));

  await assertTeamGrantContinuity(db, {
    assignmentId: target.assignment_id,
    targetMembershipId: membershipId,
    removingCapabilities: removed,
  });

  if (removed.length) {
    const { rows: revoked } = await db.query(
      `UPDATE membership_capabilities
          SET revoked_at=NOW(), revoked_by=$2::uuid
        WHERE membership_id=$1::uuid
          AND revoked_at IS NULL
          AND capability = ANY($3::text[])
      RETURNING capability`,
      [membershipId, actorUserId, removed]
    );
    for (const row of revoked) {
      await audit(db, {
        actorUserId,
        assignmentId: target.assignment_id,
        membershipId,
        capability: row.capability,
        action: 'CAPABILITY_REVOKED',
        correlationId,
      });
    }
  }

  if (added.length) {
    await grantMembershipCapabilities(db, {
      membershipId,
      capabilities: added,
      capabilityLimits,
      actorUserId,
      actorIsCentral,
      correlationId,
    });
  }

  await audit(db, {
    actorUserId,
    assignmentId: target.assignment_id,
    membershipId,
    action: 'MEMBERSHIP_CAPABILITIES_REPLACED',
    before: previous,
    after: requested,
    correlationId,
  });
  return requested;
}

async function revokeMembership(executor, { membershipId, actorUserId = null, correlationId = null, allowLastGrantor = false }) {
  const db = requireExecutor(executor);
  const { rows: targetRows } = await db.query(
    `SELECT id, assignment_id, user_id
       FROM assignment_memberships
      WHERE id=$1::uuid AND status='ACTIVE'
      LIMIT 1 FOR UPDATE`, [membershipId]
  );
  const target = targetRows[0];
  if (!target) return null;

  if (!allowLastGrantor) {
    const previous = await activeMembershipCapabilities(db, membershipId);
    await assertTeamGrantContinuity(db, {
      assignmentId: target.assignment_id,
      targetMembershipId: membershipId,
      removingCapabilities: previous,
    });
  }

  const { rows } = await db.query(
    `UPDATE assignment_memberships SET status='REVOKED', revoked_at=NOW(), revoked_by=$2::uuid
      WHERE id=$1::uuid AND status='ACTIVE' RETURNING *`, [membershipId, actorUserId]
  );
  if (!rows[0]) return null;
  await db.query(
    `UPDATE membership_capabilities SET revoked_at=NOW(), revoked_by=$2::uuid
      WHERE membership_id=$1::uuid AND revoked_at IS NULL`,
    [membershipId, actorUserId]
  );
  await audit(db, { actorUserId, assignmentId: rows[0].assignment_id, membershipId, action: 'MEMBERSHIP_REVOKED', correlationId });
  return rows[0];
}


// Caller holds the current assignment and both membership row locks, and has
// validated the outgoing handover and the successor's existing manager rights.
async function replaceOperatingLeadMembership(executor,{assignmentId,marketId,fromMembershipId,toMembershipId,actorUserId,correlationId,reason,handoverReference}){
  const db=requireExecutor(executor);
  const {rows}=await db.query("SELECT id,user_id,is_operating_lead FROM assignment_memberships WHERE assignment_id=$1 AND id=ANY($2::uuid[]) AND status='ACTIVE' ORDER BY id FOR UPDATE",[assignmentId,[fromMembershipId,toMembershipId]]);
  const from=rows.find(m=>m.id===fromMembershipId&&m.is_operating_lead===true);
  const to=rows.find(m=>m.id===toMembershipId&&m.is_operating_lead===false);
  if(!from||!to||from.id===to.id)throw delegationError('LEAD_TRANSFER_STALE','Titulaire ou successeur modifié.',409);
  // Revoke only the outgoing membership; the account and other markets are untouched.
  const revoked=await revokeMembership(db,{membershipId:from.id,actorUserId,correlationId});
  if(!revoked)throw delegationError('LEAD_TRANSFER_STALE','Sortie du titulaire non confirmée.',409);
  const {rows:[next]}=await db.query("UPDATE assignment_memberships SET is_operating_lead=TRUE WHERE id=$1 AND assignment_id=$2 AND status='ACTIVE' AND is_operating_lead=FALSE RETURNING id,user_id",[to.id,assignmentId]);
  if(!next)throw delegationError('LEAD_TRANSFER_STALE','Désignation du successeur non confirmée.',409);
  const fact={assignment_id:assignmentId,from_membership_id:from.id,to_membership_id:to.id,from_user_id:from.user_id,to_user_id:to.user_id,reason,handover_reference:handoverReference,correlation_id:correlationId};
  await audit(db,{actorUserId,marketId,assignmentId,membershipId:to.id,action:'OPERATING_LEAD_REPLACED',before:{membership_id:from.id,user_id:from.user_id},after:fact,correlationId});
  return fact;
}

async function setCentralReferent(executor, {
  assignmentId, userId, actorUserId = null, marketId = null, authorityDomains = [], correlationId = null,
}) {
  const db = requireExecutor(executor);
  const { rows } = await db.query(
    `UPDATE market_operating_assignments
        SET central_referent_user_id=$2::uuid, updated_at=NOW()
      WHERE id=$1::uuid
      RETURNING id, market_id, central_referent_user_id`,
    [assignmentId, userId]
  );
  if (!rows[0]) throw delegationError('MARKET_ASSIGNMENT_NOT_FOUND', 'Affectation marché introuvable.', 404);
  await audit(db, {
    actorUserId,
    marketId: marketId || rows[0].market_id,
    assignmentId,
    action: 'CENTRAL_REFERENT_ASSIGNED',
    after: { user_id: userId, authority_domains: authorityDomains },
    correlationId,
  });
  return rows[0];
}

async function setCeilingAmountLimits(executor, {
  assignmentId, limits, actorUserId = null, marketId = null, correlationId = null,
}) {
  const db = requireExecutor(executor);
  const entries = Object.entries(limits || {}).sort(([a],[b]) => a.localeCompare(b));
  const { rows: requiredRows } = await db.query(
    `SELECT acc.capability
       FROM assignment_capability_ceiling acc
       JOIN capability_registry cr ON cr.capability=acc.capability
      WHERE acc.assignment_id=$1::uuid
        AND acc.revoked_at IS NULL
        AND cr.amount_bearing=TRUE
      ORDER BY acc.capability`,
    [assignmentId]
  );
  const required = requiredRows.map(row => row.capability);
  const supplied = entries.map(([capability]) => capability);
  if (required.length !== supplied.length || required.some((capability, i) => capability !== supplied[i])) {
    throw delegationError(
      'MARKET_CAPABILITY_LIMITS_INCOMPLETE',
      `Limites requises: ${required.join(', ')}.`,
      400
    );
  }
  for (const [capability, rawAmount] of entries) {
    const amount = Number(rawAmount);
    if (!Number.isFinite(amount) || amount < 0) {
      throw delegationError('MARKET_CAPABILITY_LIMIT_INVALID', `Limite invalide pour ${capability}.`, 400);
    }
    await db.query(
      `UPDATE assignment_capability_ceiling
          SET limit_amount=$3
        WHERE assignment_id=$1::uuid
          AND capability=$2
          AND revoked_at IS NULL`,
      [assignmentId, capability, amount]
    );
  }
  await audit(db, {
    actorUserId,
    marketId,
    assignmentId,
    action: 'CEILING_AMOUNT_LIMITS_SET',
    after: Object.fromEntries(entries.map(([capability, amount]) => [capability, Number(amount)])),
    correlationId,
  });
  return Object.fromEntries(entries.map(([capability, amount]) => [capability, Number(amount)]));
}

module.exports = {
  normalizeCapabilities,
  delegationError,
  normalizeMarketCode,
  resolveActiveAssignmentByMarketCode,
  listAuthorizedMarketsForCapability,
  resolveSingleMarketAuthorization,
  resolveAuthorization,
  audit,
  createAssignment,
  setAssignmentStatus,
  setCentralReferent,
  setCeilingAmountLimits,
  replaceCeiling,
  activeMembershipForUser,
  activeMembershipCapabilities,
  grantableCapabilitiesForActor,
  assertGrantAllowed,
  addMembership,
  grantMembershipCapabilities,
  replaceMembershipCapabilities,
  revokeMembership,
  replaceOperatingLeadMembership,
};
