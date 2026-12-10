/**
 * @komerce-arch
 * @role          global-authority-grants-admin
 * @domain        authorization
 * @layer         service
 * @criticality   high
 * @inputs        domain, actor_admin, target_user_id, reason
 * @outputs       global_authority_grant_state
 * @depends       db.js
 * @used-by       routes/admin/users.js, services/sourcing-global-access-admin.js
 * @db-read       users, catalog_global_access_grants, dashboard_global_access_grants, decision_signal_global_access_grants, pricing_global_access_grants, sourcing_global_access_grants
 * @db-write      catalog_global_access_grants, dashboard_global_access_grants, decision_signal_global_access_grants, pricing_global_access_grants, sourcing_global_access_grants
 * @db-txn        single_statement_or_caller_owned
 * @doctrine      central_authority_explicit_grants
 * @impact-areas  authorization, admin-dashboard, catalog, pricing, sourcing
 * @version       2026-12
 *
 * Writer propriétaire des cinq autorités globales (registre CENTRAL_AUTHORITY). Acteur admin seul, motif obligatoire,
 * idempotent, audit du retrait. Les noms de table viennent d'une liste figée, jamais de l'entrée.
 */
'use strict';

const db = require('../db');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// `pk: 'user'` : une ligne par utilisateur (réactivation par upsert). `pk: 'id'` : une ligne par octroi, un seul actif (index partiel).
const DOMAINS = Object.freeze({
  catalog: Object.freeze({ table: 'catalog_global_access_grants', pk: 'id', roles: ['admin'] }),
  dashboard: Object.freeze({ table: 'dashboard_global_access_grants', pk: 'id', roles: ['admin'] }),
  decision_signal: Object.freeze({ table: 'decision_signal_global_access_grants', pk: 'user', roles: ['admin'] }),
  pricing: Object.freeze({ table: 'pricing_global_access_grants', pk: 'user', roles: ['admin'] }),
  // Rôles que la garde Sourcing (routes/admin-sourcing-workspace.js) peut laisser passer.
  sourcing: Object.freeze({ table: 'sourcing_global_access_grants', pk: 'user', roles: ['admin', 'sourcing'] }),
});
const fail = (code, status, message) => Object.assign(new Error(message || code), { code, status });

function forDomain(domain) {
  const cfg = DOMAINS[domain];
  if (!cfg) throw new Error(`domaine d'autorité inconnu : ${domain}`);
  const { table, roles } = cfg;
  const P = domain.toUpperCase();

  function checkActor(actor) {
    if (!actor || actor.role !== 'admin' || !UUID.test(String(actor.id || ''))) throw fail(`${P}_ACCESS_ADMIN_ONLY`, 403, 'Réservé au rôle admin.');
    return String(actor.id);
  }
  function checkReason(reason) {
    const r = typeof reason === 'string' ? reason.trim() : '';
    if (r.length < 5 || r.length > 500) throw fail(`${P}_ACCESS_REASON_REQUIRED`, 400, 'Motif obligatoire (5 à 500 caractères).');
    return r;
  }
  async function loadTarget(q, userId) {
    if (!UUID.test(String(userId || ''))) throw fail(`${P}_ACCESS_USER_INVALID`, 400, 'Utilisateur invalide.');
    const { rows: [u] } = await q.query('SELECT id, role FROM users WHERE id = $1', [userId]);
    if (!u) throw fail(`${P}_ACCESS_USER_NOT_FOUND`, 404, 'Utilisateur introuvable.');
    return u;
  }

  async function grant({ userId, reason, actor }, q = db) {
    const actorId = checkActor(actor);
    const why = checkReason(reason);
    const target = await loadTarget(q, userId);
    if (!roles.includes(target.role)) throw fail(`${P}_ACCESS_ROLE_NOT_ELIGIBLE`, 422, `Rôle non éligible (${roles.join(', ')}).`);
    const sql = cfg.pk === 'user'
      ? `INSERT INTO ${table} (user_id, granted_by, reason)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id) DO UPDATE
            SET granted_at = now(), granted_by = EXCLUDED.granted_by, reason = EXCLUDED.reason,
                revoked_at = NULL, revoked_by = NULL, revoke_reason = NULL
          WHERE ${table}.revoked_at IS NOT NULL
         RETURNING granted_at`
      : `INSERT INTO ${table} (user_id, granted_by, reason)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id) WHERE revoked_at IS NULL DO NOTHING
         RETURNING granted_at`;
    const { rows: [row] } = await q.query(sql, [userId, actorId, why]);
    return { user_id: userId, active: true, status: row ? 'GRANTED' : 'ALREADY_GRANTED', idempotent: !row };
  }

  async function revoke({ userId, reason, actor }, q = db) {
    const actorId = checkActor(actor);
    const why = checkReason(reason);
    await loadTarget(q, userId);
    const { rows: [row] } = await q.query(
      `UPDATE ${table}
          SET revoked_at = now(), revoked_by = $2, revoke_reason = $3
        WHERE user_id = $1 AND revoked_at IS NULL
        RETURNING revoked_at`, [userId, actorId, why]);
    return { user_id: userId, active: false, status: row ? 'REVOKED' : 'ALREADY_REVOKED', idempotent: !row };
  }

  async function listEligible(q = db) {
    const { rows } = await q.query(
      `SELECT u.id, u.full_name, u.email, u.role,
              (g.user_id IS NOT NULL) AS active,
              g.granted_at, g.reason
         FROM users u LEFT JOIN ${table} g ON g.user_id = u.id AND g.revoked_at IS NULL
        WHERE u.role::text = ANY($1::text[])
        ORDER BY lower(u.full_name), u.id LIMIT 500`, [roles]);
    return { scope: `${domain}_global_access`, users: rows.map(r => ({
      user_id: r.id, full_name: r.full_name, email: r.email, role: r.role, active: r.active,
      granted_at: r.active ? r.granted_at : null, reason: r.active ? r.reason : null })) };
  }

  return { grant, revoke, listEligible, ELIGIBLE_ROLES: roles };
}

module.exports = { forDomain, DOMAINS: Object.keys(DOMAINS) };
