/**
 * @komerce-arch
 * @role          canonical-finance-accounting-workspace-service
 * @domain        admin-dashboard
 * @layer         service
 * @criticality   high
 * @inputs        server_resolved_market, authenticated_actor, accounting_filters, deposit_business_reference
 * @outputs       market_scoped_accounting_projection, delegated_cash_deposit_mutations
 * @depends       db, services/cash-deposit-service.js, services/cash-custody-service.js, services/cash-native-amounts.js, services/market-delegation-service.js
 * @used-by       routes/admin-finance-accounting-workspace.js
 * @db-read       orders, cash_collections, cash_deposits, cash_custody_movements, users, relais, invoices, market_delegation_audit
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
const nativeAmounts = require('./cash-native-amounts');
const { isSolo } = require('./market-team-mode-service');
const { audit } = require('./market-delegation-service');
const closure = require('./cash-operation-closure');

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

async function queryCollections(marketId, filters, relayId = null) {
  const { rows } = await db.query(`
    SELECT o.reference AS order_ref,
           cc.amount_kmf,
           CASE WHEN cc.amount_kmf = o.total_kmf THEN o.display_total_amount END AS native_amount,
           o.display_currency AS native_currency,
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
       ${relayId?'AND cc.relais_id = $4 AND o.relais_id = $4':''}
     ORDER BY cc.confirmed_at DESC
     LIMIT 100
  `, [marketId, filters.from, filters.to, ...(relayId?[relayId]:[])]);
  return rows;
}

async function queryDeposits(marketId, actorId = null) {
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
       ${actorId?'AND cd.agent_id = $2 AND (cd.market_id IS NULL OR cd.market_id = $1)':''}
     ORDER BY CASE cd.status WHEN 'pending' THEN 0 WHEN 'disputed' THEN 1 ELSE 2 END,
              cd.deposited_at DESC
     LIMIT 200
  `, [marketId, ...(actorId?[actorId]:[])]);
  return rows;
}

async function queryUncollected(marketId, filters, relayId = null) {
  const { rows } = await db.query(`
    SELECT o.reference AS order_ref,
           o.total_kmf,
           o.display_total_amount AS native_amount,
           o.display_currency AS native_currency,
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
       ${relayId?'AND o.relais_id = $3':''}
     ORDER BY o.created_at ASC
     LIMIT 100
  `, [marketId, filters.hours, ...(relayId?[relayId]:[])]);
  return rows;
}

async function queryInvoices(marketId, relayId = null) {
  const { rows } = await db.query(`
    SELECT i.invoice_number,
           o.reference AS order_ref,
           i.total_kmf,
           i.total_eur,
           COALESCE(i.payment_currency, o.display_currency) AS native_currency,
           CASE WHEN i.payment_currency IS NOT NULL THEN i.payment_total_amount ELSE o.display_total_amount END AS native_amount,
           i.payment_mode,
           i.payment_status,
           i.created_at,
           i.pdf_generated_at
      FROM invoices i
      JOIN orders o ON o.id = i.order_id
     WHERE o.market_id = $1
       ${relayId?"AND o.relais_id = $2 AND o.payment_mode = 'cash_relais'":''}
     ORDER BY i.created_at DESC
     LIMIT 100
  `, [marketId, ...(relayId?[relayId]:[])]);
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

/**
 * Ajoute à la projection les montants en devise du marché (`*_local`), à côté du grand livre KMF inchangé.
 * Priorité au fait natif ; `local_currency` absent = devise non projetable, l'écran garde alors le KMF annoncé comme tel.
 */
async function withLocalAmounts(workspace, market, filters, { relayId = null, actorId = null } = {}) {
  const currency = market.currency;
  if (nativeAmounts.isLedger(currency)) return { ...workspace, local_currency: nativeAmounts.LEDGER };
  const scope = { marketId: market.id, currency, from: filters.from, to: filters.to };
  const [totals, ledger, awaiting] = await Promise.all([
    nativeAmounts.orderTotals(db, { ...scope, relayId }),
    nativeAmounts.ledger(db, { ...scope, holderId: actorId }),
    nativeAmounts.awaitingReply(db, { ...scope, holderId: actorId }),
  ]);
  if (!totals || !ledger || awaiting == null) return { ...workspace, local_currency: null };
  // Une seule lecture de parité pour tous les montants sans fait natif.
  const pending = [], write = [];
  const local = (row, field, nativeValue, kmf) => {
    if (nativeValue != null) row[field] = Number(nativeValue);
    else if (kmf == null) row[field] = null;
    else { pending.push(kmf); write.push(value => { row[field] = value; }); }
  };
  const same = (code, value) => (code === currency ? value : null);
  const collections = workspace.collections.map(row => ({ ...row }));
  const uncollected = workspace.uncollected.map(row => ({ ...row }));
  const deposits = workspace.deposits.map(row => ({ ...row }));
  const holders = workspace.custody.holders.map(row => ({ ...row, balance_local: ledger.holders.get(String(row.holder_id)) ?? null }));
  const transfers = workspace.custody.transfers.map(row => ({ ...row }));
  const invoices = (workspace.invoices || []).map(row => ({ ...row }));
  for (const row of invoices) local(row, 'total_local', same(row.native_currency, row.native_amount), row.total_kmf);
  const recipients = (workspace.custody.recipients || []).map(row => ({ ...row }));
  const limits = { ...workspace.custody.limits };
  for (const row of collections) local(row, 'amount_local', same(row.native_currency, row.native_amount), row.amount_kmf);
  for (const row of uncollected) local(row, 'total_local', same(row.native_currency, row.native_amount), row.total_kmf);
  for (const row of deposits) local(row, 'amount_local', null, row.amount_kmf);
  for (const row of holders) local(row, 'ceiling_local', null, row.ceiling_kmf);
  for (const row of recipients) local(row, 'holding_limit_local', null, row.holding_limit_kmf);
  local(limits, 'max_holding_local', null, limits.max_holding_kmf);
  for (const row of transfers) {
    const received = Number(row.received_net_kmf), declared = same(row.declared_currency, row.declared_amount);
    // Net intact depuis la réception : le montant reçu fait foi. Après une contre-écriture partielle, projection.
    const intact = row.received_amount != null && (Number(row.received_amount) === Number(row.declared_amount)
      ? received === row.amount_kmf : Math.abs(received - Number(row.received_amount) * Number(row.fx_rate_to_kmf)) < 0.01);
    local(row, 'amount_local', declared, row.amount_kmf);
    local(row, 'received_net_local', intact ? same(row.declared_currency, row.received_amount) : null, row.received_net_kmf);
    local(row, 'controlled_net_local', intact && row.controlled_net_kmf === row.received_net_kmf ? same(row.declared_currency, row.received_amount) : null, row.controlled_net_kmf);
  }
  const projected = pending.length ? await nativeAmounts.project(pending, currency) : [];
  if (!projected) return { ...workspace, local_currency: null };
  write.forEach((apply, index) => apply(projected[index]));
  for (const row of transfers) row.discrepancy_local = row.received_net_local == null ? null : row.amount_local - row.received_net_local;
  const sum = (rows, field) => rows.reduce((total, row) => total + Number(row[field] || 0), 0);
  const held = [...ledger.holders.values()].reduce((total, value) => total + value, 0);
  const flow = source => (workspace.scope.relay_scoped ? null : Math.abs(ledger.flows[source] || 0));
  const closed = flow('FINAL_CLOSURE'), lost = flow('LOSS');
  return {
    ...workspace, local_currency: currency, collections, uncollected, deposits,
    summary: { ...workspace.summary, expected_local: totals.expected, collected_local: totals.collected, held_local: held, closed_local: closed, uncollected_local: sum(uncollected, 'total_local') },
    reconciliation: { ...workspace.reconciliation, expected_local: totals.expected, collected_local: totals.collected, gap_collection_local: totals.expected - totals.collected,
      held_local: held, awaiting_reply_local: awaiting, transferred_local: flow('TRANSFER_OUT'), closed_local: closed, lost_local: lost,
      gap_closure_local: closed == null ? null : totals.collected - closed - lost },
    invoices, custody: { ...workspace.custody, limits, recipients, holders, transfers },
  };
}

// Relay cash orders/collections belong to the relay; custody belongs to the
// authenticated holder. Never combine these different perimeters into a
// market closure or infer a closure from a transfer out.
async function buildRelayWorkspace(market, filters, binding){
  const actorId=binding?.user_id,relayId=binding?.relais_id;
  if(!actorId||!relayId)throw new FinanceAccountingWorkspaceError('relay_scope_required','Rattachement serveur du relais requis.',403);
  const mid=market.id;
  const [expectedResult,collectedResult,collections,depositRows,uncollected,invoices,snapshot,holders,transfers,legacy,held,awaitingResult]=await Promise.all([
    db.query(`SELECT COALESCE(SUM(o.total_kmf),0)::numeric AS expected_kmf,COUNT(*)::int AS expected_count
       FROM orders o JOIN relais r ON r.id=o.relais_id AND r.market_id=$1
      WHERE o.market_id=$1 AND o.relais_id=$4 AND o.payment_mode='cash_relais'
        AND o.status IN ('available','collected') AND o.created_at::date BETWEEN $2 AND $3`,[mid,filters.from,filters.to,relayId]),
    db.query(`SELECT COALESCE(SUM(cc.amount_kmf),0)::numeric AS collected_kmf,COUNT(*)::int AS collection_count
       FROM cash_collections cc JOIN orders o ON o.id=cc.order_id
       JOIN relais r ON r.id=cc.relais_id AND r.market_id=$1
      WHERE o.market_id=$1 AND cc.relais_id=$4 AND o.relais_id=$4 AND cc.confirmed_at::date BETWEEN $2 AND $3`,[mid,filters.from,filters.to,relayId]),
    queryCollections(mid,filters,relayId),queryDeposits(mid,actorId),queryUncollected(mid,filters,relayId),queryInvoices(mid,relayId),
    custody.snapshot(db,mid),custody.holdings(db,mid,null,actorId),custody.transferRows(db,mid,200,actorId),custody.legacyToRegularize(db,mid,actorId),
    custody.holdingOf(db,actorId,mid),
    db.query(`SELECT COALESCE(SUM(d.amount_kmf),0)::numeric AS awaiting_kmf FROM cash_deposits d
      WHERE d.market_id=$1 AND d.agent_id=$2 AND d.movement_kind<>'LEGACY' AND d.status='pending'`,[mid,actorId]),
  ]);
  const expected=expectedResult.rows[0]||{},collected=collectedResult.rows[0]||{};
  const expectedKmf=Number(expected.expected_kmf||0),collectedKmf=Number(collected.collected_kmf||0);
  const reconciliation={period:{from:filters.from,to:filters.to},expected_kmf:expectedKmf,expected_count:Number(expected.expected_count||0),
    collected_kmf:collectedKmf,collection_count:Number(collected.collection_count||0),gap_collection_kmf:expectedKmf-collectedKmf,
    held_kmf:held,awaiting_reply_kmf:Number(awaitingResult.rows[0]?.awaiting_kmf||0),
    transferred_kmf:null,closed_kmf:null,lost_kmf:null,gap_closure_kmf:null};
  return withLocalAmounts({
    scope:{...publicMarket(market),name:binding.relais_name||market.code,relay_scoped:true},filters,
    summary:{expected_kmf:expectedKmf,collected_kmf:collectedKmf,held_kmf:held,closed_kmf:null,
      transfers_to_act:transfers.filter(r=>['DECLARED','AWAITING_PROOF','TO_CONTROL'].includes(r.state)).length,
      holders_over_ceiling:holders.filter(r=>r.over_ceiling).length,holders_overdue:holders.filter(r=>r.overdue).length,
      legacy_to_regularize:legacy.length,legacy_to_regularize_kmf:legacy.reduce((n,r)=>n+r.remaining_kmf,0),
      pending_deposits:depositRows.filter(r=>r.status==='pending').length,disputed_deposits:depositRows.filter(r=>r.status==='disputed').length,
      uncollected_orders:uncollected.length,uncollected_kmf:uncollected.reduce((n,r)=>n+Number(r.total_kmf||0),0),invoices:invoices.length},
    reconciliation,deposits:depositRows,uncollected,collections,invoices,
    custody:{limits:snapshot.limits,solo:await isSolo(db,mid),
      // Only the authorised handoff directory is shared, not other holders' balances or internal destination metadata.
      recipients:snapshot.recipients.map(({user_id,full_name,role,holding_limit_kmf})=>({user_id,full_name,role,holding_limit_kmf})),
      destinations:snapshot.destinations.filter(d=>d.status==='ACTIVE').map(({id,kind,label,currency,status})=>({id,kind,label,currency,status})),
      holders,transfers,legacy_to_regularize:legacy},
  }, market, filters, { relayId, actorId });
}

async function buildWorkspace({ market, from, to, hours, relayActorId } = {}) {
  const resolved = requireMarket(market);
  const filters = normalizeFilters({ from, to, hours });
  if(relayActorId!==undefined)return buildRelayWorkspace(resolved,filters,await resolveActorRelaisInMarket(relayActorId,resolved.id));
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
  return withLocalAmounts({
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
    custody: { ...custodySnapshot, solo: await isSolo(db, resolved.id), holders, transfers, legacy_to_regularize: legacy },
  }, resolved, filters);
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
function recoveryFields(recovery) {
  return recovery.key===undefined&&recovery.actor===undefined?{}:{operationKey:recovery.key,expectedActor:recovery.actor};
}
async function createDeposit(payload, market, actor = {}, recovery = {}) {
  const resolved = requireMarket(market);
  if (actor.role === 'agent_relais') await resolveActorRelaisInMarket(actor.id, resolved.id);
  try {
    const deposit = await deposits.createDeposit({ agentId: actor.id, marketId: resolved.id, payload, ...recoveryFields(recovery) });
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
    proofRef: body.proof_ref, proofUrl: body.proof_url, reason: body.reason, ...recoveryFields(recovery),
  }), recovery.key != null);

const controlFinal = (depositRef, body = {}, market, actor = {}, recovery = {}) => custodyAction(market, (client, marketId) =>
  custody.recordControl(client, {
    actorId: actor.id, marketId, depositRef, controlledKmf: body.controlled_kmf, reason: body.reason, ...recoveryFields(recovery),
  }), recovery.key != null);

const reverseReceipt = (depositRef, body = {}, market, actor = {}, recovery = {}) => custodyAction(market, (client, marketId) =>
  custody.reverseReceipt(client, {
    actorId: actor.id, marketId, depositRef, receiptId: body.receipt_id, amountKmf: body.amount_kmf, reason: body.reason,
    ...recoveryFields(recovery),
  }), recovery.key != null);

const decideLoss = (body = {}, market, actor = {}, recovery = {}) => custodyAction(market, (client, marketId) =>
  custody.decideLoss(client, {
    actorId: actor.id, marketId, holderId: body.holder_id, amountKmf: body.amount_kmf, reason: body.reason, depositRef: body.deposit_ref,
    ...recoveryFields(recovery),
  }), recovery.key != null);

const reverseLoss = (lossId, body = {}, market, actor = {}, recovery = {}) => custodyAction(market, (client, marketId) =>
  custody.reverseLoss(client, {
    actorId: actor.id, marketId, lossId, amountKmf: body.amount_kmf, reason: body.reason,
    ...recoveryFields(recovery),
  }), recovery.key != null);

// La revue historique est un événement d'audit, pas le statut courant du
// dépôt : une contestation peut être suivie d'une vérification légale.
async function reviewOperationProof(executor,{marketId,actorId,operationKey,expected=null}){
  if(!marketId||!actorId||typeof operationKey!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(operationKey))throw new FinanceAccountingWorkspaceError('deposit_review_key_invalid','Clé, acteur et marché requis.',400);
  const {rows}=await executor.query(
    `SELECT a.payload_after->'review_request' AS request,
      a.payload_after->'review_result' AS result,
      (a.payload_after->'review_request'=$4::jsonb) AS same_request,
      (a.actor_user_id=$2::uuid AND a.market_id=$3::uuid AND a.action IN ('CASH_DEPOSIT_VERIFIED','CASH_DEPOSIT_DISPUTED')) AS same_scope,
      a.action, a.payload_after->>'deposit_ref' AS audited_ref, a.payload_after->>'status' AS audited_status,
      a.payload_before->>'status' AS previous_status, a.payload_after->>'note' AS audited_note,
      d.deposit_ref, d.agent_id, d.movement_kind, r.market_id AS current_market
      FROM market_delegation_audit a
      LEFT JOIN cash_deposits d ON d.id::text=a.payload_after->>'review_deposit_id'
      LEFT JOIN users u ON u.id=d.agent_id
      LEFT JOIN relais r ON r.id=u.relais_id
      WHERE a.payload_after->>'review_operation_key'=$1 LIMIT 2`,[operationKey,actorId,marketId,expected===null?null:JSON.stringify(expected)]);
  if(!rows.length)return null;
  const r=rows[0],q=r.request,p=r.result;
  if(rows.length!==1||r.same_scope!==true||(expected!==null&&r.same_request!==true)||
     !q||!p||q.actor!==actorId||q.market!==marketId||r.current_market!==marketId||
     !r.agent_id||r.agent_id===actorId||r.movement_kind!=='LEGACY'||
     q.deposit_ref!==r.deposit_ref||r.audited_ref!==q.deposit_ref||p.deposit_ref!==q.deposit_ref||
     r.audited_status!==q.target||p.status!==q.target||r.audited_note!==q.note||
     !(DEPOSIT_REVIEW_TRANSITIONS[r.previous_status]||[]).includes(q.target)||
     r.action!==(q.target==='verified'?'CASH_DEPOSIT_VERIFIED':'CASH_DEPOSIT_DISPUTED')||
     typeof p.verified_at!=='string'||!Number.isFinite(Date.parse(p.verified_at))){
    throw new FinanceAccountingWorkspaceError('deposit_review_operation_conflict','Clé ou preuve de revue incohérente.',409);
  }
  return {request:q,result:p};
}

async function reviewDeposit({ reference, market, actor, target, mutate, auditAction, afterNote, recovery={} }) {
  const resolved = requireMarket(market);
  const keyed=recovery.key!=null;
  if(recovery.actor!=null&&recovery.actor!==actor.id)throw new FinanceAccountingWorkspaceError('deposit_review_actor_changed','Acteur modifié depuis la préparation.',409);
  const ref=String(reference||'').trim().toUpperCase();
  if(keyed&&(!actor.id||recovery.actor!==actor.id||typeof recovery.key!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(recovery.key)||
    !/^KDP-\d{6,}$/.test(ref)||(afterNote!=null&&typeof afterNote!=='string')||
    (target==='disputed'&&!(afterNote||'').trim())))throw new FinanceAccountingWorkspaceError('deposit_review_key_invalid','Clé ou contenu de revue invalide.',400);
  const exact={actor:actor.id,market:resolved.id,deposit_ref:ref,target,note:afterNote||null};
  try {
    return await withDepositTransaction(async client => {
      if(keyed){
        await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',['cash-deposit-review:'+recovery.key]);
        const prior=await reviewOperationProof(client,{marketId:resolved.id,actorId:actor.id,operationKey:recovery.key,expected:exact});
        if(prior)return prior.result;
        await closure.assertOpen(client,'cash-deposit-review',recovery.key,actor.id,resolved.id);
      }
      const deposit = await resolveDeposit(reference, resolved.id, client, { lock: true });
      assertReviewable(deposit, target, actor);
      const updated = await mutate(client, deposit);
      const result={ deposit_ref: updated.deposit_ref, status: updated.status, verified_at: updated.verified_at };
      const evidence=keyed?{review_operation_key:recovery.key,review_request:exact,review_result:{...result,verified_at:new Date(result.verified_at).toISOString()},review_deposit_id:deposit.id}:{};
      await audit(client, {
        actorUserId: actor.id,
        marketId: resolved.id,
        capability: 'finance.act',
        action: auditAction,
        before: { deposit_ref: deposit.deposit_ref, status: deposit.status, amount_kmf: deposit.amount_kmf, previous_notes: deposit.notes || null },
        after: { deposit_ref: deposit.deposit_ref, status: target, note: afterNote || null, ...evidence },
      });
      return keyed?evidence.review_result:result;
    });
  } catch (err) {
    if (err instanceof deposits.CashDepositError) {
      throw new FinanceAccountingWorkspaceError(err.code, err.message, err.status);
    }
    throw err;
  }
}

async function verifyDeposit(reference, body, market, actor = {}, recovery = {}) {
  const notes = body && body.notes;
  return reviewDeposit({
    reference, market, actor, target: 'verified', auditAction: 'CASH_DEPOSIT_VERIFIED', afterNote: notes, recovery,
    mutate: (client, deposit) => deposits.verifyDeposit({ depositId: deposit.id, verifierId: actor.id, notes, dbClient: client }),
  });
}

async function disputeDeposit(reference, body, market, actor = {}, recovery = {}) {
  const reason = body && body.reason;
  return reviewDeposit({
    reference, market, actor, target: 'disputed', auditAction: 'CASH_DEPOSIT_DISPUTED', afterNote: reason, recovery,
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
  reviewOperationProof,
  verifyDeposit,
  disputeDeposit,
};
