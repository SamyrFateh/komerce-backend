/** @komerce-arch-lite
 * @role g6-local-m06-forwarder-adapter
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
const BASE='http://127.0.0.1:3917',ID=input.order_id,PO=input.po_id,REF=input.reference,MK={code:'KM'};
const API='/api/admin/workspaces/operations/market/KM',OUT=input.out,UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const check=(ok,code)=>{if(!ok)throw Error(code)};
const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:input.pg,ssl:false,connectionTimeoutMillis:5000,options:'-c default_transaction_read_only=on'});
let browser,ctx,page,current='LOCAL_PREFLIGHT',phase='PREFLIGHT',armed=null,auth=true,blocked=[];
const progress={scenario:'M06',reference:REF,environment:'LOCAL_TECHNICAL_ONLY',certified:false,steps:[],checkpoints:[]};
const saveProgress=()=>fs.writeFileSync(path.join(OUT,'progress.json'),JSON.stringify(progress,null,2));
function status(id,state,reason){current=id;progress.steps.push({id,state,reason,time:new Date().toISOString()});saveProgress();require('../m06-stage-checkpoint').onStatus(input,id,state,progress);if(!/^(?:existing PostgreSQL checkpoint|prior local checkpoint)/.test(reason||''))console.log(`[${state}] ${id} ${reason||''}`);}
const report={events:[],environment:'LOCAL_TECHNICAL_ONLY',certified:false,external_payment_executed:false,reference:REF};
const save=()=>fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify({...report,environment:'LOCAL_TECHNICAL_ONLY',certified:false},null,2));
const src=name=>scopeSource(fs.readFileSync(path.join(root,'scripts/recette',name),'utf8'));
function section(s,start,end){const a=s.indexOf(start),b=s.indexOf(end,a+start.length);check(a>=0&&b>a,'CANONICAL_SOURCE_ANCHOR_MISSING '+start);return s.slice(a,b);}
function extract(s,start,end,bindings){return new Function(...Object.keys(bindings),section(s,start,end)+'\nreturn '+start.match(/function\s+(\w+)/)[1]+';')(...Object.values(bindings));}
const gestures={check,humanGoto,humanClick,humanFill,humanSelect,humanCheck};
const marker=path.join(path.dirname(OUT),'m06-local-forwarder-'+REF+'.write-journal.json');
let journal=[];
function journalWrite(key){journal.push({key,time:new Date().toISOString(),evidence:OUT});fs.writeFileSync(marker,JSON.stringify(journal,null,2),{flag:journal.length===1?'wx':'w'});}
async function runtime(){const v=await (await fetch(BASE+'/health/version',{redirect:'error'})).json();check(v.commit===input.sha&&v.flags?.stripe_mode==='test','RUNTIME_SHA_DRIFT');
 const r=await fetch(BASE+'/health',{redirect:'error'});let d=r.ok?await r.json():null;
 if(!d?.target?.db_fingerprint){const a=await fetch(BASE+'/api/health',{redirect:'error'});d=a.ok?await a.json():null;}
 check(d?.target?.db_fingerprint===input.fingerprint&&d.target.identity?.komerce_env==='test'&&!d.target.identity?.railway_environment,'LOCAL_RUNTIME_DRIFT');
}
async function gesture(actor,key,endpoint,button,validate){
 check(!armed&&endpoint.startsWith('/api/admin/workspaces/shipping-customs/market/KM/international/'+input.shipment_binding.shipment_ref+'/')&&/\/(box-scan|transition|tracking)$/.test(endpoint)&&!endpoint.includes('?'),'LOCAL_GESTURE_SCOPE');await runtime();
 await button.waitFor({state:'visible',timeout:20000});check(await button.isEnabled(),'LOCAL_UI_DISABLED_'+key);
 console.log('[RUNNING] M06_FORWARDER / '+key);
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
 phase='NEW_CONTEXT';ctx=await browser.newContext({baseURL:BASE,serviceWorkers:'block',viewport:{width:1440,height:900}});
 await ctx.route('**/*',async route=>{
  const r=route.request(),u=new URL(r.url());if(u.origin!==BASE)return route.abort();
  if(['GET','HEAD','OPTIONS'].includes(r.method()))return route.continue();
  if(auth&&r.method()==='POST'&&u.pathname==='/api/auth/login'){auth=false;return route.continue();}
  if(armed&&armed.count===0&&r.method()==='POST'&&u.pathname===armed.endpoint&&!u.search){let b;try{b=r.postDataJSON()}catch{}if(armed.validate(b,r)){try{journalWrite(armed.key);}catch(e){blocked.push({path:u.pathname,reason:'journal'});return route.abort();}armed.count++;return route.continue();}}
  blocked.push({method:r.method(),path:u.pathname});return route.abort();
 });
 phase='LOGIN_NAVIGATION';page=await ctx.newPage();await humanGoto(page,BASE+'/login.html?next='+encodeURIComponent('/admin'));
 phase='LOGIN_FIELDS';await humanFill(page,page.locator('#email'),input.email);await humanFill(page,page.locator('#password'),input.password);
 const pending=page.waitForResponse(r=>r.url()===BASE+'/api/auth/login'&&r.request().method()==='POST',{timeout:20000});
 phase='LOGIN_SUBMIT';await humanClick(page,page.locator('#btn-submit'));check((await pending).status()===200,'LOCAL_LOGIN_FAILED');await page.waitForURL(u=>u.origin===BASE&&u.pathname!=='/login.html',{timeout:20000});
 phase='LOGIN_IDENTITY';const me=await page.request.get('/api/auth/me');const identity=await me.json();check(me.ok()&&identity.role==='agent_transitaire'&&identity.email===input.email,'LOCAL_ACTOR_MISMATCH');return {page,ctx,blocked};
}
function r4Factory(){
 const source=src('v44-r4-m01-checkpoint.js');
 const referenceFill=/await humanFill\(page,\s*reader\.locator\('\[name="reference"\]'\),\s*checkpoint\.shipment_ref\);/g;
 check([...source.matchAll(referenceFill)].length===2,'LOCAL_R4_REFERENCE_SOURCE_DRIFT');
 const s=source.replace(referenceFill,'await chooseExistingReference(page, reader.locator(\'[name="reference"]\'), checkpoint.shipment_ref, {humanSelect,humanFill});');
 const sharedR4=req('./scripts/recette/v44-r4-m01-checkpoint');
 const isDeepStrictEqual=require('node:util').isDeepStrictEqual;
 const localRequire=name=>{if(name==='./canonical/actors/human-gestures')return gestures;throw Error('LOCAL_R4_REQUIRE '+name);};
 let activeKey='carrier-accept';
 const exactHandoverPost=async({page,endpoint,button,body,blocked})=>{
  check(endpoint.startsWith(BASE+'/api/admin/workspaces/shipping-customs/market/KM/international/'),'LOCAL_R4_ENDPOINT');
  const json=await gesture({page,blocked},activeKey,endpoint.slice(BASE.length),button,b=>isDeepStrictEqual(b,body));
  check(json.ok===true,'LOCAL_R4_RESPONSE_INVALID');return {status:report.events.at(-1).http,result:json.result};
 };
 const bindings={chooseExistingReference:require('../m06-stage-checkpoint').chooseExistingReference,BASE,UUID,REF:/^[A-Za-z0-9_-]{1,96}$/,REFERENCE:REF,requireProof:check,require:localRequire,exactHandoverPost,qualifyPostgres:sharedR4.qualifyPostgres,qualifyApi:sharedR4.qualifyApi,goldenQuantity:req('./scripts/recette/v44-r1-browser-controls').goldenQuantity,isDeepStrictEqual};
 const transport=section(s,'const TRANSPORT_STEPS =','const customsReference =').replaceAll('SIM-STAGING-','SIM-LOCAL-').replace("step && env.GITHUB_EVENT_NAME === 'issues'","step && env.LOCAL_TECHNICAL_ONLY === true");
 const f=new Function(...Object.keys(bindings),section(s,'async function navigateNative(','// Reconcile the exact marked order')+section(s,'async function scanHandover(','async function transitionHandover(')+section(s,'async function openProofPanel(','const TRANSPORT_STEPS =')+transport+'\nreturn {navigateNative,scanHandover,priorScan,openCarrier,qualifyPostgres,qualifyApi,continueTransport,TRANSPORT_STEPS,transportSnapshot};')(...Object.values(bindings));
 return {...f,setKey:key=>{activeKey=key;}};
}
async function main(){
 await db.connect();const {rows:[t]}=await db.query("SELECT current_database() AS name, host(inet_server_addr()) AS host, inet_server_port() AS port, current_setting('transaction_read_only') AS ro");const fp=await computeDbFingerprint(db);
 require('../m06-stage-checkpoint').assertLocalDbIdentity(t,fp,input.fingerprint);await runtime();
 check(!fs.existsSync(marker),'LOCAL_FORWARDER_WRITE_JOURNAL_EXISTS_RECONCILE_BEFORE_RETRY');
 const previous=path.join(path.dirname(OUT),'departure');
 const prev=JSON.parse(fs.readFileSync(path.join(previous,'report.json'),'utf8')),pr=JSON.parse(fs.readFileSync(path.join(previous,'progress.json'),'utf8'));
 const c=prev.checkpoint;
 require('../m06-stage-checkpoint').assertShipmentBinding(c,input.shipment_binding);
 check(prev.reference===REF&&prev.environment==='LOCAL_TECHNICAL_ONLY'&&prev.certified===false&&prev.verdict==='LOCAL_M06_SHIPMENT_HANDOVER_PASS'&&pr.steps.filter(x=>x.state==='PASS').length===9&&c?.scenario_id==='M06'&&c.quantity===3&&c.order_id===ID&&c.po_id===PO&&c.order_reference===REF&&c.stage==='handed_over'&&c.box_state==='DISPATCHED'&&c.shipment_ref===input.shipment_binding.shipment_ref&&[c.parcel_id,c.allocation_id,c.box_id,c.shipment_id].every(x=>UUID.test(x)),'LOCAL_DEPARTURE_EVIDENCE_INVALID');
 const finances=(await db.query(`SELECT (SELECT count(*)::int FROM purchase_order_authorizations WHERE purchase_order_id=$1 AND authorization_type='supplier_payment') AS authorizations,(SELECT count(*)::int FROM supplier_execution_payments WHERE purchase_order_id=$1) AS external_payments,(SELECT count(*)::int FROM local_stock_allocations WHERE order_id=$2) AS local_allocations`,[PO,ID])).rows[0];
 check(finances.authorizations===1&&finances.external_payments===0&&finances.local_allocations===0,'LOCAL_FINANCE_DRIFT');
 const r4=r4Factory(),hubProof='SIM-LOCAL-M06-'+REF+'-HUB-HANDOVER',handoffProof='SIM-LOCAL-M06-'+REF+'-HANDOFF',acceptedProof='SIM-LOCAL-M06-'+REF+'-CARRIER-ACCEPTED';
 const scan=await r4.priorScan(db,c,hubProof);check(prev.scan?.actor_id===scan.actor_id&&prev.handoff?.proof_ref===handoffProof,'LOCAL_HANDOVER_PROOF_DRIFT');
 await r4.qualifyPostgres(db,c,scan,'sea');
 const ship=(await db.query('SELECT stage,transport_mode,tracking_reference,container_reference,bill_of_lading_ref,departed_at,arrived_at,customs_shipment_id FROM international_shipments WHERE id=$1',[c.shipment_id])).rows;
 check(ship.length===1&&ship[0].stage==='handed_over'&&ship[0].transport_mode==='sea'&&['tracking_reference','container_reference','bill_of_lading_ref','departed_at','arrived_at','customs_shipment_id'].every(k=>ship[0][k]==null),'LOCAL_FORWARDER_PRECONDITION_OR_NON_SEA');
 for(const id of ['BUYER','RELAY_CASH','HUB_PO','HUB_COMMITMENT','M06_MANUAL_PURCHASE','M06_PAYMENT_AUTHORIZATION','M06_RECEIVING','M06_DIRECT_COMBOX','M06_SHIPMENT_HANDOVER'])status(id,'PASS','existing PostgreSQL checkpoint');
 if(input.forwarderResume){
  const events=(await db.query("SELECT event_type,from_stage,to_stage,proof_ref,actor_id FROM international_shipment_events WHERE shipment_id=$1 AND event_type IN ('stage_changed','tracking_updated','customs_linked','customs_amount_confirmed')",[c.shipment_id])).rows;
  check(events.length===1&&events[0].event_type==='stage_changed'&&events[0].from_stage==='hub_ready'&&events[0].to_stage==='handed_over'&&events[0].proof_ref===handoffProof&&events[0].actor_id===scan.actor_id,'LOCAL_FORWARDER_RESUME_EVENT_DRIFT');
  // qualifyPostgres above proves one HUB_HANDOVER custody scan, no relay receipt.
  // ship precondition proves no tracking, transport, arrival or customs mutations.
  fs.writeFileSync(path.join(OUT,'reconciliation.json'),JSON.stringify({intent_id:input.forwarderResume.intent_id,progress_sha256:input.forwarderResume.progress_sha256,shipment_id:c.shipment_id,shipment_ref:c.shipment_ref,stage:'handed_over',custody_count:1,transport_events:0,independent_pg_readback:true},null,2),{flag:'wx'});
  console.log('[VERT] TRANSITAIRE : aucun geste métier précédent enregistré — intention conservée');
 }
 status('M06_FORWARDER','RUNNING','V44 carrier acceptance and transport through arrival');
 phase='CHROMIUM_LAUNCH';browser=await chromium.launch({executablePath:input.chrome,headless:false,slowMo:input.slow,args:['--no-proxy-server','--disable-background-networking']});
 const actor=await session();phase='ACTOR_IDENTITY';const me=await page.request.get('/api/auth/me');const identity=await me.json();check(me.ok()&&UUID.test(identity.id)&&identity.id!==scan.actor_id,'LOCAL_CARRIER_IDENTITY_INVALID');
 const url='/api/admin/workspaces/shipping-customs/market/KM/international/'+encodeURIComponent(c.shipment_ref);
 phase='SHIPMENT_API_READ';const response=await page.request.get(url,{maxRedirects:0});check(response.status()===200,'LOCAL_R4_API');r4.qualifyApi(await response.json(),c,scan);
 phase='NATIVE_NAVIGATION';await r4.navigateNative(page,BASE+'/admin','LOCAL_R4_NATIVE_TRANSPORT_UNAVAILABLE');
 phase='OPEN_CARRIER_FORM';const form=await r4.openCarrier(page,c);r4.setKey('carrier-accept');
 phase='CARRIER_ACCEPT';const accepted=await r4.scanHandover({page,form,db,checkpoint:c,url,runtime,blocked,proofRef:acceptedProof,scan,actorId:identity.id});
 report.checkpoint=c;report.hubProof=hubProof;report.handoffProof=handoffProof;report.acceptedProof=acceptedProof;report.accepted=accepted;report.transport=[];save();console.log('[PASS] CARRIER_ACCEPTED / API / PostgreSQL');
 for(const step of r4.TRANSPORT_STEPS){
  phase='TRANSPORT_'+step.key.replaceAll('-','_').toUpperCase();r4.setKey(step.key);console.log('[RUNNING] TRANSITAIRE '+step.key);
  const env={G6_V44_R4_MODE:step.key,LOCAL_TECHNICAL_ONLY:true,G6_V44_R4_SCAN_PROOF_REF:hubProof,G6_V44_R4_ACCEPTED_PROOF_REF:acceptedProof,G6_V44_R4_HANDOFF_PROOF_REF:handoffProof};
  const proof=await r4.continueTransport({env,page,blocked,db,checkpoint:c,runtime,url});
  check(proof.step===step.key&&proof.stage===step.to,'LOCAL_TRANSPORT_STEP_INVALID');
  report.transport.push({...proof,verdict:'LOCAL_TECHNICAL_API_PG_PASS'});save();console.log('[PASS] TRANSITAIRE '+step.key+' / API / PostgreSQL / '+proof.stage);
 }
 const final=await r4.transportSnapshot({db,checkpoint:c,page,url,actorId:identity.id,hubProof,acceptedProof,handoffProof,completed:6});
 check(final.stage==='arrived'&&final.custody.length===4&&journal.length===7&&blocked.length===0,'LOCAL_FORWARDER_FINAL_RECONCILIATION');
 report.after=final;report.checkpoint={...c,stage:'arrived'};report.verdict='LOCAL_M06_FORWARDER_PASS';save();await runtime();await new Promise(r=>setTimeout(r,input.pause*1000));await page.screenshot({path:path.join(OUT,'10-after.png')});
 status('M06_FORWARDER','PASS','V44 + HTTP + API + PostgreSQL; arrived; 4 custody scans total; local technical only');console.log('M06_LOCAL_10_OF_14_PASS no_staging=true certification=false');
}
main().catch(async e=>{status(current,'FAIL',require('../m06-stage-checkpoint').actorDiagnostic(e,phase));await require('../m06-stage-checkpoint').holdFailure(browser,page,OUT,current);process.exitCode=1;}).finally(async()=>{if(ctx)await ctx.close().catch(()=>{});if(browser)await browser.close().catch(()=>{});await db.end().catch(()=>{});});
