'use strict';
/**
 * @komerce-arch
 * @role          durable-refund-independent-observation-oracle
 * @domain        audit
 * @layer         tool
 * @criticality   high
 * @inputs        staged ordered observations, original capture, PSP trace and ledger rows
 * @outputs       observed invariant violations, never deployment certification
 * @depends       tools/business-auditor/v22-financial-invariants.js
 * @doctrine      original_capture, exact_ledger_evidence, no_blind_retry, no_fake_green
 * Read-only pure evaluator; does not execute services or authenticate evidence.
 * Historical V28/V38 calibration and its truth set are deliberately untouched.
 */
const {checkFinancialSchedule}=require('./v22-financial-invariants');
const MODES=Object.freeze(['AB','BA','UNKNOWN_REPLAY']);
const fail=s=>{throw Error('FIN_DURABLE_EVIDENCE_ERROR: '+s)};
const cents=(x)=>{
 const v=String(x??'');
 if(!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(v))fail('invalid EUR amount');
 const [w,d='']=v.split('.'),n=Number(w)*100+Number(d.padEnd(2,'0'));
 if(!Number.isSafeInteger(n))fail('unsafe EUR amount');
 return n;
};
const integer=x=>{if(!Number.isSafeInteger(x)||x<0)fail('invalid KMF amount');return x};
function inspect(record){
 if(record?.contract!=='komerce-durable-finance-observation/v1'||
 !MODES.includes(record.mode)||!/^[a-f0-9]{40}$/.test(record.sourceSha||'')||
 !record.capture?.orderId||!record.capture?.marketId||!record.capture?.captureRef||
 record.capture.currency!=='EUR'||!record.requestKey||
 !Array.isArray(record.steps)||!Array.isArray(record.pspPosts)||!Array.isArray(record.pspGets)||
 !Array.isArray(record.intents)||!Array.isArray(record.refunds)||!Array.isArray(record.walletCredits)||
 !record.finalOrder||record.finalOrder.id!==record.capture.orderId)
  fail('incomplete observation');
 const {capture:c,mode}=record, cap=cents(c.amountEur), kmf=integer(c.amountKmf);
 if(!cap||!kmf)fail('capture absent');
 const expectedSteps=mode==='AB'?['CANCEL','PAYPAL']:mode==='BA'?['PAYPAL','CANCEL','REPLAY']:['PAYPAL','REPLAY'];
 if(record.steps.map(s=>s.action).join('|')!==expectedSteps.join('|')||
 record.steps.some(s=>!Number.isInteger(s.http)||s.http<100||s.http>599))
  fail('wrong schedule or incomplete action responses');
 const scoped=[...record.intents,...record.refunds,...record.walletCredits];
 if(scoped.some(x=>x.orderId!==c.orderId||x.marketId!==c.marketId||!x.id))
  fail('unscoped evidence');
 if([record.intents,record.refunds,record.walletCredits].some(a=>new Set(a.map(x=>x.id)).size!==a.length))
  fail('duplicate evidence identifiers');
 if(record.pspPosts.some(p=>!p.requestKey||p.captureRef!==c.captureRef||p.currency!=='EUR'||
 !['COMPLETED','UNKNOWN'].includes(p.outcome)||!cents(p.amountEur)||
 (p.outcome==='COMPLETED'&&!p.refundId))||
 record.pspGets.some(g=>!g.refundId||!g.captureRef||!g.currency||!g.status||!cents(g.amountEur)))
  fail('incomplete provider evidence');
 const wallet=record.walletCredits.reduce((n,x)=>n+integer(x.amountKmf),0);
 const completed=record.refunds.filter(x=>x.status==='completed');
 const signals=new Set(),mark=(b,s)=>{if(b)signals.add(s)};
 mark(record.pspPosts.length>1,'D1_SECOND_PSP_POST');
 mark(completed.reduce((n,x)=>n+cents(x.amountEur),0)>cap,'D2_LEDGER_EXCEEDS_CAPTURE');
 // Original V22 oracle remains the independent economic check for confirmed
 // provider effects. Unknown effects are NOT treated as zero or confirmed.
 const legacy=checkFinancialSchedule({
  mode:mode==='BA'?'BA':'AB',capture:{eur:cap/100,kmf},
  outcomes:{paypal:{http:record.steps.find(s=>s.action==='PAYPAL').http}},
  state:{refunds:completed.map(x=>({refund_method:x.method,status:x.status,
    stripe_refund_id:x.providerRef,amount_eur:cents(x.amountEur)/100})),
   walletCreditKmf:wallet,pspEvents:record.pspPosts.filter(p=>p.outcome==='COMPLETED')
    .map(p=>({id:p.refundId,amountEur:cents(p.amountEur)/100}))}
 });
 legacy.signals.forEach(s=>signals.add(s));
 for(const post of record.pspPosts){
  const intent=record.intents.find(i=>i.provider==='paypal'&&i.captureRef===c.captureRef&&
   i.operationKey==='paypal:admin:'+record.requestKey&&post.requestKey==='kmr-ref-'+i.id&&
   cents(i.amountEur)===cents(post.amountEur));
  mark(!intent,'D3_PSP_POST_WITHOUT_MATCHING_INTENT');
  const get=record.pspGets.find(g=>g.refundId===post.refundId&&g.captureRef===c.captureRef&&
   g.currency==='EUR'&&g.status==='COMPLETED'&&cents(g.amountEur)===cents(post.amountEur));
  if(post.outcome==='COMPLETED'){
   mark(!get||intent?.status!=='confirmed'||intent?.providerRef!==post.refundId,
    'D4_SETTLEMENT_WITHOUT_VERIFIED_PROVIDER_EVIDENCE');
   mark(!completed.some(r=>r.method==='paypal'&&r.providerRef===post.refundId&&
    cents(r.amountEur)===cents(post.amountEur)),'D5_MISSING_EXACT_PROVIDER_LEDGER');
  }else{
   mark(wallet!==0||completed.length!==0||record.finalOrder.paymentStatus==='refunded'||
    record.finalOrder.status==='refunded'||intent?.status!=='unknown','D6_UNKNOWN_EFFECT_SETTLED_OR_FALLBACK');
  }
 }
 if(mode==='AB'){
  mark(record.steps[0].http!==200||record.finalOrder.status!=='cancelled','D7_CANCEL_NOMINAL_NOT_PROVEN');
  mark(![409,422].includes(record.steps[1].http)||
   !['REFUND_LEGACY_RECONCILIATION_REQUIRED','REFUND_PAYMENT_NOT_CONFIRMED'].includes(record.steps[1].code),
   'D8_SECOND_REFUND_REFUSAL_NOT_PROVEN');
  mark(record.pspPosts.length!==0||record.intents.length!==0,'D9_PSP_AFTER_LEGACY_REFUND');
  mark(wallet!==kmf||completed.length!==1||completed[0]?.method!=='wallet_credit'||
   cents(completed[0]?.amountEur??'0')!==cap,'D10_LEGACY_CREDIT_NOT_EXACT');
 }else if(mode==='BA'){
  mark(record.steps[0].http!==200||record.steps[1].http!==422||record.steps[2].http!==200,
   'D11_CONFIRMED_AND_REPLAY_SCHEDULE_NOT_PROVEN');
  mark(record.pspPosts.length!==1||record.pspPosts[0]?.outcome!=='COMPLETED'||
   cents(record.pspPosts[0]?.amountEur??'0')!==cap||record.intents.length!==1||
   completed.length!==1||wallet!==0||record.finalOrder.status!=='refunded'||
   record.finalOrder.paymentStatus!=='refunded','D12_CONFIRMED_REFUND_NOT_EXACT');
 }else{
  mark(record.steps.some(s=>s.http!==202)||record.pspPosts.length!==1||
   record.pspPosts[0]?.outcome!=='UNKNOWN'||record.intents.length!==1||
   wallet!==0||completed.length!==0||record.finalOrder.paymentStatus!=='paid'||
   record.finalOrder.status==='refunded','D13_UNKNOWN_REPLAY_NOT_PROVEN');
 }
 return {contract:'komerce-durable-finance-oracle/v1',sourceSha:record.sourceSha,mode,
  signals:[...signals],observationVerdict:signals.size?'BUSINESS_CONTRADICTION':'OBSERVATION_CONFORMS',
  confirmedEconomicOutflowCents:legacy.totalRefundValueCents,
  unknownProviderEffects:record.pspPosts.filter(p=>p.outcome==='UNKNOWN').length,
  evidenceAuthenticityVerified:false,physicalExecutionProven:false,certificationAuthorized:false};
}
module.exports={inspect,MODES};
