'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {frozenSelection,inspectCase,rejectFakeFix,REGISTRY,DURABLE_REGISTRY,REASSIGN_REGISTRY}=require('./v28-proof-adapters');
function financial(mode){
 return {mode,capture:{eur:20,kmf:10000},simulation:'PAYPAL_FETCH_STRICT_NO_EXTERNAL_NETWORK',
  authMiddlewareExecuted:false,localCloneVerified:true,
  outcomes:{paypal:{http:mode==='BA'?200:200}},
  state:{refunds:mode==='BA'?[{refund_method:'paypal',status:'completed',
    stripe_refund_id:'pp1',amount_eur:20}]:[],
   pspEvents:[{id:'pp1',amountEur:20}],walletCreditKmf:mode==='BA'?0:10000}};
}
function logistics(mode){
 const nominal=mode==='NOMINAL';
 return {mode,realOwnerCalled:true,realCanonicalSchema:true,noProductionTouch:true,
  authMiddlewareExecuted:false,sessionCount:2,ownerInsertCalls:1,
  actualIndexes:[{name:'unique_order_item_per_parcel',
   definition:'CREATE UNIQUE INDEX unique_order_item_per_parcel ON parcel_items (order_item_id)'}],
  fixture:{itemCount:1},ownerInserted:nominal?1:0,physicalRows:[nominal?1:0],
  before:{activeCount:0},after:{activeCount:nominal?1:0,openCount:nominal?1:0},
  response:{success:true,items_assigned:1}};
}
test('selection freezes ordered cross-domain interleaving under fixed budget',()=>{
 assert.deepEqual(frozenSelection({maxCases:4}).selected.map(c=>c.id),[
  'FIN-REFUND-BA','LOG-PARCEL-NOMINAL','FIN-REFUND-AB','LOG-PARCEL-CANCELLED']);
 assert.equal(frozenSelection({maxCases:2}).selected.length,2);
 assert.equal(frozenSelection({maxCases:4,domains:['logistics']}).selected.length,2);
 const a=frozenSelection({maxCases:4}),b=frozenSelection({maxCases:4});
 assert.equal(a.hash,b.hash);
 assert.equal(a.selectionKind,'FROZEN_CALIBRATION_REGISTRY_NOT_GENERAL_AUTO_DISCOVERY');
});
test('reject unsupported or unlimited experiment selection',()=>{
 for(const q of [{maxCases:5},{maxCases:0},{maxCases:1.5},
   {domains:['inventory']},{domains:['finance','finance']}])
  assert.throws(()=>frozenSelection(q),/V28_TOOL_ERROR/);
});
test('physical financial nominal BA and economically bad AB are distinguished',()=>{
 const yes=inspectCase(REGISTRY[0],financial('BA'));
 assert.equal(yes.result,'PASS_WITH_EVIDENCE');
 assert.equal(yes.quantified.economicOutflowCents,2000);
 const bug=inspectCase(REGISTRY[2],financial('AB'));
 assert.equal(bug.result,'BUSINESS_VIOLATION');
 assert.ok(bug.signals.includes('I1_ECONOMIC_REFUNDS_EXCEED_CAPTURE'));
});
test('independent financial oracle catches forged additional PSP refund',()=>{
 const mutated=rejectFakeFix(REGISTRY[0],financial('BA'));
 assert.ok(mutated.signals.includes('I1_ECONOMIC_REFUNDS_EXCEED_CAPTURE'));
 assert.ok(mutated.signals.includes('I2_PSP_REFUND_MISSING_FROM_LEDGER'));
});
test('real parcel nominal and cancelled membership have opposite verdicts',()=>{
 assert.equal(inspectCase(REGISTRY[1],logistics('NOMINAL')).result,'PASS_WITH_EVIDENCE');
 const bad=inspectCase(REGISTRY[3],logistics('CANCELLED_MEMBERSHIP'));
 assert.equal(bad.result,'BUSINESS_VIOLATION');
 assert.ok(bad.signals.includes('L3_ORDER_NOT_IN_EXACTLY_ONE_ACTIVE_PARCEL'));
});
test('counterfeit count fix does not conceal missing active parcel',()=>{
 const r=rejectFakeFix(REGISTRY[3],logistics('CANCELLED_MEMBERSHIP'));
 assert.ok(r.signals.includes('L3_ORDER_NOT_IN_EXACTLY_ONE_ACTIVE_PARCEL'));
 assert.ok(r.signals.includes('L2_SUCCESS_WITHOUT_WRITE_OR_IDEMPOTENT_CLASSIFICATION'));
});
test('oracle fails closed on missing actual owner or canonical schema proof',()=>{
 const x=logistics('NOMINAL');x.realOwnerCalled=false;
 assert.throws(()=>inspectCase(REGISTRY[1],x),/V27_ORACLE_TOOL_ERROR|V28_TOOL_ERROR/);
});
test('financial test cannot claim live authentication',()=>{
 const x=financial('BA');x.authMiddlewareExecuted=true;
 assert.throws(()=>inspectCase(REGISTRY[0],x),/V28_TOOL_ERROR/);
});

test('durable refund calibration requires exactly one economic outflow and verified outcomes',()=>{
 const intentId='11111111-2222-4333-8444-555555555555';
 const ba={...financial('BA'),durableAuthorityExecuted:true,
  outcomes:{paypal:{http:200},replay:{http:200},cancel:{http:422}},
  state:{refunds:[{refund_method:'paypal',status:'completed',stripe_refund_id:'pp1',amount_eur:20,amount_kmf:10000}],
   walletCreditKmf:0,pspEvents:[{id:'pp1',amountEur:20,key:'kmr-ref-'+intentId}],
   providerReads:['pp1'],intents:[{id:intentId,provider:'paypal',status:'confirmed',provider_ref:'pp1',amount_eur:20}],
   order:{status:'refunded',payment_status:'refunded'}}};
 const ab={...financial('AB'),durableAuthorityExecuted:true,
  outcomes:{cancel:{http:200},paypal:{http:409,error:'REFUND_LEGACY_RECONCILIATION_REQUIRED'},
   replay:{http:409,error:'REFUND_LEGACY_RECONCILIATION_REQUIRED'}},
  state:{refunds:[{refund_method:'wallet_credit',status:'completed',amount_eur:20,amount_kmf:10000}],
   walletCreditKmf:10000,pspEvents:[],providerReads:[],intents:[],order:{status:'cancelled'}}};
 for(const [entry,record] of [[DURABLE_REGISTRY[0],ba],[DURABLE_REGISTRY[1],ab]]){
  assert.equal(inspectCase(entry,record).result,'PASS_WITH_EVIDENCE');
  assert.ok(rejectFakeFix(entry,record).signals.includes('I1_ECONOMIC_REFUNDS_EXCEED_CAPTURE'));
  const failed=structuredClone(record);failed.outcomes.paypal.http=500;
  assert.throws(()=>inspectCase(entry,failed),/V28_DURABLE_PROOF_MISSING/);
 }
 const noRead=structuredClone(ba);noRead.state.providerReads=[];
 assert.throws(()=>inspectCase(DURABLE_REGISTRY[0],noRead),/V28_DURABLE_PROOF_MISSING/);
 const zero=structuredClone(ab);zero.state.walletCreditKmf=0;
 assert.throws(()=>inspectCase(DURABLE_REGISTRY[1],zero),/V28_DURABLE_PROOF_MISSING/);
});

test('repaired parcel case demands one traced active membership; every partial fix stays red',()=>{
 const entry=REASSIGN_REGISTRY[0],from='old',to='open';
 const ok={...logistics('CANCELLED_MEMBERSHIP'),ownerInserted:1,physicalRows:[1],ownerInsertCalls:1,
  response:{success:true,items_assigned:1},cancelledParcelStatusAfter:'cancelled',
  before:{activeCount:0,openCount:0,membership:[{parcelId:from,status:'cancelled',quantity:1}]},
  after:{activeCount:1,openCount:1,membership:[{parcelId:to,status:'preparation',quantity:1}]},
  reassignmentTrace:['item_reassigned_out','item_reassigned_in'].map((type,i)=>({type,
   parcelId:i?to:from,from,to,reason:'parcel_cancelled',releasedQuantity:1}))};
 assert.equal(inspectCase(entry,ok).result,'PASS_WITH_EVIDENCE');
 assert.ok(rejectFakeFix(entry,ok).signals.includes('L3_ORDER_NOT_IN_EXACTLY_ONE_ACTIVE_PARCEL'));
 const broken=change=>{const x=structuredClone(ok);change(x);return ()=>inspectCase(entry,x)};
 assert.throws(broken(x=>{x.reassignmentTrace=[]}),/V28_REASSIGN_PROOF_MISSING/);
 assert.throws(broken(x=>{x.reassignmentTrace.pop()}),/V28_REASSIGN_PROOF_MISSING/);
 assert.throws(broken(x=>{x.cancelledParcelStatusAfter='preparation'}),/V28_REASSIGN_PROOF_MISSING/);
 assert.throws(broken(x=>{x.after.membership.push({parcelId:from,status:'cancelled',quantity:1})}),/V28_REASSIGN_PROOF_MISSING/);
 assert.throws(broken(x=>{x.after.activeCount=2}),/V28_PROOF_DRIFT/);
 assert.throws(broken(x=>{x.ownerInserted=0;x.physicalRows=[0]}),/V28_PROOF_DRIFT/);
});
