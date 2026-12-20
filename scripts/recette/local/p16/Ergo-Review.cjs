/** @komerce-arch-lite
 * @role local-recipe-ergo-review-p16
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Revue ERGO desktop 1440 des 10 postes sur P16 : vrai profil par reference fonctionnelle, poste ouvert, atelier natif, garde de brouillon, scanner Hub coherent, absence de chevauchement, robustesse de la recomposition DOM (inventaire des actions natives avant/apres v44-postes.js). LECTURE SEULE : PG en lecture seule, navigateur sans aucune ecriture, aucune creation de compte, aucun SQL d'ecriture.
 * @impact-areas recette, ergonomie, safety
 */
'use strict';
const path=require('node:path'),fs=require('node:fs');
const MSG_GUARD='saisies non enregistr';

// ---------------------------------------------------------------- verdicts purs (testables sans navigateur)
const rectsIntersect=(a,b)=>!!a&&!!b&&a[0]<b[2]&&b[0]<a[2]&&a[1]<b[3]&&b[1]<a[3];
/** Scanner : le libelle d'etat, le bouton visible et la ligne d'etat disent la meme chose. snap = {states:[txt],toggles:[txt],input:bool,status:txt}. */
function scannerVerdict(snap){
 if(!snap)return {state:'NA'};
 const st=(snap.states||[]).join('|'),tg=(snap.toggles||[]).join('|'),off=/Scanner désactivé/.test(st),on=/Prêt à recevoir un scan/.test(st);
 if(off===on)return {state:'FAIL',reason:'P16_REVIEW_SCANNER_STATE_LABEL_AMBIGUOUS',detail:snap};
 if(off&&(!/Activer le scanner/.test(tg)||/Désactiver/.test(tg)||snap.input))return {state:'FAIL',reason:'P16_REVIEW_SCANNER_OFF_BUT_BUTTON_OR_INPUT_ON',detail:snap};
 if(on&&(!/Désactiver/.test(tg)||/Activer le scanner/.test(tg)||!snap.input))return {state:'FAIL',reason:'P16_REVIEW_SCANNER_ON_BUT_BUTTON_OR_INPUT_OFF',detail:snap};
 if(off&&/Prêt/.test(snap.status||''))return {state:'FAIL',reason:'P16_REVIEW_SCANNER_STATUS_LINE_CONTRADICTS_STATE',detail:snap};
 if(on&&/Scanner désactivé/.test(snap.status||''))return {state:'FAIL',reason:'P16_REVIEW_SCANNER_STATUS_LINE_CONTRADICTS_STATE',detail:snap};
 return {state:'PASS',detail:{label:off?'off':'on'}};
}
/** Inventaire avant/apres : multiset de signatures ; manque = action native perdue, surplus = duplication. */
function inventoryDiff(before,after){
 const cnt=l=>l.reduce((m,k)=>(m[k]=(m[k]||0)+1,m),{}),b=cnt(before||[]),a=cnt(after||[]),lost=[],extra=[];
 for(const k of new Set([...Object.keys(b),...Object.keys(a)])){const d=(a[k]||0)-(b[k]||0);if(d<0)lost.push({sig:k,missing:-d});else if(d>0)extra.push({sig:k,extra:d});}
 return {ok:!lost.length&&!extra.length,lost,extra};
}
/** Noeuds natifs attendus : presents exactement une fois apres la recomposition quand ils l'etaient avant. */
function nativeNodesVerdict(expected,before,after){
 const bad=[];for(const s of expected||[]){const n0=before[s]||0,n1=after[s]||0;if(n0>0&&n1!==n0)bad.push({selector:s,before:n0,after:n1});else if(n0===1&&n1!==1)bad.push({selector:s,before:n0,after:n1});}
 return {ok:!bad.length,bad};
}
function aggregate(rows){
 const st=rows.map(r=>r.state);
 if(st.includes('FAIL'))return 'FAIL';if(st.includes('BLOCKED'))return 'BLOCKED';if(st.includes('NOT_EXECUTED'))return 'NOT_EXECUTED';return 'PASS';
}
const EXIT_OF={PASS:0,NOT_EXECUTED:10,FAIL:20,BLOCKED:30};
/** Reference fonctionnelle d'un profil : role + compte du coffre actif sur P16 ; jamais de creation. cands = [{id,email,role,g}] deja filtres par role et coffre. */
function pickProfile(poste,cands,explicit){
 if(explicit){const c=cands.find(x=>x.email===explicit);return c?{profile:c}:{error:'P16_PROFILE_EXPLICIT_NOT_ELIGIBLE_'+poste.key+' : '+explicit+' absent du coffre/P16 ou de role '+poste.roles.join('/')+' (aucun repli implicite)'};}
 if(!cands.length)return {error:'P16_PROFILE_ABSENT_'+poste.key+' : aucun compte de role '+poste.roles.join('/')+' dans le coffre et sur P16 (aucune creation implicite)'};
 let c=cands;
 if(poste.prefer){const m=c.filter(x=>poste.prefer.test(x.email));if(m.length)c=m;}
 if(poste.central)c=[...c].sort((x,y)=>(y.g?1:0)-(x.g?1:0)||x.email.localeCompare(y.email)).slice(0,1);
 if(c.length>1)return {error:'P16_PROFILE_AMBIGUOUS_'+poste.key+' : '+c.length+' comptes candidats ('+c.map(x=>x.email).join(', ')+')'};
 return {profile:c[0]};
}

// ---------------------------------------------------------------- registre des 10 postes (references fonctionnelles)
const click=(re)=>({click:re});
const POSTES=Object.freeze([
 {key:'economie',name:'Economie',roles:['market_operator'],prefer:/^e2e\.market\.operator\.km@/,url:'/admin/workspaces/pricing?market=KM',ready:'.kmc-economic-cockpit',
  atelier:{steps:[click(/^Centres de coûts/),click(/^\+ Centre$/)],expect:'.kmc-economic-cockpit form input[name=label]'},
  draft:{field:'.kmc-economic-cockpit form input[name=label]',steps:[click(/^Centres de coûts/),click(/^\+ Centre$/)],switch:'.kmc-v13-nav button',switchText:/^Activité/}},
 {key:'responsable-marche',name:'Responsable Marche',roles:['market_operator'],prefer:/^e2e\.market\.operator\.km@/,url:'/admin/users?market=KM',ready:'.kmc-market-workbench',
  atelier:{steps:[click(/^\+ Inviter un collaborateur$/)],expect:'.kmc-market-atelier-slot .kmc-team-invite'},
  draft:{url:'/admin/providers?market=KM',field:'.kmc-market-atelier-slot input[type=text]',steps:[click(/^\+ Ajouter un relais$/)],switch:'button',switchText:/^\+ Ajouter un prestataire$/}},
 {key:'agent-hub',name:'Agent Hub',roles:['agent_hub'],url:'/admin/hub',ready:'.kmc-hub-app',scanner:true,focusToggle:true,
  composed:{id:'hub',native:['.kmc-hub-po-v8-topline','.kmc-hub-po-v8-tabs','.kmc-hub-po-v8-chrome','.kmc-hub-po-v8-board','.kmc-hub-scanner-host','.kmc-hub-po-v8-panels']},
  atelier:{steps:[click(/^Activer le scanner$/)],expect:'.kmc-market-atelier-slot .kmc-hub-scanner-input'},
  draft:{field:'.kmc-market-atelier-slot .kmc-hub-scanner-input',steps:[click(/^Activer le scanner$/)],switch:'.kmc-hub-po-v8-chrome button',switchText:/^Historique PO/}},
 {key:'relais',name:'Relais',roles:['agent_relais'],url:'/admin/relais-live?view=execute&market=KM',ready:'.kmc-market-workbench[data-v44-poste=relais],.kmc-relay-execution-jumpbar',focusToggle:true,
  composed:{id:'relais',native:['.kmc-relay-execution-jumpbar','.kmc-relay-next','.kmc-relay-space-search']},
  atelier:{steps:[],expect:'.kmc-market-atelier-slot [id^=relay-execution-]:not([hidden])'},
  draft:{field:'.kmc-market-atelier-slot .kmc-relay-box-reader input',steps:[],switch:'.kmc-relay-execution-jump',switchText:/Encaisser/}},
 {key:'finance',name:'Finance',roles:['finance'],url:'/admin/workspaces/accounting',ready:'.kmc-workspace-tabs',
  composed:{id:'finance',steps:[click(/^Garde des espèces/)],native:['.kmc-workspace-tabs','.kmc-workspace-decision-overview']},
  atelier:{steps:[click(/^Garde des espèces/)],expect:'.kmc-market-atelier-slot textarea,.kmc-market-atelier-slot input,.kmc-market-atelier-slot select'},
  draft:{field:'.kmc-market-atelier-slot textarea,.kmc-market-atelier-slot input[type=date]',steps:[click(/^Garde des espèces/)],switch:'.kmc-workspace-tab',switchText:/^Journal/}},
 {key:'transitaire',name:'Transitaire',roles:['agent_transitaire'],url:'/admin/workspaces/shipping-customs?market=KM',ready:'.kmc-transit-v42,.kmc-import-runtime',scanner:true,focusToggle:true,
  composed:{id:'transitaire',native:['.kmc-hub-journey','.kmc-transit-v42-card','.kmc-journey-panel','.kmc-hub-scanner-host']},
  atelier:{steps:[click(/^Activer le scanner$/)],expect:'.kmc-market-atelier-slot .kmc-hub-scanner-input'},
  draft:{field:'.kmc-market-atelier-slot .kmc-hub-scanner-input',steps:[click(/^Activer le scanner$/)],switch:'.kmc-journey-tab',switchText:/./}},
 {key:'sourcing',name:'Sourcing',roles:['sourcing'],url:'/admin/workspaces/sourcing?mode=manual',ready:'.kmc-sourcing-tabs',
  composed:{id:'sourcing',native:['.kmc-sourcing-tabs','.kmc-workspace-metrics','#kmc-sourcing-panel-candidates','#kmc-sourcing-panel-imports']},
  atelier:{steps:[click(/^Import manuel$/)],expect:'.kmc-market-atelier-slot select,.kmc-market-atelier-slot textarea,.kmc-market-atelier-slot input'},
  draft:null,draftWhy:'poste sans declencheur de changement d\'atelier (registre et atelier affiches ensemble, aucun brouillon perdu au changement)'},
 {key:'direction-hub',name:'Direction Hub',roles:['admin'],central:true,url:'/admin/hub?view=direction',ready:'.kmc-hub-app',focusToggle:true,
  composed:{id:'hub',native:['.kmc-hub-po-v8-topline','.kmc-hub-po-v8-tabs','.kmc-hub-po-v8-chrome','.kmc-hub-po-v8-board','.kmc-hub-po-v8-panels']},
  atelier:{steps:[],expect:'.kmc-market-atelier'},
  draft:null,draftWhy:'poste de pilotage Hub : aucun champ de saisie dans l\'atelier (lecture)'},
 {key:'administration',name:'Administration',roles:['admin'],central:true,url:'/admin/users',ready:'.kmc-market-workbench',
  atelier:{steps:[click(/^\+ Inviter un responsable/)],expect:'.kmc-market-atelier-slot form'},
  draft:{field:'.kmc-market-atelier-slot form input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([data-v44-search])',steps:[click(/^\+ Inviter un responsable/)],switch:'button',switchText:/^(Gérer les périmètres|Modifier le périmètre)/}},
 {key:'direction-groupe',name:'Direction Groupe',roles:['admin'],central:true,url:'/admin/pilotage',ready:'.kmc-decision-dashboard,.kmc-dashboard-header',
  composed:{id:'groupe',native:['#pilotage-clocks','#pilotage-markets','#pilotage-access','#pilotage-flow-health','#pilotage-value-chain','.kmc-dashboard-header']},
  atelier:{steps:[],expect:'.kmc-market-atelier-slot #pilotage-markets,.kmc-market-atelier-slot #pilotage-access'},
  draft:null,draftWhy:'poste de pilotage en lecture : aucun brouillon possible'},
]);

// ---------------------------------------------------------------- scripts executes dans la page
const VIS=`const vis=e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return r.width>0&&r.height>0&&c.display!=='none'&&c.visibility!=='hidden'&&!e.closest('[hidden]');};`;
const SCANNER_FN=new Function('return ('+(()=>{
 const vis=e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return r.width>0&&r.height>0&&c.display!=='none'&&c.visibility!=='hidden'&&!e.closest('[hidden]');};
 const root=document.querySelector('[data-hub-scanner]');if(!root)return null;
 const dock=root.parentElement?[...root.parentElement.querySelectorAll('[data-hub-scanner-dock]')]:[];
 const scope=[root,...dock];
 const q=s=>scope.flatMap(r=>[...r.querySelectorAll(s)]).filter(vis);
 const st=root.querySelector('[data-hub-scanner-status]');
 return {states:q('[data-hub-scanner-state]').map(e=>e.textContent.trim()),toggles:q('[data-hub-scanner-toggle]').map(e=>e.textContent.trim()),input:q('.kmc-hub-scanner-input').length>0,status:st?st.textContent.trim():''};
}).toString()+')')();
const INVENTORY_FN=new Function('return ('+(()=>{
 const vis=e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return c.display!=='none'||r.width>0;};
 const sel='button,a[href],summary,input,select,textarea,form';
 const skip=e=>e.hasAttribute('data-v44-search')||e.classList.contains('kmc-v44-select-search')||e.closest('.kmc-market-atelier-title');
 const sig=e=>{
  const d=[...e.attributes].filter(a=>/^data-(?!v44|v44-)/.test(a.name)&&a.name!=='data-v44-touched').map(a=>a.name+'='+a.value).sort().join(';');
  const t=['BUTTON','SUMMARY','A'].includes(e.tagName)?(e.textContent||'').replace(/\d+/g,'#').replace(/\s+/g,' ').trim().slice(0,40):'';
  return [e.tagName,e.type||'',e.name||'',e.id||'',d,t,e.tagName==='A'?(e.getAttribute('href')||'').replace(/\d+/g,'#').slice(0,60):''].join('|');
 };
 return [...document.querySelectorAll(sel)].filter(e=>!skip(e)).map(sig);
}).toString()+')')();
const rect=e=>{const r=e.getBoundingClientRect();return [Math.round(r.left),Math.round(r.top),Math.round(r.right),Math.round(r.bottom)];};
const OVERLAP_FN=new Function('return ('+(()=>{
 const vis=e=>{const r=e.getBoundingClientRect(),c=getComputedStyle(e);return r.width>0&&r.height>0&&c.display!=='none'&&c.visibility!=='hidden'&&!e.closest('[hidden]');};
 const rc=e=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.right,r.bottom];};
 return {toggles:[...document.querySelectorAll('[data-hub-focus-toggle],.kmc-hub-focus-toggle')].filter(vis).map(e=>({text:e.textContent.trim(),r:rc(e)})),
  ateliers:[...document.querySelectorAll('.kmc-market-atelier')].filter(vis).map(e=>rc(e))};
}).toString()+')')();
const COUNT_FN=new Function('sels','return Object.fromEntries(sels.map(s=>[s,document.querySelectorAll(s).length]));');

// ---------------------------------------------------------------- navigateur (lecture seule)
async function openContext(browser,base,counters){
 const ctx=await browser.newContext({baseURL:base,serviceWorkers:'block',viewport:{width:1440,height:900},locale:'fr-FR'});
 let loginOpen=true;
 await ctx.route('**/*',r=>{const q=r.request(),u=new URL(q.url());
  if(u.origin!==base)return r.abort();
  if(['GET','HEAD','OPTIONS'].includes(q.method()))return r.continue();
  if(q.method()==='POST'&&u.pathname==='/api/auth/login'&&loginOpen){loginOpen=false;return r.continue();}
  counters.blocked.push({method:q.method(),path:u.pathname});return r.abort();});
 return ctx;
}
async function login(ctx,profile){
 const page=await ctx.newPage();page.setDefaultTimeout(20000);
 await page.goto('/login.html?next='+encodeURIComponent('/admin'));
 await page.locator('#email').fill(profile.email);await page.locator('#password').fill(profile.password);
 const pend=page.waitForResponse(r=>r.url().endsWith('/api/auth/login')&&r.request().method()==='POST');
 await page.locator('#btn-submit').click();const status=(await pend).status();
 await page.close();return status;
}
const settle=async(page)=>{await page.waitForLoadState('networkidle').catch(()=>{});await page.waitForTimeout(2000);};
async function frames(page,fn,arg){for(const f of page.frames()){try{const r=await f.evaluate(fn,arg);if(r!=null&&!(Array.isArray(r)&&!r.length))return r;}catch{}}return null;}
async function anyLocator(page,sel){for(const f of page.frames()){const l=f.locator(sel);if(await l.count().catch(()=>0))return l;}return null;}
async function visibleLocator(page,sel,ms=15000){
 const end=Date.now()+ms;
 while(Date.now()<end){for(const f of page.frames()){const l=f.locator(sel);const n=await l.count().catch(()=>0);for(let i=0;i<n;i++){if(await l.nth(i).isVisible().catch(()=>false))return l.nth(i);}}await page.waitForTimeout(400);}
 return null;
}
async function runSteps(page,steps){
 for(const s of steps){
  const end=Date.now()+12000;let done=false;
  while(Date.now()<end&&!done){for(const f of page.frames()){const l=f.locator('button,summary,a.kmc-workspace-action').filter({hasText:s.click});const n=await l.count().catch(()=>0);for(let i=0;i<n&&!done;i++){const c=l.nth(i);if(await c.isVisible().catch(()=>false)){if(await c.isDisabled().catch(()=>false))return {disabled:String(s.click)};await c.click();done=true;}}if(done)break;}if(!done)await page.waitForTimeout(400);}
  if(!done)return {absent:String(s.click)};
  await page.waitForTimeout(700);
 }
 return {ok:true};
}
const fresh=async(ctx,poste,blockPostes)=>{
 const page=await ctx.newPage();page.setDefaultTimeout(20000);const errs=[],dialogs=[];
 page.on('pageerror',e=>errs.push(String(e&&e.message||e).slice(0,160)));
 page.on('dialog',d=>{dialogs.push({type:d.type(),message:d.message()});d.dismiss().catch(()=>{});});
 if(blockPostes)await page.route(/\/v44-postes\.js(\?.*)?$/,r=>r.fulfill({status:200,contentType:'text/javascript',body:''}));
 await page.goto(poste.url,{waitUntil:'domcontentloaded'});await settle(page);
 return {page,errs,dialogs};
};

async function reviewPoste(ctx,poste,out){
 const rows=[],add=(check,state,x={})=>{const r={id:'ERGO.'+poste.key+'.'+check,poste:poste.name,check,state,...x};rows.push(r);out.log(state,r.id+(x.reason?' — '+x.reason:''));return r;};
 // 1. le poste s'ouvre
 let h=await fresh(ctx,poste,false);
 if(/login/.test(h.page.url())){add('OPEN','FAIL',{reason:'P16_REVIEW_REDIRECTED_TO_LOGIN'});await h.page.close();return rows;}
 const ready=await visibleLocator(h.page,poste.ready,20000);
 add('OPEN',ready&&!h.errs.length?'PASS':'FAIL',ready?(h.errs.length?{reason:'P16_REVIEW_JS_ERROR',detail:h.errs.slice(0,3)}:{detail:{url:h.page.url().replace(/^https?:\/\/[^/]+/,'')}}):{reason:'P16_REVIEW_POSTE_NOT_READY',detail:{selector:poste.ready,url:h.page.url().replace(/^https?:\/\/[^/]+/,''),text:String(await h.page.locator('body').innerText().catch(()=>'')).replace(/\s+/g,' ').slice(-160)}});
 if(!ready){await h.page.close();for(const c of ['ATELIER','DRAFT_GUARD','SCANNER','OVERLAP','DOM_ROBUST'])add(c,'NOT_EXECUTED',{reason:'P16_REVIEW_POSTE_NOT_OPEN'});return rows;}
 await h.page.close();
 // 2. atelier natif
 h=await fresh(ctx,poste,false);
 {const r=await runSteps(h.page,poste.atelier.steps);
  if(r.absent)add('ATELIER','FAIL',{reason:'P16_REVIEW_ATELIER_TRIGGER_ABSENT',detail:{action:r.absent}});
  else if(r.disabled)add('ATELIER','NOT_EXECUTED',{reason:'P16_REVIEW_ATELIER_TRIGGER_DISABLED',detail:{action:r.disabled}});
  else{const ex=await visibleLocator(h.page,poste.atelier.expect,8000);add('ATELIER',ex?'PASS':'FAIL',ex?{}:{reason:'P16_REVIEW_ATELIER_NOT_OPENED',detail:{expected:poste.atelier.expect}});}}
 await h.page.close();
 // 3. garde de brouillon
 if(!poste.draft)add('DRAFT_GUARD','NA',{reason:poste.draftWhy});
 else{
  h=await fresh(ctx,poste.draft.url?{...poste,url:poste.draft.url}:poste,false);
  const r=await runSteps(h.page,poste.draft.steps);
  if(r.absent||r.disabled)add('DRAFT_GUARD','NOT_EXECUTED',{reason:'P16_REVIEW_DRAFT_PRELUDE_'+(r.absent?'ABSENT':'DISABLED'),detail:{action:r.absent||r.disabled}});
  else{
   const field=await visibleLocator(h.page,poste.draft.field,8000);
   if(!field)add('DRAFT_GUARD','NOT_EXECUTED',{reason:'P16_REVIEW_NO_DRAFT_FIELD',detail:{selector:poste.draft.field}});
   else{
    const isDate=await field.evaluate(e=>e.type==='date'),val=isDate?'2020-01-02':'brouillon-revue';await field.fill(val);
    let sw=null;const end=Date.now()+8000;
    while(!sw&&Date.now()<end){for(const f of h.page.frames()){const l=f.locator(poste.draft.switch).filter({hasText:poste.draft.switchText});const n=await l.count().catch(()=>0);for(let i=0;i<n&&!sw;i++){const c=l.nth(i);if(await c.isVisible().catch(()=>false)&&!(await c.evaluate((e,sl)=>!!e.closest(sl),'.kmc-market-atelier-slot').catch(()=>false)))sw=c;}if(sw)break;}if(!sw)await h.page.waitForTimeout(400);}
    if(!sw)add('DRAFT_GUARD','NOT_EXECUTED',{reason:'P16_REVIEW_NO_SWITCH_TRIGGER',detail:{selector:poste.draft.switch,text:String(poste.draft.switchText)}});
    else{
     h.dialogs.length=0;await sw.click({noWaitAfter:true}).catch(()=>{});await h.page.waitForTimeout(700);
     const confirms=h.dialogs.filter(d=>d.type==='confirm'&&d.message.includes(MSG_GUARD)),kept=await field.inputValue().catch(()=>null);
     add('DRAFT_GUARD',confirms.length===1&&kept===val?'PASS':'FAIL',confirms.length===1&&kept===val?{}:{reason:confirms.length!==1?'P16_REVIEW_DRAFT_GUARD_NOT_TRIGGERED':'P16_REVIEW_DRAFT_LOST_AFTER_REFUSAL',detail:{confirms:confirms.length,dialogs:h.dialogs.length,kept}});
    }}}
  await h.page.close();
 }
 // 4. scanner Hub
 if(!poste.scanner)add('SCANNER','NA',{reason:'poste sans scanner'});
 else{
  h=await fresh(ctx,poste,false);
  const snaps=[],take=async()=>snaps.push(await frames(h.page,SCANNER_FN));
  await take();
  const tgl=await visibleLocator(h.page,'[data-hub-scanner-toggle]',8000);
  if(!snaps[0]||!tgl)add('SCANNER','NOT_EXECUTED',{reason:'P16_REVIEW_SCANNER_ABSENT_ON_PAGE'});
  else{await tgl.click();await h.page.waitForTimeout(500);await take();const t2=await visibleLocator(h.page,'[data-hub-scanner-toggle]',4000);if(t2){await t2.click();await h.page.waitForTimeout(500);await take();}
   const vs=snaps.map(scannerVerdict),bad=vs.find(v=>v.state!=='PASS');
   add('SCANNER',bad?'FAIL':'PASS',bad?{reason:bad.reason,detail:bad.detail}:{detail:{etats:vs.map(v=>v.detail.label)}});}
  await h.page.close();
 }
 // 5. chevauchement : bouton « Réafficher la navigation » (et plein poste) contre l'atelier, par intersection de bounding boxes
 if(!poste.focusToggle)add('OVERLAP','NA',{reason:'poste sans bouton de navigation flottant'});
 else{
  h=await fresh(ctx,poste,false);
  const o=await frames(h.page,OVERLAP_FN);
  if(o&&!o.toggles.length)add('OVERLAP','NA',{reason:'aucun bouton de navigation flottant affiche sur ce poste'});
  else if(!o||!o.ateliers.length)add('OVERLAP','NOT_EXECUTED',{reason:'P16_REVIEW_OVERLAP_ELEMENTS_ABSENT',detail:{toggles:o?o.toggles.length:0,ateliers:o?o.ateliers.length:0}});
  else{const hit=[];for(const t of o.toggles)for(const a of o.ateliers)if(rectsIntersect(t.r,a))hit.push({toggle:t.text,toggleRect:t.r.map(Math.round),atelier:a.map(Math.round)});
   add('OVERLAP',hit.length?'FAIL':'PASS',hit.length?{reason:'P16_REVIEW_TOGGLE_OVERLAPS_ATELIER',detail:hit.slice(0,3)}:{detail:{toggles:o.toggles.length,ateliers:o.ateliers.length}});}
  await h.page.close();
 }
 // 6. robustesse de la recomposition DOM : inventaire des actions natives avant (v44-postes.js neutralise) / apres
 if(!poste.composed)add('DOM_ROBUST','NA',{reason:'poste non recompose par v44-postes.js'});
 else{
  const a=await fresh(ctx,poste,true),b=await fresh(ctx,poste,false);
  if(poste.composed.steps){await runSteps(a.page,poste.composed.steps);await runSteps(b.page,poste.composed.steps);}
  const invA=(await frames(a.page,INVENTORY_FN))||[],invB=(await frames(b.page,INVENTORY_FN))||[];
  const cntA=await frames(a.page,COUNT_FN,poste.composed.native),cntB=await frames(b.page,COUNT_FN,poste.composed.native);
  const composed=await anyLocator(b.page,'[data-v44-bench][data-v44-poste='+poste.composed.id+']');
  const d=inventoryDiff(invA,invB),nn=nativeNodesVerdict(poste.composed.native,cntA||{},cntB||{});
  if(!invA.length)add('DOM_ROBUST','NOT_EXECUTED',{reason:'P16_REVIEW_INVENTORY_EMPTY_BEFORE'});
  else if(!composed)add('DOM_ROBUST','NOT_EXECUTED',{reason:'P16_REVIEW_BENCH_NOT_COMPOSED_ON_THIS_DATA',detail:{inventaire:invB.length}});
  else add('DOM_ROBUST',d.ok&&nn.ok?'PASS':'FAIL',d.ok&&nn.ok?{detail:{actionsNatives:invA.length,noeudsAttendus:poste.composed.native.length}}:{reason:d.lost.length?'P16_REVIEW_NATIVE_ACTION_LOST':d.extra.length?'P16_REVIEW_NATIVE_ACTION_DUPLICATED':'P16_REVIEW_NATIVE_NODE_COUNT_CHANGED',detail:{lost:d.lost.slice(0,5),extra:d.extra.slice(0,5),nodes:nn.bad}});
  await a.page.close();await b.page.close();
 }
 return rows;
}

/** Revue complete. deps : {base,db,vault,browser,log,outDir}. Aucune ecriture, aucune creation de compte. */
async function runReview(deps){
 const {base,db,vault,browser}=deps,counters={blocked:[]},log=deps.log||((s,m)=>console.log('['+s+'] '+m));
 const out={log};const report={mode:'ERGO_REVIEW_P16_READONLY',base,rows:[],postes:[],networkBlocked:counters.blocked};
 const {rows:users}=await db.query("SELECT u.id,u.email,u.role,EXISTS(SELECT 1 FROM pricing_global_access_grants g WHERE g.user_id=u.id AND g.revoked_at IS NULL) AS g FROM users u WHERE u.email=ANY($1::text[])",[Object.keys(vault)]);
 for(const poste of POSTES){
  if(deps.only&&!deps.only.includes(poste.key))continue;
  log('POSTE','=== '+poste.name+' ===');
  const cands=users.filter(u=>poste.roles.includes(u.role)&&vault[u.email]&&vault[u.email].password);
  const pick=pickProfile(poste,cands,deps.profiles&&deps.profiles[poste.key]);
  if(pick.error){const r={id:'ERGO.'+poste.key+'.PROFILE',poste:poste.name,check:'PROFILE',state:'NOT_EXECUTED',reason:pick.error};report.rows.push(r);log('NOT_EXECUTED',r.id+' — '+pick.error);report.postes.push({poste:poste.name,state:'NOT_EXECUTED'});continue;}
  const profile={email:pick.profile.email,password:vault[pick.profile.email].password};
  const ctx=await openContext(browser,base,counters);
  try{
   const status=await login(ctx,profile);
   if(status!==200){const r={id:'ERGO.'+poste.key+'.LOGIN',poste:poste.name,check:'LOGIN',state:'NOT_EXECUTED',reason:'P16_LOGIN_FAILED_HTTP_'+status};report.rows.push(r);log('NOT_EXECUTED',r.id+' — '+r.reason);report.postes.push({poste:poste.name,state:'NOT_EXECUTED'});continue;}
   const rows=await reviewPoste(ctx,poste,out);
   report.rows.push(...rows);report.postes.push({poste:poste.name,role:pick.profile.role,state:aggregate(rows.filter(r=>r.state!=='NA'))});
  }catch(e){const r={id:'ERGO.'+poste.key+'.RUN',poste:poste.name,check:'RUN',state:'FAIL',reason:'P16_REVIEW_RUNNER_ERROR:'+String(e&&e.message||e).replace(/\s+/g,' ').slice(0,160)};report.rows.push(r);log('FAIL',r.id+' — '+r.reason);report.postes.push({poste:poste.name,state:'FAIL'});}
  finally{await ctx.close().catch(()=>{});}
 }
 report.verdict=aggregate(report.rows.filter(r=>r.state!=='NA'));report.exitCode=EXIT_OF[report.verdict];
 report.summary=Object.fromEntries(['PASS','FAIL','NOT_EXECUTED','BLOCKED','NA'].map(s=>[s,report.rows.filter(r=>r.state===s).length]));
 return report;
}

// ---------------------------------------------------------------- point d'entree P16 (meme enveloppe que Run-P16 : env du lanceur, garde reseau, PG lecture seule)
/** « agent-hub=a@x,relais=b@y » : choix explicite du compte par poste, jamais implicite. */
function parseProfiles(v){const o={};for(const p of String(v||'').split(',').filter(Boolean)){const i=p.indexOf('=');if(i>0)o[p.slice(0,i).trim()]=p.slice(i+1).trim();}return o;}
async function main(){
 const {createRequire}=require('node:module');const env=process.env,root=env.KOMERCE_RECIPE_RUNTIME;
 if(!(root&&env.KOMERCE_RECIPE_CACHE&&env.KOMERCE_RECIPE_CHROME&&env.KOMERCE_RECIPE_PG_PASSWORD))throw Object.assign(new Error('P16_ENV_INCOMPLETE'),{blocked:true});
 const req=createRequire(path.join(root,'package.json')),reg=require('../orchestrator/target-registry.cjs'),T0=reg.getTarget('P16');
 const {Client}=req('pg'),{chromium}=req('playwright');
 const db=new Client({host:'127.0.0.1',port:T0.pg.port,database:T0.pg.database,user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000,options:'-c default_transaction_read_only=on'});
 await db.connect();
 const {rows:[ro]}=await db.query("SELECT current_setting('transaction_read_only') AS ro");if(ro.ro!=='on')throw Object.assign(new Error('P16_PG_NOT_READONLY'),{blocked:true});
 const vault=JSON.parse(env.KOMERCE_RECIPE_MARKET_VAULT||'{}');
 const benv=Object.fromEntries(Object.entries(env).filter(([k])=>/^(SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PATH|COMSPEC|PATHEXT|SystemDrive|USERNAME|HOMEDRIVE|HOMEPATH|ProgramData)$/i.test(k)));
 const browser=await chromium.launch({executablePath:env.KOMERCE_RECIPE_CHROME,headless:true,env:benv,args:['--no-proxy-server','--disable-background-networking']});
 const dir=path.join(env.KOMERCE_RECIPE_CACHE,'ergo-review-'+new Date().toISOString().replace(/[:.]/g,'-'));fs.mkdirSync(dir,{recursive:true});
 let report;
 try{report=await runReview({base:'http://'+T0.http.host+':'+T0.http.port,db,vault,browser,profiles:parseProfiles(env.KOMERCE_P16_ERGO_PROFILES)});}
 finally{await browser.close().catch(()=>{});await db.end().catch(()=>{});}
 report.reportDir=dir;fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report,null,2));
 console.log('\n=== REVUE ERGO desktop 1440 (lecture seule) ===');
 for(const p of report.postes)console.log('  '+p.state.padEnd(13)+p.poste);
 console.log(JSON.stringify({verdict:report.verdict,...report.summary,networkBlocked:report.networkBlocked.length,reportDir:dir}));
 console.log('[VERDICT] '+report.verdict+' | code de sortie '+report.exitCode);
 process.exitCode=report.exitCode;
}
if(require.main===module)main().catch(e=>{console.log('['+(e.blocked?'BLOCKED':'FAIL')+'] ERGO_REVIEW '+(e&&e.message));process.exitCode=e.blocked?30:1;});
module.exports={parseProfiles,POSTES,rectsIntersect,scannerVerdict,inventoryDiff,nativeNodesVerdict,aggregate,pickProfile,runReview,EXIT_OF};
