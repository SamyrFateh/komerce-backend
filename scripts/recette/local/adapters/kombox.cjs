/** @komerce-arch-lite
 * @role g6-local-m06-kombox-adapter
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
const {humanGoto,humanClick,humanFill,humanSelect,humanCheck}=req('./scripts/recette/canonical/actors/human-gestures');
const {buildM06ComboxPlan}=req('./scripts/recette/canonical/m06-combox-plan');
const {effectiveRail}=req('./services/hub-combox-destination-guard');
const BASE='http://127.0.0.1:3917',ID=input.order_id,PO=input.po_id,REF=input.reference,MK={code:'KM'};
const API='/api/admin/workspaces/operations/market/KM',OUT=input.out,UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const check=(ok,code)=>{if(!ok)throw Error(code)};
const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:input.pg,ssl:false,connectionTimeoutMillis:5000,options:'-c default_transaction_read_only=on'});
let browser,ctx,page,current='LOCAL_PREFLIGHT',armed=null,auth=true,blocked=[];
const progress={scenario:'M06',reference:REF,environment:'LOCAL_TECHNICAL_ONLY',certified:false,steps:[],checkpoints:[]};
const saveProgress=()=>fs.writeFileSync(path.join(OUT,'progress.json'),JSON.stringify(progress,null,2));
function status(id,state,reason){current=id;progress.steps.push({id,state,reason,time:new Date().toISOString()});saveProgress();require('../m06-stage-checkpoint').onStatus(input,id,state,progress);if(!/^(?:existing PostgreSQL checkpoint|prior local checkpoint)/.test(reason||''))console.log(`[${state}] ${id} ${reason||''}`);}
const report={events:[],environment:'LOCAL_TECHNICAL_ONLY',certified:false,external_payment_executed:false,reference:REF};
const save=()=>fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2));
const src=name=>scopeSource(fs.readFileSync(path.join(root,'scripts/recette',name),'utf8'));
function section(s,start,end){const a=s.indexOf(start),b=s.indexOf(end,a+start.length);check(a>=0&&b>a,'CANONICAL_SOURCE_ANCHOR_MISSING '+start);return s.slice(a,b);}
function extract(s,start,end,bindings){return new Function(...Object.keys(bindings),section(s,start,end)+'\nreturn '+start.match(/function\s+(\w+)/)[1]+';')(...Object.values(bindings));}
const gestures={check,humanGoto,humanClick,humanFill,humanSelect,humanCheck};
const receiptState=extract(src('g6-m06-receiving-chromium.js'),'async function readState(','async function readPhysical(',{db,PO,ID,REF});
const m06src=src('g6-m06-direct-combox-chromium.js');
const m06State=boxRef=>extract(m06src,'async function readState(','async function openBoxes(',{db,PO,ID,REF,BOXREF:boxRef})();
const shared=src('g6-hub-kombox-direct-chromium.js');
const initialRef='G6-KOMBOX-'+REF;
const marker=path.join(path.dirname(OUT),'m06-local-kombox-'+REF+'.write-journal.json');
let journal=[];
function journalWrite(key){journal.push({key,time:new Date().toISOString(),evidence:OUT});fs.writeFileSync(marker,JSON.stringify(journal,null,2),{flag:journal.length===1?'wx':'w'});}
async function runtime(){const v=await (await fetch(BASE+'/health/version',{redirect:'error'})).json();check(v.commit===input.sha&&v.flags?.stripe_mode==='test','RUNTIME_SHA_DRIFT');
 const r=await fetch(BASE+'/health',{redirect:'error'});let d=r.ok?await r.json():null;
 if(!d?.target?.db_fingerprint){const a=await fetch(BASE+'/api/health',{redirect:'error'});d=a.ok?await a.json():null;}
 check(d?.target?.db_fingerprint===input.fingerprint&&d.target.identity?.komerce_env==='test'&&!d.target.identity?.railway_environment,'LOCAL_RUNTIME_DRIFT');
}
async function gesture(actor,key,endpoint,button,validate){
 check(!armed&&endpoint.startsWith(API+'/')&&!endpoint.includes('?'),'LOCAL_GESTURE_SCOPE');await runtime();
 await button.waitFor({state:'visible',timeout:20000});check(await button.isEnabled(),'LOCAL_UI_DISABLED_'+key);
 console.log('[RUNNING] M06_DIRECT_COMBOX / '+key);
 const ticket={key,endpoint,validate,count:0};armed=ticket;
 try{
  const pending=actor.page.waitForResponse(r=>r.url()===BASE+endpoint&&r.request().method()==='POST',{timeout:35000});
  await humanClick(actor.page,button,{timeout:15000});const response=await pending;const json=await response.json().catch(()=>({}));
  report.events.push({key,http:response.status(),code:json.code||null});save();await new Promise(r=>setTimeout(r,input.pause*1000));await actor.page.screenshot({path:path.join(OUT,key+'.png')});
  check(ticket.count===1&&blocked.length===0&&response.ok(),'LOCAL_HTTP_'+key+'_'+response.status()+'_'+(json.code||''));
  console.log('[PASS] HTTP '+response.status()+' / '+key);return json;
 }finally{armed=null;}
}
async function session(){
 ctx=await browser.newContext({baseURL:BASE,serviceWorkers:'block',viewport:{width:1440,height:900}});
 await ctx.route('**/*',async route=>{
  const r=route.request(),u=new URL(r.url());if(u.origin!==BASE)return route.abort();
  if(['GET','HEAD','OPTIONS'].includes(r.method()))return route.continue();
  if(auth&&r.method()==='POST'&&u.pathname==='/api/auth/login'){auth=false;return route.continue();}
  if(armed&&armed.count===0&&r.method()==='POST'&&u.pathname===armed.endpoint&&!u.search){let b;try{b=r.postDataJSON()}catch{}if(armed.validate(b,r)){try{journalWrite(armed.key);}catch(e){blocked.push({path:u.pathname,reason:'journal'});return route.abort();}armed.count++;return route.continue();}}
  blocked.push({method:r.method(),path:u.pathname});return route.abort();
 });
 page=await ctx.newPage();await humanGoto(page,BASE+'/login.html?next='+encodeURIComponent('/admin'));
 await humanFill(null,page.locator('#email'),input.email);await humanFill(null,page.locator('#password'),input.password);
 const pending=page.waitForResponse(r=>r.url()===BASE+'/api/auth/login'&&r.request().method()==='POST',{timeout:20000});
 await humanClick(null,page.locator('#btn-submit'));check((await pending).status()===200,'LOCAL_LOGIN_FAILED');await page.waitForURL(u=>u.origin===BASE&&u.pathname!=='/login.html',{timeout:20000});
 const me=await page.request.get('/api/auth/me');const identity=await me.json();check(me.ok()&&identity.role==='agent_hub'&&identity.email===input.email,'LOCAL_ACTOR_MISMATCH');return {page,ctx,blocked};
}
function nativeFactory(){
 const state=section(shared,'async function readState(','function emptyCreated(');
 const print=section(shared,'async function printLabels(','// Real native V44 controls only');
 const native=section(shared,'async function nativeHub(','async function main()').replace("require('./v44-r1-browser-controls')","req('./scripts/recette/v44-r1-browser-controls')");
 const bindings={...gestures,req,db,BASE,API,OUT,ORDER:ID,PO,REF,MK,UUID,V44:true,METHOD:'SCAN',RESUME:false,LABELLED:false,WEIGHT_KG:'1.5',env:{G6_CANONICAL_SCENARIO:'M06'},effectiveRail,report,save,gesture};
 return new Function(...Object.keys(bindings),'let BOXREF='+JSON.stringify(initialRef)+';\n'+state+print+native+'\nreturn {nativeKombox,readState};')(...Object.values(bindings));
}
async function main(){
 await db.connect();const {rows:[t]}=await db.query("SELECT current_database() AS name, host(inet_server_addr()) AS host, inet_server_port() AS port, current_setting('transaction_read_only') AS ro");const fp=await computeDbFingerprint(db);
 require('../m06-stage-checkpoint').assertLocalDbIdentity(t,fp,input.fingerprint);await runtime();
 check(!fs.existsSync(marker),'LOCAL_KOMBOX_WRITE_JOURNAL_EXISTS_RECONCILE_BEFORE_RETRY');
 const receipt=await receiptState(),before=await m06State(initialRef);
 const plan=buildM06ComboxPlan({...before,scenario_id:'M06'},'SIMULATED-LOCAL-M06-KOMBOX-'+REF+'-NO-PHYSICAL-EVENT');
 check(before.receipt_placement_removed_at==null&&before.receipt_evidence_ref==='SIMULATED-LOCAL-M06-RECEIPT-'+REF+'-NO-PHYSICAL-EVENT'&&before.direct.length===0&&before.scans.length===0,'LOCAL_RECEIPT_CHECKPOINT_DRIFT');
 check(qualifiedReceiptFacts(receipt),'LOCAL_PURCHASE_CHECKPOINT_DRIFT');
 const {rows:[cash]}=await db.query("SELECT (SELECT count(*)::int FROM cash_collections WHERE order_id=$1) AS n,(SELECT count(*)::int FROM cash_confirmation_controls WHERE order_id=$1 AND state='CONFIRMED') AS c",[ID]);check(cash.n===1&&cash.c===1,'LOCAL_CASH_DRIFT');
 const native=nativeFactory();const initial=await native.readState();check(initial.allocations.length===1&&initial.allocations[0].allocation_id===plan.allocation_id&&initial.labels.length===0&&initial.box.length===0&&initial.bags===0,'LOCAL_KOMBOX_ALREADY_STARTED');
 // The previous script's seven persisted checkpoints are read only, never executed again.
 for(const id of ['BUYER','RELAY_CASH','HUB_PO','HUB_COMMITMENT','M06_MANUAL_PURCHASE','M06_PAYMENT_AUTHORIZATION','M06_RECEIVING'])status(id,'PASS','existing PostgreSQL checkpoint');
 status('M06_DIRECT_COMBOX','RUNNING','V44: create, print, scan 3 units, weigh, close');
 browser=await chromium.launch({executablePath:input.chrome,headless:false,slowMo:input.slow,args:['--no-proxy-server','--disable-background-networking']});
 const actor=await session();const result=await native.nativeKombox(actor,[plan],checkpoint=>{progress.checkpoints.push(checkpoint);saveProgress();console.log('[PASS] KOMBOX '+checkpoint.phase+(checkpoint.scanned?' '+checkpoint.scanned+'/3':''));});
 const after=await m06State(result.box_reference),s=await native.readState();
 const expected=['IDENTIFIED','QUALITY_CHECKED','LOCATED','ALLOCATED','PICKED','PACKED'];
 const transitions=after.custody.filter(e=>e.event_type==='STATE_TRANSITION').map(e=>[e.from_state,e.to_state]);
 check(after.direct.length===3&&after.scans.length===3&&new Set(after.scans.map(x=>x.label_id)).size===3&&after.direct.every(x=>x.box_id===result.box_id&&x.unit_type==='MARKET_PARCEL'&&x.state==='PACKED'&&Number(x.quantity)===1&&x.operation_type==='REPACK'&&x.evidence_method==='SCAN')&&expected.every((state,i)=>transitions.some(t=>t[0]===(i===0?'RECEIVED':expected[i-1])&&t[1]===state)),'LOCAL_COMBOX_CUSTODY_INVALID');
 check(after.receipt_state==='SUPERSEDED'&&!!after.receipt_placement_removed_at&&Number(after.external_payment_rows)===0&&Number(after.settlement_rows)===0&&Number(after.local_stock_allocations_count)===0&&Number(after.payment_authorization_count)===1&&s.box.length===1&&s.box[0].id===result.box_id&&Number(s.box[0].gross_weight_kg)===1.5&&s.bags===0&&s.bagLinks===0&&s.boxLabel===1&&blocked.length===0&&journal.length===6,'LOCAL_KOMBOX_FINAL_RECONCILIATION');
 await runtime();report.after={box_id:result.box_id,box_reference:result.box_reference,state:'PACKED',quantity:3,label_scan_count:3,weight_kg:1.5,custody_transitions:transitions,external_payment_rows:0,settlement_rows:0,hardware_status:'HARDWARE_NOT_PROVEN'};save();await new Promise(r=>setTimeout(r,input.pause*1000));await page.screenshot({path:path.join(OUT,'08-after.png')});
 status('M06_DIRECT_COMBOX','PASS','V44 + HTTP + API + PostgreSQL; 3 distinct QR scans; PACKED; local technical only');console.log('M06_LOCAL_8_OF_14_PASS no_staging=true certification=false');
}
main().catch(async e=>{status(current,'FAIL',require('../m06-stage-checkpoint').safeFailure(e));await require('../m06-stage-checkpoint').holdFailure(browser,page,OUT,current);process.exitCode=1;}).finally(async()=>{if(ctx)await ctx.close().catch(()=>{});if(browser)await browser.close().catch(()=>{});await db.end().catch(()=>{});});
