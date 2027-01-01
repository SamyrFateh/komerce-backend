/**
 * @komerce-arch
 * @role          admin-market-settlement-api
 * @domain        settlement
 * @layer         route
 * @criticality   high
 * @inputs        central finance actor, canonical market code, attested amount, payment reference
 * @outputs       READY creation and central PAID transition
 * @depends       middleware/auth.js, middleware/require-dashboard-global-authority.js, services/market-delegation-service.js, services/market-settlement-service.js, services/hub-internal-invoice-service.js
 * @used-by       bootstrap/api-routes.js
 * @used-by-note  central finance workspace
 * @db-read       none
 * @db-write      none
 * @db-write-via:market-settlement-service market_settlements, market_settlement_events, finance_operation_closures
 * @db-write-via:hub-internal-invoice-service hub_internal_invoices, finance_operation_closures
 * @db-txn        explicit
 * @doctrine      ready_is_central_attestation, paid_is_central_only, market_currency_server_derived
 * @impact-areas  settlement, finance, market-delegation
 * @version       2026-09
 */
'use strict';

const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticate, requireRole } = require('../middleware/auth');
const { resolveActiveAssignmentByMarketCode } = require('../services/market-delegation-service');
const settlement = require('../services/market-settlement-service');
const hubInvoices = require('../services/hub-internal-invoice-service');

const { hasDashboardGlobalAuthority } = require('../middleware/require-dashboard-global-authority');

// Preserve the historic central administrator's authority. A Finance role
// alone is not a global grant; delegated finance.read/act is not central.
async function requireCentralFinanceGrant(req,res,next) {
  try {
    if(req.user?.role==='admin')return next();
    if(req.user?.role!=='finance'||!(await hasDashboardGlobalAuthority(req.user.id)))
      return res.status(403).json({code:'FINANCE_CENTRAL_AUTHORITY_REQUIRED',error:'Autorité Finance centrale explicite requise'});
    return next();
  } catch(error){return next(error);}
}
const centralFinance = [authenticate, requireRole(['admin', 'finance']), requireCentralFinanceGrant];

function correlationId(req) {
  const raw = req.headers['x-correlation-id'];
  return raw ? String(raw).slice(0, 200) : null;
}

async function withTransaction(work, isolation = 'BEGIN') {
  const client = await db.getClient();
  try {
    await client.query(isolation);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) { /* preserve original */ }
    throw error;
  } finally {
    if (client && typeof client.release === 'function') client.release();
  }
}

function sendKnownError(res, error) {
  if (!error || !error.code || !error.status) return false;
  res.status(error.status).json({ error: error.message, code: error.code });
  return true;
}

function assertAllowedBody(body, allowedFields) {
  if (!body) return;
  const allowed = new Set(allowedFields);
  const found = Object.keys(body).find(field => !allowed.has(field));
  if (!found) return;
  const error = new Error(`Champ ${found} interdit sur cette action settlement.`);
  error.code = found === 'market_id' || found === 'marketId'
    ? 'MARKET_ID_FORBIDDEN'
    : 'SETTLEMENT_FIELD_FORBIDDEN';
  error.status = 400;
  throw error;
}

router.get('/markets/:marketCode/settlements', ...centralFinance, async (req, res, next) => {
  try {
    const result = await withTransaction(async client => {
      const authz = await resolveActiveAssignmentByMarketCode(client, req.params.marketCode);
      const rows = await settlement.listForAssignment(client, {
        marketId: authz.market_id,
        assignmentId: authz.assignment_id,
      });
      return { authz, rows };
    });
    res.json({
      market: { code: result.authz.market_code, name: result.authz.market_name, currency: result.authz.currency },
      assignment_id: result.authz.assignment_id,
      settlements: result.rows,
    });
  } catch (error) {
    if (sendKnownError(res, error)) return;
    next(error);
  }
});

router.get('/markets/:marketCode/settlements/operations/:action/:operationKey', ...centralFinance, async(req,res,next)=>{
  try{
    if(!['READY','PAID'].includes(req.params.action))return res.status(403).json({code:'SETTLEMENT_PROOF_ACTION_FORBIDDEN'});
    const authz=await resolveActiveAssignmentByMarketCode(db,req.params.marketCode);
    const proof=await settlement.readOperationProof(db,{marketId:authz.market_id,actorUserId:req.user.id,action:req.params.action,operationKey:req.params.operationKey});
    res.set('Cache-Control','private, no-store');
    if(!proof)return res.status(404).json({code:'SETTLEMENT_PROOF_NOT_FOUND'});
    return res.json({market:authz.market_code,actor_id:req.user.id,proof});
  }catch(error){if(!sendKnownError(res,error))next(error);}
});

router.post('/markets/:marketCode/settlements/operations/:action/:operationKey/close', ...centralFinance, async(req,res,next)=>{
  try{
    if(!['READY','PAID'].includes(req.params.action))return res.status(403).json({code:'SETTLEMENT_PROOF_ACTION_FORBIDDEN'});
    const result=await withTransaction(async client=>{
      const authz=await resolveActiveAssignmentByMarketCode(client,req.params.marketCode);
      const terminal=await settlement.closeOperation(client,{marketId:authz.market_id,assignmentId:authz.assignment_id,actorUserId:req.user.id,
        action:req.params.action,operationKey:req.params.operationKey,expectedContext:req.get('X-Settlement-Context'),body:req.body});
      return {market:authz.market_code,terminal};
    },'BEGIN ISOLATION LEVEL READ COMMITTED');
    res.set('Cache-Control','private, no-store');res.json(result);
  }catch(error){if(!sendKnownError(res,error))next(error);}
});

router.post('/markets/:marketCode/settlements/ready', ...centralFinance, async (req, res, next) => {
  try {
    assertAllowedBody(req.body, ['amount', 'source_reference', 'period_start', 'period_end', 'attestation_note']);
    const body = req.body || {};
    const row = await withTransaction(async client => {
      const authz = await resolveActiveAssignmentByMarketCode(client, req.params.marketCode);
      return settlement.createReadySettlement(client, {
        marketId: authz.market_id,
        assignmentId: authz.assignment_id,
        amount: body.amount,
        sourceReference: body.source_reference,
        periodStart: body.period_start,
        periodEnd: body.period_end,
        attestationNote: body.attestation_note,
        actorUserId: req.user.id,
        correlationId: correlationId(req),
        idempotencyKey: req.get('Idempotency-Key'),
      expectedContext: req.get('X-Settlement-Context'),
      });
    }, 'BEGIN ISOLATION LEVEL READ COMMITTED');
    res.status(201).json({ success: true, settlement: row });
  } catch (error) {
    if (sendKnownError(res, error)) return;
    next(error);
  }
});

router.post('/settlements/:settlementId/paid', ...centralFinance, async (req, res, next) => {
  try {
    assertAllowedBody(req.body, ['payment_reference']);
    const row = await withTransaction(client => settlement.markPaid(client, {
      settlementId: req.params.settlementId,
      actorUserId: req.user.id,
      paymentReference: req.body && req.body.payment_reference,
      correlationId: correlationId(req),
      idempotencyKey: req.get('Idempotency-Key'),
        expectedContext: req.get('X-Settlement-Context'),
    }), 'BEGIN ISOLATION LEVEL READ COMMITTED');
    res.json({ success: true, settlement: row.after });
  } catch (error) {
    if (sendKnownError(res, error)) return;
    next(error);
  }
});

function sendInvoiceError(res, error, next) {
  if (sendKnownError(res, error)) return;
  if (error.code === '40001' || error.code === '23505') {
    res.status(409).json({ code: 'HUB_INVOICE_CONFLICT', error: 'Opération concurrente ou référence déjà utilisée. Rechargez le relevé.' });
    return;
  }
  next(error);
}

router.get('/markets/:marketCode/hub-invoices', ...centralFinance, async (req, res, next) => {
  try {
    const result = await hubInvoices.preview(db, { marketCode: req.params.marketCode, from: req.query.from, to: req.query.to });
    res.set('Cache-Control', 'private, no-store');
    res.json(await require('../services/fx-authority').withLocalAmounts(db, req.params.marketCode, result));
  } catch (error) { sendInvoiceError(res, error, next); }
});

router.post('/markets/:marketCode/hub-invoices', ...centralFinance, async (req, res, next) => {
  try {
    assertAllowedBody(req.body, ['from', 'to', 'evidence_hash']);
    const { from, to, evidence_hash: evidenceHash } = req.body || {};
    const invoice = await withTransaction(client => hubInvoices.issue(client, {
      marketCode: req.params.marketCode, from, to, evidenceHash, actorId: req.user.id,
      ...(req.get('X-Finance-Actor')===undefined?{}:{expectedActor:req.get('X-Finance-Actor')}),
      ...(req.get('Idempotency-Key')===undefined?{}:{operationKey:req.get('Idempotency-Key')}),
    }), 'BEGIN ISOLATION LEVEL SERIALIZABLE');
    res.json({ invoice });
  } catch (error) { sendInvoiceError(res, error, next); }
});

router.post('/markets/:marketCode/hub-invoices/:invoiceId/payment', ...centralFinance, async (req, res, next) => {
  try {
    assertAllowedBody(req.body, ['amount_kmf', 'reference']);
    const { amount_kmf: amountKmf, reference } = req.body || {};
    const invoice = await withTransaction(client => hubInvoices.recordPayment(client, {
      marketCode: req.params.marketCode, invoiceId: req.params.invoiceId, amountKmf, reference, actorId: req.user.id,
      ...(req.get('X-Finance-Actor')===undefined?{}:{expectedActor:req.get('X-Finance-Actor')}),
      ...(req.get('Idempotency-Key')===undefined?{}:{operationKey:req.get('Idempotency-Key')}),
    }));
    res.json({ invoice });
  } catch (error) { sendInvoiceError(res, error, next); }
});

router.post('/markets/:marketCode/hub-invoices/operations/:kind/close', ...centralFinance, async(req,res,next)=>{
  try{
    const terminal=await withTransaction(client=>hubInvoices.closeOperation(client,{kind:req.params.kind,marketCode:req.params.marketCode,
      actorId:req.user.id,expectedActor:req.get('X-Finance-Actor'),operationKey:req.get('Idempotency-Key'),body:req.body}),
      'BEGIN ISOLATION LEVEL READ COMMITTED');
    res.set('Cache-Control','private, no-store');res.json({terminal});
  }catch(error){sendInvoiceError(res,error,next);}
});

module.exports = router;
