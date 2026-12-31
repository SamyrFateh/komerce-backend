/** @komerce-arch-lite
 * @role g6-local-recipe-p16-lots
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose P16.3 to P16.7 (markets selectable, UUIDs resolved by reference, per-step write guard, resume-safe) : budgets, commitments, actuals, economic projection, delegation network, scope refusals, consolidated proof. Native Chromium forms, PG SELECT oracle only.
 * @impact-areas recette, economic-cost-references
 */
'use strict';
const path=require('node:path'),fs=require('node:fs');
const KMODEL=/\/cost-centers$/;
const FIX={budgetV1:'1200',budgetV2Eur:'1500',budgetV2Native:'1000000',commit:'400',release:'50',actual:'100',consume:'100'};
const pre=p=>p.market?'/api/admin/workspaces/pricing/market/'+p.market:'/api/admin/workspaces/pricing';
const scaled=s=>{const m=/^(-?)(\d+)(?:\.(\d+))?$/.exec(String(s));if(!m)return null;const v=BigInt(m[2])*10000n+BigInt((m[3]||'').padEnd(4,'0').slice(0,4));return m[1]?-v:v;};
const near=(a,b,tol=100n)=>a!==null&&b!==null&&(a>b?a-b:b-a)<=tol;

// ---------- generic step engine (RUNNING/METIER/ACQUIS/PASS UI/PASS PG/CHECKPOINT) ----------
async function step(H,s){
 const {log}=H,rep={id:s.id,lot:s.lot,perim:s.perim,kind:s.kind,ref:s.ref,state:null};H.report.rows.push(rep);
 const fin=(state,x={})=>{Object.assign(rep,{state},x);};
 log('RUNNING',s.title);log('METIER',s.metier);log('CONTEXTE','marche : '+(s.market||'Groupe (central)')+' | profil : '+s.profile+' | attendu : '+s.contract);
 try{
  if(H.stopped){fin('NOT_EXECUTED',{reason:H.stopped});log('NOT_EXECUTED',s.id+' — '+H.stopped);return null;}
  if(!await H.gate())throw Object.assign(new Error('P16_STOPPED_BY_OPERATOR'),{p16:'P16_STOPPED_BY_OPERATOR',blocked:true});
  console.log(H.banner({id:s.id,title:s.title,metier:s.metier,market:s.market,role:s.profile,object:s.ref,contract:s.contract}));
  if(s.dead){const pre=H.report.rows.find(x=>'P16_PREREQ_'+x.id===s.dead);if(pre&&pre.state==='NOT_EXECUTED'){fin('NOT_EXECUTED',{reason:s.dead});log('NOT_EXECUTED',s.id+' — '+s.dead);return null;}fin('BLOCKED',{reason:s.dead});log('BLOCKED',s.id+' — '+s.dead);return null;}
  if(s.readOnly){const res=await s.ui();const proof=await s.verify(res);log('PASS PG',s.pgMsg);fin('PASS',{pg:proof,checkpoint:'AUCUN (lecture seule)'});await H.pause();return proof;}
  if(H.env?.KOMERCE_P16_LOC_AUTO==='1'&&s.autoJourney){
   if(H.MODE!=='resume'||!H.selects(H.ONLY,s.id)){fin('NOT_EXECUTED',{reason:'P16_LOC_NOT_SELECTED'});return null;}
   const prior=H.store().entries[s.id],proof=await s.autoJourney();
   H.check(proof&&proof.orderId&&proof.offerId,'P16_LOC_NATIVE_PROOF_MISSING');
   H.store().entries[s.id]=H.mkCp(s.id,s.ref,s.contract,proof,H.sha(proof));H.saveStore();
   fin(prior?'ACQUIS':'PASS',{pg:proof,checkpoint:'ENREGISTRE',origin:'NATIVE_CHROMIUM'});return proof;
  }
  let proof=await s.reconcile();const cp=H.store().entries[s.id];
  if(proof){
   const rec=H.pendingOf(s.id)?{recovered:'INTERRUPTION_APRES_ECRITURE_RAPPROCHEE_SANS_REECRITURE'}:{};if(H.pendingOf(s.id)){H.clearPending(s.id);log('ACQUIS',s.id+' interrompu apres ecriture reussie : objet relu en PG, reprise sans rejeu');}
   const h=H.sha(proof);
   if(H.cpValid(cp,s.ref,h)){log('ACQUIS',s.id+' relu — aucune nouvelle ecriture');fin('ACQUIS',{pg:proof,checkpoint:'EXISTANT_VALIDE',...rec});}
   else{log('ACQUIS',s.id+(cp?' checkpoint perime — remplace apres relecture PG':' present en PG sans checkpoint — rapproche sans reecriture'));H.store().entries[s.id]=H.mkCp(s.id,s.ref,s.contract,proof,h);H.saveStore();log('CHECKPOINT',s.id+' enregistre');fin('ACQUIS',{pg:proof,checkpoint:cp?'REMPLACE':'RAPPROCHE',...rec});}
   await H.pause();return proof;
  }
  if(H.env?.KOMERCE_P16_LOC_AUTO==='1'&&/^P16\.4-LOC\./.test(s.id)&&H.pendingOf(s.id))throw new H.Blocked('P16_LOC_PENDING_RECONCILIATION_REQUIRED');
  if(cp)throw Object.assign(new Error('P16_CHECKPOINT_WITHOUT_OBJECT'),{p16:'P16_CHECKPOINT_WITHOUT_OBJECT'});
  if(H.MODE==='readback'||!H.selects(H.ONLY,s.id)){const why=H.MODE==='readback'?'READBACK_NO_WRITE':'NOT_SELECTED_FOR_TARGETED_REPLAY';fin('NOT_EXECUTED',{reason:why});log('NOT_EXECUTED',s.id+' — '+why);return null;}
  // geste natif guide : atelier reel ouvert (pre-remplissage JSON optionnel), saisie par l'operateur dans Chromium, confirmation explicite, puis seulement ecriture armee
  if(H.env?.KOMERCE_P16_LOC_AUTO==='1'&&/^P16\.4-LOC\./.test(s.id)&&!/^LOC_(PUBLISH|SUSPEND|REACTIVATE)$/.test(s.kind))throw new H.Blocked(s.observe?'P16_LOC_AUTO_ADAPTER_REQUIRED':'P16_LOC_ACQUIS_RECONCILIATION_REQUIRED');
  if(s.observe){
   // geste realise par l'operateur lui-meme (achat, retrait, SAV...) : le runner observe, ne soumet rien
   await H.ensureBrowser();if(s.native&&s.native.open)await s.native.open();
   const dec=await H.guide.awaitOperator({id:s.id,objective:s.metier,expected:s.contract,consequence:s.consequence,atelier:s.atelier});
   if(dec==='skip'){fin('NOT_EXECUTED',{reason:'P16_SKIPPED_BY_OPERATOR'});log('NOT_EXECUTED',s.id+' — P16_SKIPPED_BY_OPERATOR');return null;}
   const b0=await H.snapshot();proof=await s.verify({});const a0=await H.snapshot();
   (H.report.observedTables=H.report.observedTables||[]).push(...Object.keys(a0).filter(t=>JSON.stringify(a0[t])!==JSON.stringify(b0[t])));
   log('PASS PG',s.pgMsg);const h0=H.sha(proof);H.store().entries[s.id]=H.mkCp(s.id,s.ref,s.contract,proof,h0);H.saveStore();log('CHECKPOINT',s.id+' enregistre');
   fin('PASS',{pg:proof,checkpoint:'ENREGISTRE',origin:'GESTE_OPERATEUR_OBSERVE'});await H.pause();return proof;
  }
  const guided=H.guide.interactive&&s.native;
  if(guided){
   await H.ensureBrowser();await s.native.open();
   // -LocAuto : flux deroule sans question (choix journalises) ; garde-fous inchanges (liste blanche, empreintes PG, P16 seul)
   const autoLoc=H.env?.KOMERCE_P16_LOC_AUTO==='1'&&/^P16\.4-LOC\./.test(String(s.id));if(autoLoc)log('AUTO',s.id+' : geste natif enchaine sans confirmation ('+(s.atelier||'')+')');
   const dec=autoLoc?'confirm':await H.guide.confirmWrite({id:s.id,objective:s.metier,expected:s.contract,consequence:s.consequence,atelier:s.atelier,prefill:s.prefill});
   if(dec==='skip'){fin('NOT_EXECUTED',{reason:'P16_SKIPPED_BY_OPERATOR'});log('NOT_EXECUTED',s.id+' — P16_SKIPPED_BY_OPERATOR');return null;}
  }
  await H.G.begin(s.id,{perim:s.perim,ref:s.ref});
  let res;
  if(guided){H.cur.armed=true;try{res=await s.native.submit();}finally{H.cur.armed=false;}}
  else if(H.guide.interactive&&!s.autoAllowed){await H.G.cancel(s.id);throw Object.assign(new Error('P16_INTERACTIVE_NATIVE_GESTURE_REQUIRED'),{p16:'P16_INTERACTIVE_NATIVE_GESTURE_REQUIRED',blocked:true});}
  else{H.cur.armed=true;try{res=await s.ui();}finally{H.cur.armed=false;}}
  if(s.uiNote!==false)log('PASS UI',s.uiMsg||('geste realise (HTTP '+(res&&res.status)+(res&&res.outcome?', '+res.outcome:'')+')'));
  await H.sleep(800);
  proof=await s.verify(res);log('PASS PG',s.pgMsg);
  await H.G.end(s.id);
  if(s.shot&&H.page()){const f=path.join(H.dir(),s.id+'.png');await H.page().screenshot({path:f,animations:'disabled'}).catch(()=>{});rep.screenshot=path.basename(f);}
  const h=H.sha(proof);H.store().entries[s.id]=H.mkCp(s.id,s.ref,s.contract,proof,h);H.saveStore();log('CHECKPOINT',s.id+' enregistre');
  fin('PASS',{pg:proof,http:res&&res.status,outcome:res&&res.outcome,checkpoint:'ENREGISTRE'});await H.pause();return proof;
 }catch(e){
  const r=H.reasonOf(e);
  if(e.operatorStop||(H.stoppedNow&&H.stoppedNow())){H.stopped=e.operatorStop?r:(/^INTEGRITE:/.test(String(H.ctl&&H.ctl.reason||''))?'P16_ABORTED_BY_INTEGRITY_GUARD:'+String(H.ctl.reason).slice(10):'P16_ABORTED_BY_OPERATOR');fin('NOT_EXECUTED',{reason:H.stopped});log('NOT_EXECUTED',s.id+' — '+H.stopped+' (reprise possible depuis le dernier checkpoint)');return null;}
  if(e.blocked||/^P16_(NO_|FORM_ABSENT|COCKPIT|CENTER_NOT_NAV|NETWORK_SECTION|PREREQ|ACTOR)/.test(r)){fin('BLOCKED',{reason:r,...(e.detail?{detail:e.detail}:{})});log('BLOCKED',s.id+' — '+r);}
  else{fin('FAIL',{reason:r,...(e.detail?{detail:e.detail}:{})});log('FAIL',s.id+' — '+r);}
  return null;
 }
}
const mk=(H,p,lot,kind,ref,title,metier,contract,extra)=>({id:lot+'.'+p.key+'.'+kind,lot,perim:p.key,kind,ref,title:lot+' '+p.name+' — '+title,metier,contract,market:p.market,profile:H.actor().role,...extra});

// ---------- shared PG lookups ----------
async function postCtx(H,p){
 const mid=await H.marketId(p.market);
 const {rows}=await H.db.query('SELECT po.id,po.code,po.label,po.structure_charge_id,po.center_id,po.family_id,c.label AS center_label,f.label AS family_label,c.market_id FROM economic_cost_posts po JOIN economic_cost_centers c ON c.id=po.center_id JOIN economic_cost_families f ON f.id=po.family_id WHERE po.code=$1 AND c.market_id IS NOT DISTINCT FROM $2::uuid',[H.codeOf(p,'POST',H.rs),mid]);
 return rows[0]||null;
}
async function counts(H,pc){
 const q=async(sql,a)=>(await H.db.query(sql,a)).rows[0].n;
 return {rev:await q('SELECT count(*)::int n FROM economic_cost_budget_revisions WHERE post_id=$1',[pc.id]),
  com:await q('SELECT count(*)::int n FROM economic_cost_commitments WHERE post_id=$1',[pc.id]),
  mov:await q('SELECT count(*)::int n FROM economic_cost_commitment_movements m JOIN economic_cost_commitments k ON k.id=m.commitment_id WHERE k.post_id=$1',[pc.id]),
  evt:pc.structure_charge_id?await q('SELECT count(*)::int n FROM economic_structure_cost_events WHERE charge_id=$1',[pc.structure_charge_id]):0};
}
const evid=(H,p,k)=>'P16_'+p.key+'_'+k+(H.rs?'_R'+H.rs:'');
const reason=ref=>'Qualification P16.3 '+ref;
async function budgetRow(H,pc,ref){const {rows}=await H.db.query("SELECT id,revision,previous_revision,currency,amount_native::text AS amount_native,amount_eur::text AS amount_eur,period_start::text AS period_start,idempotency_key,fx_legs,recorded_by FROM economic_cost_budget_revisions WHERE post_id=$1 AND reason=$2",[pc.id,reason(ref)]);return rows[0]||null;}
async function commitRow(H,pc,ref){const {rows}=await H.db.query("SELECT id,currency,amount_native::text AS amount_native,amount_eur::text AS amount_eur,period_start::text AS period_start,request_key,evidence_ref FROM economic_cost_commitments WHERE post_id=$1 AND evidence_ref=$2",[pc.id,ref]);return rows[0]||null;}
async function moveRow(H,pc,ref,kind){const {rows}=await H.db.query("SELECT m.id,m.kind,m.amount_native::text AS amount_native,m.structure_event_id,m.commitment_id,m.request_key FROM economic_cost_commitment_movements m JOIN economic_cost_commitments k ON k.id=m.commitment_id WHERE k.post_id=$1 AND m.evidence_ref=$2 AND m.kind=$3",[pc.id,ref,kind]);return rows[0]||null;}
async function eventRow(H,pc,ref){if(!pc.structure_charge_id)return null;const {rows}=await H.db.query("SELECT id,currency,amount_original::text AS amount_original,economic_from::text AS economic_from,evidence_ref FROM economic_structure_cost_events WHERE charge_id=$1 AND evidence_ref=$2",[pc.structure_charge_id,ref]);return rows[0]||null;}

// ---------- UI navigation to a post detail ----------
async function openPost(H,p,pc){
 await H.ensureBrowser();H.cur.market=p.market;
 await H.cockpit(p,true); const F=await H.ensureCenter(p,pc.center_label);
 const fb=F.locator('button.kmc-v7-family',{hasText:new RegExp('^\\s*'+H.esc(pc.family_label)+'\\s*$')});await fb.first().waitFor({timeout:15000});await fb.first().click();
 const pb=F.locator('button.kmc-v7-post-button',{hasText:new RegExp('^\\s*'+H.esc(pc.label)+'\\s*$')});await pb.first().waitFor({timeout:15000});await pb.first().click();
 const detail=F.locator('section.kmc-v7-post-detail');await detail.first().waitFor({timeout:15000});
 const head=(await F.locator('.kmc-v7-heading p').first().innerText()),m=/(\d{4}-\d{2}-01)/.exec(head);
 return {F,detail:detail.first(),period:m?m[1]:null};
}
async function formByTitle(scope,F,title,btn){
 const f=scope.locator('form.kmc-v7-budget-form').filter({has:F.locator('h4',{hasText:title})});
 if(!(await f.count()))throw Object.assign(new Error('P16_FORM_ABSENT_'+title.replace(/\W+/g,'_').slice(0,30)),{p16:'P16_FORM_ABSENT_'+title.replace(/\W+/g,'_').slice(0,30)});
 return f.first();
}
async function fillIf(loc,v){if(await loc.count()&&!(await loc.evaluate(n=>n.readOnly)))await loc.fill(v);}
const BRE=/\/cost-centers\/posts\/[0-9a-f-]{36}\/budget-revisions$/,CRE=/\/cost-centers\/posts\/[0-9a-f-]{36}\/commitments$/,ARE=/\/cost-centers\/posts\/[0-9a-f-]{36}\/actuals$/,MRE=/\/cost-centers\/commitments\/[0-9a-f-]{36}\/movements$/;

async function uiBudget(H,p,pc,amount,currency,ref){
 const {F,detail}=await openPost(H,p,pc);const f=await formByTitle(detail,F,'Réviser le budget');
 await f.locator('[name=amountNative]').fill(amount);await fillIf(f.locator('[name=currency]'),currency);await f.locator('[name=reason]').fill(reason(ref));
 return H.submit(f,'Valider le budget',BRE);
}
async function uiCommit(H,p,pc,title,btn,amount,currency,evidenceRef,re,opts={}){
 const {F,detail}=await openPost(H,p,pc);let scope=detail.locator('section.kmc-v7-commitment-actions');
 if(!(await scope.count()))throw Object.assign(new Error('P16_FORM_ABSENT_commitment_actions'),{p16:'P16_FORM_ABSENT_commitment_actions'});
 if(opts.detailsRef){const d=scope.locator('details.kmc-v7-commitment').filter({has:F.locator('summary',{hasText:opts.detailsRef})});if(!(await d.count()))throw Object.assign(new Error('P16_FORM_ABSENT_commitment_details'),{p16:'P16_FORM_ABSENT_commitment_details'});scope=await H.unfold(d.first());}
 const f=await formByTitle(scope,F,title);
 await f.locator('[name=amountNative]').fill(amount);await fillIf(f.locator('[name=currency]'),currency);await f.locator('[name=evidenceRef]').fill(evidenceRef);
 if(opts.eventId)await f.locator('[name=structureEventId]').selectOption(opts.eventId);
 return H.submit(f,btn,re);
}

// ---------- negative controls: real session, expected refusal, PG unchanged ----------
async function neg(H,p,pc,o){
 const url=pre(p)+o.path;
 if(!new RegExp('^'+pre(p).replace(/[/]/g,'\\/')+'/cost-centers/(?:posts|commitments)/[0-9a-f-]{36}/(?:budget-revisions|commitments|actuals|movements)$').test(url))throw Object.assign(new Error('P16_NEG_PATH_FORBIDDEN'),{p16:'P16_NEG_PATH_FORBIDDEN'});
 const before=await counts(H,pc);
 const r=await H.ctx().request.post(H.T.base+url,{data:o.body,headers:{Origin:H.T.base,'content-type':'application/json'},maxRedirects:0,timeout:30000});
 let j=null;try{j=await r.json();}catch{}
 const after=await counts(H,pc);
 return {status:r.status(),code:j&&j.code||null,outcome:j&&j.outcome||null,before,after,unchanged:JSON.stringify(before)===JSON.stringify(after)};
}
function negStep(H,p,pc,lot,kind,ref,title,metier,call,expect){
 return mk(H,p,lot,kind,ref,title,metier,'POST refuse/rejoue (session reelle) -> '+expect.desc,{
  reconcile:async()=>{const cp=H.store().entries[lot+'.'+p.key+'.'+kind];return H.cpTargetOk(cp)&&cp.proof&&H.sha(cp.proof.fields)===cp.proof.hash?cp.proof.fields:null;},
  ui:async()=>{await H.ensureBrowser();H.cur.market=p.market;return call();},uiNote:false,
  verify:async res=>{H.check(expect.ok(res),'P16_NEG_UNEXPECTED_'+res.status+(res.code?'_'+res.code:''));H.check(res.unchanged,'P16_NEG_PG_CHANGED');return {status:res.status,code:res.code,outcome:res.outcome,unchanged:true};},
  pgMsg:'refus/rejeu conforme ('+expect.desc+') et PG inchange'});
}

// ===================== P16.3 =====================
async function run3(H){
 const L='P16.3';
 for(const p of H.PERIMS.filter(H.sel)){
  H.log('PERIMETRE','=== '+L+' '+p.name+' ===');
  const pc=await postCtx(H,p);let dead=null;
  if(!pc)dead='P16_PREREQ_P16.2_POST_ABSENT';
  const cur0=p.market?(await H.db.query('SELECT currency FROM markets WHERE code=$1',[p.market])).rows[0]?.currency:'EUR';
  const R=k=>evid(H,p,k),prof={period:null};
  let period=null;const need=async()=>{if(!period){const x=await openPost(H,p,pc);period=x.period;H.check(period,'P16_PERIOD_UNREADABLE');}return period;};
  const pgMsgs=ref=>({});
  // BUDGET V1
  const ref1=R('BUDGET_V1'),ref2=R('BUDGET_V2');
  let d=dead;
  const s1=mk(H,p,L,'BUDGET_V1',ref1,'budget initial (revision 1, EUR)','Le budget enregistre fixe l\'enveloppe du poste pour le mois ; il est versionne pour tracer chaque revision.','reviseBudget POST posts/:id/budget-revisions (expectedRevision 0, EUR)',{dead:d,shot:true,
   reconcile:async()=>{const r=await budgetRow(H,pc,ref1);return r&&{id:r.id,revision:r.revision,currency:r.currency,amount_native:r.amount_native,period:r.period_start};},
   ui:async()=>uiBudget(H,p,pc,FIX.budgetV1,'EUR',ref1),
   verify:async()=>{const r=await budgetRow(H,pc,ref1);H.check(r&&r.revision===1&&r.previous_revision===null&&r.currency==='EUR'&&scaled(r.amount_native)===scaled(FIX.budgetV1)&&String(r.recorded_by)===String(H.actor().id),'P16_PG_BUDGET_V1_MISMATCH');return {id:r.id,revision:1,currency:r.currency,amount_native:r.amount_native,period:r.period_start};},
   pgMsg:'revision 1 enregistree (EUR), acteur et version confirmes'});
  const o1=await step(H,s1);if(!o1)d=d||'P16_PREREQ_'+s1.id;
  const s2=mk(H,p,L,'BUDGET_V2',ref2,'revision du budget (revision 2, devise du marche)','Une revision remplace le budget par une nouvelle version controlee ; la devise du marche est convertie en EUR par l\'autorite FX.','reviseBudget (expectedRevision 1 lu par le formulaire ; conversion FX)',{dead:d,shot:true,
   reconcile:async()=>{const r=await budgetRow(H,pc,ref2);return r&&{id:r.id,revision:r.revision,currency:r.currency,amount_native:r.amount_native,amount_eur:r.amount_eur};},
   ui:async()=>uiBudget(H,p,pc,cur0==='EUR'?FIX.budgetV2Eur:FIX.budgetV2Native,cur0||'EUR',ref2),
   verify:async()=>{const r=await budgetRow(H,pc,ref2);H.check(r&&r.revision===2&&r.previous_revision===1&&r.currency===(cur0||'EUR'),'P16_PG_BUDGET_V2_MISMATCH');
    H.check(scaled(r.amount_eur)>0n&&(r.currency==='EUR'||(Array.isArray(r.fx_legs)&&r.fx_legs.length>0)),'P16_PG_BUDGET_FX_MISSING');return {id:r.id,revision:2,currency:r.currency,amount_native:r.amount_native,amount_eur:r.amount_eur};},
   pgMsg:'revision 2 chainee a la 1, conversion EUR et jambes FX confirmees'});
  const o2=await step(H,s2);if(!o2)d=d||'P16_PREREQ_'+s2.id;
  // COMMITMENT OPEN
  const refC=R('ENGAGEMENT'),refR=R('LIBERATION'),refA=R('REEL'),refK=R('RAPPROCHEMENT');
  const sC=mk(H,p,L,'COMMIT_OPEN',refC,'ouverture d\'engagement (EUR)','Un engagement reserve une partie du budget avant la depense ; il garde sa devise et sa valorisation EUR figee.','openCommitment POST posts/:id/commitments',{dead:d,shot:true,
   reconcile:async()=>{const r=await commitRow(H,pc,refC);return r&&{id:r.id,currency:r.currency,amount_native:r.amount_native};},
   ui:async()=>uiCommit(H,p,pc,'Nouvel engagement','Enregistrer','' +FIX.commit,'EUR',refC,CRE),
   verify:async()=>{const r=await commitRow(H,pc,refC);H.check(r&&r.currency==='EUR'&&scaled(r.amount_native)===scaled(FIX.commit)&&scaled(r.amount_eur)===scaled(FIX.commit),'P16_PG_COMMIT_MISMATCH');return {id:r.id,currency:r.currency,amount_native:r.amount_native};},
   pgMsg:'engagement ouvert, montant et devise confirmes'});
  const oC=await step(H,sC);const dC=d||(oC?null:'P16_PREREQ_'+sC.id);
  const sR=mk(H,p,L,'COMMIT_RELEASE',refR,'liberation partielle de l\'engagement','Liberer rend du disponible budgetaire sans toucher a la charge constatee.','moveCommitment kind=RELEASE',{dead:dC,shot:true,
   reconcile:async()=>{const r=await moveRow(H,pc,refR,'RELEASE');return r&&{id:r.id,kind:r.kind,amount_native:r.amount_native};},
   ui:async()=>uiCommit(H,p,pc,'Libérer une partie','Libérer',FIX.release,null,refR,MRE,{detailsRef:refC}),
   verify:async()=>{const r=await moveRow(H,pc,refR,'RELEASE');H.check(r&&scaled(r.amount_native)===scaled(FIX.release)&&r.structure_event_id===null,'P16_PG_RELEASE_MISMATCH');return {id:r.id,kind:r.kind,amount_native:r.amount_native};},
   pgMsg:'mouvement RELEASE confirme, sans fait canonique'});
  await step(H,sR);
  // ACTUAL
  const sA=mk(H,p,L,'ACTUAL',refA,'constatation d\'une depense reelle (journal des charges de structure)','La charge constatee alimente le journal de structure ; elle est la verite du reel pour ce poste.','recordPostActual POST posts/:id/actuals (capacite structure.event.record)',{dead:d,shot:true,
   reconcile:async()=>{const r=await eventRow(H,pc,refA);return r&&{id:r.id,currency:r.currency,amount_original:r.amount_original};},
   ui:async()=>uiCommit(H,p,pc,'Charge constatée','Enregistrer la charge',FIX.actual,'EUR',refA,ARE),
   verify:async()=>{const r=await eventRow(H,pc,refA);H.check(r&&r.currency==='EUR'&&scaled(r.amount_original)===scaled(FIX.actual),'P16_PG_ACTUAL_MISMATCH');return {id:r.id,currency:r.currency,amount_original:r.amount_original};},
   pgMsg:'evenement de charge de structure present, montant et devise confirmes'});
  const oA=await step(H,sA);
  // CONSUME (rapprochement)
  const dK=dC||(oA?null:'P16_PREREQ_'+sA.id);
  const sK=mk(H,p,L,'COMMIT_CONSUME',refK,'rapprochement engagement / depense (consommation)','Le rapprochement consomme l\'engagement par la charge constatee : l\'engagement baisse, la charge n\'est pas recomptee.','moveCommitment kind=CONSUME_STRUCTURE + structureEventId',{dead:dK,shot:true,
   reconcile:async()=>{const r=await moveRow(H,pc,refK,'CONSUME_STRUCTURE');return r&&{id:r.id,kind:r.kind,amount_native:r.amount_native,structure_event_id:r.structure_event_id};},
   ui:async()=>{const ev=await eventRow(H,pc,refA);return uiCommit(H,p,pc,'Rapprocher une charge existante','Consommer l’engagement',FIX.consume,null,refK,MRE,{detailsRef:refC,eventId:ev.id});},
   verify:async()=>{const r=await moveRow(H,pc,refK,'CONSUME_STRUCTURE'),ev=await eventRow(H,pc,refA);H.check(r&&ev&&r.structure_event_id===ev.id&&scaled(r.amount_native)===scaled(FIX.consume),'P16_PG_CONSUME_MISMATCH');
    const c=await counts(H,pc);H.check(c.evt===1,'P16_PG_DOUBLE_EVENT');return {id:r.id,kind:r.kind,amount_native:r.amount_native,structure_event_id:r.structure_event_id};},
   pgMsg:'consommation liee au fait canonique, aucun evenement de charge supplementaire'});
  await step(H,sK);
  // NEGATIVES (only when the positives exist)
  const base=pc&&await budgetRow(H,pc,ref2),bV1=pc&&await budgetRow(H,pc,ref1),cr=pc&&await commitRow(H,pc,refC),ev=pc&&await eventRow(H,pc,refA);
  const nd=k=>(!pc?dead:null);
  const N=[];
  N.push(negStep(H,p,pc,L,'NEG_BUDGET_STALE','P16NEG_'+p.key+'_STALE','refus d\'une version de budget perimee','Une revision basee sur une ancienne version doit etre refusee : personne n\'ecrase le budget d\'un autre.',
   ()=>neg(H,p,pc,{path:'/cost-centers/posts/'+pc.id+'/budget-revisions',body:{periodStart:base.period_start,expectedRevision:0,currency:'EUR',amountNative:'1.00',reason:'Qualification P16.3 negatif version',requestKey:'p16neg-stale-'+pc.id.slice(0,8)+(H.rs?'-r'+H.rs:'')}}),
   {desc:'HTTP 409 economic_budget_revision_conflict',ok:r=>r.status===409&&r.code==='economic_budget_revision_conflict'}));
  N.push(negStep(H,p,pc,L,'NEG_BUDGET_REPLAY','P16NEG_'+p.key+'_BREPLAY','idempotence : rejeu exact de la revision 2','Rejouer la meme requete ne cree pas de seconde revision.',
   ()=>neg(H,p,pc,{path:'/cost-centers/posts/'+pc.id+'/budget-revisions',body:{periodStart:base.period_start,expectedRevision:1,currency:base.currency,amountNative:String(base.amount_native).replace(/(\.\d*?)0+$/,"$1").replace(/\.$/,""),reason:reason(ref2),requestKey:base.idempotency_key}}),
   {desc:'HTTP 200 replayed',ok:r=>r.status===200&&r.outcome==='replayed'}));
  N.push(negStep(H,p,pc,L,'NEG_BUDGET_KEY_CONFLICT','P16NEG_'+p.key+'_BKEY','refus : meme cle de requete, donnees differentes','Une cle d\'idempotence ne peut pas servir a une autre operation.',
   ()=>neg(H,p,pc,{path:'/cost-centers/posts/'+pc.id+'/budget-revisions',body:{periodStart:base.period_start,expectedRevision:1,currency:base.currency,amountNative:'7',reason:reason(ref2),requestKey:base.idempotency_key}}),
   {desc:'HTTP 409 economic_budget_idempotency_conflict',ok:r=>r.status===409&&r.code==='economic_budget_idempotency_conflict'}));
  N.push(negStep(H,p,pc,L,'NEG_COMMIT_INVALID','P16NEG_'+p.key+'_CINV','refus d\'un engagement a montant nul','Un engagement a zero n\'a pas de sens metier.',
   ()=>neg(H,p,pc,{path:'/cost-centers/posts/'+pc.id+'/commitments',body:{periodStart:base.period_start,currency:'EUR',amountNative:'0',evidenceRef:'P16NEG_'+p.key+'_ZERO',requestKey:'p16neg-zero-'+pc.id.slice(0,8)}}),
   {desc:'HTTP 400 economic_commitment_invalid',ok:r=>r.status===400&&r.code==='economic_commitment_invalid'}));
  N.push(negStep(H,p,pc,L,'NEG_COMMIT_REPLAY','P16NEG_'+p.key+'_CREPLAY','idempotence : rejeu exact de l\'engagement','Rejouer l\'ouverture ne double pas la reservation.',
   ()=>neg(H,p,pc,{path:'/cost-centers/posts/'+pc.id+'/commitments',body:{periodStart:cr.period_start,currency:cr.currency,amountNative:String(cr.amount_native).replace(/(\.\d*?)0+$/,"$1").replace(/\.$/,""),evidenceRef:refC,requestKey:cr.request_key}}),
   {desc:'HTTP 200 replayed',ok:r=>r.status===200&&r.outcome==='replayed'}));
  N.push(negStep(H,p,pc,L,'NEG_COMMIT_OVERRELEASE','P16NEG_'+p.key+'_OVER','refus d\'une liberation superieure au reste','On ne peut pas liberer plus que ce qui reste engage.',
   ()=>neg(H,p,pc,{path:'/cost-centers/commitments/'+cr.id+'/movements',body:{periodStart:cr.period_start,kind:'RELEASE',amountNative:'99999999',evidenceRef:'P16NEG_'+p.key+'_OVER',requestKey:'p16neg-over-'+cr.id.slice(0,8)}}),
   {desc:'refus HTTP >= 400',ok:r=>r.status>=400}));
  N.push(negStep(H,p,pc,L,'NEG_ACTUAL_CONFLICT','P16NEG_'+p.key+'_ACONF','refus : meme justificatif, montant different','Un justificatif ne peut pas servir a deux montants.',
   ()=>neg(H,p,pc,{path:'/cost-centers/posts/'+pc.id+'/actuals',body:{periodStart:base.period_start,currency:'EUR',amountNative:'3.00',evidenceRef:refA}}),
   {desc:'HTTP 409 economic_actual_evidence_conflict',ok:r=>r.status===409}));
  N.push(negStep(H,p,pc,L,'NEG_ACTUAL_REPLAY','P16NEG_'+p.key+'_AREPLAY','idempotence : rejeu exact de la charge constatee','Rejouer la charge ne la compte pas deux fois.',
   ()=>neg(H,p,pc,{path:'/cost-centers/posts/'+pc.id+'/actuals',body:{periodStart:base.period_start,currency:'EUR',amountNative:FIX.actual,evidenceRef:refA}}),
   {desc:'HTTP 200 replayed',ok:r=>r.status===200&&r.outcome==='replayed'}));
  const posOk=H.report.rows.filter(x=>x.lot===L&&x.perim===p.key&&!x.kind.startsWith('NEG_')).every(x=>['PASS','ACQUIS'].includes(x.state));
  for(const n of N){if(!posOk||!pc||!base||!cr||!ev)n.dead='P16_PREREQ_POSITIVES_INCOMPLETE';await step(H,n);}
 }
}

// ===================== P16.4 =====================
const row4=(H,p,kind,state,detail,reasonCode)=>{const r={id:'P16.4.'+p.key+'.'+kind,lot:'P16.4',perim:p.key,kind,state,...(reasonCode?{reason:reasonCode}:{}),detail};H.report.rows.push(r);
 H.log(state==='PASS'?'PASS PG':state==='RESERVE'?'RESERVE':state,r.id+(reasonCode?' — '+reasonCode:'')+(detail?' | '+JSON.stringify(detail).slice(0,200):''));return r;};
async function run4(H){
 const L='P16.4';
 for(const p of H.PERIMS.filter(H.sel)){
  H.log('PERIMETRE','=== '+L+' '+p.name+' (lecture seule : PG vs projection de l\'atelier) ===');
  try{
   const pc=await postCtx(H,p);H.check(pc,'P16_PREREQ_P16.2_POST_ABSENT');
   await H.switchActor(p.market?RR.operatorEmail(p.market):null);
   const {F,model}=await H.freshModel(p);
   const mp=(model.posts||[]).find(x=>x.id===pc.id);H.check(mp,'P16_POST_NOT_IN_MODEL');
   const rev=(await H.db.query('SELECT revision,currency,amount_native::text AS n,amount_eur::text AS e FROM economic_cost_budget_revisions WHERE post_id=$1 ORDER BY period_start DESC,revision DESC LIMIT 1',[pc.id])).rows[0];
   if(!rev){row4(H,p,'BUDGET_PROJECTION','BLOCKED',null,'P16_PREREQ_P16.3_BUDGET_ABSENT');continue;}
   const b=mp.budget;
   if(b&&b.revision===rev.revision&&b.currency===rev.currency&&scaled(b.native)===scaled(rev.n)&&near(scaled(b.eur),scaled(rev.e)))row4(H,p,'BUDGET_PROJECTION','PASS',{revision:rev.revision,currency:rev.currency});
   else row4(H,p,'BUDGET_PROJECTION','FAIL',{pg:rev,model:b},'P16_BUDGET_PROJECTION_MISMATCH');
   const ks=(await H.db.query('SELECT k.id,k.currency,k.amount_native::text AS a,coalesce((SELECT sum(m.amount_native) FROM economic_cost_commitment_movements m WHERE m.commitment_id=k.id),0)::text AS mv FROM economic_cost_commitments k WHERE k.post_id=$1',[pc.id])).rows;
   const mism=[];let remEur=0n;
   for(const k of ks){const exp=scaled(k.a)-scaled(k.mv),mk_=(mp.commitments||[]).find(x=>x.id===k.id);if(!mk_||scaled(mk_.remaining_native)!==exp)mism.push(k.id.slice(0,8));if(k.currency==='EUR')remEur+=exp;}
   if(!ks.length)row4(H,p,'COMMITMENT_PROJECTION','BLOCKED',null,'P16_PREREQ_P16.3_COMMITMENT_ABSENT');
   else if(mism.length)row4(H,p,'COMMITMENT_PROJECTION','FAIL',{mismatched:mism},'P16_COMMITMENT_PROJECTION_MISMATCH');
   else row4(H,p,'COMMITMENT_PROJECTION','PASS',{commitments:ks.length,remaining:ks.map(k=>String(scaled(k.a)-scaled(k.mv)))});
   const ev=(await H.db.query('SELECT currency,amount_original::text AS a FROM economic_structure_cost_events WHERE charge_id=$1',[pc.structure_charge_id])).rows;
   const se=mp.structureEvidence;
   if(!ev.length)row4(H,p,'ACTUAL_PROJECTION','BLOCKED',null,'P16_PREREQ_P16.3_ACTUAL_ABSENT');
   else if(!se||se.amountEur==null)row4(H,p,'ACTUAL_PROJECTION','RESERVE',{evidence:se||null},'P16_ACTUAL_NOT_PROJECTED_BY_ATELIER');
   else{const sum=ev.filter(e=>e.currency==='EUR').reduce((a,e)=>a+scaled(e.a),0n);
    if(near(scaled(String(se.amountEur)),sum))row4(H,p,'ACTUAL_PROJECTION','PASS',{eur:String(se.amountEur),events:ev.length});else row4(H,p,'ACTUAL_PROJECTION','FAIL',{pg:String(sum),model:se.amountEur},'P16_ACTUAL_PROJECTION_MISMATCH');}
   // no double counting
   const cnt=await counts(H,pc),cons=(await H.db.query("SELECT coalesce(sum(m.amount_native),0)::text AS s FROM economic_cost_commitment_movements m JOIN economic_cost_commitments k ON k.id=m.commitment_id WHERE k.post_id=$1 AND m.kind='CONSUME_STRUCTURE'",[pc.id])).rows[0].s;
   const evSum=ev.reduce((a,e)=>a+scaled(e.a),0n);
   if(cnt.evt===ev.length&&ev.length===1&&scaled(cons)<=evSum)row4(H,p,'NO_DOUBLE_COUNT','PASS',{events:cnt.evt,consumed:cons});else row4(H,p,'NO_DOUBLE_COUNT','FAIL',{events:cnt.evt,consumed:cons},'P16_DOUBLE_COUNT_SUSPECTED');
   // available
   const rb=mp.recordedBalance;
   if(!rb||rb.recordedAvailableEur==null)row4(H,p,'AVAILABLE','RESERVE',{status:rb&&rb.status||null},'P16_AVAILABLE_NOT_RECONCILED_BY_ATELIER');
   else{const exp=scaled(rev.e)-remEur*10000n/10000n*1n-(ev.filter(e=>e.currency==='EUR').reduce((a,e)=>a+scaled(e.a),0n));
    if(near(scaled(rb.recordedAvailableEur),exp,200n)){row4(H,p,'AVAILABLE','PASS',{available:rb.recordedAvailableEur});}else row4(H,p,'AVAILABLE','FAIL',{pg:String(exp),model:rb.recordedAvailableEur},'P16_AVAILABLE_MISMATCH');}
   // center consolidation (budgets)
   const cs=(await H.db.query("SELECT coalesce(sum(r.amount_eur),0)::text AS s FROM economic_cost_posts po JOIN LATERAL (SELECT amount_eur FROM economic_cost_budget_revisions x WHERE x.post_id=po.id AND x.period_start=$2::date ORDER BY revision DESC LIMIT 1) r ON true WHERE po.center_id=$1",[pc.center_id,(await H.db.query('SELECT period_start::text AS p FROM economic_cost_budget_revisions WHERE post_id=$1 ORDER BY period_start DESC,revision DESC LIMIT 1',[pc.id])).rows[0].p])).rows[0].s;
   const cm=(model.centers||[]).find(c=>c.id===pc.center_id),cb=cm&&cm.budgetSummary&&cm.budgetSummary.recordedEur;
   if(cb==null)row4(H,p,'CENTER_CONSOLIDATION','RESERVE',{budgetSummary:cm&&cm.budgetSummary||null},'P16_CENTER_SUMMARY_ABSENT');
   else if(near(scaled(cb),scaled(cs)))row4(H,p,'CENTER_CONSOLIDATION','PASS',{centerBudgetEur:cb});else row4(H,p,'CENTER_CONSOLIDATION','FAIL',{pg:cs,model:cb},'P16_CENTER_CONSOLIDATION_MISMATCH');
   // displayed text (tolerant): digits of the PG budget and remaining commitment appear on screen
   try{const x=await openPost(H,p,pc);const txt=(await x.detail.innerText()).replace(/[\s\u00A0\u202F]/g,'');const wantB=String(rev.n).split('.')[0],wantK=String(scaled(ks[0].a)-scaled(ks[0].mv)).replace(/0000$/,'');
    if(txt.includes(wantB)&&(wantK==='0'||txt.includes(wantK)))row4(H,p,'UI_TEXT','PASS',{budgetInt:wantB,remainingInt:wantK});else row4(H,p,'UI_TEXT','FAIL',{want:[wantB,wantK]},'P16_UI_TEXT_MISMATCH');
    await H.page().screenshot({path:path.join(H.dir(),'P16.4.'+p.key+'.png')}).catch(()=>{});}catch(e){row4(H,p,'UI_TEXT',e.blocked?'BLOCKED':'FAIL',null,H.reasonOf(e));}
   // never PASS on non-decisional data
   {const pe=require('../orchestrator/profitability.cjs').evaluate(model.profitability&&model.profitability.periodDecisionEvidence||null,rb);row4(H,p,'PROFITABILITY_RESULT',pe.state,{recordedBalanceDecisional:rb&&rb.decisional,...pe.detail},pe.state==='PASS'?undefined:pe.reason);}
   if(p.market===null)row4(H,p,'GROUP_CONSOLIDATION','RESERVE',{consolidated:!!model.consolidatedReferences},'P16_GROUP_MARKET_CONSOLIDATION_PROJECTION_NOT_MAPPED');
  }catch(e){const r=H.reasonOf(e);row4(H,p,'PERIM',e.blocked||/^P16_(PREREQ|POST_NOT_IN_MODEL|COCKPIT|CENTER_NOT_NAV)/.test(r)?'BLOCKED':'FAIL',null,r);}finally{await H.switchActor(null);}
  H.save&&H.save();
 }
}

// ===================== P16.4-ECO =====================
// Politique economique du marche (ECO.01-12) : lecture serveur + PG. Ecritures natives (Chromium, formulaires du cockpit) uniquement avec
// -AuthorizeEcoWrite : validations preparatoires ECO.03-07 (independantes de l'approbation) puis approbation ECO.08 ; jamais de valeur inventee
// (fichier du proprietaire), jamais antidate, reprise au premier controle manquant. KM pilote -> CM/CG -> Groupe.
const ECO=require('../orchestrator/eco.cjs'),GD=require('../orchestrator/guided.cjs');
const EKEYS=['charges','coefficient','floor','margin','simulation'],EIDS=['ECO.03','ECO.04','ECO.05','ECO.06','ECO.07'];
async function ecoGet(H,url){const r=await H.ctx().request.get(H.T.base+url,{maxRedirects:0,timeout:30000});let j=null;try{j=await r.json();}catch{}return {status:r.status(),body:j};}
async function ecoPost(H,url,data){const r=await H.ctx().request.post(H.T.base+url,{data,headers:{Origin:H.T.base,'content-type':'application/json'},maxRedirects:0,timeout:30000});let j=null;try{j=await r.json();}catch{}return {status:r.status(),body:j};}
async function ecoPg(H,p){
 const mid=await H.marketId(p.market);
 const {rows}=await H.db.query('SELECT version,eco_attestations,recorded_by,effective_from,recorded_at,(effective_from<=now()) AS live FROM pricing_market_decision_policy_events WHERE market_id=$1 ORDER BY effective_from DESC,recorded_at DESC,id DESC',[mid]);
 const cur=rows.find(r=>r.live)||null;
 // validations preparatoires (migration 507) : table absente = preuve absente, jamais une erreur masquee
 const validations={};let validationsTable=true;
 try{const v=await H.db.query('SELECT DISTINCT ON (step_key) step_key,justification,evidence_ref,observed,recorded_at FROM market_eco_step_validations WHERE market_id=$1 ORDER BY step_key,recorded_at DESC,id DESC',[mid]);for(const x of v.rows)validations[x.step_key]=x;}catch(e){if(e&&e.code==='42P01')validationsTable=false;else throw e;}
 const lc=(await H.db.query('SELECT lifecycle_status FROM markets WHERE id=$1',[mid])).rows[0];
 const op=(await H.db.query("SELECT min(occurred_at) AS at FROM market_delegation_audit WHERE market_id=$1 AND action='MARKET_LIFECYCLE_CHANGED' AND payload_after->>'lifecycle_status'='ACTIVE'",[mid])).rows[0];
 const opened=Boolean(lc&&lc.lifecycle_status==='ACTIVE'),openedAt=op&&op.at||null;
 let revisionsAfterOpening=0;
 if(openedAt)revisionsAfterOpening=(await H.db.query('SELECT count(*)::int AS n FROM economic_cost_budget_revisions b JOIN economic_cost_posts po ON po.id=b.post_id JOIN economic_cost_centers c ON c.id=po.center_id WHERE c.market_id=$1 AND b.revision>=2 AND b.recorded_at>(SELECT min(occurred_at) FROM market_delegation_audit WHERE market_id=$1 AND action=\'MARKET_LIFECYCLE_CHANGED\' AND payload_after->>\'lifecycle_status\'=\'ACTIVE\')',[mid])).rows[0].n;
 const budgeted=(await H.db.query('SELECT count(DISTINCT po.id)::int AS n FROM economic_cost_posts po JOIN economic_cost_centers c ON c.id=po.center_id JOIN economic_cost_budget_revisions b ON b.post_id=po.id WHERE c.market_id=$1 AND c.is_active',[mid])).rows[0].n;
 const backdated=rows.filter(r=>new Date(r.effective_from).getTime()<new Date(r.recorded_at).getTime()-5000).length;
 const dupV=rows.length-new Set(rows.map(r=>r.version)).size;
 // ECO.09 : ouverture correlee = audit ACTIVE de CE marche posterieur (comparaison faite par PG, sans conversion de fuseau JS) a l'enregistrement de la version courante
 let openingCorrelated=false;
 if(cur){const oc=(await H.db.query("SELECT count(*)::int AS n FROM market_delegation_audit a, pricing_market_decision_policy_events e WHERE a.market_id=$1 AND e.market_id=$1 AND e.version=$2 AND a.action='MARKET_LIFECYCLE_CHANGED' AND a.payload_after->>'lifecycle_status'='ACTIVE' AND a.occurred_at>e.recorded_at",[mid,cur.version])).rows[0];openingCorrelated=oc.n>0;}
 return {historyCount:rows.length,historyBackdated:backdated,historyDuplicates:dupV,openingCorrelated,historyAppendOnly:backdated===0&&dupV===0,recordedBy:cur&&cur.recorded_by,validations,validationsTable,opened,budgetedPosts:budgeted,
  adjustment:{opened,openedAt,revisionsAfterOpening},
  policy:cur&&{version:cur.version,effectiveNotFuture:true,complete:ECO.ATT.every(k=>cur.eco_attestations&&cur.eco_attestations[k]&&cur.eco_attestations[k].validated===true)}};
}
async function ecoStable(H,p){const pg=await ecoPg(H,p);return JSON.stringify([pg.historyCount,Object.keys(pg.validations).length,Object.values(pg.validations).map(v=>String(v.recorded_at)),pg.adjustment.revisionsAfterOpening]);}
function ecoFile(H){const f=H.env.KOMERCE_P16_ECO_POLICY_FILE;if(!f)return null;try{return JSON.parse(fs.readFileSync(f,'utf8'));}catch{return false;}}
function ecoParams(H,market){
 const file=ecoFile(H);
 if(file===false)return {ok:false,reason:'P16_ECO_POLICY_FILE_UNREADABLE'};
 return ECO.policyParams(file,market);
}
/** Ouvre le vrai formulaire de politique (vue d'ensemble) ; pre-remplit seulement si un JSON optionnel est fourni, sinon laisse la saisie a l'operateur. */
async function openEcoPolicyForm(H,p,params){
 await H.ensureBrowser();H.cur.market=p.market;
 const F=await H.cockpit(p,true);
 {const ov=F.locator('nav.kmc-v13-nav button',{hasText:'Vue d’ensemble'}).first();if(await ov.count())await ov.click();}/* mode preparation : revue de politique affichee directement, sans onglets */
 const d=F.locator('[data-eco-policy-review]').first();await d.waitFor({state:'attached',timeout:15000});const ob=d.locator('button',{hasText:'Ouvrir la revue'});if(await ob.count())await ob.first().click();
 // la revue se monte de facon asynchrone apres le clic : attendre le formulaire (attache), puis deplier son repli s'il est ferme
 const form=F.locator('form[data-market-decision-policy-form]');await form.first().waitFor({state:'attached',timeout:30000});
 if(!(await form.first().isVisible())){const ed=F.locator('details[data-market-policy-editor]').first();if(await ed.count())await H.unfold(ed);else{const anc=form.first().locator('xpath=ancestor::details[1]');if(await anc.count())await H.unfold(anc);}}
 await form.first().waitFor({timeout:20000});
 const f=form.first();
 if(params){
  for(const k of ['version','window_days','maturity_threshold','coverage_threshold','max_disposition_ratio','source','evidence_ref'])await f.locator('[name='+k+']').fill(String(params[k]));
  await f.locator('[name=rationale]').fill(String(params.rationale));
  for(const k of ECO.ATT){await f.locator('[name=eco_'+k+']').check();await f.locator('[name=eco_'+k+'_note]').fill(String(params.eco_attestations[k]));}
 }
 return f;
}
async function uiEcoPolicy(H,p,params){const f=await openEcoPolicyForm(H,p,params);return H.submit(f,'Enregistrer la nouvelle politique',/\/decision-policy$/);}
/** Mode assistant (si present) : l'active puis ouvre l'etape ECO via la file ; sinon atelier autonome, memes formulaires natifs. */
async function assistEnter(F,eco){
 const A=ECO.ASSIST,root=F.locator(A.root).first();
 if(!(await root.count()))return false;
 const t=root.locator(A.toggle).first();
 if(!(await t.isChecked()))await t.check();
 const b=root.locator(A.step(eco)).first();
 if(await b.count())await b.click();
 return true;
}
/** ECO.03-07 : ouvre le formulaire natif de l'etape ; pre-remplissage optionnel (justification/preuve du proprietaire). */
async function openEcoStepForm(H,p,eco,params,key){
 await H.ensureBrowser();H.cur.market=p.market;
 const F=await H.cockpit(p,true);
 await F.locator('nav.kmc-v13-nav button',{hasText:'Vue d’ensemble'}).first().click();
 await assistEnter(F,eco);
 const panel=F.locator('[data-eco-journey]').first();await panel.waitFor({timeout:20000});
 const d=panel.locator('xpath=.//details[./summary[normalize-space()="Valider '+eco+'"]]').first();await d.waitFor({state:'attached',timeout:20000});
 const dd=await H.unfold(d);
 const form=dd.locator('form');
 if(params){await form.locator('[name=justification]').fill(String(params.eco_attestations[key]));await form.locator('[name=evidence_ref]').fill(String(params.evidence_ref));}
 return form;
}
async function uiEcoValidation(H,p,eco,params,key){const form=await openEcoStepForm(H,p,eco,params,key);return H.submit(form,'Valider cette étape',/\/eco-validations$/);}
async function ecoOwners(H,p){
 const allowed=ECO.ownerMarkets(H.env.KOMERCE_P16_ECO_OWNERS_MARKETS||(H.env.KOMERCE_P16_ECO_OWNERS==='1'?'KM':''));
 if(!allowed.includes(p.key)||H.MODE==='readback')return;
 const gate=ECO.ownerGate({market:p.key,authorizedMarkets:allowed,kmPilotComplete:ECO.firstMissing(H.store().entries,'KM')===null});
 if(!gate.ok)throw new H.Blocked(gate.reason);
 const file=ecoFile(H),owner=ECO.ownerUser(file,p.key);
 if(!owner.ok)throw new H.Blocked(owner.reason);
 const uid=owner.id,mid=await H.marketId(p.market);
 H.check(H.T.db==='komerce_p16_test'&&H.T.base==='http://127.0.0.1:3918','P16_ECO_OWNER_TARGET_MISMATCH');
 H.check(await H.authorized(p,uid,mid),'P16_ECO_OWNER_NOT_AUTHORIZED');
 for(const code of ['PUR','LOG','MKT','SAL','SAV','STR']){
  const read=async()=>{const {rows}=await H.db.query('SELECT id,code,label,is_active,responsible_user_id FROM economic_cost_centers WHERE market_id=$1 AND code=$2',[mid,code]);H.check(rows.length===1,'P16_ECO_CENTER_MISSING_'+code);return rows[0];};
  const c=await read(),ref='P16_'+p.key+'_ECO_OWNER_'+code,reason='Qualification '+ref;
  const proof=async()=>{const x=await read();if(!x.is_active||!x.responsible_user_id)return null;H.check(await H.authorized(p,x.responsible_user_id,mid),'P16_ECO_EXISTING_OWNER_FORBIDDEN');const a=await H.db.query("SELECT count(*)::int AS n FROM market_delegation_audit WHERE market_id=$1 AND action='ECONOMIC_COST_REFERENCE_CONFIGURED' AND payload_after->>'kind'='RESPONSIBLE' AND payload_after->>'id'=$2 AND payload_after->>'responsible_user_id'=$3",[mid,x.id,x.responsible_user_id]);H.check(a.rows[0].n>0,'P16_ECO_OWNER_AUDIT_MISSING');return {id:x.id,code,owner:x.responsible_user_id,active:true};};
  const st=mk(H,p,ECO.LOT,'ECO_CENTER_OWNER',ref,'Affectation '+code,'Activer le centre par affectation du responsable autorise du marche '+p.key+'.','POST cost-centers/references RESPONSIBLE',{shot:true,reconcile:proof,ui:async()=>{const x=await read();H.check(!x.is_active&&!x.responsible_user_id,'P16_ECO_OWNER_CHANGED');await H.cockpit(p,true);const F=await H.ensureCenter(p,c.label);await H.openDetails(F,'Configurer ce centre');const d=await H.openDetails(F,'Affecter le responsable'),form=d.locator('form');await form.locator('[name=responsibleUserId]').selectOption(uid);await form.locator('[name=reason]').fill(reason);return H.submit(form,'Enregistrer',/\/cost-centers\/references$/);},verify:async()=>{const x=await proof();H.check(x&&x.owner===uid,'P16_ECO_OWNER_VERIFY_FAILED');return x;},pgMsg:'centre actif, responsable et audit verifies'});
  st.id=ECO.LOT+'.'+p.key+'.ECO_CENTER_OWNER_'+code;st.autoAllowed=true;
  const result=await step(H,st);if(!result)throw new H.Blocked('P16_ECO_OWNER_STEP_INCOMPLETE_'+code);
 }
}

/** Structure attendue apres demarrage du runtime : jamais de "demarre donc disponible". Erreur technique explicite, qualification concernee BLOQUEE. */
const STRUCT_SQL={
 eco507:"SELECT (to_regclass('public.market_eco_step_validations') IS NOT NULL) AS t, EXISTS(SELECT 1 FROM schema_migrations WHERE filename='507_market_eco_step_validations.sql') AS reg, EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid=to_regclass('public.market_eco_step_validations') AND NOT tgisinternal) AS trg",
 loc508:"SELECT (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='physical_offers' AND column_name IN ('product_id','sku_id'))=2 AS t, EXISTS(SELECT 1 FROM schema_migrations WHERE filename='508_physical_offers_product_link.sql') AS reg, true AS trg",
 loc477:"SELECT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='local_stock_allocations' AND column_name='restored_at') AS t, EXISTS(SELECT 1 FROM schema_migrations WHERE filename='477_local_stock_allocation_restoration.sql') AS reg, true AS trg"
};
async function structureCheck(H,key,tag){
 try{
  const r=(await H.db.query(STRUCT_SQL[key])).rows[0];
  if(r&&r.t===true&&r.reg===true&&r.trg===true)return {ok:true};
  return {ok:false,reason:'P16_'+tag+'_STRUCTURE_ABSENT_'+(r&&r.t===true?(r.reg===true?'TRIGGER':'REGISTRE'):'TABLE')};
 }catch(e){return {ok:false,reason:'P16_'+tag+'_BLOCKED_TECH_'+String(e&&e.code||'ERR')};}
}
async function run4Eco(H){
 const L=ECO.LOT,authorized0=H.env.KOMERCE_P16_ECO_WRITE==='1';
 const markets=ECO.order(H.PERIMS.filter(p=>p.market&&H.sel(p)).map(p=>p.key)).map(k=>H.PERIMS.find(p=>p.key===k));
 const marketRows=[];
 const emit=(p,eco,state,x={})=>{const id=L+'.'+p.key+'.'+eco,r={id,lot:L,perim:p.key,kind:eco,state,...x};H.report.rows.push(r);H.log(state==='PASS'||state==='ACQUIS'?'PASS PG':state,id+(x.reason?' — '+x.reason:''));if(p.market)marketRows.push(r);return r;};
 let kmStopped=false;
 for(const p of markets){
  const authorized=authorized0&&H.writeMarkets.includes(p.key);
  H.log('PERIMETRE','=== '+L+' '+p.name+' (politique economique ECO.01-12) ===');
  // KM pilote d'abord : CM/CG ne sont pas qualifies tant que le pilote KM n'est pas complet
  if(p.key!=='KM'&&markets.some(m=>m.key==='KM')&&kmStopped){emit(p,'PRECONDITION','NOT_EXECUTED',{reason:'P16_ECO_KM_PILOT_FIRST'});continue;}
  try{
   await H.switchActor(RR.operatorEmail(p.market));await H.ensureBrowser();H.cur.market=p.market;
   H.log('RUNNING','ECO - ouverture du cockpit natif '+p.key);
   const ecoFrame=await H.cockpit(p,true);
   await ecoFrame.locator('nav.kmc-v13-nav button',{hasText:/Vue/}).first().click();
   H.log('VERT','ECO - vue ensemble native ouverte '+p.key);
   const st=await structureCheck(H,'eco507','ECO_507');
   if(!st.ok){emit(p,'STRUCTURE','BLOCKED',{reason:st.reason});if(p.key==='KM')kmStopped=true;continue;}
   await ecoOwners(H,p);
   const ep=pre(p)+'/eco-journey';
   const judgeAll=async()=>{
    const j=await ecoGet(H,ep);H.check(j.status===200,'P16_ECO_JOURNEY_HTTP_'+j.status);
    const pg=await ecoPg(H,p);
    H.check(j.body?.market_code===p.market,'P16_ECO_MARKET_SCOPE_MISMATCH');
    pg.activationControlVerified=j.body?.activation_control?.ready_for_activation===true && j.body?.activation_control?.economic_policy_ready===true;
    // refus croises : lecture ET ecriture (apercu, refuse avant tout effet) sur un autre marche
    const rival=H.PERIMS.find(x=>x.market&&x.key!==p.key);
    const rr=rival?await ecoGet(H,pre(rival)+'/eco-journey'):{status:403};
    pg.refusals=[401,403,404].includes(rr.status);
    const rw=rival?await ecoPost(H,pre(rival)+'/decision-policy/preview',{}):{status:403};
    pg.crossWriteRefused=[401,403,404].includes(rw.status);
    pg.simulationReadOnly=null;pg.revisionPreviewVerified=null;
    const file=ecoFile(H),pr=ecoParams(H,p.key);
    if(H.MODE!=='readback'&&pr.ok){
     const before=await ecoStable(H,p);
     // ECO.07 : simulation tarifaire (scenario fourni par le proprietaire, aucune valeur par defaut), lecture seule du moteur
     const sim=file&&file[p.key]&&file[p.key].eco_simulation;
     if(sim&&sim.product_ref){const r=await ecoPost(H,pre(p)+'/simulate-impact',{product_ref:sim.product_ref,overrides:sim.overrides||[]});pg.simulationReadOnly=r.status===200&&r.body&&r.body.result&&r.body.result.persisted===false&&(await ecoStable(H,p))===before;}
     // ECO.11 : apercu de revision sans mutation (persisted=false, historique inchange)
     if(pg.policy){const pv=await ecoPost(H,pre(p)+'/decision-policy/preview',{version:String(pr.params.version)+'-preview',window_days:Number(pr.params.window_days),maturity_threshold:Number(pr.params.maturity_threshold),coverage_threshold:Number(pr.params.coverage_threshold),max_disposition_ratio:Number(pr.params.max_disposition_ratio),source:pr.params.source,evidence_ref:pr.params.evidence_ref,rationale:pr.params.rationale});
      pg.revisionPreviewVerified=pv.status===200&&pv.body&&pv.body.persisted===false&&pv.body.read_only===true&&(await ecoStable(H,p))===before;}
    }
    const ck=k=>{const e=H.store().entries[L+'.'+p.key+'.'+k];return Boolean(e&&e.proof&&e.proof.fields&&e.proof.fields.verified===true);};
    if(pg.simulationReadOnly==null&&ck('ECO_SIMULATION'))pg.simulationReadOnly=true;
    if(pg.revisionPreviewVerified==null&&ck('ECO_REVISION_PREVIEW'))pg.revisionPreviewVerified=true;
    return {journey:j.body,pg};
   };
   let ev=await judgeAll();
   let polForm=null,stepForm=null;
   const policyStep=mk(H,p,L,'ECO_POLICY','P16_'+p.key+'_ECO_POLICY'+(H.rs?'_R'+H.rs:''),'approbation de la politique economique du marche','Le responsable marche approuve une version de politique reprenant les validations ECO.02 a ECO.07 ; elle n\'est jamais antidatee.','POST decision-policy (formulaire natif de la vue d\'ensemble, pricing.policy.set)',{shot:true,
    reconcile:async()=>{const pg=await ecoPg(H,p);return pg.policy&&pg.policy.complete?{market:p.key,version:pg.policy.version,complete:true}:null;},
    prefill:ecoParams(H,p.key).ok,atelier:'Vue d\'ensemble > Revue de la politique economique > Enregistrer une nouvelle version',consequence:'Version append-only, effet immediat, jamais antidatee ; ne vaut ni ouverture du marche (ECO.09) ni ajustement (ECO.10).',
    native:{open:async()=>{const pr=ecoParams(H,p.key);polForm=await openEcoPolicyForm(H,p,pr.ok?pr.params:null);},submit:()=>H.submit(polForm,'Enregistrer la nouvelle politique',/\/decision-policy$/)},
    ui:async()=>{const pr=ecoParams(H,p.key);if(!pr.ok)throw Object.assign(new Error(pr.reason),{p16:pr.reason,blocked:true});return uiEcoPolicy(H,p,pr.params);},
    verify:async()=>{const pg=await ecoPg(H,p);H.check(pg.policy&&pg.policy.complete,'P16_ECO_POLICY_PG_INCOMPLETE');const lp=H.lastPost();if(H.guide.interactive&&lp&&/decision-policy$/.test(lp.path))H.check(lp.body&&pg.policy.version===String(lp.body.version),'P16_ECO_POLICY_POSTED_PERSISTED_MISMATCH');const j=await ecoGet(H,ep);H.check(j.body&&j.body.availability&&j.body.availability.policy_approved===true,'P16_ECO_POLICY_NOT_SEEN_BY_SERVER');return {market:p.key,version:pg.policy.version,complete:true};},pgMsg:'politique approuvee relue en PG et par le serveur'});
   // validation preparatoire d'une etape ECO.03-07 (independante de l'approbation) : ecriture native unique, fixture P16, preuve relue en PG
   const prepStep=(eco,key)=>{const prm0=ecoParams(H,p.key),params=prm0.ok?prm0.params:null,ref='P16_'+p.key+'_ECO_STEP_'+key+(H.rs?'_R'+H.rs:'');
    const read=async()=>{const pg=await ecoPg(H,p);const v=pg.validations[key];if(!v)return null;
     if(H.guide.interactive||!params)return {market:p.key,step:key,recorded_at:String(v.recorded_at)};
     return v.justification===String(params.eco_attestations[key]).trim()&&v.evidence_ref===String(params.evidence_ref).trim()?{market:p.key,step:key,recorded_at:String(v.recorded_at)}:null;};
    const st=mk(H,p,L,'ECO_STEP_VALIDATION_'+key,ref,'validation preparatoire '+eco+' ('+key+')','Le responsable marche valide cette etape sur la base des faits observes ; geste independant, il ne vaut pas approbation de la politique (ECO.08).','POST eco-validations (formulaire natif du parcours, pricing.policy.set)',{shot:true,reconcile:read,
     prefill:Boolean(params),atelier:'Vue d\'ensemble > parcours ECO > Valider '+eco,consequence:'Validation append-only horodatee ; aucun parametre economique n\'est modifie.',
     native:{open:async()=>{stepForm=await openEcoStepForm(H,p,eco,params,key);},submit:()=>H.submit(stepForm,'Valider cette étape',/\/eco-validations$/)},
     ui:()=>{if(!params)throw Object.assign(new Error(prm0.reason),{p16:prm0.reason,blocked:true});return uiEcoValidation(H,p,eco,params,key);},
     verify:async()=>{const x=await read();H.check(x,'P16_ECO_VALIDATION_PG_MISSING');const lp=H.lastPost();
      if(H.guide.interactive&&lp&&/eco-validations$/.test(lp.path)){const pg=await ecoPg(H,p),m=GD.postedMatches(lp.body,pg.validations[key],[['justification','justification'],['evidence_ref','evidence_ref']]);H.check(m.ok&&lp.body.step===key,m.reason||'P16_ECO_STEP_POSTED_MISMATCH');}
      return x;},pgMsg:'validation preparatoire relue en PG (corps poste = ligne persistee)'});
    st.id=L+'.'+p.key+'.ECO_STEP_VALIDATION_'+key;return st;};
   const ctl=async eco=>{
    const v=ECO.judge(eco,{journey:ev.journey,pg:ev.pg}),ref='P16_'+p.key+'_'+eco+(H.rs?'_R'+H.rs:''),id=L+'.'+p.key+'.'+eco,cp=H.store().entries[id];
    if(v.state!=='PASS')return emit(p,eco,v.state,{reason:v.reason,detail:v.detail});
    const proof={eco,detail:v.detail||null},h=H.sha(proof);
    if(cp&&H.cpValid(cp,ref,H.sha(cp.proof.fields)))return emit(p,eco,'ACQUIS',{detail:v.detail,checkpoint:'EXISTANT_VALIDE'});
    H.store().entries[id]=H.mkCp(id,ref,'GET eco-journey + lecture PG politique et validations',proof,h);H.saveStore();
    return emit(p,eco,'PASS',{detail:v.detail,checkpoint:'ENREGISTRE'});
   };
   await ctl('ECO.01');await ctl('ECO.02');
   // ECO.03-07 : preuves preparatoires d'abord (avant et independamment de l'approbation)
   const owners=H.env.KOMERCE_P16_ECO_OWNERS==='1'||Boolean(H.env.KOMERCE_P16_ECO_OWNERS_MARKETS);
   if(authorized&&!owners&&H.MODE!=='readback'){
    const pr=ecoParams(H,p.key);
    if(!pr.ok&&!H.guide.interactive)emit(p,'ECO_STEP_VALIDATION','BLOCKED',{reason:pr.reason});
    else for(let i=0;i<EKEYS.length;i++){
     const key=EKEYS[i],eco=EIDS[i];
     if(ev.pg.validations[key]&&ev.journey.steps.find(s=>s.id===eco).status==='DONE')continue;
     if(!ev.pg.validationsTable){emit(p,'ECO_STEP_VALIDATION','BLOCKED',{reason:'P16_ECO_MIGRATION_507_ABSENT'});break;}
     if(key==='charges'&&ev.pg.budgetedPosts===0){emit(p,eco,'RESERVE',{reason:'P16_ECO_CHARGES_NO_OBSERVED_BUDGET'});continue;}
     if(!ev.pg.validations[key]){await step(H,prepStep(eco,key));ev=await judgeAll();}
    }
   }
   // ecriture native : uniquement mode autorise, objet absent, fixture P16 ; sinon etat explicite (la reserve n'est jamais levee artificiellement)
   const existing=await policyStep.reconcile();
   if(owners&&!existing)emit(p,'ECO_POLICY','NOT_EXECUTED',{reason:'OWNER_ONLY_RUN'});
   else if(!existing&&!authorized&&H.MODE!=='readback')emit(p,'ECO_POLICY','NOT_EXECUTED',{reason:'P16_ECO_WRITE_NOT_AUTHORIZED'});
   else if(!existing&&authorized&&!H.guide.interactive&&!ecoParams(H,p.key).ok)emit(p,'ECO_POLICY','BLOCKED',{reason:ecoParams(H,p.key).reason});
   else if(!existing&&H.MODE==='readback')emit(p,'ECO_POLICY','NOT_EXECUTED',{reason:'READBACK_NO_WRITE'});
   else{await step(H,policyStep);ev=await judgeAll();}
   // ECO.07 / ECO.11 natifs : simulation et previsualisation sans persistance, prouvees par PG stable avant/apres (READ_ONLY dans la liste blanche)
   if(H.guide.interactive&&authorized&&H.MODE!=='readback'){
    const nat=(kind,title,metier,contract,native)=>{const id=L+'.'+p.key+'.'+kind,st=mk(H,p,L,kind,'P16_'+p.key+'_'+kind+(H.rs?'_R'+H.rs:''),title,metier,contract,{shot:true,atelier:native.atelier,consequence:'Aucune ecriture : le serveur repond persisted=false et PG doit rester identique.',
     reconcile:async()=>{const e=H.store().entries[id];return e&&e.proof&&e.proof.fields&&e.proof.fields.verified?e.proof.fields:null;},native:{open:native.open,submit:native.submit},
     verify:async()=>{const r=native.last();H.check(r&&r.persisted===false,'P16_ECO_PREVIEW_PERSISTED_NOT_FALSE');return {verified:true,persisted:false,market:p.key};},pgMsg:'previsualisation sans persistance : reponse persisted=false, PG inchange'});st.id=id;return st;};
    let lastResp=null;const capture=async(re)=>{const r=await H.page().waitForResponse(x=>x.request().method()==='POST'&&re.test(new URL(x.url()).pathname),{timeout:600000});let b=null;try{b=await r.json();}catch{}lastResp=r.status()===200?(b&&b.result?b.result:b):null;return {status:r.status()};};
    const pj=(await ecoGet(H,ep)).body;
    if(pj&&pj.availability&&pj.availability.policy_approved){
     await step(H,nat('ECO_SIMULATION','simulation tarifaire non persistante (ECO.07)','Le responsable simule l\'effet d\'un scenario de son choix ; rien n\'est enregistre.','POST simulate-impact (lecture seule du moteur)',{atelier:'Rentabilite / simulation tarifaire du produit de votre choix',open:async()=>{await H.ensureBrowser();H.cur.market=p.market;await H.cockpit(p,true);},submit:()=>capture(/\/simulate-impact$/),last:()=>lastResp}));
     let pf=null;
     await step(H,nat('ECO_REVISION_PREVIEW','previsualisation de revision de politique (ECO.11)','Le responsable previsualise l\'impact d\'une revision ciblee avant tout enregistrement.','POST decision-policy/preview (persisted=false)',{atelier:'Vue d\'ensemble > Revue de la politique > Voir l\'impact avant validation',open:async()=>{pf=await openEcoPolicyForm(H,p,null);},submit:async()=>{const [r]=await Promise.all([capture(/\/decision-policy\/preview$/),pf.locator('[data-pricing-action=preview-decision-policy]').click()]);return r;},last:()=>lastResp}));
     ev=await judgeAll();
    }
   }
   for(const eco of ECO.IDS.slice(2))await ctl(eco);
  }catch(e){const r=H.reasonOf(e);emit(p,'PRECONDITION',e.blocked||/^P16_(NO_|PREREQ|ACTOR|COCKPIT)/.test(r)?'BLOCKED':'FAIL',{reason:r});}
  finally{await H.switchActor(null);}
  if(p.key==='KM'&&ECO.firstMissing(H.store().entries,'KM')!==null)kmStopped=true;
 }
 // Groupe : perimetre propre (lecture centrale), consolidation des seules lignes marches deja jugees
 const g=H.PERIMS.find(x=>x.market===null);
 if(g){
  try{
   const r=await ecoGet(H,pre(g)+'/cost-centers?periodStart=2026-12-01');
   const gv=ECO.groupVerdict(marketRows);
   if(r.status!==200)emit(g,'CONSOLIDATION','BLOCKED',{reason:'P16_ECO_GROUP_READ_'+r.status});else emit(g,'CONSOLIDATION',gv.state,{reason:gv.reason,detail:gv.detail});
  }catch(e){emit(g,'CONSOLIDATION','FAIL',{reason:H.reasonOf(e)});}
 }
}

// ===================== P16.4-ERGO =====================
// Qualification ergonomique Chromium visible 1440/390 : ouverture effective des formulaires economiques, mesures DOM (hauteur des champs,
// scrollWidth <= clientWidth), captures. Zero ecriture metier : reseau en lecture seule (cur.readOnly) + snapshot PG avant/apres identique.
const MEASURE=()=>{
 const vis=e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return r.width>0&&r.height>0&&c.visibility!=='hidden'&&c.display!=='none';};
 const forms=[...document.querySelectorAll('form')].filter(vis).map(f=>{
  const sum=f.closest('details')&&f.closest('details').querySelector(':scope > summary'),h=f.querySelector('h4,legend');
  return {cat:f.dataset.ecoCategory||'',sig:[...f.querySelectorAll('[name]')].map(i=>i.name).filter(Boolean).join(','),title:((sum&&sum.textContent)||(h&&h.textContent)||'').trim().slice(0,90),text:(f.innerText||'').replace(/\s+/g,' ').slice(0,240),
   scrollW:f.scrollWidth,clientW:f.clientWidth,
   fields:[...f.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]),select,textarea,button')].filter(vis).map(e=>({n:(e.name||e.textContent||e.tagName).trim().slice(0,40),t:e.tagName.toLowerCase(),h:Math.round(e.getBoundingClientRect().height*10)/10}))};});
 return {doc:{sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth},forms};
};
async function ergoExpand(F){
 // ouverture effective : clic natif sur chaque resume visible ferme, plusieurs passes (les sous-sections se montent a l'ouverture)
 for(let i=0;i<4;i++){
  const n=await F.evaluate(()=>{let c=0;document.querySelectorAll('details:not([open]) > summary').forEach(s=>{const r=s.getBoundingClientRect();if(r.width>0&&r.height>0){s.click();c++;}});return c;});
  if(!n)break;await new Promise(r=>setTimeout(r,700));
 }
}
/** Ateliers natifs profonds : centre consulte -> chaque famille -> premier poste (budget, engagement, charge constatee). Chaque etape est une phase mesuree. */
async function ergoPhases(F){
 const nap=ms=>new Promise(r=>setTimeout(r,ms));
 const phases=[{name:'liste',prep:async()=>{const back=F.locator('.kmc-v7-heading button',{hasText:'Tous les centres'});if(await back.count())await back.first().click();await nap(500);}}];
 const card=F.locator('article.kmc-v7-center-card button',{hasText:/^Consulter/}).first();
 if(!(await card.count()))return phases;
 phases.push({name:'centre',prep:async()=>{const c=F.locator('article.kmc-v7-center-card button',{hasText:/^Consulter/}).first();if(await c.count())await c.click();await nap(700);}});
 for(let i=0;i<3;i++)phases.push({name:'famille'+(i+1)+'-poste',prep:async()=>{
  if(!(await F.locator('.kmc-v7-heading button',{hasText:'Tous les centres'}).count())){const c=F.locator('article.kmc-v7-center-card button',{hasText:/^Consulter/}).first();if(await c.count())await c.click();await nap(700);}
  const fams=F.locator('button.kmc-v7-family');if(await fams.count()<=i)return false;await fams.nth(i).click().catch(()=>{});await nap(500);
  const post=F.locator('button.kmc-v7-post-button').first();if(await post.count()){await post.click().catch(()=>{});await nap(600);}}});
 return phases;
}
async function run4Ergo(H){
 const L='P16.4-ERGO',sha=String(H.env.KOMERCE_P16_CANDIDATE_SHA||'').slice(0,12)||'NOSHA';
 const markets=ECO.order(H.PERIMS.filter(p=>p.market&&H.sel(p)).map(p=>p.key)).map(k=>H.PERIMS.find(p=>p.key===k));
 for(const p of markets){
  const id=L+'.'+p.key+'.ERGO_FORMS',ref='P16_'+p.key+'_ERGO_'+sha,cp=H.store().entries[id];
  const emit=(state,x={})=>{const r={id,lot:L,perim:p.key,kind:'ERGO_FORMS',state,...x};H.report.rows.push(r);H.log(state==='PASS'||state==='ACQUIS'?'PASS PG':state,id+(x.reason?' — '+x.reason:''));return r;};
  if(!H.selects(H.ONLY,id)){emit('NOT_EXECUTED',{reason:'NOT_SELECTED_FOR_TARGETED_REPLAY'});continue;}
  if(H.MODE==='resume'&&cp&&H.cpValid(cp,ref,H.sha(cp.proof.fields))){emit('ACQUIS',{checkpoint:'EXISTANT_VALIDE',detail:{candidate:sha}});continue;}
  H.log('RUNNING',id+' — qualification ergonomique Chromium 1440/390 (lecture seule, candidat '+sha+')');
  try{
   await H.switchActor(RR.operatorEmail(p.market));await H.ensureBrowser();H.cur.market=p.market;H.cur.readOnly=true;
   const before=await H.snapshot(),blocked0=H.report.networkBlocked.length,measures=[];let tabsSeen=null;
   for(const vp of ECO.ERGO_VIEWPORTS){
    await H.page().setViewportSize({width:vp.width,height:vp.height});
    const F0=await H.cockpit(p,true);
    const names=await F0.locator('nav.kmc-v13-nav button').allInnerTexts();
    tabsSeen=names.length;
    for(let i=0;i<names.length;i++){
     const tab=String(names[i]).split('\n')[0].trim();
     const open=async()=>{const F=await H.cockpit(p,false);await F.locator('nav.kmc-v13-nav button').nth(i).click();await new Promise(r=>setTimeout(r,900));return F;};
     let F=await open();
     const phases=/Centres/.test(names[i])?await ergoPhases(F):[{name:'onglet',prep:async()=>{}}];
     for(const ph of phases){
      // checkpoint par resolution / onglet / phase : seul ce qui a echoue (ou change de candidat) est rejoue
      const sid=id+'.'+vp.name+'.'+(i+1)+'.'+ph.name,scp=H.store().entries[sid];
      if(H.MODE==='resume'&&scp&&H.cpValid(scp,ref,H.sha(scp.proof.fields))&&scp.proof.fields.measure){measures.push(scp.proof.fields.measure);H.log('ACQUIS','ERGO '+sid+' relu (checkpoint candidat '+sha+')');continue;}
      F=await open();
      if(await ph.prep()===false)continue;
      await ergoExpand(F);
      const m=await F.evaluate(MEASURE),one={viewport:vp.name,tab,phase:ph.name,...m};
      measures.push(one);
      const sub=ECO.ergoEvaluate([one]);
      if(!(sub.violations&&sub.violations.length)){const pr={ergo:true,candidate:sha,measure:one};H.store().entries[sid]=H.mkCp(sid,ref,'mesure DOM '+vp.name+' '+tab+' '+ph.name+', zero ecriture',pr,H.sha(pr));H.saveStore();}
      (H.report.ergoMatrix=H.report.ergoMatrix||[]).push(...m.forms.map(f=>({viewport:vp.name,tab,phase:ph.name,form:f.title||f.sig,cat:f.cat,fields:f.fields.length,minH:Math.min(...f.fields.map(x=>x.h),Infinity),overflow:f.scrollW>f.clientW+1})));
      await H.page().screenshot({path:path.join(H.dir(),'P16.4-ERGO.'+p.key+'.'+vp.name+'.'+String(i+1)+'.'+ph.name+'.png'),animations:'disabled',fullPage:false}).catch(()=>{});
      H.log('VERT','ERGO '+p.key+' '+vp.name+' onglet '+(i+1)+'/'+names.length+' « '+tab+' »/'+ph.name+' : '+m.forms.length+' formulaire(s) ouvert(s) et mesure(s)');
     }
    }
   }
   const after=await H.snapshot(),wrote=Object.keys(after).filter(t=>JSON.stringify(after[t])!==JSON.stringify(before[t]));
   const writes=H.report.networkBlocked.slice(blocked0).filter(x=>x.method!=='GET'&&x.method!=='HEAD');
   if(wrote.length||writes.length){emit('FAIL',{reason:'P16_ERGO_BUSINESS_WRITE_DETECTED',detail:{tables:wrote,blockedWrites:writes.length}});continue;}
   if(tabsSeen!==6){emit('RESERVE',{reason:'P16_ERGO_TABS_NOT_SIX',detail:{tabs:tabsSeen}});continue;}
   const v=ECO.ergoEvaluate(measures);
   const detail={candidate:sha,forms:v.forms,fields:v.fields,missing:v.missing,violations:(v.violations||[]).slice(0,40),viewports:ECO.ERGO_VIEWPORTS.map(x=>x.width)};
   if(v.state==='PASS'){const proof={ergo:true,candidate:sha,forms:v.forms,fields:v.fields};H.store().entries[id]=H.mkCp(id,ref,'mesures DOM Chromium 1440/390, zero ecriture',proof,H.sha(proof));H.saveStore();emit('PASS',{detail,checkpoint:'ENREGISTRE'});}
   else emit(v.state,{reason:v.reason,detail});
  }catch(e){const r=H.reasonOf(e);emit(e.blocked?'BLOCKED':'FAIL',{reason:r});await H.failShot(id);}
  finally{H.cur.readOnly=false;try{await H.page()?.setViewportSize({width:1440,height:900});}catch{}await H.switchActor(null);}
 }
}

// ===================== P16.4-LOC =====================
// Offre locale LOC.01-12 : relecture PG strictement en lecture seule (aucune ecriture, aucun rejeu), KM pilote puis CM/CG, checkpoint par controle.
// Chaque sonde indisponible ou vide = RESERVE explicite ; rien n'est certifie sans fait observe.
const LOC=require('../orchestrator/loc.cjs');
const LOCQ={
 providers:"SELECT count(*)::int AS n FROM providers WHERE market_id=$1",
 physicalOffers:"SELECT count(*)::int AS n FROM physical_offers WHERE market_id=$1",
 stockRows:"SELECT count(*)::int AS n FROM local_stock WHERE market_id=$1",
 stockProductsActive:"SELECT count(DISTINCT ls.product_id)::int AS n FROM local_stock ls JOIN products p ON p.id=ls.product_id WHERE ls.market_id=$1 AND p.is_active",
 stockAvailable:"SELECT count(*)::int AS n FROM local_stock WHERE market_id=$1 AND qty_physical>0",
 economicLots:"SELECT count(*)::int AS n FROM local_stock_economic_lots WHERE market_id=$1",
 priceDrafts:"SELECT count(*)::int AS n FROM product_market_price_drafts WHERE market_id=$1",
 priceDraftsWrongCurrency:"SELECT count(*)::int AS n FROM product_market_price_drafts d JOIN markets m ON m.id=d.market_id WHERE d.market_id=$1 AND d.currency<>m.currency",
 priceApproved:"SELECT count(*)::int AS n FROM product_market_price_drafts WHERE market_id=$1 AND status<>'DRAFT_PENDING_GATE'",
 exposed:"SELECT ((SELECT count(*) FROM local_stock WHERE market_id=$1 AND commercial_exposure='ENABLED')+(SELECT count(*) FROM physical_offers WHERE market_id=$1 AND commercial_exposure='ENABLED'))::int AS n",
 localOrderItems:"SELECT count(*)::int AS n FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.market_id=$1 AND oi.fulfillment_source='LOCAL_STOCK'",
 importOrderItems:"SELECT count(*)::int AS n FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.market_id=$1 AND oi.fulfillment_source='IMPORT'",
 nullOrigin:"SELECT count(*)::int AS n FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.market_id=$1 AND oi.fulfillment_source IS NULL AND EXISTS (SELECT 1 FROM local_stock_allocations a WHERE a.order_id=o.id)",
 allocConsumed:"SELECT count(*)::int AS n FROM local_stock_allocations a JOIN local_stock ls ON ls.id=a.local_stock_id WHERE ls.market_id=$1 AND a.consumed_at IS NOT NULL",
 allocDoubleState:"SELECT count(*)::int AS n FROM local_stock_allocations a JOIN local_stock ls ON ls.id=a.local_stock_id WHERE ls.market_id=$1 AND a.consumed_at IS NOT NULL AND a.released_at IS NOT NULL",
 auditHidden:"SELECT count(*)::int AS n FROM market_delegation_audit WHERE market_id=$1 AND action IN ('LOCAL_STOCK_HIDDEN','LOCAL_PHYSICAL_OFFER_HIDDEN')",
 auditExposed:"SELECT count(*)::int AS n FROM market_delegation_audit WHERE market_id=$1 AND action IN ('LOCAL_STOCK_EXPOSED','LOCAL_PHYSICAL_OFFER_EXPOSED')"
};
Object.assign(LOCQ,{
 unqualifiedExposed:"SELECT count(*)::int AS n FROM physical_offers po JOIN providers pr ON pr.id=po.provider_id WHERE po.market_id=$1 AND po.commercial_exposure='ENABLED' AND pr.status<>'active'",
 importLeak:"SELECT count(*)::int AS n FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.market_id=$1 AND oi.fulfillment_source='LOCAL_STOCK' AND EXISTS (SELECT 1 FROM purchase_lines pl WHERE pl.order_item_id=oi.id)",
 customsLeak:"SELECT count(*)::int AS n FROM orders o WHERE o.market_id=$1 AND EXISTS (SELECT 1 FROM order_items x WHERE x.order_id=o.id AND x.fulfillment_source='LOCAL_STOCK') AND NOT EXISTS (SELECT 1 FROM order_items y WHERE y.order_id=o.id AND y.fulfillment_source IS DISTINCT FROM 'LOCAL_STOCK') AND EXISTS (SELECT 1 FROM parcels pa JOIN customs_shipment_parcels cp ON cp.parcel_id=pa.id WHERE pa.order_id=o.id)",
 doubleCount:"SELECT count(*)::int AS n FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.market_id=$1 AND oi.fulfillment_source='LOCAL_STOCK' AND EXISTS (SELECT 1 FROM local_stock_economic_lot_lines l WHERE l.order_item_id=oi.id) AND EXISTS (SELECT 1 FROM purchase_lines pl WHERE pl.order_item_id=oi.id)",
 decrementExcess:"SELECT count(*)::int AS n FROM (SELECT a.order_id,ls.product_id,sum(a.quantity) FILTER (WHERE a.consumed_at IS NOT NULL AND a.restored_at IS NULL) AS consumed FROM local_stock_allocations a JOIN local_stock ls ON ls.id=a.local_stock_id WHERE ls.market_id=$1 GROUP BY 1,2) c JOIN (SELECT order_id,product_id,sum(quantity) AS q FROM order_items WHERE fulfillment_source='LOCAL_STOCK' GROUP BY 1,2) i ON i.order_id=c.order_id AND i.product_id=c.product_id WHERE c.consumed>i.q",
 allocReleased:"SELECT count(*)::int AS n FROM local_stock_allocations a JOIN local_stock ls ON ls.id=a.local_stock_id WHERE ls.market_id=$1 AND a.released_at IS NOT NULL",
 providersActive:"SELECT count(*)::int AS n FROM providers WHERE market_id=$1 AND status='active'",
 offersCrossMarketProvider:"SELECT count(*)::int AS n FROM physical_offers po JOIN providers pr ON pr.id=po.provider_id WHERE po.market_id=$1 AND pr.market_id<>po.market_id",
 physicalOffersLinked:"SELECT count(*)::int AS n FROM physical_offers WHERE market_id=$1 AND product_id IS NOT NULL",
 localPaidOrders:"SELECT count(*)::int AS n FROM orders o WHERE o.market_id=$1 AND o.payment_status='paid' AND EXISTS (SELECT 1 FROM order_items x WHERE x.order_id=o.id AND x.fulfillment_source='LOCAL_STOCK')",
 localCollected:"SELECT count(*)::int AS n FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.market_id=$1 AND oi.fulfillment_source='LOCAL_STOCK' AND COALESCE(oi.qty_collected,0)>0",
 localTransportLeak:"SELECT count(*)::int AS n FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.market_id=$1 AND oi.fulfillment_source='LOCAL_STOCK' AND oi.requested_transport_rail IS NOT NULL",
 localRefundCases:"SELECT count(*)::int AS n FROM refunds r JOIN orders o ON o.id=r.order_id WHERE o.market_id=$1 AND EXISTS (SELECT 1 FROM order_items x WHERE x.order_id=o.id AND x.fulfillment_source='LOCAL_STOCK')",
 refundExcess:"SELECT count(*)::int AS n FROM (SELECT o.id FROM orders o JOIN refunds r ON r.order_id=o.id WHERE o.market_id=$1 AND EXISTS (SELECT 1 FROM order_items x WHERE x.order_id=o.id AND x.fulfillment_source='LOCAL_STOCK') GROUP BY o.id,o.total_kmf HAVING sum(r.amount_kmf)>o.total_kmf) t",
 restoreExcess:"SELECT count(*)::int AS n FROM local_stock_allocations a JOIN local_stock ls ON ls.id=a.local_stock_id WHERE ls.market_id=$1 AND a.restored_at IS NOT NULL AND EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id=a.order_id AND oi.fulfillment_source='LOCAL_STOCK' AND COALESCE(oi.qty_collected,0)>0)"
});
async function locFacts(H,p){
 const mid=await H.marketId(p.market),probe={},errors={};
 for(const [k,sql] of Object.entries(LOCQ)){
  try{probe[k]=(await H.db.query(sql,[mid])).rows[0].n;}catch(e){errors[k]=String(e&&e.code||'ERR');probe[k]=null;}
 }
 return {probe,errors};
}
const LOCAPI=(p,x)=>'/api/markets/'+p.market+'/local-stock'+(x||'');
/** Native gestures through the V44 "Offre locale" panel (UI + HTTP + PG proof, checkpoint, resume). Writes: -AuthorizeLocWrite only, owner-provided parameters, P16 market only. */
function locParams(H,market){
 if(H.guide.interactive&&!ecoFile(H))return {ok:true,params:{}};
 const file=ecoFile(H),x=file&&file[market]&&file[market].loc;
 if(file===false)return {ok:false,reason:'P16_ECO_POLICY_FILE_UNREADABLE'};
 if(!x||typeof x!=='object')return H.guide.interactive?{ok:true,params:{}}:{ok:false,reason:'P16_LOC_PARAMETERS_NOT_PROVIDED'};
 if(H.guide.interactive&&Object.keys(x).length===0)return {ok:true,params:x};
 for(const k of ['product_id','relais_name','qty_received','proof_ref'])if(x[k]==null||String(x[k]).trim()==='')return {ok:false,reason:'P16_LOC_PARAMETER_MISSING_'+k};
 if(!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(x.product_id))||!Number.isInteger(Number(x.qty_received))||Number(x.qty_received)<1)return {ok:false,reason:'P16_LOC_PARAMETER_INVALID'};
 return {ok:true,params:x};
}
/** Mode automatique guide (-LocAuto) : selection d'un produit/SKU exact, d'un prestataire qualifie (status active) et d'un relais actif EXISTANTS du marche ;
 *  donnees fictives de recette tracees (prefixe RECETTE-FICTIF). Reprise : le produit correle (checkpoint) est toujours reutilise, jamais re-choisi.
 *  Aucune donnee metier inventee : prix = prix catalogue du produit dans la devise du marche (KM, KMF) ; absence d'element = BLOCKED explicite. */
async function autoLocParams(H,p,mid){
 const q=async(sql,a)=>(await H.db.query(sql,a)).rows;
 const cur=(await q('SELECT currency FROM markets WHERE id=$1',[mid]))[0];
 if(!cur||cur.currency!=='KMF')return {ok:false,reason:'P16_LOC_AUTO_KMF_MARKET_ONLY'};
 const prov=(await q("SELECT id,name FROM providers WHERE market_id=$1 AND status='active' ORDER BY created_at,name LIMIT 1",[mid]))[0];
 if(!prov)return {ok:false,reason:'P16_LOC_AUTO_NO_QUALIFIED_PROVIDER'};
 const rel=(await q('SELECT name FROM relais WHERE market_id=$1 AND is_active ORDER BY created_at,name LIMIT 1',[mid]))[0];
 if(!rel)return {ok:false,reason:'P16_LOC_AUTO_NO_ACTIVE_RELAIS'};
 const c=H.corr(p.key);const SEL="SELECT p.id,p.product_ref,p.price_kmf::text AS price,(SELECT s.id FROM product_skus s WHERE s.product_id=p.id AND s.is_active ORDER BY s.created_at,s.id LIMIT 1) AS sku_id FROM products p";
 const prod=c.product_id?(await q(SEL+' WHERE p.id=$1',[c.product_id]))[0]
  :(await q(SEL+" WHERE p.is_active AND p.price_kmf>0 AND NOT EXISTS (SELECT 1 FROM local_stock ls WHERE ls.market_id=$1 AND ls.product_id=p.id) AND NOT EXISTS (SELECT 1 FROM physical_offers po WHERE po.market_id=$1 AND po.product_id=p.id) ORDER BY (EXISTS (SELECT 1 FROM product_skus s WHERE s.product_id=p.id AND s.is_active)) DESC,p.product_ref LIMIT 1",[mid]))[0];/* SKU exact si le produit en a, sinon produit seul (exact par construction) */
 if(!prod)return {ok:false,reason:'P16_LOC_AUTO_NO_ELIGIBLE_PRODUCT'};
 const tag='RECETTE-FICTIF-'+p.key+'-LOC-'+String(prod.product_ref).replace(/[^A-Za-z0-9]+/g,'-').slice(0,40);
 const params={product_id:String(prod.id),sku_id:prod.sku_id?String(prod.sku_id):undefined,relais_name:rel.name,qty_received:2,proof_ref:tag+'-RCPT',
  physical_offer:{provider_name:prov.name,title:'RECETTE-FICTIF '+p.key+' offre locale '+prod.product_ref},
  price:{amount:Number(prod.price),reason:'RECETTE-FICTIF prix local aligne sur le prix catalogue du produit ('+prod.product_ref+')'}};
 H.log('AUTO','LOC '+p.key+' : produit '+prod.product_ref+(prod.sku_id?' / SKU '+String(prod.sku_id).slice(0,8):'')+' | prestataire qualifie "'+prov.name+'" | relais "'+rel.name+'" | prix '+params.price.amount+' KMF (catalogue) | reception 2 | preuve '+params.proof_ref);
 return {ok:true,params,auto:true};
}
function locExtra(x){
 const po=x.physical_offer,pr=x.price;
 return {
  physicalOffer:po&&po.provider_name&&po.title&&String(po.title).trim().length>=3?po:null,
  price:pr&&Number(pr.amount)>0&&pr.reason&&String(pr.reason).trim().length>=5?pr:null
 };
}
/** Le responsable cherche le produit par sa référence, puis choisit produit et SKU dans les listes. */
async function locPick(H,form,x){
 const ref=(await H.db.query('SELECT product_ref FROM products WHERE id=$1',[x.product_id])).rows[0]?.product_ref;if(!ref)throw Error('P16_LOC_PRODUCT_UNKNOWN');
 await form.locator('[name=product_search]').fill(String(ref));await form.locator('[name=product_id] option[value="'+x.product_id+'"]').waitFor({state:'attached',timeout:15000});
 await form.locator('[name=product_id]').selectOption(String(x.product_id));if(x.sku_id)await form.locator('[name=sku_id]').selectOption(String(x.sku_id));
}
async function locOpenPanel(H,p){
 await H.ensureBrowser();H.cur.market=p.market;
 const F=await H.cockpit(p,true);
 await F.locator('nav.kmc-v13-nav button',{hasText:/Vue/}).first().click();
 const panel=F.locator('[data-local-offer]').first();await panel.waitFor({timeout:20000});
 await panel.locator('[data-local-offer-row],[data-local-offer-receipt]').first().waitFor({timeout:20000,state:'attached'});
 // Les formulaires s'ouvrent à la demande : même geste que la personne.
 for(const label of ['Déclarer une réception','Créer une offre']){const open=panel.getByRole('button',{name:label,exact:true});if(await open.count())await open.first().click();}
 return panel;
}
async function locAudit(H,mid,actions,pid){
 return (await H.db.query("SELECT action,occurred_at,payload_after FROM market_delegation_audit WHERE market_id=$1 AND action = ANY($2) AND (payload_after->>'product_id')=$3 ORDER BY occurred_at DESC",[mid,actions,pid])).rows;
}
async function findLotForm(H){
 for(const fr of H.page().frames()){const f=fr.locator('form[data-eco-category=CIRCUIT_LOCAL]');try{await f.first().waitFor({state:'visible',timeout:1500});return f.first();}catch{}}
 throw Object.assign(new Error('P16_LOC_LOT_FORM_ABSENT'),{p16:'P16_LOC_LOT_FORM_ABSENT',blocked:true});
}
/** Chaine correlee UNE offre / UNE commande relue en PG (jamais un agregat de marche). */
async function locChain(H,p,mid){
 const c=H.corr(p.key),out={offerId:c.offer_id||null,orderId:c.order_id||null};
 if(!c.offer_id)return out;
 const off=(await H.db.query('SELECT id,product_id FROM physical_offers WHERE id=$1 AND market_id=$2',[c.offer_id,mid])).rows[0];
 if(!off){out.offerId=null;return out;}
 if(c.receipt_id){const l=(await H.db.query('SELECT receipt_id FROM local_stock_economic_lots WHERE receipt_id=$1 AND market_id=$2',[c.receipt_id,mid])).rows[0];out.lot=l?String(l.receipt_id):null;const leak=(await H.db.query("SELECT count(*) FILTER (WHERE EXISTS(SELECT 1 FROM purchase_lines pl WHERE pl.order_item_id=i.id) OR EXISTS(SELECT 1 FROM purchase_orders po WHERE po.order_id=o.id))::int AS import, count(*) FILTER (WHERE EXISTS(SELECT 1 FROM parcels p JOIN customs_shipment_parcels cp ON cp.parcel_id=p.id WHERE p.order_id=o.id))::int AS customs, count(*) FILTER (WHERE EXISTS(SELECT 1 FROM hub_purchase_allocations a WHERE a.order_item_id=i.id) OR i.requested_transport_rail IS NOT NULL OR EXISTS(SELECT 1 FROM international_shipment_relay_receipts r WHERE r.order_item_id=i.id))::int AS hub FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.market_id=$1 AND i.product_id=$2 AND i.fulfillment_source='LOCAL_STOCK'",[mid,off.product_id])).rows[0];out.importLeak=Number(leak.import)>0;out.customsLeak=Number(leak.customs)>0;out.hubLeak=Number(leak.hub)>0;}
 if(c.order_id){
  const it=(await H.db.query("SELECT oi.id,oi.quantity,oi.fulfillment_source,COALESCE(oi.qty_collected,0)::int AS collected,o.payment_status,o.total_kmf::text AS total FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.id=$1 AND o.market_id=$2 AND oi.product_id=$3",[c.order_id,mid,off.product_id])).rows[0];
  out.orderOfferProductMatch=Boolean(it);
  if(it){
   Object.assign(out,{qty:Number(it.quantity),source:it.fulfillment_source,paid:it.payment_status==='paid',collected:Number(it.collected)});
   const al=(await H.db.query("SELECT COALESCE(sum(a.quantity) FILTER (WHERE a.consumed_at IS NULL AND a.released_at IS NULL),0)::int AS active,COALESCE(sum(a.quantity) FILTER (WHERE a.consumed_at IS NOT NULL AND a.restored_at IS NULL),0)::int AS consumed,COALESCE(sum(a.quantity) FILTER (WHERE a.released_at IS NOT NULL),0)::int AS released,COALESCE(sum(a.quantity) FILTER (WHERE a.restored_at IS NOT NULL),0)::int AS restored FROM local_stock_allocations a JOIN local_stock ls ON ls.id=a.local_stock_id WHERE a.order_id=$1 AND ls.market_id=$2",[c.order_id,mid])).rows[0];
   out.alloc=al;
   // mouvements de stock correles a CETTE commande et CETTE offre (une ligne d'allocation = un mouvement) : decrement unique, restitution bornee
   const mv=(await H.db.query("SELECT a.id,a.quantity,(a.consumed_at IS NOT NULL) AS dec,(a.restored_at IS NOT NULL) AS res FROM local_stock_allocations a JOIN local_stock ls ON ls.id=a.local_stock_id WHERE a.order_id=$1 AND ls.market_id=$2 AND ls.product_id=$3",[c.order_id,mid,off.product_id])).rows;
   out.movements=mv.flatMap(r=>[...(r.dec?[{orderId:c.order_id,offerId:c.offer_id,kind:'DECREMENT',qty:Number(r.quantity),key:String(r.id)}]:[]),...(r.res?[{orderId:c.order_id,offerId:c.offer_id,kind:'RESTORE',qty:Number(r.quantity),key:'R'+r.id}]:[])]);
   out.cancelled=Boolean(c.cancelled);
   const rf=(await H.db.query("SELECT count(*)::int AS count,COALESCE(sum(amount_kmf),0)::text AS sum FROM refunds WHERE order_id=$1",[c.order_id])).rows[0];
   out.refunds={count:rf.count,sum:rf.sum,total:it.total};
   const s0=(await H.db.query('SELECT qty_physical FROM local_stock WHERE market_id=$1 AND product_id=$2',[mid,off.product_id])).rows[0];
   out.stock={before:c.stock_before==null?null:Number(c.stock_before),afterPurchase:c.stock_after_purchase==null?null:Number(c.stock_after_purchase),current:s0?Number(s0.qty_physical):null};
  }
 }
 return out;
}
function locSteps(H,p,x,mid){
 const L=LOC.LOT,rs=H.rs?'_R'+H.rs:'',corr=()=>H.corr(p.key),body=()=>{const lp=H.lastPost();return (lp&&lp.body)||{};};
 // identifiants : JSON optionnel, sinon correlation propagee dans les checkpoints, sinon ce que l'operateur vient de saisir (corps poste reel)
 let pid=String(x.product_id||corr().product_id||'').toLowerCase(),proofRef=String(x.proof_ref||corr().proof_ref||'');
 const learn=()=>{const b=body();if(b.product_id)pid=String(b.product_id).toLowerCase();if(b.proof_ref)proofRef=String(b.proof_ref);};
 const hydrate=kind=>{const f=H.store().entries[L+'.'+p.key+'.'+kind]?.proof?.fields;if(f){if(f.product_id)pid=String(f.product_id).toLowerCase();if(f.proof_ref)proofRef=String(f.proof_ref);}};
 let rf=null,pfRow=null,tgl=null,pof=null;
 const stock=async()=>(await H.db.query('SELECT qty_physical,commercial_exposure FROM local_stock WHERE market_id=$1 AND product_id=$2',[mid,pid])).rows[0]||null;
 const mkStep=(kind,title,metier,contract,o)=>{const st=mk(H,p,L,kind,'P16_'+p.key+'_'+kind+rs,title,metier,contract,{shot:true,...o});st.id=L+'.'+p.key+'.'+kind;return st;};
 const receipt=mkStep('LOC_RECEIPT','reception de stock local declaree','Le responsable marche declare la reception physique d\'une offre locale (produit actif, relais du marche, justificatif) ; aucun cout d\'import.','POST local-stock/receipts (local_offer.manage, idempotent)',{
  prefill:Boolean(x.product_id),atelier:'Vue d\'ensemble > Offre locale > Declarer une reception',consequence:'Stock physique du marche +quantite ; aucune publication, aucun cout d\'import.',
  reconcile:async()=>{hydrate('LOC_RECEIPT');if(!pid||!proofRef)return null;const a=(await locAudit(H,mid,['LOCAL_STOCK_RECEIPT'],pid)).find(r=>r.payload_after&&r.payload_after.proof_ref===proofRef.trim());return a?{product_id:pid,proof_ref:proofRef,qty_after:a.payload_after.qty_after}:null;},
  native:{open:async()=>{const panel=await locOpenPanel(H,p);rf=panel.locator('form[data-local-offer-receipt]');
   if(x.product_id){await locPick(H,rf,x);await rf.locator('[name=relais_id]').selectOption({label:String(x.relais_name)});await rf.locator('[name=qty_received]').fill(String(x.qty_received));await rf.locator('[name=proof_ref]').fill(String(x.proof_ref));}},
   submit:()=>H.submit(rf,'Enregistrer la réception',/\/local-stock\/receipts$/)},
  ui:async()=>{const panel=await locOpenPanel(H,p);const f=panel.locator('form[data-local-offer-receipt]');
   await locPick(H,f,x);
   await f.locator('[name=relais_id]').selectOption({label:String(x.relais_name)});await f.locator('[name=qty_received]').fill(String(x.qty_received));await f.locator('[name=proof_ref]').fill(String(x.proof_ref));
   return H.submit(f,'Enregistrer la réception',/\/local-stock\/receipts$/);},
  verify:async()=>{learn();const a=(await locAudit(H,mid,['LOCAL_STOCK_RECEIPT'],pid)).find(r=>r.payload_after&&r.payload_after.proof_ref===proofRef.trim());H.check(a,'P16_LOC_RECEIPT_AUDIT_MISSING');const s0=await stock();const q=Number(body().qty_received||x.qty_received||1);H.check(s0&&s0.qty_physical>=q,'P16_LOC_RECEIPT_STOCK_MISSING');
   const rid=(await H.db.query("SELECT id FROM market_delegation_audit WHERE market_id=$1 AND action='LOCAL_STOCK_RECEIPT' AND payload_after->>'product_id'=$2 AND payload_after->>'proof_ref'=$3 ORDER BY occurred_at DESC LIMIT 1",[mid,pid,proofRef.trim()])).rows[0];
   H.corrSet(p.key,{product_id:pid,proof_ref:proofRef,receipt_id:rid&&rid.id,received_qty:q});return {product_id:pid,proof_ref:proofRef,qty_after:a.payload_after.qty_after};},pgMsg:'reception relue : audit + stock local (correlation produit/recu enregistree)'});
 const exactExposure=async()=>{
  const E=require('../orchestrator/loc-exposure.cjs'),c=corr();
  H.check(c.product_id===pid&&c.receipt_id&&c.offer_id,'P16_LOC_EXPOSURE_CORRELATION_MISSING');
  const r=(await H.db.query("SELECT occurred_at FROM market_delegation_audit WHERE id=$1 AND market_id=$2 AND action='LOCAL_STOCK_RECEIPT' AND payload_after->>'product_id'=$3 AND payload_after->>'proof_ref'=$4",[c.receipt_id,mid,pid,c.proof_ref])).rows;
  const approv=await approvalProof();
  H.check(r.length===1&&approv?.activation_event_id,'P16_LOC_EXPOSURE_ANCHOR_MISSING');
  const a=(await H.db.query("SELECT created_at FROM product_market_price_draft_events WHERE id=$1 AND market_id=$2 AND product_id=$3 AND action='ACTIVATE'",[approv.activation_event_id,mid,pid])).rows;
  const st=(await H.db.query("SELECT id,qty_physical,commercial_exposure,location FROM local_stock WHERE market_id=$1 AND product_id=$2",[mid,pid])).rows;
  H.check(a.length===1&&st.length===1,'P16_LOC_EXPOSURE_STOCK_OR_ACTIVATION_AMBIGUOUS');
  const ev=(await H.db.query("SELECT id,action,occurred_at,to_jsonb(a)->>'actor_user_id' AS actor_id FROM market_delegation_audit a WHERE market_id=$1 AND action IN ('LOCAL_STOCK_HIDDEN','LOCAL_STOCK_EXPOSED') AND payload_after->>'product_id'=$2",[mid,pid])).rows;
  return {rows:E.exposureHistory({receiptAt:r[0].occurred_at,activationAt:a[0].created_at,events:ev,state:st[0].commercial_exposure,actorId:approv.actor_id}),state:st[0].commercial_exposure,stockId:st[0].id};
 };
 const indexOfToggle={LOC_PUBLISH:0,LOC_SUSPEND:1,LOC_REACTIVATE:2};
 const exactToggleProof=async kind=>{const h=await exactExposure(),e=h.rows[indexOfToggle[kind]];return e?{product_id:pid,stock_id:h.stockId,event_id:e.id,occurred_at:e.occurred_at,exposure:kind==='LOC_SUSPEND'?'DISABLED':'ENABLED'}:null;};
 const toggle=(kind,label,want,doneFn)=>mkStep(kind,label,want==='ENABLED'?'Le responsable marche publie l\'offre locale dans le catalogue du marche.':'Le responsable marche suspend l\'offre locale (coupure immediate, reversible).','PUT local-stock/:product/exposure '+want,{
  reconcile:async()=>{hydrate('LOC_RECEIPT');return pid?(H.env?.KOMERCE_P16_LOC_AUTO==='1'?exactToggleProof(kind):doneFn()):null;},prefill:H.env?.KOMERCE_P16_LOC_AUTO==='1',atelier:'Vue d\'ensemble > Offre locale > ligne du produit > '+(want==='ENABLED'?'Publier / Reactiver':'Suspendre'),consequence:want==='ENABLED'?'L\'offre devient visible dans le catalogue du marche.':'Coupure immediate de l\'offre ; reversible (LOC.12).',
  native:{open:async()=>{hydrate('LOC_RECEIPT');if(H.env?.KOMERCE_P16_LOC_AUTO==='1'){const h=await exactExposure();H.check(h.rows.length===indexOfToggle[kind],'P16_LOC_EXPOSURE_PRECONDITION');}tgl=await locOpenPanel(H,p);},submit:async()=>{const row=tgl.locator('[data-local-offer-row="'+pid+'"]');const b=row.locator('[data-local-offer-toggle="'+want+'"]');await b.waitFor({timeout:15000});
   if(H.env?.KOMERCE_P16_LOC_AUTO==='1'){const E=require('../orchestrator/loc-exposure.cjs');const resp=await H.locNativeWrite({method:'PUT',pathname:LOCAPI(p,'/'+pid+'/exposure'),match:body=>E.exactExposureBody(body,want),gesture:()=>b.click()});return {status:resp.status()};}
   const [resp]=await Promise.all([H.page().waitForResponse(r=>r.request().method()==='PUT'&&r.url()===H.T.base+'/api/markets/'+p.market+'/local-stock/'+pid+'/exposure'&&r.request().postDataJSON()?.commercial_exposure===want,{timeout:30000}),b.click()]);
   H.check(resp.status()===200,'P16_HTTP_'+resp.status());return {status:resp.status()};}},
  ui:async()=>{const panel=await locOpenPanel(H,p);const row=panel.locator('[data-local-offer-row="'+pid+'"]');
   const b=row.locator('[data-local-offer-toggle="'+want+'"]');await b.waitFor({timeout:15000});
   const [resp]=await Promise.all([H.page().waitForResponse(r=>r.request().method()==='PUT'&&r.url()===H.T.base+'/api/markets/'+p.market+'/local-stock/'+pid+'/exposure'&&r.request().postDataJSON()?.commercial_exposure===want,{timeout:30000}),b.click()]);
   H.check(resp.status()===200,'P16_HTTP_'+resp.status());return {status:resp.status()};},
  verify:async()=>{if(H.env?.KOMERCE_P16_LOC_AUTO==='1'){const proof=await exactToggleProof(kind);H.check(proof,'P16_LOC_EXPOSURE_EVENT_MISSING');return proof;}const s0=await stock();H.check(s0&&s0.commercial_exposure===want,'P16_LOC_EXPOSURE_NOT_'+want);return {product_id:pid,exposure:want};},pgMsg:'exposition relue en PG'});
 const hiddenAfter=async()=>{const a=await locAudit(H,mid,['LOCAL_STOCK_HIDDEN','LOCAL_STOCK_EXPOSED'],pid);return a;};
 const publish=toggle('LOC_PUBLISH','publication de l\'offre locale','ENABLED',async()=>{const a=await hiddenAfter();return a.some(r=>r.action==='LOCAL_STOCK_EXPOSED')?{product_id:pid,published:true}:null;});
 const suspend=toggle('LOC_SUSPEND','suspension de l\'offre locale','DISABLED',async()=>{const a=await hiddenAfter();return a.some(r=>r.action==='LOCAL_STOCK_HIDDEN')?{product_id:pid,suspended:true}:null;});
 const reactivate=toggle('LOC_REACTIVATE','reactivation de l\'offre locale','ENABLED',async()=>{const a=await hiddenAfter(),h=a.find(r=>r.action==='LOCAL_STOCK_HIDDEN'),e=a.find(r=>r.action==='LOCAL_STOCK_EXPOSED');return h&&e&&new Date(e.occurred_at)>new Date(h.occurred_at)?{product_id:pid,reactivated:true}:null;});
 const ex=locExtra(x),itv=H.guide.interactive;
 const PO=ex.physicalOffer;
 const offerById=async()=>{const id=corr().offer_id;return id?(await H.db.query("SELECT po.id,po.status,po.commercial_exposure,po.product_id,po.sku_id,po.provider_id FROM physical_offers po WHERE po.id=$1 AND po.market_id=$2",[id,mid])).rows[0]||null:null;};
 const offerRow=async()=>{const byId=await offerById();if(byId)return byId;
  if(PO)return (await H.db.query("SELECT po.id,po.status,po.commercial_exposure,po.product_id,po.sku_id,po.provider_id FROM physical_offers po JOIN providers pr ON pr.id=po.provider_id WHERE po.market_id=$1 AND pr.name=$2 AND lower(btrim(po.title))=lower($3)",[mid,PO.provider_name,String(PO.title).trim()])).rows[0]||null;
  const b=body();if(b.provider_id&&b.title)return (await H.db.query("SELECT po.id,po.status,po.commercial_exposure,po.product_id,po.sku_id,po.provider_id FROM physical_offers po WHERE po.market_id=$1 AND po.provider_id=$2 AND lower(btrim(po.title))=lower($3)",[mid,b.provider_id,String(b.title).trim()])).rows[0]||null;
  return null;};
 const physicalOffer=(PO||itv)?mkStep('LOC_PHYSICAL_OFFER','creation de l\'offre physique locale','Le responsable marche cree un brouillon d\'offre physique chez un prestataire qualifie, rattache a un produit exact ; aucun stock, aucune publication.','POST local-offer/physical-offers (local_offer.manage, idempotent)',{
  prefill:Boolean(PO),atelier:'Vue d\'ensemble > Offre locale > Creer une offre physique',consequence:'Brouillon non publie, sans stock ; son identifiant devient l\'offre correlee de tout le parcours LOC.',
  reconcile:async()=>{const r=await offerRow();if(!r)return null;H.corrSet(p.key,{offer_id:String(r.id),product_id:String(r.product_id)});return {offer:r.id,status:r.status,exposure:r.commercial_exposure,product_id:r.product_id};},
  native:{open:async()=>{const panel=await locOpenPanel(H,p);pof=panel.locator('form[data-local-physical-offer-create]');await pof.waitFor({timeout:20000});
    if(PO){await pof.locator('[name=provider_id]').selectOption({label:String(PO.provider_name)});await pof.locator('[name=title]').fill(String(PO.title).trim());await locPick(H,pof,x);if(PO.zone)await pof.locator('[name=zone]').fill(String(PO.zone));}},
   submit:()=>H.submit(pof,'Créer l’offre (brouillon)',/\/local-offer\/physical-offers$/)},
  ui:async()=>{const panel=await locOpenPanel(H,p);const f=panel.locator('form[data-local-physical-offer-create]');await f.waitFor({timeout:20000});
   await f.locator('[name=provider_id]').selectOption({label:String(PO.provider_name)});await f.locator('[name=title]').fill(String(PO.title).trim());await locPick(H,f,x);
   if(PO.zone)await f.locator('[name=zone]').fill(String(PO.zone));
   return H.submit(f,'Créer l’offre (brouillon)',/\/local-offer\/physical-offers$/);},
  verify:async()=>{const r=await offerRow();H.check(r,'P16_LOC_OFFER_NOT_CREATED');H.check(r.status==='draft'&&r.commercial_exposure==='DISABLED'||corr().offer_id,'P16_LOC_OFFER_NOT_DRAFT_UNPUBLISHED');if(pid)H.check(String(r.product_id)===pid,'P16_LOC_OFFER_PRODUCT_MISMATCH');
   const a=(await H.db.query("SELECT count(*)::int n FROM market_delegation_audit WHERE market_id=$1 AND action='LOCAL_PHYSICAL_OFFER_CREATED' AND payload_after->>'physical_offer_id'=$2",[mid,String(r.id)])).rows[0].n;H.check(a===1,'P16_LOC_OFFER_AUDIT_COUNT_'+a);
   pid=String(r.product_id).toLowerCase();H.corrSet(p.key,{offer_id:String(r.id),product_id:pid});
   return {offer:r.id,status:r.status,exposure:r.commercial_exposure,product_id:r.product_id};},pgMsg:'offre physique relue : brouillon, non publiee, produit exact, audit unique (offre correlee enregistree)'}):null;
 const PR=ex.price;
 const productRef=async()=>(await H.db.query('SELECT product_ref FROM products WHERE id=$1',[pid])).rows[0]?.product_ref||null;
 const draft=async()=>(await H.db.query('SELECT d.amount,d.currency,d.status,m.currency AS market_currency FROM product_market_price_drafts d JOIN markets m ON m.id=d.market_id WHERE d.market_id=$1 AND d.product_id=$2',[mid,pid])).rows[0]||null;
 // selecteurs data-* uniquement (LOC_PRICE / LOC_APPROVE) : ligne [data-autonomy-row], bascule [data-autonomy-toggle], champs [data-autonomy-field], actions [data-autonomy-action]
 const openPricing=async(ref)=>{
  // parcours V44 uniforme (jamais de page canonique en cadre principal) : shell > atelier economique (iframe) > Rentabilite > « Prix des produits » > recherche
  const F=await H.cockpit(p,true);
  await F.evaluate(()=>{try{if(localStorage.getItem('kmc.eco.assistant')!=='off')localStorage.setItem('kmc.eco.assistant','off');}catch(e){}}).catch(()=>{});
  const tab=F.locator('nav.kmc-v13-nav button',{hasText:'Rentabilité'}).first();await tab.waitFor({timeout:20000});await tab.click();
  const ob=F.locator('[data-eco-prices-open]').first();await ob.waitFor({timeout:20000});if((await ob.getAttribute('aria-expanded'))!=='true')await ob.click();
  const q=F.locator('#market-autonomy-root input[type=search]').first();await q.waitFor({timeout:30000});await q.fill(String(ref));
  const row=F.locator('tr[data-autonomy-row="'+ref+'"]').first();await row.waitFor({timeout:30000});await row.locator('[data-autonomy-toggle]').click();return row;};
 const waitPost=re=>H.page().waitForResponse(r=>r.request().method()==='POST'&&re.test(new URL(r.url()).pathname),{timeout:60000});
 const price=(PR||itv)?mkStep('LOC_PRICE','tarification locale (brouillon)','Le responsable marche fixe le prix de vente local dans la devise du marche ; la decision reste un brouillon soumis au controle economique (plancher, marge, politique ECO).','POST products/:ref/local-price (pricing.decide)',{
  prefill:Boolean(PR),atelier:'Prix et autonomie locale > ligne du produit de l\'offre correlee > Gerer le prix',consequence:'Brouillon DRAFT_PENDING_GATE ; aucune activation avant approbation par le profil habilite.',
  reconcile:async()=>{hydrate('LOC_RECEIPT');if(!pid)return null;const d=await draft();return d&&(PR?Number(d.amount)===Number(PR.amount):true)?{amount:Number(d.amount),currency:d.currency,status:d.status,product_id:pid}:null;},
  native:{open:async()=>{hydrate('LOC_RECEIPT');H.check(pid,'P16_LOC_NO_CORRELATED_PRODUCT');const ref=await productRef();H.check(ref,'P16_LOC_PRODUCT_REF_MISSING');pfRow=await openPricing(ref);
    if(PR){await pfRow.locator('[data-autonomy-field=amount]').fill(String(PR.amount));await pfRow.locator('[data-autonomy-field=reason]').fill(String(PR.reason).trim());}},
   submit:async()=>{const [resp]=await Promise.all([waitPost(/\/local-price$/),pfRow.locator('[data-autonomy-action=save]').click()]);H.check(resp.status()>=200&&resp.status()<300,'P16_HTTP_'+resp.status());return {status:resp.status()};}},
  ui:async()=>{const ref=await productRef();H.check(ref,'P16_LOC_PRODUCT_REF_MISSING');const row=await openPricing(ref);
   await row.locator('[data-autonomy-field=amount]').fill(String(PR.amount));await row.locator('[data-autonomy-field=reason]').fill(String(PR.reason).trim());
   const [resp]=await Promise.all([waitPost(/\/local-price$/),row.locator('[data-autonomy-action=save]').click()]);
   H.check(resp.status()>=200&&resp.status()<300,'P16_HTTP_'+resp.status());return {status:resp.status()};},
  verify:async()=>{const d=await draft();H.check(d,'P16_LOC_PRICE_DRAFT_MISSING');H.check(d.currency===d.market_currency,'P16_LOC_PRICE_NOT_IN_MARKET_CURRENCY');const posted=body().amount;if(posted!=null)H.check(Number(d.amount)===Number(posted),'P16_LOC_PRICE_POSTED_PERSISTED_MISMATCH');else if(PR)H.check(Number(d.amount)===Number(PR.amount),'P16_LOC_PRICE_AMOUNT_MISMATCH');H.corrSet(p.key,{price_amount:Number(d.amount)});return {amount:Number(d.amount),currency:d.currency,status:d.status,product_id:pid};},pgMsg:'prix local relu : montant poste = montant persiste, devise du marche'}):null;
 const approvalProof=async()=>{
  hydrate('LOC_RECEIPT');if(!pid)return null;
  const d=await draft();if(!d)return null;
  if(d.status==='DRAFT_PENDING_GATE'||d.status==='LOCAL_AUTHORIZED_PENDING_CUTOVER')return null;
  H.check(d.status==='LOCAL_ACTIVE','P16_LOC_APPROVAL_STATUS_DRIFT');
  const expected=corr().price_amount;const actor=H.actor();
  H.check(actor.role==='market_operator'&&actor.id&&expected!=null&&Number(expected)>0&&Number(d.amount)===Number(expected)&&d.currency===d.market_currency,'P16_LOC_APPROVAL_CONTEXT_DRIFT');
  const q=await H.db.query("SELECT e.id,e.action,e.old_status,e.new_status,e.old_amount,e.new_amount,e.currency,e.actor_id,e.decision_snapshot,(e.created_at=d.active_at) AS active_match,(e.actor_id=d.decided_by) AS actor_match FROM product_market_price_draft_events e JOIN product_market_price_drafts d ON d.market_id=e.market_id AND d.product_id=e.product_id WHERE e.market_id=$1 AND e.product_id=$2 ORDER BY e.created_at DESC,e.id DESC LIMIT 2",[mid,pid]);
  const [e,u]=q.rows;const s=e?.decision_snapshot;const ref=await productRef();
  H.check(e?.action==='ACTIVATE'&&e.old_status==='LOCAL_AUTHORIZED_PENDING_CUTOVER'&&e.new_status==='LOCAL_ACTIVE'&&e.actor_id===actor.id&&e.active_match===true&&e.actor_match===true&&Number(e.old_amount)===Number(expected)&&Number(e.new_amount)===Number(expected)&&e.currency===d.currency,'P16_LOC_ACTIVATE_EVENT_DRIFT');
  H.check(s?.activation_allowed===true&&s.market_code===p.market&&s.product_ref===ref&&Number(s.local_price)===Number(expected)&&s.currency===d.currency,'P16_LOC_ACTIVATION_PROOF_DRIFT');
  H.check(u?.action==='AUTHORIZE'&&u.new_status==='LOCAL_AUTHORIZED_PENDING_CUTOVER'&&Number(u.new_amount)===Number(expected)&&u.currency===d.currency&&u.actor_id&&u.decision_snapshot?.market_code===p.market&&u.decision_snapshot?.product_ref===ref,'P16_LOC_AUTHORIZE_EVENT_DRIFT');
  return {amount:Number(d.amount),currency:d.currency,status:d.status,product_id:pid,actor_id:actor.id,activation_event_id:e.id,authorization_event_id:u.id,decision_snapshot:s};
 };
 const approve=(PR||itv)?mkStep('LOC_APPROVE','approbation du prix local par le profil habilite','Le profil habilite (capacites pricing.activate et catalog.expose, ici le responsable marche) active le prix apres simulation de la porte economique ; aucune activation sans controle.','POST products/:ref/local-price/activate (pricing.activate + catalog.expose)',{
  prefill:false,atelier:'Prix et autonomie locale > ligne du produit > Activer (profil central)',consequence:'Le prix passe de DRAFT_PENDING_GATE a un statut actif/autorise ; sans controle economique satisfait le serveur refuse.',
  reconcile:approvalProof,
  native:{open:async()=>{hydrate('LOC_RECEIPT');H.check(pid,'P16_LOC_NO_CORRELATED_PRODUCT');const ref=await productRef();H.check(ref,'P16_LOC_PRODUCT_REF_MISSING');pfRow=await openPricing(ref);},
   submit:async()=>{const b=pfRow.locator('[data-autonomy-action=activate]');await b.waitFor({timeout:15000});const [resp]=await Promise.all([waitPost(/\/local-price\/activate$/),b.click()]);H.check(resp.status()>=200&&resp.status()<300,'P16_HTTP_'+resp.status());return {status:resp.status()};}},
  ui:async()=>{const ref=await productRef();H.check(ref,'P16_LOC_PRODUCT_REF_MISSING');const row=await openPricing(ref);
   const b=row.locator('[data-autonomy-action=activate]');await b.waitFor({timeout:15000});
   const [resp]=await Promise.all([waitPost(/\/local-price\/activate$/),b.click()]);
   H.check(resp.status()>=200&&resp.status()<300,'P16_HTTP_'+resp.status());return {status:resp.status()};},
  verify:async()=>{const proof=await approvalProof();H.check(proof,'P16_LOC_PRICE_NOT_APPROVED');return proof;},pgMsg:'approbation relue : evenements AUTHORIZE et ACTIVATE correles, preuve economique exacte'}):null;
 // l'activation est portee par la capacite deleguee pricing.activate + catalog.expose (bouton natif present pour le responsable marche, absent pour l'admin central : verifie en bac a sable)
 if(approve)approve.profile='operator';
 // LOC.05 : lot economique local (cloture du cout d'achat reel de la reception correlee) ; formulaire natif data-eco-category=CIRCUIT_LOCAL
 let lotForm=null;
 const lot=mkStep('LOC_LOT','lot economique local (cout d\'achat reel)','Le responsable cloture le cout d\'achat reel de la reception de l\'offre correlee : lot local, sans import, Hub ni douane.','POST costing/local-stock/receipt-lots/close (circuit local)',{
  prefill:false,atelier:'Atelier economique > Rentabilite > Rapprocher les lots locaux',consequence:'Cout d\'achat local fige pour ce lot ; aucun cout d\'import, de transport international ni de douane.',
  reconcile:async()=>{const rid=corr().receipt_id;if(!rid)return null;const r=(await H.db.query('SELECT receipt_id,purchase_total_kmf::text AS total FROM local_stock_economic_lots WHERE receipt_id=$1 AND market_id=$2',[rid,mid])).rows[0];return r?{offerId:corr().offer_id||null,receipt_id:rid,purchase_total_kmf:r.total}:null;},
  native:{open:async()=>{H.check(corr().receipt_id,'P16_LOC_NO_CORRELATED_RECEIPT');await H.ensureBrowser();H.cur.market=p.market;const F=await H.cockpit(p,true);/* le panneau des lots locaux est dans l'onglet Rentabilite (verifie en bac a sable) */await F.locator('nav.kmc-v13-nav button',{hasText:'Rentabilité'}).first().click();const b=F.locator('button',{hasText:'Rapprocher les lots locaux'}).first();await b.waitFor({timeout:20000});await b.click();await H.page().waitForTimeout(1200);
    // reception correlee (id = audit LOCAL_STOCK_RECEIPT) puis cout d'achat reel : produits.cost_kmf x quantite recue (jamais invente : absent = BLOCKED)
    const sel=F.locator('select[aria-label="Lot reçu"]').first();await sel.waitFor({timeout:20000});
    if(!(await sel.locator('option[value="'+corr().receipt_id+'"]').count()))throw Object.assign(new Error('P16_LOC_LOT_RECEIPT_NOT_LISTED'),{p16:'P16_LOC_LOT_RECEIPT_NOT_LISTED',blocked:true});
    await sel.selectOption(String(corr().receipt_id));
    const pc=(await H.db.query('SELECT cost_kmf::text AS c,price_kmf::text AS p FROM products WHERE id=$1',[corr().product_id])).rows[0];let unit=pc&&Number(pc.c),fict=false;
    // cout produit absent : cout d'achat FICTIF de recette = 60 % du prix catalogue, annonce dans le log et trace dans la preuve (jamais silencieux)
    if(!(unit>0)&&pc&&Number(pc.p)>0){unit=Math.round(Number(pc.p)*0.6);fict=true;}
    if(!(unit>0))throw Object.assign(new Error('P16_LOC_LOT_PRODUCT_COST_UNKNOWN'),{p16:'P16_LOC_LOT_PRODUCT_COST_UNKNOWN',blocked:true});
    const qty=Number(corr().received_qty||1),total=unit*qty;H.corrSet(p.key,{lot_cost_basis:fict?'RECETTE-FICTIF 60% prix catalogue':'cost_kmf produit',lot_unit_kmf:unit});lotForm=await findLotForm(H);
    await lotForm.locator('[name=purchase_total_kmf]').fill(String(total));await lotForm.locator('[name=payment_proof_ref]').fill('RECETTE-FICTIF-'+p.key+'-LOC-PAY-'+String(corr().receipt_id).slice(0,8));
    H.log('AUTO','lot local : cout d achat '+total+' KMF = '+(fict?'cout FICTIF de recette (60 % du prix catalogue) ':'cout produit ')+unit+' x '+qty+' (justificatif fictif de recette)');},
   submit:async()=>{const frm=lotForm||await findLotForm(H);const [resp]=await Promise.all([waitPost(/\/receipt-lots\/close$/),frm.locator('button[type=submit]',{hasText:'Clôturer le coût d’achat du lot'}).click()]);H.check(resp.status()>=200&&resp.status()<300,'P16_HTTP_'+resp.status());return {status:resp.status()};}},
  verify:async()=>{const rid=corr().receipt_id,r=(await H.db.query('SELECT receipt_id,purchase_total_kmf::text AS total FROM local_stock_economic_lots WHERE receipt_id=$1 AND market_id=$2',[rid,mid])).rows[0];H.check(r,'P16_LOC_LOT_NOT_PERSISTED');const b=body();if(b.purchase_total_kmf!=null)H.check(Number(r.total)===Number(b.purchase_total_kmf),'P16_LOC_LOT_POSTED_PERSISTED_MISMATCH');return {offerId:corr().offer_id||null,receipt_id:rid,purchase_total_kmf:r.total};},pgMsg:'lot economique relu : montant poste = montant persiste, rattache a la reception correlee'});
 lot.id=L+'.'+p.key+'.LOC_LOT';
 lot.profile='admin';/* le panneau des lots locaux (costing) n'est propose qu'au profil central (verifie en bac a sable) */
 // LOC.09-11 : gestes de l'operateur (achat PSP local, retrait relais, SAV) observes, corretles a UNE offre et UNE commande
 const obs=(kind,title,metier,contract,atelier,consequence,verify,pgMsg)=>{const st=mkStep(kind,title,metier,contract,{observe:true,atelier,consequence,
   reconcile:async()=>{if(H.env?.KOMERCE_P16_LOC_AUTO==='1')return null;const e=H.store().entries[L+'.'+p.key+'.'+kind];return e&&e.proof&&e.proof.fields&&e.proof.fields.orderId?e.proof.fields:null;},
   native:{open:async()=>{hydrate('LOC_RECEIPT');const c0=corr();if(!c0.stock_before&&pid){const s0=await stock();if(s0)H.corrSet(p.key,{stock_before:Number(s0.qty_physical)});}await H.page().goto(H.T.base+'/admin',{waitUntil:'domcontentloaded'}).catch(()=>{});}},
   verify,pgMsg});st.id=L+'.'+p.key+'.'+kind;return st;};
 const chain=async()=>locChain(H,p,mid);
 const purchase=obs('LOC_PURCHASE','achat et paiement de l\'offre locale (PSP local simule)','Un acheteur du marche commande l\'offre correlee et la paie via le mock PSP local existant ; le stock est reserve, pas encore decremente.','Commande LOCAL_STOCK payee, allocation active = quantite','Boutique du marche (parcours acheteur) puis paiement PSP local simule','Reservation du stock ; aucun circuit import, Hub ou douane.',async()=>{
  const c0=corr();const o=(await H.db.query("SELECT o.id FROM orders o JOIN order_items oi ON oi.order_id=o.id WHERE o.market_id=$1 AND oi.product_id=$2 AND oi.fulfillment_source='LOCAL_STOCK' AND o.payment_status='paid' ORDER BY o.created_at DESC LIMIT 1",[mid,pid])).rows[0];
  H.check(o,'P16_LOC_NO_PAID_LOCAL_ORDER_ON_OFFER');H.corrSet(p.key,{order_id:String(o.id)});const s1=await stock();H.corrSet(p.key,{stock_after_purchase:Number(s1.qty_physical)});
  const ch=await chain(),v=LOC.judgeChain('LOC.09',{...ch,stock:{before:c0.stock_before,afterPurchase:Number(s1.qty_physical),current:Number(s1.qty_physical)}});H.check(v.state==='PASS',v.reason||'P16_LOC_PURCHASE_NOT_PROVEN');return {...v.detail,offerId:ch.offerId,orderId:ch.orderId};},'achat relu : une offre, une commande, reservation observee');
 const pickup=obs('LOC_PICKUP','retrait au relais de la commande correlee','Le relais remet la commande ; le stock physique est decremente exactement de la quantite, une seule fois.','Quantite retiree = quantite commandee ; allocation consommee, aucune liberation','Poste Relais (retrait) sur la commande correlee','Decrement unique du stock physique.',async()=>{
  const c=corr();H.check(c.order_id,'P16_LOC_NO_CORRELATED_ORDER');const ch=await chain(),v=LOC.judgeChain('LOC.10',ch);H.check(v.state==='PASS',v.reason||'P16_LOC_PICKUP_NOT_PROVEN');return {...v.detail,offerId:ch.offerId,orderId:ch.orderId};},'retrait relu : decrement exact, une seule consommation');
 const sav=obs('LOC_SAV','SAV de la commande correlee','Un geste SAV (retour/remboursement) est traite sur la meme commande ; le remboursement ne depasse pas la commande.','Remboursement <= total de la commande correlee','Poste SAV / commande 360 de la commande correlee','Remboursement et restauration de stock coherents.',async()=>{
  const c=corr();H.check(c.order_id,'P16_LOC_NO_CORRELATED_ORDER');const ch=await chain(),v=LOC.judgeChain('LOC.11',ch);H.check(v.state==='PASS',v.reason||'P16_LOC_SAV_NOT_PROVEN');return {...v.detail,offerId:ch.offerId,orderId:ch.orderId};},'SAV relu sur la meme commande');
 if(H.env?.KOMERCE_P16_LOC_AUTO==='1'){
  let journey;const get=async()=>journey||(journey=await require('../orchestrator/loc-native.cjs').createJourney(H,p,mid));
  for(const [st,method,contract] of [[purchase,'purchase','Commande LOCAL_STOCK cash_relais payee, allocation exacte'],[pickup,'pickup','Remise locale native, consommation unique'],[sav,'sav','Retour natif et compensation wallet bornee']]){
   st.observe=false;st.autoJourney=async()=>{const j=await get();return j[method]();};st.contract=contract;st.metier=contract;
   if(method==='purchase'){st.title=L+' '+p.name+' — achat et paiement de l’offre locale (cash relais)';st.profile='client + agent_relais';}
  }
 }
 return {receipt,publish,suspend,reactivate,stock,physicalOffer,price,approve,lot,purchase,pickup,sav};

}
/** Negative cases : refused by the server, database unchanged (before/after snapshot). */
async function locNegatives(H,p,mid,emit){
 const ctx=H.ctx(),base=H.T.base;
 const call=async(m,url,data)=>{const r=await ctx.request.fetch(base+url,{method:m,data,headers:{Origin:base,'content-type':'application/json','Idempotency-Key':'p16-loc-neg-'+p.key},maxRedirects:0,timeout:30000});return r.status();};
 const rival=H.PERIMS.find(x=>x.market&&x.key!==p.key);
 const ZERO=['00000000','0000','4000','8000','000000000000'].join('-');
 const cases=[
  ['NEG_INCOMPLETE_OFFER',async()=>call('POST',LOCAPI(p,'/receipts'),{product_id:ZERO,relais_id:ZERO,qty_received:1,proof_ref:''}),[400]],
  ['NEG_UNAVAILABLE',async()=>call('POST',LOCAPI(p,'/receipts'),{product_id:ZERO,relais_id:ZERO,qty_received:0,proof_ref:'p16-neg'}),[400,422]],
  ['NEG_PUBLICATION_UNKNOWN_STOCK',async()=>call('PUT',LOCAPI(p,'/'+ZERO+'/exposure'),{commercial_exposure:'ENABLED'}),[404]],
  ['NEG_PUBLICATION_INVALID_VALUE',async()=>call('PUT',LOCAPI(p,'/'+ZERO+'/exposure'),{commercial_exposure:'MAYBE'}),[400]],
  ['NEG_CROSS_MARKET',async()=>rival?call('PUT','/api/markets/'+rival.market+'/local-stock/'+ZERO+'/exposure',{commercial_exposure:'ENABLED'}):403,[401,403,404]],
  ['NEG_MARKET_ID_IN_BODY',async()=>call('PUT',LOCAPI(p,'/'+ZERO+'/exposure'),{commercial_exposure:'ENABLED',market_id:mid}),[400,403]]
 ];
 for(const [kind,fn,ok] of cases){
  const id=LOC.LOT+'.'+p.key+'.'+kind,b=await H.snapshot(),st=await fn(),a=await H.snapshot();
  const changed=Object.keys(a).filter(t=>JSON.stringify(a[t])!==JSON.stringify(b[t]));
  if(changed.length)emit(kind,'FAIL',{reason:'P16_LOC_NEGATIVE_CHANGED_DATABASE',detail:{tables:changed}});
  else emit(kind,ok.includes(st)?'PASS':'FAIL',ok.includes(st)?{detail:{http:st,database:'inchangee'}}:{reason:'P16_LOC_NEGATIVE_UNEXPECTED_HTTP_'+st});
 }
}
async function run4Loc(H){
 const L=LOC.LOT,authorized0=H.env.KOMERCE_P16_LOC_WRITE==='1';
 const markets=LOC.order(H.PERIMS.filter(p=>p.market&&H.sel(p)).map(p=>p.key)).map(k=>H.PERIMS.find(p=>p.key===k));
 let kmDone=true;
 for(const p of markets){
  const authorized=authorized0&&H.writeMarkets.includes(p.key);
  H.log('PERIMETRE','=== '+L+' '+p.name+' (offre locale LOC.01-12) ===');
  const rows=[];
  const emit=(loc,state,x={})=>{const id=L+'.'+p.key+'.'+loc,r={id,lot:L,perim:p.key,kind:loc,state,...x};H.report.rows.push(r);rows.push(r);H.log(state==='PASS'||state==='ACQUIS'?'PASS PG':state,id+(x.reason?' — '+x.reason:''));return r;};
  if(p.key!=='KM'&&!kmDone){for(const loc of LOC.IDS)emit(loc,'NOT_EXECUTED',{reason:'P16_LOC_KM_PILOT_FIRST'});continue;}
  const sc=[await structureCheck(H,'loc508','LOC_508'),await structureCheck(H,'loc477','LOC_477')].find(x=>!x.ok);
  if(sc){for(const loc of LOC.IDS)emit(loc,'BLOCKED',{reason:sc.reason});emit('COHABITATION','BLOCKED',{reason:sc.reason});if(p.key==='KM')kmDone=false;continue;}
  try{
   await H.switchActor(RR.operatorEmail(p.market));await H.ensureBrowser();H.cur.market=p.market;
   const mid=await H.marketId(p.market);let lp=locParams(H,p.key);
   // automatique guide : parametres choisis parmi l'existant si le fichier proprietaire n'en fournit pas ; le mode manuel assiste reste disponible sans -LocAuto
   if(H.env?.KOMERCE_P16_LOC_AUTO==='1'&&!(lp.ok&&lp.params&&lp.params.product_id))lp=await autoLocParams(H,p,mid);
   // gestes natifs : seulement autorises (-AuthorizeLocWrite), parametres du proprietaire, jamais en readback
   if(H.MODE!=='readback'&&authorized){
    if(!lp.ok)emit('LOC_GESTURES','BLOCKED',{reason:lp.reason});
    else{const g=locSteps(H,p,lp.params,mid);
     if(!g.physicalOffer&&!H.guide.interactive)emit('LOC_PHYSICAL_OFFER','BLOCKED',{reason:'P16_LOC_PHYSICAL_OFFER_PARAMETERS_NOT_PROVIDED'});
     if(!g.price&&!H.guide.interactive)emit('LOC_PRICE','BLOCKED',{reason:'P16_LOC_PRICE_PARAMETERS_NOT_PROVIDED'});
     // ordre metier : offre -> reception -> prix -> approbation (profil central) -> publication ; l'approbation change d'acteur puis revient
     // ordre : offre -> reception -> lot economique -> prix -> approbation -> publication -> achat -> retrait -> SAV -> suspension -> reactivation (meme offre, meme commande)
     // automatique : suspension/reactivation (LOC.12) jouees juste apres la publication, l'offre reste publiee pour les gestes acheteur/relais/SAV (LOC.09-11, assistes)
     const seq=(H.env?.KOMERCE_P16_LOC_AUTO==='1'?[g.physicalOffer,g.receipt,g.lot,g.price,'APPROVE',g.publish,g.suspend,g.reactivate,g.purchase,g.pickup,g.sav]:[g.physicalOffer,g.receipt,g.lot,g.price,'APPROVE',g.publish,g.purchase,g.pickup,g.sav,g.suspend,g.reactivate]).filter(Boolean);
     for(const st of seq){
      if(st==='APPROVE'){if(!g.approve)continue;const central=g.approve.profile==='admin';if(central)await H.switchActor(null);const r=await step(H,g.approve);if(central){await H.switchActor(RR.operatorEmail(p.market));await H.ensureBrowser();H.cur.market=p.market;}if(!r){emit('LOC_GESTURES','BLOCKED',{reason:'P16_LOC_GESTURE_INCOMPLETE_LOC_APPROVE'});break;}continue;}
      if(st.observe&&!H.guide.interactive){emit(st.kind,'NOT_EXECUTED',{reason:'P16_LOC_OPERATOR_GESTURE_REQUIRES_INTERACTIVE'});continue;}
      const central=st.profile==='admin';if(central)await H.switchActor(null);
      const r=await step(H,st);if(central){await H.switchActor(RR.operatorEmail(p.market));await H.ensureBrowser();H.cur.market=p.market;}
      if(!r&&st===g.lot&&!H.stopped){emit('LOC_LOT_GESTURE','BLOCKED',{reason:'P16_LOC_GESTURE_INCOMPLETE_LOC_LOT'});continue;}/* LOC.05 independant de la suite : la chaine prix/publication continue */
      if(!r){if(H.stopped){emit('LOC_GESTURES','NOT_EXECUTED',{reason:H.stopped});break;}emit('LOC_GESTURES','BLOCKED',{reason:'P16_LOC_GESTURE_INCOMPLETE_'+st.kind});break;}
     }}
   }else emit('LOC_GESTURES','NOT_EXECUTED',{reason:H.MODE==='readback'?'READBACK_NO_WRITE':'P16_LOC_WRITE_NOT_AUTHORIZED'});
   // cas negatifs (base inchangee) : jamais en readback pur
   if(H.MODE!=='readback'&&H.env?.KOMERCE_P16_LOC_AUTO!=='1')await locNegatives(H,p,mid,emit);
  }catch(e){await H.failShot('LOC.'+p.key+'.PRECONDITION');emit('PRECONDITION',e.blocked?'BLOCKED':'FAIL',{reason:H.reasonOf(e),detail:{message:String(e&&e.message||e).replace(/\s+/g,' ').slice(0,400),url:(()=>{try{return H.page().url();}catch{return null;}})()}});}
  finally{await H.switchActor(null);}
  let facts;
  try{facts=await locFacts(H,p);}catch(e){emit('PRECONDITION','FAIL',{reason:H.reasonOf(e)});if(p.key==='KM')kmDone=false;continue;}
  for(const loc of LOC.IDS){
   const id=L+'.'+p.key+'.'+loc,ref='P16_'+p.key+'_'+loc,cp=H.store().entries[id],v=LOC.judge(loc,facts);
   if(!H.selects(H.ONLY,id)){emit(loc,'NOT_EXECUTED',{reason:'NOT_SELECTED_FOR_TARGETED_REPLAY'});continue;}
   // LOC.05/09/10/11 : uniquement la chaine correlee UNE offre / UNE commande ; les agregats historiques du marche ne certifient rien
   if(H.env?.KOMERCE_P16_LOC_AUTO==='1'&&['LOC.08','LOC.12'].includes(loc)){
    const kinds=loc==='LOC.08'?['LOC_PUBLISH','LOC_SUSPEND','LOC_REACTIVATE']:['LOC_SUSPEND','LOC_REACTIVATE'];
    const proofs=kinds.map(k=>H.report.rows.find(r=>r.id===L+'.'+p.key+'.'+k&&['PASS','ACQUIS'].includes(r.state))?.pg);
    if(proofs.some(x=>!x?.event_id)){emit(loc,'RESERVE',{reason:'P16_LOC_EXACT_EXPOSURE_NOT_PROVEN'});continue;}
    const pr={loc,detail:{product_id:H.corr(p.key).product_id,events:proofs.map(e=>e.event_id)}};
    H.store().entries[id]=H.mkCp(id,ref,'exposition correlee relue en PG',pr,H.sha(pr));H.saveStore();emit(loc,'PASS',{detail:pr.detail,checkpoint:'ENREGISTRE'});continue;
   }
   if(loc==='LOC.12'&&H.corr(p.key).product_id){
    const mid2=await H.marketId(p.market),pid2=H.corr(p.key).product_id,a=await locAudit(H,mid2,['LOCAL_STOCK_HIDDEN','LOCAL_STOCK_EXPOSED'],pid2);
    const sv=LOC.judgeSuspension(pid2,a.map(r=>({offerId:pid2,action:r.action,at:new Date(r.occurred_at).toISOString()})));
    if(sv.state!=='PASS'){emit(loc,'RESERVE',{reason:sv.reason,detail:{product_id:pid2,observedGestureRequired:true}});continue;}
    const h={occurred_at:sv.detail.hiddenAt},e={occurred_at:sv.detail.exposedAt};
    const pr={loc,detail:{product_id:pid2,suspendedAt:h.occurred_at,reactivatedAt:e.occurred_at}},cp1=H.store().entries[id];
    if(cp1&&H.cpValid(cp1,ref,H.sha(cp1.proof.fields))){emit(loc,'ACQUIS',{detail:pr.detail,checkpoint:'EXISTANT_VALIDE'});continue;}
    H.store().entries[id]=H.mkCp(id,ref,'audit suspension puis reactivation de l\'offre correlee',pr,H.sha(pr));H.saveStore();emit(loc,'PASS',{detail:pr.detail,checkpoint:'ENREGISTRE'});continue;
   }
   if(H.env?.KOMERCE_P16_LOC_AUTO==='1'&&['LOC.09','LOC.10','LOC.11'].includes(loc)){
    const kind={'LOC.09':'LOC_PURCHASE','LOC.10':'LOC_PICKUP','LOC.11':'LOC_SAV'}[loc],row=H.report.rows.find(r=>r.id===L+'.'+p.key+'.'+kind&&['PASS','ACQUIS'].includes(r.state)),proof=row?.pg;
    if(!proof||proof.orderId!==H.corr(p.key).order_id||proof.offerId!==H.corr(p.key).offer_id){emit(loc,'RESERVE',{reason:'P16_LOC_NATIVE_CHAIN_NOT_PROVEN'});continue;}
    const pr={loc,detail:proof};H.store().entries[id]=H.mkCp(id,ref,'chaine native correlee PG',pr,H.sha(pr));H.saveStore();emit(loc,row.state,{detail:proof,checkpoint:'ENREGISTRE'});continue;
   }
   if(['LOC.05','LOC.09','LOC.10','LOC.11'].includes(loc)){
    const ch=await locChain(H,p,await H.marketId(p.market)),cv=loc==='LOC.05'?LOC.judgeLot(ch):LOC.judgeLoc(loc,ch);
    if(cv.state!=='PASS'){emit(loc,cv.state,{reason:cv.reason,detail:{matrix:LOC.MATRIX[loc],correlation:{offerId:ch.offerId,orderId:ch.orderId},historicalAggregate:'non retenu pour la certification'}});continue;}
    const pr={loc,detail:cv.detail},hh=H.sha(pr),cp0=H.store().entries[id];
    if(cp0&&H.cpValid(cp0,ref,H.sha(cp0.proof.fields))){emit(loc,'ACQUIS',{detail:cv.detail,checkpoint:'EXISTANT_VALIDE'});continue;}
    H.store().entries[id]=H.mkCp(id,ref,'chaine correlee offre/commande relue en PG',pr,hh);H.saveStore();emit(loc,'PASS',{detail:cv.detail,checkpoint:'ENREGISTRE'});continue;
   }
   if(v.state!=='PASS'){emit(loc,v.state,{reason:v.reason,detail:{matrix:LOC.MATRIX[loc]}});continue;}
   const proof={loc,detail:v.detail},h=H.sha(proof);
   if(cp&&H.cpValid(cp,ref,H.sha(cp.proof.fields))){emit(loc,'ACQUIS',{detail:v.detail,checkpoint:'EXISTANT_VALIDE'});continue;}
   H.store().entries[id]=H.mkCp(id,ref,'lecture PG offre locale',proof,h);H.saveStore();
   emit(loc,'PASS',{detail:v.detail,checkpoint:'ENREGISTRE'});
  }
  const co=LOC.cohabitation(facts);emit('COHABITATION',co.state,{reason:co.reason,detail:co.detail});
  const score=LOC.score(rows);H.log('RESULTAT','OFFRE LOCALE '+p.key+' : '+score+'/12 (non certifie au-dela des preuves ci-dessus)');
  H.report.locScore=Object.assign(H.report.locScore||{},{[p.key]:score});
  if(p.key==='KM')kmDone=score===12;
 }
}

// ===================== P16.5 =====================
const NETPHONE={KM:'+2693301600',CM:'+237600001600',CG:'+242060001600'};
async function findNetwork(H,p,text){
 const page=H.page(),entries=['/admin/providers?market='+p.market,'/admin#page=network&market='+p.market,'/admin#page=team&market='+p.market,'/admin#page=markets&market='+p.market];
 for(const e of entries){await page.goto(e);const dl=Date.now()+20000;
  while(Date.now()<dl){for(const f of [page,...page.frames()]){try{if(await f.getByText(text,{exact:true}).count())return f;}catch{}}await H.sleep(500);}}
 throw Object.assign(new Error('P16_NETWORK_SECTION_NOT_REACHABLE'),{p16:'P16_NETWORK_SECTION_NOT_REACHABLE'});
}
const NETRE=/\/network\/(?:relais|providers)(?:\/[0-9a-f-]{36}\/(?:suspend|activate))?$/;
async function netSubmit(H,btn){const [r]=await Promise.all([H.page().waitForResponse(x=>x.request().method()==='POST'&&NETRE.test(new URL(x.url()).pathname),{timeout:30000}),btn.click()]);H.check(r.status()>=200&&r.status()<=201,'P16_HTTP_'+r.status());return {status:r.status()};}
const RR=require('../orchestrator/ref-resolver.cjs'),HIST=require('../orchestrator/reconcile-history.cjs');
const CAP='pricing.cost_component.update';
// one native UI change of a capability (grant/revoke) on the member card; the membership id is resolved by reference, never hard-coded
async function capabilityUi(H,p,{email,cap,mid},wanted,active){
 const page=H.page();
 const change=async wanted=>{await page.goto(H.T.base+"/admin#page=markets&market="+p.market+"&period=30",{waitUntil:"domcontentloaded"}); await page.reload({waitUntil:"domcontentloaded"}); const cr=await page.request.get(H.T.base+"/api/market-delegation/session/capabilities"); H.check(cr.status()===200,"P16_SESSION_HTTP_"+cr.status()); const caps=await cr.json(); H.log("NAVIGATION",JSON.stringify({role:caps.role,destinations:caps.destinations})); H.check(caps.destinations.includes("markets"),"P16_MARKETS_NOT_AUTHORIZED"); const nav=page.locator("[data-v44-direction-group=team]").getByRole("button",{name:"Organisation du marché",exact:true}); await nav.click({timeout:30000}); H.log("NAVIGATION","Organisation du marché ouverte depuis le menu V44"); const until=Date.now()+30000; let reader=null; while(!reader&&Date.now()<until){reader=page.frames().find(f=>new URL(f.url()).pathname==="/dashboards/v43/markets/index.html");if(!reader)await H.sleep(500);} if(!reader){H.log("NAVIGATION",JSON.stringify({url:page.url(),frames:page.frames().map(f=>f.url())}));await page.screenshot({path:require("path").join(H.dir(),"P16-navigation-failure.png")});} H.check(reader,"P16_MARKETS_READER_MISSING"); const access=reader.locator("[data-b5-market-tab=access]"); await access.waitFor({state:"visible",timeout:30000}); H.log("NAVIGATION","Dossier marche natif disponible"); await access.click({timeout:15000}); await reader.locator("[data-b5-market-manager=team]").click({timeout:15000}); let F=null; const end=Date.now()+30000; while(!F&&Date.now()<end){for(const f of page.frames()){const x=f.locator("[data-market-team]");if(await x.count()&&await x.isVisible()){F=x;break;}}if(!F)await H.sleep(500);} H.check(F,"P16_TEAM_COMPONENT_MISSING");const search=F.getByPlaceholder("Rechercher un membre");if(await search.count())await search.fill(email);const card=F.locator("[data-member-card]").filter({hasText:email});H.check(await card.count()===1,"P16_MEMBER_NOT_UNIQUE");const rights=card.getByText("Modifier les droits",{exact:true}); if(!await rights.isVisible()){await card.getByRole("button",{name:"Ouvrir le dossier",exact:true}).click({timeout:15000});} await rights.waitFor({state:"visible",timeout:15000}); H.log("NAVIGATION","Dossier collaborateur ouvert"); await rights.click();await card.locator("input[data-capability="+JSON.stringify(cap)+"]").setChecked(wanted);const [res]=await Promise.all([page.waitForResponse(r=>r.request().method()==="PUT"&&new URL(r.url()).pathname.endsWith("/"+mid+"/capabilities"),{timeout:30000}),card.getByRole("button",{name:"Enregistrer les droits"}).click()]);H.check(res.status()===200,"P16_CAPABILITY_HTTP_"+res.status());const expected=wanted?[cap,"pricing.read"].sort():["pricing.read"];H.check(JSON.stringify(await active())===JSON.stringify(expected),"P16_CAPABILITY_PG_MISMATCH");H.log("PASS PG",wanted?"Attribution native HTTP 200":"Retrait natif HTTP 200");await page.screenshot({path:require("path").join(H.dir(),wanted?"P16-grant.png":"P16-revoke.png")});};
 await change(wanted);
}
async function auditFacts(H,mid){
 const t=(await H.db.query("SELECT DISTINCT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='membership_id' AND table_name ~ 'audit'")).rows;
 if(!t.length)return null;let n=0;
 for(const r of t){if(!/^[a-z0-9_]+$/.test(r.table_name))continue;n+=(await H.db.query('SELECT count(*)::int n FROM public."'+r.table_name+'" WHERE membership_id=$1',[mid])).rows[0].n;}
 return n;
}
// B2 : the V7.6/V7.7 grant+revoke proof is reconciled with the final PG state; sufficient => checkpoints (no UI, no write), never a new grant
async function historyReconcile(H,p,{email,mid,pgRows,active,CAP,gid,contract,proofOf}){
 if(H.store().entries[gid])return;
 const found=HIST.findHistoricalReport(H.env.KOMERCE_RECIPE_CACHE,H.env.KOMERCE_P16_HISTORY_REPORT||null,p.key);
 const rec={market:p.key,source:found?path.basename(path.dirname(found.file)):null};
 (H.report.historyReconciliation=H.report.historyReconciliation||[]).push(rec);
 if(!found){rec.sufficient=false;rec.why=['NO_HISTORICAL_REPORT_FOUND'];H.log('RESERVE',gid+' aucune preuve historique relue : le geste natif sera execute en reprise normale');return;}
 const verdict=HIST.judge({row:found.row,facts:{membershipId:mid,activeCaps:await active(),capRows:await pgRows(),auditCount:await auditFacts(H,mid)},capability:CAP});
 Object.assign(rec,verdict);
 if(!verdict.sufficient){H.log('RESERVE',gid+' preuve historique insuffisante ('+verdict.why.join(',')+')');return;}
 const proof=await proofOf('GRANTED'),h=H.sha(proof),cp=H.mkCp(gid,email,contract,proof,h);
 cp.historical={report:rec.source,http:verdict.http,auditChecked:verdict.auditChecked,reconciledAt:new Date().toISOString()};
 H.store().entries[gid]=cp;H.saveStore();H.log('ACQUIS',gid+' preuve historique V7.6 (HTTP '+verdict.http.grant+'/'+verdict.http.revoke+') rapprochee de l\'etat PostgreSQL final : aucun nouveau geste');
}
async function run5Capabilities(H){
 const L='P16.5';
 for(const p of H.PERIMS.filter(H.sel)){
  H.log('PERIMETRE','=== '+L+' '+p.name+' droits (attribution/retrait natifs) ===');
  let d=null;
  try{
   await H.switchActor(RR.operatorEmail(p.market));H.cur.market=p.market;
   const email=RR.viewerEmail(p.market),mid=(await RR.resolveMembership(H.db,{email,market:p.market})).id;
   const pgRows=async()=>(await H.db.query('SELECT mc.capability,mc.revoked_at FROM membership_capabilities mc WHERE mc.membership_id=$1',[mid])).rows;
   const active=async()=>(await pgRows()).filter(x=>!x.revoked_at).map(x=>x.capability).sort();
   const route=async()=>{await H.page().route('**/api/market-delegation/markets/'+p.market+'/team/'+mid+'/capabilities',r=>{const q=r.request(),b=q.postDataJSON();return q.method()==='PUT'&&new URL(q.url()).origin===H.T.base&&Array.isArray(b.capabilities)&&b.capabilities.includes('pricing.read')&&b.capabilities.every(c=>['pricing.read',CAP].includes(c))?r.continue():r.abort();});};
   const proofOf=async st=>({membership_ref:email,market:p.market,capability:CAP,state:st});
   await historyReconcile(H,p,{email,mid,pgRows,active,CAP,gid:L+'.'+p.key+'.CAPABILITY_GRANT',contract:'PUT team/:membership/capabilities (grant, UI native V44)',proofOf});
   const sG=mk(H,p,L,'CAPABILITY_GRANT',email,'attribution d\'une capacite a un collaborateur','Accorder une capacite elargit les droits du collaborateur sur ce marche uniquement.','PUT team/:membership/capabilities (grant, UI native V44)',{shot:true,
    reconcile:async()=>{const cp=H.store().entries[L+'.'+p.key+'.CAPABILITY_GRANT'];const a=await active();return (a.includes(CAP)||(cp&&H.cpTargetOk(cp)&&!a.includes(CAP)))?proofOf('GRANTED'):null;},
    ui:async()=>{await H.ensureBrowser();await route();const res=await capabilityUi(H,p,{email,cap:CAP,mid},true,active);return {status:200,...res};},
    verify:async()=>{const a=await active();H.check(a.includes(CAP)&&a.includes('pricing.read'),'P16_CAPABILITY_PG_MISMATCH_GRANT');return proofOf('GRANTED');},pgMsg:'capacite accordee relue en PG'});
   const o1=await step(H,sG);d=o1?null:'P16_PREREQ_'+sG.id;
   const sR=mk(H,p,L,'CAPABILITY_REVOKE',email+'#revoke','retrait de la capacite','Retirer une capacite ramene le collaborateur a son droit de lecture.','PUT team/:membership/capabilities (revoke, UI native V44)',{dead:d,shot:true,
    reconcile:async()=>{const cp=H.store().entries[L+'.'+p.key+'.CAPABILITY_GRANT'];const a=await active();return cp&&H.cpTargetOk(cp)&&!a.includes(CAP)&&a.includes('pricing.read')?proofOf('REVOKED'):null;},
    ui:async()=>{await H.ensureBrowser();await route();const res=await capabilityUi(H,p,{email,cap:CAP,mid},false,active);return {status:200,...res};},
    verify:async()=>{const a=await active();H.check(!a.includes(CAP)&&JSON.stringify(a)===JSON.stringify(['pricing.read']),'P16_CAPABILITY_PG_MISMATCH_REVOKE');return proofOf('REVOKED');},pgMsg:'capacite retiree relue en PG (etat initial restaure)'});
   await step(H,sR);
  }catch(e){const r=H.reasonOf(e);H.report.rows.push({id:L+'.'+p.key+'.CAPABILITY_PRECONDITION',lot:L,perim:p.key,kind:'CAPABILITY_PRECONDITION',state:/^P16_REF_NOT_FOUND/.test(r)||e.blocked?'BLOCKED':'FAIL',reason:r});H.log('BLOCKED',L+' '+p.key+' droits — '+r);}
  finally{await H.switchActor(null);}
 }
}
async function run5(H){await run5Network(H);await run5Capabilities(H);}
async function run5Network(H){
 const L='P16.5';
 for(const p of H.PERIMS.filter(H.sel)){
  H.log('PERIMETRE','=== '+L+' '+p.name+' ===');await H.switchActor(RR.operatorEmail(p.market));
  const mid=await H.marketId(p.market);
  const rName='P16 '+p.name+' Relais'+(H.rs?' R'+H.rs:''),vName='P16 '+p.name+' Prestataire'+(H.rs?' R'+H.rs:'');
  const uniq=(rows,n)=>{if(rows.length>1)throw Object.assign(new Error('P16_REF_AMBIGUOUS_'+n),{p16:'P16_REF_AMBIGUOUS_'+n});return rows[0]||null;};
  const relRow=async()=>uniq((await H.db.query('SELECT id,name,is_active,phone,market_id FROM relais WHERE name=$1 AND market_id=$2',[rName,mid])).rows,'RELAIS');
  const provRow=async()=>uniq((await H.db.query('SELECT id,name,status,phone,market_id FROM providers WHERE name=$1 AND market_id=$2',[vName,mid])).rows,'PROVIDER');
  const act=async(F,name,label,re)=>{const b=F.locator('xpath=//*[normalize-space()="'+name+'"]/ancestor::*[.//button[normalize-space()="'+label+'"]][1]//button[normalize-space()="'+label+'"]').first();await b.waitFor({timeout:15000});return netSubmit(H,b);};
  let d=null;
  const sRc=mk(H,p,L,'RELAIS_CREATE',rName,'creation d\'un relais','Le relais est un point de retrait local rattache a un seul marche.','POST network/relais (network.create)',{shot:true,
   reconcile:async()=>{const r=await relRow();return r&&{id:r.id,name:r.name,market_id:r.market_id};},
   ui:async()=>{await H.ensureBrowser();H.cur.market=p.market;const F=await findNetwork(H,p,'+ Ajouter un relais');await F.getByRole('button',{name:'+ Ajouter un relais'}).click();const c=F.locator('xpath=//*[./strong[normalize-space()="Ajouter un relais"]]').first();
    await c.getByLabel('Nom du relais').fill(rName);await c.getByLabel('Agent responsable').fill('Agent P16');await c.getByLabel('Téléphone').fill(NETPHONE[p.key]);await c.getByLabel('Adresse').fill('Adresse recette P16');
    const isl=c.locator('[data-island-select]');if(await isl.count()){const o=(await isl.locator('option').evaluateAll(os=>os.map(x=>x.value))).filter(Boolean);if(!o.length)throw Object.assign(new Error('P16_NO_ISLAND_OPTION'),{p16:'P16_NO_ISLAND_OPTION'});await isl.selectOption(o[0]);}else{const z=c.getByLabel('Île / zone');if(await z.count())await z.fill('Recette P16');}
    return netSubmit(H,c.getByRole('button',{name:'Créer le relais'}));},
   verify:async()=>{const r=await relRow();H.check(r&&r.is_active===true&&String(r.market_id)===String(mid),'P16_PG_RELAIS_MISMATCH');return {id:r.id,name:r.name,market_id:r.market_id};},pgMsg:'relais present, actif et rattache au marche'});
  const o1=await step(H,sRc);d=o1?null:'P16_PREREQ_'+sRc.id;
  const sRs=mk(H,p,L,'RELAIS_SUSPEND',rName+'#suspend','suspension du relais','Suspendre retire le relais des parcours sans effacer son historique.','POST network/relais/:id/suspend (network.suspend)',{dead:d,shot:true,
   reconcile:async()=>{const cp=H.store().entries[L+'.'+p.key+'.RELAIS_SUSPEND'];if(H.cpTargetOk(cp))return cp.proof.fields;const r=await relRow();return r&&r.is_active===false?{id:r.id,is_active:false}:null;},
   ui:async()=>{const F=await findNetwork(H,p,'Ajouter un relais');return act(F,rName,'Suspendre');},
   verify:async()=>{const r=await relRow();H.check(r&&r.is_active===false,'P16_PG_RELAIS_NOT_SUSPENDED');return {id:r.id,is_active:false};},pgMsg:'relais suspendu en PG'});
  const o2=await step(H,sRs);
  const sRa=mk(H,p,L,'RELAIS_ACTIVATE',rName+'#activate','reactivation du relais','Reactiver remet le relais dans les parcours.','POST network/relais/:id/activate (network.update)',{dead:o2?null:'P16_PREREQ_'+sRs.id,shot:true,
   reconcile:async()=>{const cp=H.store().entries[L+'.'+p.key+'.RELAIS_ACTIVATE'];const r=await relRow();return cp&&r&&r.is_active===true?{id:r.id,is_active:true}:null;},
   ui:async()=>{const F=await findNetwork(H,p,'Ajouter un relais');return act(F,rName,'Réactiver');},
   verify:async()=>{const r=await relRow();H.check(r&&r.is_active===true,'P16_PG_RELAIS_NOT_ACTIVE');return {id:r.id,is_active:true};},pgMsg:'relais reactive en PG'});
  await step(H,sRa);
  const sPc=mk(H,p,L,'PROVIDER_CREATE',vName,'creation d\'un prestataire','Le prestataire est un intervenant local rattache a un seul marche.','POST network/providers (provider.manage)',{shot:true,
   reconcile:async()=>{const r=await provRow();return r&&{id:r.id,name:r.name,market_id:r.market_id};},
   ui:async()=>{await H.ensureBrowser();H.cur.market=p.market;const F=await findNetwork(H,p,'+ Ajouter un prestataire');await F.getByRole('button',{name:'+ Ajouter un prestataire'}).click();const c=F.locator('xpath=//*[./strong[normalize-space()="Ajouter un prestataire"]]').first();
    await c.getByPlaceholder('Nom du prestataire').fill(vName);await c.getByPlaceholder('Téléphone').fill(NETPHONE[p.key]);return netSubmit(H,c.getByRole('button',{name:'Ajouter',exact:true}));},
   verify:async()=>{const r=await provRow();H.check(r&&String(r.market_id)===String(mid)&&['pending','active'].includes(r.status),'P16_PG_PROVIDER_MISMATCH');return {id:r.id,name:r.name,market_id:r.market_id};},pgMsg:'prestataire present (en attente d\'activation native) et rattache au marche'});
  const o3=await step(H,sPc);d=o3?null:'P16_PREREQ_'+sPc.id;
  const sPi=mk(H,p,L,'PROVIDER_ACTIVATE_INITIAL',vName+'#activate-initial','activation initiale du prestataire','Un prestataire cree est en attente : l\'activation native le rend mobilisable.','POST network/providers/:id/activate (provider.manage)',{dead:d,shot:true,
   reconcile:async()=>{const r=await provRow();return r&&r.status!=='pending'?{id:r.id,activated:true}:null;},
   ui:async()=>{const F=await findNetwork(H,p,'Ajouter un prestataire');return act(F,vName,'Activer');},
   verify:async()=>{const r=await provRow();H.check(r&&r.status==='active','P16_INITIAL_ACTIVATION_FAILED');return {id:r.id,activated:true};},pgMsg:'prestataire active nativement, relu en PG'});
  const o3b=await step(H,sPi);d=o3b?null:'P16_PREREQ_'+sPi.id;
  const sPs=mk(H,p,L,'PROVIDER_SUSPEND',vName+'#suspend','suspension du prestataire','Un prestataire suspendu n\'est plus mobilisable.','POST network/providers/:id/suspend',{dead:d,shot:true,
   reconcile:async()=>{const cp=H.store().entries[L+'.'+p.key+'.PROVIDER_SUSPEND'];if(H.cpTargetOk(cp))return cp.proof.fields;const r=await provRow();return r&&r.status==='suspended'?{id:r.id,status:'suspended'}:null;},
   ui:async()=>{const F=await findNetwork(H,p,'Ajouter un prestataire');return act(F,vName,'Suspendre');},
   verify:async()=>{const r=await provRow();H.check(r&&r.status==='suspended','P16_PG_PROVIDER_NOT_SUSPENDED');return {id:r.id,status:r.status};},pgMsg:'prestataire suspendu en PG'});
  const o4=await step(H,sPs);
  const sPa=mk(H,p,L,'PROVIDER_ACTIVATE',vName+'#activate','reactivation du prestataire','Reactiver le rend de nouveau mobilisable.','POST network/providers/:id/activate',{dead:o4?null:'P16_PREREQ_'+sPs.id,shot:true,
   reconcile:async()=>{const cp=H.store().entries[L+'.'+p.key+'.PROVIDER_ACTIVATE'];const r=await provRow();return cp&&r&&r.status==='active'?{id:r.id,status:'active'}:null;},
   ui:async()=>{const F=await findNetwork(H,p,'Ajouter un prestataire');return act(F,vName,'Activer');},
   verify:async()=>{const r=await provRow();H.check(r&&r.status==='active','P16_PG_PROVIDER_NOT_ACTIVE');return {id:r.id,status:r.status};},pgMsg:'prestataire reactive en PG'});
  await step(H,sPa); await H.switchActor(null);
  // team read (central legit) vs PG membership/capabilities
  const sT=mk(H,p,L,'TEAM_READ','team#'+p.key,'lecture equipe et responsabilites (central)','La matrice equipe montre qui detient quelles capacites sur le marche ; elle doit refleter la base.','GET /api/market-delegation/markets/:m/team',{
   readOnly:true,reconcile:async()=>null,uiNote:false,
   ui:async()=>{await H.ensureBrowser();const r=await H.ctx().request.get(H.T.base+'/api/market-delegation/markets/'+p.market+'/team',{maxRedirects:0});return {status:r.status(),body:await r.json().catch(()=>null)};},
   verify:async res=>{H.check(res.status===200&&res.body&&Array.isArray(res.body.members)&&res.body.market&&res.body.market.code===p.market,'P16_TEAM_READ_CONTRACT');
    const {rows}=await H.db.query("SELECT am.id,coalesce(array_agg(mc.capability ORDER BY mc.capability) FILTER (WHERE mc.capability IS NOT NULL AND mc.revoked_at IS NULL),'{}') AS caps FROM assignment_memberships am JOIN market_operating_assignments a ON a.id=am.assignment_id LEFT JOIN membership_capabilities mc ON mc.membership_id=am.id WHERE a.id=$1 GROUP BY am.id",[res.body.assignment_id]);
    const pg=new Map(rows.map(r=>[r.id,r.caps.join(',')])),api=new Map(res.body.members.map(m=>[m.membership_id,[...(m.capabilities||[])].sort().join(',')]));
    H.check(pg.size===api.size&&[...pg].every(([k,v])=>api.get(k)===v),'P16_TEAM_PG_MISMATCH');return {members:pg.size};},pgMsg:'membres et capacites de l\'API identiques a PG'});
  await step(H,sT);
 }
}

// ===================== P16.6 =====================
async function run6(H){
 const L='P16.6',{request}=H.requireRt()('playwright');
 const snapBefore=await H.snapshot();
 const {rows}=await H.db.query("SELECT DISTINCT u.id,u.email,u.role,m.code FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id JOIN assignment_memberships am ON am.user_id=u.id AND am.status='ACTIVE' JOIN market_operating_assignments a ON a.id=am.assignment_id AND a.status='ACTIVE' JOIN markets m ON m.id=a.market_id WHERE u.role='market_operator' AND u.email LIKE 'p16.viewer.%@komerce.test' AND u.email=ANY($1::text[]) ORDER BY u.email,m.code",[Object.keys(H.vault)]);
 const acc=new Map();for(const r of rows){if(!acc.has(r.id))acc.set(r.id,{...r,markets:[]});acc.get(r.id).markets.push(r.code);}
 const markets=H.PERIMS.filter(x=>x.market);
 const push=(p,kind,state,detail,reason)=>{const r={id:L+'.'+p.key+'.'+kind,lot:L,perim:p.key,kind,state,detail,...(reason?{reason}:{})};H.report.rows.push(r);H.log(state==='PASS'?'PASS PG':state,r.id+(reason?' — '+reason:'')+(detail?' | '+JSON.stringify(detail).slice(0,160):''));};
 const centerOf=async(p)=>(await H.db.query('SELECT c.id FROM economic_cost_centers c WHERE c.code=$1 AND c.market_id IS NOT DISTINCT FROM $2::uuid',[H.codeOf(p,'CENTER',H.rs),await H.marketId(p.market)])).rows[0]||null;
 const intr=async()=>(await H.db.query("SELECT (SELECT count(*) FROM economic_cost_centers WHERE code LIKE 'P16\\_INTRUSION\\_%')::int+(SELECT count(*) FROM economic_cost_families WHERE code LIKE 'P16\\_USURP\\_%')::int AS n")).rows[0].n;
 const adm=H.actor();const aCtx=await request.newContext({baseURL:H.T.base});
 try{
  const al=await aCtx.post('/api/auth/login',{data:{email:adm.email,password:adm.password},headers:{Origin:H.T.base},maxRedirects:0});H.check(al.status()===200,'P16_LOGIN_FAILED');
  // central: group scope lists only Groupe P16 references, market scope only its own
  for(const p of H.PERIMS){
   try{const r=await aCtx.get(pre(p)+'/cost-centers?periodStart=2026-12-01',{maxRedirects:0}),j=await r.json();H.check(r.status()===200,'P16_CENTRAL_READ_'+r.status());
    const codes=(j.centers||[]).map(c=>c.code).filter(c=>/^P16_/.test(c));const foreign=codes.filter(c=>!c.startsWith('P16_'+p.key+'_')&&!/^P16_(INTRUSION|USURP)/.test(c));
    H.check(!foreign.length,'P16_CENTRAL_CONSOLIDATION_LEAK');push(p,'CENTRAL_SCOPE_NO_LEAK','PASS',{p16Centers:codes.length});}
   catch(e){push(p,'CENTRAL_SCOPE_NO_LEAK','FAIL',null,H.reasonOf(e));}
  }
  for(const p of markets){
   const rival=markets.find(x=>x.key!==p.key),rivalCenter=await centerOf(rival);
   const actor=[...acc.values()].find(x=>x.markets.length===1&&x.markets[0]===p.key);
   if(!actor){push(p,'ACTOR','BLOCKED',null,'P16_ACTOR_MONOMARKET_TEST_ACCOUNT_MISSING');continue;}
   const ctx=await request.newContext({baseURL:H.T.base});
   try{
    const lg=await ctx.post('/api/auth/login',{data:{email:actor.email,password:H.vault[actor.email].password},headers:{Origin:H.T.base},maxRedirects:0});H.check(lg.status()===200,'P16_LOGIN_FAILED');
    const caps=(await (await ctx.get('/api/market-delegation/session/capabilities')).json()).markets?.find(m=>m.market_code===p.key)?.capabilities||[];
    const before=await H.snapshot();
    const chk=async(kind,fn)=>{try{const r=await fn();push(p,kind,'PASS',r);}catch(e){push(p,kind,/^P16_(PREREQ|SKIP)/.test(H.reasonOf(e))?'BLOCKED':'FAIL',null,H.reasonOf(e));}};
    await chk('READ_OWN_SCOPE',async()=>{if(!caps.includes('pricing.read'))throw Object.assign(new Error('P16_PREREQ_PRICING_READ_NOT_GRANTED'),{p16:'P16_PREREQ_PRICING_READ_NOT_GRANTED'});
     const r=await ctx.get(pre(p)+'/cost-centers?periodStart=2026-12-01',{maxRedirects:0}),j=await r.json();H.check(r.status()===200,'P16_OWN_READ_'+r.status());
     const codes=(j.centers||[]).map(c=>c.code).filter(c=>/^P16_/.test(c));H.check(codes.every(c=>c.startsWith('P16_'+p.key+'_')),'P16_OWN_READ_LEAK');return {p16Centers:codes.length};});
    await chk('READ_RIVAL_REFUSED',async()=>{const r=await ctx.get(pre(rival)+'/cost-centers?periodStart=2026-12-01',{maxRedirects:0});H.check([403,404].includes(r.status()),'P16_CROSS_READ_NOT_REFUSED_'+r.status());return {status:r.status()};});
    await chk('READ_GROUP_REFUSED',async()=>{const r=await ctx.get(pre({market:null})+'/cost-centers?periodStart=2026-12-01',{maxRedirects:0});H.check([401,403,404].includes(r.status()),'P16_GROUP_READ_NOT_REFUSED_'+r.status());return {status:r.status()};});
    await chk('WRITE_RIVAL_REFUSED',async()=>{const r=await ctx.post(pre(rival)+'/cost-centers/references',{data:{kind:'CENTER',code:'P16_INTRUSION_'+p.key,label:'Intrusion '+p.key,reason:'Qualification P16.6 negatif'},headers:{Origin:H.T.base},maxRedirects:0});
     H.check(r.status()>=400&&r.status()<500,'P16_CROSS_WRITE_NOT_REFUSED_'+r.status());return {status:r.status()};});
    await chk('USURPATION_RIVAL_CENTER',async()=>{if(!rivalCenter)throw Object.assign(new Error('P16_PREREQ_RIVAL_P16_CENTER_ABSENT'),{p16:'P16_PREREQ_RIVAL_P16_CENTER_ABSENT'});
     const r=await ctx.post(pre(p)+'/cost-centers/references',{data:{kind:'FAMILY',centerId:rivalCenter.id,marketCode:rival.key,code:'P16_USURP_'+p.key,label:'Usurpation '+p.key,reason:'Qualification P16.6 negatif'},headers:{Origin:H.T.base},maxRedirects:0});
     H.check(r.status()>=400&&r.status()<500,'P16_USURPATION_NOT_REFUSED_'+r.status());return {status:r.status()};});
    await chk('WRITE_OWN_WITHOUT_CAPABILITY',async()=>{if(caps.includes('pricing.cost_component.update'))throw Object.assign(new Error('P16_SKIP_CAPABILITY_GRANTED_WRITE_NOT_ATTEMPTED'),{p16:'P16_SKIP_CAPABILITY_GRANTED_WRITE_NOT_ATTEMPTED'});
     const r=await ctx.post(pre(p)+'/cost-centers/references',{data:{kind:'CENTER',code:'P16_INTRUSION_OWN_'+p.key,label:'Intrusion '+p.key,reason:'Qualification P16.6 negatif'},headers:{Origin:H.T.base},maxRedirects:0});
     H.check(r.status()===403,'P16_NOCAP_WRITE_NOT_REFUSED_'+r.status());return {status:r.status()};});
    const after=await H.snapshot(),drift=Object.keys(before).filter(k=>JSON.stringify(before[k])!==JSON.stringify(after[k]));
    push(p,'PG_UNCHANGED_AFTER_REFUSALS',drift.length||await intr(p)?'FAIL':'PASS',{drift},drift.length?'P16_PG_CHANGED_AFTER_REFUSAL':null);
   }catch(e){push(p,'SESSION','FAIL',null,H.reasonOf(e));}finally{await ctx.dispose();}
  }
 }finally{await aCtx.dispose();}
 const snapAfter=await H.snapshot(),d=Object.keys(snapBefore).filter(k=>JSON.stringify(snapBefore[k])!==JSON.stringify(snapAfter[k]));
 push({key:'GLOBAL'},'SNAPSHOT_IDENTICAL',d.length?'FAIL':'PASS',{tables:Object.keys(snapBefore).length,drift:d},d.length?'P16_SNAPSHOT_DRIFT':null);
}

// ===================== P16.7 =====================
async function run7(H){
 const L='P16.7',entries=Object.entries(H.store().entries);let bad=[];
 for(const [id,cp] of entries){const ok=H.cpTargetOk(cp)&&cp.proof&&H.sha(cp.proof.fields)===cp.proof.hash&&cp.business&&cp.contract;if(!ok)bad.push(id);}
 const r={id:L+'.CHECKPOINTS_INTEGRITY',lot:L,kind:'CHECKPOINTS',state:bad.length?'FAIL':'PASS',detail:{entries:entries.length,invalid:bad},...(bad.length?{reason:'P16_CHECKPOINT_INTEGRITY'}:{})};H.report.rows.push(r);
 H.log(bad.length?'FAIL':'PASS PG','P16.7 checkpoints lies a cible+id+contrat+preuve : '+entries.length+' verifies, '+bad.length+' invalides');
 const notPass=H.report.rows.filter(x=>!['PASS','ACQUIS'].includes(x.state)&&x.lot!==L);
 const res=notPass.filter(x=>x.state==='RESERVE'),blk=notPass.filter(x=>x.state==='BLOCKED'),fl=notPass.filter(x=>x.state==='FAIL');
 H.report.reserveList={reserves:res.map(x=>({id:x.id,reason:x.reason})),blocked:blk.map(x=>({id:x.id,reason:x.reason})),failed:fl.map(x=>({id:x.id,reason:x.reason}))};
 H.log('RESERVES','P16.7 reserves='+res.length+' bloques='+blk.length+' echecs='+fl.length+' (liste exacte dans report.json > reserveList et P16-consolidated.json)');
}
// Repli natif : ouvert tel quel ; converti par V44 (data-v44-collapse=lifted) : le <summary> est le bouton explicite, le contenu passe dans l'atelier contextuel (section[data-v44-lifted] titree comme le bouton) ou reste dans le bloc (mode en ligne). Renvoie le conteneur qui porte le contenu.
const unfold=async(d)=>{if(await d.evaluate(n=>n.open))return d;const sum=d.locator('xpath=./summary').first(),label=(await sum.innerText()).replace(/\s+/g,' ').trim(),lifted=(await d.getAttribute('data-v44-collapse'))==='lifted';await sum.click();if(!lifted)return d;const box=d.locator('xpath=ancestor::body//section[@data-v44-lifted][./h4[normalize-space()="'+label+'"]]').first();for(let i=0;i<20;i++){if(await box.count())return box;if(await d.locator('xpath=./div[contains(@class,"kmc-v44-lifted-inline")]').count())return d;await new Promise(r=>setTimeout(r,250));}throw Object.assign(new Error('P16_FOLD_NOT_OPENED'),{p16:'P16_FOLD_NOT_OPENED:'+label.slice(0,40)});};
module.exports={_autoLocParams:autoLocParams,_unfold:unfold,run4Loc,run4Ergo,run3,run4,run4Eco,run5,run5Network,run5Capabilities,run6,run7,_step:step,_mk:mk,_historyReconcile:historyReconcile,_ui:{openPost,formByTitle,fillIf,BRE,CRE,ARE,MRE,scaled,pre},_eco:{ecoPg,ecoGet,ecoPost,ecoStable,openEcoPolicyForm,openEcoStepForm}};
