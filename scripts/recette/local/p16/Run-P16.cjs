/** @komerce-arch-lite
 * @role g6-local-recipe-p16-organisation-runner
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose P16.2-P16.7 real native Chromium qualification on the isolated P16 target (registry-pinned); modes resume/readback/replay/new, per-step write allow-list, durable identity; PG read-only oracle.
 * @impact-areas recette, economic-cost-references
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{createRequire}=require('node:module');
const env=process.env,root=env.KOMERCE_RECIPE_RUNTIME;
const reg=require('../orchestrator/target-registry.cjs'),idn=require('../orchestrator/identity.cjs'),rsm=require('../orchestrator/resume.cjs'),wl=require('../orchestrator/write-allowlist.cjs'),ia=require('../orchestrator/interactive.cjs'),gd=require('../orchestrator/guided.cjs'),ec=require('../orchestrator/exit-codes.cjs'),hist=require('../orchestrator/reconcile-history.cjs'),prof=require('../orchestrator/profitability.cjs');
const T0=reg.getTarget('P16'),M0=reg.getTarget('M06');
const T=Object.freeze({base:'http://'+T0.http.host+':'+T0.http.port,port:T0.http.port,db:T0.pg.database,pgPort:T0.pg.port,sha:T0.sha,fp:T0.fingerprint});
const M06=Object.freeze({port:M0.http.port,db:M0.pg.database,fp:M0.fingerprint});
const MODE=rsm.normalizeMode(env.KOMERCE_P16_MODE||(env.KOMERCE_P16_REPLAY==='1'?'new':'resume'),{only:(env.KOMERCE_P16_ONLY||'').split(',').filter(Boolean),replaySeq:Number(env.KOMERCE_P16_REPLAY_SEQ||0)});
const ONLY=(env.KOMERCE_P16_ONLY||'').split(',').filter(Boolean),REPLAY_SEQ=Number(env.KOMERCE_P16_REPLAY_SEQ||0);
const MARKETS_SEL=(env.KOMERCE_P16_MARKETS||'KM').split(',').filter(Boolean),ACCEPT_INSTANCE=env.KOMERCE_P16_ACCEPT_INSTANCE||'',PIN_RUNTIME=env.KOMERCE_P16_PIN_RUNTIME==='1',ALLOW_CANONICAL=env.KOMERCE_P16_ALLOW_CANONICAL==='1',HISTORY_REPORT=env.KOMERCE_P16_HISTORY_REPORT||'';
const WRITE_MARKETS=(env.KOMERCE_P16_WRITE_MARKETS||'KM').split(',').filter(Boolean);
// Sequence courte eco-open-proof (marche fictif XR uniquement) : garde reseau propre, aucune autre ecriture navigateur
const ECO_OPEN=env.KOMERCE_P16_ECO_OPEN==='XR'?'XR':'';
// Mode automatique guide (ECO KM) : 800 ms entre gestes, pause 3 s, overlay, pause/reprise/arret ; modes existants inchanges
const GUIDED=env.KOMERCE_P16_GUIDED==='1',GR=require('../orchestrator/guided-run.cjs'),ctl=GR.createController(),anom=GR.createAnomalies(),guardState={armed:[]};
let detachKeys=null,guidedOp=null;
const STEPBYSTEP=env.KOMERCE_P16_STEPBYSTEP==='1',INTERACTIVE=GUIDED||env.KOMERCE_P16_INTERACTIVE==='1',guide=gd.createGuide({interactive:INTERACTIVE});
const PAUSE=Math.max(0,Number(env.KOMERCE_P16_PAUSE||0))*1000,REPLAY=MODE==='new'||MODE==='replay',FALLBACK=env.KOMERCE_P16_FALLBACK_CENTER||'';
const STEPS=(env.KOMERCE_P16_STEPS||'P16.2').split(',').filter(Boolean);
const SLOWMO=GUIDED?GR.TIMING.slowMo:Math.max(0,Number(env.KOMERCE_P16_SLOWMO||0));
const PERIMS=[{key:'GROUPE',market:null,name:'Groupe'},{key:'KM',market:'KM',name:'KM'},{key:'CM',market:'CM',name:'CM'},{key:'CG',market:'CG',name:'CG'}];
const SELECTED=PERIMS.filter(p=>MARKETS_SEL.includes(p.key));
const addReserve=(reason,detail)=>{if(!report.reserves.some(r=>r.reason===reason))report.reserves.push({reason,detail});};
const FALLBACK_LABELS={STR:'Structure et fonctionnement'};
const KINDS=['CENTER','FAMILY','RESOURCE','POST','RESPONSIBLE'];
const REF={CENTER:'CENTRE',FAMILY:'FAMILLE',RESOURCE:'RESSOURCE',POST:'POSTE'};
const METIER={
 CENTER:'Un centre rattache les charges a une responsabilite operationnelle (perimetre Groupe ou marche).',
 FAMILY:'Une famille regroupe les postes de charge d\'un centre pour budgeter et suivre par nature de depense.',
 RESOURCE:'Une ressource materialise le moyen (equipement, service) auquel un poste de charge se rattache.',
 POST:'Un poste de structure est une charge fixe, attribuee en direct au marche (ou mutualisee au Groupe), dont le reel vient du journal des charges de structure.',
 RESPONSIBLE:'Le responsable autorise porte le centre ; seuls les profils disposant des capacites de prix/cout du perimetre sont eligibles.'};
const CONTRACTS={
 CENTER:'POST /cost-centers/references kind=CENTER (configureReference)',FAMILY:'POST /cost-centers/references kind=FAMILY (configureReference)',
 RESOURCE:'POST /cost-centers/references kind=RESOURCE (configureReference; resourceKind texte libre 1-80)',
 POST:'POST /cost-centers/families/:id/posts (createPost; FIXED + STRUCTURE + DIRECT marche|MUTUALIZED Groupe)',
 RESPONSIBLE:'POST /cost-centers/references kind=RESPONSIBLE (configureReference; responsableCandidates serveur)'};
const report={mode:'P16_2_ORGANISATION_REAL_NATIVE',step:'P16.2',certified:false,target:{http:T.base,db:T.db,fingerprint:T.fp,sha:T.sha},replay:REPLAY,fallbackCenter:FALLBACK||null,
 rows:[],networkBlocked:[],reserves:[],limits:['P16.2 uniquement : configuration organisationnelle ; aucun budget, engagement ni charge reelle.','Oracle PG en lecture seule ; aucune ecriture SQL.','Aucune certification generale G6.']};
let lastPost=null,vault={},stoppedReason=null;
let dir,db,browser,ctx,page,actor,store,storeFile,before,m06Before,storeData,contractHash,run=null,m06Journal0=null;
const track={};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const check=(x,c)=>{if(!x)throw Object.assign(Error(c),{p16:c});};
class Blocked extends Error{constructor(c){super(c);this.p16=c;this.blocked=true;}}
const log=(tag,msg)=>console.log('['+tag+'] '+msg);
const save=()=>{if(dir)fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report,null,2));};
const reasonOf=e=>e&&e.p16?e.p16:e&&e.name==='TimeoutError'?'P16_UI_TIMEOUT':'P16_CHECK_FAILED:'+String(e&&e.message||e).replace(/\s+/g,' ').slice(0,160);
const esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const sha=o=>crypto.createHash('sha256').update(typeof o==='string'?o:JSON.stringify(o)).digest('hex');
const req=()=>createRequire(path.join(root,'package.json'));
async function pause(){if(PAUSE>0)await sleep(PAUSE);}

// ---------- target ----------
async function getJson(p){const r=await fetch(T.base+p,{method:'GET',headers:{connection:'close'},redirect:'error',signal:AbortSignal.timeout(8000)});check(r.status===200,'P16_HEALTH_HTTP_'+r.status);return r.json();}
async function runtimeDigest(){
 const files=['server.js','package.json',path.join('services','target-identity.js')];
 return sha(files.map(f=>{const x=path.join(root,f);check(fs.existsSync(x),'P16_RUNTIME_FILE_MISSING');return f+':'+sha(fs.readFileSync(x));}));
}
async function targetCheck(){
 check(T.port!==M06.port&&T.db!==M06.db&&T.fp!==M06.fp,'P16_TARGET_CONSTANTS');
 check(env.NODE_ENV==='test'&&env.KOMERCE_ENV==='test'&&!Object.keys(env).some(k=>k.startsWith('RAILWAY_')&&env[k]),'P16_ENV_NOT_LOCAL_TEST');
 check(env.KOMERCE_RECIPE_SHA===T.sha&&env.KOMERCE_RECIPE_DB_FINGERPRINT===T.fp,'P16_TARGET_PIN_DRIFT');
 const v=await getJson('/health/version');let h=await getJson('/health');if(!h?.target?.db_fingerprint)h=await getJson('/api/health');
 const {computeDbFingerprint}=req()(path.join(root,'services','target-identity'));
 const local=await computeDbFingerprint(db);
 const {rows:[s]}=await db.query("SELECT host(inet_server_addr()) AS host,inet_server_port() AS port,current_database() AS db,current_setting('transaction_read_only') AS ro");
 let gen=null;try{const r=await fetch(T.base+'/admin',{method:'GET',redirect:'manual',headers:{connection:'close'},signal:AbortSignal.timeout(8000)});gen=r.headers.get('x-admin-generation');}catch{}
 const digest=await runtimeDigest();
 // durable vs instance identity (B3): a new instance is never accepted silently
 const obs=idn.observe({database:s.db,fingerprint:local.fingerprint,parts:local.parts,codeSha:v.commit,runtimeDigest:digest});
 let pin=storeData.identity,cls=idn.classify(pin,obs);
 if(cls.state==='FIRST_QUALIFICATION'){check(local.fingerprint===T.fp,'P16_FIRST_QUALIFICATION_FINGERPRINT_NOT_REGISTRY_PIN');pin=idn.firstPin(obs,new Date().toISOString());storeData.identity=pin;saveStore();}
 else if(cls.state==='INSTANCE_CHANGED'){
  if(!ACCEPT_INSTANCE)throw new Blocked('P16_INSTANCE_CHANGED_REQUALIFY_REQUIRED');
  storeData.identity=pin=idn.requalify(pin,obs,{acceptInstance:ACCEPT_INSTANCE,at:new Date().toISOString()});saveStore();
  addReserve('P16_INSTANCE_REQUALIFIED','nouvelle instance acceptee explicitement ; les preuves sont relues avant toute reprise');
 }else check(cls.accept,'P16_IDENTITY_'+cls.state);
 check(!pin.runtimeDigest||pin.runtimeDigest===digest,'P16_RUNTIME_DIGEST_DRIFT');
 // runtime digest pin: recorded at the first run, verified by a later run that still matches, then pinned explicitly (-PinRuntime)
 if(!pin.runtimeDigestVerifiedAt){if(PIN_RUNTIME&&cls.state!=='FIRST_QUALIFICATION'&&pin.runtimeDigest===digest){pin.runtimeDigestVerifiedAt=new Date().toISOString();storeData.identity=pin;saveStore();}else addReserve('P16_RUNTIME_DIGEST_PIN_UNVERIFIED','empreinte enregistree au premier run ; epinglage apres verification avec -PinRuntime (un run ulterieur identique)');}
 const v2=reg.validateObserved('P16',{httpHost:'127.0.0.1',httpPort:T.port,pgHost:s.host,pgPort:Number(s.port),pgDatabase:s.db,sha:v.commit,healthFingerprint:h?.target?.db_fingerprint,pgFingerprint:local.fingerprint,
  pgReadOnly:s.ro==='on',komerceEnv:h?.target?.identity?.komerce_env,nodeEnv:env.NODE_ENV,railway:!!h?.target?.identity?.railway_environment,listenersLoopbackOnly:env.KOMERCE_P16_LISTENER_LOOPBACK==='1',
  networkGuard:process.execArgv.join(' ').includes('Guard-P16')||(env.KOMERCE_P16_GUARD==='1'),envFilePresent:fs.existsSync(path.join(root,'.env')),v44Generation:gen,runtimeDigest:undefined,supervisor:env.KOMERCE_P16_SUPERVISOR||'ABSENT',
  acceptedInstances:[pin.instance,...(pin.instanceHistory||[]).map(x=>x.instance)]});
 for(const w of v2.warnings.filter(x=>x!=='RUNTIME_DIGEST_NOT_PINNED'))addReserve(w,'avertissement du registre de cibles (voir reserves.cjs)');
 check(v2.ok,'P16_TARGET_DRIFT_'+v2.violations.join('+'));
 report.identity={durable:pin.durable,instance:pin.instance,state:cls.state,runtimeDigestVerified:!!pin.runtimeDigestVerifiedAt};
}
// ---------- PG oracle (SELECT only) ----------
async function marketId(code){if(code===null)return null;const {rows}=await db.query('SELECT id FROM markets WHERE code=$1',[code]);check(rows.length===1,'P16_MARKET_NOT_FOUND_'+code);return rows[0].id;}
const codeOf=(p,k,rs)=>'P16_'+p.key+'_'+REF[k]+(rs?'_R'+rs:'');
const labelOf=(p,k,rs)=>'P16 '+p.name+' '+({CENTER:'Centre',FAMILY:'Famille',RESOURCE:'Ressource',POST:'Poste'})[k]+(rs?' R'+rs:'');
async function pgCenter(p,rs,useFallback){
 const mid=await marketId(p.market);
 const code=useFallback?FALLBACK:codeOf(p,'CENTER',rs);
 const {rows}=await db.query('SELECT id,code,label,market_id,responsible_user_id,is_active FROM economic_cost_centers WHERE code=$1 AND market_id IS NOT DISTINCT FROM $2::uuid',[code,mid]);
 check(rows.length<=1,'P16_PG_DUPLICATE_CENTER');return rows[0]||null;
}
async function pgRow(p,kind,rs,center){
 if(kind==='CENTER')return pgCenter(p,rs,false);
 if(!center)return null;
 if(kind==='FAMILY'){const {rows}=await db.query('SELECT id,center_id,code,label FROM economic_cost_families WHERE center_id=$1 AND code=$2',[center.id,codeOf(p,'FAMILY',rs)]);return rows[0]||null;}
 if(kind==='RESOURCE'){const {rows}=await db.query('SELECT id,center_id,code,label,resource_kind FROM economic_cost_resources WHERE center_id=$1 AND code=$2',[center.id,codeOf(p,'RESOURCE',rs)]);return rows[0]||null;}
 if(kind==='POST'){const {rows}=await db.query('SELECT id,center_id,family_id,resource_id,code,label,economic_nature,allocation_perimeter,allocation_basis,structure_charge_id FROM economic_cost_posts WHERE center_id=$1 AND code=$2',[center.id,codeOf(p,'POST',rs)]);return rows[0]||null;}
 return null;
}
async function authorized(p,uid,mid){
 if(!uid)return false;
 if(mid===null){const {rows}=await db.query("SELECT 1 FROM users u JOIN pricing_global_access_grants g ON g.user_id=u.id AND g.revoked_at IS NULL WHERE u.id=$1 AND u.role='admin'",[uid]);return rows.length>0;}
 const {rows}=await db.query("SELECT 1 FROM users u JOIN assignment_memberships am ON am.user_id=u.id AND am.status='ACTIVE' JOIN market_operating_assignments a ON a.id=am.assignment_id AND a.status='ACTIVE' WHERE a.market_id=$1 AND u.id=$2 AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['pricing.read','pricing.cost_component.update']::text[]) AS required(capability) WHERE NOT EXISTS (SELECT 1 FROM membership_capabilities mc WHERE mc.membership_id=am.id AND mc.capability=required.capability AND mc.revoked_at IS NULL) OR NOT EXISTS (SELECT 1 FROM assignment_capability_ceiling acc WHERE acc.assignment_id=a.id AND acc.capability=required.capability AND acc.revoked_at IS NULL))",[mid,uid]);
 return rows.length>0;
}
// Business invariants per kind; throws on mismatch. Returns proof fields.
async function verifyRow(p,kind,row,rs,ctxRows){
 const mid=await marketId(p.market),c=ctxRows.center;
 if(kind==='CENTER'){check(row.code===codeOf(p,'CENTER',rs)&&row.label===labelOf(p,'CENTER',rs)&&String(row.market_id??'')===String(mid??''),'P16_PG_CENTER_MISMATCH');return {id:row.id,code:row.code,label:row.label,market_id:row.market_id};}
 if(kind==='FAMILY'){check(row.center_id===c.id&&row.label===labelOf(p,'FAMILY',rs),'P16_PG_FAMILY_MISMATCH');return {id:row.id,center_id:row.center_id,code:row.code,label:row.label};}
 if(kind==='RESOURCE'){check(row.center_id===c.id&&row.label===labelOf(p,'RESOURCE',rs)&&row.resource_kind==='EQUIPEMENT','P16_PG_RESOURCE_MISMATCH');return {id:row.id,center_id:row.center_id,code:row.code,label:row.label,resource_kind:row.resource_kind};}
 if(kind==='POST'){const fam=ctxRows.FAMILY,res=ctxRows.RESOURCE;
  check(row.center_id===c.id&&row.family_id===fam.id&&row.resource_id===res.id&&row.label===labelOf(p,'POST',rs)&&row.economic_nature==='FIXED'&&row.allocation_perimeter===(p.market===null?'MUTUALIZED':'DIRECT')&&row.allocation_basis===BASIS&&row.structure_charge_id,'P16_PG_POST_MISMATCH');
  return {id:row.id,center_id:row.center_id,family_id:row.family_id,resource_id:row.resource_id,code:row.code,nature:row.economic_nature,perimeter:row.allocation_perimeter,basis:row.allocation_basis,structure_charge:true};}
 return null;
}
const BASIS='Forfait mensuel de structure (recette P16)';

// ---------- checkpoints ----------
function loadStore(){fs.mkdirSync(path.dirname(storeFile),{recursive:true});storeData=rsm.upgradeStore(fs.existsSync(storeFile)?JSON.parse(fs.readFileSync(storeFile,'utf8')):null,{db:T.db,fingerprint:T.fp,sha:T.sha});check(storeData.target.fingerprint===T.fp&&storeData.target.db===T.db,'P16_CHECKPOINT_TARGET_MISMATCH');}
function saveStore(){const tmp=storeFile+'.tmp';fs.writeFileSync(tmp,JSON.stringify(storeData,null,2));fs.renameSync(tmp,storeFile);}
function cpValid(cp,ref,proofHash){return !!cp&&cp.target?.db===T.db&&idn.checkpointUsable(cp,storeData.identity,ref,proofHash);}

// ---------- UI ----------
let sessionLost=0,relogging=false;
async function relogin(){check(!cur.locTicket,'P16_LOC_SESSION_LOST_DURING_WRITE');try{if(browser)await browser.close();}catch{}browser=null;ctx=null;page=null;lastPost=null;await ensureBrowser();}
async function ensureBrowser(){
 if(browser)return;
 const {chromium}=req()('playwright');
 const benv=Object.fromEntries(Object.entries(env).filter(([k])=>/^(SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PATH|COMSPEC|PATHEXT|SystemDrive|USERNAME|HOMEDRIVE|HOMEPATH|ProgramData)$/i.test(k)));
 browser=await chromium.launch({executablePath:env.KOMERCE_RECIPE_CHROME,headless:false,slowMo:SLOWMO,env:benv,args:['--no-proxy-server','--disable-background-networking']});
 ctx=await browser.newContext({baseURL:T.base,serviceWorkers:'block',viewport:{width:1440,height:900},locale:'fr-FR'});
 if(GUIDED){await ctx.exposeFunction('__recetteGuideCmd',k=>{const m={pause:'p',resume:'r',stop:'q',confirm:'c',skip:'s'}[k];if(m)ctl.command(m);pushOverlay();});await ctx.addInitScript(GR.overlayInitScript());}
 const U='[0-9a-f-]{36}',POSTRE=new RegExp('^/api/admin/workspaces/pricing(?:/market/([A-Z]{2}))?/cost-centers/(?:references|families/'+U+'/posts|posts/'+U+'/(?:budget-revisions|commitments|actuals)|commitments/'+U+'/movements)$'),
  DELRE=new RegExp('^/api/market-delegation/markets/([A-Z]{2})/network/(?:relais|providers)(?:/'+U+'/(?:suspend|activate))?$');
 let loginOpen=true;
 const LOCPRICERE=new RegExp('^(?:/api/market-delegation/markets/([A-Z]{2})/local-offer/physical-offers|/api/admin/workspaces/pricing/market/([A-Z]{2})/products/[^/]+/local-price(?:/activate)?)$');
 const LOCWRITERE=/^\/api\/markets\/([A-Z]{2})\/local-stock\/(receipts|[0-9a-f-]{36}\/exposure)$/;

 // apercu/simulation ECO : le serveur ne persiste rien (persisted=false), la stabilite PG est verifiee apres coup par le geste ; jamais en lecture seule ERGO
 const ECOPREVIEWRE=/^\/api\/admin\/workspaces\/pricing\/market\/([A-Z]{2})\/(?:decision-policy\/preview|simulate-impact)$/;
 const ECOWRITERE=/^\/api\/admin\/workspaces\/pricing\/market\/([A-Z]{2})\/(?:eco-validations|decision-policy)$/;
 await ctx.route('**/*',r=>{const q=r.request(),u=new URL(q.url());
  if(u.origin!==T.base)return r.abort();
  const m=q.method();
  if(['GET','HEAD','OPTIONS'].includes(m)){if(u.pathname==='/api/admin/economic/executive'||/\/labels\/.*\/print$/.test(u.pathname)){report.networkBlocked.push({method:m,path:u.pathname});return r.abort();}return r.continue();}
  if(m==='POST'&&u.pathname==='/api/auth/login'&&loginOpen){let b=null;try{b=q.postDataJSON();}catch{}if(b?.email!==actor.email||b?.password!==actor.password)return r.abort();loginOpen=false;return r.continue();}
  // The ticket is checked before the general guided policy; it is an additional
  // LOC-only gate, never a fallback for another lot or a different actor/market.
  if(env.KOMERCE_P16_LOC_AUTO==='1'&&STEPS.includes('P16.4-LOC')){
   const t=cur.locTicket;let body=null;try{body=q.postDataJSON();}catch{}
   const enabled=env.KOMERCE_P16_LOC_WRITE==='1'&&MODE==='resume'&&STEPS.length===1&&cur.market==='KM'&&WRITE_MARKETS.includes(cur.market)&&!cur.readOnly&&!!G.cur&&G.cur.id===t?.stepId&&require('../orchestrator/loc-native.cjs').allowedTransition(G.cur.id,actor.role,m,u.pathname);
   if(m==='POST'&&u.pathname==='/api/orders/preview'&&!u.search&&!cur.readOnly&&cur.locPreview?.actorId===actor.id&&actor.role==='client'&&cur.locPreview.match(body))return r.continue();
   // reservation native du dossier (claim/release/renew) : ticket strict par dossier/acteur, arme seulement pendant le geste
   if(cur.locLease&&!!G.cur&&G.cur.id===cur.locLease.stepId&&!cur.readOnly&&env.KOMERCE_P16_LOC_WRITE==='1'&&MODE==='resume'&&require('../orchestrator/native-lease.cjs').allowLease(cur.locLease,{method:m,pathname:u.pathname,search:u.search,body,actorId:actor.id,market:cur.market}))return r.continue();
   if(require('../orchestrator/loc-exposure.cjs').consumeTicket(t,{method:m,pathname:u.pathname,search:u.search,body,request:q,market:cur.market,actorId:actor.id,armed:cur.armed,enabled}))return r.continue();
   report.networkBlocked.push({method:m,path:u.pathname,reason:'P16_LOC_TICKET_REQUIRED_OR_MISMATCH'});return r.abort();
  }
  if(ECO_OPEN){const g=require('./Eco-Open-Proof.cjs').browserWriteAllowed({method:m,pathname:u.pathname,armed:guardState.armed,code:ECO_OPEN});if(g.allow)return r.continue();report.networkBlocked.push({method:m,path:u.pathname,reason:g.reason});return r.abort();}
  // mode guide : liste blanche reseau (ecriture hors liste, autre marche ou lifecycle non arme = refus + arret integrite)
  if(GUIDED){const gq=GR.guardRequest({method:m,pathname:u.pathname,market:'KM',armed:guardState.armed});
   if(!gq.allow){report.networkBlocked.push({method:m,path:u.pathname,reason:gq.reason});anom.add({step:guidedOp||'-',severity:'BLOQUANT',kind:gq.kind,evidence:gq.reason});ctl.stop('INTEGRITE:'+gq.kind);return r.abort();}
   if(gq.kind==='LIFECYCLE'&&cur.armed)return r.continue();}
  // qualification ergonomique : navigateur strictement en lecture seule, aucune ecriture metier possible
  if(cur.readOnly){report.networkBlocked.push({method:m,path:u.pathname});return r.abort();}

  const pv=env.KOMERCE_P16_ECO_WRITE==='1'&&WRITE_MARKETS.includes(cur.market)?ECOPREVIEWRE.exec(u.pathname):null;
  if(m==='POST'&&pv&&pv[1]===cur.market)return r.continue();
  // mode interactif : aucune ecriture metier sans confirmation explicite de l'operateur (cur.armed pose par le geste, retire apres soumission)
  if(INTERACTIVE&&!cur.armed){report.networkBlocked.push({method:m,path:u.pathname,reason:'P16_WRITE_NOT_CONFIRMED_BY_OPERATOR'});return r.abort();}
  // ECO.03-08 : validation preparatoire et politique natives, uniquement avec -AuthorizeEcoWrite et sur le marche courant
  const wOk=WRITE_MARKETS.includes(cur.market),ex=env.KOMERCE_P16_ECO_WRITE==='1'&&wOk?ECOWRITERE.exec(u.pathname):null;
  if(m==='POST'&&ex&&(ex[1]||null)===(cur.market||null))return r.continue();
  // offre locale : reception (POST) et exposition (PUT) natives du marche courant, uniquement avec -AuthorizeLocWrite
  const lx=env.KOMERCE_P16_LOC_WRITE==='1'&&wOk?LOCWRITERE.exec(u.pathname):null;
  if(lx&&((m==='POST'&&lx[2]==='receipts')||(m==='PUT'&&lx[2]!=='receipts'))&&lx[1]===cur.market)return r.continue();
  // offre locale : creation d'offre physique, brouillon de prix, activation (marche courant, -AuthorizeLocWrite uniquement)
  const lp=env.KOMERCE_P16_LOC_WRITE==='1'&&wOk?LOCPRICERE.exec(u.pathname):null;
  if(m==='POST'&&lp&&(lp[1]||lp[2])===cur.market)return r.continue();
  if(m==='POST'&&env.KOMERCE_P16_LOC_WRITE==='1'&&WRITE_MARKETS.includes(cur.market)&&/^\/api\/admin\/costing\/local-stock\/receipt-lots\/(?:close|link)$/.test(u.pathname)){let mc=null;try{mc=JSON.parse(q.postData()||'{}').market_code;}catch{}if(mc===cur.market)return r.continue();}
  const x=POSTRE.exec(u.pathname)||DELRE.exec(u.pathname);
  if(m==='POST'&&x&&(x[1]||null)===(cur.market||null))return r.continue();
  report.networkBlocked.push({method:m,path:u.pathname});return r.abort();});
 await ctx.addInitScript(()=>{document.addEventListener('input',e=>{if(e.isTrusted&&e.target&&e.target.setAttribute)e.target.setAttribute('data-v44-user','1');},true);});
 page=await ctx.newPage();page.setDefaultTimeout(20000);
 // navigation decidee par le runner : le dialog beforeunload de la garde de brouillon n'est accepte que s'il n'y a aucun brouillon humain (saisie de confiance) ; sinon BLOCKED explicite
 {const goto0=page.goto.bind(page);page.goto=async(...a)=>{
   for(const f of page.frames()){let n=0;try{n=await f.evaluate(()=>[...document.querySelectorAll('[data-v44-touched][data-v44-user]')].filter(x=>x.type==='checkbox'||x.type==='radio'?x.checked!==x.defaultChecked:x.value!==x.defaultValue).length);}catch{}
    if(n)throw new Blocked('P16_USER_DRAFT_IN_PROGRESS');}
   nav.ok=true;let res;try{res=await goto0(...a);}finally{nav.ok=false;}
   // session perdue (retour inattendu sur la page de connexion) : une seule reconnexion native du meme profil, puis la meme navigation
   if(/\/login/.test(page.url())&&!/login/.test(String(a[0]))){check(!relogging,'P16_SESSION_LOST_AFTER_RELOGIN');sessionLost++;log('PROFIL','session perdue sur '+String(a[0]).slice(0,80)+' : reconnexion du meme profil');relogging=true;try{await relogin();return await page.goto(...a);}finally{relogging=false;}}
   return res;};}
ia.trackPage(page,T.base,track);
 page.on('request',q=>{if(['POST','PUT','PATCH'].includes(q.method())&&q.url().startsWith(T.base+'/api/')&&!/auth\/login/.test(q.url())){let b=null;try{b=q.postDataJSON();}catch{}lastPost={path:new URL(q.url()).pathname,body:b};}});
 page.on('dialog',d=>{if(d.type()==='beforeunload'){if(nav.ok)d.accept().catch(()=>{});else d.dismiss().catch(()=>{});return;}if(d.type()==='confirm'&&(cur.locTicket?.stepId==='P16.4-LOC.KM.LOC_WALLET'&&actor.role==='admin'&&cur.armed||/P16/.test(d.message())||(GUIDED&&guardState.armed.includes('LIFECYCLE')&&/ouvrir le marché KM/.test(d.message()))||(guardState.armed.includes('XR_LIFECYCLE')&&/^Confirmer : ouvrir le marché XR /.test(d.message()))))d.accept();else d.dismiss();});
 if(GUIDED){const st=()=>guidedOp||'-';
  page.on('pageerror',e=>anom.add({step:st(),severity:'MAJEUR',kind:'JS_ERROR',evidence:String(e&&e.stack||e).slice(0,300)}));
  page.on('console',x=>{if(x.type()==='error')anom.add({step:st(),severity:'MINEUR',kind:'CONSOLE_ERROR',evidence:x.text().slice(0,300)});});
  page.on('response',x=>{try{const u=new URL(x.url());if(u.origin!==T.base)return;const a=GR.classifyHttp(x.status(),x.request().method()+' '+u.pathname,{step:st()});if(a)anom.add(a);}catch{}});
  page.on('domcontentloaded',()=>{pushOverlay();});}
 // login through the real login form
 let loginStatus;
 for(let attempt=0;;attempt++){
  await page.goto('/login.html?next='+encodeURIComponent(actor.role==='client'?'/boutique/?market=KM':'/admin'));
  await page.locator('#email').fill(actor.email);await page.locator('#password').fill(actor.password);
  const pend=page.waitForResponse(r=>r.url()===T.base+'/api/auth/login'&&r.request().method()==='POST');
  await page.locator('#btn-submit').click();const res=await pend;loginStatus=res.status();
  if(loginStatus!==429||attempt>0)break;
  // limiteur natif auth (20/15 min/IP) : attente de la fenetre annoncee puis une seule nouvelle tentative
  const h=res.headers(),ms=Math.min(16*60*1000,Math.max(5,Number(h['retry-after']||h['ratelimit-reset']||900))*1000+2000);
  log('ATTENTE','limiteur de connexion (429) : reprise dans '+Math.ceil(ms/1000)+' s, aucune action requise');await sleep(ms);
 }
 check(loginStatus===200,'P16_LOGIN_FAILED_HTTP_'+loginStatus);
 // la redirection post-connexion se termine avant de rendre la main : sinon la page est encore /login et l'integrite concluait a tort a une session perdue (AN-009/018)
 await page.waitForURL(u=>!/\/login/.test(u.pathname),{timeout:20000}).catch(()=>{});
 const me=await ctx.request.get('/api/auth/me',{maxRedirects:0}),mj=await me.json(),u=mj.user||mj;
 check(me.status()===200&&u.id===actor.id&&u.role===actor.role,'P16_IDENTITY_DRIFT');
 log('PROFIL','connecte : '+actor.role+' (id '+actor.id.slice(0,8)+')');
}
const cur={market:null},nav={ok:false};
async function locNativeWrite({method,pathname,match,gesture,statuses=[200]}){
 check(env.KOMERCE_P16_LOC_AUTO==='1'&&env.KOMERCE_P16_LOC_WRITE==='1'&&MODE==='resume'&&STEPS.length===1&&STEPS[0]==='P16.4-LOC'&&cur.armed&&cur.market==='KM'&&WRITE_MARKETS.includes('KM')&&!cur.locTicket&&G.cur&&require('../orchestrator/loc-native.cjs').allowedTransition(G.cur.id,actor.role,method,pathname)&&typeof match==='function'&&typeof gesture==='function','P16_LOC_NATIVE_WRITE_FORBIDDEN');
 const t={stepId:G.cur.id,market:cur.market,actorId:actor.id,method,path:pathname,match,used:false};cur.locTicket=t;
 try{
  const blockedBefore=report.networkBlocked.length;
  const [resp]=await Promise.all([page.waitForResponse(r=>r.url()===T.base+pathname&&r.request().method()===method&&t.used,{timeout:30000}),Promise.resolve().then(gesture)]);
  check(t.used&&report.networkBlocked.length===blockedBefore,'P16_LOC_TICKET_NOT_CONSUMED_EXACTLY');
  if(!statuses.includes(resp.status())){let d=null;try{d=await resp.json();}catch{}const safe=v=>/^[A-Za-z][A-Za-z0-9_]{2,100}$/.test(v||'')?v:null;log('HTTP','LOC writer '+resp.status()+' '+[safe(d?.code),safe(d?.detail)].filter(Boolean).join(' '));}check(statuses.includes(resp.status()),'P16_LOC_HTTP_'+resp.status());return resp;
 }finally{if(cur.locTicket===t)cur.locTicket=null;}
}

function pushOverlay(){if(!GUIDED||!page)return;const op=guidedOp&&guidedOp.op;const pl=GR.overlayPayload(op||null,ctl.state,ctl.awaitingConfirm?'CONFIRMATION':(guidedOp&&guidedOp.phase)||'PREPARATION');pl.awaiting=Boolean(ctl.awaitingConfirm);page.evaluate(x=>{if(window.__recetteGuideSet)window.__recetteGuideSet(x);},pl).catch(()=>{});}
const RR=require('../orchestrator/ref-resolver.cjs');
const {captureModel}=require('../orchestrator/model-capture.cjs');
const ENTRY={market_operator:'economy',admin:'finance'};
async function failShot(name){try{if(page&&dir)await page.screenshot({path:path.join(dir,name.replace(/[^A-Za-z0-9._-]/g,'_')+'.FAIL.png'),animations:'disabled',timeout:10000});}catch(e){log('RESERVE','P16_FAILSHOT_UNAVAILABLE '+String(e&&e.message).slice(0,80));}}
async function findFrame(ms){
 const deadline=Date.now()+(ms||45000);
 while(Date.now()<deadline){
  for(const f of page.frames()){let n=0;try{n=await f.locator('nav.kmc-v13-nav button, [data-v7-centers]').count();/* atelier complet (onglets) ou mode preparation d'un marche PROVISIONING (sans onglets) */}catch(e){if(!/detached|closed|destroyed|navigat/i.test(String(e&&e.message)))throw e;}if(n)return f;}
  await sleep(500);
 }
 return null;
}
async function cockpit(p,fresh){
 if(fresh){
  // V44 shell first (never a silent canonical page) : sidebar entry, then hash route ; direct canonical URL only on explicit -AllowCanonical (recorded as a reserve)
  let F=null;
  const resp=await page.goto('/admin',{timeout:30000,waitUntil:'domcontentloaded'});const gen=resp&&resp.headers()['x-admin-generation'];
  if(gen!=='v44-r0')throw new Blocked('P16_INTERFACE_NOT_V44:'+(gen||'none'));
  if(ALLOW_CANONICAL)throw new Blocked('P16_CANONICAL_DIRECT_FORBIDDEN');
  // native shell control, chosen by profile (admin : menu finance ; market_operator : menu economy), both leading to destination eco
  const id=ENTRY[actor.role];if(!id)throw new Blocked('P16_PROFILE_HAS_NO_ATELIER_ENTRY:'+actor.role);
  // GPT 205eaa2 (prouve en Chromium Windows 6/6 desktop + 6/6 mobile) : desktop data-v44-mock-entry ; mobile bouton .km-mobile-bar -> #km-mobile-menu -> data-v44-mobile-entry
  const desktop=page.locator('[data-v44-mock-entry='+id+']:visible').first();
  const menu=page.locator('.km-mobile-bar button[aria-controls="km-mobile-menu"]:visible').first();
  let eco;
  try{
   await desktop.or(menu).first().waitFor({state:'visible',timeout:20000});
   if(await menu.isVisible()){
    const dialog=page.locator('#km-mobile-menu');
    if(!(await dialog.isVisible()))await menu.click();
    eco=dialog.locator('[data-v44-mobile-entry='+id+']:visible').first();
   }else eco=desktop;
   await eco.waitFor({state:'visible',timeout:20000});
  }catch(e){throw new Blocked('P16_V44_ENTRY_ABSENT:'+id+':'+actor.role+':'+String(e.message).slice(0,200));}
  // native shell scope selector first (Groupe = ALL), so the embedded atelier opens on the exact perimeter
  const outer=page.locator('#market');
  if(await outer.count()&&await outer.first().isVisible()){const want=p.market||'ALL';const has=await outer.first().locator('option[value='+want+']').count();if(has)await outer.first().selectOption(want,{timeout:15000});else if(p.market)throw new Blocked('P16_SHELL_SCOPE_NOT_OFFERED:'+want);}
  await eco.click({timeout:15000});
  F=await findFrame(45000);
  if(!F)throw new Blocked('P16_COCKPIT_NOT_REACHABLE');
  if(p.market){const sel=F.locator('select.kmc-market-context-select');if(await sel.count()){if((await sel.first().inputValue())!==p.market){await sel.first().selectOption(p.market,{timeout:15000});F=(await findFrame(15000))||F;}}}
  var first=F;
 }
 const F=first||await findFrame();if(!F)throw new Blocked('P16_COCKPIT_NOT_REACHABLE');
 const tab=F.locator('nav.kmc-v13-nav button',{hasText:'Centres de coûts'}).first();
 if(await tab.count()&&(await tab.getAttribute('aria-pressed'))!=='true')await tab.click();
 const head=F.locator('.kmc-v7-heading p').first();await head.waitFor({timeout:30000});
 let t=(await head.innerText()).replace(/\s+/g,' ');
 if(p.market&&!t.includes('Marché '+p.market)){
  // recuperation unique : selecteur de perimetre interne a l'atelier, puis relecture ; sinon motif detaille (valeur observee)
  const sel=F.locator('select.kmc-market-context-select');
  const opts=await sel.count()?await sel.first().locator('option').evaluateAll(o=>o.map(x=>x.value)):[];
  if(!opts.includes(p.market))throw new Blocked('P16_COCKPIT_SCOPE_NOT_OFFERED:'+p.market+':options='+opts.join('|')+':vu='+t.slice(0,80));
  await sel.first().selectOption(p.market,{timeout:15000});const F2=(await findFrame(15000))||F;
  const h2=F2.locator('.kmc-v7-heading p').first();await h2.waitFor({timeout:30000});t=(await h2.innerText()).replace(/\s+/g,' ');
  if(!t.includes('Marché '+p.market))throw new Blocked('P16_UI_SCOPE_MISMATCH:attendu='+p.market+':vu='+t.slice(0,80));
  return F2;
 }
 check(p.market?true:/Groupe|groupe|Références centrales/.test(t),'P16_UI_SCOPE_MISMATCH');
 return F;
}
// Repli natif (voir _unfold dans Lots-P16.cjs : repli converti par V44 -> bouton explicite).
const unfold=d=>require('./Lots-P16.cjs')._unfold(d);
const openDetails=async(F,text)=>{const d=F.locator('xpath=//details[./summary[normalize-space()="'+text+'"]]').first();await d.waitFor({state:'attached',timeout:15000});return unfold(d);};
async function ensureCenter(p,label){
 let F=await cockpit(p,false);
 const h3=F.locator('.kmc-v7-heading h3');
 if(await h3.count()&&(await h3.first().innerText()).trim()===label)return F;
 const back=F.locator('.kmc-v7-heading button',{hasText:'Tous les centres'});if(await back.count())await back.first().click();
 const card=F.locator('article.kmc-v7-center-card').filter({has:F.locator('h4',{hasText:new RegExp('^\\s*'+esc(label)+'\\s*$')})});
 try{await card.first().waitFor({timeout:12000});}catch(e){throw new Blocked('P16_CENTER_NOT_NAVIGABLE_IN_UI');}
 if(!(await card.count()))throw new Blocked('P16_CENTER_NOT_NAVIGABLE_IN_UI');
 await card.first().locator('button',{hasText:/^Consulter/}).click();
 await F.locator('.kmc-v7-heading h3',{hasText:new RegExp('^\\s*'+esc(label)+'\\s*$')}).waitFor({timeout:15000});
 return F;
}
async function submit(form,btnText,urlRe){
 // l'overlay se retire pendant le clic (jamais d'interception) ; un clic non actionnable n'est PAS rejoue : le rapprochement PG precede tout nouvel essai
 const yieldOverlay=h=>page.evaluate(x=>{if(window.__recetteGuideYield)window.__recetteGuideYield(x);},h).catch(()=>{});
 const btn=form.locator('button[type=submit]',{hasText:btnText}).first();
 await btn.scrollIntoViewIfNeeded({timeout:10000}).catch(()=>{});await yieldOverlay(true);
 let resp;const seen=[],onRes=r=>{const q=r.request();if(!['GET','HEAD','OPTIONS'].includes(q.method()))seen.push(q.method()+' '+new URL(r.url()).pathname+' -> '+r.status());};
 // bouton inactif = aucune requete possible : constat explicite (la revue embarquee du cockpit est en qualification seule), jamais un clic dans le vide
 const any=(await btn.count())?btn:form.locator('button[type=submit]').first();
 if((await any.count())&&await any.isDisabled({timeout:2000}).catch(()=>false)){await yieldOverlay(false);throw Object.assign(new Error('P16_SUBMIT_BUTTON_DISABLED'),{p16:'P16_SUBMIT_BUTTON_DISABLED',blocked:true,detail:{button:(await any.innerText().catch(()=>'')).replace(/\s+/g,' ').trim().slice(0,80),disabled:true,routeAttendue:String(urlRe),observe:'aucune requete emise',lecture:'le geste natif de ce formulaire est desactive par le front (arbitrage proprietaire)'}});}
 page.on('response',onRes);
 try{[resp]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&urlRe.test(new URL(r.url()).pathname),{timeout:30000}),btn.click({timeout:15000})]);}
 catch(e){throw Object.assign(new Error('P16_SUBMIT_NOT_CONFIRMED_BY_HTTP_READBACK_REQUIRED: '+String(e.message||e).split('\n')[0].slice(0,160)),{p16:'P16_SUBMIT_NOT_CONFIRMED_BY_HTTP_READBACK_REQUIRED',detail:{routeAttendue:String(urlRe),observe:seen.length?seen.slice(0,5):'aucune requete emise',erreur:String(e.message||e).split('\n')[0].slice(0,160)}});}
 finally{page.off('response',onRes);await yieldOverlay(false);}
 const status=resp.status();let body=null;try{body=await resp.json();}catch{}
 check(status>=200&&status<=201,'P16_HTTP_'+status+(body&&body.code?'_'+String(body.code).slice(0,40):''));
 return {status,outcome:body?.outcome||null};
}
const REFRE=/\/cost-centers\/references$/,POSTRE2=/\/cost-centers\/families\/[0-9a-f-]{36}\/posts$/;
async function uiGesture(p,kind,rs,centerLabel,pickResp){
 const code=codeOf(p,kind,rs),label=labelOf(p,kind,rs),reason='Qualification P16.2 '+code;
 let F;
 if(kind==='CENTER'){
  F=await cockpit(p,true);
  await openDetails(F,'Configurer les centres');const d=await openDetails(F,'Ajouter un centre');const form=d.locator('form');
  await form.locator('[name=code]').fill(code);await form.locator('[name=label]').fill(label);await form.locator('[name=reason]').fill(reason);
  return submit(form,'Enregistrer',REFRE);
 }
 await cockpit(p,true); F=await ensureCenter(p,centerLabel);
 if(kind==='FAMILY'||kind==='RESOURCE'){
  await openDetails(F,'Configurer ce centre');const d=await openDetails(F,kind==='FAMILY'?'Ajouter une famille':'Ajouter une ressource');const form=d.locator('form');
  await form.locator('[name=code]').fill(code);await form.locator('[name=label]').fill(label);
  if(kind==='RESOURCE')await form.locator('[name=resourceKind]').fill('EQUIPEMENT');
  await form.locator('[name=reason]').fill(reason);return submit(form,'Enregistrer',REFRE);
 }
 if(kind==='POST'){
  const famLabel=labelOf(p,'FAMILY',rs),resLabel=labelOf(p,'RESOURCE',rs);
  const fb=F.locator('button.kmc-v7-family',{hasText:new RegExp('^\\s*'+esc(famLabel)+'\\s*$')});await fb.first().waitFor({timeout:15000});await fb.first().click();
  const d=await openDetails(F,'Ajouter un poste');const form=d.locator('form');
  await form.locator('[name=label]').fill(label);await form.locator('[name=code]').fill(code);
  await form.locator('[name=economicNature]').selectOption('FIXED');
  await form.locator('[name=allocationPerimeter]').selectOption(p.market===null?'MUTUALIZED':'DIRECT');
  await form.locator('[name=allocationBasis]').fill(BASIS);
  await form.locator('[name=source]').selectOption('STRUCTURE');
  await form.locator('[name=resourceId]').selectOption({label:resLabel});
  await form.locator('[name=reason]').fill(reason);return submit(form,'Créer le poste',POSTRE2);
 }
 // RESPONSIBLE
 await openDetails(F,'Configurer ce centre');const d=await openDetails(F,'Affecter le responsable');const form=d.locator('form');
 const sel=form.locator('[name=responsibleUserId]'),opts=(await sel.locator('option').evaluateAll(os=>os.map(o=>o.value))).filter(Boolean);
 if(!opts.length)throw new Blocked('P16_NO_AUTHORIZED_RESPONSIBLE_CANDIDATE');
 const pick=opts.includes(actor.id)&&p.market===null?actor.id:opts[0];
 await sel.selectOption(pick);pickResp.id=pick;
 await form.locator('[name=reason]').fill(reason);return submit(form,'Enregistrer',REFRE);
}

// ---------- gesture engine ----------
async function runPerim(p,rs){
 const ctxRows={},dead={};
 let useFallback=false,centerLabel=labelOf(p,'CENTER',rs);
 for(const kind of KINDS){
  const id='P16.2.'+p.key+'.'+kind,rowRep={id,perim:p.key,kind,ref:kind==='RESPONSIBLE'?codeOf(p,'CENTER',rs):codeOf(p,kind,rs),state:null};
  report.rows.push(rowRep);
  const fin=(state,extra={})=>{Object.assign(rowRep,{state},extra);save();};
  log('RUNNING','P16.2 '+p.name+' — '+({CENTER:'creation du centre de cout',FAMILY:'creation de la famille rattachee',RESOURCE:'creation de la ressource',POST:'creation du poste (famille + ressource)',RESPONSIBLE:'affectation du responsable'})[kind]);
  log('METIER',METIER[kind]);
  log('CONTEXTE','marche : '+(p.market||'Groupe (central)')+' | profil : '+actor.role+' | attendu : '+CONTRACTS[kind]);
  const prereq=kind==='CENTER'?[]:kind==='POST'?['CENTER','FAMILY','RESOURCE']:kind==='RESPONSIBLE'?['CENTER']:['CENTER'];
  const bad=prereq.find(k=>dead[k]);
  if(bad){const ne=dead[bad]==='NE';fin(ne?'NOT_EXECUTED':'BLOCKED',{reason:'P16_PREREQ_'+bad});log(ne?'NOT_EXECUTED':'BLOCKED',id+' — P16_PREREQ_'+bad);dead[kind]=ne?'NE':true;continue;}
  try{
   if(!await gate())throw new Blocked('P16_STOPPED_BY_OPERATOR');
   console.log(ia.banner({id,title:'P16.2 '+p.name+' '+kind,metier:METIER[kind],market:p.market,role:actor.role,object:rowRep.ref,contract:CONTRACTS[kind]}));
   const wasPending=!!storeData.pending[id];
   const center=useFallback?await pgCenter(p,rs,true):ctxRows.center||null;
   if(kind!=='CENTER'&&!center)throw Object.assign(Error('P16_PG_CENTER_ABSENT'),{p16:'P16_PG_CENTER_ABSENT'});
   ctxRows.center=center||ctxRows.center;
   let row,proof,outcomeInfo={};
   const fresh=async()=>kind==='RESPONSIBLE'?pgCenter(p,rs,useFallback):pgRow(p,kind,rs,ctxRows.center);
   row=await fresh();
   const ref=rowRep.ref,cp=storeData.entries[id];
   let acquired=false;
   if(kind==='RESPONSIBLE'){
    const c=await pgCenter(p,rs,useFallback);
    if(c&&c.responsible_user_id){const mid=await marketId(p.market);check(await authorized(p,c.responsible_user_id,mid),'P16_PG_RESPONSIBLE_NOT_AUTHORIZED');
     check(!useFallback,'P16_FALLBACK_RESPONSIBLE_FORBIDDEN');
     proof={center_id:c.id,responsible_user_id:c.responsible_user_id,is_active:c.is_active};check(c.is_active===true,'P16_PG_CENTER_NOT_ACTIVE');acquired=true;row=c;}
   }else if(row){proof=await verifyRow(p,kind,row,rs,ctxRows);acquired=true;}
   if(acquired){
    const h=sha(proof);
    if(wasPending){storeData=rsm.clearPending(storeData,id);saveStore();outcomeInfo.recovered='INTERRUPTION_APRES_ECRITURE_RAPPROCHEE_SANS_REECRITURE';log('ACQUIS',id+' interrompu apres ecriture reussie : objet relu en PG, reprise sans rejeu');}
    if(cpValid(cp,ref,h)){log('ACQUIS',id+' relu — aucune nouvelle ecriture');outcomeInfo={...outcomeInfo,checkpoint:'EXISTANT_VALIDE'};}
    else{ if(cp)log('ACQUIS',id+' checkpoint invalide ou perime — remplace apres relecture PG');
     else log('ACQUIS',id+' present en PG sans checkpoint (transaction reussie, checkpoint perdu) — rapproche sans reecriture');
     storeData.entries[id]=mkCp(id,ref,CONTRACTS[kind],proof,h);saveStore();log('CHECKPOINT',id+' enregistre');outcomeInfo={...outcomeInfo,checkpoint:cp?'REMPLACE':'RAPPROCHE'};}
    ctxRows[kind]=row;if(kind==="CENTER")ctxRows.center=row;fin('ACQUIS',{uuid:row.id,pg:proof,...outcomeInfo});await pause();continue;
   }
   if(cp)throw Object.assign(Error('P16_CHECKPOINT_WITHOUT_OBJECT'),{p16:'P16_CHECKPOINT_WITHOUT_OBJECT'});
   // real UI gesture (never in readback / outside a targeted replay selection)
   if(MODE==='readback'||!rsm.selects(ONLY,id)){const why=MODE==='readback'?'READBACK_NO_WRITE':'NOT_SELECTED_FOR_TARGETED_REPLAY';fin('NOT_EXECUTED',{reason:why});log('NOT_EXECUTED',id+' — '+why);dead[kind]='NE';continue;}
   await G.begin(id,{perim:p.key,ref});
   await ensureBrowser();cur.market=p.market;
   const pickResp={};let res;cur.armed=true;
   try{res=await uiGesture(p,kind,rs,useFallback?FALLBACK_LABELS[FALLBACK]:centerLabel,pickResp);}
   catch(e){
    if(kind!=='CENTER'&&e.blocked&&e.p16==='P16_CENTER_NOT_NAVIGABLE_IN_UI'&&!useFallback){
     report.reserves.push({perim:p.key,reason:'P16_CENTER_NOT_NAVIGABLE_IN_UI',detail:'Le centre cree par formulaire natif n\'est pas consultable dans l\'atelier (seuls les centres canoniques ont une carte) ; familles, ressources, postes et responsable ne sont pas atteignables par l\'UI native sur ce centre.'});
     if(FALLBACK&&FALLBACK_LABELS[FALLBACK]&&kind!=='RESPONSIBLE'){
      useFallback=true;log('RESERVE',p.name+' : centre P16 non navigable ; repli explicite sur le centre canonique '+FALLBACK+' (ajouts uniquement, aucun referentiel historique modifie)');
      const c2=await pgCenter(p,rs,true);check(c2,'P16_FALLBACK_CENTER_ABSENT');ctxRows.center=c2;
      res=await uiGesture(p,kind,rs,FALLBACK_LABELS[FALLBACK],pickResp);
     }else throw e;
    }else throw e;
   }
   cur.armed=false;log('PASS UI','geste realise via le formulaire natif (HTTP '+res.status+(res.outcome?', '+res.outcome:'')+')');
   await sleep(900);
   if(kind==='RESPONSIBLE'){
    const c=await pgCenter(p,rs,useFallback),mid=await marketId(p.market);
    check(c&&c.responsible_user_id===pickResp.id&&c.is_active===true,'P16_PG_RESPONSIBLE_MISMATCH');check(await authorized(p,c.responsible_user_id,mid),'P16_PG_RESPONSIBLE_NOT_AUTHORIZED');
    proof={center_id:c.id,responsible_user_id:c.responsible_user_id,is_active:c.is_active};row=c;
   }else{row=await fresh();check(row,'P16_PG_ROW_ABSENT_AFTER_UI');proof=await verifyRow(p,kind,row,rs,ctxRows);}
   log('PASS PG',({CENTER:'centre present, rattachement '+(p.market||'Groupe')+' confirme',FAMILY:'famille rattachee au centre confirmee',RESOURCE:'ressource rattachee au centre confirmee',POST:'poste FIXE/'+(p.market?'DIRECT':'MUTUALISE')+' rattache famille + ressource, charge de structure liee',RESPONSIBLE:'responsable autorise (capacites verifiees), centre actif'})[kind]);
   await G.end(id);
   const shot=path.join(dir,id+'.png');await page.screenshot({path:shot,animations:'disabled'}).catch(()=>{});
   const h=sha(proof);storeData.entries[id]=mkCp(id,ref,CONTRACTS[kind],proof,h);saveStore();log('CHECKPOINT',id+' enregistre');
   ctxRows[kind]=row;if(kind==="CENTER")ctxRows.center=row;fin('PASS',{uuid:row.id,http:res.status,outcome:res.outcome,pg:proof,checkpoint:'ENREGISTRE',screenshot:path.basename(shot)});await pause();
  }catch(e){
   cur.armed=false;dead[kind]=true;const r=reasonOf(e);
   if(e.blocked||/^P16_(CENTER_NOT_NAVIGABLE_IN_UI|COCKPIT_NOT_REACHABLE|NO_AUTHORIZED_RESPONSIBLE_CANDIDATE)/.test(r)){rowRep.state='BLOCKED';rowRep.reason=r;log('BLOCKED',id+' — '+r);}
   else{rowRep.state='FAIL';rowRep.reason=r;log('FAIL',id+' — '+r);}
   save();
  }
 }
 // isolation: P16 references of this perimeter exist only in its own scope
 const id='P16.2.'+p.key+'.ISOLATION',pre='P16\\_'+p.key+'\\_%';
 try{
  const mid=await marketId(p.market);
  const q=async(t)=>(await db.query('SELECT count(*)::int AS n FROM '+t+" x JOIN economic_cost_centers c ON c.id="+(t==='economic_cost_centers'?'x.id':'x.center_id')+' WHERE x.code LIKE $1 AND c.market_id IS DISTINCT FROM $2::uuid',[pre,mid])).rows[0].n;
  const leaks=(await q('economic_cost_centers'))+(await q('economic_cost_families'))+(await q('economic_cost_resources'))+(await q('economic_cost_posts'));
  check(leaks===0,'P16_PG_CROSS_SCOPE_LEAK');
  report.rows.push({id,perim:p.key,kind:'ISOLATION',state:'PASS',pg:{foreignScopeRows:0}});log('PASS PG',id+' aucune reference '+p.key+' hors de son perimetre');
 }catch(e){report.rows.push({id,perim:p.key,kind:'ISOLATION',state:'FAIL',reason:reasonOf(e)});log('FAIL',id+' — '+reasonOf(e));}
 save();
}
const mkCp=(id,ref,contract,proof,hash)=>({id,target:{db:T.db,fingerprint:storeData.identity?.instance||T.fp,durable:storeData.identity?.durable||null,sha:T.sha},runId:run?.runId||null,business:{ref},contract:{id:contract,sourceHash:contractHash},proof:{hash,fields:proof},at:new Date().toISOString()});

// ---------- snapshots ----------
async function snapshot(){
 const {rows}=await db.query("SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname='public' ORDER BY tablename");
 const names=rows.map(x=>x.tablename).filter(n=>/^(economic_|market_|markets$|charges$|assignment_|membership_capabilities$|pricing_global_access_grants$|pricing_market_decision_policy_events$|relais$|providers$)/.test(n)||/audit/.test(n)||(STEPS.includes('P16.4-LOC')&&/^(orders$|order_|recipients$|invoices$|payment|local_stock|physical_offers$|product_market_|pickup|relay_|sav_|refund|wallet|inventory|parcel|shipment|purchase_order|purchase_lines$|hub_|international_|customs_|cash_|scans$|disputes$|transaction_documents$|client_notifications$|products$|product_skus$|financial_|finance_|accounting_)/.test(n)));
 const out={};await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 try{for(const n of names){check(/^[a-z0-9_]+$/.test(n),'P16_TABLE_NAME');
  const sql=/audit/.test(n)&&env.KOMERCE_P16_LOC_AUTO!=='1'?'SELECT count(*)::text AS count,\'\'::text AS hash FROM public."'+n+'"':'SELECT count(*)::text AS count,md5(coalesce(string_agg(h,\',\' ORDER BY h),\'\')) AS hash FROM (SELECT md5(to_jsonb(t)::text) AS h FROM public."'+n+'" t) x';
  out[n]=(await db.query(sql)).rows[0];}await db.query('COMMIT');}
 catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}
 return out;
}
const gate=ia.makeGate({stepByStep:STEPBYSTEP&&env.KOMERCE_P16_LOC_AUTO!=='1'});
/** Write guard: pending journal + before/after deltas checked against the per-step allow-list (B6). */
const G={cur:null,
 async begin(id,info){storeData=rsm.markPending(storeData,id,run.runId,new Date().toISOString());saveStore();G.cur={id,info,before:await snapshot()};},
 async cancel(id){storeData=rsm.clearPending(storeData,id);saveStore();G.cur=null;},
 // intention incertaine reconciliee : le journal est conserve (archive append-only avec la preuve PG d'absence), jamais efface
 async reconcileAbsent(id,proof){const prev=(storeData.pending||{})[id];storeData.reconciled=storeData.reconciled||[];storeData.reconciled.push({id,pending:prev||null,proof,runId:run.runId,at:new Date().toISOString(),verdict:'ABSENT_PROVEN_PG'});storeData=rsm.clearPending(storeData,id);saveStore();G.cur=null;},
 async end(id,commitProof){
  const c=G.cur;check(c&&c.id===id,'P16_WRITE_GUARD_STATE');
  const after=await snapshot(),res=wl.evaluateStep({id,perim:c.info.perim,actorRole:actor.role,objectRef:c.info.ref,before:c.before,after,wrote:true});
  (report.writeChecks=report.writeChecks||[]).push({id,kind:res.kind,wrote:!wl.READ_ONLY.test(res.kind),actorRole:actor.role,perim:c.info.perim,ok:res.ok,violations:res.violations,delta:Object.fromEntries(Object.entries(res.delta).filter(([,d])=>d.changed))});
  G.cur=null;
  if(!res.ok)throw Object.assign(new Error('P16_WRITE_NOT_ALLOWED:'+res.violations.map(x=>x.code+(x.table?'@'+x.table:'')).join(',')),{p16:'P16_WRITE_NOT_ALLOWED:'+res.violations.map(x=>x.code+(x.table?'@'+x.table:'')).join(',').slice(0,150)});
  if(commitProof)commitProof();storeData=rsm.clearPending(storeData,id);saveStore();
 }};
function m06JournalDigest(){
 const d=path.join(env.KOMERCE_RECIPE_CACHE,reg.getTarget('M06').journalPrefix+reg.getTarget('M06').fingerprint);
 if(!fs.existsSync(d))return 'ABSENT';
 return sha(fs.readdirSync(d).filter(f=>f.endsWith('.json')).sort().map(f=>f+':'+sha(fs.readFileSync(path.join(d,f)))));
}
async function m06Stats(){const {rows:[r]}=await db.query("SELECT coalesce(sum(tup_inserted+tup_updated+tup_deleted),0)::text AS w FROM pg_stat_database WHERE datname=$1",[M06.db]);return r.w;}

async function main(){
 if(env.KOMERCE_P16_LOC_AUTO==='1')check(MODE==='resume'&&INTERACTIVE&&env.KOMERCE_P16_LOC_WRITE==='1'&&STEPS.length===1&&STEPS[0]==='P16.4-LOC'&&MARKETS_SEL.length===1&&MARKETS_SEL[0]==='KM'&&WRITE_MARKETS.length===1&&WRITE_MARKETS[0]==='KM'&&T.base==='http://127.0.0.1:3918'&&T.db==='komerce_p16_test'&&T.pgPort===5433,'P16_LOC_AUTO_SCOPE_FORBIDDEN');
 check(root&&env.KOMERCE_RECIPE_CACHE&&env.KOMERCE_RECIPE_CHROME&&env.KOMERCE_RECIPE_PG_PASSWORD,'P16_ENV_INCOMPLETE');
 const {Client}=req()('pg');
 db=new Client({host:'127.0.0.1',port:T.pgPort,database:T.db,user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000,options:'-c default_transaction_read_only=on'});
 await db.connect();
 const {rows:[ro]}=await db.query("SELECT current_setting('transaction_read_only') AS ro");check(ro.ro==='on','P16_PG_NOT_READONLY');
 storeFile=path.join(env.KOMERCE_RECIPE_CACHE,'p16-checkpoints-'+T.fp,'P16.json');loadStore();
 await targetCheck();log('ACQUIS','P16.1 Infrastructure locale isolee — cible '+T.db+' / '+T.port+' / identite durable '+report.identity.durable+' / instance '+report.identity.instance+' ('+report.identity.state+')');
 // migrations 477/506/507/508 : presence seulement (jamais rejouees) ; absence = reserve bloquante pour les lots qui en dependent
 try{const {rows:mg}=await db.query("SELECT substring(filename from '^[0-9]+') AS n FROM schema_migrations WHERE filename ~ '^(477|506|507|508)_'");const have=new Set(mg.map(x=>x.n)),miss=['477','506','507','508'].filter(n=>!have.has(n));
  report.rows.push({id:'P16.2.PG.MIGRATIONS',state:miss.length?'BLOCKED':'PASS',reason:miss.length?'P16_MIGRATIONS_ABSENT_'+miss.join('+'):undefined,detail:{present:[...have],replayed:false}});log(miss.length?'BLOCKED':'PASS PG','migrations 477/506/507/508 : '+(miss.length?'absentes '+miss.join(','):'presentes (verification seule, aucun rejeu)'));
 }catch(e){report.rows.push({id:'P16.2.PG.MIGRATIONS',state:'BLOCKED',reason:'P16_MIGRATIONS_PROBE_'+String(e&&e.code||'ERR')});}
 const alloc=rsm.allocateRun(storeData,MODE,{only:ONLY,replaySeq:REPLAY_SEQ,steps:STEPS});storeData=alloc.store;run=alloc.run;saveStore();
 dir=path.join(env.KOMERCE_RECIPE_CACHE,run.runId);fs.mkdirSync(dir,{recursive:true});
 report.run=run;report.mode=MODE;report.marketsSelected=MARKETS_SEL;report.step='P16:'+STEPS.join('+');
 contractHash=sha(['services/economic-cost-reference-service.js','public/dashboards/canonical/js/pricing-economic-cockpit.js','routes/admin-pricing-workspace.js'].map(f=>sha(fs.readFileSync(path.join(root,f)))));
 report.reportDir=dir;report.checkpointFile=storeFile;report.contractSourceHash=contractHash;
 before=await snapshot();report.snapshotBefore=before;m06Before=await m06Stats();m06Journal0=m06JournalDigest();report.m06JournalBefore=m06Journal0;report.m06WriteCounterBefore=m06Before;save();
 report.selection={markets:MARKETS_SEL,p162:SELECTED.map(p=>p.key),lots3to5:PERIMS.filter(p=>p.market&&MARKETS_SEL.includes(p.key)).map(p=>p.key),lot6:'KM,CM,CG (cloisonnement : toujours les trois marches, refus croises)'};log('SELECTION','P16.2 : '+report.selection.p162.join(',')+' | P16.3-P16.5 : '+(report.selection.lots3to5.join(',')||'aucun')+' | P16.6 : '+report.selection.lot6);
 const rs=run.suffixSeq;log('MODE',MODE+' | run '+run.runId+(rs?' | suffixe _R'+rs+(REPLAY?' (nouvelles references, aucun objet existant touche)':' (reprise du jeu _R'+rs+')'):' | references de base')+(MODE==='readback'?' | AUCUNE ECRITURE':''));
 // actor : admin with active global pricing grant (needed for Groupe), from the local vault only
 vault=JSON.parse(env.KOMERCE_RECIPE_MARKET_VAULT||'{}');if(env.KOMERCE_P16_LOC_AUTO==='1'){for(const a of Object.values(JSON.parse(env.KOMERCE_RECIPE_ACCOUNTS||'{}')||{}))if(a?.email&&a.password&&!vault[a.email])vault[a.email]=a;}
 const {rows:admins}=await db.query("SELECT u.id,u.email,u.role,EXISTS(SELECT 1 FROM pricing_global_access_grants g WHERE g.user_id=u.id AND g.revoked_at IS NULL) AS g FROM users u WHERE u.role='admin' AND u.email=ANY($1::text[]) ORDER BY g DESC,(u.email='admin@komerce.km') DESC,u.email",[Object.keys(vault)]);
 if(!admins.length)throw new Blocked('P16_CENTRAL_TEST_ACCOUNT_MISSING');
 actor={...admins[0],password:vault[admins[0].email].password};report.actor={role:actor.role,idPrefix:actor.id.slice(0,8),globalGrant:admins[0].g};
 if(!admins[0].g)report.reserves.push({perim:'GROUPE',reason:'P16_NO_GLOBAL_PRICING_GRANT',detail:'Aucun admin du coffre n\'a de grant global actif : le perimetre Groupe sera refuse par le serveur.'});
 const centralActor=actor; const switchActor=async (email,role="market_operator")=>{check(role==="market_operator"||(email&&["client","agent_relais","admin"].includes(role)&&env.KOMERCE_P16_LOC_AUTO==="1"&&env.KOMERCE_P16_LOC_WRITE==="1"&&STEPS.includes("P16.4-LOC")&&MODE!=="readback"),"P16_ACTOR_ROLE_FORBIDDEN");let next=centralActor;if(email){check(vault[email]?.password,"P16_ACTOR_VAULT_MISSING");const q=await db.query("SELECT id,email,role FROM users WHERE email=$1 AND role=$2 AND ($2='market_operator' OR EXISTS (SELECT 1 FROM e2e_test_accounts t WHERE t.user_id=users.id))",[email,role]);check(q.rows.length===1,"P16_ACTOR_NOT_FOUND");next={...q.rows[0],password:vault[email].password};}if(actor.id!==next.id){if(browser)await browser.close();browser=null;ctx=null;page=null;lastPost=null;actor=next;}await ensureBrowser();}; const cpTargetOk=cp=>!!cp&&cp.target?.db===T.db&&idn.checkpointTargetOk(cp,storeData.identity);
 if(STEPS.includes('P16.2'))for(const p of SELECTED){log('PERIMETRE','=== P16.2 '+p.name+' ===');try{await switchActor(p.market?RR.operatorEmail(p.market):null);await runPerim(p,rs);}finally{await switchActor(null);}await pause();}
 const H={setLocLease:t=>{cur.locLease=t;},clearLocLease:()=>{const t=cur.locLease;cur.locLease=null;return t;},locNativeWrite,relogin,get sessionLost(){return sessionLost;},corr:m=>gd.corrGet(storeData,m),corrSet:(m,patch)=>{storeData=gd.corrSet(storeData,m,patch);saveStore();},guide,writeMarkets:WRITE_MARKETS,get stopped(){return stoppedReason;},set stopped(v){stoppedReason=v;},G,gate,banner:ia.banner,MODE,ONLY,selects:rsm.selects,pendingOf:id=>storeData.pending[id]||null,clearPending:id=>{storeData=rsm.clearPending(storeData,id);saveStore();},cpTargetOk,sel:p=>p.market!==null&&MARKETS_SEL.includes(p.key),run:()=>run,switchActor,T,M06,env,db,report,log,check,sha,sleep,pause,esc,Blocked,reasonOf,PERIMS,codeOf,labelOf,marketId,authorized,rs,cur,mkCp,cpValid,snapshot,
  store:()=>storeData,saveStore,actor:()=>actor,page:()=>page,ctx:()=>ctx,dir:()=>dir,vault,ensureBrowser,cockpit,failShot,ensureCenter,openDetails,unfold,submit,lastPost:()=>lastPost,
  freshModel:async p=>{await ensureBrowser();cur.market=p.market;
   try{const {model,value}=await captureModel({page,market:p.market,timeoutMs:30000,act:()=>cockpit(p,true)});return {F:value,model};}
   catch(e){await failShot('P16.freshModel.'+(p.key||'G'));throw e;}},
  requireRt:()=>req(),
  GUIDED,GR,ctl,anom,guardState,pushOverlay,stoppedNow:()=>ctl.stopped,runIdNow:()=>run&&run.runId,setGuidedOp:o=>{guidedOp=o;pushOverlay();},
  targetCheck,m06Unchanged:async()=>{const m=await m06Stats();return m===m06Before&&m06JournalDigest()===m06Journal0;},
  closeBrowser:async()=>{try{if(browser)await browser.close();}catch{}browser=null;ctx=null;page=null;}};
 if(GUIDED){report.guided={scenario:env.KOMERCE_P16_GUIDED_SCENARIO||'A',slowMo:SLOWMO,pauseMs:GR.TIMING.pauseMs};detachKeys=GR.attachKeys(ctl);anom.setDir(dir);ctl.onChange(()=>{pushOverlay();if(ctl.stopped){report.guided.stopped=ctl.reason;H.closeBrowser();}});}
 if(ECO_OPEN&&!GUIDED)detachKeys=GR.attachKeys(ctl);
 const lots=require('./Lots-P16.cjs');
 if(ECO_OPEN){log('LOT','=== eco-open-proof '+ECO_OPEN+' ===');try{const EOP=require('./Eco-Open-Proof.cjs'),io=await EOP.makeRunnerIO(H,{code:ECO_OPEN,policyFile:(()=>{try{return JSON.parse(fs.readFileSync(env.KOMERCE_P16_ECO_POLICY_FILE,'utf8'));}catch{return null;}})()}).init();const res=await EOP.runEcoOpenProof(io,{code:ECO_OPEN});for(const r of res.rows)report.rows.push(r);/* ecritures XR deja jugees etape par etape par la liste blanche de la sequence (EOP.RULES) : declarees au controle global */const KMAP={'ECO.08':'ECO_POLICY','ECO.09':'ECO_MARKET_OPEN','ECO.10':'XR_BUDGET','ECO.11':'READ_ONLY'};for(const r0 of res.rows){const r={...r0,kind:KMAP[r0.kind]||r0.kind};if(r.state==='PASS'&&EOP.RULES&&EOP.RULES[r.kind])(report.observedTables=report.observedTables||[]).push(...Object.keys(EOP.RULES[r.kind].tables),'market_delegation_audit');/* journal d'audit natif des gestes XR, deja tolere etape par etape (EOP AUDIT) */}for(const r of res.reserves)addReserve(r.reason,r.detail);report.ecoOpen=res.status;}catch(e){const r=reasonOf(e);report.rows.push({id:'P16.4-ECO-OPEN.LOT',lot:'P16.4-ECO-OPEN',state:e.blocked?'BLOCKED':'FAIL',reason:r});log('FAIL',r);}save();}
 else if(GUIDED){log('LOT','=== ECO KM guide (scenario '+report.guided.scenario+') ===');try{await require('./Guided-Eco.cjs').runGuidedEco(H);}catch(e){const r=reasonOf(e);report.rows.push({id:'P16.4-ECO-G.LOT',lot:'P16.4-ECO-G',state:e.operatorStop?'NOT_EXECUTED':e.blocked?'BLOCKED':'FAIL',reason:r});log(e.operatorStop?'NOT_EXECUTED':e.blocked?'BLOCKED':'FAIL',r);}save();}
 else for(const lot of ['P16.3','P16.4','P16.4-ECO','P16.4-ERGO','P16.4-LOC','P16.5','P16.6','P16.7'])if(STEPS.includes(lot)){log('LOT','=== '+lot+' ===');try{await lots[lot==='P16.4-ECO'?'run4Eco':lot==='P16.4-ERGO'?'run4Ergo':lot==='P16.4-LOC'?'run4Loc':'run'+lot.replace('P16.','')](H);}catch(e){const r=reasonOf(e);report.rows.push({id:lot+'.LOT',lot,state:e.blocked?'BLOCKED':'FAIL',reason:r});log(e.blocked?'BLOCKED':'FAIL',lot+' — '+r);await failShot(lot+'.LOT');}save();}
 await targetCheck();
}
main().catch(async e=>{const r=reasonOf(e);report.fatal=r;await failShot('P16.fatal');report.rows.push({id:'P16.2.PREFLIGHT',state:e.blocked?'BLOCKED':'FAIL',reason:r});log(e.blocked?'BLOCKED':'FAIL','P16.2 '+r);process.exitCode=1;}).finally(async()=>{try{await finalize();}catch(e){report.fatal=report.fatal||'P16_FINALIZE_ERROR:'+reasonOf(e);process.exitCode=ec.EXIT.RUNNER_ERROR;try{save();}catch(e2){console.error('P16_REPORT_SAVE_FAILED');}}});
async function finalize(){
 try{if(browser)await browser.close();}catch{}
 if(detachKeys){try{detachKeys();}catch{}}
 if(GUIDED){anom.flush();report.guided=Object.assign(report.guided||{},{anomalies:anom.count(),integrityStop:anom.hasIntegrity(),anomalyFiles:['anomalies.json','anomalies.md']});}
 if(db&&before){try{
  const after=await snapshot();report.snapshotAfter=after;
  const ev=wl.evaluateRun({before,after,writtenKinds:(report.writeChecks||[]).filter(w=>w.wrote).map(w=>w.kind),observedTables:env.KOMERCE_P16_LOC_AUTO==='1'?[]:report.observedTables||[]});report.drift=ev.drift;
  report.rows.push({id:'P16.2.PG.SNAPSHOT',state:ev.ok?'PASS':'FAIL',drift:ev.drift,unexpected:ev.unexpected,reason:ev.ok?undefined:'P16_UNEXPECTED_DRIFT:'+ev.unexpected.join(',')});log(ev.ok?'PASS PG':'FAIL','empreintes PG avant/apres : tables modifiees = '+(ev.drift.join(', ')||'aucune')+(ev.ok?'':' | inattendues : '+ev.unexpected.join(', ')));
  const m=await m06Stats();report.m06WriteCounterAfter=m;const m06j=m06JournalDigest();const mv=wl.assertM06Untouched({counterBefore:m06Before,counterAfter:m,journalBefore:m06Journal0,journalAfter:m06j});
  report.rows.push({id:'P16.2.M06.UNTOUCHED',state:mv.ok?'PASS':'FAIL',reason:mv.ok?undefined:mv.violations.join(',')});log(mv.ok?'PASS PG':'FAIL','M06 : compteur d\'ecritures du cluster et journal permanent inchanges ('+m06Before+' -> '+m+')');
  const iv=ia.interfaceVerdict(track.generations||[]);report.interfaces={generations:[...new Set((track.generations||[]).map(g=>g.generation))],jsErrors:(track.jsErrors||[]).length,httpErrors:(track.httpErrors||[]).length};
  report.rows.push({id:'P16.UI.INTERFACE_UNIFORM',state:iv.state,reason:iv.reason,detail:report.interfaces});
  if((track.jsErrors||[]).length||(track.httpErrors||[]).length)report.rows.push({id:'P16.UI.BROWSER_ERRORS',state:'RESERVE',reason:'JS_OR_HTTP5XX_ERRORS_OBSERVED',detail:{js:(track.jsErrors||[]).slice(0,10),http:(track.httpErrors||[]).slice(0,10)}});
 }catch(e){report.rows.push({id:'P16.2.PG.SNAPSHOT',state:'FAIL',reason:reasonOf(e)});log('FAIL','snapshot apres : '+reasonOf(e));}}
 if(db)await db.end().catch(()=>{});
 try{guide.close();}catch{}
 const rows=report.rows,cnt=s=>rows.filter(x=>x.state===s).length;
 const gestes=rows.filter(x=>KINDS.includes(x.kind));
 const okRow=x=>['PASS','ACQUIS'].includes(x.state);
 const lotOf=x=>x.lot||(x.id.match(/^(P16\.\d)/)||[])[1]||'P16.2';
 const lotsSel=STEPS;report.lotVerdicts={};
 for(const l of lotsSel){const rr=rows.filter(x=>(lotOf(x)===l||String(lotOf(x)).startsWith(l+'-'))&&!/^P16\.(2\.PG|2\.M06|UI)\./.test(x.id));
  const bad=rr.filter(x=>x.state==='FAIL'||x.state==='BLOCKED'),res=rr.filter(x=>x.state==='RESERVE');
  report.lotVerdicts[l]=!rr.length?'NOT_RUN':bad.length?(bad.some(x=>x.state==='FAIL')?'FAIL':'BLOCKED'):rr.some(x=>x.state==='NOT_EXECUTED')?'NOT_EXECUTED':res.length?'RESERVES':'PASS';}
 if(STEPS.includes('P16.2')&&gestes.length!==20&&report.lotVerdicts['P16.2']==='PASS')report.lotVerdicts['P16.2']='NOT_PROVEN';
 const ok=MODE!=='readback'&&Object.values(report.lotVerdicts).every(v=>v==='PASS')&&rows.filter(x=>x.id.startsWith('P16.2.PG')||x.id.startsWith('P16.2.M06')).every(okRow)&&!report.networkBlocked.length&&!report.fatal;
 report.evidence=gd.evidenceSummary(rows,{runId:run&&run.runId});
 report.verdict=ec.aggregateVerdict(rows,ok);report.summary={rows:rows.length,pass:cnt('PASS'),acquis:cnt('ACQUIS'),reserve:cnt('RESERVE'),fail:cnt('FAIL'),blocked:cnt('BLOCKED'),notExecuted:cnt('NOT_EXECUTED')};
 try{fs.writeFileSync(path.join(dir,'P16-consolidated.json'),JSON.stringify({verdict:report.verdict,lotVerdicts:report.lotVerdicts,summary:report.summary,reserves:report.reserves,notPass:rows.filter(x=>!okRow(x)).map(x=>({id:x.id,state:x.state,reason:x.reason})),target:report.target,checkpointFile:storeFile},null,2));}catch{}
 save();
 console.log(JSON.stringify({verdict:report.verdict,lots:report.lotVerdicts,...report.summary,networkBlocked:report.networkBlocked.length,reserves:report.reserves,failed:rows.filter(x=>['FAIL','BLOCKED','RESERVE'].includes(x.state)).map(x=>({id:x.id,state:x.state,reason:x.reason})),report:dir&&path.join(dir,'report.json'),checkpoints:storeFile,certified:false},null,2));
 report.exitCode=ec.exitCodeFor({rows,certifiedOk:ok,fatal:!!report.fatal});report.exitName=ec.NAME[report.exitCode];process.exitCode=report.exitCode;try{save();}catch{}
 console.log('[VERDICT] '+report.verdict+' | code de sortie '+report.exitCode+' ('+report.exitName+') : 0=certifie, 10=runner OK mais NOT_PROVEN, 20=FAIL, 30=BLOCKED, 1=erreur runner');
}
