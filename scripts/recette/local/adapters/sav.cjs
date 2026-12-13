/** @komerce-arch-lite
 * @role g6-local-m06-sav-adapter
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Local pinned M06 actor gestures, ported from the V4 local runner with durable stage boundaries.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
const input=JSON.parse(Buffer.from(fs.readFileSync(0,'utf8').trim(),'base64').toString('utf8'));
if(input.product_ref!=='E2E-M06-DUO1-LOCAL'||input.supplier_id!==input.buyerProof.fixture.supplier_id||input.sku_id!==input.buyerProof.fixture.sku_id||input.order_id!==input.buyerProof.order.id||input.reference!==input.buyerProof.order.reference||input.quantity!==3||input.total!==75||input.currency!=='AED'||!/^[a-f0-9-]{36}$/i.test(input.order_id)||!/^[a-f0-9-]{36}$/i.test(input.po_id)||!/^[A-Z0-9-]{6,64}$/.test(input.reference))throw Error('QUALIFIED_M06_SCOPE_INVALID');
const root=input.root,rawRequire=createRequire(path.join(root,'package.json'));
const simulation=require('../m06-simulation-contract'),simulationScope=simulation.assertScope(input.simulationScope);
const scopeSource=s=>s.replace(/o\.simulation_scope\s*=\s*'G6-BUYER'/g,simulation.scopeSql(simulationScope)).replace(/\.simulation_scope\s*===\s*'G6-BUYER'/g,'.simulation_scope==='+JSON.stringify(simulationScope)).replace(/\.simulation_scope\s*!==\s*'G6-BUYER'/g,'.simulation_scope!=='+JSON.stringify(simulationScope)).replace(/state\.product_ref!=='KPR-000255'/g,"state.product_ref!=="+JSON.stringify(input.product_ref)).replace(/state\.procure_on_order!==true/g,'state.procure_on_order!==false').replace('SELECT seller_label,quantity,amount::text AS amount,currency,proof_ref','SELECT seller_supplier_id,seller_label,quantity,amount::text AS amount,currency,proof_ref');
function loadScoped(rel){const filename=path.join(root,rel);let s=scopeSource(fs.readFileSync(filename,'utf8'));s=s.replaceAll('state.product_ref!==input.product_ref',"state.product_ref!=="+JSON.stringify(input.product_ref));const mod={exports:{}};new Function('require','module','exports','__dirname','__filename',s)(createRequire(filename),mod,mod.exports,path.dirname(filename),filename);return mod.exports;}
function qualifiedReceiptFacts(r){return r.po_id===input.po_id&&r.order_id===input.order_id&&r.reference===input.reference&&r.market==='KM'&&r.simulation_scope===simulationScope&&r.payment_status==='paid'&&r.trigger_mode==='manual'&&r.product_ref===input.product_ref&&r.product_sku_id===input.sku_id&&r.procure_on_order===false&&r.fulfillment_source==='IMPORT'&&Number(r.order_quantity)===3&&Number(r.confirmed_quantity)===3&&Number(r.commitment_count)===1&&Number(r.commitment_amount)===75&&r.commitment_currency==='AED'&&r.executions.length===1&&r.executions[0].seller_supplier_id===input.supplier_id&&Number(r.executions[0].quantity)===3&&Number(r.executions[0].amount)===75&&r.executions[0].currency==='AED'&&r.executions[0].proof_ref===simulation.purchaseProof(simulationScope,input.po_id,input.reference)&&Number(r.external_payment_rows)===0&&Number(r.settlement_rows)===0&&Number(r.local_stock_allocations_count)===0;}
function qualifiedReceiptPlan(r,proof){if(!qualifiedReceiptFacts(r)||r.po_status!=='confirmed'||Number(r.payment_authorization_count)!==1||Number(r.payment_authorization_amount)!==75||r.payment_authorization_currency!=='AED'||Number(r.received_quantity)!==0||Number(r.purchase_allocations_count)!==0||Number(r.receive_placements_count)!==0||typeof proof!=='string'||proof.length<6)throw Error('M06_QUALIFIED_RECEIPT_PLAN_DRIFT');return Object.freeze({purchase_order_id:r.po_id,order_id:r.order_id,product_sku_id:r.product_sku_id,quantity:3,currency:'AED',confirmed_total:75,execution_count:1,distinct_sellers:1,proof_ref:proof,source:'OPERATOR_SUPPLIED_PHYSICAL_RECEIPT'});}
const req=id=>id==='./scripts/recette/canonical/m06-receipt-plan'?{buildM06ReceiptPlan:qualifiedReceiptPlan}:id==='./scripts/recette/canonical/m06-combox-plan'?loadScoped('scripts/recette/canonical/m06-combox-plan.js'):id==='./scripts/recette/v44-r4-m01-checkpoint'?loadScoped('scripts/recette/v44-r4-m01-checkpoint.js'):rawRequire(id);
const {Client}=req('pg'),{chromium}=req('playwright'),{computeDbFingerprint}=req('./services/target-identity');
const {humanGoto,humanClick,humanFill,humanSelect,humanCheck,humanPress}=req('./scripts/recette/canonical/actors/human-gestures');
const BASE='http://127.0.0.1:3917',ID=input.order_id,PO=input.po_id,REF=input.reference,MK={code:'KM'};
const API='/api/admin/workspaces/operations/market/KM',OUT=input.out,UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const check=(ok,code)=>{if(!ok)throw Error(code)};
const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:input.pg,ssl:false,connectionTimeoutMillis:5000,options:'-c default_transaction_read_only=on'});
let browser,ctx,page,current='LOCAL_PREFLIGHT',armed=null,blocked=[],phase='preflight';
function mark(p){phase=p;console.log('[RUNNING] M06_SAV_ORACLE / '+p);report.phase=p;save();}
const progress={scenario:'M06',reference:REF,environment:'LOCAL_TECHNICAL_ONLY',certified:false,steps:[],checkpoints:[]};
const saveProgress=()=>fs.writeFileSync(path.join(OUT,'progress.json'),JSON.stringify(progress,null,2));
function status(id,state,reason){current=id;progress.steps.push({id,state,reason,time:new Date().toISOString()});saveProgress();require('../m06-stage-checkpoint').onStatus(input,id,state,progress);if(!/^(?:existing PostgreSQL checkpoint|prior local checkpoint)/.test(reason||''))console.log(`[${state}] ${id} ${reason||''}`);}
const report={events:[],environment:'LOCAL_TECHNICAL_ONLY',certified:false,external_payment_executed:false,reference:REF};
const save=()=>fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify({...report,environment:'LOCAL_TECHNICAL_ONLY',certified:false},null,2));
async function runtime(){const v=await (await fetch(BASE+'/health/version',{redirect:'error'})).json();check(v.commit===input.sha&&v.flags?.stripe_mode==='test','RUNTIME_SHA_DRIFT');
 const r=await fetch(BASE+'/health',{redirect:'error'});let d=r.ok?await r.json():null;
 if(!d?.target?.db_fingerprint){const a=await fetch(BASE+'/api/health',{redirect:'error'});d=a.ok?await a.json():null;}
 check(d?.target?.db_fingerprint===input.fingerprint&&d.target.identity?.komerce_env==='test'&&!d.target.identity?.railway_environment,'LOCAL_RUNTIME_DRIFT');
}
async function session(role){
 let auth=true;const actorBlocked=[];armed=null;
 const account=input.actors[role];check(account?.email&&account?.password,'LOCAL_ACTOR_CREDENTIAL_MISSING');
 const actorCtx=await browser.newContext({baseURL:BASE,serviceWorkers:'block',viewport:{width:1440,height:900}});ctx=actorCtx;
 await actorCtx.route('**/*',async route=>{
  const r=route.request(),u=new URL(r.url());if(u.origin!==BASE)return route.abort();
  if(['GET','HEAD','OPTIONS'].includes(r.method()))return route.continue();
  if(auth&&r.method()==='POST'&&u.pathname==='/api/auth/login'){let b;try{b=r.postDataJSON()}catch{}if(deep(b,{email:account.email,password:account.password})){auth=false;return route.continue();}}
  actorBlocked.push({method:r.method(),path:u.pathname});return route.abort();
 });
 page=await ctx.newPage();
 const networkFile=path.join(OUT,'api-reads.jsonl');
 function logRead(entry){fs.appendFileSync(networkFile,JSON.stringify({time:new Date().toISOString(),role,...entry})+'\n');if(entry.failure||Number(entry.status)>=400)console.log('M06_API_READ_FAILURE '+JSON.stringify(entry));}
 page.on('request',request=>{try{const u=new URL(request.url());if(u.origin===BASE&&u.pathname==='/api/relay/returns/eligible'&&request.method()==='GET')console.log('M06_SAV_ELIGIBILITY_REQUEST '+JSON.stringify({method:'GET',reference_match:u.searchParams.get('reference')===REF}));}catch{}});
 page.on('console',message=>{if(/blocked form submission|allow-forms/i.test(message.text()))console.log('M06_SAV_BROWSER_FORM_SANDBOX_BLOCK');});
 page.on('response',response=>{try{const u=new URL(response.url());if(u.origin===BASE&&u.pathname.startsWith('/api/')&&response.request().method()==='GET')logRead({path:u.pathname,status:response.status()});}catch{}});
 page.on('requestfailed',request=>{try{const u=new URL(request.url());if(u.origin===BASE&&u.pathname.startsWith('/api/')&&request.method()==='GET')logRead({path:u.pathname,failure:request.failure()?.errorText||'FAILED'});}catch{}});
 await humanGoto(page,BASE+'/login.html?next='+encodeURIComponent(role==='client'?'/boutique/?market=KM':'/admin'));
 await humanFill(null,page.locator('#email'),account.email);await humanFill(null,page.locator('#password'),account.password);
 const pending=page.waitForResponse(r=>r.url()===BASE+'/api/auth/login'&&r.request().method()==='POST',{timeout:20000});
 await humanClick(null,page.locator('#btn-submit'));
 const loginResponse=await pending;
 const h=loginResponse.headers();
 const headerNumber=k=>/^\d+$/.test(h[k]||'')?Number(h[k]):null;
 const loginDiagnostic={http:loginResponse.status(),role,retry_after_seconds:headerNumber('retry-after'),rate_limit_remaining:headerNumber('ratelimit-remaining'),rate_limit_reset_seconds:headerNumber('ratelimit-reset'),rate_limit_limit:headerNumber('ratelimit-limit')};
 console.log('M06_LOCAL_LOGIN '+JSON.stringify(loginDiagnostic));report.login_diagnostic=loginDiagnostic;save();
 check(loginResponse.status()===200,'LOCAL_LOGIN_HTTP_'+loginResponse.status());
 await page.waitForURL(u=>u.origin===BASE&&u.pathname!=='/login.html',{timeout:20000});
 const me=await page.request.get('/api/auth/me');const identity=await me.json();check(me.ok()&&identity.role===role&&identity.email===account.email,'LOCAL_ACTOR_MISMATCH');return {page,ctx,blocked:actorBlocked};
}
const deep=require('node:util').isDeepStrictEqual;
async function snapshot(){
 await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 try{
 const {rows:items}=await db.query(`SELECT o.id,o.reference,o.status::text AS status,o.payment_status::text AS payment_status,o.relais_id,o.user_id,m.code AS market,i.quantity,i.qty_collected,i.id AS item_id FROM orders o JOIN markets m ON m.id=o.market_id JOIN order_items i ON i.order_id=o.id WHERE o.id=$1 AND o.reference=$2`,[ID,REF]);
 check(items.length===1&&items[0].market==='KM'&&items[0].status==='collected'&&items[0].payment_status==='paid'&&Number(items[0].quantity)===3&&Number(items[0].qty_collected)===3,'LOCAL_SAV_PICKUP_NOT_FINAL');
 const item=items[0];
 const {rows:actors}=await db.query("SELECT u.id FROM users u JOIN e2e_test_accounts e ON e.user_id=u.id WHERE u.relais_id=$1 AND u.email=$2 AND u.role='agent_relais'",[item.relais_id,input.actors.agent_relais.email]);
 check(actors.length===1,'LOCAL_SAV_ACTOR_SCOPE');
 const {rows:parcels}=await db.query(`SELECT p.status::text AS status,pi.qty_shipped,pi.qty_received,pi.qty_collected FROM parcel_items pi JOIN parcels p ON p.id=pi.parcel_id WHERE pi.order_item_id=$1 AND p.cancelled_at IS NULL`,[item.item_id]);
 check(parcels.length===1&&parcels[0].status==='collected'&&['qty_shipped','qty_received','qty_collected'].every(k=>Number(parcels[0][k])===3),'LOCAL_SAV_PARCEL_NOT_FINAL');
 const {rows:scans}=await db.query("SELECT id,scanned_by,pickup_method,pickup_relais_id FROM scans WHERE order_id=$1 AND step='collected'",[ID]);
 check(scans.length===1&&scans[0].scanned_by===actors[0].id&&scans[0].pickup_method==='PICKUP_CODE'&&scans[0].pickup_relais_id===item.relais_id,'LOCAL_SAV_PICKUP_SCAN_INVALID');
 const {rows:sessions}=await db.query(`SELECT s.id,s.status,s.opened_by,s.closed_at IS NOT NULL AS closed,COUNT(i.label_id)::int AS n,COUNT(DISTINCT i.label_id)::int AS distinct_n FROM pickup_client_sessions s JOIN pickup_client_session_items i ON i.session_id=s.id WHERE i.order_id=$1 GROUP BY s.id,s.status,s.opened_by,s.closed_at`,[ID]);
 check(sessions.length===1&&sessions[0].status==='CONSUMED'&&sessions[0].opened_by===actors[0].id&&sessions[0].closed&&sessions[0].n===3&&sessions[0].distinct_n===3,'LOCAL_SAV_PICKUP_SESSION_INVALID');
 const {rows:[fin]}=await db.query(`SELECT (SELECT count(*)::int FROM purchase_order_authorizations WHERE purchase_order_id=$1 AND authorization_type='supplier_payment') AS authorizations,(SELECT count(*)::int FROM supplier_execution_payments WHERE purchase_order_id=$1) AS external_payments`,[PO]);
 check(fin.authorizations===1&&fin.external_payments===0,'LOCAL_SAV_FINANCE_DRIFT');
 await db.query('COMMIT');return {item,actors,parcels,scans,sessions,fin};
 }catch(e){await db.query('ROLLBACK');throw e;}
}
async function main(){
 await db.connect();const {rows:[t]}=await db.query("SELECT current_database() AS name, host(inet_server_addr()) AS host, inet_server_port() AS port, current_setting('transaction_read_only') AS ro");const fp=await computeDbFingerprint(db);
 require('../m06-stage-checkpoint').assertLocalDbIdentity(t,fp,input.fingerprint);await runtime();
 const before=await snapshot();report.pickup={status:before.item.status,qty_collected:Number(before.item.qty_collected),session_status:before.sessions[0].status,collection_scans:before.scans.length,external_payments:before.fin.external_payments};save();
 // The first twelve are inherited from the previously executed local campaign, not replayed.
 for(const id of ['BUYER','RELAY_CASH','HUB_PO','HUB_COMMITMENT','M06_MANUAL_PURCHASE','M06_PAYMENT_AUTHORIZATION','M06_RECEIVING','M06_DIRECT_COMBOX','M06_SHIPMENT_HANDOVER','M06_FORWARDER','M06_CUSTOMS','M06_RELAY_RECEIPT'])status(id,'PASS','prior local checkpoint (not replayed)');
 status('M06_CLIENT_PICKUP','PASS','PostgreSQL: order/parcel collected, 3 units, 1 collection scan, consumed session');
 status('M06_SAV_ORACLE','RUNNING','V44 SAV eligibility read only');
 if(input.savResume)console.log('[VERT] REPRISE SAV : lecture GET uniquement ; remise client conservee');
 browser=await chromium.launch({executablePath:input.chrome,headless:false,slowMo:input.slow,args:['--no-proxy-server','--disable-background-networking']});
 mark('login');const actor=await session('agent_relais');mark('identity');const me=await actor.page.request.get('/api/auth/me',{maxRedirects:0});const identity=await me.json();check(me.ok()&&identity.id===before.actors[0].id,'LOCAL_SAV_ACTOR_DRIFT');
 const pg=actor.page;mark('navigate-v44');
 const nav=await pg.goto(BASE+'/admin',{waitUntil:'domcontentloaded'});const response=nav||await pg.reload({waitUntil:'domcontentloaded'});
 const navInfo={http:response?.status()??null,generation:response?.headers()['x-admin-generation']??null,path:new URL(pg.url()).pathname};console.log('M06_SAV_NAV '+JSON.stringify(navInfo));report.navigation=navInfo;save();
 check(response?.status()===200&&response.headers()['x-admin-generation']==='v44-r0'&&new URL(pg.url()).origin===BASE&&new URL(pg.url()).pathname==='/admin','LOCAL_SAV_NATIVE_REQUIRED');
 mark('relay-frame');const frame=pg.frameLocator('#integrated-host iframe'),sav=frame.locator('[data-v44-relay-sav]');
 await frame.locator('#app').waitFor({state:'visible',timeout:25000});
 mark('sav-tab');const savTab=frame.locator('[data-do="v43-tab"][data-id="sav"]');
 await savTab.waitFor({state:'visible',timeout:25000});check(await savTab.count()===1,'LOCAL_SAV_TAB_NOT_UNIQUE');
 await humanClick(pg,savTab);await sav.waitFor({state:'visible',timeout:25000});
 check(await savTab.getAttribute('aria-current')==='page','LOCAL_SAV_TAB_NOT_ACTIVE');
 mark('sav-workspace');const section=frame.locator('[data-relay-return-requests]');await section.waitFor({state:'visible',timeout:25000});
 mark('reference-input');const lookup=section.locator('form[data-relay-return-lookup]'),refInput=lookup.locator('[data-relay-return-reference]'),searchButton=lookup.locator('[data-relay-return-search]');
 const frameSandbox=await pg.locator('#integrated-host iframe').getAttribute('sandbox');
 const sandboxInfo={sandbox:frameSandbox,allow_forms:typeof frameSandbox==='string'&&frameSandbox.split(/\s+/).includes('allow-forms'),button_type:await searchButton.getAttribute('type')};
 console.log('M06_SAV_SANDBOX '+JSON.stringify(sandboxInfo));report.sandbox=sandboxInfo;save();
 check(typeof frameSandbox==='string'&&!sandboxInfo.allow_forms&&sandboxInfo.button_type==='button','LOCAL_SAV_SANDBOX_PATCH_NOT_SERVED');
 const originProbe=await section.evaluate(el=>({location_origin:el.ownerDocument.location.origin,window_origin:el.ownerDocument.defaultView.origin,parent_origin:el.ownerDocument.defaultView.parent.location.origin,base_origin:new URL(el.ownerDocument.baseURI).origin}));
 console.log('M06_SAV_ORIGIN '+JSON.stringify(originProbe));report.origin=originProbe;save();
 check(originProbe.window_origin===BASE&&originProbe.parent_origin===BASE,'LOCAL_SAV_FRAME_ORIGIN_DRIFT');
 await humanFill(null,refInput,REF);check(await refInput.inputValue()===REF,'LOCAL_SAV_REFERENCE_INPUT_DRIFT');
 mark('eligibility-get');const eligible=pg.waitForResponse(r=>new URL(r.url()).origin===BASE&&new URL(r.url()).pathname==='/api/relay/returns/eligible'&&r.request().method()==='GET',{timeout:20000});
 const [api]=await Promise.all([eligible,humanClick(null,searchButton)]);check(new URL(api.url()).searchParams.get('reference')===REF,'LOCAL_SAV_REQUEST_REFERENCE_DRIFT');const data=await api.json().catch(()=>({}));const errorCode=typeof data.code==='string'&&/^[A-Z0-9_]{1,100}$/.test(data.code)?data.code:null;console.log('M06_SAV_HTTP '+JSON.stringify({http:api.status(),code:errorCode}));report.eligibility_http={http:api.status(),code:errorCode};save();check(api.ok(),'LOCAL_SAV_ELIGIBILITY_HTTP_'+api.status()+(errorCode?'_'+errorCode:''));
 const items=(data.items||[]).filter(i=>Number(i.remaining_returnable)>0);
 const diagnostic={http:api.status(),reference_match:data.order?.reference===REF,eligible_lines:items.length,expected_item_match:items.length===1&&items[0].id===before.item.item_id,remaining:items.map(x=>Number(x.remaining_returnable))};console.log('M06_SAV_ELIGIBILITY '+JSON.stringify(diagnostic));report.eligibility=diagnostic;save();
 check(data.order?.reference===REF&&items.length===1&&items[0].id===before.item.item_id&&Number(items[0].remaining_returnable)===3,'LOCAL_SAV_ELIGIBILITY_API_PG_DRIFT');
 mark('sav-form');const create=section.locator('form[data-relay-return-create]');await create.waitFor({state:'visible',timeout:20000});
 const selected=await create.locator('[data-relay-return-product]').inputValue(),qty=await create.locator('input[aria-label="Quantité concernée"]').inputValue(),max=Number(await create.locator('input[aria-label="Quantité concernée"]').getAttribute('max'));
 const formInfo={item_match:selected===before.item.item_id,default_quantity:Number(qty),max_quantity:max,blocked_writes:actor.blocked.length};console.log('M06_SAV_FORM '+JSON.stringify(formInfo));report.form=formInfo;save();
 check(selected===before.item.item_id&&qty==='1'&&max===3&&actor.blocked.length===0,'LOCAL_SAV_SCREEN_SCOPE_INVALID');
 mark('final-pg-readback');
 await runtime();check(deep(await snapshot(),before),'LOCAL_SAV_POST_READ_DB_DRIFT');
 report.screen={ui_generation:'v44-r0',reference:REF,http:api.status(),remaining_returnable:3,default_quantity:1,max_quantity:3,sav_create_post_count:0,dossier_opened:false,physical_intake_performed:false};report.verdict='LOCAL_M06_SAV_ORACLE_PASS';save();
 status('M06_SAV_ORACLE','PASS','V44 + GET HTTP 200 + PostgreSQL; 3 returnable; no dossier created');
 console.log('M06_LOCAL_14_OF_14_PASS no_staging=true certification=false');
}
main().catch(async e=>{const message=String(e?.message||'');const code=/^[A-Z0-9_-]+$/.test(message)?message:(e?.name==='TimeoutError'?'LOCAL_SAV_TIMEOUT':'LOCAL_SAV_UI_OR_READ_FAILURE');
 const diagnostic={phase,code,error_type:e?.name==='TimeoutError'?'TimeoutError':'Error'};
 if(page){try{diagnostic.path=new URL(page.url()).pathname;diagnostic.frames=page.frames().map(f=>{try{return new URL(f.url()).pathname}catch{return 'unavailable'}});diagnostic.integrated_frames=await page.locator('#integrated-host iframe').count();if(diagnostic.integrated_frames===1){const f=page.frameLocator('#integrated-host iframe');diagnostic.app=await f.locator('#app').count();diagnostic.sav=await f.locator('[data-v44-relay-sav]').count();diagnostic.workspace=await f.locator('[data-relay-return-requests]').count();diagnostic.form=await f.locator('[data-relay-return-create]').count();diagnostic.form_visible=await f.locator('[data-relay-return-create]').isVisible();const feedback=f.locator('[data-relay-return-feedback]');if(await feedback.count()) { const t=(await feedback.textContent()||'').trim();diagnostic.feedback_type=t.startsWith('Recherche de la commande')?'SEARCHING':t.startsWith('Sélectionnez')?'ELIGIBLE':t.startsWith('Aucun article')?'NO_ELIGIBLE':(/Invalid base URL|Failed to construct.*URL/i.test(t)?'INVALID_BASE_URL':/hors périmètre/i.test(t)?'SCOPE_DENIED':/HTTP [0-9]{3}/i.test(t)?t.match(/HTTP [0-9]{3}/i)[0]:/Failed to fetch/i.test(t)?'FETCH_FAILED':t?'OTHER':'EMPTY'); }}}catch{}}
 console.log('M06_SAV_FAILURE '+JSON.stringify(diagnostic));report.failure=diagnostic;status(current,'FAIL',code+' / '+phase);report.verdict='BLOCKED';save();await require('../m06-stage-checkpoint').holdFailure(browser,page,input.out,'M06_SAV_ORACLE');process.exitCode=1;
}).finally(async()=>{if(browser)await browser.close().catch(()=>{});await db.end().catch(()=>{});});
