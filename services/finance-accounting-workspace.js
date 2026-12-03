/**
 * @komerce-arch
 * @role          canonical-finance-accounting-workspace-service
 * @domain        admin-dashboard
 * @layer         service
 * @criticality   high
 * @inputs        server_resolved_market, authenticated_actor, accounting_filters, deposit_business_reference
 * @outputs       market_scoped_accounting_projection, delegated_cash_deposit_mutations
 * @depends       db, services/cash-deposit-service.js, services/cash-custody-service.js, services/market-delegation-service.js
 * @used-by       routes/admin-finance-accounting-workspace.js
 * @db-read       orders, cash_collections, cash_deposits, cash_custody_movements, users, relais, invoices
 * @db-write      none
 * @db-write-via:cash-deposit-service cash_deposits
 * @db-write-via:market-delegation-service market_delegation_audit
 * @db-txn        explicit for deposit review (verify, dispute)
 * @doctrine      workspace_acts_dashboard_observes, server_market_scope_is_authority, no_global_workspace_mutation, stable_business_reference_at_browser_boundary, deposit_review_legal_transitions_only, depositor_never_reviews_own_deposit, deposit_review_audited_in_same_transaction
 * @impact-areas  admin-dashboard, payment, accounting, market-authorization
 * @version       2026-08
 */

'use strict';

const db = require('../db');
const deposits = require('./cash-deposit-service');
const custody = require('./cash-custody-service');
const { audit } = require('./market-delegation-service');

class FinanceAccountingWorkspaceError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'FinanceAccountingWorkspaceError';
    this.code = code;
    this.status = status;
  }
}

function requireMarket(market) {
  if (!market || !market.id || !market.code) {
    throw new FinanceAccountingWorkspaceError(
      'workspace_market_required',
      'Le Workspace Finance / Comptabilité exige un marché serveur explicite',
      400
    );
  }
  return market;
}

function publicMarket(market) {
  const resolved = requireMarket(market);
  return Object.freeze({
    code: resolved.code,
    name: resolved.name || resolved.code,
    currency: resolved.currency || null,
  });
}

function normalizeDate(value, fallback) {
  const text = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : fallback;
}

function normalizeFilters({ from, to, hours } = {}) {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const weekAgo = new Date(now.getTime() - 7 * 86400000).toISOString().slice(0, 10);
  const threshold = Math.max(1, Math.min(720, Number(hours) || 48));
  return {
    from: normalizeDate(from, weekAgo),
    to: normalizeDate(to, today),
    hours: threshold,
  };
}

async function queryCollections(marketId, filters) {
  const { rows } = await db.query(`
    SELECT o.reference AS order_ref,
           cc.amount_kmf,
           cc.confirmed_at,
           u.full_name AS agent_name,
           r.name AS relais_name
      FROM cash_collections cc
      JOIN orders o ON o.id = cc.order_id
      LEFT JOIN users u ON u.id = cc.collected_by
      LEFT JOIN relais r ON r.id = cc.relais_id
     WHERE o.market_id = $1
       AND cc.confirmed_at::date BETWEEN $2 AND $3
       AND (r.id IS NULL OR r.market_id = $1)
     ORDER BY cc.confirmed_at DESC
     LIMIT 100
  `, [marketId, filters.from, filters.to]);
  return rows;
}

async function queryDeposits(marketId) {
  const { rows } = await db.query(`
    SELECT cd.deposit_ref,
           cd.amount_kmf,
           cd.deposit_method,
           cd.reference,
           cd.proof_url,
           cd.period_start,
           cd.period_end,
           cd.status,
           cd.notes,
           cd.deposited_at,
           cd.verified_at,
           u.full_name AS agent_name,
           u.phone AS agent_phone,
           r.name AS relais_name,
           v.full_name AS verified_by_name
      FROM cash_deposits cd
      JOIN users u ON u.id = cd.agent_id
      JOIN relais r ON r.id = u.relais_id AND r.market_id = $1
      LEFT JOIN users v ON v.id = cd.verified_by
     WHERE cd.movement_kind = 'LEGACY'
     ORDER BY CASE cd.status WHEN 'pending' THEN 0 WHEN 'disputed' THEN 1 ELSE 2 END,
              cd.deposited_at DESC
     LIMIT 200
  `, [marketId]);
  return rows;
}

async function queryUncollected(marketId, filters) {
  const { rows } = await db.query(`
    SELECT o.reference AS order_ref,
           o.total_kmf,
           o.status,
           o.created_at,
           u.full_name AS client_name,
           u.phone AS client_phone,
           r.name AS relais_name
      FROM orders o
      LEFT JOIN users u ON u.id = o.user_id
      LEFT JOIN relais r ON r.id = o.relais_id
     WHERE o.market_id = $1
       AND o.payment_mode = 'cash_relais'
       AND o.status IN ('available', 'collected')
       AND o.created_at < NOW() - ($2 * INTERVAL '1 hour')
       AND (r.id IS NULL OR r.market_id = $1)
       AND NOT EXISTS (
         SELECT 1 FROM cash_collections cc WHERE cc.order_id = o.id
       )
     ORDER BY o.created_at ASC
     LIMIT 100
  `, [marketId, filters.hours]);
  return rows;
}

async function queryInvoices(marketId) {
  const { rows } = await db.query(`
    SELECT i.invoice_number,
           o.reference AS order_ref,
           i.total_kmf,
           i.total_eur,
           i.payment_mode,
           i.payment_status,
           i.created_at,
           i.pdf_generated_at
      FROM invoices i
      JOIN orders o ON o.id = i.order_id
     WHERE o.market_id = $1
     ORDER BY i.created_at DESC
     LIMIT 100
  `, [marketId]);
  return rows;
}

async function queryReconciliation(marketId, filters) {
  const [expectedRes, collectedRes, flowRes, heldRes] = await Promise.all([
    db.query(`
      SELECT COALESCE(SUM(o.total_kmf), 0)::numeric AS expected_kmf,
             COUNT(*)::int AS expected_count
        FROM orders o
        LEFT JOIN relais r ON r.id = o.relais_id
       WHERE o.market_id = $1
         AND o.payment_mode = 'cash_relais'
         AND o.status IN ('available', 'collected')
         AND o.created_at::date BETWEEN $2 AND $3
         AND (r.id IS NULL OR r.market_id = $1)
    `, [marketId, filters.from, filters.to]),
    db.query(`
      SELECT COALESCE(SUM(cc.amount_kmf), 0)::numeric AS collected_kmf,
             COUNT(*)::int AS collection_count
        FROM cash_collections cc
        JOIN orders o ON o.id = cc.order_id
        LEFT JOIN relais r ON r.id = cc.relais_id
       WHERE o.market_id = $1
         AND cc.confirmed_at::date BETWEEN $2 AND $3
         AND (r.id IS NULL OR r.market_id = $1)
    `, [marketId, filters.from, filters.to]),
    // Autorité canonique unique (vue cash_custody_movements) : flux de la période.
    db.query(`
      SELECT COALESCE(-SUM(delta_kmf) FILTER (WHERE source = 'TRANSFER_OUT'), 0)::numeric AS transferred_kmf,
             COALESCE(-SUM(delta_kmf) FILTER (WHERE source = 'FINAL_CLOSURE'), 0)::numeric AS closed_kmf,
             COALESCE(-SUM(delta_kmf) FILTER (WHERE source = 'LOSS'), 0)::numeric AS lost_kmf
        FROM cash_custody_movements
       WHERE market_id = $1 AND occurred_at::date BETWEEN $2 AND $3
    `, [marketId, filters.from, filters.to]),
    // Point dans le temps : qui détient encore, et ce qui attend une réponse.
    db.query(`
      SELECT (SELECT COALESCE(SUM(delta_kmf), 0) FROM cash_custody_movements WHERE market_id = $1)::numeric AS held_kmf,
             (SELECT COALESCE(SUM(d.amount_kmf), 0) FROM cash_deposits d
               WHERE d.market_id = $1 AND d.movement_kind <> 'LEGACY' AND d.status = 'pending')::numeric AS awaiting_kmf
    `, [marketId]),
  ]);

  const expected = expectedRes.rows[0] || {};
  const collected = collectedRes.rows[0] || {};
  const flow = flowRes.rows[0] || {};
  const held = heldRes.rows[0] || {};
  const expectedKmf = Number(expected.expected_kmf || 0);
  const collectedKmf = Number(collected.collected_kmf || 0);
  const closedKmf = Number(flow.closed_kmf || 0);
  const lostKmf = Number(flow.lost_kmf || 0);
  return {
    period: { from: filters.from, to: filters.to },
    expected_kmf: expectedKmf,
    expected_count: Number(expected.expected_count || 0),
    collected_kmf: collectedKmf,
    collection_count: Number(collected.collection_count || 0),
    gap_collection_kmf: expectedKmf - collectedKmf,
    // Canonique : seul un transfert ACCEPTÉ décharge ; seule une réception finale CONTRÔLÉE clôt.
    transferred_kmf: Number(flow.transferred_kmf || 0),
    closed_kmf: closedKmf,
    lost_kmf: lostKmf,
    held_kmf: Number(held.held_kmf || 0),
    awaiting_reply_kmf: Number(held.awaiting_kmf || 0),
    // Écart de clôture = collecté − clôturé − perte décidée (jamais « vérifié »).
    gap_closure_kmf: collectedKmf - closedKmf - lostKmf,
  };
}

async function buildWorkspace({ market, from, to, hours } = {}) {
  const resolved = requireMarket(market);
  const filters = normalizeFilters({ from, to, hours });
  const [reconciliation, collections, depositRows, uncollected, invoices, custodySnapshot, holders, transfers, legacy] = await Promise.all([
    queryReconciliation(resolved.id, filters),
    queryCollections(resolved.id, filters),
    queryDeposits(resolved.id),
    queryUncollected(resolved.id, filters),
    queryInvoices(resolved.id),
    custody.snapshot(db, resolved.id),
    custody.holdings(db, resolved.id),
    custody.transferRows(db, resolved.id),
    custody.legacyToRegularize(db, resolved.id),
  ]);
  const toAct = transfers.filter(row => ['DECLARED', 'AWAITING_PROOF', 'TO_CONTROL'].includes(row.state));
  const missingKmf = uncollected.reduce((sum, row) => sum + Number(row.total_kmf || 0), 0);
  return {
    scope: publicMarket(resolved),
    filters,
    summary: {
      expected_kmf: reconciliation.expected_kmf,
      collected_kmf: reconciliation.collected_kmf,
      held_kmf: reconciliation.held_kmf,
      closed_kmf: reconciliation.closed_kmf,
      transfers_to_act: toAct.length,
      // Signaux de garde issus des soldes et seuils serveur, jamais d'un seuil inventé par l'UI.
      holders_over_ceiling: holders.filter(row => row.over_ceiling).length,
      holders_overdue: holders.filter(row => row.overdue).length,
      legacy_to_regularize: legacy.length,
      legacy_to_regularize_kmf: legacy.reduce((sum, row) => sum + row.remaining_kmf, 0),
      pending_deposits: depositRows.filter(row => row.status === 'pending').length,
      disputed_deposits: depositRows.filter(row => row.status === 'disputed').length,
      uncollected_orders: uncollected.length,
      uncollected_kmf: missingKmf,
      invoices: invoices.length,
    },
    reconciliation,
    deposits: depositRows,
    uncollected,
    collections,
    invoices,
    custody: { ...custodySnapshot, holders, transfers, legacy_to_regularize: legacy },
  };
}

async function resolveActorRelaisInMarket(actorId, marketId) {
  const { rows } = await db.query(`
    SELECT u.id AS user_id, r.id AS relais_id, r.name AS relais_name
      FROM users u
      JOIN relais r ON r.id = u.relais_id
     WHERE u.id = $1
       AND r.market_id = $2
     LIMIT 1
  `, [actorId, marketId]);
  if (!rows.length) {
    throw new FinanceAccountingWorkspaceError(
      'deposit_actor_market_mismatch',
      'Le déclarant doit être affecté à un relais du marché sélectionné',
      403
    );
  }
  return rows[0];
}

async function resolveDeposit(reference, marketId, executor = db, { lock = false } = {}) {
  const ref = String(reference || '').trim().toUpperCase();
  if (!/^KDP-\d{6,}$/.test(ref)) {
    throw new FinanceAccountingWorkspaceError('deposit_reference_invalid', 'Référence dépôt invalide', 400);
  }
  const { rows } = await executor.query(`
    SELECT cd.id, cd.deposit_ref, cd.status, cd.agent_id, cd.notes, cd.amount_kmf::text AS amount_kmf
      FROM cash_deposits cd
      JOIN users u ON u.id = cd.agent_id
      JOIN relais r ON r.id = u.relais_id
     WHERE cd.deposit_ref = $1
       AND r.market_id = $2
     LIMIT 1${lock ? '\n       FOR UPDATE OF cd' : ''}
  `, [ref, marketId]);
  if (!rows.length) {
    throw new FinanceAccountingWorkspaceError(
      'deposit_not_found',
      'Dépôt introuvable dans le marché sélectionné',
      404
    );
  }
  return rows[0];
}

// Transitions légales d'une revue de dépôt (voie marché) : un dépôt validé est terminal ;
// la correction exceptionnelle d'un dépôt validé reste une décision centrale (/api/cash/deposits/:id/*).
const DEPOSIT_REVIEW_TRANSITIONS = Object.freeze({
  pending: ['verified', 'disputed'],
  disputed: ['verified'],
});

function assertReviewable(deposit, target, actor) {
  if (deposit.agent_id && actor && String(deposit.agent_id) === String(actor.id)) {
    throw new FinanceAccountingWorkspaceError(
      'deposit_self_review_forbidden',
      'Le déposant ne peut pas valider ni contester son propre dépôt',
      403
    );
  }
  if (!(DEPOSIT_REVIEW_TRANSITIONS[deposit.status] || []).includes(target)) {
    throw new FinanceAccountingWorkspaceError(
      'deposit_transition_forbidden',
      `Transition ${deposit.status} → ${target} interdite pour ce dépôt`,
      409
    );
  }
}

async function withDepositTransaction(work) {
  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) { /* conserver l'erreur d'origine */ }
    throw err;
  } finally {
    client.release();
  }
}

function asWorkspaceError(err) {
  if (err instanceof deposits.CashDepositError || err instanceof custody.CashCustodyError) {
    return new FinanceAccountingWorkspaceError(err.code, err.message, err.status);
  }
  const mapped = custody.mapDbError(err);
  return mapped instanceof custody.CashCustodyError
    ? new FinanceAccountingWorkspaceError(mapped.code, mapped.message, mapped.status)
    : err;
}

// Remise de garde : le remettant est la session ; relais lié au Market, ou personne habilitée
// (cash.custody.receive, vérifiée par la route et la base). Le Market vient de la route.
async function createDeposit(payload, market, actor = {}, recovery = {}) {
  const resolved = requireMarket(market);
  if (actor.role === 'agent_relais') await resolveActorRelaisInMarket(actor.id, resolved.id);
  try {
    const deposit = await deposits.createDeposit({ agentId: actor.id, marketId: resolved.id, payload, operationKey: recovery.key, expectedActor: recovery.actor });
    return {
      deposit_ref: deposit.deposit_ref,
      kind: deposit.movement_kind,
      amount_kmf: Number(deposit.amount_kmf || 0),
      status: deposit.status,
    };
  } catch (err) {
    throw asWorkspaceError(err);
  }
}

async function custodyAction(market, work, keyed = false) {
  const resolved = requireMarket(market);
  try {
    return await deposits.withTransaction(db, async client => {
      if (keyed) await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      return work(client, resolved.id);
    });
  } catch (err) {
    throw asWorkspaceError(err);
  }
}

const receiveTransfer = (depositRef, body = {}, market, actor = {}, recovery = {}) => custodyAction(market, (client, marketId) =>
  custody.recordReceipt(client, {
    actorId: actor.id, marketId, depositRef, outcome: body.outcome, receivedAmount: body.received_amount,
    proofRef: body.proof_ref, proofUrl: body.proof_url, reason: body.reason, operationKey: recovery.key, expectedActor: recovery.actor,
  }), recovery.key != null);

const controlFinal = (depositRef, body = {}, market, actor = {}, recovery = {}) => custodyAction(market, (client, marketId) =>
  custody.recordControl(client, {
    actorId: actor.id, marketId, depositRef, controlledKmf: body.controlled_kmf, reason: body.reason, operationKey: recovery.key, expectedActor: recovery.actor,
  }), recovery.key != null);

const reverseReceipt = (depositRef, body = {}, market, actor = {}, recovery = {}) => custodyAction(market, (client, marketId) =>
  custody.reverseReceipt(client, {
    actorId: actor.id, marketId, depositRef, receiptId: body.receipt_id, amountKmf: body.amount_kmf, reason: body.reason,
    operationKey: recovery.key, expectedActor: recovery.actor,
  }), recovery.key != null);

const decideLoss = (body = {}, market, actor = {}, recovery = {}) => custodyAction(market, (client, marketId) =>
  custody.decideLoss(client, {
    actorId: actor.id, marketId, holderId: body.holder_id, amountKmf: body.amount_kmf, reason: body.reason, depositRef: body.deposit_ref,
    operationKey: recovery.key, expectedActor: recovery.actor,
  }), recovery.key != null);

const reverseLoss = (lossId, body = {}, market, actor = {}, recovery = {}) => custodyAction(market, (client, marketId) =>
  custody.reverseLoss(client, {
    actorId: actor.id, marketId, lossId, amountKmf: body.amount_kmf, reason: body.reason,
    operationKey: recovery.key, expectedActor: recovery.actor,
  }), recovery.key != null);

async function reviewDeposit({ reference, market, actor, target, mutate, auditAction, afterNote }) {
  const resolved = requireMarket(market);
  try {
    return await withDepositTransaction(async client => {
      const deposit = await resolveDeposit(reference, resolved.id, client, { lock: true });
      assertReviewable(deposit, target, actor);
      const updated = await mutate(client, deposit);
      await audit(client, {
        actorUserId: actor.id,
        marketId: resolved.id,
        capability: 'finance.act',
        action: auditAction,
        before: { deposit_ref: deposit.deposit_ref, status: deposit.status, amount_kmf: deposit.amount_kmf, previous_notes: deposit.notes || null },
        after: { deposit_ref: deposit.deposit_ref, status: target, note: afterNote || null },
      });
      return { deposit_ref: updated.deposit_ref, status: updated.status, verified_at: updated.verified_at };
    });
  } catch (err) {
    if (err instanceof deposits.CashDepositError) {
      throw new FinanceAccountingWorkspaceError(err.code, err.message, err.status);
    }
    throw err;
  }
}

async function verifyDeposit(reference, body, market, actor = {}) {
  const notes = body && body.notes;
  return reviewDeposit({
    reference, market, actor, target: 'verified', auditAction: 'CASH_DEPOSIT_VERIFIED', afterNote: notes,
    mutate: (client, deposit) => deposits.verifyDeposit({ depositId: deposit.id, verifierId: actor.id, notes, dbClient: client }),
  });
}

async function disputeDeposit(reference, body, market, actor = {}) {
  const reason = body && body.reason;
  return reviewDeposit({
    reference, market, actor, target: 'disputed', auditAction: 'CASH_DEPOSIT_DISPUTED', afterNote: reason,
    mutate: (client, deposit) => deposits.disputeDeposit({ depositId: deposit.id, verifierId: actor.id, reason, dbClient: client }),
  });
}

module.exports = {
  FinanceAccountingWorkspaceError,
  normalizeFilters,
  buildWorkspace,
  resolveActorRelaisInMarket,
  resolveDeposit,
  createDeposit,
  receiveTransfer,
  controlFinal,
  reverseReceipt,
  decideLoss,
  reverseLoss,
  verifyDeposit,
  disputeDeposit,
};
