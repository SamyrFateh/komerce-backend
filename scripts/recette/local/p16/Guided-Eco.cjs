/** @komerce-arch-lite
 * @role g6-local-recipe-p16-eco-guided-journey
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Deroule natif guide ECO.03-ECO.12 KM (scenario fictif RECETTE-FICTIF) : memes formulaires natifs que les lots P16, moteur d'etapes existant (reconcile, checkpoint, liste blanche), explications francaises, captures avant/apres, collecte d'anomalies. Aucun SQL d'ecriture, aucun appel API d'ecriture direct.
 * @impact-areas recette, economic-cost-references
 */
'use strict';
const path=require('node:path');
const GR=require('../orchestrator/guided-run.cjs'),GD=require('../orchestrator/guided.cjs'),ECO=require('../orchestrator/eco.cjs'),RR=require('../orchestrator/ref-resolver.cjs');
const Lots=require('./Lots-P16.cjs');
const {_step:step,_mk:mk,_ui:UI,_eco:EC}=Lots;
const REFRE=/\/cost-centers\/references$/,POSTRE=/\/cost-centers\/families\/[0-9a-f-]{36}\/posts$/;
/** Mesure DOM (executee dans chaque frame) : debordement du document et des formulaires visibles. L'overlay n'est jamais mesure. */
const MEASURE=()=>{
 const vis=e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return r.width>0&&r.height>0&&c.visibility!=='hidden'&&c.display!=='none';};
 return {doc:{sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth},
  forms:[...document.querySelectorAll('form')].filter(f=>vis(f)&&!f.closest('[data-recette-guide]')).map(f=>{const s=f.closest('details')&&f.closest('details').querySelector(':scope > summary');return {title:((s&&s.textContent)||'').trim().slice(0,80),sig:[...f.querySelectorAll('[name]')].map(i=>i.name).join(','),scrollW:f.scrollWidth,clientW:f.clientWidth};})};
};
async function runGuidedEco(H){
 const letter=H.env.KOMERCE_P16_GUIDED_SCENARIO||'A',sc=GR.loadScenario(letter),ops=GR.describeOps(sc);
 const byKind=Object.fromEntries(ops.map(o=>[o.key,o])),anom=H.anom,ctl=H.ctl,LG='P16.4-ECO-G'+letter,LC=ECO.LOT;
 const p=H.PERIMS.find(x=>x.key==='KM');H.check(p&&H.sel(p)&&H.writeMarkets.includes('KM')&&H.env.KOMERCE_P16_ECO_WRITE==='1','P16_GUIDED_KM_ECO_WRITE_REQUIRED');
 const R=k=>'RECETTE-FICTIF-KM-'+letter+'-'+k,ep=UI.pre(p)+'/eco-journey',mid=await H.marketId('KM');
 const HALT=ECO.createHalt(),CRITICAL=['ECO_SIMULATION','ECO_POLICY','ECO_MARKET_OPEN'];
 const S={reconciling:0,useFallback:false,center:null,family:null,resource:null,post:null,opened:false,crossWriteRefused:false,crossReadRefused:false,ok:{}};
 H.report.guidedReads=H.report.guidedReads||[];byKind.ERGO_HISTORY=byKind.HISTORY;
 const kindOf=id=>String(id).split('.').slice(3).join('.');
 // ----- pilotage : temporisation, banniere, confirmation explicite -----
 H.pause=()=>ctl.wait(GR.TIMING.pauseMs);
 H.gate=async()=>{await ctl.checkpoint();return true;};
 H.banner=info=>{const op=byKind[kindOf(info.id)];H.setGuidedOp({id:info.id,op});console.log(GR.consoleBanner(op));return '';};
 H.guide={interactive:true,close(){},async awaitOperator(){return 'confirm';},
  async confirmWrite(info){const op=byKind[kindOf(info.id)];await ctl.checkpoint();
   if(op&&op.confirm){console.log('>>> CONFIRMATION EXPLICITE REQUISE pour '+op.eco+' : [c] confirmer, [s] sauter, [q] arreter (ou boutons de l\'overlay)');return ctl.confirm({id:info.id});}
   return 'confirm';}};
 const cap=async n=>{try{await H.page().screenshot({path:path.join(H.dir(),LG+'.'+n+'.png'),animations:'disabled',timeout:10000});}catch{}};
 const stopIfNeeded=()=>{if(ECO.abortDecision({stopped:ctl.stopped,reconciling:S.reconciling>0})==='ABORT_NOW')throw new GD.OperatorStop('abort','GUIDED',ctl.reason);};
 async function measureAll(){const out={doc:{sw:0,cw:1},forms:[]};
  for(const f of H.page().frames()){try{const m=await f.evaluate(MEASURE);if(m.doc.sw-m.doc.cw>out.doc.sw-out.doc.cw)out.doc=m.doc;out.forms.push(...m.forms);}catch{}}return out;}
 async function overflow(label,vp){try{for(const f of GR.overflowFindings(await measureAll(),{viewport:vp,step:label}))anom.add(f);}catch{}}
 async function pass390(label,openFn){
  if(process.env.KOMERCE_P16_MOBILE!=='1')return;/* mobile reporte (decision proprietaire) : desktop 1440 seul par defaut */
  try{await H.page().setViewportSize({width:390,height:844});await openFn();await cap(label+'.390');await overflow(label,390);}
  catch(e){anom.add({step:label,severity:'MINEUR',kind:'STEP_FAILED',evidence:'passage 390 impossible : '+H.reasonOf(e)});}
  finally{try{await H.page().setViewportSize({width:1440,height:900});}catch{}}
 }
 // ----- integrite : cible, M06 -----
 async function integrity(where){
  // Page de connexion affichee en cours de run = session perdue (pas une derive de cible) : reconnexion native du meme profil, tracee.
  try{const pg=H.page&&H.page();if(pg&&/\/login/.test(pg.url())){anom.add({step:where,severity:'MAJEUR',kind:'SESSION_LOST',evidence:'page de connexion affichee : '+pg.url()});await H.relogin();}}catch{}
  // Une lenteur reseau (timeout) n'est pas une derive de cible : 3 essais espaces avant de conclure. Toute autre erreur = derive reelle -> arret integrite.
  let last=null;for(let i=0;i<3;i++){try{await H.targetCheck();last=null;break;}catch(e){last=e;const r=String(H.reasonOf(e)||'');if(!/TIMEOUT|aborted|AbortError|ECONNRESET|fetch failed/i.test(r))break;await new Promise(z=>setTimeout(z,3000*(i+1)));}}
  if(last){const r=String(H.reasonOf(last)||'');const transient=/TIMEOUT|aborted|AbortError|ECONNRESET|fetch failed/i.test(r);anom.add({step:where,severity:'BLOQUANT',kind:transient?'TARGET_UNREACHABLE':'TARGET_MISMATCH',evidence:r});ctl.stop(transient?'INTEGRITE:TARGET_UNREACHABLE':'INTEGRITE:TARGET');}
  try{if(!(await H.m06Unchanged())){anom.add({step:where,severity:'BLOQUANT',kind:'M06_TOUCHED',evidence:'compteur ou journal M06 modifie'});ctl.stop('INTEGRITE:M06');}}catch{}
  stopIfNeeded();
 }
 async function run(spec,hint){
  // fail-closed : precondition non satisfaite en amont => aval NOT_EXECUTED, aucune ecriture
  if(HALT.tripped()){const r=HALT.rowFor(spec.id);Object.assign(r,{lot:LG,perim:'KM',kind:kindOf(spec.id)});H.report.rows.push(r);H.log('NOT_EXECUTED',spec.id+' — '+HALT.why);return null;}
  await ctl.checkpoint();await integrity('avant '+spec.id);
  const n0=H.report.rows.length,proof=await step(H,spec);
  const row=H.report.rows.slice(n0).find(r=>r.id===spec.id)||{};
  S.ok[kindOf(spec.id)]=Boolean(proof);
  if(!proof&&['FAIL','BLOCKED'].includes(row.state)&&CRITICAL.includes(kindOf(spec.id)))HALT.trip('P16_PREREQ_'+spec.id);
  if(!proof&&['FAIL','BLOCKED'].includes(row.state)){
   if(/^P16_WRITE_NOT_ALLOWED/.test(row.reason||'')){anom.add({step:spec.id,severity:'BLOQUANT',kind:'UNEXPECTED_WRITE',evidence:row.reason});ctl.stop('INTEGRITE:WRITE');}
   else anom.add({step:spec.id,severity:row.state==='FAIL'?'MAJEUR':'MINEUR',kind:/FORM_ABSENT/.test(row.reason||'')?'FORM_ABSENT':'STEP_FAILED',evidence:row.reason||row.state});
  }
  if(proof){H.setGuidedOp({id:spec.id,op:byKind[kindOf(spec.id)],phase:'VALIDEE'});await overflow(spec.id,1440);if(hint&&hint.uiCheck){try{await hint.uiCheck(proof);}catch(e){anom.add({step:spec.id,severity:'MINEUR',kind:'STEP_FAILED',evidence:'controle UI impossible : '+H.reasonOf(e)});}}}
  await integrity('apres '+spec.id);stopIfNeeded();return proof;
 }
 const deadOf=(...ks)=>{const k=ks.find(x=>!S.ok[x]);return k?'P16_PREREQ_'+LG+'.KM.'+k:undefined;};
 const spec=(kind,ref,extra)=>{const o=byKind[kind];if(extra&&extra.reconcile){const rc=extra.reconcile;extra={...extra,reconcile:async()=>{S.reconciling++;try{return await rc();}finally{S.reconciling--;}}};}return mk(H,p,LG,kind,ref,o.title,o.objective,o.expected,{shot:true,atelier:o.title,consequence:o.expected,prefill:true,...extra});};
 const sd=async(F,text,id)=>{try{return await H.openDetails(F,text);}catch(e){anom.add({step:id,severity:'MAJEUR',kind:'FORM_ABSENT',evidence:'section "'+text+'" introuvable'});throw Object.assign(new Error('P16_FORM_ABSENT_'+text.replace(/\W+/g,'_').slice(0,30)),{p16:'P16_FORM_ABSENT_'+text.replace(/\W+/g,'_').slice(0,30),blocked:true});}};
 const fill=async(loc,v)=>{await ctl.checkpoint();await loc.fill(String(v));};
 const asAdmin=()=>H.switchActor(null),asOp=()=>H.switchActor(RR.operatorEmail('KM'));
 // ----- lectures PG (SELECT) -----
 const q=async(sql,a)=>(await H.db.query(sql,a)).rows;
 const centerBy=async code=>(await q('SELECT id,code,label,market_id,is_active FROM economic_cost_centers WHERE code=$1 AND market_id=$2',[code,mid]))[0]||null;
 async function loadState(){
  S.mine=await centerBy(sc.center.code);
  const fam=(await q('SELECT f.id,f.center_id,f.code,f.label FROM economic_cost_families f JOIN economic_cost_centers c ON c.id=f.center_id WHERE f.code=$1 AND c.market_id=$2',[sc.family.code,mid]))[0]||null;
  S.family=fam;
  if(fam){S.useFallback=!S.mine||fam.center_id!==S.mine.id;S.center=(await q('SELECT id,code,label,market_id,is_active FROM economic_cost_centers WHERE id=$1',[fam.center_id]))[0];}
  else S.center=S.useFallback?await centerBy(sc.fallback_center.code):S.mine;
  const cid=S.center&&S.center.id;
  S.resource=cid?((await q('SELECT id,center_id,code,label,resource_kind FROM economic_cost_resources WHERE center_id=$1 AND code=$2',[cid,sc.resource.code]))[0]||null):null;
  S.post=cid?((await q('SELECT po.id,po.center_id,po.family_id,po.resource_id,po.code,po.label,po.economic_nature,po.allocation_perimeter,po.allocation_basis,po.structure_charge_id,f.label AS family_label,c.label AS center_label FROM economic_cost_posts po JOIN economic_cost_families f ON f.id=po.family_id JOIN economic_cost_centers c ON c.id=po.center_id WHERE po.center_id=$1 AND po.code=$2',[cid,sc.post.code]))[0]||null):null;
 }
 const budgetRow=(reason)=>q("SELECT id,revision,previous_revision,currency,amount_native::text AS amount_native,amount_eur::text AS amount_eur,period_start::text AS period_start,recorded_at FROM economic_cost_budget_revisions WHERE post_id=$1 AND reason=$2",[S.post&&S.post.id,reason]).then(r=>r[0]||null);
 const commitRow=ref=>q("SELECT id,currency,amount_native::text AS amount_native,amount_eur::text AS amount_eur,period_start::text AS period_start FROM economic_cost_commitments WHERE post_id=$1 AND evidence_ref=$2",[S.post&&S.post.id,ref]).then(r=>r[0]||null);
 const eventRow=ref=>S.post&&S.post.structure_charge_id?q("SELECT id,currency,amount_original::text AS amount_original FROM economic_structure_cost_events WHERE charge_id=$1 AND evidence_ref=$2",[S.post.structure_charge_id,ref]).then(r=>r[0]||null):null;
 const moveRow=ref=>q("SELECT m.id,m.kind,m.amount_native::text AS amount_native,m.structure_event_id FROM economic_cost_commitment_movements m JOIN economic_cost_commitments k ON k.id=m.commitment_id WHERE k.post_id=$1 AND m.evidence_ref=$2 AND m.kind='CONSUME_STRUCTURE'",[S.post&&S.post.id,ref]).then(r=>r[0]||null);
 const sc4=UI.scaled,eq=(a,b)=>sc4(a)!==null&&sc4(a)===sc4(b);
 const lifecycle=async()=>(await q('SELECT lifecycle_status FROM markets WHERE id=$1',[mid]))[0]?.lifecycle_status||null;
 // ----- navigation -----
 async function openCenterF(id){
  await H.ensureBrowser();H.cur.market='KM';await H.cockpit(p,true);
  const label=S.useFallback?sc.fallback_center.label:sc.center.label;
  try{return await H.ensureCenter(p,label);}
  catch(e){
   if(S.useFallback||!(e.blocked&&e.p16==='P16_CENTER_NOT_NAVIGABLE_IN_UI'))throw e;
   anom.add({step:id,severity:'MAJEUR',kind:'CENTER_NOT_NAVIGABLE',evidence:'centre "'+sc.center.label+'" cree mais non consultable dans l\'atelier ; repli sur le centre canonique "'+sc.fallback_center.label+'" (ajouts uniquement)'});
   S.useFallback=true;const c=await centerBy(sc.fallback_center.code);H.check(c,'P16_FALLBACK_CENTER_ABSENT');S.center=c;
   await H.cockpit(p,true);return H.ensureCenter(p,sc.fallback_center.label);
  }
 }
 let form=null,formCtx=null;
 // ========================= ECO.03 : donnees de couts (admin central, perimetre KM) =========================
 async function eco03(){
  await loadState();
  const id=k=>LG+'.KM.'+k;
  // centre
  let o=await run(spec('CENTER',R('CENTER'),{
   reconcile:async()=>{const c=await centerBy(sc.center.code);return c&&{id:c.id,code:c.code,label:c.label};},
   native:{open:async()=>{await H.ensureBrowser();H.cur.market='KM';const F=await H.cockpit(p,true);await sd(F,'Configurer les centres',id('CENTER'));const d=await sd(F,'Ajouter un centre',id('CENTER'));form=d.locator('form');
     await fill(form.locator('[name=code]'),sc.center.code);await fill(form.locator('[name=label]'),sc.center.label);await fill(form.locator('[name=reason]'),sc.center.reason);await cap('CENTER.avant');},
     submit:()=>H.submit(form,'Enregistrer',REFRE)},
   verify:async()=>{await loadState();const c=S.mine;H.check(c&&c.label===sc.center.label&&String(c.market_id)===String(mid),'P16_PG_CENTER_MISMATCH');await cap('CENTER.apres');return {id:c.id,code:c.code,label:c.label};},
   pgMsg:'centre present en PG, rattache au marche KM'}));
  if(!o&&!S.mine)return;
  // famille
  o=await run(spec('FAMILY',R('FAMILY'),{dead:deadOf('CENTER'),
   reconcile:async()=>{await loadState();return S.family&&{id:S.family.id,center_id:S.family.center_id,code:S.family.code};},
   native:{open:async()=>{const F=await openCenterF(id('FAMILY'));await sd(F,'Configurer ce centre',id('FAMILY'));const d=await sd(F,'Ajouter une famille',id('FAMILY'));form=d.locator('form');
     await fill(form.locator('[name=code]'),sc.family.code);await fill(form.locator('[name=label]'),sc.family.label);await fill(form.locator('[name=reason]'),sc.family.reason);await cap('FAMILY.avant');},
     submit:()=>H.submit(form,'Enregistrer',REFRE)},
   verify:async()=>{await loadState();H.check(S.family&&S.family.label===sc.family.label&&S.family.center_id===S.center.id,'P16_PG_FAMILY_MISMATCH');await cap('FAMILY.apres');return {id:S.family.id,center_id:S.family.center_id,code:S.family.code};},
   pgMsg:'categorie rattachee au centre'}));
  // ressource
  o=await run(spec('RESOURCE',R('RESOURCE'),{dead:deadOf('CENTER','FAMILY'),
   reconcile:async()=>{await loadState();return S.resource&&{id:S.resource.id,code:S.resource.code};},
   native:{open:async()=>{const F=await openCenterF(id('RESOURCE'));await sd(F,'Configurer ce centre',id('RESOURCE'));const d=await sd(F,'Ajouter une ressource',id('RESOURCE'));form=d.locator('form');
     await fill(form.locator('[name=code]'),sc.resource.code);await fill(form.locator('[name=label]'),sc.resource.label);await fill(form.locator('[name=resourceKind]'),sc.resource.resourceKind);await fill(form.locator('[name=reason]'),sc.resource.reason);await cap('RESOURCE.avant');},
     submit:()=>H.submit(form,'Enregistrer',REFRE)},
   verify:async()=>{await loadState();H.check(S.resource&&S.resource.label===sc.resource.label&&S.resource.center_id===S.center.id&&S.resource.resource_kind===sc.resource.resourceKind,'P16_PG_RESOURCE_MISMATCH');await cap('RESOURCE.apres');return {id:S.resource.id,code:S.resource.code,resource_kind:S.resource.resource_kind};},
   pgMsg:'ressource rattachee au centre'}));
  // poste + imputation
  o=await run(spec('POST',R('POST'),{dead:deadOf('CENTER','FAMILY','RESOURCE'),
   reconcile:async()=>{await loadState();return S.post&&{id:S.post.id,code:S.post.code,perimeter:S.post.allocation_perimeter,basis:S.post.allocation_basis};},
   native:{open:async()=>{const F=await openCenterF(id('POST'));const fb=F.locator('button.kmc-v7-family',{hasText:new RegExp('^\\s*'+H.esc(sc.family.label)+'\\s*$')});
     try{await fb.first().waitFor({timeout:15000});}catch{anom.add({step:id('POST'),severity:'MAJEUR',kind:'FORM_ABSENT',evidence:'categorie "'+sc.family.label+'" absente de l\'atelier'});throw Object.assign(new Error('P16_FORM_ABSENT_famille'),{p16:'P16_FORM_ABSENT_famille',blocked:true});}
     await fb.first().click();const d=await sd(F,'Ajouter un poste',id('POST'));form=d.locator('form');
     await fill(form.locator('[name=label]'),sc.post.label);await fill(form.locator('[name=code]'),sc.post.code);
     await form.locator('[name=economicNature]').selectOption(sc.post.economicNature);await form.locator('[name=allocationPerimeter]').selectOption(sc.post.allocationPerimeter);
     await fill(form.locator('[name=allocationBasis]'),sc.post.allocationBasis);await form.locator('[name=source]').selectOption(sc.post.source);
     await form.locator('[name=resourceId]').selectOption({label:sc.resource.label});await fill(form.locator('[name=reason]'),sc.post.reason);await cap('POST.avant');},
     submit:()=>H.submit(form,'Créer le poste',POSTRE)},
   verify:async()=>{await loadState();const x=S.post;H.check(x&&x.family_id===S.family.id&&x.resource_id===S.resource.id&&x.economic_nature===sc.post.economicNature&&x.allocation_perimeter===sc.post.allocationPerimeter&&x.allocation_basis===sc.post.allocationBasis&&x.structure_charge_id,'P16_PG_POST_MISMATCH');await cap('POST.apres');return {id:x.id,code:x.code,perimeter:x.allocation_perimeter,basis:x.allocation_basis,structure_charge:true};},
   pgMsg:'poste et imputation (perimetre + base) relus en PG, charge de structure liee'}));
  // formulaires du detail de poste
  const openForm=async(title,scopeSel,detailsRef,id)=>{const {F,detail}=await UI.openPost(H,p,S.post);let scope=detail;
   if(scopeSel){scope=detail.locator(scopeSel);if(!(await scope.count())){anom.add({step:id,severity:'MAJEUR',kind:'FORM_ABSENT',evidence:'section '+scopeSel+' absente du detail de poste'});throw Object.assign(new Error('P16_FORM_ABSENT_'+scopeSel),{p16:'P16_FORM_ABSENT_actions',blocked:true});}}
   if(detailsRef){const dd=scope.locator('details.kmc-v7-commitment').filter({has:F.locator('summary',{hasText:detailsRef})});if(!(await dd.count())){anom.add({step:id,severity:'MAJEUR',kind:'FORM_ABSENT',evidence:'engagement '+detailsRef+' non deplie'});throw Object.assign(new Error('P16_FORM_ABSENT_engagement'),{p16:'P16_FORM_ABSENT_engagement',blocked:true});}scope=await H.unfold(dd.first());}
   let f;try{f=await UI.formByTitle(scope,F,title);}catch(e){anom.add({step:id,severity:'MAJEUR',kind:'FORM_ABSENT',evidence:'formulaire "'+title+'"'});throw Object.assign(e,{blocked:true});}
   const sub=f.locator('button[type=submit]');if(await sub.count()&&await sub.first().isDisabled())anom.add({step:id,severity:'MAJEUR',kind:'ACTION_DISABLED',evidence:'bouton de validation du formulaire "'+title+'" desactive'});
   return {f,detail};};
  const uiTxt=async(pairs,id)=>{const x=await UI.openPost(H,p,S.post);const t=await x.detail.innerText();for(const a of GR.compareUiPg(t,pairs,{step:id}))anom.add(a);};
  // L'ecran montre l'etat COURANT du poste (derniere revision de budget, reste engage apres imputation) : en relecture, comparer a l'etat courant PG, pas a la valeur saisie historique (faux positifs AN-004/006).
  const uiAny=async(name,values,id)=>{const x=await UI.openPost(H,p,S.post);const t=await x.detail.innerText();const ok=values.filter(v=>v!=null).some(v=>!GR.compareUiPg(t,[[name,v]],{step:id}).length);if(!ok)for(const a of GR.compareUiPg(t,[[name,values.filter(v=>v!=null).join(' ou ')]],{step:id}))anom.add(a);};
  const curBudget=async()=>{const r=(await H.db.query('SELECT amount_native::text AS a FROM economic_cost_budget_revisions WHERE post_id=$1 ORDER BY revision DESC LIMIT 1',[S.post.id])).rows[0];return r&&String(Number(r.a));};
  const curEngaged=async()=>{const r=(await H.db.query("SELECT (c.amount_native-COALESCE((SELECT sum(m.amount_native) FROM economic_cost_commitment_movements m WHERE m.commitment_id=c.id),0))::text AS a FROM economic_cost_commitments c WHERE c.post_id=$1 ORDER BY c.recorded_at DESC LIMIT 1",[S.post.id])).rows[0];return r&&String(Number(r.a));};
  const budgetSpec=(kind,b,rev,ref)=>spec(kind,ref,{dead:deadOf('POST'),
   reconcile:async()=>{const r=await budgetRow(b.reason);return r&&{id:r.id,revision:r.revision,amount_native:r.amount_native};},
   native:{open:async()=>{const {f}=await openForm('Réviser le budget',null,null,id(kind));form=f;await fill(f.locator('[name=amountNative]'),b.amount);await UI.fillIf(f.locator('[name=currency]'),b.currency);await fill(f.locator('[name=reason]'),b.reason);await cap(kind+'.avant');},submit:()=>H.submit(form,'Valider le budget',UI.BRE)},
   verify:async()=>{const r=await budgetRow(b.reason);H.check(r&&r.revision>=rev&&r.currency===b.currency&&eq(r.amount_native,b.amount),'P16_PG_BUDGET_MISMATCH');
    if(kind==='BUDGET_V2'){H.check(await revAfterOpening(r.id),'P16_ECO_ADJUSTMENT_NOT_AFTER_OPENING');}
    await cap(kind+'.apres');return {id:r.id,revision:r.revision,currency:r.currency,amount_native:r.amount_native,amount_eur:r.amount_eur};},
   pgMsg:'revision de budget relue en PG (version, devise, montant)'});
  await run(budgetSpec('BUDGET_V1',sc.budget,1,R('BUDGET')),{uiCheck:async p2=>uiAny('budget',[String(sc.budget.amount),await curBudget()],id('BUDGET_V1'))});
  const cm=sc.commitment,ac=sc.actual,im=sc.imputation;
  await run(spec('COMMIT_OPEN',R('ENGAGEMENT'),{dead:deadOf('POST','BUDGET_V1'),
   reconcile:async()=>{const r=await commitRow(cm.evidence_ref);return r&&{id:r.id,currency:r.currency,amount_native:r.amount_native};},
   native:{open:async()=>{const {f}=await openForm('Nouvel engagement','section.kmc-v7-commitment-actions',null,id('COMMIT_OPEN'));form=f;await fill(f.locator('[name=amountNative]'),cm.amount);await UI.fillIf(f.locator('[name=currency]'),cm.currency);await fill(f.locator('[name=evidenceRef]'),cm.evidence_ref);await cap('COMMIT_OPEN.avant');},submit:()=>H.submit(form,'Enregistrer',UI.CRE)},
   verify:async()=>{const r=await commitRow(cm.evidence_ref);H.check(r&&r.currency===cm.currency&&eq(r.amount_native,cm.amount),'P16_PG_COMMIT_MISMATCH');await cap('COMMIT_OPEN.apres');return {id:r.id,currency:r.currency,amount_native:r.amount_native};},
   pgMsg:'engagement ouvert, montant et devise relus en PG'}),{uiCheck:async()=>uiAny('engagement',[String(cm.amount),await curEngaged()],id('COMMIT_OPEN'))});
  await run(spec('ACTUAL',R('CHARGE'),{dead:deadOf('POST'),
   reconcile:async()=>{const r=await eventRow(ac.evidence_ref);return r&&{id:r.id,currency:r.currency,amount_original:r.amount_original};},
   native:{open:async()=>{const {f}=await openForm('Charge constatée','section.kmc-v7-commitment-actions',null,id('ACTUAL'));form=f;await fill(f.locator('[name=amountNative]'),ac.amount);await UI.fillIf(f.locator('[name=currency]'),ac.currency);await fill(f.locator('[name=evidenceRef]'),ac.evidence_ref);await cap('ACTUAL.avant');},submit:()=>H.submit(form,'Enregistrer la charge',UI.ARE)},
   verify:async()=>{const r=await eventRow(ac.evidence_ref);H.check(r&&r.currency===ac.currency&&eq(r.amount_original,ac.amount),'P16_PG_ACTUAL_MISMATCH');await cap('ACTUAL.apres');return {id:r.id,currency:r.currency,amount_original:r.amount_original};},
   pgMsg:'charge constatee relue en PG'}),{uiCheck:()=>uiTxt([['charge',String(ac.amount)]],id('ACTUAL'))});
  await run(spec('COMMIT_CONSUME',R('IMPUTATION'),{dead:deadOf('COMMIT_OPEN','ACTUAL'),
   reconcile:async()=>{const r=await moveRow(im.evidence_ref);return r&&{id:r.id,kind:r.kind,amount_native:r.amount_native,structure_event_id:r.structure_event_id};},
   native:{open:async()=>{const ev=await eventRow(ac.evidence_ref);H.check(ev,'P16_PREREQ_ACTUAL_ABSENT');const {f}=await openForm('Rapprocher une charge existante','section.kmc-v7-commitment-actions',cm.evidence_ref,id('COMMIT_CONSUME'));form=f;
     await fill(f.locator('[name=amountNative]'),im.amount);await fill(f.locator('[name=evidenceRef]'),im.evidence_ref);await f.locator('[name=structureEventId]').selectOption(ev.id);await cap('COMMIT_CONSUME.avant');},submit:()=>H.submit(form,'Consommer l’engagement',UI.MRE)},
   verify:async()=>{const r=await moveRow(im.evidence_ref),ev=await eventRow(ac.evidence_ref);H.check(r&&ev&&r.structure_event_id===ev.id&&eq(r.amount_native,im.amount),'P16_PG_CONSUME_MISMATCH');
    const n=(await q('SELECT count(*)::int AS n FROM economic_structure_cost_events WHERE charge_id=$1',[S.post.structure_charge_id]))[0].n;H.check(n===1,'P16_PG_DOUBLE_EVENT');await cap('COMMIT_CONSUME.apres');return {id:r.id,kind:r.kind,amount_native:r.amount_native,structure_event_id:r.structure_event_id};},
   pgMsg:'imputation liee a la charge, aucun evenement supplementaire'}));
  await pass390('ECO03.centres',async()=>{await H.cockpit(p,true);});
 }
 // ========================= ECO.03-07 : validations preparatoires + simulation (responsable marche) =========================
 const KEYS=[['charges','ECO.03'],['coefficient','ECO.04'],['floor','ECO.05'],['margin','ECO.06'],['simulation','ECO.07']];
 const readVal=async(key,ref)=>(await q('SELECT step_key,justification,evidence_ref,observed,recorded_at FROM market_eco_step_validations WHERE market_id=$1 AND step_key=$2 AND evidence_ref=$3 ORDER BY recorded_at DESC LIMIT 1',[mid,key,ref]))[0]||null;
 async function openStepForm(F,eco,v,id){
  const A=ECO.ASSIST,root=F.locator(A.root).first();
  if(await root.count()){const t=root.locator(A.toggle).first();if(!(await t.isChecked()))await t.check();const b=root.locator(A.step(eco)).first();if(await b.count())await b.click();else anom.add({step:id,severity:'MINEUR',kind:'FORM_ABSENT',evidence:'etape '+eco+' absente de la file de l\'assistant'});}
  else anom.add({step:id,severity:'INFO',kind:'EXPLANATION_MISSING',evidence:'assistant ECO absent : atelier libre utilise'});
  const cur=F.locator('[data-eco-current]').first();await cur.waitFor({timeout:20000});
  const ui=(await cur.innerText()).replace(/\s+/g,' ');
  if(!/Objectif/i.test(ui)||!/Conséquence/i.test(ui))anom.add({step:id,severity:'MINEUR',kind:'EXPLANATION_MISSING',evidence:'objectif/consequence non affiches pour '+eco});
  const j=await EC.ecoGet(H,ep);let uiVsServer=null;
  if(j.status===200){const st=(j.body.steps||[]).find(s=>s.id===eco);uiVsServer=st&&st.detail||null;if(uiVsServer)for(const a of GR.compareUiPg(ui,[['etat constate '+eco,uiVsServer]],{step:id}))anom.add(a);}
  else anom.add({step:id,severity:'MINEUR',kind:'JOURNEY_UNREADABLE',evidence:'GET eco-journey HTTP '+j.status});
  H.report.guidedReads=(H.report.guidedReads||[]);H.report.guidedReads.push({id,eco,ui:ui.slice(0,600),server:uiVsServer});
  const d=cur.locator('details').filter({has:F.locator('summary',{hasText:eco})}).first();
  if(!(await d.count())){anom.add({step:id,severity:'MAJEUR',kind:'FORM_ABSENT',evidence:'formulaire de validation '+eco+' absent'});throw Object.assign(new Error('P16_FORM_ABSENT_validation'),{p16:'P16_FORM_ABSENT_validation',blocked:true});}
  return (await H.unfold(d)).locator('form').first();
 }
 const latestSimAttestation=async()=>{const b=sc.validations.simulation.evidence_ref,rows=await q("SELECT step_key,justification,evidence_ref,observed,recorded_at FROM market_eco_step_validations WHERE market_id=$1 AND step_key='simulation' AND (evidence_ref=$2 OR evidence_ref LIKE $3) ORDER BY recorded_at DESC",[mid,b,b+'-%']);return rows.find(r=>ECO.simulationAttestationValid({validation:r,simCp:H.store().entries[LG+'.KM.ECO_SIMULATION']}).ok)||rows[0]||null;};
 async function validationSpec(key,eco){
  const v=sc.validations[key],ref=R('ECO_STEP_'+key);
  // ECO.07 : la re-attestation apres simulation reelle porte une reference NOUVELLE (base + run) ; une ligne anterieure a la simulation reste intacte (append-only) et ne vaut jamais preuve.
  const simCp=()=>H.store().entries[LG+'.KM.ECO_SIMULATION'];
  const baseRef=v.evidence_ref,newRef=key==='simulation'?ECO.simulationAttestationRef(baseRef,H.runIdNow&&H.runIdNow()):baseRef;
  const readSim=async()=>{const rows=await q("SELECT step_key,justification,evidence_ref,observed,recorded_at FROM market_eco_step_validations WHERE market_id=$1 AND step_key='simulation' AND (evidence_ref=$2 OR evidence_ref LIKE $3) ORDER BY recorded_at DESC",[mid,baseRef,baseRef+'-%']);return rows.find(r=>ECO.simulationAttestationValid({validation:r,simCp:simCp()}).ok)||null;};
  const readOk=()=>key==='simulation'?readSim():readVal(key,baseRef);
  return spec('ECO_STEP_VALIDATION_'+key,ref,{
   reconcile:async()=>{const r=await readOk();return r&&{market:'KM',step:key,recorded_at:String(r.recorded_at),evidence_ref:r.evidence_ref};},
   native:{open:async()=>{await H.ensureBrowser();H.cur.market='KM';const F=await H.cockpit(p,true);await F.locator('nav.kmc-v13-nav button',{hasText:'Vue d’ensemble'}).first().click();
     form=await openStepForm(F,eco,v,LG+'.KM.ECO_STEP_VALIDATION_'+key);await fill(form.locator('[name=justification]'),v.justification);await fill(form.locator('[name=evidence_ref]'),newRef);await cap(eco+'.'+key+'.avant');},
     submit:()=>H.submit(form,'Valider cette étape',/\/eco-validations$/)},
   verify:async()=>{const r=await readVal(key,newRef);H.check(r&&r.justification===v.justification.trim(),'P16_ECO_VALIDATION_PG_MISSING');
    if(key==='simulation')H.check(ECO.simulationAttestationValid({validation:r,simCp:simCp()}).ok,'P16_ECO_ATTESTATION_BEFORE_SIMULATION');
    const lp=H.lastPost();
    if(lp&&/eco-validations$/.test(lp.path)){const m=GD.postedMatches(lp.body,r,[['justification','justification'],['evidence_ref','evidence_ref']]);H.check(m.ok&&lp.body.step===key,m.reason||'P16_ECO_STEP_POSTED_MISMATCH');}
    H.report.guidedReads.push({id:LG+'.KM.'+key,observed:r.observed||null});await cap(eco+'.'+key+'.apres');return {market:'KM',step:key,recorded_at:String(r.recorded_at),evidence_ref:newRef};},
   pgMsg:'validation relue en PG (corps poste = ligne persistee) ; valeurs observees conservees dans guidedReads'});
 }
 const ck=k=>{const e=H.store().entries[LG+'.KM.'+k];return Boolean(e&&e.proof&&e.proof.fields&&e.proof.fields.verified===true&&e.proof.fields.http===200&&e.proof.fields.uiObserved===true);};
 const setCk=(k,fields)=>{const id=LG+'.KM.'+k,h=H.sha(fields);H.store().entries[id]=H.mkCp(id,R(k),'lecture seule verifiee',fields,h);H.saveStore();};
 async function simulation(){
  const kind='ECO_SIMULATION',id=LG+'.KM.'+kind;
  if(ck(kind)){H.report.rows.push({id,lot:LG,perim:'KM',kind,state:'ACQUIS',checkpoint:'EXISTANT_VALIDE'});S.ok[kind]=true;return;}
  let resp=null;
  await run(spec(kind,R(kind),{readOnly:true,
   ui:async()=>{await H.ensureBrowser();H.cur.market='KM';const F=await H.cockpit(p,true);await F.locator('nav.kmc-v13-nav button',{hasText:'Rentabilité'}).first().click().catch(()=>anom.add({step:id,severity:'MAJEUR',kind:'FORM_ABSENT',evidence:'onglet Rentabilite absent'}));
    await cap('ECO_SIMULATION.avant');const before=await EC.ecoStable(H,p);
    try{return await nativeSimulation(H,F,'KM',before);}catch(e){if(e.p16)anom.add({step:id,severity:'MAJEUR',kind:'FORM_ABSENT',evidence:e.evidence||e.p16});throw e;}},
   verify:async res=>{H.check(res.status===200&&res.persisted===false,'P16_ECO_SIMULATION_NOT_READ_ONLY');H.check(String(res.ui||'').trim().length>0,'P16_ECO_SIMULATION_UI_NOT_OBSERVED');H.check((await EC.ecoStable(H,p))===res.before,'P16_ECO_SIMULATION_PG_CHANGED');
    H.report.guidedReads.push({id,product:res.product,ui:res.ui});await cap('ECO_SIMULATION.apres');setCk(kind,{verified:true,persisted:false,market:'KM',http:res.status,uiObserved:true,product:res.product});return {verified:true,persisted:false,http:res.status};},
   pgMsg:'simulation non persistante : persisted=false, PG inchange ; resultat lu a l\'ecran'}));
 }
 async function eco0307(){
  for(const [key,eco] of KEYS){
   if(key==='simulation'){
    await simulation();
    // ECO.07 : une attestation obtenue sans simulation observee prealable est invalidee dans le registre (historique archive, jamais efface en PG)
    const inv=ECO.reconcileSimulationAttestation(H.store(),{lot:LG,market:'KM',validation:await latestSimAttestation()});
    if(inv.invalidated.length){H.saveStore();(H.report.invalidated=H.report.invalidated||[]).push(...inv.invalidated.map(id=>({id,reason:inv.reason})));anom.add({step:LG+'.KM.ECO_STEP_VALIDATION_simulation',severity:'MAJEUR',kind:'STEP_FAILED',evidence:'attestation ECO.07 invalidee dans le registre : '+inv.reason});}
    if(!S.ok.ECO_SIMULATION&&!ck('ECO_SIMULATION')){HALT.trip('P16_PREREQ_'+LG+'.KM.ECO_SIMULATION');}
   }
   await run(await validationSpec(key,eco));
  }
 }
 // ========================= ECO.08 : politique =========================
 const polParams=(o)=>({version:o.version,window_days:o.window_days,maturity_threshold:o.maturity_threshold,coverage_threshold:o.coverage_threshold,max_disposition_ratio:o.max_disposition_ratio,source:o.source,evidence_ref:o.evidence_ref,rationale:o.rationale,eco_attestations:sc.policy.attestations});
 async function eco08(){
  const P=sc.policy;let pf=null;
  await run(spec('ECO_POLICY',R('POLITIQUE'),{
   reconcile:async()=>{const r=(await q('SELECT version,eco_attestations FROM pricing_market_decision_policy_events WHERE market_id=$1 AND version=$2',[mid,P.version]))[0];return r&&{market:'KM',version:r.version};},
   native:{open:async()=>{pf=await EC.openEcoPolicyForm(H,p,polParams(P));await cap('ECO_POLICY.avant');await overflow(LG+'.KM.ECO_POLICY',1440);},submit:()=>H.submit(pf,'Enregistrer la nouvelle politique',/\/decision-policy$/)},
   verify:async()=>{const pg=await EC.ecoPg(H,p);H.check(pg.policy&&pg.policy.version===P.version&&pg.policy.complete,'P16_ECO_POLICY_PG_INCOMPLETE');const lp=H.lastPost();if(lp&&/decision-policy$/.test(lp.path))H.check(String(lp.body.version)===P.version,'P16_ECO_POLICY_POSTED_PERSISTED_MISMATCH');
    const j=await EC.ecoGet(H,ep);H.check(j.body&&j.body.availability&&j.body.availability.policy_approved===true,'P16_ECO_POLICY_NOT_SEEN_BY_SERVER');await cap('ECO_POLICY.apres');return {market:'KM',version:pg.policy.version,complete:true};},
   pgMsg:'politique approuvee relue en PG et par le serveur'}));
  await pass390('ECO08.politique',async()=>{await EC.openEcoPolicyForm(H,p,null);});
 }
 // ========================= ECO.09 : ouverture (admin central) =========================
 let openMode=null;
 async function eco09(){
  const kind='ECO_MARKET_OPEN',id=LG+'.KM.'+kind;let btn=null;openMode=null;
  const refuse=async(o)=>{const e=Object.assign(new Error(o.reason),{p16:o.reason,blocked:true,refusal:o});throw e;};
  {const pg0=await EC.ecoPg(H,p),lc0=await lifecycle();
   if(lc0==='ACTIVE'&&!pg0.openingCorrelated){
    // ACTIVE preexistant : jamais une ouverture du scenario ; checkpoint eventuel invalide (archive), aucune fermeture/reouverture arbitraire
    const done=ECO.invalidateEntries(H.store(),[id],{reason:'P16_ECO_OPEN_PREEXISTING_UNCORRELATED',at:new Date().toISOString()});if(done.length){H.saveStore();(H.report.invalidated=H.report.invalidated||[]).push({id,reason:'P16_ECO_OPEN_PREEXISTING_UNCORRELATED'});}
    openMode={case:'ACTIVE_PREEXISTANT',reason:'P16_ECO_OPEN_PREEXISTING_UNCORRELATED',openingExecuted:false};
    anom.add({step:id,severity:'INFO',kind:'ACTION_DISABLED',evidence:'marche deja ACTIVE sans audit d\'ouverture posterieur a la politique : preuve d\'ouverture non correlee'});
    H.report.rows.push({id,lot:LG,perim:'KM',kind,state:'RESERVE',reason:openMode.reason,detail:{case:openMode.case,openingExecuted:false}});S.opened=false;H.log('RESERVE',id+' — '+openMode.reason);return;}}
  await run(spec(kind,R('OUVERTURE'),{
   // seule l'ouverture effective est acquise : jamais de checkpoint ni de rapprochement pour un refus
   reconcile:async()=>{const pg=await EC.ecoPg(H,p);return pg.opened&&pg.openingCorrelated?{case:'OUVERTURE_EFFECTIVE',lifecycle:'ACTIVE',version:pg.policy&&pg.policy.version}:null;},
   native:{open:async()=>{await H.ensureBrowser();H.cur.market='KM';await H.page().goto('/admin',{waitUntil:'domcontentloaded'});
     const nav=H.page().locator('button:visible',{hasText:/^\s*March[ée]s?\s*$/i}).first();
     try{await nav.waitFor({timeout:20000});await nav.click();}catch{anom.add({step:id,severity:'MAJEUR',kind:'FORM_ABSENT',evidence:'entree "Marches" absente du shell V44 pour l\'admin central'});throw Object.assign(new Error('P16_ECO_OPEN_SCREEN_NOT_FOUND'),{p16:'P16_ECO_OPEN_SCREEN_NOT_FOUND',blocked:true});}
     let row=null;for(let i=0;i<40&&!row;i++){for(const f of H.page().frames()){const l=f.locator('tr[data-market-code="KM"]');if(await l.count().catch(()=>0)){row=l.first();break;}}if(!row)await H.sleep(500);}
     if(!row){anom.add({step:id,severity:'MAJEUR',kind:'FORM_ABSENT',evidence:'ligne marche KM absente de l\'ecran de gestion des marches'});throw Object.assign(new Error('P16_ECO_OPEN_SCREEN_NOT_FOUND'),{p16:'P16_ECO_OPEN_SCREEN_NOT_FOUND',blocked:true});}
     await row.locator('button',{hasText:'Voir les écarts'}).first().click().catch(()=>{});await H.sleep(1500);
     btn=row.locator('[data-lifecycle-target="ACTIVE"]');
     const gaps=String(await row.locator('xpath=following-sibling::tr[1]').first().innerText().catch(()=>'')).replace(/\s+/g,' ');
     const present=(await btn.count())>0,disabled=present&&await btn.first().isDisabled();
     openMode=GR.openOutcome({lifecycle:await lifecycle(),buttonPresent:present,disabled,gaps});await cap('ECO_MARKET_OPEN.avant');
     if(openMode.case==='REFUS_LEGITIME'){anom.add({step:id,severity:'INFO',kind:'ACTION_DISABLED',evidence:'ouverture refusee (legitime) : '+openMode.gaps});await refuse(openMode);}},
    submit:async()=>{H.guardState.armed.push('LIFECYCLE');
     try{const [r]=await Promise.all([H.page().waitForResponse(x=>x.request().method()==='POST'&&/\/api\/admin\/markets\/KM\/lifecycle$/.test(new URL(x.url()).pathname),{timeout:30000}),btn.first().click()]);
      if(r.status()>=400){let b=null;try{b=await r.json();}catch{}const o=GR.openOutcome({lifecycle:await lifecycle(),buttonPresent:true,serverCode:(b&&(b.code||b.error))||('HTTP_'+r.status())});await H.G.cancel(id);await refuse(o);}
      return {status:r.status()};}
     finally{H.guardState.armed=H.guardState.armed.filter(x=>x!=='LIFECYCLE');}}},
   verify:async()=>{const lc=await lifecycle();H.check(lc==='ACTIVE','P16_ECO_OPEN_NOT_ACTIVE_IN_PG');const pgv=await EC.ecoPg(H,p);const a=pgv.openingCorrelated?1:0;H.check(a>0,'P16_ECO_OPEN_AUDIT_MISSING');await cap('ECO_MARKET_OPEN.apres');return {case:'OUVERTURE_EFFECTIVE',lifecycle:lc,audit:a};},
   pgMsg:'ouverture effective relue en PG (statut ACTIVE + audit)'}));
  // trois etats : refus legitime = RESERVE sans checkpoint ; preparation complete (ouverture non executee) ; ouverture effective = ACQUIS/PASS
  const row=H.report.rows.filter(r=>r.id===id).pop();
  if(row&&!['PASS','ACQUIS'].includes(row.state)&&openMode){
   if(openMode.case==='REFUS_LEGITIME'){row.state='RESERVE';row.reason=openMode.reason;row.detail={case:openMode.case,serverCode:openMode.serverCode,gaps:openMode.gaps,openingExecuted:false};delete H.store().entries[id];H.saveStore();}
   else if(row.state==='NOT_EXECUTED')row.detail={case:'PREPARATION_COMPLETE',openingExecuted:false};
  }
  S.opened=(await lifecycle())==='ACTIVE'&&(await EC.ecoPg(H,p)).openingCorrelated===true;
 }
 // ========================= ECO.10 : ajustement apres ouverture =========================
 const revAfterOpening=async rid=>(await q("SELECT EXISTS(SELECT 1 FROM market_delegation_audit a, pricing_market_decision_policy_events e, economic_cost_budget_revisions b WHERE b.id=$2 AND a.market_id=$1 AND e.market_id=$1 AND a.action='MARKET_LIFECYCLE_CHANGED' AND a.payload_after->>'lifecycle_status'='ACTIVE' AND a.occurred_at>e.recorded_at AND b.recorded_at>a.occurred_at) AS ok",[mid,rid]))[0].ok===true;
 async function eco10(){
  const id=LG+'.KM.BUDGET_V2';
  if(!S.opened){await loadState();const dr=S.post?await budgetRow(sc.adjustment.reason):null;
   // lecture seule : une revision durable deja ecrite est consignee, jamais reecrite ni requalifiee sans ouverture correlee
   H.report.rows.push({id,lot:LG,perim:'KM',kind:'BUDGET_V2',state:'NOT_EXECUTED',reason:'P16_ECO_AFTER_OPENING_ONLY',...(dr?{detail:{durableRevisionPresent:true,revision:dr.revision,amount_native:dr.amount_native,note:'ecriture durable relue, non requalifiee : ouverture non correlee'}}:{})});H.log('NOT_EXECUTED',id+' — marche non ouvert (apres ouverture seulement)');return;}
  await loadState();
  const b=sc.adjustment;
  await run(spec('BUDGET_V2',R('AJUSTEMENT'),{dead:deadOf('POST','BUDGET_V1'),
   reconcile:async()=>{const r=await budgetRow(b.reason);if(!r)return null;
    // ecriture durable deja presente (HTTP 201 anterieur) : reconciliee sans doublon ; chronologie controlee par PG, jamais acquise sans controle
    H.check(await revAfterOpening(r.id),'P16_ECO_ADJUSTMENT_NOT_AFTER_OPENING');return {id:r.id,revision:r.revision,amount_native:r.amount_native};},
   native:{open:async()=>{const {F,detail}=await UI.openPost(H,p,S.post);const f=await UI.formByTitle(detail,F,'Réviser le budget').catch(e=>{anom.add({step:id,severity:'MAJEUR',kind:'FORM_ABSENT',evidence:'formulaire Reviser le budget'});throw Object.assign(e,{blocked:true});});form=f;
     await fill(f.locator('[name=amountNative]'),b.amount);await UI.fillIf(f.locator('[name=currency]'),b.currency);await fill(f.locator('[name=reason]'),b.reason);await cap('BUDGET_V2.avant');},submit:()=>H.submit(form,'Valider le budget',UI.BRE)},
   verify:async()=>{const r=await budgetRow(b.reason);H.check(r&&r.revision>=2&&r.previous_revision!==null&&eq(r.amount_native,b.amount),'P16_PG_BUDGET_MISMATCH');
    H.check(await revAfterOpening(r.id),'P16_ECO_ADJUSTMENT_NOT_AFTER_OPENING');await cap('BUDGET_V2.apres');return {id:r.id,revision:r.revision,amount_native:r.amount_native};},
   pgMsg:'ajustement versionne et posterieur a l\'ouverture (PG)'}));
 }
 // ========================= ECO.11 : previsualisation =========================
 async function eco11(){
  const kind='ECO_REVISION_PREVIEW',id=LG+'.KM.'+kind;
  if(!S.opened){H.report.rows.push({id,lot:LG,perim:'KM',kind,state:'NOT_EXECUTED',reason:'P16_ECO_AFTER_OPENING_ONLY'});H.log('NOT_EXECUTED',id+' — apres ouverture seulement');return;}
  if(ck(kind)){H.report.rows.push({id,lot:LG,perim:'KM',kind,state:'ACQUIS',checkpoint:'EXISTANT_VALIDE'});return;}
  await run(spec(kind,R(kind),{readOnly:true,
   ui:async()=>{const pf=await EC.openEcoPolicyForm(H,p,polParams(sc.revision_preview));const before=await EC.ecoStable(H,p);await cap(kind+'.avant');
    const b=pf.locator('[data-pricing-action=preview-decision-policy]');if(!(await b.count())||await b.first().isDisabled()){anom.add({step:id,severity:'MAJEUR',kind:await b.count()?'ACTION_DISABLED':'FORM_ABSENT',evidence:'bouton "Voir l\'impact avant validation"'});throw Object.assign(new Error('P16_FORM_ABSENT_apercu'),{p16:'P16_FORM_ABSENT_apercu',blocked:true});}
    const [r]=await Promise.all([H.page().waitForResponse(x=>x.request().method()==='POST'&&/\/decision-policy\/preview$/.test(new URL(x.url()).pathname),{timeout:30000}),b.first().click()]);let j=null;try{j=await r.json();}catch{}
    await H.sleep(900);const uiTxt=String(await pf.innerText().catch(()=>'')).replace(/\s+/g,' ').slice(0,400);return {status:r.status(),persisted:j&&j.persisted,read_only:j&&j.read_only,before,ui:uiTxt};},
   verify:async res=>{H.check(res.status===200&&res.persisted===false&&res.read_only===true,'P16_ECO_PREVIEW_PERSISTED_NOT_FALSE');H.check(String(res.ui||'').trim().length>0,'P16_ECO_PREVIEW_UI_NOT_OBSERVED');H.check((await EC.ecoStable(H,p))===res.before,'P16_ECO_PREVIEW_PG_CHANGED');await cap(kind+'.apres');setCk(kind,{verified:true,persisted:false,market:'KM',http:res.status,uiObserved:true,pgUnchanged:true});return {verified:true,persisted:false,http:res.status,pgUnchanged:true};},
   pgMsg:'previsualisation sans persistance : persisted=false, historique PG inchange'}));
 }
 // ========================= ECO.12 : historique =========================
 async function eco12(){
  const kind='HISTORY',id=LG+'.KM.ERGO_HISTORY';
  await run(mk(H,p,LG,'ERGO_HISTORY',R(kind),byKind.HISTORY.title,byKind.HISTORY.objective,byKind.HISTORY.expected,{readOnly:true,
   ui:async()=>{await H.ensureBrowser();H.cur.market='KM';const F=await H.cockpit(p,true);await F.locator('nav.kmc-v13-nav button',{hasText:'Vue d’ensemble'}).first().click();await H.sleep(1500);await cap('ECO_HISTORY.avant');
    const txt=await F.locator('body').innerText().catch(()=>'');const pg=await EC.ecoPg(H,p);
    for(const a of GR.compareUiPg(txt,[['version de politique courante',pg.policy&&pg.policy.version]],{step:id}))anom.add({...a,severity:'MINEUR',evidence:a.evidence+' (historique non affiche sur la vue d\'ensemble)'});
    // cloisonnement : UI native (selecteur de marche du shell) + lecture PG des habilitations ; aucun appel API direct
    const b0=await EC.ecoStable(H,p);let selectorFound=null,marketOptions=[];
    const outer=H.page().locator('#market');selectorFound=false;
    if(await outer.count()&&await outer.first().isVisible().catch(()=>false)){selectorFound=true;marketOptions=await outer.first().locator('option').evaluateAll(os=>os.map(o=>o.value));}
    const foreign=(await q("SELECT count(*)::int AS n FROM assignment_memberships am JOIN market_operating_assignments a ON a.id=am.assignment_id AND a.status='ACTIVE' WHERE am.user_id=$1 AND am.status='ACTIVE' AND a.market_id<>$2 AND a.market_id NOT IN (SELECT id FROM markets WHERE code='XR' AND name='RECETTE-FICTIF XR')",[H.actor().id,mid]))[0].n;
    const iso=GR.isolationVerdict({selectorFound,marketOptions,foreignMemberships:foreign,exempt:['XR']});S.isolation=iso;S.crossWriteRefused=iso.state==='PASS';S.crossReadRefused=iso.state==='PASS';
    if(iso.state==='FAIL')anom.add({step:id,severity:'MAJEUR',kind:'STEP_FAILED',evidence:iso.reason});
    return {pg,iso,stable:(await EC.ecoStable(H,p))===b0};},
   verify:async res=>{const hv=ECO.historyVerdict({count:res.pg.historyCount,backdated:res.pg.historyBackdated,duplicateVersions:res.pg.historyDuplicates});H.check(hv.state!=='RESERVE',hv.reason||'P16_ECO_HISTORY_ABSENT');H.check(hv.state==='PASS','P16_ECO_HISTORY_APPEND_ONLY_VIOLATION');if(res.iso.state==='NOT_EXECUTED')throw Object.assign(new Error(res.iso.reason),{p16:res.iso.reason,notExecuted:true});H.check(res.iso.state==='PASS',res.iso.reason);H.check(res.stable,'P16_ECO_HISTORY_PG_CHANGED');await cap('ECO_HISTORY.apres');return {versions:res.pg.historyCount,isolation:'UI selecteur marche + PG habilitations',readRefused:true,writeRefused:true};},
   pgMsg:'historique append-only, refus croises lecture/ecriture, PG inchange'}));
  {const hr=H.report.rows.filter(r=>r.id===id).pop();if(hr&&/^P16_ECO_ISOLATION_/.test(hr.reason||'')){hr.state='NOT_EXECUTED';hr.detail={case:'CLOISONNEMENT_NON_OBSERVABLE'};}
   else if(hr&&hr.reason==='P16_ECO_HISTORY_ABSENT'){hr.state='RESERVE';hr.detail={case:'HISTORIQUE_ABSENT',appendOnlyViolation:false};}}
  await pass390('ECO12.vue-ensemble',async()=>{const F=await H.cockpit(p,true);await F.locator('nav.kmc-v13-nav button',{hasText:'Vue d’ensemble'}).first().click();});
 }
 // ========================= controles ECO.xx (juges du moteur existant) =========================
 const emit=(eco,state,x={})=>{const id=LC+'.KM.'+eco,r={id,lot:LC,perim:'KM',kind:eco,state,...x};H.report.rows.push(r);H.log(state==='PASS'||state==='ACQUIS'?'PASS PG':state,id+(x.reason?' — '+x.reason:''));return r;};
 async function evalAll(){
  const j=await EC.ecoGet(H,ep);if(j.status!==200){anom.add({step:'controles',severity:'MINEUR',kind:'JOURNEY_UNREADABLE',evidence:'HTTP '+j.status});return null;}
  const pg=await EC.ecoPg(H,p);pg.activationControlVerified=j.body?.activation_control?.ready_for_activation===true&&j.body?.activation_control?.economic_policy_ready===true;
  pg.simulationBeforeAttestation=pg.validations.simulation?ECO.simulationAttestationValid({validation:pg.validations.simulation,simCp:H.store().entries[LG+'.KM.ECO_SIMULATION']}).ok:null;pg.refusals=S.crossReadRefused===true;pg.crossWriteRefused=S.crossWriteRefused;pg.simulationReadOnly=ck('ECO_SIMULATION')||null;pg.revisionPreviewVerified=ck('ECO_REVISION_PREVIEW')||null;
  return {journey:j.body,pg};
 }
 async function controls(ids){
  const ev=await evalAll();if(!ev){for(const e of ids)emit(e,'BLOCKED',{reason:'P16_ECO_JOURNEY_UNREADABLE'});return;}
  for(const eco of ids){
   const v=ECO.judge(eco,ev),ref='P16_KM_'+eco,id=LC+'.KM.'+eco,cp=H.store().entries[id];
   if(v.state!=='PASS'){emit(eco,v.state,{reason:v.reason,detail:v.detail});if(v.state==='FAIL')anom.add({step:id,severity:'MAJEUR',kind:'STEP_FAILED',evidence:v.reason});continue;}
   const proof={eco,detail:v.detail||null},h=H.sha(proof);
   if(cp&&H.cpValid(cp,ref,H.sha(cp.proof.fields))){emit(eco,'ACQUIS',{detail:v.detail,checkpoint:'EXISTANT_VALIDE'});continue;}
   H.store().entries[id]=H.mkCp(id,ref,'GET eco-journey + lecture PG',proof,h);H.saveStore();emit(eco,'PASS',{detail:v.detail,checkpoint:'ENREGISTRE'});
  }
 }
 // ----------------------------------------------------------------------------------------------
 try{
  H.report.guided.operations=ops.map(o=>o.eco+' '+o.key);
  await asOp();await H.ensureBrowser();H.cur.market='KM';
  H.setGuidedOp({id:'controles',op:null});console.log('\n=== Relecture ECO.01 / ECO.02 (acquis, sans rejeu) ===');
  await controls(['ECO.01','ECO.02']);
  await asAdmin();await eco03();
  await asOp();await eco0307();await eco08();
  await asAdmin();await eco09();await eco10();
  await asOp();await eco11();await eco12();await controls(ECO.IDS.slice(2));
  console.log('\n=== Parcours guide termine : anomalies '+anom.count()+' (voir anomalies.md dans le dossier du rapport) ===');
 }finally{
  anom.flush();
  for(const r of H.report.rows.filter(x=>x.lot===LC&&['FAIL','BLOCKED','RESERVE'].includes(x.state)))anom.add({step:r.id,severity:r.state==='FAIL'?'MAJEUR':'MINEUR',kind:'STEP_FAILED',evidence:(r.state+' '+(r.reason||'')).trim()});
  try{await H.switchActor(null);}catch{}
 }
}

/** ECO.07 : le simulateur natif du poste est « Simuler un scenario de couts » du dossier produit (form[data-atelier-sim-form], ouvert par ?market=&product_ref=).
 *  L'ancien panneau [data-simulation-product] n'est plus monte par le cockpit (mount remplace) : ne plus le chercher. Aucun simulateur invente ; absence metier = RESERVE avec raison exacte. */
async function nativeSimulation(H,F,market,before){
 const stop=(code,evidence)=>Object.assign(new Error(code),{p16:code,blocked:true,evidence});
 const j=await F.evaluate(async m=>{try{const r=await fetch('/api/admin/workspaces/pricing/market/'+encodeURIComponent(m),{credentials:'same-origin'});const b=r.ok?await r.json():null;return {status:r.status,refs:b?(b.simulation_products||[]).map(x=>x.product_ref).filter(Boolean):[]};}catch(e){return {status:0,refs:[]};}},market);
 if(!j.refs.length)throw stop('P16_NO_SIMULATION_PRODUCT','aucun produit actif simulable pour '+market+' (lecture marche HTTP '+j.status+')');
 const u=new URL(F.url());u.searchParams.set('product_ref',j.refs[0]);
 await F.evaluate(h=>{location.assign(h);},u.href);
 let det=null;
 for(let i=0;i<40&&!det;i++){for(const f of H.page().frames()){const l=f.locator('details.kmc-atelier-sim');if(await l.count().catch(()=>0)){det=l.first();break;}}if(!det)await H.sleep(500);}
 if(!det)throw stop('P16_FORM_ABSENT_simulateur','dossier produit '+j.refs[0]+' sans bloc natif « Simuler un scenario de couts »');
 det=await H.unfold(det);
 const form=det.locator('form[data-atelier-sim-form]');
 if(!(await form.count()))throw stop('P16_NO_SIMULABLE_COST_LINE','indisponibilite metier : '+String(await det.innerText().catch(()=>'')).replace(/\s+/g,' ').slice(0,160));
 const txt=await form.locator('select[name=key] option').first().innerText();
 const m=/actuel\s*:\s*(-?[\d.]+)/.exec(txt),cur=m?Number(m[1]):NaN,val=Number.isFinite(cur)&&cur>0?Math.round(cur*110)/100:1;
 await form.locator('[name=value]').fill(String(val));
 const [r]=await Promise.all([H.page().waitForResponse(x=>x.request().method()==='POST'&&/\/simulate-impact$/.test(new URL(x.url()).pathname),{timeout:30000}),form.locator('button[type=submit]').first().click()]);
 let b=null;try{b=await r.json();}catch{}
 await H.sleep(900);const ui=String(await det.locator('[data-atelier-sim-result]').first().innerText().catch(()=>'')).replace(/\s+/g,' ').slice(0,500);
 return {status:r.status(),persisted:(b&&(b.result||b)).persisted,before,product:j.refs[0],ui};
}
module.exports={runGuidedEco,MEASURE,nativeSimulation};
