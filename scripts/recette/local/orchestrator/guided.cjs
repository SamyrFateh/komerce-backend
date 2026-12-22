/** @komerce-arch-lite
 * @role local-recipe-guided-gesture-protocol
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Interactive recipe protocol : objective/expected data banner, explicit write confirmation (confirm|pause|abort|skip), optional JSON prefill, one offer/one order correlation carried in checkpoints, ERGO measures by resolution/tab/form, evidence classification (HISTORIQUE|NOUVEAU|RESERVE|NOT_EXECUTED). No I/O of its own beyond injected streams.
 * @impact-areas recette
 */
'use strict';
const readline=require('node:readline');
const DECISIONS=Object.freeze({c:'confirm',p:'pause',a:'abort',s:'skip'});
class OperatorStop extends Error{constructor(kind,id,why){super(/^INTEGRITE:/.test(String(why||''))?'P16_ABORTED_BY_INTEGRITY_GUARD:'+String(why).slice(10):'P16_'+(kind==='pause'?'PAUSED':'ABORTED')+'_BY_OPERATOR');this.p16=this.message;this.operatorStop=kind;this.stepId=id;}}
/** Business banner : objective, expected data, consequence, atelier to open. Never invents a value. */
function describe({id,objective,expected,consequence,atelier,prefill}){
 return ['','=== GESTE '+id+' ===','Objectif   : '+(objective||'-'),'Donnees    : '+(expected||'-'),atelier?'Atelier    : '+atelier:null,consequence?'Consequence: '+consequence:null,
  'Saisie     : '+(prefill?'pre-remplie depuis le fichier JSON optionnel (modifiable dans Chromium)':'a saisir ou selectionner vous-meme dans Chromium (aucune valeur par defaut)')].filter(x=>x!==null).join('\n');
}
/**
 * createGuide : interactive=false => aucune ecriture implicite n'est confirmee ici (le mode JSON historique garde ses protections propres).
 * `answers` (tests) : file d'avance de reponses ; sinon readline sur input/output.
 */
function createGuide({interactive=false,input=process.stdin,output=process.stdout,answers=null}={}){
 let rl=null;const queue=answers?[...answers]:null;
 const ask=q=>queue?Promise.resolve(String(queue.shift()??'')):new Promise(res=>{rl=rl||readline.createInterface({input,output});rl.question(q,a=>res(a));});
 async function confirmWrite(info){
  if(!interactive)return 'confirm';
  output.write(describe(info)+'\n');
  for(let i=0;i<5;i++){
   const a=String(await ask('[c] confirmer l\'ecriture  [p] pause (reprise possible)  [s] sauter ce geste  [a] abandonner : ')).trim().toLowerCase()[0];
   if(DECISIONS[a]){const d=DECISIONS[a];if(d==='pause'||d==='abort')throw new OperatorStop(d,info.id);return d;}
  }
  throw new OperatorStop('pause',info.id);
 }
 /** Observation d'un geste realise par l'operateur hors ecriture runner (achat, retrait, SAV) : attend sa confirmation. */
 async function awaitOperator(info){
  if(!interactive)return 'confirm';
  output.write(describe(info)+'\n');
  const a=String(await ask('Realisez le geste dans Chromium puis [c] constate, [p] pause, [s] sauter, [a] abandonner : ')).trim().toLowerCase()[0];
  const d=DECISIONS[a]||'pause';if(d==='pause'||d==='abort')throw new OperatorStop(d,info.id);return d;
 }
 return {interactive,confirmWrite,awaitOperator,close:()=>{if(rl)rl.close();}};
}
/** Correlation : UNE offre et UNE commande par marche, propagees dans les checkpoints (store.corr[market]). */
function corrGet(store,market){return (store.corr&&store.corr[market])||{};}
function corrSet(store,market,patch){
 const cur=corrGet(store,market),next={...cur};
 for(const [k,v] of Object.entries(patch)){
  if(v==null)continue;
  if(cur[k]&&cur[k]!==v)throw Object.assign(new Error('P16_CORRELATION_CONFLICT_'+k),{p16:'P16_CORRELATION_CONFLICT_'+k});
  next[k]=v;
 }
 return {...store,corr:{...(store.corr||{}),[market]:next}};
}
/** Mesures ERGO : cle stable resolution/onglet/phase ; seuls les echecs sont rejoues. */
const ergoKey=(market,viewport,tab,phase)=>['ERGO',market,viewport,tab,phase].join('.');
function ergoPending(done,wanted){return wanted.filter(k=>!done.has(k));}
/** Distinction explicite des preuves : HISTORIQUE (checkpoint relu), NOUVEAU (ecrit ce run), RESERVE, NOT_EXECUTED. */
function classifyEvidence(row,{runId=null,cpRunId=null}={}){
 const s=row&&row.state;
 if(s==='NOT_EXECUTED')return 'NOT_EXECUTED';
 if(s==='RESERVE'||s==='BLOCKED'||s==='FAIL')return s==='RESERVE'?'RESERVE':s;
 if(s==='ACQUIS')return 'HISTORIQUE';
 if(s==='PASS')return cpRunId&&runId&&cpRunId!==runId?'HISTORIQUE':'NOUVEAU';
 return 'NOT_EXECUTED';
}
function evidenceSummary(rows,ctx){
 const out={HISTORIQUE:[],NOUVEAU:[],RESERVE:[],NOT_EXECUTED:[],FAIL:[],BLOCKED:[]};
 for(const r of rows)(out[classifyEvidence(r,ctx)]||out.NOT_EXECUTED).push(r.id);
 return out;
}
/** Compare ce que l'operateur a poste (corps reel de la requete) a ce que PG a persiste : aucune valeur attendue n'est lue d'un fichier. */
function postedMatches(posted,persisted,pairs){
 if(!posted||!persisted)return {ok:false,reason:'P16_POSTED_OR_PERSISTED_MISSING'};
 for(const [pk,dk] of pairs){if(String(posted[pk]??'').trim()!==String(persisted[dk]??'').trim())return {ok:false,reason:'P16_POSTED_PERSISTED_MISMATCH_'+pk};}
 return {ok:true};
}
module.exports={OperatorStop,describe,createGuide,corrGet,corrSet,ergoKey,ergoPending,classifyEvidence,evidenceSummary,postedMatches};
