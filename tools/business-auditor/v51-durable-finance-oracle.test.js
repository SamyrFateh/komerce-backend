'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {inspect}=require('./v51-durable-finance-oracle');
const scope={orderId:'ORDER',marketId:'KM'};
const id='11111111-2222-4333-8444-555555555555';
function fixture(mode){
 const r={contract:'komerce-durable-finance-observation/v1',sourceSha:'a'.repeat(40),
 mode,capture:{...scope,captureRef:'CAP',currency:'EUR',amountEur:'20.00',amountKmf:10000},
 requestKey:'audit-finance-01',steps:[],pspPosts:[],pspGets:[],intents:[],refunds:[],walletCredits:[],
 finalOrder:{id:'ORDER',status:'ordered',paymentStatus:'paid'}};
 if(mode==='AB'){
  r.steps=[{action:'CANCEL',http:200},{action:'PAYPAL',http:409,code:'REFUND_LEGACY_RECONCILIATION_REQUIRED'}];
  r.finalOrder.status='cancelled';r.walletCredits=[{...scope,id:'W',amountKmf:10000}];
  r.refunds=[{...scope,id:'R',method:'wallet_credit',status:'completed',amountEur:'20.00'}];
 }else{
  const unknown=mode==='UNKNOWN_REPLAY';
  r.steps=unknown?[{action:'PAYPAL',http:202},{action:'REPLAY',http:202}]:
   [{action:'PAYPAL',http:200},{action:'CANCEL',http:422},{action:'REPLAY',http:200}];
  r.pspPosts=[{captureRef:'CAP',currency:'EUR',amountEur:'20.00',
    requestKey:'kmr-ref-'+id,outcome:unknown?'UNKNOWN':'COMPLETED',refundId:unknown?null:'PP1'}];
  r.intents=[{...scope,id,provider:'paypal',captureRef:'CAP',operationKey:'paypal:admin:'+r.requestKey,
   amountEur:'20.00',status:unknown?'unknown':'confirmed',providerRef:unknown?null:'PP1'}];
  if(!unknown){
   r.finalOrder={id:'ORDER',status:'refunded',paymentStatus:'refunded'};
   r.pspGets=[{refundId:'PP1',captureRef:'CAP',currency:'EUR',amountEur:'20.00',status:'COMPLETED'}];
   r.refunds=[{...scope,id:'R',method:'paypal',status:'completed',amountEur:'20.00',providerRef:'PP1'}];
  }
 }
 return r;
}
test('three current expected schedules; synthetic observations cannot certify anything',()=>{
 for(const mode of ['AB','BA','UNKNOWN_REPLAY']){
  const r=inspect(fixture(mode));
  assert.deepEqual(r.signals,[]);
  assert.equal(r.observationVerdict,'OBSERVATION_CONFORMS');
  assert.equal(r.certificationAuthorized,false);
  assert.equal(r.physicalExecutionProven,false);
 }
});
test('independent oracle rejects double PSP and mixed wallet payout',()=>{
 const r=fixture('BA');r.pspPosts.push({...r.pspPosts[0],refundId:'PP2'});
 r.walletCredits.push({...scope,id:'W',amountKmf:10000});
 const out=inspect(r);
 assert.ok(out.signals.includes('D1_SECOND_PSP_POST'));
 assert.ok(out.signals.includes('I1_ECONOMIC_REFUNDS_EXCEED_CAPTURE'));
 assert.ok(out.signals.includes('I2_PSP_REFUND_MISSING_FROM_LEDGER'));
});
test('confirmed status cannot replace verified provider GET or exact journal',()=>{
 const r=fixture('BA');r.pspGets[0].captureRef='WRONG';r.refunds=[];
 const signals=inspect(r).signals;
 assert.ok(signals.includes('D4_SETTLEMENT_WITHOUT_VERIFIED_PROVIDER_EVIDENCE'));
 assert.ok(signals.includes('D5_MISSING_EXACT_PROVIDER_LEDGER'));
});
test('unknown outcome must never become wallet credit or another POST',()=>{
 const r=fixture('UNKNOWN_REPLAY');r.walletCredits.push({...scope,id:'W',amountKmf:10000});
 r.pspPosts.push({...r.pspPosts[0]});
 const signals=inspect(r).signals;
 assert.ok(signals.includes('D1_SECOND_PSP_POST'));
 assert.ok(signals.includes('D6_UNKNOWN_EFFECT_SETTLED_OR_FALLBACK'));
});
test('legacy refund is a refusal, not an unexplained 500 or an arbitrary 409',()=>{
 const r=fixture('AB');r.steps[1].http=500;r.steps[1].code='OTHER';
 assert.ok(inspect(r).signals.includes('D8_SECOND_REFUND_REFUSAL_NOT_PROVEN'));
});
test('incomplete or cross-market evidence is rejected, not converted to zero',()=>{
 const r=fixture('BA');r.intents[0].marketId='OTHER';
 assert.throws(()=>inspect(r),/unscoped evidence/);
 const missing=fixture('BA');delete missing.walletCredits;
 assert.throws(()=>inspect(missing),/incomplete observation/);
});
