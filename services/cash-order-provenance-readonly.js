/**
 * @komerce-arch
 * @role          payment-cash-order-provenance-reader
 * @domain        payment
 * @layer         service
 * @criticality   high
 * @inputs        pg_client, order_id
 * @outputs       cash_order_provenance_assessment
 * @depends       none
 * @used-by       none
 * @db-read       cash_collections, cash_deposit_allocations, cash_deposits, cash_custody_provenance_edges, cash_custody_receipts, cash_custody_losses
 * @db-write      none
 * @doctrine      final_cash_remittance_requires_attributable_proof, reconstructed_allocation_is_not_final_proof
 */
'use strict';

/**
 * Golden 1D-B: read-only provenance assessment.
 * Does not infer order-level final remittance from a holder balance or FIFO.
 * @param {{query: Function}} client transaction-aware PG client
 * @param {string} orderId
 */
async function assessCashOrderProvenance(client, orderId) {
  const { rows: collections } = await client.query(
    `SELECT cc.id, cc.order_id, cc.collected_by, cc.amount_kmf::text AS amount_kmf,
            cash_collection_market(cc.relais_id, cc.collected_by) AS market_id
       FROM cash_collections cc WHERE cc.order_id = $1 ORDER BY cc.confirmed_at, cc.id`,
    [orderId]
  );
  if (!collections.length) return { status: 'MISSING_COLLECTION', order_id: orderId, collections: [] };

  const ids = collections.map(c => c.id);
  const { rows: allocations } = await client.query(
    `SELECT a.collection_id, a.deposit_id, a.amount_kmf::text AS amount_kmf,
            a.allocation_basis, d.movement_kind, d.status
       FROM cash_deposit_allocations a
       JOIN cash_deposits d ON d.id = a.deposit_id
      WHERE a.collection_id = ANY($1::uuid[])
      ORDER BY a.collection_id, a.deposit_id`,
    [ids]
  );
  const byCollection = new Map();
  for (const a of allocations) {
    if (!byCollection.has(a.collection_id)) byCollection.set(a.collection_id, []);
    byCollection.get(a.collection_id).push({
      deposit_id: a.deposit_id, amount_kmf: Number(a.amount_kmf),
      basis: a.allocation_basis, movement_kind: a.movement_kind, deposit_status: a.status,
    });
  }
  return {
    status: 'FINAL_REMITTANCE_NOT_ATTRIBUTABLE',
    order_id: orderId,
    // A confirmed deposit allocation is not a proven multi-hop final receipt.
    final_remittance_proven_kmf: 0,
    collections: collections.map(c => ({
      collection_id: c.id, market_id: c.market_id, collected_by: c.collected_by,
      amount_kmf: Number(c.amount_kmf),
      allocations: byCollection.get(c.id) || [],
    })),
  };
}

// Golden 1D-B: candidate projection only, not a financial close authority.
// A reversed receipt or unresolved loss invalidates its branch conservatively.
// Explicit attribution edges only; never infer an allocation from FIFO or balances.
function cents(value) {
  const s = String(value ?? '');
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(s)) return null;
  const [whole, fraction=''] = s.split('.');
  const n = Number(whole)*100 + Number(fraction.padEnd(2,'0'));
  return Number.isSafeInteger(n) ? n : null;
}
function evaluateCashProvenanceCandidate(collections, edges) {
  const allIds = new Set(edges.map(e=>e.id));
  const results = collections.map(c=>{
    const reasons = new Set(), target = cents(c.amount_kmf);
    const own = edges.filter(e=>e.collection_id===c.id);
    const byId = new Map(own.map(e=>[e.id,e]));
    const children = new Map();
    const reject = code=>reasons.add(code);
    if (!target || !c.market_id || !c.collected_by || !c.confirmed_at) reject('COLLECTION_SCOPE_INVALID');
    if (!own.length) reject('EXPLICIT_PROVENANCE_EDGES_MISSING');
    if (allIds.size!==edges.length) reject('DUPLICATE_EDGE_ID');
    let roots=0, final=0;
    for (const e of own) {
      const a=cents(e.amount_kmf), cap=cents(e.receipt_amount_kmf), global=cents(e.receipt_allocated_kmf);
      if (!a || !cap || global===null || a>cap || global<a || global>cap) reject('RECEIPT_CAPACITY_INVALID');
      if (e.market_id!==c.market_id || e.receipt_market_id!==c.market_id || e.deposit_market_id!==c.market_id) reject('MARKET_MISMATCH');
      if (e.deposit_status!=='verified' || e.reversed===true || e.loss_unresolved===true) reject('RECEIPT_REVERSED_OR_LOSS_OR_UNVERIFIED');
      if (!e.id || !e.receipt_id || !e.deposit_id || !e.agent_id || !e.receipt_actor || !e.receipt_at || !Number.isFinite(Date.parse(e.receipt_at)) || Date.parse(e.receipt_at)<Date.parse(c.confirmed_at)) reject('RECEIPT_IDENTITY_OR_CHRONOLOGY');
      if (e.parent_id==null) {
        roots+=a||0;
        if(e.agent_id!==c.collected_by) reject('ROOT_HOLDER_MISMATCH');
      } else {
        const p=byId.get(e.parent_id);
        if (!p || p.kind!=='RECEIVED' || p.movement_kind!=='TRANSFER' || p.recipient_user_id!==e.agent_id || p.deposit_id===e.deposit_id || Date.parse(p.receipt_at)>Date.parse(e.receipt_at)) reject('PARENT_HANDOVER_INVALID');
        children.set(e.parent_id,(children.get(e.parent_id)||0)+(a||0));
      }
      let cursor=e; const visited=new Set();
      while(cursor && cursor.parent_id!=null) {
        if(visited.has(cursor.id)){reject('PROVENANCE_CYCLE');break;}
        visited.add(cursor.id);cursor=byId.get(cursor.parent_id);
      }
      if(!cursor)reject('ORPHAN_EDGE');
      if (e.kind==='RECEIVED' && e.movement_kind==='TRANSFER') {
        if(!e.recipient_user_id || e.receipt_actor!==e.recipient_user_id || e.recipient_user_id===e.agent_id) reject('TRANSFER_RECEIPT_INVALID');
      } else if (e.kind==='CONTROL' && e.movement_kind==='FINAL') {
        const received=cents(e.final_received_kmf);
        if(!e.destination_id || !e.final_received_id || !e.final_received_actor || !String(e.final_received_proof||'').trim() || !received || !cap || cap>received || e.final_received_reversed===true || e.receipt_actor===e.final_received_actor || e.receipt_actor===e.agent_id || !e.final_received_at || Date.parse(e.final_received_at)>Date.parse(e.receipt_at)) reject('FINAL_CONTROL_INVALID');
        final+=a||0;
      } else reject('INVALID_RECEIPT_KIND');
    }
    for(const e of own){const used=children.get(e.id)||0; if(used>(cents(e.amount_kmf)||0))reject('PARENT_OVERCONSUMED');if(e.kind==='CONTROL'&&used)reject('FINAL_CONTROL_REUSED');}
    if(roots!==target)reject('ROOT_AMOUNT_NOT_FULLY_ATTRIBUTED');
    if(final!==target)reject('FINAL_CONTROL_AMOUNT_NOT_FULLY_ATTRIBUTED');
    return {collection_id:c.id,expected_kmf:target===null?null:target/100,explicit_root_kmf:roots/100,candidate_final_control_kmf:reasons.size?null:final/100,edge_count:own.length,blocking_reasons:[...reasons].sort()};
  });
  const scopeIds=new Set(collections.map(c=>c.id));
  const scopeOk=collections.length>0&&scopeIds.size===collections.length&&edges.every(e=>scopeIds.has(e.collection_id));
  return {status:scopeOk&&results.every(r=>!r.blocking_reasons.length)?'CANDIDATE_FULL_COVERAGE':'CANDIDATE_INCOMPLETE',collections:results,authoritative_financial_close:false,final_remittance_certified:false};
}
async function inspectCashOrderProvenanceGraph(client,orderId) {
  const {rows:collections}=await client.query(`SELECT cc.id,cc.amount_kmf::text,cc.collected_by,cc.confirmed_at,
    cash_collection_market(cc.relais_id,cc.collected_by) AS market_id FROM cash_collections cc WHERE cc.order_id=$1 ORDER BY cc.id`,[orderId]);
  if(!collections.length)return evaluateCashProvenanceCandidate([],[]);
  const {rows:edges}=await client.query(`SELECT e.id,e.collection_id,e.parent_id,e.receipt_id,e.market_id,e.amount_kmf::text,
    r.market_id AS receipt_market_id,r.kind,r.actor_id AS receipt_actor,r.created_at AS receipt_at,r.amount_kmf::text AS receipt_amount_kmf,
    d.id AS deposit_id,d.market_id AS deposit_market_id,d.agent_id,d.recipient_user_id,d.destination_id,d.movement_kind,d.status AS deposit_status,
    COALESCE((SELECT SUM(a.amount_kmf) FROM cash_custody_provenance_edges a WHERE a.receipt_id=r.id),0)::text AS receipt_allocated_kmf,
    EXISTS(SELECT 1 FROM cash_custody_receipts rv WHERE rv.reverses_id=r.id) AS reversed,
    fr.id AS final_received_id,fr.actor_id AS final_received_actor,fr.created_at AS final_received_at,fr.amount_kmf::text AS final_received_kmf,fr.proof_ref AS final_received_proof,
    EXISTS(SELECT 1 FROM cash_custody_receipts rv WHERE rv.reverses_id=fr.id) AS final_received_reversed,
    EXISTS(SELECT 1 FROM cash_custody_losses l WHERE l.kind='LOSS' AND l.market_id=e.market_id AND (l.deposit_id=d.id OR l.holder_id=d.agent_id OR l.holder_id=d.recipient_user_id)
      AND l.created_at>=cc.confirmed_at AND l.amount_kmf>COALESCE((SELECT SUM(lr.amount_kmf) FROM cash_custody_losses lr WHERE lr.reverses_id=l.id AND lr.kind='LOSS_REVERSAL'),0)) AS loss_unresolved
    FROM cash_custody_provenance_edges e JOIN cash_collections cc ON cc.id=e.collection_id
    JOIN cash_custody_receipts r ON r.id=e.receipt_id JOIN cash_deposits d ON d.id=r.deposit_id
    LEFT JOIN cash_custody_receipts fr ON d.movement_kind='FINAL' AND fr.deposit_id=d.id AND fr.kind='RECEIVED'
    WHERE e.collection_id=ANY($1::uuid[]) ORDER BY e.collection_id,e.id`,[collections.map(c=>c.id)]);
  return evaluateCashProvenanceCandidate(collections,edges);
}

module.exports = { assessCashOrderProvenance, inspectCashOrderProvenanceGraph, evaluateCashProvenanceCandidate };
