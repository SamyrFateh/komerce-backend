/**
 * @komerce-arch
 * @role          creator-profile-service
 * @domain        catalog
 * @layer         service
 * @criticality   high
 * @inputs        db_or_transaction_executor, user_id, market_code, server_resolved_actor
 * @outputs       creator_profile_row
 * @depends       none
 * @depends-note  executor fourni par l'appelant ; autorité contrôlée par la route Direction
 * @used-by       routes/admin/users.js
 * @db-read       creator_profiles, markets, users, creator_supplier_qualifications
 * @db-write      creator_profiles
 * @db-txn        caller_transaction_preserved
 * @doctrine      explicit_attachment_grants_no_authority, revoke_not_delete
 * @impact-areas  catalog, admin-dashboard
 * @version       2027-01
 */
'use strict';

/** Rattache un compte à un seul marché. Rend `null` si le compte ou le marché actif n'existe pas. */
async function grant(executor, { userId, marketCode, grantedBy }) {
  const { rows: [row] } = await executor.query(
    `INSERT INTO creator_profiles (user_id, market_id, granted_by)
     SELECT u.id, m.id, $3::uuid FROM users u, markets m WHERE u.id = $1::uuid AND m.code = $2 AND m.is_active = TRUE
     ON CONFLICT (user_id) DO UPDATE SET market_id = EXCLUDED.market_id, granted_by = EXCLUDED.granted_by, granted_at = now(), revoked_at = NULL
     RETURNING user_id, market_id, granted_at`, [userId, String(marketCode || '').trim().toUpperCase(), grantedBy]);
  return row || null;
}

async function revoke(executor, userId) {
  const { rowCount } = await executor.query('UPDATE creator_profiles SET revoked_at = now() WHERE user_id = $1::uuid AND revoked_at IS NULL', [userId]);
  return rowCount > 0;
}

/** Un profil, même retiré, est un fait à conserver : le compte est alors anonymisé et non supprimé. */
async function hasHistory(executor, userId) {
  const { rows: [row] } = await executor.query(
    `SELECT EXISTS (SELECT 1 FROM creator_profiles WHERE user_id = $1::uuid OR granted_by = $1::uuid)
     OR EXISTS (SELECT 1 FROM creator_supplier_qualifications WHERE $1::uuid IN (creator_user_id, requested_by, decided_by, revoked_by)) AS found`, [userId]);
  return row?.found === true;
}

module.exports = { grant, revoke, hasHistory };
