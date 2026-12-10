/**
 * @komerce-arch
 * @role          sourcing-global-access-admin
 * @domain        sourcing
 * @layer         service
 * @criticality   high
 * @inputs        actor_admin, target_user_id, reason
 * @outputs       sourcing_global_access_grant_state
 * @depends       db.js
 * @used-by       routes/admin/users.js
 * @db-read       users, sourcing_global_access_grants
 * @db-write      sourcing_global_access_grants
 * @db-txn        single_statement_or_caller_owned
 * @doctrine      global_sourcing_authority
 * @impact-areas  sourcing, authorization, admin-dashboard
 * @version       2026-12
 */
'use strict';

const db = require('../db');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Rôles que la garde Sourcing (routes/admin-sourcing-workspace.js) peut laisser passer.
const ELIGIBLE_ROLES = ['admin', 'sourcing'];
const fail = (code, status, message) => Object.assign(new Error(message || code), { code, status });

function checkActor(actor) {
  if (!actor || actor.role !== 'admin' || !UUID.test(String(actor.id || ''))) throw fail('SOURCING_ACCESS_ADMIN_ONLY', 403, 'Réservé au rôle admin.');
  return String(actor.id);
}
function checkReason(reason) {
  const r = typeof reason === 'string' ? reason.trim() : '';
  if (r.length < 5 || r.length > 500) throw fail('SOURCING_ACCESS_REASON_REQUIRED', 400, 'Motif obligatoire (5 à 500 caractères).');
  return r;
}
async function loadTarget(q, userId) {
  if (!UUID.test(String(userId || ''))) throw fail('SOURCING_ACCESS_USER_INVALID', 400, 'Utilisateur invalide.');
  const { rows: [u] } = await q.query('SELECT id, role FROM users WHERE id = $1', [userId]);
  if (!u) throw fail('SOURCING_ACCESS_USER_NOT_FOUND', 404, 'Utilisateur introuvable.');
  return u;
}

async function grant({ userId, reason, actor }, q = db) {
  const actorId = checkActor(actor);
  const why = checkReason(reason);
  const target = await loadTarget(q, userId);
  if (!ELIGIBLE_ROLES.includes(target.role)) throw fail('SOURCING_ACCESS_ROLE_NOT_ELIGIBLE', 422, 'Seuls les rôles admin et sourcing peuvent recevoir cet accès.');
  const { rows: [row] } = await q.query(
    `INSERT INTO sourcing_global_access_grants (user_id, granted_by, reason)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id) DO UPDATE
        SET granted_at = now(), granted_by = EXCLUDED.granted_by, reason = EXCLUDED.reason,
            revoked_at = NULL, revoked_by = NULL, revoke_reason = NULL
      WHERE sourcing_global_access_grants.revoked_at IS NOT NULL
     RETURNING granted_at`, [userId, actorId, why]);
  return { user_id: userId, active: true, status: row ? 'GRANTED' : 'ALREADY_GRANTED', idempotent: !row };
}

async function revoke({ userId, reason, actor }, q = db) {
  const actorId = checkActor(actor);
  const why = checkReason(reason);
  await loadTarget(q, userId);
  const { rows: [row] } = await q.query(
    `UPDATE sourcing_global_access_grants
        SET revoked_at = now(), revoked_by = $2, revoke_reason = $3
      WHERE user_id = $1 AND revoked_at IS NULL
      RETURNING revoked_at`, [userId, actorId, why]);
  return { user_id: userId, active: false, status: row ? 'REVOKED' : 'ALREADY_REVOKED', idempotent: !row };
}

async function listEligible(q = db) {
  const { rows } = await q.query(
    `SELECT u.id, u.full_name, u.email, u.role,
            (g.user_id IS NOT NULL AND g.revoked_at IS NULL) AS active,
            g.granted_at, g.reason
       FROM users u LEFT JOIN sourcing_global_access_grants g ON g.user_id = u.id
      WHERE u.role::text = ANY($1::text[])
      ORDER BY lower(u.full_name), u.id LIMIT 500`, [ELIGIBLE_ROLES]);
  return { scope: 'sourcing_global_access', users: rows.map(r => ({
    user_id: r.id, full_name: r.full_name, email: r.email, role: r.role, active: r.active,
    granted_at: r.active ? r.granted_at : null, reason: r.active ? r.reason : null })) };
}

module.exports = { grant, revoke, listEligible, ELIGIBLE_ROLES };
