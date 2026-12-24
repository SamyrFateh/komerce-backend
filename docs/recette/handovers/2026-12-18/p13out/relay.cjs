/** @komerce-arch-lite
 * @role g6-local-m06-relay-adapter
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
let relayLeaseToken=null,relayCtx=null;
const relayLeasePath=API+'/relay-shipments/'+input.shipment_binding.shipment_ref+'/task-lease';
async function readRelayLease(){
 check(relayCtx&&UUID.test(relayLeaseToken||''),'LOCAL_RELAY_LEASE_TOKEN');
 const r=await relayCtx.request.get(BASE+relayLeasePath,{headers:{'X-Hub-Task-Session':relayLeaseToken}});
 check(r.ok(),'LOCAL_RELAY_LEASE_READ');return (await r.json()).lease;
}
async function verifyRelayLease(){const l=await readRelayLease();check(l?.mine===true&&Date.parse(l.expires_at)>Date.now(),'LOCAL_RELAY_LEASE_NOT_OWNED');}
async function ensureReceiptLease(page,frame,c){
 check(page.context()===relayCtx&&c.shipment_ref===input.shipment_binding.shipment_ref,'LOCAL_RELAY_LEASE_SCOPE');
 const panel=frame.locator('[data-v44-relay-receipt-lease]');
 await panel.waitFor({state:'visible',timeout:25000});check(await panel.count()===1,'LOCAL_RELAY_LEASE_PANEL_AMBIGUOUS');
 for(let i=0;i<100&&!relayLeaseToken;i++)await new Promise(r=>setTimeout(r,200));
 const l=await readRelayLease();
 if(l?.mine!==true){
  check(!l||Date.parse(l.expires_at)<=Date.now(),'LOCAL_RELAY_LEASE_OCCUPIED');
  await humanClick(page,panel.locator('[data-v44-relay-lease-claim]'),{timeout:20000});
 }
 for(let i=0;i<80;i++){const x=await readRelayLease();if(x?.mine===true&&Date.parse(x.expires_at)>Date.now()){console.log('[VERT] Reservation reception '+c.shipment_ref);return;}await new Promise(r=>setTimeout(r,250));}
 throw Error('LOCAL_RELAY_LEASE_CLAIM_TIMEOUT');
}
async function cleanupRelayLease(){
 if(!relayCtx||!relayLeaseToken)return;
 const l=await readRelayLease();if(l?.mine===true){const r=await relayCtx.request.post(BASE+relayLeasePath,{headers:{'X-Hub-Task-Session':relayLeaseToken},data:{operation:'release'}});check(r.ok(),'LOCAL_RELAY_LEASE_RELEASE');}
 relayLeaseToken=null;console.log('[VERT] Reservation reception liberee');
}

const marker=path.join(path.dirname(OUT),'m06-local-relay-'+REF+'.write-journal.json');
let journal=[];
function journalWrite(key){journal.push({key,time:new Date().toISOString(),evidence:OUT});fs.writeFileSync(marker,JSON.stringify(journal,null,2),{flag:journal.length===1?'wx':'w'});}
async function runtime(){const v=await (await fetch(BASE+'/health/version',{redirect:'error'})).json();check(v.commit===input.sha&&v.flags?.stripe_mode==='test','RUNTIME_SHA_DRIFT');
 const r=await fetch(BASE+'/health',{redirect:'error'});let d=r.ok?await r.json():null;
 if(!d?.target?.db_fingerprint){const a=await fetch(BASE+'/api/health',{redirect:'error'});d=a.ok?await a.json():null;}
 check(d?.target?.db_fingerprint===input.fingerprint&&d.target.identity?.komerce_env==='test'&&!d.target.identity?.railway_environment,'LOCAL_RUNTIME_DRIFT');
}
async function gesture(actor,key,endpoint,button,validate){
 check(!armed&&endpoint===API+'/relay-shipments/'+input.shipment_binding.shipment_ref+'/receive','LOCAL_GESTURE_SCOPE');await runtime();
 await verifyRelayLease();await button.waitFor({state:'visible',timeout:20000});check(await button.isEnabled(),'LOCAL_UI_DISABLED_'+key);
 console.log('[RUNNING] M06_RELAY_RECEIPT / '+key);
 const ticket={key,endpoint,validate,count:0,ctx:actor.page.context()};armed=ticket;
 try{
  const pending=actor.page.waitForResponse(r=>r.url()===BASE+endpoint&&r.request().method()==='POST',{timeout:35000});
  await humanClick(actor.page,button,{timeout:15000});const response=await pending;const json=await response.json().catch(()=>({}));
  report.events.push({key,http:response.status(),code:json.code||null});save();await new Promise(r=>setTimeout(r,input.pause*1000));await actor.page.screenshot({path:path.join(OUT,key+'.png')});
  check(ticket.count===1&&actor.blocked.length===0&&response.ok(),'LOCAL_HTTP_'+key+'_'+response.status()+'_'+(json.code||''));
  console.log('[PASS] HTTP '+response.status()+' / '+key);return json;
 }finally{armed=null;}
}
async function session(role){
 let auth=true;const actorBlocked=[];armed=null;
 const account=input.actors[role];check(account?.email&&account?.password,'LOCAL_ACTOR_CREDENTIAL_MISSING');
 const actorCtx=await browser.newContext({baseURL:BASE,serviceWorkers:'block',viewport:{width:1440,height:900}});ctx=actorCtx;if(role==='agent_relais')relayCtx=actorCtx;
 await actorCtx.route('**/*',async route=>{
  const r=route.request(),u=new URL(r.url());if(u.origin!==BASE)return route.abort();
  if(role==='agent_relais'&&actorCtx===relayCtx&&u.pathname===relayLeasePath&&!u.search){
   const token=r.headers()['x-hub-task-session'];
   if(r.method()==='GET'&&UUID.test(token||'')&&!relayLeaseToken)relayLeaseToken=token;
   if(r.method()==='POST'&&token===relayLeaseToken&&UUID.test(token||'')){let b;try{b=r.postDataJSON()}catch{}if(b&&Object.keys(b).length===1&&['claim','renew','release'].includes(b.operation))return route.continue();}
  }
  if(['GET','HEAD','OPTIONS'].includes(r.method()))return route.continue();
  if(auth&&r.method()==='POST'&&u.pathname==='/api/auth/login'){auth=false;return route.continue();}
  if(armed&&armed.ctx===actorCtx&&armed.count===0&&r.method()==='POST'&&u.pathname===armed.endpoint&&!u.search){let b;try{b=r.postDataJSON()}catch{}if(actorCtx===relayCtx&&r.headers()['x-hub-task-session']===relayLeaseToken&&armed.validate(b,r)){try{journalWrite(armed.key);}catch(e){actorBlocked.push({path:u.pathname,reason:'journal'});return route.abort();}armed.count++;return route.continue();}}
  actorBlocked.push({method:r.method(),path:u.pathname});return route.abort();
 });
 page=await ctx.newPage();
 const networkFile=path.join(OUT,'api-reads.jsonl');
 function logRead(entry){fs.appendFileSync(networkFile,JSON.stringify({time:new Date().toISOString(),role,...entry})+'\n');}
 page.on('response',response=>{try{const u=new URL(response.url());if(u.origin===BASE&&u.pathname.startsWith('/api/')&&response.request().method()==='GET')logRead({path:u.pathname,status:response.status()});}catch{}});
 page.on('requestfailed',request=>{try{const u=new URL(request.url());if(u.origin===BASE&&u.pathname.startsWith('/api/')&&request.method()==='GET')logRead({path:u.pathname,failure:request.failure()?.errorText||'FAILED'});}catch{}});
 await humanGoto(page,BASE+'/login.html?next='+encodeURIComponent('/admin'));
 await humanFill(null,page.locator('#email'),account.email);await humanFill(null,page.locator('#password'),account.password);
 const pending=page.waitForResponse(r=>r.url()===BASE+'/api/auth/login'&&r.request().method()==='POST',{timeout:20000});
 await humanClick(null,page.locator('#btn-submit'));check((await pending).status()===200,'LOCAL_LOGIN_FAILED');await page.waitForURL(u=>u.origin===BASE&&u.pathname!=='/login.html',{timeout:20000});
 const me=await page.request.get('/api/auth/me');const identity=await me.json();check(me.ok()&&identity.role===role&&identity.email===account.email,'LOCAL_ACTOR_MISMATCH');return {page,ctx,blocked:actorBlocked};
}
let actualCustomsReference=null;
const {isCustomsReference,adaptCustomsR4}=require('../m06-stage-checkpoint');
function bindCustomsReference(ref){check(isCustomsReference(ref)&&(!actualCustomsReference||actualCustomsReference===ref),'LOCAL_CUSTOMS_REFERENCE_DRIFT');actualCustomsReference=ref;}
function r4Factory(){
 const source=src('v44-r4-m01-checkpoint.js');
 const referenceFill=/await humanFill\(page,\s*reader\.locator\('\[name="reference"\]'\),\s*checkpoint\.shipment_ref\);/g;
 check([...source.matchAll(referenceFill)].length===2,'LOCAL_R4_REFERENCE_SOURCE_DRIFT');
 const s=source.replace(referenceFill,'await chooseExistingReference(page, reader.locator(\'[name="reference"]\'), checkpoint.shipment_ref, {humanSelect,humanFill});');
 const sharedR4=req('./scripts/recette/v44-r4-m01-checkpoint');
 const isDeepStrictEqual=require('node:util').isDeepStrictEqual;
 const localRequire=name=>{if(name==='./canonical/actors/human-gestures')return gestures;throw Error('LOCAL_R4_REQUIRE '+name);};
 let activeKey='customs-create';
 const exactHandoverPost=async({page,endpoint,button,body,blocked})=>{
  check(endpoint===BASE+'/api/admin/workspaces/shipping-customs/market/KM/customs/shipments'||endpoint.startsWith(BASE+'/api/admin/workspaces/shipping-customs/market/KM/international/'+input.shipment_binding.shipment_ref+'/'),'LOCAL_R4_ENDPOINT');
  const json=await gesture({page,blocked},activeKey,endpoint.slice(BASE.length),button,b=>isDeepStrictEqual(b,body));
  check(json.ok===true,'LOCAL_R4_RESPONSE_INVALID');return {status:report.events.at(-1).http,result:json.result};
 };
 const bindings={readCustomsReference:()=>actualCustomsReference,bindCustomsReference,isCustomsReference,chooseExistingReference:require('../m06-stage-checkpoint').chooseExistingReference,BASE,UUID,REF:/^[A-Za-z0-9_-]{1,96}$/,REFERENCE:REF,requireProof:check,require:localRequire,exactHandoverPost,qualifyPostgres:sharedR4.qualifyPostgres,qualifyApi:sharedR4.qualifyApi,goldenQuantity:req('./scripts/recette/v44-r1-browser-controls').goldenQuantity,isDeepStrictEqual};
 const transport=section(s,'const TRANSPORT_STEPS =','const customsReference =').replaceAll('SIM-STAGING-','SIM-LOCAL-').replace("step && env.GITHUB_EVENT_NAME === 'issues'","step && env.LOCAL_TECHNICAL_ONLY === true");
 const customs=adaptCustomsR4(section(s,'const customsReference =','async function main(').replaceAll('SIM-STAGING-','SIM-LOCAL-').replace("step && env.GITHUB_EVENT_NAME === 'issues'","step && env.LOCAL_TECHNICAL_ONLY === true"));
 const f=new Function(...Object.keys(bindings),section(s,'async function navigateNative(','// Reconcile the exact marked order')+section(s,'async function scanHandover(','async function transitionHandover(')+section(s,'async function openProofPanel(','const TRANSPORT_STEPS =')+transport+customs+'\nreturn {navigateNative,priorScan,continueCustoms,CUSTOMS_STEPS,customsSnapshot};')(...Object.values(bindings));
 return {...f,setKey:key=>{activeKey=key;}};
}
function relayFactory(){
 let source=src('v44-r4-relay-receipt.js').replace("const BASE='https://komerce-backend-production.up.railway.app';", "const BASE='http://127.0.0.1:3917';").replaceAll('SIM-STAGING-','SIM-LOCAL-');
 check(source.includes("const BASE='http://127.0.0.1:3917';")&&!source.includes('railway.app'),'LOCAL_RELAY_SOURCE_SCOPE');
 const anchor=" await toast.filter({hasText:'KOMBOX reconnue'}).waitFor({timeout:20000});";check(source.split(anchor).length===2,'LOCAL_RELAY_LEASE_ANCHOR');source=source.replace(anchor,anchor+'\n await ensureReceiptLease(page,frame,c);');
 const mod={exports:{}};const localReq=createRequire(path.join(root,'scripts/recette/v44-r4-relay-receipt.js'));
 new Function('require','module','exports','ensureReceiptLease',source)(localReq,mod,mod.exports,ensureReceiptLease);return mod.exports;
}
async function main(){
 await db.connect();const {rows:[t]}=await db.query("SELECT current_database() AS name, host(inet_server_addr()) AS host, inet_server_port() AS port, current_setting('transaction_read_only') AS ro");const fp=await computeDbFingerprint(db);
 require('../m06-stage-checkpoint').assertLocalDbIdentity(t,fp,input.fingerprint);await runtime();
 check(!fs.existsSync(marker),'LOCAL_RELAY_WRITE_JOURNAL_EXISTS_RECONCILE_BEFORE_RETRY');
 const previous=path.join(path.dirname(OUT),'customs');
 const prev=JSON.parse(fs.readFileSync(path.join(previous,'report.json'),'utf8')),pr=JSON.parse(fs.readFileSync(path.join(previous,'progress.json'),'utf8'));
 const c=prev.checkpoint;
 require('../m06-stage-checkpoint').assertShipmentBinding(c,input.shipment_binding);
 check(prev.reference===REF&&prev.environment==='LOCAL_TECHNICAL_ONLY'&&prev.certified===false&&prev.verdict==='LOCAL_M06_CUSTOMS_PASS'&&pr.steps.filter(x=>x.state==='PASS').length===11&&c?.scenario_id==='M06'&&c.quantity===3&&c.order_id===ID&&c.po_id===PO&&c.order_reference===REF&&c.stage==='local_delivery'&&c.box_state==='DISPATCHED'&&c.shipment_ref===input.shipment_binding.shipment_ref&&[c.parcel_id,c.allocation_id,c.box_id,c.shipment_id].every(x=>UUID.test(x))&&prev.customs?.length===5&&prev.after?.physical?.custody?.length===4&&prev.after?.record?.status==='declared','LOCAL_CUSTOMS_EVIDENCE_INVALID');
 const finances=(await db.query(`SELECT (SELECT count(*)::int FROM purchase_order_authorizations WHERE purchase_order_id=$1 AND authorization_type='supplier_payment') AS authorizations,(SELECT count(*)::int FROM supplier_execution_payments WHERE purchase_order_id=$1) AS external_payments,(SELECT count(*)::int FROM local_stock_allocations WHERE order_id=$2) AS local_allocations`,[PO,ID])).rows[0];
 check(finances.authorizations===1&&finances.external_payments===0&&finances.local_allocations===0,'LOCAL_FINANCE_DRIFT');
 const {rows:eligible}=await db.query("SELECT u.id FROM users u JOIN e2e_test_accounts e ON e.user_id=u.id JOIN orders o ON o.relais_id=u.relais_id WHERE o.id=$1 AND u.email=$2 AND u.role='agent_relais'",[ID,input.actors.agent_relais.email]);
 check(eligible.length===1,'LOCAL_RELAY_TEST_ACCOUNT_WRONG_SCOPE');
 const r4=r4Factory(),relay=relayFactory(),hubProof='SIM-LOCAL-M06-'+REF+'-HUB-HANDOVER',handoffProof='SIM-LOCAL-M06-'+REF+'-HANDOFF',acceptedProof='SIM-LOCAL-M06-'+REF+'-CARRIER-ACCEPTED';
 check(prev.hubProof===hubProof&&prev.handoffProof===handoffProof&&prev.acceptedProof===acceptedProof,'LOCAL_CUSTOMS_PROOF_DRIFT');
 check(prev.customs_reference===prev.after?.record?.reference&&prev.customs[0]?.customs?.reference===prev.customs_reference,'LOCAL_CUSTOMS_PROOF_REFERENCE_DRIFT');bindCustomsReference(prev.customs_reference);
 const date=prev.customsDate,env={LOCAL_TECHNICAL_ONLY:true,G6_V44_R4_SCAN_PROOF_REF:hubProof,G6_V44_R4_ACCEPTED_PROOF_REF:acceptedProof,G6_V44_R4_HANDOFF_PROOF_REF:handoffProof,G6_V44_R4_CUSTOMS_DATE:date};check(/^\d{4}-\d{2}-\d{2}$/.test(date),'LOCAL_CUSTOMS_DATE_DRIFT');
 const url='/api/admin/workspaces/shipping-customs/market/KM/international/'+encodeURIComponent(c.shipment_ref);
 browser=await chromium.launch({executablePath:input.chrome,headless:false,slowMo:input.slow,args:['--no-proxy-server','--disable-background-networking']});
 const admin=await session('admin');const me=await admin.page.request.get('/api/auth/me'),adminProfile=await me.json();check(me.ok()&&adminProfile.role==='admin'&&UUID.test(adminProfile.id),'LOCAL_ADMIN_IDENTITY_INVALID');
 const verifyPrior=async()=>{check(admin.blocked.length===0,'LOCAL_UNEXPECTED_ADMIN_WRITE');return r4.customsSnapshot({db,checkpoint:c,page:admin.page,url,env,actor:adminProfile,completed:5,date});};
 const prior=await verifyPrior();check(prior.physical.stage==='local_delivery'&&prior.record?.status==='declared','LOCAL_RELAY_PRECONDITION');
 const actor=await session('agent_relais');const relayMe=await actor.page.request.get('/api/auth/me'),identity=await relayMe.json();check(relayMe.ok()&&identity.id===eligible[0].id,'LOCAL_RELAY_IDENTITY_DRIFT');
 // The relay session lands on the native relay workspace; verify the real V44 header, allowing canonical local hash navigation.
 const nav=await actor.page.goto(BASE+'/admin',{waitUntil:'domcontentloaded'});const response=nav||await actor.page.reload({waitUntil:'domcontentloaded'});check(response?.status()===200&&response.headers()['x-admin-generation']==='v44-r0'&&new URL(actor.page.url()).origin===BASE&&new URL(actor.page.url()).pathname==='/admin','LOCAL_R4_NATIVE_RELAY_UNAVAILABLE');
 await relay.snapshot(db,actor.page,c,identity.id,false);
 for(const id of ['BUYER','RELAY_CASH','HUB_PO','HUB_COMMITMENT','M06_MANUAL_PURCHASE','M06_PAYMENT_AUTHORIZATION','M06_RECEIVING','M06_DIRECT_COMBOX','M06_SHIPMENT_HANDOVER','M06_FORWARDER','M06_CUSTOMS'])status(id,'PASS','existing PostgreSQL checkpoint');
 status('M06_RELAY_RECEIPT','RUNNING','V44 KomBox scan + 3 article scans + relay receipt');report.checkpoint=c;report.hubProof=hubProof;report.handoffProof=handoffProof;report.acceptedProof=acceptedProof;report.customsDate=date;save();
 const exactPost=async({page,endpoint,button,body,blocked})=>{check(endpoint===BASE+API+'/relay-shipments/'+c.shipment_ref+'/receive','LOCAL_RELAY_ENDPOINT');const json=await gesture({page,blocked},'relay-receipt',endpoint.slice(BASE.length),button,b=>require('node:util').isDeepStrictEqual(b,body));check(json.ok===true,'LOCAL_R4_RESPONSE_INVALID');return {status:report.events.at(-1).http,result:json.result};};
 const proof=await relay.receipt({...actor,db,checkpoint:c,runtime,verifyPrior,exactPost});
 const final=await relay.snapshot(db,actor.page,c,identity.id,true);check(proof.stage==='relay_received'&&final.row.order_status==='available'&&Number(final.row.qty_received)===3&&Number(final.row.qty_collected)===0&&journal.length===1&&actor.blocked.length===0&&admin.blocked.length===0,'LOCAL_RELAY_FINAL_RECONCILIATION');
 report.after=final;report.receipt=proof;report.checkpoint={...c,stage:'relay_received'};report.verdict='LOCAL_M06_RELAY_RECEIPT_PASS';save();await runtime();await new Promise(r=>setTimeout(r,input.pause*1000));await actor.page.screenshot({path:path.join(OUT,'12-after.png')});
 status('M06_RELAY_RECEIPT','PASS','V44 + HTTP 201 + API + PostgreSQL; 3 units available; local technical only');console.log('M06_LOCAL_12_OF_14_PASS no_staging=true certification=false');
}
main().catch(async e=>{console.error('[DIAG] '+String(e.stack||e).split('\n').slice(0,8).join('\n'));status(current,'FAIL',require('../m06-stage-checkpoint').safeFailure(e));await require('../m06-stage-checkpoint').holdFailure(browser,page,OUT,current);process.exitCode=1;}).finally(async()=>{try{await cleanupRelayLease();}catch(e){console.error('[ROUGE] '+e.message);process.exitCode=1;}if(ctx)await ctx.close().catch(()=>{});if(browser)await browser.close().catch(()=>{});await db.end().catch(()=>{});});
