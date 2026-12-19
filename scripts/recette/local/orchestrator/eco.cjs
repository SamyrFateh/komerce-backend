/** @komerce-arch-lite
 * @role local-recipe-eco-journey-judge
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose P16.4-ECO pure rules : ECO.01-12 checkpoints, resume at first missing control, owner-provided policy parameters (never defaulted), PASS only from real server/PG evidence.
 * @impact-areas recette, economic-engine
 */
'use strict';
const IDS=Object.freeze(Array.from({length:12},(_,i)=>'ECO.'+String(i+1).padStart(2,'0')));
const LOT='P16.4-ECO';
const PARAMS=['version','window_days','maturity_threshold','coverage_threshold','max_disposition_ratio','source','evidence_ref','rationale'];
const ATT=['cost_centers','charges','coefficient','floor','margin','simulation'];
const order=perims=>[...perims].sort((a,b)=>(a==='KM'?-1:b==='KM'?1:0)||String(a).localeCompare(String(b)));
/** Parameters come only from the owner-provided file ; nothing is defaulted or inferred. */
function policyParams(file,market){
 const p=file&&file[market];
 if(!p||typeof p!=='object')return {ok:false,reason:'P16_ECO_POLICY_PARAMETERS_NOT_PROVIDED'};
 for(const k of PARAMS)if(p[k]==null||String(p[k]).trim()==='')return {ok:false,reason:'P16_ECO_POLICY_PARAMETER_MISSING_'+k};
 for(const k of ['window_days','maturity_threshold','coverage_threshold','max_disposition_ratio'])if(!Number.isFinite(Number(p[k])))return {ok:false,reason:'P16_ECO_POLICY_PARAMETER_NOT_NUMERIC_'+k};
 const a=p.eco_attestations||{};
 for(const k of ATT)if(typeof a[k]!=='string'||a[k].trim().length<10)return {ok:false,reason:'P16_ECO_POLICY_ATTESTATION_MISSING_'+k};
 return {ok:true,params:p};
}
/** First control without a valid checkpoint ; acquired controls are re-read, never replayed. */
function firstMissing(entries,market,valid=()=>true){
 for(const id of IDS){const cp=entries[LOT+'.'+market+'.'+id];if(!cp||!valid(cp))return id;}
 return null;
}
const shape=j=>Boolean(j&&Array.isArray(j.steps)&&j.steps.length===12&&j.steps.every((s,i)=>s.id===IDS[i])&&j.progress&&j.availability&&typeof j.availability.policy_approved==='boolean');
/** Judge one control from the server journey + PG facts. Never PASS on a missing or non-decisional proof. */
function judge(id,{journey,pg}){
 if(!shape(journey))return {state:'FAIL',reason:'P16_ECO_JOURNEY_SHAPE_UNKNOWN'};
 const st=journey.steps.find(s=>s.id===id);
 const pgPolicy=pg&&pg.policy;
 const policyOk=Boolean(pgPolicy&&pgPolicy.complete&&pgPolicy.effectiveNotFuture);
 if(id==='ECO.01'&&st.status!=='DONE')return {state:'RESERVE',reason:'P16_ECO_DIAGNOSTIC_UNAVAILABLE'};
 if(id==='ECO.01')return {state:'PASS',detail:{progress:journey.progress,availability:journey.availability,centers:journey.cost_centers||null,nextAction:journey.next_action||null}};
 if(id==='ECO.09')return st.status==='DONE'&&pg?.activationControlVerified===true&&policyOk?{state:'PASS',detail:{version:pgPolicy.version}}:{state:'RESERVE',reason:'P16_ECO_SERVER_CONTROL_NOT_SATISFIED',detail:{step:st.status}};
 if(id==='ECO.10'){
  if(st.status==='LATER')return {state:'NOT_EXECUTED',reason:'P16_ECO_AFTER_OPENING_ONLY'};
  return policyOk&&pg?.adjustmentAcquired===true?{state:'PASS',detail:{evidence:'P16.3 BUDGET_V2 acquis (aucun rejeu)'}}:{state:'RESERVE',reason:'P16_ECO_ADJUSTMENT_EVIDENCE_ABSENT'};
 }
 if(id==='ECO.11'){
  if(st.status==='LATER')return {state:'NOT_EXECUTED',reason:'P16_ECO_AFTER_OPENING_ONLY'};
  return policyOk&&pg?.revisionPreviewVerified===true?{state:'PASS',detail:{preview:'persisted=false, PG inchange'}}:{state:'RESERVE',reason:'P16_ECO_REVISION_PREVIEW_NOT_PROVEN'};
 }
 if(id==='ECO.12')return pg&&pg.historyCount>0&&pg.refusals===true?{state:'PASS',detail:{versions:pg.historyCount}}:{state:'RESERVE',reason:pg&&pg.historyCount>0?'P16_ECO_SCOPE_REFUSAL_NOT_PROVEN':'P16_ECO_NO_POLICY_HISTORY'};
 if(id==='ECO.07'&&pg&&pg.previewReadOnly!==true&&policyOk)return {state:'RESERVE',reason:'P16_ECO_SIMULATION_NOT_VERIFIED_READ_ONLY'};
 if(st.status==='DONE'&&(id==='ECO.02'||policyOk))return {state:'PASS',detail:{status:st.status}};
 return {state:'RESERVE',reason:id==='ECO.02'?'P16_ECO_COST_CENTERS_INCOMPLETE':(id==='ECO.08'?'P16_ECO_POLICY_NOT_APPROVED':'P16_ECO_PREPARATION_EVIDENCE_REQUIRED'),detail:{status:st.status,text:st.detail,centers:id==="ECO.02"?journey.cost_centers||null:undefined}};
}
/** Group consolidation : own perimeter, aggregates only the market rows already judged. */
function groupVerdict(marketRows){
 const bad=marketRows.filter(r=>r.state==='FAIL'||r.state==='BLOCKED');
 if(bad.length)return {state:'FAIL',reason:'P16_ECO_GROUP_MARKET_FAILURE'};
 const missing=['KM','CM','CG'].flatMap(m=>IDS.filter(id=>!marketRows.some(r=>r.id===LOT+'.'+m+'.'+id)).map(id=>LOT+'.'+m+'.'+id));
 if(missing.length)return {state:'RESERVE',reason:'P16_ECO_GROUP_SCOPE_INCOMPLETE',detail:{missing}};
 const open=marketRows.filter(r=>IDS.some(id=>r.id.endsWith('.'+id))&&!['PASS','ACQUIS'].includes(r.state));
 if(open.length)return {state:'RESERVE',reason:'P16_ECO_GROUP_MARKETS_NOT_ALL_PASS',detail:{open:open.map(r=>r.id)}};
 return {state:'PASS',detail:{rows:marketRows.length}};
}
module.exports={IDS,LOT,PARAMS,ATT,order,policyParams,firstMissing,shape,judge,groupVerdict};
