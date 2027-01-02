/**
 * @komerce-arch
 * @role          order-reports-api
 * @domain        dashboard
 * @layer         route
 * @criticality   standard
 * @inputs        acteur authentifié, signalement, geste
 * @outputs       signalements du périmètre, lien de contact client
 * @depends       db.js, middleware/auth.js, middleware/require-market-delegated-role.js, middleware/require-market-delegated-capability.js, services/order-report-service.js
 * @used-by       bootstrap/api-routes.js, public/dashboards/v44/bridge/order-reports.js
 * @db-read       none
 * @db-write      none
 * @db-write-via:order-report-service order_incidents, order_comments
 * @db-txn        withTransaction
 * @doctrine      market_scope_is_server_authority
 * @impact-areas  relay, hub, dashboard
 */
'use strict';
const express = require('express');
const { withTransaction } = require('../db');
const { authenticate, requireRole } = require('../middleware/auth');
const { attachMarketDelegatedRoleFor } = require('../middleware/require-market-delegated-role');
const { attachAuthorizedMarketsForCapability } = require('../middleware/require-market-delegated-capability');
const reports = require('../services/order-report-service');

const router = express.Router();
const ROLES = ['admin', 'market_operator', 'agent_relais', 'agent_hub'];
// Un responsable de marché agit sur les pays où il a la supervision ; les autres rôles sont bornés par le service.
const marketScope = attachAuthorizedMarketsForCapability('hub.supervise', { audit: false });
const actors = [authenticate, attachMarketDelegatedRoleFor(ROLES), requireRole(ROLES),
  (req, res, next) => (req.user.role === 'market_operator' ? marketScope(req, res, next) : next())];

const run = (work, status = 200) => async (req, res, next) => {
  try {
    const data = await withTransaction(q => work(q, { actor: req.user, markets: req.authorizedMarkets || null, id: req.params.id, body: req.body || {} }, req));
    res.set('Cache-Control', 'private, no-store').status(status).json(data || { ok: true });
  } catch (err) {
    if (err.status && err.code) return res.status(err.status).json({ code: err.code, error: err.message });
    return next(err);
  }
};

router.get('/', ...actors, run(async (q, ctx, req) => ({
  reports: await reports.list(q, { ...ctx, market: /^[A-Z]{2}$/.test(req.query.market || '') ? req.query.market : null }),
})));
router.post('/', ...actors, run((q, ctx) => reports.report(q, {
  ...ctx, orderId: ctx.body.order_id, type: ctx.body.type, description: ctx.body.description, urgent: ctx.body.urgent === true,
}), 201));
router.post('/:id/take', ...actors, run((q, ctx) => reports.take(q, ctx)));
router.post('/:id/assign', ...actors, run((q, ctx) => reports.assign(q, { ...ctx, handler: ctx.body.handler })));
router.post('/:id/resolve', ...actors, run((q, ctx) => reports.resolve(q, { ...ctx, note: ctx.body.note })));
router.post('/:id/contact', ...actors, run((q, ctx) => reports.contact(q, { ...ctx, channel: ctx.body.channel })));

module.exports = router;
