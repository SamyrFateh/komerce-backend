/**
 * @komerce-arch
 * @role          canonical-action-center-route
 * @domain        decision-signals
 * @layer         route
 * @criticality   high
 * @inputs        authenticated_actor, server_route_market_code, signal_ref, action_payload
 * @outputs       canonical_action_center_projection, signal_lifecycle_action_results
 * @depends       db.js, middleware/auth.js, middleware/require-decision-signal-global-authority.js, services/action-center-workspace.js, services/signal-admin-service.js, services/market-delegation-service.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       decision_signal_global_access_grants, markets, market_operating_assignments, assignment_memberships, membership_capabilities, assignment_capability_ceiling
 * @db-write-via:signal-admin-service signals
 * @db-write-via:market-delegation-service market_delegation_audit
 * @db-txn        market_signal_lifecycle_plus_delegation_audit_atomic
 * @doctrine      exact_market_scope_is_server_authority, signal_ref_only, global_and_market_action_centers_never_cross_scope, action_center_never_mutates_source_entities
 * @impact-areas  decision-signals, admin-dashboard, market-authorization, market-delegation
 * @version       2026-09
 */

'use strict';

const express = require('express');
const db = require('../db');
const router = express.Router();
const { authenticate, requireRole } = require('../middleware/auth');
const {
  hasDecisionSignalGlobalAuthority,
  requireDecisionSignalGlobalAuthority,
} = require('../middleware/require-decision-signal-global-authority');
const workspace = require('../services/action-center-workspace');
const signalAdminService = require('../services/signal-admin-service');
const {
  resolveActiveAssignmentByMarketCode,
  resolveAuthorization,
  audit,
} = require('../services/market-delegation-service');

const FORBIDDEN_KEYS = new Set([
  'id', 'ids', 'signal_id', 'signalId', 'entity_id', 'entityId',
  'market_id', 'marketId', 'market_code', 'marketCode',
]);

function hasForbiddenAuthority(value) {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(hasForbiddenAuthority);
  return Object.entries(value).some(([key, nested]) => FORBIDDEN_KEYS.has(key) || hasForbiddenAuthority(nested));
}

function rejectBrowserAuthority(req, res, next) {
  if (hasForbiddenAuthority(req.query) || hasForbiddenAuthority(req.body)) {
    return res.status(400).json({
      error: 'Identifiant interne ou dimension marché interdite dans le Centre d’actions Canonical',
      code: 'action_center_internal_authority_forbidden',
    });
  }
  next();
}

function routeError(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}

function sendAction(res, action, result) {
  return res.json({ ok: true, action, result });
}

function handleError(error, res, next) {
  if (error && error.status) {
    return res.status(error.status).json({ error: error.message, code: error.code || null });
  }
  return next(error);
}

async function resolveMarketAuthority(req, requiredCapability) {
  const marketCode = req.params.marketCode;
  if (req.user.role === 'admin') {
    const allowed = requiredCapability === 'dashboard.market.read' && req.method === 'GET'
      ? true : await hasDecisionSignalGlobalAuthority(req.user.id);
    if (!allowed) {
      throw routeError(403, 'Accès refusé — autorité globale Centre d’actions requise', 'decision_signal_global_access_denied');
    }
    return resolveActiveAssignmentByMarketCode(db, marketCode);
  }

  return resolveAuthorization(db, {
    userId: req.user.id,
    marketCode,
    requiredCapability,
  });
}

// Le droit d'agir (decision_signal.manage) est distinct du droit de lire : un délégué en lecture voit les
// signaux sans qu'on lui propose des boutons que le serveur refuserait.
async function canManageSignals(req) {
  if (req.user.role === 'admin') return hasDecisionSignalGlobalAuthority(req.user.id);
  try {
    await resolveMarketAuthority(req, 'decision_signal.manage');
    return true;
  } catch (error) {
    if (error && error.status === 403) return false;
    throw error;
  }
}

function publicMarket(authz) {
  return {
    id: authz.market_id,
    code: authz.market_code,
    name: authz.market_name,
    currency: authz.currency,
  };
}

async function auditMarketLifecycle(executor, req, authz, action, result) {
  await audit(executor, {
    actorUserId: req.user.id,
    assignmentId: authz.assignment_id,
    membershipId: authz.membership_id || null,
    capability: req.user.role === 'market_operator' ? 'decision_signal.manage' : null,
    action,
    before: null,
    after: { signal_ref: result.signal_ref, status: result.status },
    correlationId: req.get('x-correlation-id') || null,
  });
}

async function acknowledgeMarketSignal(req, authz) {
  return db.withTransaction(async client => {
    const ref = workspace.requireSignalRef(req.params.signalRef);
    const row = await signalAdminService.acknowledgeByRef(ref, authz.market_id, client);
    if (!row) throw routeError(404, 'Signal introuvable ou déjà acquitté', 'action_center_signal_not_open');
    const result = { signal_ref: row.signal_ref, status: row.status, ...(req.get('X-Action-Operation') && { updated_at: row.updated_at }) };
    await auditMarketLifecycle(client, req, authz, 'DECISION_SIGNAL_ACKNOWLEDGED', result);
    return result;
  });
}

async function snoozeMarketSignal(req, authz) {
  return db.withTransaction(async client => {
    const ref = workspace.requireSignalRef(req.params.signalRef);
    const row = await signalAdminService.snoozeByRef(ref, req.body && req.body.hours, authz.market_id, client);
    if (!row) throw routeError(404, 'Signal introuvable ou non actif', 'action_center_signal_not_active');
    const result = { signal_ref: row.signal_ref, status: row.status, snoozed_until: row.snoozed_until, ...(req.get('X-Action-Operation') && { updated_at: row.updated_at }) };
    await auditMarketLifecycle(client, req, authz, 'DECISION_SIGNAL_SNOOZED', result);
    return result;
  });
}

async function resolveMarketSignal(req, authz) {
  return db.withTransaction(async client => {
    const ref = workspace.requireSignalRef(req.params.signalRef);
    const note = req.body && req.body.note;
    workspace.requireResolutionNote(note);
    const row = await signalAdminService.resolveByRef(ref, req.user && req.user.id, authz.market_id, client, note);
    if (!row) throw routeError(404, 'Signal introuvable ou non actif', 'action_center_signal_not_active');
    const result = { signal_ref: row.signal_ref, status: row.status, resolved_at: row.resolved_at, ...(req.get('X-Action-Operation') && { updated_at: row.updated_at, resolution_note: row.resolution_note }) };
    await auditMarketLifecycle(client, req, authz, 'DECISION_SIGNAL_RESOLVED', result);
    return result;
  });
}

router.use(authenticate, rejectBrowserAuthority, (req, res, next) => {
  const operation = req.get('X-Action-Operation');
  if (operation === undefined) return next();
  if (req.get('X-Action-Actor') !== String(req.user.id)) {
    return res.status(403).json({ error: 'Acteur du signal modifié.' });
  }
  if (!/^[a-f0-9-]{36}$/i.test(operation)) return res.status(400).json({ error: 'Référence de geste invalide.' });
  res.set('X-Action-Operation', operation);
  return next();
});

// Market Action Center — same decision-signals owner, exact server-resolved
// market scope. No market_id is ever accepted from the browser.
router.get(
  '/market/:marketCode',
  requireRole(['admin', 'market_operator']),
  async (req, res, next) => {
    try {
      const authz = await resolveMarketAuthority(req, 'dashboard.market.read');
      res.set('Cache-Control', 'private, no-store');
      res.json(await workspace.buildMarketWorkspace(publicMarket(authz), req.query || {}, { canManage: await canManageSignals(req) }));
    } catch (error) { handleError(error, res, next); }
  }
);

router.post(
  '/market/:marketCode/signals/:signalRef/acknowledge',
  requireRole(['admin', 'market_operator']),
  async (req, res, next) => {
    try {
      const authz = await resolveMarketAuthority(req, 'decision_signal.manage');
      sendAction(res, 'acknowledge_signal', await acknowledgeMarketSignal(req, authz));
    } catch (error) { handleError(error, res, next); }
  }
);

router.post(
  '/market/:marketCode/signals/:signalRef/snooze',
  requireRole(['admin', 'market_operator']),
  async (req, res, next) => {
    try {
      const authz = await resolveMarketAuthority(req, 'decision_signal.manage');
      sendAction(res, 'snooze_signal', await snoozeMarketSignal(req, authz));
    } catch (error) { handleError(error, res, next); }
  }
);

router.post(
  '/market/:marketCode/signals/:signalRef/resolve',
  requireRole(['admin', 'market_operator']),
  async (req, res, next) => {
    try {
      const authz = await resolveMarketAuthority(req, 'decision_signal.manage');
      sendAction(res, 'resolve_signal', await resolveMarketSignal(req, authz));
    } catch (error) { handleError(error, res, next); }
  }
);

// Global Action Center remains explicitly central-only and can never see or
// mutate rows carrying a market_id because the services default to NULL scope.
router.use(requireRole(['admin']), requireDecisionSignalGlobalAuthority);

router.get('/', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await workspace.buildWorkspace(req.query || {}, { canManage: await hasDecisionSignalGlobalAuthority(req.user.id) }));
  } catch (error) { handleError(error, res, next); }
});

router.post('/generate', async (req, res, next) => {
  try { sendAction(res, 'generate_signals', await workspace.generateSignals(req.body && req.body.types)); }
  catch (error) { handleError(error, res, next); }
});

router.post('/signals/:signalRef/acknowledge', async (req, res, next) => {
  try { sendAction(res, 'acknowledge_signal', await workspace.acknowledge(req.params.signalRef)); }
  catch (error) { handleError(error, res, next); }
});

router.post('/signals/:signalRef/snooze', async (req, res, next) => {
  try { sendAction(res, 'snooze_signal', await workspace.snooze(req.params.signalRef, req.body && req.body.hours)); }
  catch (error) { handleError(error, res, next); }
});

router.post('/signals/:signalRef/resolve', async (req, res, next) => {
  try { sendAction(res, 'resolve_signal', await workspace.resolve(req.params.signalRef, req.user, null, req.body && req.body.note)); }
  catch (error) { handleError(error, res, next); }
});

module.exports = router;
module.exports._test = {
  hasForbiddenAuthority,
  rejectBrowserAuthority,
  resolveMarketAuthority,
  publicMarket,
  acknowledgeMarketSignal,
  snoozeMarketSignal,
  resolveMarketSignal,
};
