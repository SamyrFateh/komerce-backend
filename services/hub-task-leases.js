/**
 * @komerce-arch
 * @role          hub-task-leases
 * @domain        logistics
 * @layer         service
 * @criticality   high
 * @purpose       Coordination des postes par réservation expirante, sans preuve physique ni autorité métier.
 * @inputs        transaction_executor, market_scope, task_kind, resource_key, actor_id, session_token
 * @outputs       lease_state, lease_audit_event
 * @depends       none
 * @used-by       routes/admin-operations-workspace.js, services/purchasing-engagement-service.js, services/global-task-leases.js, services/relay-order-task-leases.js
 * @db-read       supplier_execution_payments, suppliers, orders, international_shipments, relais, international_shipment_hub_units, hub_physical_units, hub_box_effective_placements, hub_purchase_allocations, purchase_orders, markets, users, hub_task_leases
 * @db-write      hub_task_leases, hub_task_lease_events
 * @db-txn        caller_transaction_with_advisory_lock
 * @doctrine      coordination_only_no_business_authorization
 * @impact-areas  hub, purchasing, logistics, finance, sourcing
 * @version       2026-12
 */
/**
 * Hub task reservation. A lease is coordination, never authorization or physical proof.
 * Existing business transactions remain the source of truth.
 */
'use strict';
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const KINDS=new Set(['purchase','receipt','labels','packing','shipping','relay_receipt','relay_cash','relay_sav','finance_payment','sourcing_supplier']);
const globalKind=kind=>['finance_payment','sourcing_supplier'].includes(kind);
const relayKeyValid=key=>typeof key==='string'&&key.split(':').length===2&&key.split(':').every(x=>UUID.test(x));
const TTL=120;
// UUID identity is case-insensitive in PostgreSQL, but resource_key and
// advisory-lock input are text. Canonicalize UUIDs at both service boundaries.
function canonicalUuid(value){return typeof value==='string'&&UUID.test(value)?value.toLowerCase():value;}
function canonicalKey(kind,key){return kind==='shipping'?key:kind==='relay_receipt'&&relayKeyValid(key)?key.toLowerCase():canonicalUuid(key);}
function fail(status,code,message){throw Object.assign(new Error(message),{status,code});}
function validate(kind,key,token){
  if(!KINDS.has(kind)||typeof key!=='string'||(kind==='shipping'?!/^[A-Za-z0-9_.:-]{1,160}$/.test(key):kind==='relay_receipt'?!relayKeyValid(key):!UUID.test(key))||!UUID.test(token||''))
    fail(400,'HUB_TASK_INVALID','Tâche ou session de travail invalide.');
}
async function resolve(q,marketId,kind,key){
  if(globalKind(kind)){
    const sql=kind==='finance_payment'?'SELECT id FROM supplier_execution_payments WHERE id=$1':"SELECT id FROM suppliers WHERE id=$1 AND is_active AND deleted_at IS NULL";
    const {rows}=await q.query(sql,[key]);if(rows.length!==1)fail(404,'HUB_TASK_NOT_FOUND','Dossier global indisponible.');return;
  }
  if(['relay_cash','relay_sav'].includes(kind)){
    const {rows}=await q.query('SELECT id FROM orders WHERE id=$1 AND market_id=$2',[key,marketId]);
    if(rows.length!==1)fail(404,'HUB_TASK_NOT_FOUND','Dossier hors périmètre.');return;
  }
  if(kind==='relay_receipt'){
    const [shipmentId,relaisId]=key.split(':');
    const {rows}=await q.query(`SELECT s.id FROM international_shipments s JOIN relais r ON r.id=$2 AND r.market_id=s.market_id
      WHERE s.id=$1 AND s.market_id=$3 AND EXISTS (
        SELECT 1 FROM international_shipment_hub_units h JOIN hub_physical_units u ON u.id=h.physical_unit_id AND u.unit_type='MARKET_PARCEL'
        JOIN hub_box_effective_placements p ON p.box_unit_id=u.id
        JOIN hub_purchase_allocations a ON a.id=p.allocation_id JOIN orders o ON o.id=a.order_id
        WHERE h.shipment_id=s.id AND o.relais_id=r.id)`,[shipmentId,relaisId,marketId]);
    if(rows.length!==1)fail(404,'HUB_TASK_NOT_FOUND','Dossier hors périmètre ou indisponible.');
    return;
  }
  const sql=kind==='packing'?"SELECT id FROM hub_physical_units WHERE id=$1 AND market_id=$2 AND unit_type='MARKET_PARCEL'":
    kind==='shipping'?'SELECT id FROM international_shipments WHERE reference=$1 AND market_id=$2':
    'SELECT id FROM purchase_orders WHERE id=$1 AND market_id=$2';
  const {rows}=await q.query(sql,[key,marketId]);
  if(rows.length!==1)fail(404,'HUB_TASK_NOT_FOUND','Dossier hors périmètre ou indisponible.');
}
async function serialize(q,marketId,kind,key){
  await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',[JSON.stringify([marketId,kind,key])]);
}
async function list(q,marketIds,actorId,token){
  const {rows}=await q.query(`SELECT m.code AS market,l.task_kind AS kind,l.resource_key AS resource,
    COALESCE(NULLIF(u.full_name,''),'Agent Hub') AS owner,l.expires_at,
    (l.actor_id=$2 AND l.session_token=$3::uuid) AS mine
    FROM hub_task_leases l JOIN markets m ON m.id=l.market_id JOIN users u ON u.id=l.actor_id
    WHERE l.market_id=ANY($1::uuid[]) AND l.expires_at>clock_timestamp() AND l.task_kind NOT IN ('relay_receipt','relay_cash','relay_sav')
    ORDER BY m.code,l.task_kind,l.resource_key`,[marketIds,actorId,UUID.test(token||'')?token:null]);
  return rows.map(row=>({...row,mine:row.mine===true}));
}
async function listRelayReceipt(q,{marketId,key,actorId,token}){
  validate('relay_receipt',key,token);
  key=canonicalKey('relay_receipt',key);
  const {rows:[row]}=await q.query(`SELECT m.code AS market,l.task_kind AS kind,l.resource_key AS resource,
    COALESCE(NULLIF(u.full_name,''),'Agent relais') AS owner,l.expires_at,
    (l.actor_id=$3 AND l.session_token=$4::uuid) AS mine
    FROM hub_task_leases l JOIN markets m ON m.id=l.market_id JOIN users u ON u.id=l.actor_id
    WHERE l.market_id=$1 AND l.task_kind='relay_receipt' AND l.resource_key=$2 AND l.expires_at>clock_timestamp()`,[marketId,key,actorId,token]);
  return row?{...row,mine:row.mine===true}:null;
}
async function change(q,{marketId,kind,key,actorId,token,operation,canTakeover=false}){
  validate(kind,key,token);
  if(globalKind(kind)?marketId!==null:!marketId)fail(400,'HUB_TASK_INVALID','Périmètre de réservation invalide.');
  if(globalKind(kind)&&operation==='takeover')fail(403,'HUB_TASK_TAKEOVER_FORBIDDEN','Réattribution globale interdite.');
  marketId=canonicalUuid(marketId);key=canonicalKey(kind,key);
  actorId=canonicalUuid(actorId);token=canonicalUuid(token);
  if(!['claim','renew','release','takeover'].includes(operation))fail(400,'HUB_TASK_INVALID','Commande de réservation invalide.');
  if(operation==='takeover'&&!canTakeover)fail(403,'HUB_TASK_TAKEOVER_FORBIDDEN','Réattribution réservée à la direction autorisée.');
  if(kind==='relay_receipt'){
    const {rows}=await q.query("SELECT u.id FROM users u JOIN relais r ON r.id=u.relais_id WHERE u.id=$1 AND u.role='agent_relais' AND r.id=$2 AND r.market_id=$3",[actorId,key.split(':')[1],marketId]);
    if(rows.length!==1||operation==='takeover')fail(403,'HUB_TASK_RELAY_FORBIDDEN','Relais hors du périmètre de cet agent.');
  }
  if(['relay_cash','relay_sav'].includes(kind)){
    const {rows}=await q.query("SELECT u.id FROM users u JOIN relais r ON r.id=u.relais_id JOIN orders o ON o.relais_id=r.id AND o.market_id=r.market_id WHERE u.id=$1 AND u.role='agent_relais' AND r.is_active AND o.id=$2 AND o.market_id=$3",[actorId,key,marketId]);
    if(rows.length!==1||operation==='takeover')fail(403,'HUB_TASK_RELAY_FORBIDDEN','Relais hors du périmètre de cet agent.');
  }
  await resolve(q,marketId,kind,key);
  await serialize(q,marketId,kind,key);
  const scope=[marketId,kind,key];
  const {rows:[previous]}=await q.query('SELECT actor_id,session_token,expires_at>clock_timestamp() AS active FROM hub_task_leases WHERE market_id IS NOT DISTINCT FROM $1::uuid AND task_kind=$2 AND resource_key=$3 FOR UPDATE',scope);
  const own=previous&&String(previous.actor_id)===String(actorId)&&previous.session_token===token;
  if(operation==='release'){
    if(!own)return {released:false};
    await q.query('DELETE FROM hub_task_leases WHERE market_id IS NOT DISTINCT FROM $1::uuid AND task_kind=$2 AND resource_key=$3',scope);
    await audit(q,scope,actorId,previous.actor_id,'release');return {released:true};
  }
  if(operation==='renew'&&(!own||!previous.active))fail(409,'HUB_TASK_LEASE_LOST','Réservation expirée ou reprise. Relisez le dossier.');
  if(previous?.active&&!own&&operation!=='takeover')fail(409,'HUB_TASK_BUSY','Cette tâche est déjà prise en charge.');
  const {rows:[row]}=await q.query(`INSERT INTO hub_task_leases (market_id,task_kind,resource_key,actor_id,session_token,expires_at)
    VALUES ($1,$2,$3,$4,$5,clock_timestamp()+make_interval(secs=>$6))
    ON CONFLICT(market_id,task_kind,resource_key) DO UPDATE SET actor_id=EXCLUDED.actor_id,
      session_token=EXCLUDED.session_token,expires_at=EXCLUDED.expires_at,
      acquired_at=CASE WHEN hub_task_leases.session_token=EXCLUDED.session_token AND hub_task_leases.expires_at>clock_timestamp()
        THEN hub_task_leases.acquired_at ELSE clock_timestamp() END
    RETURNING expires_at`,[...scope,actorId,token,TTL]);
  if(operation==='takeover'||!own||!previous.active)await audit(q,scope,actorId,previous?.actor_id||null,operation==='takeover'?'takeover':'claim');
  return {mine:true,expires_at:row.expires_at};
}
async function audit(q,scope,actorId,previous,action){
  await q.query('INSERT INTO hub_task_lease_events(market_id,task_kind,resource_key,actor_id,previous_actor_id,action) VALUES($1,$2,$3,$4,$5,$6)',[...scope,actorId,previous,action]);
}
// Use on the same transaction client as the canonical gesture whenever possible.
// Legacy callers without a token remain compatible only when no live lease exists.
async function assertLease(q,{marketId,kind,key,actorId,token}){
  if(!KINDS.has(kind)||!key||(globalKind(kind)?marketId!==null:!marketId))fail(400,'HUB_TASK_INVALID','Contexte de tâche incomplet.');
  if(token&&!UUID.test(token))fail(400,'HUB_TASK_INVALID','Session de travail invalide.');
  marketId=canonicalUuid(marketId);key=canonicalKey(kind,key);
  actorId=canonicalUuid(actorId);token=canonicalUuid(token);
  await serialize(q,marketId,kind,key);
  const {rows:[row]}=await q.query(`SELECT actor_id,session_token FROM hub_task_leases
    WHERE market_id IS NOT DISTINCT FROM $1::uuid AND task_kind=$2 AND resource_key=$3 AND expires_at>clock_timestamp() FOR UPDATE`,[marketId,kind,key]);
  if(!row&&!token)return;
  if(!row||!token||String(row.actor_id)!==String(actorId)||row.session_token!==token)
    fail(409,'HUB_TASK_LEASE_REQUIRED','Tâche réservée ou réservation expirée. Actualisez le dossier.');
}
// V44_TASK_LEASE_TRANSACTION_V1: resolve scope from persisted POs, never from the HTTP body.
// Call on the same transaction client as the canonical business operation.
async function assertPoLeases(q,{kind,keys,actorId,token}){
  if(!['purchase','receipt'].includes(kind)||!Array.isArray(keys)||keys.some(k=>!UUID.test(k||'')))
    fail(400,'HUB_TASK_INVALID','Contexte de PO invalide.');
  if(token&&!UUID.test(token))fail(400,'HUB_TASK_INVALID','Session de travail invalide.');
  const ids=[...new Set(keys.map(k=>k.toLowerCase()))].sort();
  if(!ids.length)return;
  const {rows}=await q.query('SELECT id,market_id FROM purchase_orders WHERE id=ANY($1::uuid[]) ORDER BY id',[ids]);
  if(rows.length!==ids.length||rows.some((r,i)=>String(r.id).toLowerCase()!==ids[i]))
    fail(404,'HUB_TASK_NOT_FOUND','PO indisponible.');
  for(const row of rows){
    // Historical marketless PO cannot have a lease. Preserve the old tokenless path.
    if(!row.market_id){if(token)fail(400,'HUB_TASK_INVALID','Marché de PO non résolu.');continue;}
    await assertLease(q,{marketId:row.market_id,kind,key:row.id,actorId,token});
  }
}
module.exports={validate,list,listRelayReceipt,change,assertLease,assertPoLeases,TTL};
