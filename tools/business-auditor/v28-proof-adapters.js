'use strict';
/**
 * V2.8 portable physical adapters, registered BEFORE any database work.
 * The same existing independent oracles used by V2.2 and V2.7 are imported;
 * service responses must NEVER define their own expected values.
 * Each case gets a fresh full PostgreSQL clone with strict local guards.
 */
const cp=require('node:child_process'),path=require('node:path'),crypto=require('node:crypto');
const {withClone}=require('./v16-cloned-database');
const {assertLocalTestTarget}=require('./cli');
const {checkFinancialSchedule}=require('./v22-financial-invariants');
const {checkMembership}=require('./v27-logistics-oracle');
const ROOT=path.resolve(__dirname,'../..');
const REGISTRY=Object.freeze([
 Object.freeze({id:'FIN-REFUND-BA',domain:'finance',mode:'BA',fixture:'refund',
   service:'routes/orders/cancel.js + services/payment-paypal.js',expect:'PASS_WITH_EVIDENCE',
   businessRule:'Total economic payouts <= capture; PSP refunds traceable'}),
 Object.freeze({id:'LOG-PARCEL-NOMINAL',domain:'logistics',mode:'NOMINAL',fixture:'parcel',
   service:'services/auto-parcel.js',expect:'PASS_WITH_EVIDENCE',
   businessRule:'New membership returns one assigned item, active parcel exists'}),
 Object.freeze({id:'FIN-REFUND-AB',domain:'finance',mode:'AB',fixture:'refund',
   service:'routes/orders/cancel.js + services/payment-paypal.js',expect:'BUSINESS_VIOLATION',
   businessRule:'Cancel wallet followed by PSP refund must not pay twice'}),
 Object.freeze({id:'LOG-PARCEL-CANCELLED',domain:'logistics',mode:'CANCELLED_MEMBERSHIP',
   fixture:'parcel',service:'services/auto-parcel.js',expect:'BUSINESS_VIOLATION',
   businessRule:'Cancelled parcel membership never counts as active coverage'})
]);
// Versioned replacement for the historical (known-bug) PayPal calibration.
const DURABLE_REGISTRY=Object.freeze([
 Object.freeze({id:'FIN-REFUND-BA-DURABLE',domain:'finance',mode:'BA',fixture:'refund',
   service:'routes/orders/cancel.js + services/paypal-refund-authority.js',expect:'PASS_WITH_EVIDENCE',
   businessRule:'Verified PSP refund and exact replay; subsequent cancellation cannot pay again'}),
 Object.freeze({id:'FIN-REFUND-AB-DURABLE',domain:'finance',mode:'AB',fixture:'refund',
   service:'routes/orders/cancel.js + services/paypal-refund-authority.js',expect:'PASS_WITH_EVIDENCE',
   businessRule:'Committed wallet refund blocks PSP and repeat PSP request'})
]);
// Versioned replacement for the historical (known-bug, #2949) cancelled-parcel calibration.
// The historical ID keeps its VIOLATION expectation; this one demands the full repaired effect.
const REASSIGN_REGISTRY=Object.freeze([
 Object.freeze({id:'LOG-PARCEL-CANCELLED-REASSIGNED',domain:'logistics',mode:'CANCELLED_MEMBERSHIP',
   fixture:'parcel',service:'services/auto-parcel.js + services/parcel-item-mutation-service.js',
   expect:'PASS_WITH_EVIDENCE',
   businessRule:'Item of a cancelled parcel moves to exactly one active parcel, traced on both'})
]);
const isReassign=entry=>REASSIGN_REGISTRY.some(x=>x.id===entry.id);
function assertReassigned(raw,oracle){
 const before=raw.before?.membership||[],after=raw.after?.membership||[],trace=raw.reassignmentTrace||[];
 const from=before[0]?.parcelId,to=after[0]?.parcelId;
 const one=(type,parcel)=>trace.filter(e=>e.type===type&&e.parcelId===parcel&&
  e.from===from&&e.to===to&&e.reason==='parcel_cancelled'&&e.releasedQuantity===before[0].quantity).length===1;
 if(oracle.violation||raw.ownerInserted!==1||raw.response?.items_assigned!==1||
   raw.before?.activeCount!==0||before.length!==1||before[0].status!=='cancelled'||
   raw.after?.activeCount!==1||raw.after?.openCount!==1||after.length!==1||after[0].status==='cancelled'||
   from===to||after[0].quantity!==before[0].quantity||trace.length!==2||
   !one('item_reassigned_out',from)||!one('item_reassigned_in',to)||
   raw.cancelledParcelStatusAfter!=='cancelled')
  throw Error('V28_REASSIGN_PROOF_MISSING: '+JSON.stringify({before,after,trace,signals:oracle.signals}));
}
const isDurable=entry=>DURABLE_REGISTRY.some(x=>x.id===entry.id);
function assertDurable(entry,raw,oracle){
 const {state,outcomes}=raw,events=state.pspEvents,reads=state.providerReads,intents=state.intents;
 const bad=()=>{throw Error('V28_DURABLE_PROOF_MISSING '+entry.id+': '+JSON.stringify({outcomes,state}))};
 if(raw.durableAuthorityExecuted!==true||!Array.isArray(reads)||!Array.isArray(intents)||
   oracle.totalRefundValueCents!==2000||oracle.capturedCents!==2000||oracle.violation||
   state.refunds.length!==1||state.refunds[0].status!=='completed'||
   Number(state.refunds[0].amount_eur)!==20||Number(state.refunds[0].amount_kmf)!==10000)bad();
 if(entry.mode==='BA'){
  const intent=intents[0],event=events[0];
  if(outcomes.paypal?.http!==200||outcomes.replay?.http!==200||outcomes.cancel?.http!==422||
    state.order.status!=='refunded'||state.order.payment_status!=='refunded'||
    state.walletCreditKmf!==0||events.length!==1||reads.length!==1||reads[0]!==event.id||
    intents.length!==1||intent.status!=='confirmed'||intent.provider!=='paypal'||
    intent.provider_ref!==event.id||Number(intent.amount_eur)!==20||
    event.key!=='kmr-ref-'+intent.id||state.refunds[0].refund_method!=='paypal')bad();
 }else{
  const blocked=x=>x?.http===409&&['REFUND_LEGACY_RECONCILIATION_REQUIRED','REFUND_PAYMENT_NOT_CONFIRMED'].includes(x.error);
  if(outcomes.cancel?.http!==200||!blocked(outcomes.paypal)||!blocked(outcomes.replay)||
   state.order.status!=='cancelled'||state.walletCreditKmf!==10000||events.length||
   reads.length||intents.length||state.refunds[0].refund_method!=='wallet_credit')bad();
 }
}
function frozenSelection({maxCases=4,domains=['finance','logistics']}={}){
 if(!Number.isInteger(maxCases)||maxCases<1||maxCases>4)
  throw Error('V28_TOOL_ERROR: physical case budget must be 1..4');
 if(!Array.isArray(domains)||!domains.length||domains.some(d=>!['finance','logistics'].includes(d))||
  new Set(domains).size!==domains.length)
  throw Error('V28_TOOL_ERROR: unsupported domain selection');
 const eligible=REGISTRY.filter(r=>domains.includes(r.domain));
 const selected=eligible.slice(0,maxCases);
 const raw=selected.map(r=>r.id+'|'+r.domain+'|'+r.mode+'|'+r.expect).join('\n');
 return {selected,hash:crypto.createHash('sha256').update(raw).digest('hex'),
  considered:eligible.length,budget:maxCases,selectionKind:'FROZEN_CALIBRATION_REGISTRY_NOT_GENERAL_AUTO_DISCOVERY'};
}
function inspectCase(entry,raw){
 if(!entry||!raw||raw.mode!==entry.mode)
  throw Error('V28_TOOL_ERROR: case and physical evidence differ');
 const oracle=entry.fixture==='refund'?
  checkFinancialSchedule(raw):checkMembership(raw);
 if(entry.fixture==='refund'&&
  (raw.simulation!=='PAYPAL_FETCH_STRICT_NO_EXTERNAL_NETWORK'||
   raw.authMiddlewareExecuted!==false||raw.localCloneVerified!==true||
   raw.capture?.eur!==20||raw.capture?.kmf!==10000))
  throw Error('V28_TOOL_ERROR: refund evidence not strictly simulated');
 if(entry.fixture==='parcel'&&
  (!raw.realOwnerCalled||!raw.realCanonicalSchema||raw.sessionCount!==2||
   raw.authMiddlewareExecuted!==false||raw.noProductionTouch!==true||
   raw.ownerInsertCalls!==1||
   !raw.actualIndexes?.some(x=>x.name==='unique_order_item_per_parcel'&&
    x.definition.includes('(order_item_id)'))))
  throw Error('V28_TOOL_ERROR: canonical parcel fixture or uniqueness missing');
 // Expected failures are a PASS of the TEST only, NOT a healthy business result.
 const result=oracle.violation?'BUSINESS_VIOLATION':'PASS_WITH_EVIDENCE';
 if(entry.expect!==result)
  throw Error('V28_PROOF_DRIFT: expected '+entry.expect+' got '+result+' in '+entry.id+
   ': '+JSON.stringify(oracle.signals));
 if(isDurable(entry))assertDurable(entry,raw,oracle);
 if(isReassign(entry))assertReassigned(raw,oracle);
 if(entry.id==='FIN-REFUND-AB'&&
  !['I1_ECONOMIC_REFUNDS_EXCEED_CAPTURE',
   'I2_PSP_REFUND_MISSING_FROM_LEDGER',
   'I3_OWNER_SUCCESS_WITH_UNRECORDED_PSP_REFUND'].every(s=>oracle.signals.includes(s)))
  throw Error('V28_PROOF_DRIFT: original full economic counterexample absent');
 if(entry.id==='FIN-REFUND-BA'&&
  (oracle.totalRefundValueCents!==2000||oracle.capturedCents!==2000))
  throw Error('V28_PROOF_DRIFT: nominal capture/refund mismatch');
 if(entry.id==='LOG-PARCEL-NOMINAL'&&
  (raw.ownerInserted!==1||raw.after?.activeCount!==1||raw.response?.items_assigned!==1))
  throw Error('V28_PROOF_DRIFT: nominal physical membership missing');
 if(entry.id==='LOG-PARCEL-CANCELLED'&&
  (raw.ownerInserted!==0||raw.after?.activeCount!==0||
   !['L1_REPORTED_ASSIGNMENTS_DO_NOT_MATCH_OWNER_INSERTS',
     'L2_SUCCESS_WITHOUT_WRITE_OR_IDEMPOTENT_CLASSIFICATION',
     'L3_ORDER_NOT_IN_EXACTLY_ONE_ACTIVE_PARCEL',
     'L5_REPORTED_TARGET_MEMBERSHIP_MISSING'].every(s=>oracle.signals.includes(s))))
  throw Error('V28_PROOF_DRIFT: cancelled parcel counterexample absent');
 return {result,signals:oracle.signals,oracleContract:oracle.contract||oracle.authority,
  quantified:entry.fixture==='refund'?{
   capturedCents:oracle.capturedCents,economicOutflowCents:oracle.totalRefundValueCents
  }:{rowCount:raw.ownerInserted,reported:raw.response.items_assigned,
     activeMemberships:raw.after.activeCount}};
}
function rejectFakeFix(entry,raw){
 if(isReassign(entry)){
  // A forged second active parcel must stay red: reassignment never allows double coverage.
  const fake=structuredClone(raw);
  fake.after.activeCount=2;
  return {name:'FORGED_DOUBLE_ACTIVE_MEMBERSHIP',signals:checkMembership(fake).signals};
 }
 if(entry.id==='LOG-PARCEL-CANCELLED'){
  const fake=structuredClone(raw);
  fake.response.items_assigned=fake.ownerInserted;
  return {name:'COUNT_ONLY_MUTANT',signals:checkMembership(fake).signals};
 }
 if(entry.id==='FIN-REFUND-BA'||isDurable(entry)){
  const fake=structuredClone(raw);
  fake.state.pspEvents.push({id:'FAKE-SECOND-REFUND',amountEur:20});
  return {name:'FORGED_SECOND_PSP_OUTFLOW',signals:checkFinancialSchedule(fake).signals};
 }
 return null;
}
async function physicalProof(env,options={},deps={}){
 assertLocalTestTarget(env); // before any subprocess or CREATE DATABASE.
 // V2.9 may supply a source-owner-grounded plan selected before any DB access.
 // A dynamic source hypothesis NEVER becomes an executable recipe unless its
 // exact ID/mode/fixture/expect matches the manually reviewed oracle registry.
 const plan=options.calibratedSelection;
 if(plan&&(
    plan.contract!=='komerce-owner-grounded-calibrated-recipe-selection/v29'||
    !/^[a-f0-9]{64}$/.test(plan.hash||'')||
    !Array.isArray(plan.selected)||plan.selected.length<1||
    plan.selected.length>4||
    plan.selected.some(x=>{
     const registered=[...REGISTRY,...DURABLE_REGISTRY,...REASSIGN_REGISTRY].find(c=>c.id===x.id);
     return !registered||registered.domain!==x.domain||
       registered.mode!==x.mode||registered.fixture!==x.fixture||
       registered.expect!==x.expect||!x.ownerEvidence||
       !x.selectionReason;
    })||new Set(plan.selected.map(x=>x.id)).size!==plan.selected.length))
   throw Error('V29_SELECTION_TOOL_ERROR: unreviewed or malformed physical recipe');
 const selection=plan?{...plan,selectionKind:'SOURCE_OWNER_BOUND_REVIEWED_RECIPES'}:
  frozenSelection(options);
 const results=[];
 const execute=deps.execute||((args,environment)=>{
  const child=args.fixture==='refund'?'v22-refund-probe-child.js':'v27-logistics-physical-child.js';
  const out=cp.execFileSync(process.execPath,[path.join(__dirname,child),args.mode],{
   cwd:ROOT,encoding:'utf8',timeout:35000,maxBuffer:1024*1024,
   stdio:['ignore','pipe','pipe'],
   env:{...environment,DATABASE_URL:args.url,NODE_ENV:'test',KOMERCE_DISABLE_CRONS:'true',
    KBA_DURABLE_PAYPAL_PROOF:isDurable(args)?'1':'',
    KBA_V23_MUTANT:'',KBA_V24_MUTANT:'',KBA_V25_FAULT:'',KBA_V26_CRASH_ALLOWED:''}});
  const marker=args.fixture==='refund'?
   'BUSINESS_AUDIT_V22_FINANCIAL_PROBE ':'BUSINESS_AUDIT_V27_PHYSICAL ';
  const line=out.split('\n').find(s=>s.startsWith(marker));
  if(!line)throw Error('V28_TOOL_ERROR: physical worker evidence missing '+args.id);
  return JSON.parse(line.slice(marker.length));
 });
 for(const entry of selection.selected){
  const cloned=await (deps.withClone||withClone)(env,
   url=>execute({...entry,url},env));
  if(cloned.cloneDroppedAfterExecution!==true)
   throw Error('V28_TOOL_ERROR: clone teardown not demonstrated');
  const raw=cloned.result;
  const verdict=inspectCase(entry,raw);
  const negative=rejectFakeFix(entry,raw);
  if(negative&&(
    (negative.name==='COUNT_ONLY_MUTANT'&&
     !negative.signals.includes('L3_ORDER_NOT_IN_EXACTLY_ONE_ACTIVE_PARCEL'))||
    (negative.name==='FORGED_DOUBLE_ACTIVE_MEMBERSHIP'&&
     !negative.signals.includes('L3_ORDER_NOT_IN_EXACTLY_ONE_ACTIVE_PARCEL'))||
    (negative.name==='FORGED_SECOND_PSP_OUTFLOW'&&
     !negative.signals.includes('I1_ECONOMIC_REFUNDS_EXCEED_CAPTURE'))))
   throw Error('V28_TOOL_ERROR: falsified evidence bypassed independent oracle');
  results.push({id:entry.id,domain:entry.domain,mode:entry.mode,
   selectedBy:selection.selectionKind,businessRule:entry.businessRule,
   service:entry.service,expected:entry.expect,
   ...verdict,negativeControl:negative,cloneDropped:true,
   realHttpAuthProven:false,productionIncidentConfirmed:false});
 }
 return {contract:'komerce-physical-calibration/v28',selection:{...selection,selected:selection.selected.map(x=>x.id)},
  cases:results,allClonesDropped:results.every(x=>x.cloneDropped),
  scope:'REAL_OWNER_DISPOSABLE_CANONICAL_PG; FROZEN_MANUALLY_REVIEWED_CALIBRATIONS',
  productionFixProven:false,allBusinessDomainsCovered:false};
}
module.exports={REGISTRY,DURABLE_REGISTRY,REASSIGN_REGISTRY,frozenSelection,inspectCase,rejectFakeFix,physicalProof};
