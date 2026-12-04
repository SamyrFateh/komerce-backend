/**
 * @komerce-arch
 * @role          hub-internal-invoice-lifecycle
 * @domain        settlement
 * @layer         service
 * @criticality   high
 * @inputs        market code, period, reviewed evidence hash, explicit payment attestation
 * @outputs       frozen Hub invoice and traceable settlement
 * @depends       services/market-delegation-cost-statement-service.js
 * @used-by       routes/admin-market-settlement.js
 * @db-read       markets, hub_internal_invoices, finance_operation_closures
 * @db-write      hub_internal_invoices, finance_operation_closures
 * @db-txn        caller-owned, serializable on issue
 * @doctrine      hub_charges_separate_from_relay_cash, no_payment_execution
 * @impact-areas  settlement, finance, economic-engine
 */
'use strict';

const { createHash } = require('node:crypto');
const { parseDecimal } = require('./fx-authority');
const { readHubStatement, statementPeriod, projectHubInvoiceBalance, hubInvoiceAdjustmentRequired, projectHubAdjustment } = require('./market-delegation-cost-statement-service');

function failure(code, message, status = 409) {
  return Object.assign(new Error(message), { code, status });
}

async function loadMarket(db, marketCode, lock = false) {
  const code = String(marketCode || '').trim().toUpperCase();
  const { rows: [market] } = await db.query(
    `SELECT id, code, lifecycle_status FROM markets WHERE code = $1${lock ? ' FOR UPDATE' : ''}`, [code]
  );
  if (!market) throw failure('HUB_INVOICE_MARKET_UNKNOWN', 'Marché introuvable.', 404);
  return market;
}

function present(invoice) {
  return invoice ? { ...invoice, status: invoice.paid_at ? 'PAID' : 'ISSUED', balance:projectHubInvoiceBalance(invoice) } : null;
}

async function review(db, { market, from, to }) {
  const { fromIso, toIso } = statementPeriod(from, to, 'hub');
  const { rows: [invoice] } = await db.query(
    `SELECT *, amount_kmf::text AS amount_kmf FROM hub_internal_invoices
      WHERE market_id=$1 AND period_from < $3::date AND period_to > $2::date
      ORDER BY period_from, id LIMIT 1`, [market.id, from, to]
  );
  if (invoice) {
    const exact = await db.query(
      'SELECT *, amount_kmf::text AS amount_kmf FROM hub_internal_invoices WHERE market_id=$1 AND period_from=$2::date AND period_to=$3::date',
      [market.id, from, to]
    );
    if (exact.rows[0]) return { invoice: present(exact.rows[0]), can_issue: false };
    return { can_issue: false, invoice: null, overlapping_invoice_id: invoice.id };
  }
  const statement = await readHubStatement(db, { marketId: market.id, marketCode: market.code, fromIso, toIso });
  const evidence_hash = createHash('sha256').update(JSON.stringify(statement)).digest('hex');
  const positive = statement.total_kmf!==null && parseDecimal(statement.total_kmf).n>0n;
  const can_issue = market.lifecycle_status === 'ACTIVE' && !statement.truncated && positive
    && statement.coverage?.status==='NO_CROSS_PERIOD_ATTRIBUTIONS'
    && statement.informational_totals?.status === 'AVAILABLE';
  return { statement, evidence_hash, can_issue, invoice: null };
}

async function preview(db, { marketCode, from, to }) {
  const market = await loadMarket(db, marketCode);
  const reviewed=await review(db, { market, from, to });
  if(!reviewed.invoice)return reviewed;
  const {fromIso,toIso}=statementPeriod(from,to,'hub');
  const current=await readHubStatement(db,{marketId:market.id,marketCode:market.code,fromIso,toIso});
  // The invoice and settlement stay immutable. Differences require a separate regularization.
  const adjustment_required=hubInvoiceAdjustmentRequired(reviewed.invoice,current);
  return {...reviewed,adjustment_required,adjustment:projectHubAdjustment(reviewed.invoice,current)};
}

function assertInvoiceActor(actorId,expectedActor,recordedBy){
  if(expectedActor!=null&&(!actorId||expectedActor!==actorId||(recordedBy!==undefined&&recordedBy!==actorId)))throw failure('HUB_INVOICE_ACTOR_CHANGED','Acteur de facturation modifié.',409);
}

const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
function operationKeyValid(operationKey,actorId,expectedActor){
  if(operationKey===undefined)return false;
  if(!UUID.test(operationKey)||!UUID.test(actorId||'')||actorId!==expectedActor)
    throw failure('HUB_INVOICE_OPERATION_INVALID','Clé et acteur de facturation requis.',400);
  return true;
}
function invoiceRequest(kind,args){
  if(kind==='issue'){
    statementPeriod(args.from,args.to,'hub');
    if(typeof args.evidenceHash!=='string'||!/^[a-f0-9]{64}$/.test(args.evidenceHash))
      throw failure('HUB_INVOICE_EVIDENCE_REQUIRED','Rechargez et vérifiez le relevé.',400);
    return {from:args.from,to:args.to,evidence_hash:args.evidenceHash};
  }
  if(!UUID.test(args.invoiceId||'')||typeof args.amountKmf!=='string'||!/^\d{1,22}(?:\.\d{1,2})?$/.test(args.amountKmf)||
    typeof args.reference!=='string'||!/^.{3,200}$/.test(args.reference.trim()))
    throw failure('HUB_INVOICE_PAYMENT_INVALID','Montant KMF et référence de règlement requis.',400);
  return {invoice_id:args.invoiceId,amount_kmf:args.amountKmf,reference:args.reference.trim()};
}
async function inspectKey(db,kind,market,actorId,key,request){
  const namespace='hub-invoice-'+kind,scoped=[actorId.toLowerCase(),market.id.toLowerCase(),key].join(':');
  const {rows:[row]}=await db.query('SELECT *,request=$3::jsonb AS same_request FROM finance_operation_closures WHERE namespace=$1 AND operation_key=$2',[namespace,scoped,JSON.stringify(request)]);
  if(row&&(row.same_request!==true||row.actor_id!==actorId||row.market_id!==market.id))
    throw failure('HUB_INVOICE_OPERATION_CONFLICT','Clé déjà utilisée pour une autre préparation.');
  return {namespace,scoped,row,request,actorId,marketId:market.id,kind};
}
async function claimKey(db,op,outcome){
  // Unique constraint is also a serialization fence when issue's SERIALIZABLE
  // snapshot predates a concurrent closure. No ON CONFLICT DO NOTHING.
  const {rows:[row]}=await db.query('INSERT INTO finance_operation_closures(namespace,operation_key,actor_id,market_id,action,request,outcome) VALUES($1,$2,$3::uuid,$4::uuid,$5,$6::jsonb,$7) RETURNING *',
    [op.namespace,op.scoped,op.actorId,op.marketId,'HUB_INVOICE_'+op.kind.toUpperCase(),JSON.stringify(op.request),outcome]);
  return row;
}
function assertOpen(op){
  if(op?.row?.outcome==='CLOSED')throw failure('HUB_INVOICE_OPERATION_CLOSED','Cette clé de facturation a été définitivement clôturée.');
}
async function closeOperation(db,{kind,marketCode,actorId,expectedActor,operationKey,body}){
  if(!['issue','payment'].includes(kind)||!operationKeyValid(operationKey,actorId,expectedActor)||
    !body||Object.keys(body).sort().join(',')!=='acknowledgement,content'||body.acknowledgement!=='EXTERNAL_ACTION_RECONCILED'||
    !body.content||Object.keys(body.content).sort().join(',')!==(kind==='issue'?'evidence_hash,from,to':'amount_kmf,invoice_id,reference'))
    throw failure('HUB_INVOICE_CLOSURE_INVALID','Préparation et rapprochement explicites requis.',400);
  const c=body.content,request=invoiceRequest(kind,{from:c.from,to:c.to,evidenceHash:c.evidence_hash,invoiceId:c.invoice_id,amountKmf:c.amount_kmf,reference:c.reference});
  // Same row locks as the writers; closure caller runs READ COMMITTED.
  const market=await loadMarket(db,marketCode,kind==='issue');
  let existing;
  if(kind==='issue'){
    const {rows:[row]}=await db.query('SELECT id FROM hub_internal_invoices WHERE market_id=$1 AND period_from=$2::date AND period_to=$3::date',[market.id,c.from,c.to]);
    existing=row;
  }else{
    const {rows:[invoice]}=await db.query('SELECT *,amount_kmf::text AS amount_kmf FROM hub_internal_invoices WHERE id=$1 AND market_id=$2 FOR UPDATE',[c.invoice_id,market.id]);
    if(!invoice)throw failure('HUB_INVOICE_UNKNOWN','Facture Hub introuvable.',404);
    existing=invoice.paid_at?invoice:null;
  }
  const op=await inspectKey(db,kind,market,actorId,operationKey,request);
  // An already closed key remains closed even if another operation later
  // issues/pays the invoice. The terminal fact is about this key only.
  if(op.row?.outcome==='RECORDED'||(!op.row&&existing))
    throw failure('HUB_INVOICE_OPERATION_HAS_FACT','Une facture ou un règlement existe. Relire le fait d’origine.');
  const row=op.row||await claimKey(db,op,'CLOSED');
  return {status:'CLOSED_NOT_EXECUTED',operation_key:operationKey,actor_id:row.actor_id,market_id:row.market_id,market:market.code,kind,request:row.request,closed_at:row.closed_at};
}

async function issue(db, { marketCode, from, to, evidenceHash, actorId, expectedActor, operationKey }) {
  assertInvoiceActor(actorId,expectedActor);
  if (typeof evidenceHash !== 'string' || !/^[a-f0-9]{64}$/.test(evidenceHash)) {
    throw failure('HUB_INVOICE_EVIDENCE_REQUIRED', 'Rechargez et vérifiez le relevé.', 400);
  }
  const market = await loadMarket(db, marketCode, true);
  const op=operationKeyValid(operationKey,actorId,expectedActor)?await inspectKey(db,'issue',market,actorId,operationKey,invoiceRequest('issue',{from,to,evidenceHash})):null;
  assertOpen(op);
  const checked = await review(db, { market, from, to });
  if (checked.invoice?.evidence_hash === evidenceHash) {
    assertInvoiceActor(actorId,expectedActor,checked.invoice.issued_by||null);
    if(op&&!op.row)await claimKey(db,op,'RECORDED');
    return checked.invoice;
  }
  if (!checked.can_issue || checked.evidence_hash !== evidenceHash) {
    throw failure('HUB_INVOICE_REVIEW_REQUIRED', 'Le relevé a changé ou la période est indisponible. Rechargez le relevé.');
  }
  if(op?.row)throw failure('HUB_INVOICE_OPERATION_CONFLICT','Preuve de facture enregistrée introuvable.');
  if(op)await claimKey(db,op,'RECORDED');
  const { rows: [invoice] } = await db.query(
    `INSERT INTO hub_internal_invoices
       (market_id, period_from, period_to, amount_kmf, evidence_hash, statement_snapshot, issued_by)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7) RETURNING *, amount_kmf::text AS amount_kmf`,
    [market.id, from, to, checked.statement.total_kmf, evidenceHash, JSON.stringify(checked.statement), actorId]
  );
  return present(invoice);
}

async function recordPayment(db, { marketCode, invoiceId, amountKmf, reference, actorId, expectedActor, operationKey }) {
  assertInvoiceActor(actorId,expectedActor);
  if (typeof invoiceId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(invoiceId)
      || typeof amountKmf !== 'string' || !/^\d{1,22}(?:\.\d{1,2})?$/.test(amountKmf)
      || typeof reference !== 'string' || !/^.{3,200}$/.test(reference.trim())) {
    throw failure('HUB_INVOICE_PAYMENT_INVALID', 'Montant KMF et référence de règlement requis.', 400);
  }
  const market = await loadMarket(db, marketCode);
  const { rows: [invoice] } = await db.query(
    'SELECT *, amount_kmf::text AS amount_kmf FROM hub_internal_invoices WHERE id=$1 AND market_id=$2 FOR UPDATE', [invoiceId, market.id]
  );
  if (!invoice) throw failure('HUB_INVOICE_UNKNOWN', 'Facture Hub introuvable.', 404);
  const op=operationKeyValid(operationKey,actorId,expectedActor)?await inspectKey(db,'payment',market,actorId,operationKey,invoiceRequest('payment',{invoiceId,amountKmf,reference})):null;
  assertOpen(op);
  const received = parseDecimal(amountKmf);
  const expected = parseDecimal(invoice.amount_kmf);
  if (received.n * expected.d !== expected.n * received.d) {
    throw failure('HUB_INVOICE_PAYMENT_MISMATCH', 'Le montant reçu doit correspondre au total KMF de la facture.');
  }
  if (invoice.paid_at) {
    if (invoice.payment_reference === reference.trim()) {
      assertInvoiceActor(actorId,expectedActor,invoice.paid_by||null);
      if(op&&!op.row)await claimKey(db,op,'RECORDED');
      return present(invoice);
    }
    throw failure('HUB_INVOICE_ALREADY_PAID', 'La facture a déjà été réglée.');
  }
  if(op?.row)throw failure('HUB_INVOICE_OPERATION_CONFLICT','Preuve de règlement enregistrée introuvable.');
  if(op)await claimKey(db,op,'RECORDED');
  const { rows: [paid] } = await db.query(
    `UPDATE hub_internal_invoices SET payment_reference=$2, paid_by=$3, paid_at=now()
      WHERE id=$1 RETURNING *, amount_kmf::text AS amount_kmf`, [invoiceId, reference.trim(), actorId]
  );
  return present(paid);
}

module.exports = { preview, issue, recordPayment, closeOperation };
