/**
 * @komerce-arch
 * @role hub-supplier-receipt-quality
 * @domain logistics,purchasing
 * @layer service
 * @criticality high
 * @inputs server market and actor, PO, stable reference, explicit physical observations
 * @outputs immutable receipt and return attestations, canonical conforming placements
 * @depends services/hub-reception-quality-plan.js, services/hub-physical-identity.js
 * @used-by routes/admin-operations-workspace.js
 * @db-read purchase_orders, hub_supplier_receipt_checks, hub_supplier_receipt_check_lines, hub_supplier_return_attestations, purchase_lines
 * @db-write hub_supplier_receipt_checks, hub_supplier_receipt_check_lines, hub_supplier_return_attestations
 * @db-txn caller-owned transaction; reference advisory lock then PO/line locks
 * @doctrine no_rejected_client_stock_no_implicit_supplier_return
 * @impact-areas logistics,purchasing
 * @version 2026-11-v1
 */
'use strict';
const crypto=require('node:crypto');
const {lockReceptionQualityPlan}=require('./hub-reception-quality-plan');
const physical=require('./hub-physical-identity');
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
function fail(code,status=400){throw Object.assign(new Error(code),{code,status});}
function checkScope(client,marketId,actorId,reference){
  if(!client||typeof client.query!=='function'||!uuid.test(marketId||'')||!uuid.test(actorId||'')||
      typeof reference!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(reference))fail('HUB_SUPPLIER_CHECK_INVALID');
}
async function lockReference(client,kind,reference){
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[kind+':'+reference]);
}
function canonicalObservations(observations){
  if(!Array.isArray(observations)||observations.some(r=>!r||!uuid.test(r.product_sku_id||'')))fail('HUB_QUALITY_INPUT_INVALID');
  return observations.map(r=>({
    product_sku_id:r.product_sku_id.toLowerCase(),received_quantity:r.received_quantity,rejected_quantity:r.rejected_quantity,
    quantity_confirmed:r.quantity_confirmed===true,evidence_method:r.evidence_method||null,
    evidence_code:r.evidence_code||null,evidence_ref:r.evidence_ref||null
  })).sort((a,b)=>a.product_sku_id.localeCompare(b.product_sku_id));
}
function conformingContents(plan,observations,purchaseOrderId){
  const bySku=new Map(observations.map(r=>[r.product_sku_id,r]));
  return plan.lines.filter(l=>l.conforming_quantity>0).map(l=>{
    const r=bySku.get(l.product_sku_id),base={purchase_order_id:purchaseOrderId,product_sku_id:l.product_sku_id,quantity:l.conforming_quantity};
    if(r?.evidence_method==='SCAN'&&typeof r.evidence_code==='string'&&r.evidence_code.trim()&&!r.evidence_ref)
      return {...base,evidence_code:r.evidence_code};
    if(r?.evidence_method==='MANUAL'&&typeof r.evidence_ref==='string'&&r.evidence_ref.trim().length>=6&&!r.evidence_code)
      return {...base,evidence_method:'MANUAL',evidence_ref:r.evidence_ref};
    fail('HUB_QUALITY_PHYSICAL_EVIDENCE_REQUIRED');
  });
}
// Caller MUST own a transaction; no catch/commit on a failed canonical receipt.
async function observeSupplierReceipt(client,{purchaseOrderId,marketId,actorId,reference,observations,physicalConfirmed}={}){
  checkScope(client,marketId,actorId,reference);
  if(!uuid.test(purchaseOrderId||'')||physicalConfirmed!==true)fail('HUB_QUALITY_PHYSICAL_CONFIRMATION_REQUIRED');
  const normalized=canonicalObservations(observations);
  const hash=crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
  await lockReference(client,'supplier-check',reference);
  const {rows:[prior]}=await client.query('SELECT * FROM hub_supplier_receipt_checks WHERE reference=$1',[reference]);
  if(prior){
    if(prior.market_id!==marketId||prior.purchase_order_id!==purchaseOrderId||prior.observation_hash!==hash)fail('HUB_SUPPLIER_CHECK_REFERENCE_CONFLICT',409);
    return {check:prior,replayed:true};
  }
  const plan=await lockReceptionQualityPlan(client,{purchaseOrderId,marketId,observations:normalized});
  const contents=conformingContents(plan,normalized,purchaseOrderId);
  let unitId=null,allocations=[];
  if(contents.length){
    const result=await physical.receiveSupplierPackage(client,{reference:'V3-'+reference,actorId,contents});
    if(result.quarantined||!result.unit?.id)fail('HUB_QUALITY_CONFORMING_RECEIPT_REFUSED',409);
    unitId=result.unit.id;allocations=result.allocations;
    await physical.transitionPhysicalUnit(client,{unitId,toState:'IDENTIFIED',actorId,details:{operator_action:'quality_v3_identified',check_reference:reference}});
    await physical.transitionPhysicalUnit(client,{unitId,toState:'QUALITY_CHECKED',actorId,details:{operator_action:'quality_v3_checked',check_reference:reference}});
  }
  const {rows:[check]}=await client.query(
    'INSERT INTO hub_supplier_receipt_checks(reference,purchase_order_id,market_id,observed_by,observation_hash,conforming_unit_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',
    [reference,purchaseOrderId,marketId,actorId,hash,unitId]);
  for(const line of plan.lines)await client.query(
    'INSERT INTO hub_supplier_receipt_check_lines(check_id,product_sku_id,expected_quantity,received_quantity,rejected_quantity) VALUES($1,$2,$3,$4,$5)',
    [check.id,line.product_sku_id,line.expected_quantity,line.received_quantity,line.rejected_quantity]);
  return {check,plan,allocations,replayed:false};
}
// Hub Scan First : constat canonique d'un colis dont chaque pièce a déjà été reçue ou refusée au scan.
// Aucune seconde réception : le stock conforme existe déjà, seul le constat (attendu, reçu, refusé) est figé ici.
async function recordStationCheck(client,{purchaseOrderId,marketId,actorId,reference,pieces}={}){
  checkScope(client,marketId,actorId,reference);
  await lockReference(client,'supplier-check',reference);
  const {rows:remaining}=await client.query(
    `SELECT pl.product_sku_id,SUM(GREATEST(purchase_line_effective_quantity(pl.cancelled_at,pl.settled_quantity,pl.confirmed_quantity,pl.quantity)
              -purchase_line_received_quantity(pl.id),0))::int AS quantity
       FROM purchase_lines pl WHERE pl.purchase_order_id=$1 AND pl.cancelled_at IS NULL GROUP BY pl.product_sku_id`,[purchaseOrderId]);
  const counts=new Map();
  for(const piece of pieces){
    const line=counts.get(piece.product_sku_id)||{received:0,rejected:0};
    line.received++;if(piece.kind==='DEFECT')line.rejected++;
    counts.set(piece.product_sku_id,line);
  }
  const hash=crypto.createHash('sha256').update(JSON.stringify(pieces.map(p=>[p.id,p.kind]).sort())).digest('hex');
  const {rows:[check]}=await client.query(
    'INSERT INTO hub_supplier_receipt_checks(reference,purchase_order_id,market_id,observed_by,observation_hash) VALUES($1,$2,$3,$4,$5) RETURNING id',
    [reference,purchaseOrderId,marketId,actorId,hash]);
  const skus=new Set([...remaining.filter(r=>r.quantity>0).map(r=>r.product_sku_id),...counts.keys()]);
  for(const sku of [...skus].sort()){
    const line=counts.get(sku)||{received:0,rejected:0};
    const left=remaining.find(r=>r.product_sku_id===sku)?.quantity||0;
    // Attendu à l'ouverture = reste après conformes + conformes de ce colis.
    const expected=Math.max(left+line.received-line.rejected,line.received);
    await client.query('INSERT INTO hub_supplier_receipt_check_lines(check_id,product_sku_id,expected_quantity,received_quantity,rejected_quantity) VALUES($1,$2,$3,$4,$5)',
      [check.id,sku,expected,line.received,line.rejected]);
  }
  return check.id;
}
async function attestSupplierReturn(client,{checkLineId,marketId,actorId,reference,quantity,physicalConfirmed}={}){
  checkScope(client,marketId,actorId,reference);
  if(!uuid.test(checkLineId||'')||!Number.isSafeInteger(quantity)||quantity<1||physicalConfirmed!==true)fail('HUB_SUPPLIER_RETURN_INVALID');
  await lockReference(client,'supplier-return',reference);
  const {rows:[line]}=await client.query(
    'SELECT l.id,l.rejected_quantity,c.market_id FROM hub_supplier_receipt_check_lines l JOIN hub_supplier_receipt_checks c ON c.id=l.check_id WHERE l.id=$1 AND c.market_id=$2 FOR UPDATE OF l',
    [checkLineId,marketId]);
  if(!line)fail('HUB_SUPPLIER_RETURN_SCOPE',404);
  const {rows:[prior]}=await client.query('SELECT * FROM hub_supplier_return_attestations WHERE reference=$1',[reference]);
  if(prior){
    if(prior.check_line_id!==checkLineId||Number(prior.quantity)!==quantity)fail('HUB_SUPPLIER_RETURN_REFERENCE_CONFLICT',409);
    return {attestation:prior,replayed:true};
  }
  const {rows:[total]}=await client.query('SELECT COALESCE(SUM(quantity),0) AS returned FROM hub_supplier_return_attestations WHERE check_line_id=$1',[checkLineId]);
  if(Number(total.returned)+quantity>Number(line.rejected_quantity))fail('HUB_SUPPLIER_RETURN_EXCEEDS_REJECTED',409);
  const {rows:[attestation]}=await client.query(
    'INSERT INTO hub_supplier_return_attestations(reference,check_line_id,quantity,returned_by) VALUES($1,$2,$3,$4) RETURNING *',
    [reference,checkLineId,quantity,actorId]);
  return {attestation,replayed:false};
}
async function listSupplierReceiptChecks(client,{purchaseOrderId,marketId}={}){
  if(!uuid.test(purchaseOrderId||'')||!uuid.test(marketId||''))fail('HUB_QUALITY_SCOPE_INVALID');
  const {rows:[po]}=await client.query('SELECT id,order_id FROM purchase_orders WHERE id=$1 AND market_id=$2',[purchaseOrderId,marketId]);
  if(!po)fail('HUB_QUALITY_PO_SCOPE',404);
  if(po.order_id!==null)return {eligible:false,checks:[]};
  const {rows}=await client.query(
    `SELECT c.id AS check_id,c.reference,c.observed_at,c.conforming_unit_id,
            l.id AS line_id,l.product_sku_id,l.expected_quantity,l.received_quantity,l.rejected_quantity,
            l.conforming_quantity,l.missing_quantity,
            COALESCE(r.returned,0)::int AS returned_quantity,
            (l.rejected_quantity-COALESCE(r.returned,0))::int AS to_return_quantity
       FROM hub_supplier_receipt_checks c
       JOIN hub_supplier_receipt_check_lines l ON l.check_id=c.id
       LEFT JOIN LATERAL (SELECT SUM(quantity) AS returned FROM hub_supplier_return_attestations WHERE check_line_id=l.id) r ON true
      WHERE c.purchase_order_id=$1 AND c.market_id=$2
      ORDER BY c.observed_at DESC,c.id,l.product_sku_id`,[purchaseOrderId,marketId]);
  return {eligible:true,checks:rows};
}
module.exports={recordStationCheck,observeSupplierReceipt,attestSupplierReturn,conformingContents,listSupplierReceiptChecks};
