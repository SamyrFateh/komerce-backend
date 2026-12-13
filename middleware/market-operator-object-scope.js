/**
 * @komerce-arch
 * @role          market-operator-object-scope
 * @domain        market-delegation
 * @layer         middleware
 * @criticality   high
 * @inputs        authenticated user, exact execution capability, object resolver (PO / relais / session)
 * @outputs       req.marketExecution (market_operator only) ; 403 si capability absente ou objet hors marché
 * @depends       db.js, middleware/require-market-delegated-capability.js
 * @used-by       routes/scans.js, routes/hub.js, routes/pickup-secret.js
 * @db-read       purchase_orders, relais, pickup_client_sessions, markets, assignment_memberships, membership_capabilities
 * @db-write      market_delegation_audit
 * @db-txn        none
 * @doctrine      execution_is_explicit_capability, market_scope_from_object_not_client, roles_natifs_inchanges
 * @impact-areas  market-delegation, hub, pickup, authorization
 * @version       2026-12-a1
 */
'use strict';

const db = require('../db');
const { attachAuthorizedMarketsForCapability } = require('./require-market-delegated-capability');

const UUID_RE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function deny(res, code = 'MARKET_SCOPE_DENIED', error = 'Marché hors périmètre.') {
  return res.status(403).json({ error, code });
}

async function marketsOfPurchaseOrders(ids) {
  if (!ids.length || ids.some(id => !UUID_RE.test(String(id)))) return null;
  const unique = Array.from(new Set(ids.map(String)));
  const { rows } = await db.query('SELECT id, market_id FROM purchase_orders WHERE id = ANY($1::uuid[])', [unique]);
  if (rows.length !== unique.length || rows.some(r => !r.market_id)) return null;
  return rows.map(r => String(r.market_id));
}

async function marketOfRelais(relaisId) {
  if (!UUID_RE.test(String(relaisId || ''))) return null;
  const { rows } = await db.query('SELECT market_id FROM relais WHERE id = $1::uuid', [relaisId]);
  return rows[0] && rows[0].market_id ? [String(rows[0].market_id)] : null;
}

/**
 * Pour market_operator UNIQUEMENT : exige la capability sur CHAQUE marché de l'objet visé.
 * Les autres rôles passent sans changement (leur requireRole existant reste l'autorité).
 * resolve(req) → { markets: string[]|null, relaisId?: string }.
 * Avec compatRole, le market_operator reçoit le rôle de compatibilité du geste (rôle persisté conservé).
 */
function marketOperatorObjectScope(capability, resolve, { compatRole = null } = {}) {
  if (!String(capability || '').startsWith('execution.')) throw new TypeError('execution capability requise');
  const attach = attachAuthorizedMarketsForCapability(capability, { audit: true });
  return (req, res, next) => {
    if (!req.user || req.user.role !== 'market_operator') return next();
    return attach(req, res, async (err) => {
      if (err) return next(err);
      try {
        const target = await resolve(req);
        const markets = target && target.markets;
        if (!markets || !markets.length || !markets.every(m => req.authorizedMarkets.has(m))) return deny(res);
        req.marketExecution = { capability, market_ids: markets, persisted_role: req.user.role };
        if (compatRole) {
          req.user = {
            ...req.user,
            persisted_role: req.user.role,
            role: compatRole,
            role_source: 'market_execution_capability',
            execution_capability: capability,
            ...(target.relaisId ? { relais_id: target.relaisId } : {}),
          };
        }
        return next();
      } catch (e) { return next(e); }
    });
  };
}

module.exports = { marketOperatorObjectScope, marketsOfPurchaseOrders, marketOfRelais };
