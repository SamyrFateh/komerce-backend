/** @komerce-arch-lite
 * @role local-recipe-guided-run-core
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Mode automatique guide ECO KM : controleur pause/reprise/arret (temporisation injectable), bandeau francais + overlay data-recette-guide, liste blanche d'ecritures reseau, scenarios fictifs RECETTE-FICTIF, registre des anomalies. Fonctions pures ou a flux injectes ; aucune ecriture metier.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {OperatorStop}=require('./guided.cjs');
const TIMING=Object.freeze({slowMo:800,pauseMs:3000,slice:200});
const PREFIX='RECETTE-FICTIF';
const CODE_PREFIX='RECETTE_FICTIF';

// ---------------------------------------------------------------- controleur
/** sleep injectable : les tests passent un faux horloge, jamais d'attente reelle. */
function createController({sleep=ms=>new Promise(r=>setTimeout(r,ms)),slice=TIMING.slice}={}){
 let state='running',reason=null,waiters=[],pending=null;const subs=[];
 const emit=()=>{for(const f of subs){try{f(state,reason);}catch{}}};
 const wake=()=>{const w=waiters;waiters=[];for(const r of w)r();};
 const stopErr=()=>new OperatorStop('abort','GUIDED',reason);
 const api={
  get state(){return state;},get stopped(){return state==='stopped';},get paused(){return state==='paused';},get reason(){return reason;},
  get awaitingConfirm(){return pending?pending.info:null;},
  onChange(f){subs.push(f);},
  pause(){if(state==='running'){state='paused';emit();}},
  resume(){if(state==='paused'){state='running';wake();emit();}},
  stop(why='OPERATEUR'){if(state==='stopped')return;state='stopped';reason=why;wake();if(pending){const p=pending;pending=null;p.reject(stopErr());}emit();},
  /** frontiere de geste : bloque tant que la pause est active, leve OperatorStop apres un arret. */
  async checkpoint(){while(state==='paused')await new Promise(r=>waiters.push(r));if(state==='stopped')throw stopErr();},
  /** attente interrompable par tranches : la pause gele le decompte, l'arret l'interrompt. */
  async wait(ms){let left=Math.max(0,ms);await api.checkpoint();while(left>0){const d=Math.min(slice,left);await sleep(d);left-=d;await api.checkpoint();}},
  /** confirmation explicite de l'operateur (ECO.08/ECO.09) : 'confirm' | 'skip' ; l'arret la rejette. */
  confirm(info){if(state==='stopped')return Promise.reject(stopErr());return new Promise((resolve,reject)=>{pending={info,resolve,reject};emit();});},
  answer(a){if(!pending)return false;const p=pending;pending=null;p.resolve(a==='skip'?'skip':'confirm');emit();return true;},
  /** commande unique : touches console (p r q c s) ET boutons de l'overlay. */
  command(k){
   const c=String(k||'').trim().toLowerCase()[0];
   if(c==='p')api.pause();else if(c==='r')api.resume();else if(c==='q')api.stop('OPERATEUR');
   else if(c==='c'||c==='s')return api.answer(c==='c'?'confirm':'skip')?true:'IGNORED';else return false;
   return true;
  }
 };
 return api;
}
/** touches console p/r/q (+ c/s pour une confirmation) ; Ctrl+C = arret. Retourne detach(). */
function attachKeys(ctl,{input=process.stdin,output=process.stdout}={}){
 let raw=false;
 try{if(input.isTTY&&typeof input.setRawMode==='function'){input.setRawMode(true);raw=true;}}catch{}
 if(typeof input.resume==='function')input.resume();
 const onData=buf=>{for(const ch of String(buf)){if(ch==='\u0003'){ctl.stop('OPERATEUR_CTRL_C');continue;}const cr=ctl.command(ch);if(cr==='IGNORED'&&output&&output.write){output.write('['+ch.toLowerCase()+'] ignore : aucune confirmation en attente (rien n\'a ete enregistre)\n');continue;}if(cr&&output&&output.write){output.write('['+ch.toLowerCase()+'] '+(ctl.stopped?'arret demande':ctl.paused?'pause (reprise : r)':'reprise')+'\n');}}};
 input.on('data',onData);
 return ()=>{input.off('data',onData);try{if(raw)input.setRawMode(false);}catch{}if(typeof input.pause==='function')input.pause();};
}

// ---------------------------------------------------------------- registre des anomalies
const SEVERITY=Object.freeze(['BLOQUANT','MAJEUR','MINEUR','INFO']);
const INTEGRITY_KINDS=Object.freeze(['WRITE_OUTSIDE_WHITELIST','TARGET_MISMATCH','TARGET_UNREACHABLE','M06_TOUCHED','UNEXPECTED_WRITE']);
const FIX_BY_KIND=Object.freeze({
 JS_ERROR:'Corriger l\'exception JavaScript de l\'ecran (voir la pile en preuve) ; ajouter un test du composant concerne.',
 CONSOLE_ERROR:'Traiter l\'erreur console : cause applicative ou ressource manquante.',
 HTTP_ERROR_4XX:'Verifier si le refus est legitime ; sinon corriger le contrat entre l\'ecran et l\'API et afficher un message metier explicite.',
 HTTP_ERROR_5XX:'Corriger l\'erreur serveur (journal de l\'API) ; l\'ecran doit afficher un message exploitable.',
 FORM_ABSENT:'Rendre le formulaire disponible pour ce profil/perimetre, ou expliquer a l\'ecran pourquoi il ne l\'est pas.',
 ACTION_DISABLED:'Expliquer a l\'ecran la condition qui desactive l\'action (infobulle ou message) ou la lever.',
 UI_PG_MISMATCH:'Aligner l\'affichage sur la valeur persistee (projection serveur) ; verifier la conversion/arrondi.',
 OVERFLOW_1440:'Corriger la mise en page desktop (min-width, grille, tableaux) pour supprimer le debordement horizontal.',
 OVERFLOW_390:'Corriger la mise en page mobile : colonnes empilees, tableaux defilables dans leur conteneur.',
 CENTER_NOT_NAVIGABLE:'Rendre consultable dans l\'atelier tout centre cree par formulaire natif (carte de centre).',
 STEP_FAILED:'Analyser la cause (raison en preuve) puis corriger l\'ecran ou le contrat concerne.',
 EXPLANATION_MISSING:'Ajouter a l\'ecran l\'objectif, la consequence et l\'etat constate de l\'etape.',
 JOURNEY_UNREADABLE:'Rendre la lecture du parcours ECO disponible pour ce profil ou afficher la raison du refus.',
 WRITE_OUTSIDE_WHITELIST:'ARRET INTEGRITE : ecriture reseau hors liste blanche refusee ; identifier l\'ecran emetteur avant toute reprise.',
 TARGET_MISMATCH:'ARRET INTEGRITE : la cible observee differe de la cible epinglee ; ne pas reprendre sans requalification.',
 M06_TOUCHED:'ARRET INTEGRITE : M06 a change ; ne pas reprendre, analyser le journal M06.',
 UNEXPECTED_WRITE:'ARRET INTEGRITE : ecriture inattendue hors liste blanche d\'etape ; analyser les deltas de tables.'
});
const clip=(s,n=400)=>String(s==null?'':typeof s==='string'?s:JSON.stringify(s)).replace(/\s+/g,' ').slice(0,n);
function createAnomalies({dir=null,writeFile=fs.writeFileSync,rename=fs.renameSync,now=()=>new Date().toISOString()}={}){
 const items=[],seen=new Set();
 const rank=s=>SEVERITY.indexOf(s);
 function add({step='-',severity='MINEUR',kind,evidence='',fix=null,market='KM'}){
  if(!SEVERITY.includes(severity))throw new Error('ANOMALY_SEVERITY_UNKNOWN');
  if(!kind)throw new Error('ANOMALY_KIND_REQUIRED');
  if(step&&typeof step==='object')step=step.id||step.kind||step.name||JSON.stringify(step).slice(0,80);
  const sev=INTEGRITY_KINDS.includes(kind)?'BLOQUANT':severity;
  const key=[step,kind,clip(evidence,160)].join('|');
  if(seen.has(key))return null;seen.add(key);
  const a={id:'AN-'+String(items.length+1).padStart(3,'0'),step,gravite:sev,kind,market,preuve:clip(evidence),correction:fix||FIX_BY_KIND[kind]||'A analyser.',at:now()};
  items.push(a);flush();return a;
 }
 const sorted=()=>[...items].sort((a,b)=>rank(a.gravite)-rank(b.gravite)||a.id.localeCompare(b.id));
 const esc=s=>String(s).replace(/\|/g,'\\|');
 function toMarkdown(){
  const L=['# Registre des anomalies - recette guidee ECO KM','','Genere : '+now()+' | total : '+items.length+' ('+SEVERITY.map(s=>s+' '+items.filter(x=>x.gravite===s).length).join(', ')+')','',
   '| Id | Etape | Gravite | Anomalie | Preuve | Correction proposee |','|---|---|---|---|---|---|'];
  for(const a of sorted())L.push('| '+[a.id,a.step,a.gravite,a.kind,esc(a.preuve),esc(a.correction)].join(' | ')+' |');
  if(!items.length)L.push('| - | - | - | Aucune anomalie observee | - | - |');
  return L.join('\n')+'\n';
 }
 const toJson=()=>({generated:now(),total:items.length,bySeverity:Object.fromEntries(SEVERITY.map(s=>[s,items.filter(x=>x.gravite===s).length])),integrityStop:items.some(x=>INTEGRITY_KINDS.includes(x.kind)),anomalies:sorted()});
 function flush(){
  if(!dir)return;
  try{fs.mkdirSync(dir,{recursive:true});
   for(const [f,t] of [['anomalies.json',JSON.stringify(toJson(),null,2)],['anomalies.md',toMarkdown()]]){const p=path.join(dir,f);writeFile(p+'.tmp',t);rename(p+'.tmp',p);}
  }catch{}
 }
 return {add,list:()=>sorted(),all:()=>items.slice(),count:()=>items.length,hasIntegrity:()=>items.some(x=>INTEGRITY_KINDS.includes(x.kind)),toJson,toMarkdown,flush,setDir(d){dir=d;flush();}};
}

// ---------------------------------------------------------------- liste blanche reseau
const U='[0-9a-f-]{36}';
const PRICING='^/api/admin/workspaces/pricing/market/(KM|CM|CG|[A-Z0-9]{2,6})/';
const WHITELIST=Object.freeze([
 {kind:'REFERENCE',re:new RegExp(PRICING+'cost-centers/references$')},
 {kind:'POST',re:new RegExp(PRICING+'cost-centers/families/'+U+'/posts$')},
 {kind:'BUDGET',re:new RegExp(PRICING+'cost-centers/posts/'+U+'/budget-revisions$')},
 {kind:'COMMITMENT',re:new RegExp(PRICING+'cost-centers/posts/'+U+'/commitments$')},
 {kind:'ACTUAL',re:new RegExp(PRICING+'cost-centers/posts/'+U+'/actuals$')},
 {kind:'MOVEMENT',re:new RegExp(PRICING+'cost-centers/commitments/'+U+'/movements$')},
 {kind:'ECO_VALIDATION',re:new RegExp(PRICING+'eco-validations$')},
 {kind:'POLICY',re:new RegExp(PRICING+'decision-policy$')},
 {kind:'POLICY_PREVIEW',re:new RegExp(PRICING+'decision-policy/preview$'),readOnly:true},
 {kind:'SIMULATION',re:new RegExp(PRICING+'simulate-impact$'),readOnly:true},
 {kind:'LIFECYCLE',re:/^\/api\/admin\/markets\/([A-Z0-9]{2,6})\/lifecycle$/,needsArm:'LIFECYCLE'}
]);
/** Decision pure : toute ecriture (POST/PUT/PATCH/DELETE) doit etre listee, viser KM, et (lifecycle) etre armee explicitement par l'etape ECO.09 confirmee. */
function guardRequest({method,pathname,market='KM',armed=[]}){
 const m=String(method||'GET').toUpperCase();
 if(['GET','HEAD','OPTIONS'].includes(m))return {allow:true,kind:'READ'};
 if(m==='POST'&&pathname==='/api/auth/login')return {allow:true,kind:'LOGIN'};
 const w=WHITELIST.find(x=>x.re.test(pathname));
 if(!w||m!=='POST')return {allow:false,kind:'WRITE_OUTSIDE_WHITELIST',reason:'GUIDED_WRITE_NOT_WHITELISTED:'+m+' '+pathname};
 const target=(w.re.exec(pathname)||[])[1];
 if(target!==market)return {allow:false,kind:'TARGET_MISMATCH',reason:'GUIDED_TARGET_MARKET_MISMATCH:'+target+' != '+market};
 if(w.needsArm&&!armed.includes(w.needsArm))return {allow:false,kind:'WRITE_OUTSIDE_WHITELIST',reason:'GUIDED_WRITE_NOT_ARMED:'+w.needsArm};
 return {allow:true,kind:w.kind,readOnly:Boolean(w.readOnly)};
}

// ---------------------------------------------------------------- scenarios
const TEXT_KEYS=new Set(['label','reason','evidence_ref','version','justification','source','rationale','allocationBasis','note_fictive']);
const CODE_KEYS=new Set(['code']);
function walk(o,fn,p=''){if(Array.isArray(o))o.forEach((v,i)=>walk(v,fn,p+'['+i+']'));else if(o&&typeof o==='object')for(const [k,v] of Object.entries(o))walk(v,fn,p?p+'.'+k:k);else fn(p,o);}
/** Valide un scenario : KM seul, tout libelle/reference prefixe, codes conformes au contrat serveur ^[A-Z][A-Z0-9_]{1,63}$. */
function validateScenario(sc,letter){
 const errs=[];
 if(!sc||typeof sc!=='object')return ['SCENARIO_INVALID'];
 if(sc.market!=='KM')errs.push('SCENARIO_MARKET_NOT_KM');
 if(sc.id!=='eco-km-'+letter)errs.push('SCENARIO_ID_MISMATCH');
 if(sc.prefix!==PREFIX)errs.push('SCENARIO_PREFIX_MISSING');
 const codeRe=new RegExp('^'+CODE_PREFIX+'_KM_'+letter+'_[A-Z0-9_]{1,40}$');
 walk(sc,(p,v)=>{
  const key=p.split('.').pop().replace(/\[\d+\]$/,'');
  if(typeof v!=='string')return;
  if(CODE_KEYS.has(key)&&p!=='fallback_center.code'&&!codeRe.test(v))errs.push('SCENARIO_CODE_INVALID:'+p);
  else if(TEXT_KEYS.has(key)&&!p.startsWith('fallback_center')&&p!=='post.source'&&!v.includes(PREFIX))errs.push('SCENARIO_TEXT_NOT_PREFIXED:'+p);
 });
 for(const k of ['center','family','resource','post','budget','commitment','actual','validations','policy','adjustment','revision_preview'])if(!sc[k])errs.push('SCENARIO_SECTION_MISSING:'+k);
 for(const k of ['charges','coefficient','floor','margin','simulation'])if(!sc.validations||!sc.validations[k])errs.push('SCENARIO_VALIDATION_MISSING:'+k);
 return errs;
}
/** Les scenarios A, C, D n'ont aucune reference commune (pas de collision ni de rejeu des transactions validees). */
function assertDistinct(scs){
 const seen=new Map(),dup=[];
 for(const sc of scs)walk(sc,(p,v)=>{
  const key=p.split('.').pop().replace(/\[\d+\]$/,'');
  if(typeof v!=='string'||!(CODE_KEYS.has(key)||key==='evidence_ref'||key==='version')||p.startsWith('fallback_center'))return;
  if(seen.has(v)&&seen.get(v)!==sc.id)dup.push(v);else seen.set(v,sc.id);
 });
 return dup;
}
function loadScenario(letter,dir=path.join(__dirname,'..','p16','scenarios')){
 if(!/^[ACD]$/.test(String(letter)))throw Object.assign(new Error('GUIDED_SCENARIO_UNKNOWN'),{p16:'GUIDED_SCENARIO_UNKNOWN',blocked:true});
 const sc=JSON.parse(fs.readFileSync(path.join(dir,'eco-km-'+letter+'.json'),'utf8'));
 const errs=validateScenario(sc,letter);
 if(errs.length)throw Object.assign(new Error('GUIDED_SCENARIO_INVALID:'+errs.slice(0,3).join(',')),{p16:'GUIDED_SCENARIO_INVALID:'+errs.slice(0,3).join(','),blocked:true});
 return sc;
}

// ---------------------------------------------------------------- operations (explication metier francaise)
/** Liste ordonnee des operations metier ECO.03-ECO.12 : objectif, donnees utilisees, resultat attendu. Aucune valeur calculee ici. */
function describeOps(sc){
 const b=sc.budget,c=sc.commitment,a=sc.actual,P=sc.policy;
 const ops=[
  {key:'CENTER',eco:'ECO.03',actor:'admin',title:'Centre de couts',objective:'Creer le centre qui porte la responsabilite des couts de ce perimetre.',data:['code '+sc.center.code,'libelle '+sc.center.label],expected:'Le centre existe en base, rattache au marche KM, et apparait dans l\'atelier.'},
  {key:'FAMILY',eco:'ECO.03',actor:'admin',title:'Categorie (famille) de couts',objective:'Ranger les postes du centre par nature de depense.',data:['code '+sc.family.code,'libelle '+sc.family.label],expected:'La famille est rattachee au centre (PG) et visible dans l\'atelier.'},
  {key:'RESOURCE',eco:'ECO.03',actor:'admin',title:'Ressource',objective:'Declarer le moyen (equipement) auquel le poste se rattache.',data:['code '+sc.resource.code,'libelle '+sc.resource.label,'nature '+sc.resource.resourceKind],expected:'La ressource est rattachee au centre (PG).'},
  {key:'POST',eco:'ECO.03',actor:'admin',title:'Poste de charge et imputation',objective:'Creer le poste de charge fixe et fixer son imputation : attribue en direct au marche KM sur une base explicite.',data:['code '+sc.post.code,'libelle '+sc.post.label,'imputation '+sc.post.allocationPerimeter+' / base '+sc.post.allocationBasis],expected:'Le poste existe, lie a la famille et a la ressource, avec sa charge de structure et son imputation (PG).'},
  {key:'BUDGET_V1',eco:'ECO.03',actor:'admin',title:'Budget du poste',objective:'Fixer l\'enveloppe mensuelle du poste (revision 1).',data:['montant '+b.amount+' '+b.currency,'motif '+b.reason],expected:'Revision 1 enregistree, montant et devise relus en PG et affiches a l\'ecran.'},
  {key:'COMMIT_OPEN',eco:'ECO.03',actor:'admin',title:'Engagement',objective:'Reserver une partie du budget avant la depense.',data:['montant '+c.amount+' '+c.currency,'justificatif '+c.evidence_ref],expected:'Engagement ouvert, reste engage relu en PG et affiche.'},
  {key:'ACTUAL',eco:'ECO.03',actor:'admin',title:'Charge constatee',objective:'Constater une depense reelle dans le journal des charges de structure.',data:['montant '+a.amount+' '+a.currency,'justificatif '+a.evidence_ref],expected:'Evenement de charge present en PG avec le montant saisi.'},
  {key:'COMMIT_CONSUME',eco:'ECO.03',actor:'admin',title:'Imputation de la charge sur l\'engagement',objective:'Rapprocher la charge constatee de l\'engagement : l\'engagement baisse, la charge n\'est pas recomptee.',data:['montant '+(sc.imputation&&sc.imputation.amount),'justificatif '+(sc.imputation&&sc.imputation.evidence_ref)],expected:'Mouvement de consommation lie a la charge, aucun evenement de charge supplementaire.'},
  {key:'ECO_STEP_VALIDATION_charges',eco:'ECO.03',actor:'operator',title:'Validation ECO.03 - charges, budgets, imputations',objective:'Le responsable marche atteste avoir verifie la base de couts ; n\'approuve pas la politique.',data:['justification '+sc.validations.charges.justification,'preuve '+sc.validations.charges.evidence_ref],expected:'Validation append-only horodatee en PG ; l\'etape ECO.03 passe a Fait.'},
  {key:'ECO_STEP_VALIDATION_coefficient',eco:'ECO.04',actor:'operator',title:'Validation ECO.04 - coefficient',objective:'Examiner le coefficient calcule et celui applique, puis justifier le choix.',data:['justification '+sc.validations.coefficient.justification,'preuve '+sc.validations.coefficient.evidence_ref],expected:'Valeurs lues a l\'ecran et comparees au serveur ; validation tracee, aucun coefficient modifie.'},
  {key:'ECO_STEP_VALIDATION_floor',eco:'ECO.05',actor:'operator',title:'Validation ECO.05 - plancher',objective:'Examiner le plancher economique et ses composantes.',data:['justification '+sc.validations.floor.justification,'preuve '+sc.validations.floor.evidence_ref],expected:'Valeurs lues a l\'ecran et comparees au serveur ; validation tracee, aucun prix modifie.'},
  {key:'ECO_STEP_VALIDATION_margin',eco:'ECO.06',actor:'operator',title:'Validation ECO.06 - marge',objective:'Examiner la marge cible souhaitee.',data:['justification '+sc.validations.margin.justification,'preuve '+sc.validations.margin.evidence_ref],expected:'Valeurs lues a l\'ecran et comparees au serveur ; validation tracee, aucune marge modifiee.'},
  {key:'ECO_SIMULATION',eco:'ECO.07',actor:'operator',title:'Simulation tarifaire',objective:'Simuler l\'effet d\'un scenario sans rien enregistrer ; resultat calcule par le moteur existant.',data:['produit : premier produit propose par l\'ecran (lu, non invente)'],expected:'Reponse persisted=false, resultat lu a l\'ecran, PG strictement inchange.'},
  {key:'ECO_STEP_VALIDATION_simulation',eco:'ECO.07',actor:'operator',title:'Validation ECO.07 - simulation',objective:'Tracer l\'examen de la simulation.',data:['justification '+sc.validations.simulation.justification,'preuve '+sc.validations.simulation.evidence_ref],expected:'Validation append-only en PG ; l\'etape ECO.07 passe a Fait.'},
  {key:'ECO_POLICY',eco:'ECO.08',actor:'operator',confirm:true,title:'Approbation de la politique economique',objective:'Approuver une version de politique reprenant les validations ECO.02 a ECO.07. Version append-only a effet immediat, jamais antidatee ; n\'ouvre pas le marche.',data:['version '+P.version,'fenetre '+P.window_days+' j','maturite '+P.maturity_threshold,'couverture '+P.coverage_threshold,'part max '+P.max_disposition_ratio,'preuve '+P.evidence_ref],expected:'Version relue en PG (attestations completes) et reconnue par le serveur (politique approuvee).'},
  {key:'ECO_MARKET_OPEN',eco:'ECO.09',actor:'admin',confirm:true,title:'Ouverture du marche KM',objective:'Faire controler par le serveur que KM peut ouvrir, puis ouvrir. Un refus serveur est legitime et sera consigne tel quel.',data:['marche KM (P16 local uniquement)'],expected:'Soit ouverture effective (statut ACTIVE relu en PG + audit), soit refus legitime avec la liste des ecarts lue a l\'ecran.'},
  {key:'BUDGET_V2',eco:'ECO.10',actor:'admin',title:'Ajustement apres ouverture',objective:'Reviser le budget du poste apres l\'ouverture : revision versionnee et posterieure a l\'ouverture.',data:['montant '+sc.adjustment.amount+' '+sc.adjustment.currency,'motif '+sc.adjustment.reason],expected:'Revision suivante enregistree apres la date d\'ouverture (PG).'},
  {key:'ECO_REVISION_PREVIEW',eco:'ECO.11',actor:'operator',title:'Revision de politique - previsualisation',objective:'Previsualiser l\'impact d\'une revision ciblee avant tout enregistrement.',data:['version '+sc.revision_preview.version,'fenetre '+sc.revision_preview.window_days+' j'],expected:'Reponse persisted=false / read_only=true ; historique de politique strictement inchange en PG.'},
  {key:'HISTORY',eco:'ECO.12',actor:'operator',title:'Historique et tracabilite',objective:'Relire l\'historique des versions de politique, les habilitations et le cloisonnement.',data:['lecture seule'],expected:'Historique append-only non antidate, refus croises lecture/ecriture sur un autre marche.'}
 ];
 return ops.map((o,i)=>({...o,index:i+1,total:ops.length}));
}
function consoleBanner(op){
 if(!op)return '';
 return ['','=== '+op.eco+' - operation '+op.index+'/'+op.total+' : '+op.title+' ===','Objectif : '+op.objective,'Donnees  : '+op.data.join(' | '),'Attendu  : '+op.expected,op.confirm?'Confirmation explicite requise avant l\'ecriture ([c] confirmer, [s] sauter, [q] arreter ou bouton de l\'overlay).':'Commandes : [p] pause  [r] reprise  [q] arret (ou boutons de l\'overlay)'].join('\n');
}
function overlayPayload(op,state,phase='PREPARATION'){return op?{eco:op.eco,title:op.title,index:op.index,total:op.total,objective:op.objective,data:op.data,expected:op.expected,confirm:Boolean(op.confirm),state,phase}:{eco:'',title:'Recette guidee ECO KM',index:0,total:0,objective:'',data:[],expected:'',confirm:false,state};}

// ---------------------------------------------------------------- overlay (script injecte dans la page)
/** Script d'initialisation : bandeau non intrusif [data-recette-guide], uniquement dans le document de premier niveau. */
function overlayInitScript(){
 return '('+function(){
  if(window!==window.top||window.__recetteGuideInstalled)return;window.__recetteGuideInstalled=true;
  var st={};
  function el(t,a,x){var e=document.createElement(t);if(a)for(var k in a)e.setAttribute(k,a[k]);if(x!=null)e.textContent=x;return e;}
  function build(){
   if(!document.body||document.querySelector('[data-recette-guide]'))return;
   var r=el('aside',{'data-recette-guide':'','role':'status','aria-live':'polite'});
   r.style.cssText='position:fixed;right:8px;bottom:8px;z-index:2147483000;width:min(380px,calc(100vw - 16px));max-height:26vh;overflow:auto;background:#10243dee;color:#fff;font:12px/1.35 system-ui,sans-serif;border-radius:8px;padding:6px 8px;box-shadow:0 2px 10px #0006;pointer-events:none;white-space:pre-wrap;overflow-wrap:anywhere';
   var bar=el('div');bar.style.cssText='display:flex;gap:6px;align-items:center;margin-bottom:4px';
   var h=el('strong',{'data-recette-guide-title':''},'Recette guidee');h.style.flex='1';
   function btn(k,t){var b=el('button',{'type':'button','data-recette-guide-cmd':k},t);b.style.cssText='pointer-events:auto;font:inherit;padding:2px 8px;border-radius:5px;border:1px solid #fff8;background:#1d4f91;color:#fff;cursor:pointer';b.addEventListener('click',function(e){e.stopPropagation();if(window.__recetteGuideCmd)window.__recetteGuideCmd(k);});return b;}
   var fold=btn('fold','\u2013');fold.addEventListener('click',function(){var c=r.getAttribute('data-collapsed')==='1';r.setAttribute('data-collapsed',c?'0':'1');paint();});
   bar.append(h,btn('pause','Pause'),btn('resume','Reprise'),btn('stop','Arreter'),fold);
   var body=el('div',{'data-recette-guide-body':''});
   var cf=el('div',{'data-recette-guide-confirm':''});cf.style.cssText='margin-top:6px;display:none;gap:6px';cf.append(btn('confirm','Confirmer : ENREGISTRER cette etape'),btn('skip','Sauter (rien enregistre)'));
   r.append(bar,body,cf);document.body.appendChild(r);paint();
  }
  function paint(){
   var r=document.querySelector('[data-recette-guide]');if(!r)return;
   var col=r.getAttribute('data-collapsed')==='1',b=r.querySelector('[data-recette-guide-body]'),h=r.querySelector('[data-recette-guide-title]'),cf=r.querySelector('[data-recette-guide-confirm]');
   h.textContent=(st.eco?st.eco+' \u00b7 ':'')+(st.title||'Recette guidee')+(st.total?' ('+st.index+'/'+st.total+')':'')+(st.state&&st.state!=='running'?' \u00b7 '+(st.state==='paused'?'PAUSE':'ARRET'):'');
   b.style.display=col?'none':'block';cf.style.display=(!col&&st.confirm&&st.awaiting)?'flex':'none';
   if(col)return;
   b.textContent='';
   var PH={PREPARATION:'PREPARATION : formulaire pre-rempli, RIEN n\u2019est enregistre',CONFIRMATION:'EN ATTENTE DE VOTRE CONFIRMATION : [c] ou bouton enregistrera la ligne',VALIDEE:'VALIDATION EFFECTIVE : ecriture enregistree et relue'};
   if(st.phase&&PH[st.phase]){var pd=el('div');pd.style.cssText='font-weight:700;color:'+(st.phase==='VALIDEE'?'#8be0a8':st.phase==='CONFIRMATION'?'#ffd479':'#cfe3ff');pd.textContent=PH[st.phase];b.appendChild(pd);}
   [['Objectif',st.objective],['Donnees',(st.data||[]).join('\n')],['Attendu',st.expected]].forEach(function(p){if(!p[1])return;var d=el('div');var s=el('b',null,p[0]+' : ');d.append(s,document.createTextNode(p[1]));b.appendChild(d);});
  }
  window.__recetteGuideSet=function(s){st=s||{};build();paint();};
  window.__recetteGuideYield=function(h){var r=document.querySelector('[data-recette-guide]');if(r)r.style.visibility=h?'hidden':'visible';};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',build);else build();
  if(window.matchMedia&&window.matchMedia('(max-width:480px)').matches)document.addEventListener('DOMContentLoaded',function(){var r=document.querySelector('[data-recette-guide]');if(r){r.setAttribute('data-collapsed','1');paint();}});
 }.toString()+')();';
}

// ---------------------------------------------------------------- mesures et comparaisons pures
/** Debordement horizontal : doc {sw,cw}, forms [{title,scrollW,clientW}] ; l'overlay n'est jamais mesure. */
function overflowFindings(m,{viewport,step}){
 const out=[],kind=viewport>=1000?'OVERFLOW_1440':'OVERFLOW_390';
 if(m&&m.doc&&m.doc.sw>m.doc.cw+1)out.push({step,severity:viewport>=1000?'MINEUR':'MAJEUR',kind,evidence:'document '+m.doc.sw+' > '+m.doc.cw+' a '+viewport+' px'});
 for(const f of (m&&m.forms)||[])if(f.scrollW>f.clientW+1)out.push({step,severity:viewport>=1000?'MINEUR':'MAJEUR',kind,evidence:'formulaire "'+String(f.title||f.sig||'?').slice(0,60)+'" '+f.scrollW+' > '+f.clientW+' a '+viewport+' px'});
 return out;
}
const digits=s=>String(s).replace(/[\s\u00A0\u202F]/g,'');
/** UI vs PG : chaque valeur lue en PG doit figurer dans le texte affiche (separateurs de milliers ignores). */
function compareUiPg(uiText,pairs,{step}){
 const t=digits(uiText),out=[];
 for(const [name,v] of pairs){if(v==null)continue;const want=digits(String(v).replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,''));if(want&&!t.includes(want)&&!t.includes(want.replace(/\./g,',')))out.push({step,severity:'MAJEUR',kind:'UI_PG_MISMATCH',evidence:name+' = '+v+' (PG) introuvable a l\'ecran'});}
 return out;
}
/** Classe une reponse HTTP >= 400 (hors refus attendus d'une etape de refus). */
function classifyHttp(status,pathname,{step}){
 if(status<400)return null;
 return {step,severity:status>=500?'MAJEUR':'MINEUR',kind:status>=500?'HTTP_ERROR_5XX':'HTTP_ERROR_4XX',evidence:status+' '+pathname};
}

// ---------------------------------------------------------------- ECO.09 / ECO.12 : verdicts purs
/** ECO.09 : trois etats distincts. Seule l'ouverture effective (ACTIVE relu en PG) est ACQUIS ; un refus n'a jamais de checkpoint acquis. */
function openOutcome({lifecycle=null,buttonPresent=false,disabled=false,serverCode=null,gaps=''}={}){
 if(lifecycle==='ACTIVE')return {case:'OUVERTURE_EFFECTIVE',state:'ACQUIS',acquis:true,openingExecuted:true};
 if(serverCode||!buttonPresent||disabled){const code=serverCode?String(serverCode):null;return {case:'REFUS_LEGITIME',state:'RESERVE',acquis:false,openingExecuted:false,serverCode:code,gaps:String(gaps||'').slice(0,600),reason:'P16_ECO_ACTIVATION_REFUSED_LEGITIMATE'+(code?':'+code:'')};}
 return {case:'PREPARATION_COMPLETE',state:'READY',acquis:false,openingExecuted:false};
}
/** ECO.12 : cloisonnement KM par l'UI native (selecteur de marche) + lecture PG des habilitations ; indeterminable => NOT_EXECUTED. */
/** exempt : marches fictifs de recette explicitement attribues (XR, sequence eco-open-proof) ; jamais CM/CG/KM ni un marche reel. */
function isolationVerdict({selectorFound=null,marketOptions=[],foreignMemberships=null,exempt=[]}={}){
 if(foreignMemberships==null)return {state:'NOT_EXECUTED',reason:'P16_ECO_ISOLATION_PG_UNREADABLE'};
 if(selectorFound===null)return {state:'NOT_EXECUTED',reason:'P16_ECO_ISOLATION_UI_NOT_OBSERVED'};
 const other=marketOptions.filter(v=>v&&!['KM','',undefined,...exempt].includes(v)&&!/^(ALL|)$/.test(v));
 if(other.length)return {state:'FAIL',reason:'P16_ECO_SCOPE_NOT_ISOLATED_UI:'+other.join(',')};
 if(foreignMemberships>0)return {state:'FAIL',reason:'P16_ECO_SCOPE_NOT_ISOLATED_PG:'+foreignMemberships};
 return {state:'PASS',readRefused:true,writeRefused:true,uiSelector:Boolean(selectorFound)};
}
module.exports={openOutcome,isolationVerdict,TIMING,PREFIX,CODE_PREFIX,createController,attachKeys,SEVERITY,INTEGRITY_KINDS,createAnomalies,WHITELIST,guardRequest,validateScenario,assertDistinct,loadScenario,describeOps,consoleBanner,overlayPayload,overlayInitScript,overflowFindings,compareUiPg,classifyHttp};
