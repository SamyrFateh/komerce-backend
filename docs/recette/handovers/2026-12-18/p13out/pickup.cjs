/** @komerce-arch-lite
 * @role g6-local-m06-pickup-adapter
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
const scopeSource=s=>s.replace(/o\.simulation_scope\s*=\s*'G6-BUYER'/g,'o.simulation_scope IS NULL').replace(/\.simulation_scope\s*===\s*'G6-BUYER'/g,'.simulation_scope===null').replace(/\.simulation_scope\s*!==\s*'G6-BUYER'/g,'.simulation_scope!==null').replace(/state\.product_ref!=='KPR-000255'/g,"state.product_ref!=="+JSON.stringify(input.product_ref)).replace(/state\.procure_on_order!==true/g,'state.procure_on_order!==false').replace('SELECT seller_label,quantity,amount::text AS amount,currency,proof_ref','SELECT seller_supplier_id,seller_label,quantity,amount::text AS amount,currency,proof_ref');
function loadScoped(rel){const filename=path.join(root,rel);let s=scopeSource(fs.readFileSync(filename,'utf8'));s=s.replaceAll('state.product_ref!==input.product_ref',"state.product_ref!=="+JSON.stringify(input.product_ref));const mod={exports:{}};new Function('require','module','exports','__dirname','__filename',s)(createRequire(filename),mod,mod.exports,path.dirname(filename),filename);return mod.exports;}
function qualifiedReceiptFacts(r){return r.po_id===input.po_id&&r.order_id===input.order_id&&r.reference===input.reference&&r.market==='KM'&&r.simulation_scope===null&&r.payment_status==='paid'&&r.trigger_mode==='manual'&&r.product_ref===input.product_ref&&r.product_sku_id===input.sku_id&&r.procure_on_order===false&&r.fulfillment_source==='IMPORT'&&Number(r.order_quantity)===3&&Number(r.confirmed_quantity)===3&&Number(r.commitment_count)===1&&Number(r.commitment_amount)===75&&r.commitment_currency==='AED'&&r.executions.length===1&&r.executions[0].seller_supplier_id===input.supplier_id&&Number(r.executions[0].quantity)===3&&Number(r.executions[0].amount)===75&&r.executions[0].currency==='AED'&&r.executions[0].proof_ref==='SIMULATED-LOCAL-M06-PURCHASE-'+input.reference&&Number(r.external_payment_rows)===0&&Number(r.settlement_rows)===0&&Number(r.local_stock_allocations_count)===0;}
function qualifiedReceiptPlan(r,proof){if(!qualifiedReceiptFacts(r)||r.po_status!=='confirmed'||Number(r.payment_authorization_count)!==1||Number(r.payment_authorization_amount)!==75||r.payment_authorization_currency!=='AED'||Number(r.received_quantity)!==0||Number(r.purchase_allocations_count)!==0||Number(r.receive_placements_count)!==0||typeof proof!=='string'||proof.length<6)throw Error('M06_QUALIFIED_RECEIPT_PLAN_DRIFT');return Object.freeze({purchase_order_id:r.po_id,order_id:r.order_id,product_sku_id:r.product_sku_id,quantity:3,currency:'AED',confirmed_total:75,execution_count:1,distinct_sellers:1,proof_ref:proof,source:'OPERATOR_SUPPLIED_PHYSICAL_RECEIPT'});}
const req=id=>id==='./scripts/recette/canonical/m06-receipt-plan'?{buildM06ReceiptPlan:qualifiedReceiptPlan}:id==='./scripts/recette/canonical/m06-combox-plan'?loadScoped('scripts/recette/canonical/m06-combox-plan.js'):id==='./scripts/recette/v44-r4-m01-checkpoint'?loadScoped('scripts/recette/v44-r4-m01-checkpoint.js'):rawRequire(id);
const {Client}=req('pg'),{chromium}=req('playwright'),{computeDbFingerprint}=req('./services/target-identity');
const {humanGoto,humanClick,humanFill,humanSelect,humanCheck,humanPress}=req('./scripts/recette/canonical/actors/human-gestures');
const BASE='http://127.0.0.1:3917',ID=input.order_id,PO=input.po_id,REF=input.reference,MK={code:'KM'};
const API='/api/admin/workspaces/operations/market/KM',OUT=input.out,UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const check=(ok,code)=>{if(!ok)throw Error(code)};
const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:input.pg,ssl:false,connectionTimeoutMillis:5000,options:'-c default_transaction_read_only=on'});
let browser,ctx,page,current='LOCAL_PREFLIGHT',armed=null,blocked=[];
const progress={scenario:'M06',reference:REF,environment:'LOCAL_TECHNICAL_ONLY',certified:false,steps:[],checkpoints:[]};
const saveProgress=()=>fs.writeFileSync(path.join(OUT,'progress.json'),JSON.stringify(progress,null,2));
function status(id,state,reason){current=id;progress.steps.push({id,state,reason,time:new Date().toISOString()});saveProgress();require('../m06-stage-checkpoint').onStatus(input,id,state,progress);if(!/^(?:existing PostgreSQL checkpoint|prior local checkpoint)/.test(reason||''))console.log(`[${state}] ${id} ${reason||''}`);}
const report={events:[],environment:'LOCAL_TECHNICAL_ONLY',certified:false,external_payment_executed:false,reference:REF};
const save=()=>fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify({...report,environment:'LOCAL_TECHNICAL_ONLY',certified:false},null,2));
const src=name=>scopeSource(fs.readFileSync(path.join(root,'scripts/recette',name),'utf8'));
function section(s,start,end){const a=s.indexOf(start),b=s.indexOf(end,a+start.length);check(a>=0&&b>a,'CANONICAL_SOURCE_ANCHOR_MISSING '+start);return s.slice(a,b);}
function extract(s,start,end,bindings){return new Function(...Object.keys(bindings),section(s,start,end)+'\nreturn '+start.match(/function\s+(\w+)/)[1]+';')(...Object.values(bindings));}
const gestures={check,humanGoto,humanClick,humanFill,humanSelect,humanCheck,humanPress};
const marker=path.join(path.dirname(OUT),'m06-local-pickup-'+REF+'.write-journal.json');
let journal=[],priorCredential=null,partialSession=null;
function journalWrite(key){journal.push({key,time:new Date().toISOString(),evidence:OUT});fs.writeFileSync(marker,JSON.stringify(journal,null,2),{flag:journal.length===1?'wx':'w'});}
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
  if(armed&&armed.ctx===actorCtx&&armed.count===0&&r.method()==='POST'&&u.pathname===armed.endpoint&&!u.search){let b;try{b=r.postDataJSON()}catch{}if(armed.validate(b,r)){try{journalWrite(armed.key);}catch(e){actorBlocked.push({path:u.pathname,reason:'journal'});return route.abort();}armed.count++;return route.continue();}}
  actorBlocked.push({method:r.method(),path:u.pathname});return route.abort();
 });
 page=await ctx.newPage();
 const networkFile=path.join(OUT,'api-reads.jsonl');
 function logRead(entry){fs.appendFileSync(networkFile,JSON.stringify({time:new Date().toISOString(),role,...entry})+'\n');}
 page.on('response',response=>{try{const u=new URL(response.url());if(u.origin===BASE&&u.pathname.startsWith('/api/')&&response.request().method()==='GET')logRead({path:u.pathname,status:response.status()});}catch{}});
 page.on('requestfailed',request=>{try{const u=new URL(request.url());if(u.origin===BASE&&u.pathname.startsWith('/api/')&&request.method()==='GET')logRead({path:u.pathname,failure:request.failure()?.errorText||'FAILED'});}catch{}});
 await humanGoto(page,BASE+'/login.html?next='+encodeURIComponent(role==='client'?'/boutique/?market=KM':'/admin'));
 await humanFill(null,page.locator('#email'),account.email);await humanFill(null,page.locator('#password'),account.password);
 const pending=page.waitForResponse(r=>r.url()===BASE+'/api/auth/login'&&r.request().method()==='POST',{timeout:20000});
 await humanClick(null,page.locator('#btn-submit'));check((await pending).status()===200,'LOCAL_LOGIN_FAILED');await page.waitForURL(u=>u.origin===BASE&&u.pathname!=='/login.html',{timeout:20000});
 const me=await page.request.get('/api/auth/me');const identity=await me.json();check(me.ok()&&identity.role===role&&identity.email===account.email,'LOCAL_ACTOR_MISMATCH');return {page,ctx,blocked:actorBlocked};
}
function relayFactory(){
 const source=src('v44-r4-relay-receipt.js').replace("const BASE='https://komerce-backend-production.up.railway.app';", "const BASE='http://127.0.0.1:3917';").replaceAll('SIM-STAGING-','SIM-LOCAL-');
 check(source.includes("const BASE='http://127.0.0.1:3917';")&&!source.includes('railway.app'),'LOCAL_RELAY_SOURCE_SCOPE');
 const mod={exports:{}};const localReq=createRequire(path.join(root,'scripts/recette/v44-r4-relay-receipt.js'));
 new Function('require','module','exports',source)(localReq,mod,mod.exports);return mod.exports;
}

async function nativeWaitPickupOrderCard(page,app,frame,reference,humanClick){
 const card=app.locator('.relay-order-card').filter({has:frame.getByRole('heading',{name:reference,exact:true})}).filter({has:frame.locator('[data-do="pickup-open"]')});
 await app.waitFor({state:'visible',timeout:25000});
 if(!(await card.isVisible())){
  const direct=frame.locator('[data-counter-filter="pickup"]');
  if(!(await direct.isVisible())){
   const counter=page.locator('[data-v44-post-sidebar] [data-v44-mock-entry="post"]');
   await counter.waitFor({state:'visible',timeout:25000});check(await counter.count()===1,'LOCAL_PICKUP_COUNTER_AMBIGUOUS');
   await humanClick(page,counter);
  }
  await direct.waitFor({state:'visible',timeout:25000});check(await direct.count()===1,'LOCAL_PICKUP_FILTER_AMBIGUOUS');
  await humanClick(page,direct);
 }
 await card.waitFor({state:'visible',timeout:30000});
 check(await card.count()===1&&await card.locator('[data-do="pickup-open"][data-id='+JSON.stringify(reference)+']').count()===1,'LOCAL_PICKUP_ORDER_CARD_AMBIGUOUS');
 console.log('[VERT] Dossier retrait exact disponible avant credential');
 return card;
}

function pickupFactory(relay){
 let source=src('v44-r4-pickup.js').replace("const BASE='https://komerce-backend-production.up.railway.app';", "const BASE='http://127.0.0.1:3917';");
 check(source.includes("const BASE='http://127.0.0.1:3917';")&&!source.includes('railway.app'),'LOCAL_PICKUP_SOURCE_SCOPE');
 const localReq=createRequire(path.join(root,'scripts/recette/v44-r4-pickup.js'));
 const localRequire=name=>name==='./v44-r4-relay-receipt'?relay:localReq(name);
 const adapt=require('../m06-stage-checkpoint');
 const replace=(old,next)=>{check(source.includes(old),'LOCAL_PICKUP_SOURCE_DRIFT');source=source.replace(old,next);};
 replace("return isDeepStrictEqual(orders,[{id:c.order_id,reference:c.order_reference || REF,available:goldenQuantity(c),scanned}]);","return exactPickupV2Orders(orders,c,scanned,referenceV2);");
 replace("await humanClick(page,app.locator('.v43-nav').getByRole('button',{name:/^Remise client/}));\n const card=app.locator('.relay-order-card').filter({has:frame.getByRole('heading',{name:c.order_reference || REF,exact:true})});\n check(await card.count()===1,'ORDER_CARD_AMBIGUOUS');","const card=await waitPickupOrderCard(page,app,frame,c.order_reference,humanClick);");
 // Wait for the operational card before issuing a private credential.
 replace("const credential=await issueCredential(row);","const pickupFrame=page.frameLocator('#integrated-host iframe'),pickupApp=pickupFrame.locator('#app');\n await waitPickupOrderCard(page,pickupApp,pickupFrame,c.order_reference,humanClick);\n const credential=await issueCredential(row);");
 replace("isDeepStrictEqual(result.orders,\n  [{order_id:c.order_id,reference:c.order_reference || REF,units:quantity,order_status:'collected',partial:false}])","exactPickupV2Result(result.orders,c,referenceV2)");
 // Local recovery only: re-associate a verified session ID, suspended, then native GET.
 replace("async function pickup({db,page,blocked,checkpoint:c,runtime,issueCredential})","async function pickup({db,page,blocked,checkpoint:c,runtime,issueCredential,resumeSession})");
 replace("const credential=await issueCredential(row);","let credential=null;if(!resumeSession)credential=await issueCredential(row);");
 replace("check(/^[A-HJ-NP-Z2-9]{8}$/.test(credential||''),'SECURE_CLIENT_CREDENTIAL_REQUIRED');","if(!resumeSession)check(/^[A-HJ-NP-Z2-9]{8}$/.test(credential||''),'SECURE_CLIENT_CREDENTIAL_REQUIRED');");
 replace("const hash=createHash('sha256').update(credential).digest('hex');","const hash=resumeSession?null:createHash('sha256').update(credential).digest('hex');");
 replace("const issued=(await db.query(","const issued=resumeSession?[{id:resumeSession.id}]:(await db.query(");
 replace("const used=(await db.query('SELECT 1 FROM pickup_client_session_items WHERE label_id=$1 OR session_id=$2',[labelId,sid])).rows;\n  check(used.length===0,'LABEL_OR_SESSION_ALREADY_USED');","const used=(await db.query('SELECT session_id,order_id,scanned_by FROM pickup_client_session_items WHERE label_id=$1',[labelId])).rows;\n  const already=resumeSession?.labelIds.includes(labelId)===true;\n  check(already?used.length===1&&used[0].session_id===sid&&used[0].order_id===c.order_id&&used[0].scanned_by===actor.id:used.length===0,'LABEL_OR_SESSION_ALREADY_USED');");
 replace("const scannedIds=[];","const scannedIds=resumeSession?[...resumeSession.labelIds]:[];check(!resumeSession||scannedIds.every(id=>plan.some(x=>x.labelId===id)),'RESUME_LABEL_PLAN_DRIFT');");
 replace("await humanFill(page,field,credential);","if(!resumeSession){\n await humanFill(page,field,credential);");
 replace("await sessionSnapshot(db,page,c,row,sid,actor.id,scannedIds,'open');","await sessionSnapshot(db,page,c,row,sid,actor.id,scannedIds,'open');\n }else{\n await restoreOpenPickup(page,app,frame,c,sid,scannedIds.length,blocked);\n await sessionSnapshot(db,page,c,row,sid,actor.id,scannedIds,'scanned');\n }");
 replace("for(const {code,labelId} of plan){\n  await humanFill","for(const {code,labelId} of plan.filter(x=>!scannedIds.includes(x.labelId))){\n  await humanFill");
 // Replace the canonical HTTP witness with the local context-level single-write journal.
 check(source.indexOf('async function exactSessionPost(')>0&&source.indexOf('async function eligible(')>source.indexOf('async function exactSessionPost('),'LOCAL_PICKUP_SOURCE_ANCHORS');
 const patched=source.slice(0,source.indexOf('async function exactSessionPost('))+
  'const exactSessionPost=localExactSessionPost;\n'+source.slice(source.indexOf('async function eligible('));
 const mod={exports:{}};
 new Function('require','module','exports','localExactSessionPost','waitPickupOrderCard','exactPickupV2Orders','exactPickupV2Result','referenceV2','restoreOpenPickup',patched)(localRequire,mod,mod.exports,exactSessionPost,nativeWaitPickupOrderCard,adapt.exactPickupV2Orders,adapt.exactPickupV2Result,req('./services/order-reference-v2'),restoreOpenPickup);
 return mod.exports;
}
async function restoreOpenPickup(page,app,frame,c,sid,n,blocked){
 const response=await page.request.get('/api/pickup/client-session/'+sid,{maxRedirects:0}),actual=await response.json();
 check(response.ok()&&actual.sessionId===sid&&actual.status==='OPEN'&&require('../m06-stage-checkpoint').exactPickupV2Orders(actual.orders,c,n,req('./services/order-reference-v2')),'LOCAL_PICKUP_RESUME_API_DRIFT');
 // No credential, fake counters or writer injection: bind only the independently proved ID,
 // suspend authorization, and use the real read-only session re-read action.
 await app.evaluate((_,args)=>{
  const ses=window.V43RelaySession;
  if(!ses||ses.id()||!ses.active()||ses.view()?.ref!==args.ref||ses.authorized())throw Error('LOCAL_PICKUP_RECOVERY_DISPLAY_SCOPE');
  ses.opened(args.sid,[]);ses.suspend();
 },{sid,ref:c.order_reference});
 await humanClick(page,frame.locator('#pickupActive [data-do="pickup-auth"]'));
 const active=frame.locator('#pickupActive');
 await active.getByRole('heading',{name:'Retrait autorisé',exact:true}).waitFor({state:'visible',timeout:30000});
 await active.getByText(n+' / 3 scanné(s)',{exact:true}).waitFor({state:'visible',timeout:30000});
 await frame.locator('#toast').filter({hasText:'Session relue par le serveur.'}).waitFor({state:'visible',timeout:30000});
 check(blocked.length===0,'LOCAL_PICKUP_RECOVERY_UNEXPECTED_WRITE');
 console.log('[VERT] SESSION RELUE — '+n+'/3 scans préservés, aucun POST de reprise');
}
const deep=require('node:util').isDeepStrictEqual;
async function exactSessionPost({page,tail,body,gesture,blocked}){
 const endpoint='/api/pickup/client-session'+tail;
 check(!armed&&(/^\/api\/pickup\/client-session\/open$/.test(endpoint)||/^\/api\/pickup\/client-session\/[a-f0-9-]{36}\/(scan|confirm)$/.test(endpoint)),'LOCAL_PICKUP_ENDPOINT');
 const key=endpoint.endsWith('/open')?'open':endpoint.endsWith('/scan')?'scan-'+(journal.filter(x=>x.key.startsWith('scan-')).length+1):'confirm';
 const frame=page.frameLocator('#integrated-host iframe');
 const action=frame.locator('[data-do="'+(key==='open'?'pickup-auth':key==='confirm'?'pickup-finish':'phone-submit')+'"]');
 await action.waitFor({state:'visible',timeout:25000});check(await action.count()===1&&await action.isEnabled(),'LOCAL_PICKUP_ACTION_NOT_READY');
 const previous=await action.elementHandle();check(previous,'LOCAL_PICKUP_ACTION_HANDLE_MISSING');
 await runtime();console.log('[RUNNING] M06_CLIENT_PICKUP / '+key);
 const ticket={key,endpoint,validate:b=>deep(b,body),count:0,ctx:page.context()};armed=ticket;
 try{
  const [response]=await Promise.all([page.waitForResponse(r=>r.url()===BASE+endpoint&&r.request().method()==='POST',{timeout:35000}),gesture()]);
  check(ticket.count===1&&response.status()===200&&blocked.length===0,'LOCAL_PICKUP_HTTP_'+key+'_'+response.status());
  report.events.push({key,http:response.status()});save();console.log('[PASS] HTTP 200 / '+key);
  const json=await response.json();
  // A 200 only proves the mutation. Wait for a new render AND the server reread acknowledgement.
  try{
   await previous.waitForElementState('hidden',{timeout:30000});
   const active=frame.locator('#pickupActive');
   if(key==='confirm')await active.waitFor({state:'detached',timeout:30000});
   else{
    check(Array.isArray(json.orders)&&json.orders.length===1&&json.orders[0].reference===REF&&Number.isInteger(json.orders[0].scanned)&&json.orders[0].available===3,'LOCAL_PICKUP_REFRESH_RESPONSE_SCOPE');
    await active.getByRole('heading',{name:'Retrait autorisé',exact:true}).waitFor({state:'visible',timeout:30000});
    await active.getByText(json.orders[0].scanned+' / 3 scanné(s)',{exact:true}).waitFor({state:'visible',timeout:30000});
    if(key.startsWith('scan-')){
     const scanner=frame.locator('#phoneScan');
     await scanner.waitFor({state:'visible',timeout:30000});
     check(await scanner.inputValue()===''&&await frame.locator('[data-do="phone-submit"]').isEnabled(),'LOCAL_PICKUP_SCANNER_NOT_READY_AFTER_REFRESH');
    }
   }
   await frame.locator('#toast').filter({hasText:'Enregistré par le serveur ; lecture rafraîchie.'}).waitFor({state:'visible',timeout:30000});
   console.log('[PASS] RELECTURE UI / '+key);
  }catch(e){const m=String(e?.message||'');throw Error(/^LOCAL_PICKUP_[A-Z_]+$/.test(m)?m:'LOCAL_PICKUP_REFRESH_NOT_CONFIRMED_'+key.replaceAll('-','_').toUpperCase());}
  return json;
 }finally{armed=null;await previous.dispose().catch(()=>{});}
}
async function issueCredential(row,checkpoint,client){
 const pg=(await db.query("SELECT u.id,u.email FROM users u JOIN e2e_test_accounts e ON e.user_id=u.id JOIN orders o ON o.user_id=u.id WHERE o.id=$1 AND o.reference=$2 AND o.relais_id=$3 AND o.status='available' AND o.payment_status='paid' AND o.simulation_scope IS NULL AND u.role='client' AND u.email=$4",[ID,REF,row.relais_id,input.actors.client.email])).rows;
 check(pg.length===1&&pg[0].id===row.user_id,'LOCAL_MARKED_BUYER_REQUIRED');
 const cp=client.page,me=await cp.request.get('/api/auth/me'),who=await me.json();check(me.ok()&&who.id===row.user_id&&who.role==='client','LOCAL_BUYER_IDENTITY_DRIFT');
 const live=async()=> (await db.query("SELECT id,status FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND status IN ('ISSUED','OPEN')",[row.user_id,row.relais_id])).rows;
 const safeLive=async()=>{const rows=await live();return priorCredential?rows.length===1&&rows[0].id===priorCredential.id&&rows[0].status==='ISSUED':rows.length===0;};
 check(await safeLive(),'LOCAL_EXISTING_SESSION_RECONCILE');
 if(new URL(cp.url()).pathname!=='/boutique/')await humanGoto(cp,BASE+'/boutique/?market=KM',{waitUntil:'domcontentloaded'});
 const res=await cp.request.get('/api/pickup/client-session/relays'),data=await res.json();
 const scope=data.relays?.filter(r=>r.relais_id===row.relais_id)||[];
 check(res.ok()&&scope.length===1&&scope[0].available===3&&scope[0].orders===1,'LOCAL_CLIENT_WITHDRAWAL_SCOPE');
 const nav=cp.locator('.k-header-actions .k-header-nav-btn[data-tab="track"]');await nav.waitFor({state:'visible',timeout:20000});check(await nav.count()===1,'LOCAL_WITHDRAWAL_NAV');await humanClick(cp,nav);
 const card=cp.locator('#k-track-view [data-withdrawal-relay="'+row.relais_id+'"]');await card.waitFor({state:'visible',timeout:25000});
 const codeEl=card.locator('[data-withdrawal-code]'),button=card.locator('button.k-withdrawal-action');
 check(await card.count()===1&&await codeEl.count()===0&&await button.count()===1&&await button.isEnabled(),'LOCAL_FIRST_ISSUE_REQUIRED');
 await runtime();check(await safeLive()&&client.blocked.length===0,'LOCAL_EXISTING_SESSION_RECONCILE');
 const endpoint='/api/pickup/client-session/credential';const ticket={key:priorCredential?'credential-renewed':'credential',endpoint,validate:b=>deep(b,{relais_id:row.relais_id}),count:0,ctx:client.ctx};armed=ticket;
 console.log('[RUNNING] M06_CLIENT_PICKUP / credential (private)');
 try{
  const [response]=await Promise.all([cp.waitForResponse(r=>r.url()===BASE+endpoint&&r.request().method()==='POST',{timeout:30000}),button.click({timeout:15000})]);
  check(ticket.count===1&&response.status()===201&&client.blocked.length===0,'LOCAL_CREDENTIAL_HTTP');
  await codeEl.waitFor({state:'visible',timeout:20000});await card.locator('img.k-withdrawal-qr').waitFor({state:'visible',timeout:10000});
  const code=await codeEl.getAttribute('data-withdrawal-code'),issued=await response.json();
  check(/^[A-HJ-NP-Z2-9]{8}$/.test(code||'')&&issued.code===code,'LOCAL_CREDENTIAL_SCOPE');
  const hash=require('node:crypto').createHash('sha256').update(code).digest('hex');
  const rows=(await db.query("SELECT id FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND code_hash=$3 AND status='ISSUED' AND expires_at>now()",[row.user_id,row.relais_id,hash])).rows;
  const sessions=await live();check(rows.length===1&&sessions.length===1&&sessions[0].id===rows[0].id,'LOCAL_CREDENTIAL_PG_SCOPE');
  if(priorCredential){const old=(await db.query('SELECT status,opened_at,closed_at FROM pickup_client_sessions WHERE id=$1',[priorCredential.id])).rows;check(old.length===1&&['REVOKED','EXPIRED'].includes(old[0].status)&&old[0].opened_at===null&&old[0].closed_at!==null&&rows[0].id!==priorCredential.id,'LOCAL_PICKUP_OLD_CREDENTIAL_NOT_REVOKED');}
  report.events.push({key:priorCredential?'credential-renewed':'credential',http:201});save();console.log('[PASS] credential HTTP 201 / PostgreSQL (not recorded)');return code;
 }finally{armed=null;await client.ctx.close();}
}
async function main(){
 await db.connect();const {rows:[t]}=await db.query("SELECT current_database() AS name, host(inet_server_addr()) AS host, inet_server_port() AS port, current_setting('transaction_read_only') AS ro");const fp=await computeDbFingerprint(db);
 require('../m06-stage-checkpoint').assertLocalDbIdentity(t,fp,input.fingerprint);await runtime();
 if(input.pickupResume){const bytes=fs.readFileSync(marker);check(require('../m06-stage-checkpoint').hash(bytes)===input.pickupResume.marker_sha256,'LOCAL_PICKUP_MARKER_DRIFT');journal=JSON.parse(bytes.toString('utf8'));}else check(!fs.existsSync(marker),'LOCAL_PICKUP_WRITE_JOURNAL_EXISTS_RECONCILE_BEFORE_RETRY');
 const previous=path.join(path.dirname(OUT),'relay');
 const prev=JSON.parse(fs.readFileSync(path.join(previous,'report.json'),'utf8')),pr=JSON.parse(fs.readFileSync(path.join(previous,'progress.json'),'utf8'));
 const c=prev.checkpoint;
 require('../m06-stage-checkpoint').assertShipmentBinding(c,input.shipment_binding);
 check(prev.reference===REF&&prev.environment==='LOCAL_TECHNICAL_ONLY'&&prev.certified===false&&prev.verdict==='LOCAL_M06_RELAY_RECEIPT_PASS'&&pr.steps.filter(x=>x.state==='PASS').length===12&&c?.scenario_id==='M06'&&c.quantity===3&&c.order_id===ID&&c.po_id===PO&&c.order_reference===REF&&c.stage==='relay_received'&&c.box_state==='DISPATCHED'&&c.shipment_ref===input.shipment_binding.shipment_ref&&[c.parcel_id,c.allocation_id,c.box_id,c.shipment_id].every(x=>UUID.test(x)),'LOCAL_RELAY_EVIDENCE_INVALID');
 const finances=(await db.query(`SELECT (SELECT count(*)::int FROM purchase_order_authorizations WHERE purchase_order_id=$1 AND authorization_type='supplier_payment') AS authorizations,(SELECT count(*)::int FROM supplier_execution_payments WHERE purchase_order_id=$1) AS external_payments,(SELECT count(*)::int FROM local_stock_allocations WHERE order_id=$2) AS local_allocations`,[PO,ID])).rows[0];
 check(finances.authorizations===1&&finances.external_payments===0&&finances.local_allocations===0,'LOCAL_FINANCE_DRIFT');
 const {rows:eligible}=await db.query("SELECT u.id FROM users u JOIN e2e_test_accounts e ON e.user_id=u.id JOIN orders o ON o.relais_id=u.relais_id WHERE o.id=$1 AND u.email=$2 AND u.role='agent_relais'",[ID,input.actors.agent_relais.email]);check(eligible.length===1,'LOCAL_RELAY_TEST_ACCOUNT_WRONG_SCOPE');
 const relay=relayFactory(),pickup=pickupFactory(relay);
 browser=await chromium.launch({executablePath:input.chrome,headless:false,slowMo:input.slow,args:['--no-proxy-server','--disable-background-networking']});
 const actor=await session('agent_relais');const relayMe=await actor.page.request.get('/api/auth/me'),identity=await relayMe.json();check(relayMe.ok()&&identity.id===eligible[0].id,'LOCAL_RELAY_IDENTITY_DRIFT');
 const nav=await actor.page.goto(BASE+'/admin',{waitUntil:'domcontentloaded'});const response=nav||await actor.page.reload({waitUntil:'domcontentloaded'});check(response?.status()===200&&response.headers()['x-admin-generation']==='v44-r0'&&new URL(actor.page.url()).origin===BASE&&new URL(actor.page.url()).pathname==='/admin','LOCAL_R4_NATIVE_PICKUP_UNAVAILABLE');
 const before=await relay.snapshot(db,actor.page,c,identity.id,true);check(before.row.order_status==='available'&&Number(before.row.qty_received)===3&&Number(before.row.qty_collected)===0,'LOCAL_PICKUP_PRECONDITION');
 if(input.pickupResume?.kind==='OPEN_PARTIAL'){
  partialSession=await require('../m06-stage-checkpoint').inspectOpenPickup(db,{orderId:ID,reference:REF,actorEmail:input.actors.agent_relais.email,resume:input.pickupResume});
  check(partialSession.opened_by===identity.id&&partialSession.user_id===before.row.user_id&&partialSession.relais_id===before.row.relais_id,'LOCAL_PICKUP_PARTIAL_ACTOR_DRIFT');
  report.events=[...input.pickupResume.events];report.recovery='LOCAL_TECHNICAL_SESSION_REBIND_THEN_NATIVE_GET';
  fs.writeFileSync(path.join(OUT,'reconciliation.json'),JSON.stringify({intent_id:input.pickupResume.intent_id,prior_marker_sha256:input.pickupResume.marker_sha256,scanned:input.pickupResume.scanned,independent_pg_readback:true,product_reload_recovery_certified:false},null,2),{flag:'wx'});
 }else if(input.pickupResume){
  const row=before.row;
  const rows=(await db.query("SELECT s.id,s.status,s.opened_at,s.opened_by,s.closed_at,s.attempts,(SELECT count(*)::int FROM pickup_client_session_items i WHERE i.session_id=s.id) items FROM pickup_client_sessions s WHERE s.user_id=$1 AND s.relais_id=$2 AND s.status IN ('ISSUED','OPEN') AND s.created_at >= $3::timestamptz AND s.created_at <= $4::timestamptz",[row.user_id,row.relais_id,input.pickupResume.issued_after,input.pickupResume.failed_at])).rows;
  check(rows.length===1&&rows[0].status==='ISSUED'&&rows[0].opened_at===null&&rows[0].opened_by===null&&rows[0].closed_at===null&&rows[0].attempts===0&&rows[0].items===0,'LOCAL_PICKUP_PRIOR_CREDENTIAL_NOT_UNUSED');
  const used=(await db.query("SELECT count(*)::int n FROM pickup_client_session_items WHERE order_id=$1",[ID])).rows;
  check(used[0]?.n===0,'LOCAL_PICKUP_PRIOR_ARTICLE_SCAN');
  priorCredential=rows[0];
  fs.writeFileSync(path.join(OUT,'reconciliation.json'),JSON.stringify({intent_id:input.pickupResume.intent_id,prior_session_id:priorCredential.id,unused:true,available:3,independent_pg_readback:true},null,2),{flag:'wx'});
  console.log('[VERT] REMISE : ancien justificatif non utilisé, renouvellement client autorisé');
 }
 const client=partialSession?null:await session('client');
 for(const id of ['BUYER','RELAY_CASH','HUB_PO','HUB_COMMITMENT','M06_MANUAL_PURCHASE','M06_PAYMENT_AUTHORIZATION','M06_RECEIVING','M06_DIRECT_COMBOX','M06_SHIPMENT_HANDOVER','M06_FORWARDER','M06_CUSTOMS','M06_RELAY_RECEIPT'])status(id,'PASS','existing PostgreSQL checkpoint');
 status('M06_CLIENT_PICKUP','RUNNING','V44 client credential + 3 scans + handoff');report.checkpoint=c;save();
 const proof=await pickup.pickup({...actor,db,checkpoint:c,runtime,resumeSession:partialSession,issueCredential:row=>issueCredential(row,c,client)});
 const final=await relay.snapshot(db,actor.page,c,identity.id,true,true);
 check(proof.order_status==='collected'&&proof.collected_units===3&&proof.credential_recorded===false&&final.row.order_status==='collected'&&Number(final.row.qty_collected)===3&&journal.length===((priorCredential||partialSession)?7:6)&&actor.blocked.length===0,'LOCAL_PICKUP_FINAL_RECONCILIATION');
 report.after=final;report.pickup={...proof,otp_fixture:undefined,client_auth:'local_existing_password'};report.verdict='LOCAL_M06_CLIENT_PICKUP_PASS';save();await runtime();
 status('M06_CLIENT_PICKUP','PASS','V44 + HTTP + API + PostgreSQL; 3 units collected; local technical only');console.log('M06_LOCAL_13_OF_14_PASS no_staging=true certification=false');
}
// Do not capture screenshots, traces, raw exceptions, payloads, or credential hashes.
main().catch(async e=>{const message=String(e?.message||'');status(current,'FAIL',/^[A-Z0-9_]+$/.test(message)?message:'LOCAL_PICKUP_ERROR_RECONCILE_'+(journal.at(-1)?.key||'preflight'));await require('../m06-stage-checkpoint').holdFailure(browser,null,input.out,'M06_CLIENT_PICKUP');process.exitCode=1;}).finally(async()=>{if(browser)await browser.close().catch(()=>{});await db.end().catch(()=>{});});
