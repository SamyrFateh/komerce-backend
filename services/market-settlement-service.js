/**
 * @komerce-arch
 * @role          market-settlement-lifecycle-owner
 * @domain        settlement
 * @layer         service
 * @criticality   high
 * @inputs        central attestation, assignment-scoped request/receipt, central payment attestation
 * @outputs       immutable settlement snapshots and append-only lifecycle events
 * @depends       none
 * @depends-note  db executor supplied by caller
 * @used-by       routes/admin-market-settlement.js, services/market-delegation-settlement-service.js
 * @db-read       markets, market_operating_assignments, market_settlements, market_settlement_events, finance_operation_closures
 * @db-write      market_settlements, market_settlement_events, finance_operation_closures
 * @db-txn        caller-owned
 * @doctrine      ready_is_central_attestation_not_formula, monetary_snapshot_immutable, strict_ready_requested_paid_received_machine
 * @impact-areas  finance, market-delegation, settlement
 * @version       2026-09
 */
'use strict';

class MarketSettlementError extends Error {
  constructor(code, message, status = 400) {
    super(message || code);
    this.name = 'MarketSettlementError';
    this.code = code;
    this.status = status;
  }
}

function requireExecutor(executor) {
  if (!executor || typeof executor.query !== 'function') {
    throw new TypeError('market-settlement-service: executor.query requis');
  }
  return executor;
}

function normalizeAmount(value) {
  const text = String(value == null ? '' : value).trim();
  if (!/^\d{1,18}(?:\.\d{1,6})?$/.test(text) || !/[1-9]/.test(text.replace('.', ''))) {
    throw new MarketSettlementError('SETTLEMENT_AMOUNT_INVALID', 'Montant de settlement invalide.', 400);
  }
  return text;
}

function optionalText(value, max = 1000) {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (text.length > max) throw new MarketSettlementError('SETTLEMENT_TEXT_TOO_LONG', 'Texte de settlement trop long.', 400);
  return text;
}

function optionalDate(value) {
  if (value == null || value === '') return null;
  const text = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw new MarketSettlementError('SETTLEMENT_DATE_INVALID', 'Date de settlement invalide.', 400);
  }
  return text;
}

function publicSettlement(row) {
  if (!row) return null;
  return {
    id: row.id,
    market_id: row.market_id,
    assignment_id: row.assignment_id,
    amount: row.amount == null ? null : String(row.amount),
    currency: row.currency,
    source: row.source,
    source_reference: row.source_reference || null,
    period_start: row.period_start || null,
    period_end: row.period_end || null,
    attestation_note: row.attestation_note || null,
    status: row.status,
    attested_by: row.attested_by || null,
    requested_by: row.requested_by || null,
    requested_at: row.requested_at || null,
    paid_by: row.paid_by || null,
    paid_at: row.paid_at || null,
    payment_reference: row.payment_reference || null,
    received_by: row.received_by || null,
    received_at: row.received_at || null,
    receipt_note: row.receipt_note || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

async function appendEvent(db, { settlementId, actorUserId = null, eventType, payload = null, correlationId = null }) {
  await db.query(
    `INSERT INTO market_settlement_events
       (settlement_id, actor_user_id, event_type, payload, correlation_id)
     VALUES ($1::uuid,$2::uuid,$3,$4::jsonb,$5)`,
    [settlementId, actorUserId, eventType, payload == null ? null : JSON.stringify(payload), correlationId]
  );
}

// Read only the original event, scoped by current server authority, actor and key.
async function readOperationProof(executor,{marketId,assignmentId=null,actorUserId,action,operationKey}){
  const db=requireExecutor(executor), key=readyKey(operationKey);
  const fields={READY:'attested_by',REQUESTED:'requested_by',PAID:'paid_by',RECEIVED:'received_by'};
  if(!key||!Object.hasOwn(fields,action)||!marketId||!actorUserId)
    throw new MarketSettlementError('SETTLEMENT_PROOF_INVALID','Preuve de règlement invalide.',400);
  const event=action==='READY'?'READY_ATTESTED':action;
  const {rows}=await db.query(
    'SELECT s.*, e.payload->(CASE WHEN $4 = \'READY_ATTESTED\' THEN \'ready_request\' ELSE \'transition_request\' END) AS operation_request '+
    'FROM market_settlement_events e JOIN market_settlements s ON s.id=e.settlement_id '+
    'WHERE s.market_id=$1::uuid AND e.actor_user_id=$2::uuid AND ($3::uuid IS NULL OR s.assignment_id=$3::uuid) '+
    'AND e.event_type=$4 AND e.payload->>(CASE WHEN $4 = \'READY_ATTESTED\' THEN \'ready_idempotency_key\' ELSE \'transition_idempotency_key\' END)=$5 LIMIT 2',
    [marketId,actorUserId,assignmentId,event,key]);
  if(!rows.length)return null;
  const row=rows[0],request=row.operation_request;
  if(rows.length!==1||!request||request.actor!==actorUserId||request.market!==marketId||
     request.assignment!==row.assignment_id||row.market_id!==marketId||row[fields[action]]!==actorUserId||
     (assignmentId!==null&&row.assignment_id!==assignmentId)||
     (action==='READY'?request.currency!==row.currency:request.action!==action||request.settlement!==row.id))
    throw new MarketSettlementError('SETTLEMENT_PROOF_CONFLICT','Preuve de règlement incohérente.',409);
  return {operation_key:key,action,request,settlement:publicSettlement(row)};
}

async function listForAssignment(executor, { marketId, assignmentId }) {
  const db = requireExecutor(executor);
  const { rows } = await db.query(
    `SELECT *
       FROM market_settlements
      WHERE market_id=$1::uuid
        AND assignment_id=$2::uuid
      ORDER BY created_at DESC`,
    [marketId, assignmentId]
  );
  return rows.map(publicSettlement);
}

async function resolveActiveAssignmentSnapshot(db, { marketId, assignmentId }) {
  const { rows } = await db.query(
    `SELECT m.id AS market_id, m.code AS market_code, m.currency,
            a.id AS assignment_id, a.status AS assignment_status
       FROM markets m
       JOIN market_operating_assignments a ON a.market_id = m.id
      WHERE m.id=$1::uuid
        AND a.id=$2::uuid
        AND m.is_active=TRUE
        AND a.status='ACTIVE'
      LIMIT 1`,
    [marketId, assignmentId]
  );
  if (!rows[0]) {
    throw new MarketSettlementError('SETTLEMENT_ACTIVE_ASSIGNMENT_REQUIRED', 'Assignment marché actif requis.', 409);
  }
  return rows[0];
}

// Précondition de reprise uniquement : ne confère aucun droit, ne sélectionne aucun marché.
function assertExpectedContext(expectedContext, actorUserId, assignmentId) {
  if (expectedContext == null) return;
  if (typeof expectedContext !== 'string' || expectedContext !== String(actorUserId) + ':' + String(assignmentId)) {
    throw new MarketSettlementError('SETTLEMENT_CONTEXT_CHANGED', 'Acteur ou affectation modifié depuis la préparation du geste.', 409);
  }
}

// Le journal append-only est la preuve de création, distincte du correlationId de traçage.
function readyKey(value) {
  if (value === undefined || value === null) return null; // compatibilité historique
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{15,127}$/.test(value)) {
    throw new MarketSettlementError('SETTLEMENT_IDEMPOTENCY_KEY_INVALID', 'Clé de reprise invalide.', 400);
  }
  return value;
}


function operationNamespace(action){return action==='READY'?'market-settlement-ready':'market-settlement-transition';}
async function assertOperationOpen(db,namespace,key){
  const {rows}=await db.query('SELECT operation_key FROM finance_operation_closures WHERE namespace=$1 AND operation_key=$2',[namespace,key]);
  if(rows.length)throw new MarketSettlementError('SETTLEMENT_OPERATION_CLOSED','Cette clé a été définitivement clôturée sans écriture de règlement.',409);
}
function closureRequest(action,body,actor,market,assignment,currency){
  const fail=()=>{throw new MarketSettlementError('SETTLEMENT_CLOSURE_INVALID','Préparation de clôture invalide.',400);};
  if(!body||Object.keys(body).sort().join(',')!=='acknowledgement,content,currency,settlement_id'||
     body.acknowledgement!=='EXTERNAL_ACTION_RECONCILED'||body.currency!==currency||
     !body.content||typeof body.content!=='object'||Array.isArray(body.content))return fail();
  const c=body.content,k=Object.keys(c).sort().join(',');
  if(action==='READY'){
    if(body.settlement_id!==null||k!=='amount,attestation_note,period_end,period_start,source_reference')return fail();
    const start=optionalDate(c.period_start),end=optionalDate(c.period_end);
    if(start&&end&&end<start)return fail();
    return {actor,market,assignment,currency,amount:normalizeAmount(c.amount),source_reference:optionalText(c.source_reference,200),period_start:start,period_end:end,attestation_note:optionalText(c.attestation_note,2000)};
  }
  if(!['REQUESTED','PAID','RECEIVED'].includes(action)||typeof body.settlement_id!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.settlement_id))return fail();
  if(action==='REQUESTED'&&k!==''||action==='PAID'&&(k!=='payment_reference'||!optionalText(c.payment_reference,200))||action==='RECEIVED'&&k!=='receipt_note')return fail();
  return {action,actor,market,assignment,settlement:body.settlement_id,content:action==='REQUESTED'?{}:action==='PAID'?{payment_reference:optionalText(c.payment_reference,200)}:{receipt_note:optionalText(c.receipt_note,2000)}};
}
// Caller uses READ COMMITTED and the current authority of the original action.
// Never lock a settlement row here: transition writers take row THEN key.
async function closeOperation(executor,{marketId,assignmentId,actorUserId,action,operationKey,expectedContext,body}){
  const db=requireExecutor(executor),key=readyKey(operationKey);
  if(!key||!actorUserId||!expectedContext||!['READY','REQUESTED','PAID','RECEIVED'].includes(action))
    throw new MarketSettlementError('SETTLEMENT_CLOSURE_INVALID','Clé et contexte de clôture requis.',400);
  assertExpectedContext(expectedContext,actorUserId,assignmentId);
  const snapshot=await resolveActiveAssignmentSnapshot(db,{marketId,assignmentId});
  const request=closureRequest(action,body,String(actorUserId),String(marketId),String(assignmentId),snapshot.currency);
  const namespace=operationNamespace(action);
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',[namespace+':'+key]);
  // Check all events with this key, not only the caller's scope: no conflicting key can be closed.
  const prior=await db.query("SELECT 1 FROM market_settlement_events WHERE payload->>($1::text)=$2 LIMIT 1",[action==='READY'?'ready_idempotency_key':'transition_idempotency_key',key]);
  if(prior.rows.length)throw new MarketSettlementError('SETTLEMENT_OPERATION_HAS_FACT','Un fait existe pour cette clé. Relire sa preuve ; aucune clôture effectuée.',409);
  const existing=await db.query('SELECT *, request=$3::jsonb AS same_request FROM finance_operation_closures WHERE namespace=$1 AND operation_key=$2',[namespace,key,JSON.stringify(request)]);
  let terminal=existing.rows[0];
  if(terminal){
    if(terminal.same_request!==true||terminal.actor_id!==actorUserId||terminal.market_id!==marketId||terminal.assignment_id!==assignmentId||terminal.action!==action)
      throw new MarketSettlementError('SETTLEMENT_IDEMPOTENCY_CONFLICT','Clé déjà clôturée dans un autre contexte.',409);
  }else{
    if(action!=='READY'){
      const target=await db.query('SELECT id FROM market_settlements WHERE id=$1::uuid AND market_id=$2::uuid AND assignment_id=$3::uuid AND currency=$4',[request.settlement,marketId,assignmentId,snapshot.currency]);
      if(target.rows.length!==1)throw new MarketSettlementError('SETTLEMENT_NOT_FOUND','Règlement introuvable dans cette affectation.',404);
    }
    const inserted=await db.query('INSERT INTO finance_operation_closures (namespace,operation_key,actor_id,market_id,assignment_id,action,request) VALUES ($1,$2,$3::uuid,$4::uuid,$5::uuid,$6,$7::jsonb) RETURNING *',[namespace,key,actorUserId,marketId,assignmentId,action,JSON.stringify(request)]);
    terminal=inserted.rows[0];
  }
  return {status:'CLOSED_NOT_EXECUTED',operation_key:terminal.operation_key,actor_id:terminal.actor_id,market_id:terminal.market_id,assignment_id:terminal.assignment_id,action:terminal.action,request:terminal.request,closed_at:terminal.closed_at};
}

// Appelé dans la transaction READ COMMITTED du writer. Le verrou sérialise
// également deux appels utilisant la même clé sous des acteurs différents.
async function findReadyReplay(db, key, request) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['market-settlement-ready:' + key]);
  const { rows } = await db.query(
    `SELECT s.*, (e.payload->'ready_request' = $2::jsonb) AS same_request
       FROM market_settlement_events e
       JOIN market_settlements s ON s.id = e.settlement_id
      WHERE e.event_type = 'READY_ATTESTED'
        AND e.payload->>'ready_idempotency_key' = $1
      LIMIT 2`,
    [key, JSON.stringify(request)]
  );
  if (!rows.length) {
    await assertOperationOpen(db,'market-settlement-ready',key);
    return null;
  }
  if (rows.length !== 1 || rows[0].same_request !== true) {
    throw new MarketSettlementError('SETTLEMENT_IDEMPOTENCY_CONFLICT', 'Clé de reprise déjà utilisée pour une autre opération.', 409);
  }
  return publicSettlement(rows[0]);
}

async function createReadySettlement(executor, {
  marketId,
  assignmentId,
  amount,
  sourceReference = null,
  periodStart = null,
  periodEnd = null,
  attestationNote = null,
  actorUserId,
  correlationId = null,
  idempotencyKey = null,
  expectedContext = null,
}) {
  const db = requireExecutor(executor);
  if (!actorUserId) throw new MarketSettlementError('SETTLEMENT_ATTESTOR_REQUIRED', 'Acteur central requis.', 401);
  assertExpectedContext(expectedContext, actorUserId, assignmentId);
  const snapshot = await resolveActiveAssignmentSnapshot(db, { marketId, assignmentId });
  const normalizedAmount = normalizeAmount(amount);
  const start = optionalDate(periodStart);
  const end = optionalDate(periodEnd);
  if (start && end && end < start) {
    throw new MarketSettlementError('SETTLEMENT_PERIOD_INVALID', 'La fin de période doit être postérieure au début.', 400);
  }

  const key = readyKey(idempotencyKey);
  const reference = optionalText(sourceReference, 200);
  const note = optionalText(attestationNote, 2000);
  const request = {
    actor: String(actorUserId), market: String(marketId), assignment: String(assignmentId),
    currency: snapshot.currency, amount: normalizedAmount, source_reference: reference,
    period_start: start, period_end: end, attestation_note: note,
  };
  if (key) {
    const prior = await findReadyReplay(db, key, request);
    if (prior) return prior;
  }

  const { rows } = await db.query(
    `INSERT INTO market_settlements
       (market_id, assignment_id, amount, currency, source, source_reference,
        period_start, period_end, attestation_note, status, attested_by)
     VALUES ($1::uuid,$2::uuid,$3::numeric,$4,'CENTRAL_ATTESTATION',$5,$6::date,$7::date,$8,'READY',$9::uuid)
     RETURNING *`,
    [marketId, assignmentId, normalizedAmount, snapshot.currency,
      reference, start, end, note, actorUserId]
  );
  const settlement = publicSettlement(rows[0]);
  await appendEvent(db, {
    settlementId: settlement.id,
    actorUserId,
    eventType: 'READY_ATTESTED',
    payload: {
      amount: settlement.amount, currency: settlement.currency, source: 'CENTRAL_ATTESTATION',
      ...(key ? { ready_idempotency_key: key, ready_request: request } : {}),
    },
    correlationId,
  });
  return settlement;
}

async function lockForAssignment(db, { settlementId, marketId, assignmentId }) {
  const { rows } = await db.query(
    `SELECT * FROM market_settlements
      WHERE id=$1::uuid AND market_id=$2::uuid AND assignment_id=$3::uuid
      FOR UPDATE`,
    [settlementId, marketId, assignmentId]
  );
  if (!rows[0]) {
    throw new MarketSettlementError('SETTLEMENT_NOT_FOUND', 'Settlement introuvable dans ce Market ID.', 404);
  }
  return rows[0];
}

async function lockById(db, settlementId) {
  const { rows } = await db.query(`SELECT * FROM market_settlements WHERE id=$1::uuid FOR UPDATE`, [settlementId]);
  if (!rows[0]) throw new MarketSettlementError('SETTLEMENT_NOT_FOUND', 'Settlement introuvable.', 404);
  return rows[0];
}

function requireStatus(row, expected) {
  if (row.status !== expected) {
    throw new MarketSettlementError(
      'SETTLEMENT_TRANSITION_INVALID',
      `Transition settlement invalide depuis ${row.status}; statut attendu ${expected}.`,
      409
    );
  }
}

// Le verrou de ligne précède cette recherche. Seule une preuve exacte permet
// de restituer un état déjà avancé ; l'état seul ne constitue jamais une preuve.
async function transitionProof(db, row, actorUserId, action, idempotencyKey, content) {
  const key = readyKey(idempotencyKey);
  if (!key) return { replay: null, evidence: {} };
  const request = {
    action, actor: String(actorUserId), settlement: String(row.id),
    market: String(row.market_id), assignment: String(row.assignment_id), content,
  };
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['market-settlement-transition:' + key]);
  const { rows } = await db.query(
    `SELECT (payload->'transition_request' = $2::jsonb
              AND settlement_id = $3::uuid AND event_type = $4
              AND actor_user_id = $5::uuid) AS same_request
       FROM market_settlement_events
      WHERE payload->>'transition_idempotency_key' = $1 LIMIT 2`,
    [key, JSON.stringify(request), row.id, action, actorUserId]
  );
  if (rows.length) {
    if (rows.length !== 1 || rows[0].same_request !== true) {
      throw new MarketSettlementError('SETTLEMENT_IDEMPOTENCY_CONFLICT', 'Clé de reprise déjà utilisée pour une autre opération.', 409);
    }
    const current = publicSettlement(row);
    return { replay: { before: current, after: current, replayed: true }, evidence: {} };
  }
  await assertOperationOpen(db,'market-settlement-transition',key);
  return { replay: null, evidence: { transition_idempotency_key: key, transition_request: request } };
}

async function requestSettlement(executor, { settlementId, marketId, assignmentId, actorUserId, correlationId = null, idempotencyKey = null, expectedContext = null }) {
  const db = requireExecutor(executor);
  const beforeRow = await lockForAssignment(db, { settlementId, marketId, assignmentId });
  assertExpectedContext(expectedContext, actorUserId, beforeRow.assignment_id);
  const proof = await transitionProof(db, beforeRow, actorUserId, 'REQUESTED', idempotencyKey, {});
  if (proof.replay) return proof.replay;
  requireStatus(beforeRow, 'READY');
  const { rows } = await db.query(
    `UPDATE market_settlements
        SET status='REQUESTED', requested_by=$2::uuid, requested_at=NOW()
      WHERE id=$1::uuid AND status='READY'
      RETURNING *`,
    [settlementId, actorUserId]
  );
  const before = publicSettlement(beforeRow);
  const after = publicSettlement(rows[0]);
  await appendEvent(db, { settlementId, actorUserId, eventType: 'REQUESTED', payload: idempotencyKey ? proof.evidence : null, correlationId });
  return { before, after };
}

/** Dû suffit pour payer : la demande du pays est une relance, pas une condition. */
const requirePayable = row => { if (row.status !== 'READY') requireStatus(row, 'REQUESTED'); };

async function markPaid(executor, { settlementId, actorUserId, paymentReference, correlationId = null, idempotencyKey = null, expectedContext = null }) {
  const db = requireExecutor(executor);
  const beforeRow = await lockById(db, settlementId);
  assertExpectedContext(expectedContext, actorUserId, beforeRow.assignment_id);
  if (idempotencyKey == null) requirePayable(beforeRow);
  const reference = optionalText(paymentReference, 200);
  if (!reference) throw new MarketSettlementError('SETTLEMENT_PAYMENT_REFERENCE_REQUIRED', 'Référence de paiement requise.', 400);
  const proof = await transitionProof(db, beforeRow, actorUserId, 'PAID', idempotencyKey, { payment_reference: reference });
  if (proof.replay) return proof.replay;
  requirePayable(beforeRow);
  // A V43 prepared gesture carries an assignment precondition. Do not write
  // a new PAID fact from a stale list after assignment replacement.
  // Exact historical replay above stays readable; legacy callers retain
  // their existing contract for handling historical liabilities.
  if(expectedContext!=null)await resolveActiveAssignmentSnapshot(db,{
    marketId:beforeRow.market_id,assignmentId:beforeRow.assignment_id,
  });
  const { rows } = await db.query(
    `UPDATE market_settlements
        SET status='PAID', paid_by=$2::uuid, paid_at=NOW(), payment_reference=$3
      WHERE id=$1::uuid AND status IN ('READY','REQUESTED')
      RETURNING *`,
    [settlementId, actorUserId, reference]
  );
  const before = publicSettlement(beforeRow);
  const after = publicSettlement(rows[0]);
  await appendEvent(db, {
    settlementId,
    actorUserId,
    eventType: 'PAID',
    payload: { payment_reference: reference, ...proof.evidence },
    correlationId,
  });
  return { before, after };
}

async function confirmReceived(executor, {
  settlementId,
  marketId,
  assignmentId,
  actorUserId,
  receiptNote = null,
  correlationId = null,
  idempotencyKey = null,
  expectedContext = null,
}) {
  const db = requireExecutor(executor);
  const beforeRow = await lockForAssignment(db, { settlementId, marketId, assignmentId });
  assertExpectedContext(expectedContext, actorUserId, beforeRow.assignment_id);
  if (idempotencyKey == null) requireStatus(beforeRow, 'PAID');
  const note = optionalText(receiptNote, 2000);
  const proof = await transitionProof(db, beforeRow, actorUserId, 'RECEIVED', idempotencyKey, { receipt_note: note });
  if (proof.replay) return proof.replay;
  requireStatus(beforeRow, 'PAID');
  const { rows } = await db.query(
    `UPDATE market_settlements
        SET status='RECEIVED', received_by=$2::uuid, received_at=NOW(), receipt_note=$3
      WHERE id=$1::uuid AND status='PAID'
      RETURNING *`,
    [settlementId, actorUserId, note]
  );
  const before = publicSettlement(beforeRow);
  const after = publicSettlement(rows[0]);
  await appendEvent(db, { settlementId, actorUserId, eventType: 'RECEIVED', payload: note || idempotencyKey ? { ...(note ? { receipt_note: note } : {}), ...proof.evidence } : null, correlationId });
  return { before, after };
}

module.exports = {
  MarketSettlementError,
  normalizeAmount,
  optionalDate,
  publicSettlement,
  listForAssignment,
  readOperationProof,
  closeOperation,
  createReadySettlement,
  requestSettlement,
  markPaid,
  confirmReceived,
};
