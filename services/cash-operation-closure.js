/**
 * @komerce-arch
 * @role          cash-operation-closure
 * @domain        payment
 * @layer         service
 * @criticality   high
 * @inputs        authenticated actor, resolved market, original operation key and preparation
 * @outputs       durable terminal non-execution proof
 * @depends       none
 * @depends-note  migration 466 and caller-owned transaction
 * @used-by       services/cash-deposit-service.js, services/cash-custody-service.js, services/finance-accounting-workspace.js, routes/admin-finance-accounting-workspace.js
 * @db-read       market_delegation_audit, finance_operation_closures
 * @db-write      finance_operation_closures
 * @db-txn        caller-owned READ COMMITTED; same advisory key as writer
 * @doctrine      exact_preparation, fact_precedes_closure, late_writer_refused
 * @impact-areas  cash-reconciliation, finance-accounting
 * @version       2026-12
 */
'use strict';
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const families=Object.freeze({
 declare:{namespace:'cash-deposit-create',fields:['creation_operation_key'],allowed:['recipient_user_id','destination_id','declared_amount','declared_currency','reference','regularizes_deposit_ref'],target:'none'},
 receipt:{namespace:'cash-custody-receipt',fields:['receipt_operation_key'],allowed:['outcome','received_amount','proof_ref','reason'],target:'deposit'},
 control:{namespace:'cash-custody-receipt',fields:['receipt_operation_key'],allowed:['controlled_kmf','reason'],target:'deposit'},
 verify:{namespace:'cash-deposit-review',fields:['review_operation_key'],allowed:['notes'],target:'deposit'},
 dispute:{namespace:'cash-deposit-review',fields:['review_operation_key'],allowed:['reason'],target:'deposit'},
 reversal:{namespace:'cash-custody-reversal',fields:['reversal_operation_key','loss_operation_key'],allowed:['receipt_id','amount_kmf','reason'],target:'deposit'},
 loss:{namespace:'cash-custody-reversal',fields:['reversal_operation_key','loss_operation_key'],allowed:['holder_id','amount_kmf','reason'],target:'none'},
 reverse_loss:{namespace:'cash-custody-reversal',fields:['reversal_operation_key','loss_operation_key'],allowed:['amount_kmf','reason'],target:'uuid'}
});
function fail(code,message,status=409){return Object.assign(new Error(message),{code,status});}
const plain=x=>x&&typeof x==='object'&&!Array.isArray(x);
const scopeKey=(actor,market,key)=>[String(actor).toLowerCase(),String(market).toLowerCase(),key].join(':');
// Called AFTER the original writer's global advisory lock and exact replay lookup.
// A terminal decision belongs only to its authenticated actor and market.
async function assertOpen(db,namespace,key,actor,market){
 const {rows}=await db.query('SELECT operation_key FROM finance_operation_closures WHERE namespace=$1 AND operation_key=$2',[namespace,scopeKey(actor,market,key)]);
 if(rows.length)throw fail('cash_operation_closed','Cette clé de garde a été clôturée définitivement sans écriture.');
}
async function close(db,{type,key,actor,market,expectedActor,body}){
 const f=Object.hasOwn(families,type)?families[type]:null;
 if(!f||!UUID.test(key||'')||!UUID.test(actor||'')||!UUID.test(market||'')||actor!==expectedActor)
   throw fail('cash_closure_scope_invalid','Clé, acteur et marché serveur requis.',403);
 if(!plain(body)||Object.keys(body).sort().join(',')!=='acknowledgement,content,target'||body.acknowledgement!=='EXTERNAL_ACTION_RECONCILED'||!plain(body.content)||
   Object.keys(body.content).some(k=>!f.allowed.includes(k))||
   Object.values(body.content).some(v=>v!==null&&typeof v!=='number'&&typeof v!=='string'||typeof v==='string'&&v.length>2000||typeof v==='number'&&!Number.isFinite(v))||
   (f.target==='none'?body.target!==null:f.target==='uuid'?!UUID.test(body.target||''):typeof body.target!=='string'||!body.target||body.target.length>200))
   throw fail('cash_closure_invalid','Préparation et rapprochement explicites requis.',400);
 const request={type,target:body.target,content:body.content};
 // Use original key without normalising it: the writer's lock and audit use it verbatim.
 await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',[f.namespace+':'+key]);
 const prior=await db.query('SELECT 1 FROM market_delegation_audit WHERE '+f.fields.map((field,i)=>'payload_after->>($'+(i+2)+'::text)=$1').join(' OR ')+' LIMIT 1',[key,...f.fields]);
 if(prior.rows.length)throw fail('cash_operation_has_fact','Un fait existe pour cette clé. Relire la preuve ; aucune clôture.');
 const scoped=scopeKey(actor,market,key);
 const {rows:[existing]}=await db.query('SELECT *,request=$3::jsonb AS same_request FROM finance_operation_closures WHERE namespace=$1 AND operation_key=$2',[f.namespace,scoped,JSON.stringify(request)]);
 let row=existing;
 if(row){
   if(row.same_request!==true||row.actor_id!==actor||row.market_id!==market||row.action!=='CASH_'+type.toUpperCase())throw fail('cash_closure_conflict','Clé déjà clôturée avec un autre contenu.');
 }else{
   const result=await db.query('INSERT INTO finance_operation_closures(namespace,operation_key,actor_id,market_id,action,request) VALUES($1,$2,$3::uuid,$4::uuid,$5,$6::jsonb) RETURNING *',[f.namespace,scoped,actor,market,'CASH_'+type.toUpperCase(),JSON.stringify(request)]);
   row=result.rows[0];
 }
 return {status:'CLOSED_NOT_EXECUTED',operation_key:key,actor_id:row.actor_id,market_id:row.market_id,request:row.request,closed_at:row.closed_at};
}
module.exports={assertOpen,close};
