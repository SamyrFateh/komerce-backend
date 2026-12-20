/** @komerce-arch-lite
 * @role local-recipe-eco-journey-judge
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose P16.4-ECO pure rules : ECO.01-12 checkpoints, resume at first missing control, owner-provided policy parameters (never defaulted), PASS only from real server/PG evidence ; ECO.03-07 preparatory proofs independent of approval ; ergonomic (Chromium 1440/390) measures judge.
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
const KEY_OF=Object.freeze({'ECO.03':'charges','ECO.04':'coefficient','ECO.05':'floor','ECO.06':'margin','ECO.07':'simulation'});
/** Owner-provided center owner (never defaulted, never hard-coded) ; CM/CG only when the launcher authorises that market explicitly and KM pilot is complete. */
function ownerUser(file,market){const u=file&&file[market]&&file[market].center_owner_user_id;return typeof u==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(u)?{ok:true,id:u}:{ok:false,reason:'P16_ECO_OWNER_USER_NOT_PROVIDED'};}
function ownerMarkets(env){return String(env||'').split(',').map(x=>x.trim()).filter(x=>['KM','CM','CG'].includes(x));}
function ownerGate({market,authorizedMarkets,kmPilotComplete}){
 if(!authorizedMarkets.includes(market))return {ok:false,reason:'P16_ECO_OWNER_MARKET_NOT_AUTHORIZED'};
 if(market!=='KM'&&!kmPilotComplete)return {ok:false,reason:'P16_ECO_OWNER_KM_PILOT_FIRST'};
 return {ok:true};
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
 // ECO.03-07 : preuve preparatoire (validation motivee relue en PG ET vue par le serveur), independante de l'approbation ECO.08 ;
 // une validation portee par la politique reste admise. Jamais de PASS sur une preuve absente ou deduite.
 if(KEY_OF[id]){
  const key=KEY_OF[id],v=pg&&pg.validations&&pg.validations[key],prepSeen=st.proof&&st.proof.source==='PREPARATION';
  const prepOk=Boolean(v&&String(v.justification||'').trim().length>=10&&String(v.evidence_ref||'').trim().length>=3&&st.status==='DONE'&&prepSeen);
  const policyProof=Boolean(policyOk&&st.status==='DONE'&&st.proof&&st.proof.source==='POLICY');
  if(!prepOk&&!policyProof)return {state:'RESERVE',reason:v&&!prepSeen?'P16_ECO_PREPARATION_NOT_SEEN_BY_SERVER':'P16_ECO_PREPARATION_EVIDENCE_REQUIRED',detail:{status:st.status,text:st.detail}};
  if(id==='ECO.07'&&(pg.simulationReadOnly!==true||pg.simulationBeforeAttestation===false))return {state:'RESERVE',reason:'P16_ECO_SIMULATION_NOT_VERIFIED_READ_ONLY'};
  return {state:'PASS',detail:{source:prepOk?'PREPARATION':'POLICY',independentOfApproval:prepOk,recorded_at:v&&v.recorded_at||null,observed:v&&v.observed||null}};
 }
 // ECO.09 : trois cas distincts, jamais confondus : refus legitime / preparation complete / ouverture effective.
 if(id==='ECO.09'){
  const ac=journey.activation_control,opened=Boolean(pg&&pg.opened),done=st.status==='DONE'&&policyOk;
  if(opened&&policyOk&&pg.openingCorrelated!==true)return {state:'RESERVE',reason:'P16_ECO_OPEN_PREEXISTING_UNCORRELATED',detail:{case:'ACTIVE_PREEXISTANT',openingExecuted:false}};
  if(opened&&policyOk){
   const at=(pg.adjustment&&pg.adjustment.openedAt)||null;
   return at?{state:'PASS',detail:{case:'OUVERTURE_EFFECTIVE',version:pgPolicy.version,openedAt:at}}:{state:'RESERVE',reason:'P16_ECO_OPENING_TIMESTAMP_UNPROVEN',detail:{case:'OUVERTURE_EFFECTIVE'}};
  }
  if(done&&pg?.activationControlVerified===true)return {state:'PASS',detail:{case:'PREPARATION_COMPLETE',version:pgPolicy.version,openingExecuted:false}};
  if(ac&&ac.ready_for_activation===false)return {state:'RESERVE',reason:'P16_ECO_ACTIVATION_REFUSED_LEGITIMATE',detail:{case:'REFUS_LEGITIME',blockers:ac.blocker_codes||[],openingExecuted:false}};
  return {state:'RESERVE',reason:'P16_ECO_SERVER_CONTROL_NOT_SATISFIED',detail:{step:st.status}};
 }
 if(id==='ECO.10'){
  if(st.status==='LATER')return {state:'NOT_EXECUTED',reason:'P16_ECO_AFTER_OPENING_ONLY'};
  const a=pg&&pg.adjustment;
  if(!policyOk)return {state:'RESERVE',reason:'P16_ECO_ADJUSTMENT_EVIDENCE_ABSENT'};
  if(a&&a.opened&&a.openedAt==null)return {state:'RESERVE',reason:'P16_ECO_OPENING_TIMESTAMP_UNPROVEN'};
  return a&&a.opened&&a.revisionsAfterOpening>0?{state:'PASS',detail:{revisionsAfterOpening:a.revisionsAfterOpening,openedAt:a.openedAt}}:{state:'RESERVE',reason:'P16_ECO_ADJUSTMENT_EVIDENCE_ABSENT'};
 }
 if(id==='ECO.11'){
  if(st.status==='LATER')return {state:'NOT_EXECUTED',reason:'P16_ECO_AFTER_OPENING_ONLY'};
  return policyOk&&pg?.revisionPreviewVerified===true?{state:'PASS',detail:{preview:'persisted=false, PG inchange'}}:{state:'RESERVE',reason:'P16_ECO_REVISION_PREVIEW_NOT_PROVEN'};
 }
 if(id==='ECO.12'){
  const hv=historyVerdict({count:pg&&pg.historyCount,backdated:pg&&pg.historyBackdated||0,duplicateVersions:pg&&pg.historyDuplicates||0});
  if(hv.state!=='PASS')return hv;
  if(pg.historyAppendOnly!==true)return {state:'RESERVE',reason:'P16_ECO_HISTORY_NOT_VERIFIED_APPEND_ONLY'};
  if(pg.refusals!==true||pg.crossWriteRefused!==true)return {state:'RESERVE',reason:'P16_ECO_SCOPE_REFUSAL_NOT_PROVEN'};
  return {state:'PASS',detail:{versions:pg.historyCount,crossReadRefused:true,crossWriteRefused:true,noBackdating:true}};
 }
 if(id==='ECO.02')return st.status==='DONE'?{state:'PASS',detail:{status:st.status}}:{state:'RESERVE',reason:'P16_ECO_COST_CENTERS_INCOMPLETE',detail:{status:st.status,text:st.detail,centers:journey.cost_centers||null}};
 if(id==='ECO.08')return st.status==='DONE'&&policyOk?{state:'PASS',detail:{status:st.status}}:{state:'RESERVE',reason:'P16_ECO_POLICY_NOT_APPROVED',detail:{status:st.status,text:st.detail}};
 return {state:'RESERVE',reason:'P16_ECO_CONTROL_UNKNOWN'};
}
/** Group consolidation : own perimeter, aggregates only the market rows already judged. */
function groupVerdict(marketRows){
 const kmOpen=marketRows.filter(r=>r.id.startsWith(LOT+'.KM.')&&IDS.some(id=>r.id.endsWith('.'+id))&&!['PASS','ACQUIS'].includes(r.state));
 const others=marketRows.some(r=>/\.(CM|CG)\./.test(r.id));
 if(kmOpen.length&&others)return {state:'RESERVE',reason:'P16_ECO_GROUP_KM_PILOT_NOT_COMPLETE',detail:{open:kmOpen.map(r=>r.id)}};
 const bad=marketRows.filter(r=>r.state==='FAIL'||r.state==='BLOCKED');
 if(bad.length)return {state:'FAIL',reason:'P16_ECO_GROUP_MARKET_FAILURE'};
 const missing=['KM','CM','CG'].flatMap(m=>IDS.filter(id=>!marketRows.some(r=>r.id===LOT+'.'+m+'.'+id)).map(id=>LOT+'.'+m+'.'+id));
 if(missing.length)return {state:'RESERVE',reason:'P16_ECO_GROUP_SCOPE_INCOMPLETE',detail:{missing}};
 const open=marketRows.filter(r=>IDS.some(id=>r.id.endsWith('.'+id))&&!['PASS','ACQUIS'].includes(r.state));
 if(open.length)return {state:'RESERVE',reason:'P16_ECO_GROUP_MARKETS_NOT_ALL_PASS',detail:{open:open.map(r=>r.id)}};
 return {state:'PASS',detail:{rows:marketRows.length}};
}
/** ---- Ergonomic qualification (Chromium 1440/390) : pure judge over DOM measures ; zero business write. ---- */
const ERGO_VIEWPORTS=Object.freeze([{name:'desktop',width:1440,height:900,minField:40},{name:'mobile',width:390,height:844,minField:44}]);
const ERGO_REQUIRED=Object.freeze(['CENTRE','AFFECTATION','REFERENCE','BUDGET','ENGAGEMENT','CHARGE','IMPUTATION','COEFFICIENT','PLANCHER','MARGE','SIMULATION','POLITIQUE','REVISION','OFFRE_LOCALE']);
/** Business category of a visible form : stable data-eco-category attribute only (no text or field-name guessing). */
function classifyForm({cat=''}){return String(cat).split(/\s+/).filter(c=>ERGO_REQUIRED.includes(c)||['CIRCUIT_LOCAL','CHARGE_VALIDATION'].includes(c));}
/** measures: [{viewport:'desktop'|'mobile', tab, doc:{sw,cw}, forms:[{sig,title,text,scrollW,clientW,fields:[{n,t,h}]}]}] */
function ergoEvaluate(measures,{tol=0.6}={}){
 const violations=[],reached={desktop:new Set(),mobile:new Set()},vp=Object.fromEntries(ERGO_VIEWPORTS.map(v=>[v.name,v]));
 let forms=0,fields=0;
 for(const m of measures){
  const v=vp[m.viewport];if(!v){violations.push({code:'ERGO_VIEWPORT_UNKNOWN',viewport:m.viewport});continue;}
  if(!m.doc||m.doc.sw>m.doc.cw+1)violations.push({code:'ERGO_HORIZONTAL_OVERFLOW_DOCUMENT',viewport:m.viewport,tab:m.tab,sw:m.doc&&m.doc.sw,cw:m.doc&&m.doc.cw});
  for(const f of m.forms||[]){
   forms++;for(const c of classifyForm(f))reached[m.viewport].add(c);
   if(f.scrollW>f.clientW+1)violations.push({code:'ERGO_HORIZONTAL_OVERFLOW_FORM',viewport:m.viewport,tab:m.tab,form:f.title||f.sig,sw:f.scrollW,cw:f.clientW});
   for(const x of f.fields||[]){fields++;
    const min=x.t==='textarea'?88:v.minField;
    if(x.h+tol<min)violations.push({code:'ERGO_FIELD_TOO_SMALL',viewport:m.viewport,tab:m.tab,form:f.title||f.sig,field:x.n,h:x.h,min});}
  }
 }
 const missing=Object.fromEntries(Object.keys(vp).map(k=>[k,ERGO_REQUIRED.filter(c=>!reached[k].has(c))]));
 const measured=Object.keys(vp).every(k=>measures.some(m=>m.viewport===k));
 if(violations.length)return {state:'FAIL',reason:'P16_ERGO_MEASURE_VIOLATION',violations,forms,fields,missing};
 if(!measured||!forms)return {state:'RESERVE',reason:'P16_ERGO_NO_FORM_MEASURED',forms,fields,missing};
 const miss=[...new Set(Object.values(missing).flat())];
 if(miss.length)return {state:'RESERVE',reason:'P16_ERGO_FORMS_NOT_REACHED',forms,fields,missing,detail:{notReached:miss}};
 return {state:'PASS',forms,fields,missing};
}
/** Mode assistant ECO KM : selecteurs data-* stables du cockpit (jamais de texte) ; aucun geste propre, le formulaire natif reste l'ecriture. */
const ASSIST=Object.freeze({root:'[data-eco-assist]',toggle:'[data-eco-assist-toggle]',queue:'[data-eco-queue]',step:id=>'[data-eco-step="'+id+'"]',validation:'[data-eco-validation]',validate:'[data-eco-validate]',pause:'[data-eco-pause]',back:'[data-eco-back]',
 action:k=>'[data-eco-gestures] [data-eco-action="'+k+'"]',current:'[data-eco-current]',journey:'[data-eco-journey]'});
/** Where the assistant must open : first control without valid checkpoint, never before ECO.03 once ECO.01/02 are checkpointed (resume without replay). */
function assistTarget(entries,market,valid=()=>true){return firstMissing(entries,market,valid);}

/** ---- V44 : invalidation append-only, corrélation d'ouverture, historique, fail-closed (regles pures) ---- */
/** ECO.07 : une validation n'a de valeur que si une simulation reelle (UI + HTTP + PG) a ete observee AVANT elle. Le checkpoint est invalide, jamais reecrit : l'ancien est archive dans store.invalidations (append-only). */
function simulationAttestationValid({validation,simCp}){
 if(!validation)return {ok:false,reason:'P16_ECO_SIMULATION_ATTESTATION_ABSENT'};
 const f=simCp&&simCp.proof&&simCp.proof.fields;
 if(!(f&&f.verified===true&&f.persisted===false&&f.http===200&&f.uiObserved===true))return {ok:false,reason:'P16_ECO_SIMULATION_NOT_OBSERVED_BEFORE_ATTESTATION'};
 const t=Date.parse(validation.recorded_at),o=Date.parse(simCp.at);
 if(!Number.isFinite(t)||!Number.isFinite(o)||t<o)return {ok:false,reason:'P16_ECO_ATTESTATION_BEFORE_SIMULATION'};
 return {ok:true};
}
/** ECO.07 : reference de preuve de la re-attestation apres simulation reelle = base + suffixe court du run ; l'ancienne ligne (anterieure) reste intacte, append-only. */
function simulationAttestationRef(base,runId){const short=String(runId||'').replace(/[^A-Za-z0-9]/g,'').slice(-8)||'RUN';return String(base)+'-'+short;}
/** Une ligne rejouee par idempotence (recorded:false) ne vaut jamais PASS pour une insertion attendue. */
function idempotentReplayIsNotProof(rec){return !(rec&&rec.recorded===true);}
function invalidateEntries(store,ids,{reason,at}){
 store.entries=store.entries||{};store.invalidations=store.invalidations||[];const done=[];
 for(const id of ids){const e=store.entries[id];if(!e)continue;store.invalidations.push({id,reason,at,entry:e});delete store.entries[id];done.push(id);}
 return done;
}
/** ECO.07 : invalide ECO_STEP_VALIDATION_simulation et ECO.07 si l'attestation n'est pas precedee d'une simulation observee. */
function reconcileSimulationAttestation(store,{lot,market,validation,at=new Date().toISOString()}){
 if(!validation)return {valid:null,reason:'P16_ECO_SIMULATION_ATTESTATION_ABSENT',invalidated:[]};// aucune attestation : rien a invalider
 const simCp=(store.entries||{})[lot+'.'+market+'.ECO_SIMULATION'];
 const v=simulationAttestationValid({validation,simCp});
 if(v.ok)return {valid:true,invalidated:[]};
 const ids=[lot+'.'+market+'.ECO_STEP_VALIDATION_simulation','P16.4-ECO.'+market+'.ECO.07'].filter(id=>store.entries&&store.entries[id]);
 return {valid:false,reason:v.reason,invalidated:invalidateEntries(store,ids,{reason:v.reason,at})};
}
/** ECO.09 : seule une ouverture correlee (marche, audit ACTIVE posterieur a la version de politique du scenario) vaut preuve ; un ACTIVE preexistant n'en est jamais une. */
function openingCorrelation({marketId,lifecycle,policy,audits}){
 if(lifecycle!=='ACTIVE')return {ok:false,case:'NON_OUVERT',reason:'P16_ECO_OPEN_NOT_ACTIVE'};
 const pAt=policy&&Date.parse(policy.recorded_at);
 if(!policy||!policy.version||!Number.isFinite(pAt))return {ok:false,case:'POLITIQUE_ABSENTE',reason:'P16_ECO_OPEN_POLICY_VERSION_UNPROVEN'};
 const hit=(audits||[]).filter(a=>String(a.market_id)===String(marketId)&&a.lifecycle==='ACTIVE'&&Date.parse(a.occurred_at)>pAt).sort((a,b)=>Date.parse(a.occurred_at)-Date.parse(b.occurred_at))[0];
 return hit?{ok:true,case:'OUVERTURE_EFFECTIVE',version:policy.version,openedAt:hit.occurred_at}:{ok:false,case:'ACTIVE_PREEXISTANT',reason:'P16_ECO_OPEN_PREEXISTING_UNCORRELATED'};
}
/** ECO.12 : historique absent (RESERVE) distinct d'une violation append-only (FAIL). */
function historyVerdict({count,backdated=0,duplicateVersions=0}){
 if(backdated>0||duplicateVersions>0)return {state:'FAIL',reason:'P16_ECO_HISTORY_APPEND_ONLY_VIOLATION',detail:{backdated,duplicateVersions}};
 if(!(count>0))return {state:'RESERVE',reason:'P16_ECO_HISTORY_ABSENT',detail:{count:0}};
 return {state:'PASS',detail:{count}};
}
/** Fail-closed : au premier prerequis non satisfait, toute operation aval est NOT_EXECUTED (jamais BLOCKED/FAIL en cascade). */
function createHalt(){let why=null;return {get why(){return why;},trip(r){if(!why)why=r;return why;},tripped(){return why!==null;},rowFor(id){return {id,state:'NOT_EXECUTED',reason:why||'P16_ECO_PRECONDITION_NOT_SATISFIED'};}};}
/** Abort global : immediat, sauf reconciliation en vol (lecture PG qui doit aller a son terme avant l'arret). */
function abortDecision({stopped,reconciling}){return stopped?(reconciling?'DEFER_UNTIL_RECONCILED':'ABORT_NOW'):'CONTINUE';}
module.exports={simulationAttestationRef,idempotentReplayIsNotProof,simulationAttestationValid,invalidateEntries,reconcileSimulationAttestation,openingCorrelation,historyVerdict,createHalt,abortDecision,ASSIST,assistTarget,IDS,LOT,PARAMS,ATT,KEY_OF,ERGO_VIEWPORTS,ERGO_REQUIRED,order,policyParams,ownerUser,ownerMarkets,ownerGate,firstMissing,shape,judge,groupVerdict,classifyForm,ergoEvaluate};
