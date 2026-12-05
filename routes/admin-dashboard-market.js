/**
 * @komerce-arch
 * @role          dashboard-market-scoped-route
 * @domain        admin-dashboard
 * @layer         route
 * @criticality   high
 * @inputs        authenticated_operator, requested_market_code, dashboard_filters
 * @outputs       authorized_market_pilotage_projection, authorized_market_commerce_projection, authorized_market_operations_projection, authorized_market_finance_projection, canonical_reference_resolution, global_dashboard_gate, canonical_admin_context
 * @depends       db, middleware/auth, middleware/require-market-delegated-role, middleware/require-market-delegated-capability, middleware/require-dashboard-global-authority, services/dashboard-pilotage-market, services/dashboard-commerce, services/dashboard-operations, services/dashboard-finance-canonical, services/dashboard-admin-context, services/canonical-reference-resolver, services/market-delegation-service, services/dashboard-metrics/market-currency
 * @used-by       bootstrap/api-routes.js
 * @db-read       markets, market_operating_assignments, assignment_memberships, membership_capabilities, assignment_capability_ceiling, dashboard_global_access_grants
 * @db-write      none
 * @db-txn        none
 * @doctrine      capability_is_the_authority_not_role, server_global_context_explicit
 * @impact-areas  dashboard, admin-dashboard, market-authorization
 * @version       2026-10-d6
 */

'use strict';

const express = require('express');
const { isValidScope } = require('../services/simulation-scope-service');
const db = require('../db');
const { authenticate, requireAdmin, requireRole } = require('../middleware/auth');
const { attachMarketDelegatedRoleFor } = require('../middleware/require-market-delegated-role');
const { requireMarketDelegatedCapability } = require('../middleware/require-market-delegated-capability');
const {
  hasDashboardGlobalAuthority,
  requireDashboardGlobalAuthority,
} = require('../middleware/require-dashboard-global-authority');
const {
  DashboardAccessDeniedError,
  resolveDashboardAdminContext,
} = require('../services/dashboard-admin-context');
const pilotage = require('../services/dashboard-pilotage-market');
const { projectMarketPayload, projectCommerceMarketPayload } = require('../services/dashboard-metrics/market-currency');
const commerce = require('../services/dashboard-commerce');
const operations = require('../services/dashboard-operations');
const finance = require('../services/dashboard-finance-canonical');
const orders = require('../services/dashboard-orders');
const referenceResolver = require('../services/canonical-reference-resolver');
const { listAuthorizedMarketsForCapability } = require('../services/market-delegation-service');
const log = require('../utils/logger').child({ module: 'admin-dashboard-market' });

const router = express.Router();
const MARKET_CODE = /^[A-Z]{2}$/;
const attachCanonicalContextDelegation = attachMarketDelegatedRoleFor(['admin', 'market_operator', 'agent_hub', 'agent_relais', 'agent_transitaire', 'finance']);
const requireCanonicalContextRole = requireRole(['admin', 'market_operator', 'agent_hub', 'agent_relais', 'agent_transitaire', 'finance']);
const attachMarketDashboardDelegation = attachMarketDelegatedRoleFor(['admin', 'market_operator']);
const requireMarketDashboardReadRole = requireRole(['admin', 'market_operator']);

function rejectClientMarketId(req, res, next) {
  if (Object.prototype.hasOwnProperty.call(req.query || {}, 'market_id')) {
    return res.status(400).json({
      error: 'market_id client interdit — utilisez le code marché de la route',
      code: 'client_market_id_forbidden',
    });
  }
  next();
}

async function resolveRequestedMarket(req, res, next) {
  const code = String(req.params.marketCode || '').trim().toUpperCase();
  if (!MARKET_CODE.test(code)) {
    return res.status(400).json({ error: 'Code marché invalide', code: 'invalid_market_code' });
  }

  try {
    const { rows } = await db.query(
      `SELECT id, code, name, currency, minor_unit, business_timezone
       FROM markets
       WHERE code = $1 AND is_active = TRUE
       LIMIT 1`,
      [code]
    );

    if (!rows.length) {
      return res.status(404).json({ error: 'Marché introuvable ou inactif', code: 'market_not_found' });
    }

    req.dashboardMarket = rows[0];
    req.params.marketCode = code;
    next();
  } catch (err) {
    next(err);
  }
}

function parseFilters(req) {
  return {
    from: req.query.from || null,
    to: req.query.to || null,
    island: req.query.island || null,
    relais_id: req.query.relais_id || null,
    status: req.query.status || null,
    payment_status: req.query.payment_status || null,
    cost_status: req.query.cost_status || null,
    channel: req.query.channel || null,
    origin: req.query.origin || null,
    // L3 — périmètre de recette explicite (faits simulés) ; sinon activité réelle seule.
    simulation_scope: isValidScope(req.query.simulation_scope) ? req.query.simulation_scope : null,
    market_id: req.dashboardMarket.id,
  };
}

// D6 Market Control Plane — l'autorité globale explicite reste prioritaire.
// Hors grant global, chaque projection market-scoped exige sa capability exacte.
function requireDashboardMarketCapability(capability) {
  const delegated = requireMarketDelegatedCapability(capability, { audit: false });
  return function requireDashboardMarketCapabilityMiddleware(req, res, next) {
    if (req.user?.role === 'admin') {
      req.dashboardGlobalAuthority = true;
      return next();
    }
    return delegated(req, res, next);
  };
}

const requirePilotageMarketRead = requireDashboardMarketCapability('dashboard.market.read');
const requireCommerceMarketRead = requireDashboardMarketCapability('dashboard.market.read');
const requireOrdersMarketRead = requireDashboardMarketCapability('dashboard.market.read');
const requireOperationsMarketRead = requireDashboardMarketCapability('operations.read');
const requireFinanceMarketRead = requireDashboardMarketCapability('finance.read');

async function attachReferenceResolverAuthority(req, res, next) {
  try {
    const globalAllowed = req.user?.role === 'admin';
    if (globalAllowed) {
      req.dashboardGlobalAuthority = true;
      return next();
    }

    const rows = await listAuthorizedMarketsForCapability(db, {
      userId: req.user && req.user.id,
      requiredCapability: 'operations.read',
    });
    if (!rows.length) {
      return res.status(403).json({
        error: 'Capability operations.read requise sur au moins un marché actif.',
        code: 'MARKET_CAPABILITY_REQUIRED',
      });
    }

    req.authorizedMarkets = new Set(rows.map(row => row.market_id));
    req.marketDelegatedMarkets = rows;
    return next();
  } catch (err) {
    if (err && err.code && err.status) {
      return res.status(err.status).json({ error: err.message, code: err.code });
    }
    return next(err);
  }
}


router.get(
  '/context',
  authenticate,
  attachCanonicalContextDelegation,
  requireCanonicalContextRole,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      const context = await resolveDashboardAdminContext(req.user);
      res.json(context);
    } catch (err) {
      if (err instanceof DashboardAccessDeniedError || err.code === 'dashboard_access_denied') {
        return res.status(403).json({
          error: 'Accès refusé — aucun contexte dashboard autorisé',
          code: 'dashboard_access_denied',
        });
      }
      next(err);
    }
  }
);

router.get(
  '/unified/market/:marketCode',
  authenticate,
  attachMarketDashboardDelegation,
  requireMarketDashboardReadRole,
  rejectClientMarketId,
  resolveRequestedMarket,
  requirePilotageMarketRead,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      if (req.query.simulation_scope !== undefined && !isValidScope(req.query.simulation_scope)) return res.status(400).json({error:'invalid_simulation_scope'});
      const filters = parseFilters(req);
      const flowPeriod = req.query.period === undefined ? null : commerce.buildPeriodFilters(req.query, req.dashboardMarket.id, new Date(), req.dashboardMarket);
      const payload = await projectMarketPayload(await pilotage.buildMarketPilotage(filters, req.dashboardMarket, req.user, flowPeriod), req.dashboardMarket);
      res.json(payload);
    } catch (err) {
      log.error({ err, market: req.dashboardMarket && req.dashboardMarket.code }, '[admin-dashboard-market] unified market error');
      next(err);
    }
  }
);

router.get(
  '/commerce/market/:marketCode',
  authenticate,
  attachMarketDashboardDelegation,
  requireMarketDashboardReadRole,
  rejectClientMarketId,
  resolveRequestedMarket,
  requireCommerceMarketRead,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      if (req.query.simulation_scope !== undefined && !isValidScope(req.query.simulation_scope)) return res.status(400).json({error:'invalid_simulation_scope'});
      const payload = Object.prototype.hasOwnProperty.call(req.query,'buyer_drill')
        ? await commerce.buildBuyerDrill(req.query,{market:req.dashboardMarket})
        : await projectCommerceMarketPayload(await commerce.buildCommerce(req.query, { market: req.dashboardMarket }), req.dashboardMarket);
      res.json(payload);
    } catch (err) {
      if ([400,409].includes(err.status) && ['invalid_buyer_drill','buyer_drill_population_changed'].includes(err.code)) return res.status(err.status).json({error:err.code,code:err.code});
      log.error({ err, market: req.dashboardMarket && req.dashboardMarket.code }, '[admin-dashboard-market] commerce market error');
      next(err);
    }
  }
);

router.get(
  '/operations/market/:marketCode',
  authenticate,
  attachMarketDashboardDelegation,
  requireMarketDashboardReadRole,
  rejectClientMarketId,
  resolveRequestedMarket,
  requireOperationsMarketRead,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      if (req.query.simulation_scope !== undefined && !isValidScope(req.query.simulation_scope)) return res.status(400).json({error:'invalid_simulation_scope'});
      const payload = Object.prototype.hasOwnProperty.call(req.query,'chain_drill')
        ? await operations.buildControlChainDrill(req.query,{market:req.dashboardMarket})
        : await projectMarketPayload(await operations.buildOperations({ market: req.dashboardMarket, ...(req.query.simulation_scope ? {simulationScope:req.query.simulation_scope} : {}) }), req.dashboardMarket);
      res.json(payload);
    } catch (err) {
      if ([400,409].includes(err.status) && ['invalid_control_chain_drill','control_chain_population_changed'].includes(err.code)) return res.status(err.status).json({error:err.code,code:err.code});
      log.error({ err, market: req.dashboardMarket && req.dashboardMarket.code }, '[admin-dashboard-market] operations market error');
      next(err);
    }
  }
);

async function ordersIndexHandler(req, res, next) {
  if (Object.hasOwn(req.query || {}, 'simulation_scope')) return res.status(400).json({ error: 'orders_index_real_only' });
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await orders.listOrders(req.query, { market: req.dashboardMarket || null }));
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    next(err);
  }
}

router.get('/orders/index/market/:marketCode', authenticate, attachMarketDashboardDelegation,
  requireMarketDashboardReadRole, rejectClientMarketId, resolveRequestedMarket, requireOrdersMarketRead, ordersIndexHandler);

router.get(
  '/orders/market/:marketCode',
  authenticate,
  attachMarketDashboardDelegation,
  requireMarketDashboardReadRole,
  rejectClientMarketId,
  resolveRequestedMarket,
  requireOrdersMarketRead,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      const payload = await projectMarketPayload(await orders.buildOrders({ market: req.dashboardMarket }), req.dashboardMarket);
      res.json(payload);
    } catch (err) {
      log.error({ err, market: req.dashboardMarket && req.dashboardMarket.code }, '[admin-dashboard-market] orders market error');
      next(err);
    }
  }
);

router.get(
  '/finance/market/:marketCode',
  authenticate,
  attachMarketDashboardDelegation,
  requireMarketDashboardReadRole,
  rejectClientMarketId,
  resolveRequestedMarket,
  requireFinanceMarketRead,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      const payload = await projectMarketPayload(await finance.buildFinance(req.query, { market: req.dashboardMarket, actor: req.user }), req.dashboardMarket);
      res.json(payload);
    } catch (err) {
      log.error({ err, market: req.dashboardMarket && req.dashboardMarket.code }, '[admin-dashboard-market] finance market error');
      next(err);
    }
  }
);

router.get(
  '/reference/resolve',
  authenticate,
  attachMarketDashboardDelegation,
  requireMarketDashboardReadRole,
  attachReferenceResolverAuthority,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      const payload = await referenceResolver.resolveReference(req.query.reference, {
        role: req.user && req.user.role,
        global: req.dashboardGlobalAuthority === true,
        authorizedMarketIds: req.authorizedMarkets,
      });
      return res.json(payload);
    } catch (err) {
      if (err instanceof referenceResolver.CanonicalReferenceResolverError) {
        return res.status(err.status || 400).json({ error: err.message, code: err.code });
      }
      log.error({ err }, '[admin-dashboard-market] reference resolver error');
      return next(err);
    }
  }
);

router.use(
  authenticate,
  requireAdmin,
  requireDashboardGlobalAuthority
);

router.get(
  '/commerce',
  rejectClientMarketId,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      if (req.query.simulation_scope !== undefined && !isValidScope(req.query.simulation_scope)) return res.status(400).json({error:'invalid_simulation_scope'});
      const payload = Object.prototype.hasOwnProperty.call(req.query,'buyer_drill')
        ? await commerce.buildBuyerDrill(req.query)
        : await projectCommerceMarketPayload(await commerce.buildCommerce(req.query),null);
      res.json(payload);
    } catch (err) {
      if ([400,409].includes(err.status) && ['invalid_buyer_drill','buyer_drill_population_changed'].includes(err.code)) return res.status(err.status).json({error:err.code,code:err.code});
      log.error({ err }, '[admin-dashboard-market] commerce global error');
      next(err);
    }
  }
);

router.get(
  '/operations',
  rejectClientMarketId,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      if (req.query.simulation_scope !== undefined && !isValidScope(req.query.simulation_scope)) return res.status(400).json({error:'invalid_simulation_scope'});
      const payload = Object.prototype.hasOwnProperty.call(req.query,'chain_drill')
        ? await operations.buildControlChainDrill(req.query)
        : await (req.query.simulation_scope ? operations.buildOperations({simulationScope:req.query.simulation_scope}) : operations.buildOperations());
      res.json(payload);
    } catch (err) {
      if ([400,409].includes(err.status) && ['invalid_control_chain_drill','control_chain_population_changed'].includes(err.code)) return res.status(err.status).json({error:err.code,code:err.code});
      log.error({ err }, '[admin-dashboard-market] operations global error');
      next(err);
    }
  }
);

// Distincte de la projection opérationnelle : consultation RCT1 réservée aux admins
// disposant de l'autorité globale déjà imposée par router.use ci-dessus.
router.get(
  '/orders/rct1',
  rejectClientMarketId,
  async (req, res, next) => {
    try {
      const code = req.query.market || null;
      const { buildRct1Orders } = require('../services/dashboard-rct1-orders');
      res.set('Cache-Control', 'private, no-store');
      res.json(await buildRct1Orders({ marketCode: code }));
    } catch (err) {
      if (err.status === 400) return res.status(400).json({ error: err.message });
      next(err);
    }
  }
);

router.get('/orders/index', rejectClientMarketId, ordersIndexHandler);

router.get(
  '/orders',
  rejectClientMarketId,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      const payload = await orders.buildOrders();
      res.json(payload);
    } catch (err) {
      log.error({ err }, '[admin-dashboard-market] orders global error');
      next(err);
    }
  }
);

router.get(
  '/finance',
  rejectClientMarketId,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      const payload = await finance.buildFinance(req.query, { actor: req.user });
      res.json(payload);
    } catch (err) {
      log.error({ err }, '[admin-dashboard-market] finance global error');
      next(err);
    }
  }
);

module.exports = router;
module.exports._test = {
  rejectClientMarketId,
  resolveRequestedMarket,
  parseFilters,
  requireDashboardMarketCapability,
  attachReferenceResolverAuthority,
};