/**
 * @komerce-arch
 * @role          dashboard-relay-dashboard
 * @domain        dashboard
 * @layer         route
 * @criticality   high
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       response_or_domain_result, side_effects
 * @depends       services/relay-return-request-service.js, services/relay-product-return-intake-service.js, db.js, middleware/auth.js, middleware/require-market-delegated-role.js, middleware/require-market-delegated-capability.js, services/live-projection.js, services/local-cash-refund-handoff.js, services/relay-dashboard-queries.js, services/relay-order-task-leases.js, services/relay-return-compensation-service.js, services/simulation-visibility.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       markets, market_operating_assignments, assignment_memberships, membership_capabilities, assignment_capability_ceiling, orders, local_cash_refund_authorizations, local_item_refund_reservations
 * @db-write      order_comments, order_incidents
 * @db-write-via:dispute-mutation-service disputes; catalog-product-quality-service catalog_product_quality_notes; relay-product-return-intake-service relay_product_return_receipts
 * @db-txn        resolve_before_behavior_change
 * @doctrine      resolve_before_behavior_change, capability_is_the_authority_not_role, relay_id_is_server_boundary
 * @impact-areas  dashboard, admin-dashboard, market
 * @version       2026-10-d5
 */

'use strict';

/**
 * routes/relay-dashboard.js — Façade R9
 * Lectures dans services/relay-dashboard-queries.js
 * Mutations (incident/comment/escalate/client-absent) restent ici — inserts simples.
 *
 * GET  /dashboard              → getDashboardKPIs
 * GET  /orders                 → getOrders
 * GET  /orders/:id             → getOrderDetail
 * POST /orders/:id/incident    → mutation locale
 * POST /orders/:id/comment     → mutation locale
 * POST /orders/:id/escalate    → mutation locale
 * PATCH /orders/:id/client-absent → mutation locale
 */

'use strict';

const express = require('express');
const router  = express.Router();
const db      = require('../db');
const { authenticate, requireRole } = require('../middleware/auth');
const { beginCashHandoff, confirmCashHandoff } = require('../services/local-cash-refund-handoff');
const { attachMarketDelegatedRoleFor } = require('../middleware/require-market-delegated-role');
const { attachAuthorizedMarketsForCapability, requireMarketDelegatedCapability } = require('../middleware/require-market-delegated-capability');
const log = require('../utils/logger').child({ module: 'relay-dashboard' });
const { getDashboardKPIs, getOrders, getOrderDetail, getRelayOperationalIncidents, getRelayTracking, revealRelayTrackingIdentity } = require('../services/relay-dashboard-queries');
const relayReturns = require('../services/relay-return-request-service');
const returnIntake = require('../services/relay-product-return-intake-service');
const relayOrderLeases=require('../services/relay-order-task-leases');
function relayOrderLeaseInput(req){return {kind:req.params.kind,reference:req.params.reference,actor:req.user,token:req.get('X-Hub-Task-Session'),operation:req.body?.operation};}
const relayOrderLeaseHandler=method=>async(req,res,next)=>{
  try{res.set('Cache-Control','private, no-store');if(method==='post'&&Object.keys(req.body||{}).join(',')!=='operation')return res.status(400).json({code:'HUB_TASK_INVALID'});
  res.json(await (method==='get'?relayOrderLeases.read(db,relayOrderLeaseInput(req)):relayOrderLeases.change(db,relayOrderLeaseInput(req))));}
  catch(err){if(err.status&&err.code)return res.status(err.status).json({code:err.code,error:err.message});next(err);}
};
router.get('/task-leases/:kind/:reference',authenticate,requireRole(['agent_relais']),relayOrderLeaseHandler('get'));
router.post('/task-leases/:kind/:reference',authenticate,requireRole(['agent_relais']),relayOrderLeaseHandler('post'));
const { wantsSimulation, isE2eTestAccount } = require('../services/simulation-visibility');
const { v44Enabled } = require('../bootstrap/v44-front');
const { applyLiveProjection } = require('../services/live-projection');

// D5 Market Control Plane — admin reste central, agent_relais reste borné par
// son relais_id serveur. Un market_operator doit prouver operations.read pour
// les lectures et hub.supervise pour les mutations de supervision. La
// projection de rôle request-local n'est jamais une autorité marché.
const attachOperationsReadMarkets = attachAuthorizedMarketsForCapability('operations.read', { audit: false });
const relaySuperviseCapability = requireMarketDelegatedCapability('hub.supervise', { audit: false });

function attachRelayReadAuthority(req, res, next) {
  if (!req.user || req.user.role !== 'market_operator') return next();
  return attachOperationsReadMarkets(req, res, next);
}

function requireRelaySupervise(req, res, next) {
  if (!req.user || req.user.role !== 'market_operator') return next();
  return relaySuperviseCapability(req, res, next);
}

const relayRead = [
  authenticate,
  attachMarketDelegatedRoleFor(['admin', 'agent_relais', 'market_operator']),
  requireRole(['admin', 'agent_relais', 'market_operator']),
  attachRelayReadAuthority,
];

const relaySupervise = [
  authenticate,
  attachMarketDelegatedRoleFor(['admin', 'agent_relais', 'market_operator']),
  requireRole(['admin', 'agent_relais', 'market_operator']),
];

async function resolveOrderMarket(req, res, next) {
  try {
    const { rows } = await db.query(
      `SELECT o.id, o.reference, o.status, o.relais_id, o.market_id, m.code AS market_code
         FROM orders o
         JOIN markets m ON m.id = o.market_id
        WHERE o.id = $1`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Commande introuvable' });
    req.relayOrder = rows[0];
    req.params.marketCode = rows[0].market_code;
    return next();
  } catch (err) { return next(err); }
}

// ── Security helper — vérifie que la commande appartient au relais ──────────
// 3 cas : admin (aucun check), agent_relais (relais_id fixe, IDOR fix
// préservé), market_operator (capability hub.supervise déjà prouvée sur le
// market_code résolu depuis la commande).
async function assertOrderBelongsToRelais(req, res, orderId) {
  const order = req.relayOrder && String(req.relayOrder.id) === String(orderId)
    ? req.relayOrder
    : (await db.query(
      'SELECT id, reference, status, relais_id, market_id FROM orders WHERE id = $1',
      [orderId]
    )).rows[0];
  if (!order) {
    res.status(404).json({ error: 'Commande introuvable' });
    return null;
  }

  if (req.user.role === 'agent_relais') {
    if (String(order.relais_id) !== String(req.user.relais_id)) {
      log.warn(`[RELAY] IDOR bloqué — user ${req.user.id} (relais ${req.user.relais_id}) → order ${order.id} (relais ${order.relais_id})`);
      res.status(403).json({ error: "Cette commande n'appartient pas à votre relais" });
      return null;
    }
    return order;
  }

  if (req.user.role === 'market_operator') {
    if (!req.marketDelegatedCapability
        || req.marketDelegatedCapability.capability !== 'hub.supervise'
        || String(req.marketDelegatedCapability.market_id) !== String(order.market_id)) {
      res.status(403).json({ error: 'Commande hors de votre périmètre marché', code: 'MARKET_CAPABILITY_REQUIRED' });
      return null;
    }
    return order;
  }

  // admin : aucun check, comportement inchangé.
  return order;
}


// Retours & SAV V1 : ouverture d'une DEMANDE sur un article déjà remis.
// Aucun mouvement de colis, crédit wallet, remboursement ou mise en stock ici.
// Agent relais borné par req.user.relais_id; le traitement financier reste central.
const relayReturnActors = [authenticate, requireRole(['admin', 'agent_relais'])];

function returnRequestError(res, err) {
  if (!(err instanceof relayReturns.ReturnRequestError)) return false;
  res.status(err.status).json({ error: err.message, code: err.code });
  return true;
}

router.get('/returns/eligible', ...relayReturnActors, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await relayReturns.eligibleOrder({
      actor: req.user, reference: req.query.reference, executor: db,
    }));
  } catch (err) { if (!returnRequestError(res, err)) next(err); }
});

router.get('/returns', ...relayReturnActors, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await relayReturns.listReturnRequests({ actor: req.user, executor: db }));
  } catch (err) { if (!returnRequestError(res, err)) next(err); }
});

router.post('/returns/remarks', ...relayReturnActors, async (req,res,next)=>{
  try{
    res.set('Cache-Control','private, no-store');
    const remark=await relayReturns.addRemark({
      actor:req.user,reference:req.body?.order_reference,
      orderItemId:req.body?.order_item_id,note:req.body?.note,executor:db,
    });
    return res.status(201).json({ok:true,remark});
  }catch(err){
    if(!returnRequestError(res,err)){
      if(err.status&&err.code)return res.status(err.status).json({error:err.message,code:err.code});
      next(err);
    }
  }
});

router.post('/returns', ...relayReturnActors, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const result = await relayReturns.createReturnRequest({
      actor: req.user,
      reference: req.body?.order_reference,
      orderItemId: req.body?.order_item_id,
      quantity: req.body?.quantity,
      taskLeaseToken:req.get('X-Hub-Task-Session'),
      reason: req.body?.reason,
      note: req.body?.note,
      db,
    });
    res.status(201).json(result);
  } catch (err) { if (!returnRequestError(res, err)) next(err); }
});

// A physical receipt is an independent append-only attestation.
router.post('/returns/intake', authenticate, requireRole(['agent_relais']), async(req,res,next)=>{
  try{
    res.set('Cache-Control','private, no-store');
    const result=await returnIntake.recordIntake({
      actor:req.user,requestId:req.body?.request_id,
      condition:req.body?.condition_code,zone:req.body?.storage_zone,
      observation:req.body?.observation,taskLeaseToken:req.get('X-Hub-Task-Session'),db,
    });
    res.status(result.replayed?200:201).json(result);
  }catch(err){
    if(err instanceof returnIntake.ReturnIntakeError)
      return res.status(err.status).json({error:err.message,code:err.code});
    next(err);
  }
});

// Compensation SAV après remise : décision admin motivée, un seul mouvement canonique, jamais automatique.
const returnCompensation = require('../services/relay-return-compensation-service');
const compensationError = (err, res, next) => (err instanceof returnCompensation.CompensationError
  ? res.status(err.status).json({ error: err.message, code: err.code }) : next(err));
router.get('/returns/:id/compensation-proposal', authenticate, requireRole(['admin']), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await returnCompensation.proposeCompensation({ actor: req.user, requestId: req.params.id, db }));
  } catch (err) { compensationError(err, res, next); }
});
router.post('/returns/:id/compensation', authenticate, requireRole(['admin']), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const out = await returnCompensation.decideCompensation({
      actor: req.user, requestId: req.params.id, movement: req.body?.movement || 'wallet_credit',
      amount: req.body?.amount, reason: req.body?.reason, scaleCode: req.body?.scale_code, db,
    });
    const pending = ['reserved', 'processing', 'unknown'].includes(out.refund_status);
    res.status(pending ? 202 : out.replayed ? 200 : 201).json(out);
  } catch (err) { compensationError(err, res, next); }
});

// GET /dashboard
router.get('/dashboard', ...relayRead, async (req, res, next) => {
  try {
    res.json(await getDashboardKPIs(req.user, { authorizedMarkets: req.authorizedMarkets }));
  } catch(err) { next(err); }
});

// Incidents opérationnels destinés au relais : lecture seule, filtrage serveur par relais/marché.
// Aucune mutation ou droit Hub supplémentaire n'est accordé.
router.get('/incidents', ...relayRead, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await getRelayOperationalIncidents(req.user, { authorizedMarkets: req.authorizedMarkets }));
  } catch (err) { next(err); }
});

// #5795 : suivi V44, projection minimale, distincte du comptoir d'exécution.
router.get('/tracking', authenticate, requireRole(['agent_relais']), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const includeSimulation = v44Enabled() && await isE2eTestAccount(req.user.id);
    const { reference, status, limit, offset } = req.query;
    res.json(await getRelayTracking(req.user, { reference, status, limit, offset }, { includeSimulation }));
  } catch (err) {
    if (err.status === 400 || err.status === 403) return res.status(err.status).json({ error: err.message, code: err.code });
    next(err);
  }
});

// Explicit privacy-sensitive read: POST records the disclosure in the audit journal.
router.post('/tracking/:id/identity', authenticate, requireRole(['agent_relais']), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const includeSimulation = v44Enabled() && await isE2eTestAccount(req.user.id);
    const identity = await revealRelayTrackingIdentity(req.user, req.params.id, { includeSimulation });
    if (!identity) return res.status(404).json({error:'Commande introuvable'});
    res.json(identity);
  } catch (err) {
    if (err.status === 403) return res.status(403).json({error:err.message,code:err.code});
    next(err);
  }
});

// GET /orders
router.get('/orders', ...relayRead, async (req, res, next) => {
  try {
    const { status, search, market, reference, limit = 50, offset = 0 } = req.query;
    if (market != null && market !== '' && (typeof market !== 'string' || !/^[A-Z]{2}$/.test(market))) return res.status(400).json({ error: 'Marché invalide' });
    if (reference != null && (typeof reference !== 'string' || reference.length > 120)) return res.status(400).json({ error: 'Référence invalide' });
    // Le comptoir opérationnel voit les commandes dès leur création. Le lecteur
    // Live historique conserve son périmètre logistique et son filtre recette.
    const counter = req.query.view === 'counter' && req.query.projection !== 'live' && req.user.role === 'agent_relais';
    const includeSimulation = wantsSimulation(req.user, req.query) ||
      ((counter || req.user.role === 'market_operator') && v44Enabled() && await isE2eTestAccount(req.user.id));
    res.json(applyLiveProjection(req, await getOrders(req.user, { status, search, ...(market ? {market} : {}), ...(reference ? {reference} : {}), limit, offset }, { authorizedMarkets: req.authorizedMarkets, includeSimulation, ...(counter ? { counter: true } : {}) })));
  } catch(err) { next(err); }
});

// GET /orders/details?ids=… — mêmes droits et même projection que /orders/:id, en une requête : le poste relais relisait
// chaque commande une par une et épuisait à lui seul le quota de l'agent. Une commande hors périmètre est simplement absente.
const DETAILS_MAX = 100;
router.get('/orders/details', ...relayRead, async (req, res, next) => {
  try {
    const ids = typeof req.query.ids === 'string' ? [...new Set(req.query.ids.split(',').filter(Boolean))] : [];
    if (!ids.length || ids.length > DETAILS_MAX || ids.some(id => !/^[0-9a-f-]{36}$/i.test(id))) return res.status(400).json({ error: `ids : 1 à ${DETAILS_MAX} identifiants de commande`, code: 'RELAY_ORDER_IDS_INVALID' });
    const details = {};
    for (let i = 0; i < ids.length; i += 6) {
      await Promise.all(ids.slice(i, i + 6).map(async id => {
        const result = await getOrderDetail(req.user, id, { authorizedMarkets: req.authorizedMarkets });
        if (result && !result.forbidden) details[id] = applyLiveProjection(req, result);
      }));
    }
    res.json({ details });
  } catch(err) { next(err); }
});

// GET /orders/:id
router.get('/orders/:id', ...relayRead, async (req, res, next) => {
  try {
    const result = await getOrderDetail(req.user, req.params.id, { authorizedMarkets: req.authorizedMarkets });
    if (!result) return res.status(404).json({ error: 'Commande introuvable' });
    if (result.forbidden) return res.status(403).json({ error: "Cette commande n'appartient pas à votre relais ou marché", code: 'market_scope_denied' });
    res.json(applyLiveProjection(req, result));
  } catch(err) { next(err); }
});

function validateIncidentBody(req, res, next) {
  const { type } = req.body || {};
  if (!type) return res.status(400).json({ error: "Type d'incident requis" });
  const validTypes = ['retard','blocage','paiement','stock','colis_endommage','colis_perdu','client_absent','autre'];
  if (!validTypes.includes(type)) {
    return res.status(400).json({ error: `Type invalide. Valides: ${validTypes.join(', ')}` });
  }
  return next();
}

function validateCommentBody(req, res, next) {
  const { text } = req.body || {};
  if (!text || !text.trim()) return res.status(400).json({ error: 'Texte requis' });
  return next();
}

function validateEscalateBody(req, res, next) {
  const { reason } = req.body || {};
  if (!reason || !reason.trim()) return res.status(400).json({ error: "Raison d'escalade requise" });
  return next();
}

// POST /orders/:id/incident
router.post('/orders/:id/incident', ...relaySupervise, validateIncidentBody, resolveOrderMarket, requireRelaySupervise, async (req, res, next) => {
  try {
    const { type, description, priority } = req.body;
    const order = await assertOrderBelongsToRelais(req, res, req.params.id);
    if (!order) return;

    const { rows: [incident] } = await db.query(`
      INSERT INTO order_incidents (order_id, reporter_id, reporter_name, type, description, priority)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *
    `, [order.id, req.user.id, req.user.full_name, type, description || null, priority || 'normal']);

    log.info(`[RELAY] 🚨 Incident ${incident.id} créé — commande ${order.reference} — type: ${type}`);
    res.status(201).json({ success: true, incident });
  } catch(err) { next(err); }
});

// POST /orders/:id/comment
router.post('/orders/:id/comment', ...relaySupervise, validateCommentBody, resolveOrderMarket, requireRelaySupervise, async (req, res, next) => {
  try {
    const { text } = req.body;
    const order = await assertOrderBelongsToRelais(req, res, req.params.id);
    if (!order) return;

    const { rows: [comment] } = await db.query(`
      INSERT INTO order_comments (order_id, author_id, author_name, author_role, text)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *
    `, [order.id, req.user.id, req.user.full_name, req.user.role, text.trim()]);

    res.status(201).json({ success: true, comment });
  } catch(err) { next(err); }
});

// POST /orders/:id/escalate
router.post('/orders/:id/escalate', ...relaySupervise, validateEscalateBody, resolveOrderMarket, requireRelaySupervise, async (req, res, next) => {
  try {
    const { reason, priority } = req.body;
    const order = await assertOrderBelongsToRelais(req, res, req.params.id);
    if (!order) return;

    const { rows: [incident] } = await db.query(`
      INSERT INTO order_incidents (order_id, reporter_id, reporter_name, type, description, priority)
      VALUES ($1, $2, $3, 'autre', $4, $5)
      RETURNING *
    `, [order.id, req.user.id, req.user.full_name, `⚠️ ESCALADE HUB: ${reason.trim()}`, priority || 'high']);

    await db.query(`
      INSERT INTO order_comments (order_id, author_id, author_name, author_role, text)
      VALUES ($1, $2, $3, $4, $5)
    `, [order.id, req.user.id, req.user.full_name, req.user.role, `⚠️ Escaladé au hub: ${reason.trim()}`]);

    log.info(`[RELAY] ⚠️ Escalade hub — commande ${order.reference} — raison: ${reason}`);
    res.status(201).json({ success: true, incident, message: 'Escalade envoyée au hub' });
  } catch(err) { next(err); }
});

// PATCH /orders/:id/client-absent
router.patch('/orders/:id/client-absent', ...relaySupervise, resolveOrderMarket, requireRelaySupervise, async (req, res, next) => {
  try {
    const order = await assertOrderBelongsToRelais(req, res, req.params.id);
    if (!order) return;

    if (order.status !== 'available') {
      return res.status(422).json({ error: 'Seules les commandes "available" peuvent être marquées client absent' });
    }

    await db.query(`
      INSERT INTO order_incidents (order_id, reporter_id, reporter_name, type, description, priority)
      VALUES ($1, $2, $3, 'client_absent', $4, 'normal')
    `, [order.id, req.user.id, req.user.full_name, `Client absent — relancé par ${req.user.full_name}`]);

    await db.query(`
      INSERT INTO order_comments (order_id, author_id, author_name, author_role, text)
      VALUES ($1, $2, $3, $4, 'Client absent — relance programmée')
    `, [order.id, req.user.id, req.user.full_name, req.user.role]);

    log.info(`[RELAY] 👤 Client absent — commande ${order.reference}`);
    res.json({ success: true, message: 'Client marqué absent, relance programmée' });
  } catch(err) { next(err); }
});



/**
 * G8 F1 — file de remises espèces réservée au détenteur authentifié.
 * Ne divulgue aucune obligation d'un autre relais ou marché.
 */
router.get('/local-cash-refunds',
  authenticate, requireRole(['agent_relais']), async (req, res, next) => {
    if (!relayCashRefundEnabled()) return denyUncertifiedRelayCash(res);
    try {
      const { rows } = await db.query(`
        SELECT ca.id AS authorization_id, ca.order_id, r.order_item_id,
               ca.status, ca.authorized_at, ca.holder_id,
               o.reference AS order_reference, m.code AS market_code,
               r.currency, r.amount_kmf::text, r.quantity
          FROM local_cash_refund_authorizations ca
          JOIN local_item_refund_reservations r ON r.id = ca.reservation_id
          JOIN orders o ON o.id = ca.order_id
          JOIN markets m ON m.id = ca.market_id
         WHERE ca.holder_id = $1 AND ca.status IN ('approved','handoff_pending','settled')
         ORDER BY ca.authorized_at DESC LIMIT 100
      `, [req.user.id]);
      res.set('Cache-Control', 'no-store');
      return res.json({ refunds: rows });
    } catch (error) { return next(error); }
  });

// Fable F1: physical cash custody handoff belongs to the relay. An admin passes only as the
// authorized holder himself, which the database allows on a market set to « Seul ».
// Server-side service checks authenticated holder identity against the exact
// approved holder+market+order+line; the UI cannot select an arbitrary relay.
const relayCashRefundEnabled = () => process.env.KOMERCE_ENV === 'staging' &&
  process.env.FABLE_LOCAL_REFUND_RESERVATIONS_ENABLED === '1' &&
  process.env.FABLE_LOCAL_CASH_REFUND_HANDOFF_ENABLED === '1';
const denyUncertifiedRelayCash = (res) => res.status(409).json({
  code: 'LOCAL_CASH_REFUND_HANDOFF_NOT_CERTIFIED', error: 'Remise cash non activée ou hors staging'
});
const relayCashRefundError = (err,res,next) => err.status && err.code
  ? res.status(err.status).json({code:err.code,error:err.message}) : next(err);

router.post('/orders/:id/items/:itemId/local-cash-handoffs/:authorizationId/start',
  authenticate, requireRole(['agent_relais', 'admin']), async (req,res,next) => {
    if (!relayCashRefundEnabled()) return denyUncertifiedRelayCash(res);
    try {
      const result=await beginCashHandoff({
        orderId:req.params.id,orderItemId:req.params.itemId,
        authorizationId:req.params.authorizationId,actor:req.user
      });
      return res.status(result.replayed?200:202).json(result);
    }catch(err){return relayCashRefundError(err,res,next);}
  });
router.post('/orders/:id/items/:itemId/local-cash-handoffs/:authorizationId/confirm',
  authenticate, requireRole(['agent_relais', 'admin']), async (req,res,next) => {
    if (!relayCashRefundEnabled()) return denyUncertifiedRelayCash(res);
    try {
      const b=req.body||{};
      const result=await confirmCashHandoff({
        orderId:req.params.id,orderItemId:req.params.itemId,
        authorizationId:req.params.authorizationId,actor:req.user,
        signedReceiptRef:b.signed_receipt_ref,payerSignatureProofRef:b.payer_signature_proof_ref,
        witnessProofRef:b.witness_proof_ref
      });
      return res.status(200).json(result);
    }catch(err){return relayCashRefundError(err,res,next);}
  });

module.exports = router;
