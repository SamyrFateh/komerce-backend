/**
 * @komerce-arch
 * @role          market-central-authority
 * @domain        market-delegation
 * @layer         service
 * @criticality   high
 * @inputs        acteur annoncé Direction, code marché
 * @outputs       autorisation centrale sur ce marché, sans membership
 * @depends       none
 * @used-by       services/market-supplier-service.js, services/market-delegation-local-stock-service.js
 * @db-read       users, markets, market_operating_assignments
 * @db-write      none
 * @db-txn        delegated
 * @doctrine      admin_is_central_authority, database_role_not_browser_claim, actor_is_always_traced
 * @impact-areas  market-delegation, catalog, local-stock
 * @version       2027-01
 */
'use strict';

/** Décision du propriétaire (01/01/2027) : la Direction peut finir seule un produit local. Le rôle est relu en base ; l'auteur reste tracé. */
async function resolveCentralAuthorization(db, { userId, marketCode, requiredCapability }) {
  const { rows: [user] } = await db.query('SELECT role FROM users WHERE id = $1::uuid LIMIT 1', [userId]);
  if (user?.role !== 'admin') throw Object.assign(new Error('Réservé à la Direction ou au responsable du marché.'), { status: 403, code: 'MARKET_CENTRAL_AUTHORITY_REQUIRED' });
  // Un pays sans responsable nommé reste ouvert à la Direction : l'affectation est tracée si elle existe.
  const { rows: [market] } = await db.query(
    `SELECT m.id AS market_id, m.code AS market_code, m.name AS market_name, m.currency, m.lifecycle_status, a.id AS assignment_id
       FROM markets m LEFT JOIN market_operating_assignments a ON a.market_id = m.id AND a.status = 'ACTIVE'
      WHERE m.code = $1 AND m.lifecycle_status = 'ACTIVE' LIMIT 1`, [String(marketCode || '').trim().toUpperCase()]);
  if (!market) throw Object.assign(new Error('Marché introuvable ou inactif.'), { status: 404, code: 'MARKET_NOT_FOUND' });
  return { ...market, membership_id: null, membership_user_id: userId, central_authority: true, capabilities: [requiredCapability] };
}

module.exports = { resolveCentralAuthorization };
