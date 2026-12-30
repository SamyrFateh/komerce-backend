/** @komerce-arch-lite
 * @role c04-guided-server
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Loopback-only guide for the C04/M06 rehearsal: opens the real V44 screens in Chromium per role, observes native responses, re-reads PostgreSQL and records technical and human validations separately. It never submits a business action itself, except the explicit native admission of the nine products.
 * @db-read membership_capabilities, sourcing_global_access_grants, users, e2e_test_accounts, relais, markets, market_operating_assignments, assignment_memberships
 * @db-write none
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const {createRequire}=require('node:module');
const M=require('./model.cjs'),O=require('./oracles.cjs'),P=require('./prepare.cjs');
const BASE='http://127.0.0.1:3918',PORT=3930,DB={host:'127.0.0.1',port:5433,database:'komerce_p16_test'};
const {need,err}=M;
const VIEWPORT={width:1440,height:900};
/** Droits marché exercés par les gestes du parcours ; leur absence se traduit par un 403 à l'écran. */
const NEEDS={relais:['execution.cash.confirm','execution.parcel.receive','execution.parcel.collect'],hub:['execution.parcel.ship'],transitaire:['execution.transit.confirm']};
const ROLE_LABEL={client:'Client',relais:'Agent relais',direction_hub:'Direction Hub',hub:'Agent Hub',transitaire:'Transitaire',direction:'Direction'};
const DB_ROLE={client:'client',relais:'agent_relais',direction_hub:'agent_hub',hub:'agent_hub',transitaire:'agent_transitaire',direction:'admin',responsable:'market_operator',finance:'finance',sourcing:'sourcing'};
/** Seule origine admise dans Chromium. */
const localUrl=u=>{try{const x=new URL(u);return x.origin===BASE||['data:','blob:','about:'].includes(x.protocol);}catch{return false;}};
/** Une étape n'est ouverte que si la précédente, dans l'ordre natif, est validée techniquement et humainement. */
function openable(state,market,stepId){const i=M.STEPS.findIndex(s=>s.id===stepId);need(i>=0,'C04_STEP');return M.STEPS.slice(0,i).every(s=>M.verdict(state.steps[market+'/'+s.id])==='PASS');}
function httpProof(state,market,s){const seen=state.http.filter(h=>h.market===market&&h.status<300&&s.http.test(h.method+' '+h.path));return {ok:new Set(seen.map(h=>h.path)).size>=(s.min||1),count:seen.length,last:seen.slice(-3)};}
async function actors(db,vault,env){
 const q=async(s,p=[])=>(await db.query(s,p)).rows,emails=Object.keys(vault),out={};
 const users=await q(`SELECT u.id,u.email,u.role::text,u.relais_id,r.name relais,m.code market,COALESCE((SELECT array_agg(k.code) FROM assignment_memberships b JOIN market_operating_assignments a ON a.id=b.assignment_id JOIN markets k ON k.id=a.market_id WHERE b.user_id=u.id AND b.status='ACTIVE'),'{}') markets
  FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id LEFT JOIN relais r ON r.id=u.relais_id AND r.is_active LEFT JOIN markets m ON m.id=r.market_id WHERE u.email=ANY($1::text[]) ORDER BY u.email`,[emails]);
 const admins=await q(`SELECT u.id,u.email,u.role::text FROM users u WHERE u.role='admin' AND u.email=ANY($1::text[]) ORDER BY EXISTS(SELECT 1 FROM sourcing_global_access_grants g WHERE g.user_id=u.id AND g.revoked_at IS NULL) DESC,(u.email='admin@komerce.km') DESC`,[emails]);
 const pick=(role,f=()=>true)=>users.find(u=>u.role===DB_ROLE[role]&&f(u))||null;
 for(const m of Object.keys(M.MARKETS)){out[m]={client:pick('client',u=>u.id===env.C04_BUYER_ID),relais:pick('relais',u=>u.market===m),direction_hub:pick('direction_hub',u=>u.id===env.C04_HUB_ID),
  hub:pick('hub',u=>u.id!==env.C04_HUB_ID&&u.markets.includes(m))||pick('hub',u=>u.id!==env.C04_HUB_ID&&!u.markets.length),
  transitaire:pick('transitaire',u=>u.markets.includes(m))||pick('transitaire',u=>!u.markets.length)};
  out[m].operators=users.filter(u=>u.role==='market_operator'&&u.markets.includes(m));
  // Le responsable du marché est celui qui détient réellement la décision de prix et l'exposition ; un lecteur ou un adjoint n'est jamais promu ici.
  const able=await q("SELECT DISTINCT b.user_id FROM membership_capabilities c JOIN assignment_memberships b ON b.id=c.membership_id AND b.status='ACTIVE' JOIN market_operating_assignments o ON o.id=b.assignment_id JOIN markets k ON k.id=o.market_id WHERE k.code=$1 AND c.capability IN ('pricing.activate','catalog.expose','local_offer.manage') AND c.revoked_at IS NULL GROUP BY b.user_id HAVING count(DISTINCT c.capability)=3",[m]);
  out[m].responsable=out[m].operators.find(u=>able.some(x=>x.user_id===u.id))||null;
  }
 // Finance et sourcing sont créés par la route officielle, sans marqueur de recette : seul un domaine fictif du coffre est accepté.
 const extra=await q("SELECT id,email,role::text FROM users WHERE email=ANY($1::text[]) AND email ~ '@(komerce\\.test|recette\\.komerce\\.invalid)$' AND role::text IN ('finance','sourcing') ORDER BY email",[emails]);
 for(const m of Object.keys(M.MARKETS))for(const r of ['finance','sourcing'])out[m][r]=extra.find(u=>u.role===r)||null;
 out.admin=admins[0]||null;for(const m of Object.keys(M.MARKETS))out[m].direction=out.admin;return out;
}
/** Mêmes gardes pour le guide et le pilote : boucle locale, base P16 exacte, lecture seule, aucun environnement Railway. */
async function connect(env){
 const root=path.resolve(env.KOMERCE_RECIPE_RUNTIME||''),cache=env.KOMERCE_RECIPE_CACHE,chrome=env.KOMERCE_RECIPE_CHROME;
 need(env.KOMERCE_RECIPE_RUNTIME&&cache&&chrome&&env.KOMERCE_RECIPE_PG_PASSWORD,'C04_ENV_INCOMPLETE');need(!Object.keys(env).some(k=>k.startsWith('RAILWAY_')&&env[k]),'C04_RAILWAY_FORBIDDEN');
 const vault=JSON.parse(env.KOMERCE_RECIPE_MARKET_VAULT||'{}'),password=env.KOMERCE_RECIPE_PG_PASSWORD;delete env.KOMERCE_RECIPE_MARKET_VAULT;delete env.KOMERCE_RECIPE_PG_PASSWORD;
 const cfg={C04_BUYER_ID:env.C04_BUYER_ID||'8e3a71d6-9e0d-44e1-ab92-23e3b24144f8',C04_HUB_ID:env.C04_HUB_ID||'d2b84cf2-a167-404c-8ab7-72ebf06cbc58'};
 const req=createRequire(path.join(root,'package.json')),{Client}=req('pg'),{chromium}=req('playwright'),{computeDbFingerprint}=req('./services/target-identity');
 const gate=req('./services/checkout-qualified-supplier-guard').checkQualifiedCheckout;
 const db=new Client({...DB,user:'postgres',password,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000,options:'-c default_transaction_read_only=on'});const link={lost:false};db.on('error',()=>{link.lost=true;});await db.connect();
 need((await db.query("SELECT current_setting('transaction_read_only') ro")).rows[0].ro==='on','C04_PG_NOT_READONLY');
 // L'instance change à chaque redémarrage de PostgreSQL ; la campagne est liée à l'identité durable de la base.
 const instance=(await computeDbFingerprint(db)).fingerprint;need(instance===env.KOMERCE_RECIPE_DB_FINGERPRINT,'C04_INSTANCE_PG_DIFFERENTE_DU_REGISTRE');
 const {rows:[who]}=await db.query('SELECT current_database() name,(SELECT oid::text FROM pg_database WHERE datname=current_database()) oid,(SELECT system_identifier::text FROM pg_control_system()) sys');
 need(who.name===DB.database,'C04_DB_FORBIDDEN');const fp=M.sha([who.name,who.oid,who.sys].join('|')).slice(0,24);
 return {cache,chrome,vault,cfg,chromium,gate,db,link,fp};
}
/** Un Chromium, un contexte isolé par marché et par rôle, connexion native sur /login.html. `log` reçoit les réponses observées. */
function chromiumPool({A,vault,env,chromium,chrome,log,campaign,watched,fail}){
 let browser=null;const ctxs=new Map();
 async function open(market,role,url,reload=false){
  const a=A[market]?.[role];need(a&&vault[a.email]?.password,'C04_COMPTE_ABSENT');
  if(!browser||!browser.isConnected()){ctxs.clear();browser=await chromium.launch({headless:env.C04_HEADLESS==='1',executablePath:chrome,args:env.C04_HEADLESS==='1'?['--no-sandbox']:['--start-maximized']});}
  const key=market+'/'+role;let x=ctxs.get(key);
  if(!x||x.page.isClosed()){
   if(x)await x.ctx.close().catch(()=>{});
   const ctx=await browser.newContext({viewport:env.C04_HEADLESS==='1'?VIEWPORT:null,serviceWorkers:'block'});
   await ctx.route('**/*',r=>localUrl(r.request().url())?r.continue():r.abort());
   // Sans écouteur, Playwright referme les boîtes de dialogue à la place de l'utilisateur.
   const watch=page=>page.on('dialog',()=>{}).on('response',async r=>{try{const u=new URL(r.url()),q=r.request(),method=q.method();if(u.origin!==BASE||!u.pathname.startsWith('/api/'))return;
     const line=method+' '+u.pathname,known=watched(line);
     if(r.status()<300&&(known||method!=='GET')){let extra={};if(method==='GET'){const b=await r.json().catch(()=>({}));extra={reference:b.order?.reference||null,items:(b.items||[]).filter(i=>Number(i.remaining_returnable)===1).length};}log('HTTP',{campaign:campaign(),market,role,method,path:u.pathname,status:r.status(),...extra});}
     else if(r.status()>=400&&method!=='GET'){let b={};try{b=await r.json();}catch{}const e={code:String(b.code||'HTTP_'+r.status()),detail:line+' → '+r.status()+' '+String(b.error||b.message||'').slice(0,160)};log('REFUS',{market,role,method,path:u.pathname,status:r.status(),code:e.code});fail(market+' · '+ROLE_LABEL[role],e);}
    }catch(e){if(/JOURNAL/.test(e.code||''))fail('Journal',e);}});
   ctx.on('page',watch);const page=await ctx.newPage();x={ctx,page};
   try{
   await page.goto(BASE+'/login.html?next='+encodeURIComponent(url),{waitUntil:'domcontentloaded'});
   await page.locator('#email').fill(a.email);await page.locator('#password').fill(vault[a.email].password);
   const w=page.waitForResponse(r=>r.url()===BASE+'/api/auth/login'&&r.request().method()==='POST',{timeout:20000});await page.locator('#btn-submit').click();const lr=await w;if(lr.status()!==200)throw Object.assign(err('C04_CONNEXION_REFUSEE'),{detail:a.email+' → '+lr.status()+' '+String((await lr.json().catch(()=>({}))).error||'').slice(0,120)});
   await page.waitForURL(u=>u.pathname!=='/login.html',{timeout:20000});
   const who=()=>page.evaluate(()=>fetch('/api/auth/me').then(r=>r.json())),me=await who().catch(async()=>{await page.waitForLoadState('load');return who();}),u=me.user||me;need(u.id===a.id&&u.role===DB_ROLE[role],'C04_IDENTITE_ACTEUR');
   ctxs.set(key,x);}catch(e){ctxs.delete(key);await ctx.close().catch(()=>{});throw e;}
  }else if(reload)await x.page.goto(BASE+url,{waitUntil:'domcontentloaded'});
  await x.page.bringToFront();return x;
 }
 /** Nouvelle session de navigateur : panier vide et nouvelle connexion native. */
 const fresh=async(market,role)=>{const key=market+'/'+role,x=ctxs.get(key);ctxs.delete(key);await x?.ctx.close().catch(()=>{});};
 return {open,fresh,ctxs,close:async()=>{await browser?.close().catch(()=>{});}};
}
async function main(env=process.env){
 const {cache,chrome,vault,cfg,chromium,gate,db,link,fp}=await connect(env);
 const home=path.join(cache,'c04-guided-'+fp);fs.mkdirSync(home,{recursive:true});
 const pointer=path.join(home,'active.json');
 const newId=()=>{const a='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';return 'G'+[...crypto.randomBytes(5)].map(b=>a[b%a.length]).join('');};
 let campaign,J;
 const use=id=>{need(M.CAMPAIGN.test(id),'C04_CAMPAIGN_ID');campaign=id;J=M.journal(path.join(home,id),{campaign:id,db_fingerprint:fp,buyer_id:cfg.C04_BUYER_ID,hub_id:cfg.C04_HUB_ID,scope:'GOLDEN_LOCAL'});const t=pointer+'.tmp';fs.writeFileSync(t,JSON.stringify({campaign:id}));fs.renameSync(t,pointer);};
 use(fs.existsSync(pointer)?JSON.parse(fs.readFileSync(pointer,'utf8')).campaign:newId());
 const A=await actors(db,vault,cfg);
 const st=()=>M.state(J.read());
 const live={busy:null,errors:[],prep:[]};const fail=(where,e)=>{live.errors.unshift({at:new Date().toISOString(),where,code:e.code||'ERREUR',detail:String(e.detail||e.message||'').split('\n')[0].slice(0,300)});live.errors.length=Math.min(live.errors.length,30);};
 // ---- prérequis, tous en lecture seule
 async function checks(){
  const c=[],add=(id,ok,detail='')=>c.push({id,ok:!!ok,detail});
  try{const r=await fetch(BASE+'/health/version',{redirect:'error',signal:AbortSignal.timeout(4000)}),v=await r.json();add('Serveur P16 (3918)',r.ok,String(v.commit||'').slice(0,12));}catch{add('Serveur P16 (3918)',false,'ne répond pas');}
  add('Base P16 en lecture seule',!link.lost,fp);
  let marker=false;try{const x=JSON.parse(fs.readFileSync(env.KOMERCE_C04_TRANSPORT_MARKER,'utf8'));try{process.kill(x.pid,0);marker=true;}catch(e){marker=e.code==='EPERM';}}catch{}
  live.transport=marker;add('Stockage local des preuves fictives',marker,marker?'':'nécessaire uniquement pour admettre les produits ; sans lui, rien n’est envoyé');
  for(const m of Object.keys(M.MARKETS)){for(const r of Object.keys(ROLE_LABEL)){const a=A[m][r];let lack=[];
   if(a&&NEEDS[r]){const {rows}=await db.query("SELECT c.capability FROM membership_capabilities c JOIN assignment_memberships b ON b.id=c.membership_id AND b.status='ACTIVE' JOIN market_operating_assignments o ON o.id=b.assignment_id JOIN markets k ON k.id=o.market_id WHERE b.user_id=$1 AND k.code=$2 AND c.revoked_at IS NULL",[a.id,m]);lack=NEEDS[r].filter(n=>!rows.some(x=>x.capability===n));}
   add(m+' · '+ROLE_LABEL[r],a&&!lack.length,!a?'compte de recette absent':a.email+(r==='relais'?' — '+a.relais:'')+(lack.length?' — droits manquants : '+lack.join(', '):''));}}
  return c;
 }
 // ---- Chromium
 const {open,ctxs,close:closeBrowser}=chromiumPool({A,vault,env,chromium,chrome,log:(t,d)=>J.append(t,d),campaign:()=>campaign,watched:l=>M.STEPS.some(s=>s.http.test(l)),fail});
 async function shot(market,s){const x=[s.role,s.extra?.role].map(r=>ctxs.get(market+'/'+r)).find(c=>c&&!c.page.isClosed());if(!x)return null;const dir=path.join(home,campaign,'captures');fs.mkdirSync(dir,{recursive:true});const name=[market,String(s.n).padStart(2,'0'),s.id,Date.now()].join('-')+'.png',file=path.join(dir,name);
  await x.page.screenshot({path:file,fullPage:false});return {file:'captures/'+name,sha256:M.sha(fs.readFileSync(file)),url:x.page.url().replace(BASE,'')};}
 async function verify(market,stepId){
  const s=M.step(stepId),cur=st();need(openable(cur,market,stepId),'C04_ETAPE_PRECEDENTE_NON_VALIDEE');
  const r=await O.verify(db,{campaign,market,stepId,bound:cur.bound[market]});
  if(stepId==='BUYER'&&r.verdict==='PASS'&&!cur.bound[market])J.append('BIND',{market,order_id:r.pg.order_id,order_reference:r.pg.order_reference});
  const h=httpProof(cur,market,s),capture=await shot(market,s).catch(()=>null),missing=[...r.missing];let verdict=r.verdict;
  if(stepId==='SAV_ORACLE'&&!h.last.some(x=>x.reference===r.pg.order_reference&&x.items===3)){missing.push('SAV_3_ARTICLES');if(verdict==='PASS')verdict='NOT_PROVEN';}
  if(!h.ok){missing.push('REPONSE_HTTP_NON_OBSERVEE');if(verdict==='PASS')verdict='NOT_PROVEN';}
  if(!capture){missing.push('CAPTURE_ABSENTE');if(verdict==='PASS')verdict='NOT_PROVEN';}
  J.append('TECH',{market,step:stepId,verdict,missing,pg:r.pg,http:h,capture});
 }
 function human(market,stepId,v,note){
  const cur=st(),x=cur.steps[market+'/'+stepId];need(['PASS','FAIL'].includes(v),'C04_VERDICT');need(v==='FAIL'||x?.tech?.verdict==='PASS','C04_VERIFICATION_TECHNIQUE_REQUISE');need(x?.tech,'C04_VERIFIER_D_ABORD');
  J.append('HUMAN',{market,step:stepId,verdict:v,note:String(note||'').slice(0,500),tech_hash:x.tech.hash});
 }
 async function prepare(){
  await checks();need(live.transport,'C04_STOCKAGE_PREUVES_LOCAL_INACTIF');need(A.admin,'C04_ADMIN_ABSENT');
  const mk=u=>P.session(BASE,{...u,password:vault[u.email].password},r=>{if(r.method!=='GET')J.append('PREP_HTTP',r);});
  const admin=mk(A.admin);await admin.login();
  for(const m of Object.keys(M.MARKETS)){const pricers=[];for(const o of A[m].operators){const s=mk(o);await s.login();pricers.push(s);}pricers.push(admin);
   for(const p of M.products(campaign,m)){live.busy='Admission '+m+' '+p.slot+'/3';
    try{const r=await P.prepareProduct({db,p,admin,pricers,gate});J.append('PREPARED',{market:m,slot:p.slot,ok:r.ok,missing:r.missing,product_id:r.facts?.product_id,product_ref:r.facts?.product_ref,sku:r.facts?.sku,supplier_id:r.facts?.supplier_id,amount:r.facts?.amount,currency:r.facts?.currency});}
    catch(e){fail(p.tag,e);J.append('PREPARED',{market:m,slot:p.slot,ok:false,missing:[e.code||'ERREUR',String(e.detail||'').slice(0,240)]});}}}
 }
 async function view(){
  const s=st(),products=[];
  for(const m of Object.keys(M.MARKETS))for(const p of M.products(campaign,m)){const r=await O.product(db,p,gate);products.push({market:m,slot:p.slot,name:p.name,supplier:p.supplier,price:p.price,currency:p.currency,cost:p.cost+' '+p.cost_currency,ok:r.ok,missing:r.missing,product_ref:r.facts?.product_ref||null,product_id:r.facts?.product_id||null,sku:r.facts?.sku||null});}
  const codes={};for(const m of Object.keys(M.MARKETS)){const id=s.bound[m]?.order_id;codes[m]=id?await O.codes(db,id):null;}
  return {codes,campaign,campaigns:fs.readdirSync(home).filter(x=>M.CAMPAIGN.test(x)),checks:await checks(),products,summary:M.summary(s),cj_native:'NOT_PROVEN',busy:live.busy,errors:live.errors,
   steps:M.STEPS.map(({http:_h,...x})=>({...x,role_label:ROLE_LABEL[x.role]})),
   state:Object.fromEntries(Object.entries(s.steps).map(([k,v])=>[k,{...v,verdict:M.verdict(v)}])),actors:Object.fromEntries(Object.keys(M.MARKETS).map(m=>[m,{relais:A[m].relais?.relais||null}]))};
 }
 async function exportReport(){
  const v=await view(),entries=J.read(),stamp=new Date().toISOString().replace(/[:.]/g,'-'),dir=path.join(home,campaign,'exports',stamp);fs.mkdirSync(dir,{recursive:true});
  const e=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const report={schema:'C04_M06_GUIDED_V1',at:new Date().toISOString(),campaign,scope:'GOLDEN_LOCAL',environment:'LOCAL_P16_ONLY',certified:false,external_effects:false,db_fingerprint:fp,cj_native:'NOT_PROVEN',summary:v.summary,products:v.products,steps:v.state,journal_entries:entries.length,journal_head:entries.at(-1).hash};
  fs.writeFileSync(path.join(dir,'rapport.json'),JSON.stringify(report,null,2));fs.copyFileSync(J.file,path.join(dir,'journal.jsonl'));
  const rows=Object.keys(M.MARKETS).flatMap(m=>M.STEPS.map(s=>{const x=v.state[m+'/'+s.id]||{};const cap=x.tech?.capture?.file;if(cap){fs.mkdirSync(path.join(dir,'captures'),{recursive:true});fs.copyFileSync(path.join(home,campaign,cap),path.join(dir,cap));}
   return `<tr><td>${m}</td><td>${s.n}</td><td>${e(s.title)}</td><td>${e(x.tech?.verdict||'NOT_PROVEN')}</td><td>${e(x.human?.verdict||'—')}</td><td><b>${e(x.verdict||'NOT_PROVEN')}</b></td><td>${e((x.tech?.missing||[]).join(', '))}</td><td>${cap?`<a href="${e(cap)}">capture</a>`:''}</td></tr>`;})).join('');
  fs.writeFileSync(path.join(dir,'rapport.html'),`<!doctype html><html lang="fr"><meta charset="utf-8"><title>Recette C04/M06 ${campaign}</title><style>body{font:15px system-ui;margin:32px;color:#17242b}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #d5dde1;padding:7px;text-align:left}</style><h1>Recette C04/M06 — ${campaign}</h1><p>PO prouvées : ${v.summary.po_pass}/9. Étapes prouvées : ${v.summary.steps_pass}/${v.summary.steps_total}. CJ_NATIVE : NOT_PROVEN. Recette locale, non certifiante.</p><table><tr><th>Marché</th><th>N°</th><th>Étape</th><th>Technique</th><th>Humain</th><th>Verdict</th><th>Manque</th><th>Preuve</th></tr>${rows}</table><p>Journal : ${entries.length} entrées, empreinte ${entries.at(-1).hash}</p></html>`);
  J.append('EXPORT',{dir:stamp});return {dir};
 }
 const token=crypto.randomBytes(24).toString('hex'),ui=fs.readFileSync(path.join(__dirname,'ui.html'),'utf8').replace('__TOKEN__',token);
 const known=(m,s)=>{need(M.MARKETS[m],'C04_MARKET');return M.step(s);};
 const ACT={
  prepare:async()=>prepare(),
  open:async b=>{const s=known(b.market,b.step);need(openable(st(),b.market,s.id),'C04_ETAPE_PRECEDENTE_NON_VALIDEE');const t=b.extra&&s.extra?s.extra:{role:s.role,url:s.role==='client'?'/boutique/?market={M}':s.url};await open(b.market,t.role,t.url.replace('{M}',b.market),t.reload===true||b.reload===true);},
  verify:async b=>{known(b.market,b.step);await verify(b.market,b.step);},
  human:async b=>{known(b.market,b.step);human(b.market,b.step,b.verdict,b.note);},
  export:async()=>exportReport(),
  campaign:async b=>{need(!b.id||fs.existsSync(path.join(home,String(b.id),'journal.jsonl'))&&M.CAMPAIGN.test(b.id),'C04_CAMPAGNE_INCONNUE');use(b.id||newId());live.errors=[];}
 };
 const server=http.createServer(async(q,r)=>{
  const send=(c,b,t='application/json; charset=utf-8')=>{r.writeHead(c,{'content-type':t,'cache-control':'no-store','x-content-type-options':'nosniff','content-security-policy':"default-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'"});r.end(typeof b==='string'||Buffer.isBuffer(b)?b:JSON.stringify(b));};
  try{
   if(q.headers.host!=='127.0.0.1:'+PORT)return send(403,{code:'HOST'});
   const u=new URL(q.url,'http://127.0.0.1:'+PORT);
   if(q.method==='GET'&&u.pathname==='/')return send(200,ui,'text/html; charset=utf-8');
   if(q.method==='GET'&&u.pathname==='/state')return send(200,await view());
   if(q.method==='GET'&&/^\/captures\/[A-Za-z0-9_-]+\.png$/.test(u.pathname)){const f=path.join(home,campaign,u.pathname);return fs.existsSync(f)?send(200,fs.readFileSync(f),'image/png'):send(404,{});}
   const name=u.pathname.slice(1);
   if(q.method==='POST'&&Object.hasOwn(ACT,name)){
    if(q.headers['x-c04-token']!==token)return send(403,{code:'TOKEN'});
    let body='';for await(const c of q){body+=c;if(body.length>10000)return send(413,{});}
    if(live.busy)return send(409,{code:'C04_OPERATION_EN_COURS',detail:live.busy});
    live.busy=name;try{return send(200,{ok:true,...(await ACT[name](JSON.parse(body||'{}'))||{})});}catch(e){fail(name,e);return send(422,{code:e.code||'ERREUR',detail:live.errors[0].detail});}finally{live.busy=null;}
   }
   send(404,{});
  }catch(e){fail('guide',e);send(500,{code:e.code||'ERREUR',detail:String(e.message).slice(0,200)});}
 });
 await new Promise((ok,ko)=>server.once('error',e=>ko(e.code==='EADDRINUSE'?err('C04_GUIDE_DEJA_OUVERT'):e)).listen(PORT,'127.0.0.1',ok));
 console.log('[C04] Guide prêt : http://127.0.0.1:'+PORT+' — campagne '+campaign);
 if(env.C04_HEADLESS!=='1'){const b=await chromium.launch({headless:false,executablePath:chrome,args:['--app=http://127.0.0.1:'+PORT]});b.on('disconnected',()=>{console.log('[C04] Guide fermé. Relancez la même commande pour reprendre.');process.exit(0);});}
 return {server,db,ctxs,actors:A,open,close:async()=>{server.close();await closeBrowser();await db.end();}};
}
if(require.main===module)main().catch(e=>{console.error('[C04] BLOQUÉ : '+(e.code||'')+' '+String(e.message||'').split('\n')[0]);process.exit(1);});
module.exports={main,connect,chromiumPool,BASE,localUrl,openable,httpProof,actors};
