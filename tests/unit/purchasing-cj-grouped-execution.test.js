'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief CJ grouped submission: exact plan, provider mutation outside SQL transaction, durable evidence before sent, fail-closed paths.
 */
const assert=require('node:assert/strict');
const mockReserve=jest.fn(async()=>({reserved:1}));
jest.mock('../../services/hub-opaque-labels',()=>({reservePurchaseOrderLabels:(...a)=>mockReserve(...a)}));
const {executeGroupedCj}=require('../../services/purchasing-cj-grouped-execution');
function fixture(opts={}){
 const po={id:'PO-1',supplier_id:'supplier-1',procurement_hub_ref:'DXB',trigger_mode:'auto',status:'draft'};
 const identity={provider:'cj',version:1,payload:{pid:'PID',vid:'VID',variant_sku:'SKU'}};
 const line={id:'line-1',product_sku_id:'sku-1',supplier_sku:'SKU',supplier_unit_ref:'VID',supplier_order_identity:identity,quantity:1,supplier_unit_price:'2.25',supplier_currency:'USD',simulation_scope:null};
 const readiness={ready:true,provider:'cj',canonical_unit:{id:'unit'},supplier_unit_ref:'VID',identity,money:{unit_price:2.25,currency:'USD'},preflight:{ready:true,evidence:{auto_order_ready:true,supplier_unit_ref:'VID',supplier_sku:'SKU',stock_available:3,unit_price:2.25,currency:'USD'}}};
 const context={execution_key:po.id,order_number:'KOM-PO-'+po.id,procurement_hub_ref:'DXB',procurement_destination:{country_code:'AE'},certification_environment:'SANDBOX',env:{KOMERCE_CJ_AUTO_ORDER_ENABLED:'1'}};
 const calls=[];let inTx=false,stored=false,updated=false;let committed=false;
 const client={async query(sql,params){
  if(sql==='BEGIN'){assert(!inTx);inTx=true;calls.push('begin');return {rows:[]};}
  if(sql==='COMMIT'){assert(inTx);inTx=false;calls.push('commit');if(stored&&updated)committed=true;return {rows:[]};}
  if(sql==='ROLLBACK'){inTx=false;stored=false;updated=false;calls.push('rollback');return {rows:[]};}
  if(sql.includes('pg_try_advisory_lock')){calls.push('lock');return {rows:[{locked:!opts.busy}]};}
  if(sql.includes('pg_advisory_unlock')){calls.push('unlock');return {rows:[{unlocked:true}]};}
  if(sql.includes('FROM supplier_execution_orders'))return {rows:opts.existing?[{id:'exists'}]:[]};
  if(sql.startsWith('SELECT id FROM purchase_lines'))return {rows:[{id:line.id}]};
  if(sql.startsWith('UPDATE purchase_orders')){assert(inTx&&stored);assert.equal(params[2],'CJ-1');calls.push('mark-sent');updated=true;return {rows:opts.noUpdate?[]:[{id:po.id}]};}
  throw Error('unexpected SQL '+sql);
 },release(){calls.push('release');}};
 const fail=(status,code,message)=>Object.assign(Error(message),{status,code});
 const deps={db:{getClient:async()=>client},fail,lockGroupedPo:async()=>po,assertCommitmentAuthorized:async()=>{if(opts.noAuth)throw fail(409,'NO_AUTH','No authorization')},
 assertCommercialPurchaseItem:async()=>{},commercialRead:async()=>({rows:[opts.drift?{...line,quantity:2}:line]}),hasBlockingAmbiguity:async()=>!!opts.blocking,
 adapters:{cj:{supports_idempotent_replay:true}},executeBoundary:async(args)=>{assert(!inTx);assert.equal(args.context.order_number,'KOM-PO-'+po.id);calls.push('provider');return opts.boundaryFailure?{crossed:false,place_order_invoked:!!opts.ambiguous,reason:'BLOCKED'}:{crossed:true,place_order_invoked:true,provider:'cj',result:{provider:'cj',supplier_order_id:'CJ-1',order_number:context.order_number,commitment_verdict:'created_unpaid',exact_vid_verified:!opts.wrongVid,exact_quantity_verified:true,payment_invoked:false,confirmation_invoked:false,readback_status:'UNPAID'}};},
 persist:async(c,p)=>{assert(inTx);assert.equal(p.purchaseLineId,line.id);assert.equal(p.quantity,1);calls.push('persist');if(opts.persistFailure)throw Error('PERSIST_FAILED');stored=true;},
 recordAmbiguity:async(c,p)=>{assert(!inTx);assert.equal(p.replayBlocked,false);calls.push('ambiguity');}};
 if(opts.disabled)context.env.KOMERCE_CJ_AUTO_ORDER_ENABLED='0';
 return {plan:{po,line,readiness,context,actorId:'actor'},deps,calls,committed:()=>committed};
}
async function runCases(){
 let count=0;
 let f=fixture();let out=await executeGroupedCj(f.plan,f.deps);assert(out.place_order_invoked&&f.committed());assert.equal(JSON.stringify(mockReserve.mock.calls.map(c=>c[1])),'[{"purchaseOrderId":"PO-1","actorId":"actor"}]');assert(f.calls.indexOf('commit')<f.calls.indexOf('provider'));assert(f.calls.indexOf('provider')<f.calls.indexOf('persist'));assert(f.calls.indexOf('persist')<f.calls.indexOf('mark-sent'));count++;console.log('[VERT] CREATE_READBACK_PERSIST_BEFORE_SENT');
 for(const [opt,code] of [[{disabled:true},'CJ_EXECUTION_NOT_AUTHORIZED'],[{busy:true},'CJ_EXECUTION_IN_PROGRESS'],[{noAuth:true},'NO_AUTH'],[{drift:true},'CJ_GROUPED_LINE_CHANGED'],[{existing:true},'CJ_EXECUTION_REVIEW_REQUIRED'],[{blocking:true},'CJ_EXECUTION_REVIEW_REQUIRED']]){f=fixture(opt);await assert.rejects(executeGroupedCj(f.plan,f.deps),e=>e.code===code);assert(!f.calls.includes('provider')&&!f.calls.includes('mark-sent'));count++;console.log('[VERT] '+code);}
 for(const opt of [{boundaryFailure:true},{boundaryFailure:true,ambiguous:true},{wrongVid:true},{persistFailure:true},{noUpdate:true}]){f=fixture(opt);await assert.rejects(executeGroupedCj(f.plan,f.deps));assert(!f.committed());if(opt.ambiguous||opt.wrongVid)assert(f.calls.includes('ambiguity'));if(!opt.noUpdate)assert(!f.calls.includes('mark-sent'));count++;console.log('[VERT] NEGATIVE '+JSON.stringify(opt));}
 assert.equal(count,12);console.log('CJ_GROUPED_CANDIDATE_UNIT_PASS '+count+'/12');
}
if(typeof test==='function') test('CJ grouped execution: 12 isolated scenarios',runCases);
else runCases().catch(err=>{console.error(err);process.exitCode=1;});
