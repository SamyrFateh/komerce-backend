/** @komerce-arch-lite
 * @role local-recipe-consolidated-report
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Aggregate evidence of several runs (and historical acquis) without double counting; seven explicit states; real proof vs dry-run vs simulation.
 * @impact-areas recette, safety
 */
'use strict';
const crypto=require('node:crypto');
const STATES=Object.freeze(['ACQUIS','PASS','FAIL','BLOCKED','RESERVE','NOT_EXECUTED','NOT_APPLICABLE']);
const PROOF_KINDS=Object.freeze(['REAL','DRY_RUN','SIMULATION','NONE']);
const bad=c=>Object.assign(Error(c),{code:c});
const sha=o=>crypto.createHash('sha256').update(typeof o==='string'?o:JSON.stringify(o)).digest('hex');
const NEEDS_TEXT=new Set(['FAIL','BLOCKED','RESERVE','NOT_EXECUTED','NOT_APPLICABLE']);
function normalize(e){
 const missing=['recipe','step','target','state','at'].filter(k=>!e[k]);
 if(missing.length)throw bad('EVIDENCE_FIELDS_MISSING_'+missing.join('_'));
 if(!STATES.includes(e.state))throw bad('EVIDENCE_STATE_UNKNOWN');
 const proofKind=e.proofKind||'REAL';
 if(!PROOF_KINDS.includes(proofKind))throw bad('EVIDENCE_PROOF_KIND_UNKNOWN');
 if(NEEDS_TEXT.has(e.state)&&!String(e.reason||e.justification||'').trim())throw bad(e.state==='NOT_APPLICABLE'?'NOT_APPLICABLE_REQUIRES_JUSTIFICATION':'EVIDENCE_REASON_REQUIRED');
 if((e.state==='PASS'||e.state==='ACQUIS')&&proofKind==='NONE')throw bad('EVIDENCE_PASS_WITHOUT_PROOF');
 return {recipe:e.recipe,step:e.step,target:e.target,market:e.market||null,actor:e.actor||null,version:e.version||null,instance:e.instance||null,
  durable:e.durable||null,proofHash:e.proofHash||null,state:e.state,proofKind,runId:e.runId||null,at:e.at,units:Number.isInteger(e.units)&&e.units>0?e.units:1,
  screenshot:e.screenshot||null,reason:e.reason||e.justification||null,source:e.source||null};
}
const keyOf=e=>[e.recipe,e.step,e.target,e.market||'-',e.actor||'-'].join('|');
/** One decisive entry per key: latest non-NOT_EXECUTED; a later FAIL after a PASS is flagged as regression; re-reads of the same proof are not recounted. */
const OK=new Set(['PASS','ACQUIS']);
/** legacy step id -> ids that replace it (same facts, finer granularity): no double count, history kept. */
const SUPERSEDES=[[/^(P16\.5\.[A-Z]{2})\.CAPABILITY_GRANT_REVOKE$/,m=>[m[1]+'.CAPABILITY_GRANT',m[1]+'.CAPABILITY_REVOKE']],[/^(P16\.5\.[A-Z]{2})\.CAPABILITY_PRECONDITION$/,m=>[m[1]+'.CAPABILITY_GRANT',m[1]+'.CAPABILITY_REVOKE']]];
/** A FAIL/BLOCKED that a later OK of the same (recipe,step,target,market) -- or of its replacing steps -- resolves is not active; superseded OK legacy rows are not recounted. */
function settle(entries){
 const active=[],resolved=[],superseded=[];
 const okBy=new Map();for(const e of entries)if(OK.has(e.state))okBy.set([e.recipe,e.step,e.target,e.market||'-'].join('|'),e);
 for(const e of entries){
  const sup=SUPERSEDES.map(([re,f])=>{const m=re.exec(e.step);return m?f(m):null;}).find(Boolean);
  const byNew=sup&&sup.length&&sup.every(id=>okBy.has([e.recipe,id,e.target,e.market||'-'].join('|')))?sup:null;
  if(byNew&&(OK.has(e.state)||e.state==='FAIL'||e.state==='BLOCKED')){(OK.has(e.state)?superseded:resolved).push({...e,resolvedBy:byNew});continue;}
  if(e.state==='FAIL'||e.state==='BLOCKED'){
   const later=okBy.get([e.recipe,e.step,e.target,e.market||'-'].join('|'));
   if(later&&later.at>e.at){resolved.push({...e,resolvedBy:[later.step]});continue;}
  }
  active.push(e);
 }
 return {active,resolved,superseded};
}
function consolidate(raw,{durableByTarget={},currentSha=null}={}){
 const all=raw.map(normalize);
 const foreign=[],stale=[],usable=[];
 for(const e of all){
  if(e.durable&&durableByTarget[e.target]&&durableByTarget[e.target]!==e.durable){foreign.push(e);continue;}
  if(currentSha&&e.version&&e.version!==currentSha)stale.push(e.step);
  usable.push(e);
 }
 const groups=new Map();
 for(const e of usable)(groups.get(keyOf(e))||groups.set(keyOf(e),[]).get(keyOf(e))).push(e);
 const entries=[];let merged=0;
 for(const [key,list] of groups){
  list.sort((a,b)=>a.at<b.at?-1:a.at>b.at?1:0);
  merged+=list.length-1;
  const decisive=[...list].reverse().find(x=>x.state!=='NOT_EXECUTED')||list[list.length-1];
  const earlier=list.filter(x=>x!==decisive);
  const hadPass=earlier.some(x=>x.state==='PASS'||x.state==='ACQUIS');
  entries.push({key,...decisive,runs:[...new Set(list.map(x=>x.runId).filter(Boolean))],history:list.map(x=>x.state),
   regression:decisive.state==='FAIL'&&hadPass,sameProofReread:earlier.length>0&&earlier.every(x=>x.proofHash&&x.proofHash===decisive.proofHash)});
 }
 const st=settle(entries);entries.length=0;entries.push(...st.active);
 const zero=()=>Object.fromEntries(STATES.map(s=>[s,0]));
 const totals=zero(),units=zero(),byRecipe={},byKind={REAL:zero(),DRY_RUN:zero(),SIMULATION:zero(),NONE:zero()};
 for(const e of entries){
  totals[e.state]++;units[e.state]+=e.units;byKind[e.proofKind][e.state]++;
  (byRecipe[e.recipe]||(byRecipe[e.recipe]=zero()))[e.state]++;
 }
 const realOk=byKind.REAL.PASS+byKind.REAL.ACQUIS;
 const blocking=totals.FAIL+totals.BLOCKED;
 return {schema:'KOMERCE-CONSOLIDATED-v1',entriesCount:entries.length,evidenceCount:all.length,duplicatesMerged:merged,totals,units,byProofKind:byKind,byRecipe,
  realProofOk:realOk,notRealOk:(byKind.DRY_RUN.PASS+byKind.DRY_RUN.ACQUIS+byKind.SIMULATION.PASS+byKind.SIMULATION.ACQUIS),
  resolved:st.resolved.map(e=>({key:e.key,state:e.state,reason:e.reason,history:e.history,resolvedBy:e.resolvedBy})),superseded:st.superseded.map(e=>({key:e.key,history:e.history,supersededBy:e.resolvedBy})),
  verdict:blocking?'NOT_GREEN':totals.RESERVE?'GREEN_WITH_RESERVES':totals.NOT_EXECUTED?'INCOMPLETE':'GREEN',
  regressions:entries.filter(e=>e.regression).map(e=>e.key),foreign:foreign.map(e=>keyOf(e)),staleVersion:[...new Set(stale)],entries};
}
/** P16 report.json rows -> evidence. */
function fromP16Report(report,{runId,at,durable=null}){
 const t=report.target||{};
 return (report.rows||[]).filter(r=>r.state&&r.id).map(r=>({recipe:'P16',step:r.id,target:'P16',market:r.perim&&r.perim!=='GROUPE'?r.perim:null,actor:r.actor||report.actor?.role||null,
  version:t.sha||null,instance:t.fingerprint||null,durable,proofHash:r.pg?sha(r.pg):(r.detail?sha(r.detail):null),state:r.state,proofKind:r.state==='NOT_EXECUTED'?'NONE':'REAL',
  runId,at,screenshot:r.screenshot||null,reason:r.reason||(r.state==='RESERVE'?'RESERVE_UNSPECIFIED':undefined)||(r.state==='NOT_EXECUTED'?'NOT_EXECUTED_UNSPECIFIED':undefined),source:'p16-report'}));
}
function renderText(c){
 const L=['BILAN CONSOLIDE KOMERCE — '+c.verdict,'Entrees uniques : '+c.entriesCount+' (preuves lues : '+c.evidenceCount+', doublons fusionnes : '+c.duplicatesMerged+')'];
 L.push('Etats : '+STATES.map(s=>s+'='+c.totals[s]).join(' | '));
 L.push('Preuve REELLE OK : '+c.realProofOk+' | dry-run/simulation OK (hors total reel) : '+c.notRealOk);
 for(const [r,t] of Object.entries(c.byRecipe))L.push('  '+r.padEnd(14)+STATES.filter(s=>t[s]).map(s=>s+'='+t[s]).join(' '));
 if(c.resolved.length)L.push('Anciens FAIL/BLOCKED resolus (historique conserve) : '+c.resolved.length+' | lignes historiques remplacees (non recomptees) : '+c.superseded.length);
 if(c.regressions.length)L.push('REGRESSIONS : '+c.regressions.join(', '));
 if(c.foreign.length)L.push('Preuves d\'une autre base (exclues) : '+c.foreign.length);
 if(c.staleVersion.length)L.push('Preuves d\'une autre version du code : '+c.staleVersion.length+' (conservees, a requalifier)');
 for(const e of c.entries.filter(x=>['FAIL','BLOCKED','RESERVE','NOT_EXECUTED'].includes(x.state)).slice(0,60))L.push('  ['+e.state+'] '+e.recipe+' '+e.step+' — '+e.reason);
 return L.join('\n');
}
module.exports={STATES,PROOF_KINDS,normalize,keyOf,consolidate,fromP16Report,renderText,sha};
