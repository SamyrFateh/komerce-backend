/**
 * @komerce-arch
 * @role          canonical-client-360-route
 * @domain        admin-dashboard
 * @layer         route
 * @criticality   high
 * @inputs        authenticated_admin, client_phone
 * @outputs       authorized_client_360_projection
 * @depends       middleware/auth, middleware/require-market-delegated-role, middleware/require-market-delegated-capability, middleware/require-dashboard-global-authority, services/client-360
 * @used-by       bootstrap/api-routes.js
 * @db-read       orders, market_operating_assignments, assignment_memberships, membership_capabilities, assignment_capability_ceiling, dashboard_global_access_grants
 * @db-write      none
 * @db-txn        none
 * @doctrine      entity_360_reunites_without_recomputing, capability_is_the_authority_not_role, client_security_global_only
 * @impact-areas  admin-dashboard, clients, market-authorization, auth-passkey
 * @version       2026-10-d6
 */

'use strict';

const express = require('express');
const { authenticate, requireRole } = require('../middleware/auth');
const { attachMarketDelegatedRoleFor } = require('../middleware/require-market-delegated-role');
const { attachAuthorizedMarketsForCapability } = require('../middleware/require-market-delegated-capability');
const { hasDashboardGlobalAuthority } = require('../middleware/require-dashboard-global-authority');
const client360 = require('../services/client-360');
const log = require('../utils/logger').child({ module: 'admin-client-360' });

const router = express.Router();
const attachClientReadMarkets = attachAuthorizedMarketsForCapability('client.read', { audit: false });

async function attachClient360Authority(req, res, next) {
  try {
    const globalAllowed = req.user?.role === 'admin';
    if (globalAllowed) {
      req.dashboardGlobalAuthority = true;
      return next();
    }
    return attachClientReadMarkets(req, res, next);
  } catch (err) {
    return next(err);
  }
}


async function resolveClientAccess(req, res, next) {
  try {
    const phone = client360.normalizePhone(req.params.clientPhone);
    if (!phone) {
      return res.status(400).json({
        error: 'Téléphone client invalide',
        code: 'invalid_client_phone',
      });
    }

    const globalAllowed = req.dashboardGlobalAuthority === true;
    const marketIds = globalAllowed ? null : Array.from(req.authorizedMarkets || []);

    if (!globalAllowed && marketIds.length === 0) {
      return res.status(403).json({
        error: 'Accès refusé — aucun marché autorisé',
        code: 'client_market_scope_required',
      });
    }

    const resolved = await client360.resolveClient(phone, { marketIds, simulationScope: req.query.simulation_scope });
    if (!resolved.client) {
      return res.status(404).json({
        error: 'Client introuvable dans le périmètre autorisé',
        code: 'client_not_found',
      });
    }

    req.client360Client = resolved.client;
    req.client360Access = Object.freeze({
      mode: globalAllowed ? 'global' : 'market',
      marketIds,
      includeSecurity: globalAllowed,
      simulationScope: req.query.simulation_scope,
    });
    return next();
  } catch (err) {
    return next(err);
  }
}

router.get(
  '/clients/:clientPhone',
  authenticate,
  attachMarketDelegatedRoleFor(['admin', 'market_operator']),
  requireRole(['admin', 'market_operator']),
  attachClient360Authority,
  resolveClientAccess,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      const payload = await client360.loadClient360(req.client360Client, {
        marketIds: req.client360Access.marketIds,
        includeSecurity: req.client360Access.includeSecurity,
        ...(req.client360Access.mode === 'global' && req.query.include_communications_context === '1'
          ? { includeCommunicationsContext: true } : {}),
        simulationScope: req.client360Access.simulationScope,
      });
      return res.json(payload);
    } catch (err) {
      log.error({ err, clientPhone: req.params.clientPhone }, '[admin-client-360] read failed');
      return next(err);
    }
  }
);

module.exports = router;
module.exports._test = { attachClient360Authority, resolveClientAccess };
