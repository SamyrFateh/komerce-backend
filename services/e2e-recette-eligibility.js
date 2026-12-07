/**
 * @komerce-arch
 * @role          e2e-recette-eligibility-policy
 * @domain        market-delegation
 * @layer         service
 * @criticality   high
 * @inputs        persisted test operator, market membership, grant, parent session and environment
 * @outputs       boolean eligibility, never a credential or business authorization
 * @depends       none
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      explicit_staging_only, temporary_grant, no_role_upgrade
 * @impact-areas  authorization, recette
 * @version       2026-12
 */
'use strict';

// Foundation only: no route or writer consumes this function yet.
// All records must come from trusted server reads, never from a request body.
// A true result is necessary but NOT sufficient for a business mutation:
// the writer must lock and recheck the grant and every campaign object in its transaction.
const MAX_SECONDS = 8 * 60 * 60;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const validId = value => typeof value === 'string' && UUID.test(value);
const validTime = value => Number.isSafeInteger(value) && value > 0;
const validScope = value => typeof value === 'string' && /^[A-Z][A-Z0-9-]{1,31}$/.test(value);

function recetteEnabled(env = process.env) {
  return env.KOMERCE_ENV === 'staging' &&
    env.RAILWAY_ENVIRONMENT_NAME === 'staging' &&
    env.E2E_RECETTE_ENABLED === '1' &&
    !['true', '1'].includes(String(env.KOMERCE_RECETTE_ISOLATED || '').trim().toLowerCase());
}

function eligible({ env = process.env, operator, grant, parent, market, membership,
  now = Math.floor(Date.now() / 1000) } = {}) {
  if (!recetteEnabled(env) || !validTime(now) ||
      !validId(operator?.id) || operator.account_activation_required !== false ||
      !['admin', 'market_operator'].includes(operator.role) ||
      !validId(grant?.id) || grant.revoked_at !== null ||
      !validId(grant.granted_by) || grant.grantor_role !== 'admin' ||
      grant.operator_id !== operator.id || !validScope(grant.simulation_scope) ||
      !validId(market?.id) || market.is_active !== true || market.lifecycle_status !== 'ACTIVE' ||
      grant.market_id !== market.id ||
      !validId(parent?.jti) || parent.scoped !== false || parent.revoked !== false ||
      parent.user_id !== operator.id || grant.parent_jti !== parent.jti ||
      !validTime(parent.exp) || !validTime(parent.auth_time) ||
      parent.auth_time > now || parent.exp <= now ||
      !validTime(grant.issued_at) || !validTime(grant.expires_at) ||
      grant.issued_at < parent.auth_time || grant.issued_at > now ||
      grant.expires_at <= now || grant.expires_at > parent.exp ||
      grant.expires_at - grant.issued_at > MAX_SECONDS) return false;

  if (operator.role === 'market_operator') {
    return validId(membership?.id) && membership.user_id === operator.id &&
      membership.market_id === market.id && membership.status === 'ACTIVE' &&
      membership.assignment_status === 'ACTIVE' && membership.is_operating_lead === true;
  }
  return true;
}

module.exports = { recetteEnabled, eligible, MAX_SECONDS };
