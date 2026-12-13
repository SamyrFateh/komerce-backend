/** @komerce-arch-lite
 * @role g6-local-m06-departure-adapter
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Local pinned M06 actor gestures, ported from the V4 local runner with durable stage boundaries.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
let bootPhase='READ_INPUT',bootOut=null,bootDone=false;
function bootFailure(e){
 const message=String(e?.message||''),code=String(e?.code||'');
 const reason=/^[A-Z][A-Z0-9_-]{2,100}$/.test(message)?message:
  /^[A-Z0-9_]{2,64}$/.test(code)?code:
  ['TypeError','ReferenceError','SyntaxError','RangeError','TimeoutError'].includes(e?.name)?e.name:'UNCLASSIFIED';
 const frames=String(e?.stack||'').split('\n').flatMap(line=>{
  const m=line.match(/(?:departure\.cjs|m06-simulation-contract\.js|m06-stage-checkpoint\.js):(\d+):(\d+)/);
  return m?[m[0]]:[];
 }).slice(0,5);
 const diagnostic={phase:bootPhase,reason,frames};
 console.error('[DIAG DEPARTURE] '+JSON.stringify(diagnostic));
 if(bootOut){try{fs.writeFileSync(path.join(bootOut,'startup-failure.json'),JSON.stringify(diagnostic,null,2));}catch{}}
}
process.on('uncaughtException',e=>{bootFailure(e);process.exit(1);});
process.on('beforeExit',()=>{if(!bootDone&&!process.exitCode){bootFailure(Error('LOCAL_DEPARTURE_EVENT_LOOP_EMPTY'));process.exitCode=1;}});
console.log('[RUNNING] DEPARTURE_BOOT');
const input=JSON.parse(Buffer.from(fs.readFileSync(0,'utf8').trim(),'base64').toString('utf8'));
bootOut=input.out;
function boot(phase){bootPhase=phase;console.log('[DIAG DEPARTURE] '+phase);fs.writeFileSync(path.join(bootOut,'startup.json'),JSON.stringify({phase},null,2));}
boot('BIND_SCOPE');
if(input.product_ref!=='E2E-M06-DUO1-LOCAL'||input.supplier_id!==input.buyerProof.fixture.supplier_id||input.sku_id!==input.buyerProof.fixture.sku_id||input.order_id!==input.buyerProof.order.id||input.reference!==input.buyerProof.order.reference||input.quantity!==3||input.total!==75||input.currency!=='AED'||!/^[a-f0-9-]{36}$/i.test(input.order_id)||!/^[a-f0-9-]{36}$/i.test(input.po_id)||!/^[A-Z0-9-]{6,64}$/.test(input.reference))throw Error('QUALIFIED_M06_SCOPE_INVALID');
const root=input.root,rawRequire=createRequire(path.join(root,'package.json'));
const simulation=require('../m06-simulation-contract'),simulationScope=simulation.assertScope(input.simulationScope);
const scopeSource=s=>s.replace(/o\.simulation_scope\s*=\s*'G6-BUYER'/g,simulation.scopeSql(simulationScope)).replace(/\.simulation_scope\s*===\s*'G6-BUYER'/g,'.simulation_scope==='+JSON.stringify(simulationScope)).replace(/\.simulation_scope\s*!==\s*'G6-BUYER'/g,'.simulation_scope!=='+JSON.stringify(simulationScope)).replace(/state\.product_ref!=='KPR-000255'/g,"state.product_ref!=="+JSON.stringify(input.product_ref)).replace(/state\.procure_on_order!==true/g,'state.procure_on_order!==false').replace('SELECT seller_label,quantity,amount::text AS amount,currency,proof_ref','SELECT seller_supplier_id,seller_label,quantity,amount::text AS amount,currency,proof_ref');
function loadScoped(rel){const filename=path.join(root,rel);let s=scopeSource(fs.readFileSync(filename,'utf8'));s=s.replaceAll('state.product_ref!==input.product_ref',"state.product_ref!=="+JSON.stringify(input.product_ref));const mod={exports:{}};new Function('require','module','exports','__dirname','__filename',s)(createRequire(filename),mod,mod.exports,path.dirname(filename),filename);return mod.exports;}
function qualifiedReceiptFacts(r){return r.po_id===input.po_id&&r.order_id===input.order_id&&r.reference===input.reference&&r.market==='KM'&&r.simulation_scope===simulationScope&&r.payment_status==='paid'&&r.trigger_mode==='manual'&&r.product_ref===input.product_ref&&r.product_sku_id===input.sku_id&&r.procure_on_order===false&&r.fulfillment_source==='IMPORT'&&Number(r.order_quantity)===3&&Number(r.confirmed_quantity)===3&&Number(r.commitment_count)===1&&Number(r.commitment_amount)===75&&r.commitment_currency==='AED'&&r.executions.length===1&&r.executions[0].seller_supplier_id===input.supplier_id&&Number(r.executions[0].quantity)===3&&Number(r.executions[0].amount)===75&&r.executions[0].currency==='AED'&&r.executions[0].proof_ref===simulation.purchaseProof(simulationScope,input.po_id,input.reference)&&Number(r.external_payment_rows)===0&&Number(r.settlement_rows)===0&&Number(r.local_stock_allocations_count)===0;}
function qualifiedReceiptPlan(r,proof){if(!qualifiedReceiptFacts(r)||r.po_status!=='confirmed'||Number(r.payment_authorization_count)!==1||Number(r.payment_authorization_amount)!==75||r.payment_authorization_currency!=='AED'||Number(r.received_quantity)!==0||Number(r.purchase_allocations_count)!==0||Number(r.receive_placements_count)!==0||typeof proof!=='string'||proof.length<6)throw Error('M06_QUALIFIED_RECEIPT_PLAN_DRIFT');return Object.freeze({purchase_order_id:r.po_id,order_id:r.order_id,product_sku_id:r.product_sku_id,quantity:3,currency:'AED',confirmed_total:75,execution_count:1,distinct_sellers:1,proof_ref:proof,source:'OPERATOR_SUPPLIED_PHYSICAL_RECEIPT'});}
const req=id=>id==='./scripts/recette/canonical/m06-receipt-plan'?{buildM06ReceiptPlan:qualifiedReceiptPlan}:id==='./scripts/recette/canonical/m06-combox-plan'?loadScoped('scripts/recette/canonical/m06-combox-plan.js'):id==='./scripts/recette/v44-r4-m01-checkpoint'?loadScoped('scripts/recette/v44-r4-m01-checkpoint.js'):rawRequire(id);
boot('LOAD_DEPENDENCIES');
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
const save=()=>fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify({...report,verdict:report.verdict?.startsWith('G6_')?'LOCAL_HUB_DEPARTURE_ONLY':report.verdict,environment:'LOCAL_TECHNICAL_ONLY',certified:false},null,2));
const src=name=>scopeSource(fs.readFileSync(path.join(root,'scripts/recette',name),'utf8'));
function section(s,start,end){const a=s.indexOf(start),b=s.indexOf(end,a+start.length);check(a>=0&&b>a,'CANONICAL_SOURCE_ANCHOR_MISSING '+start);return s.slice(a,b);}
function extract(s,start,end,bindings){return new Function(...Object.keys(bindings),section(s,start,end)+'\nreturn '+start.match(/function\s+(\w+)/)[1]+';')(...Object.values(bindings));}
const gestures={check,humanGoto,humanClick,humanFill,humanSelect,humanCheck};
boot('LOAD_CANONICAL_SOURCES');
const receiptState=extract(src('g6-m06-receiving-chromium.js'),'async function readState(','async function readPhysical(',{db,PO,ID,REF});
const m06src=src('g6-m06-direct-combox-chromium.js');
const m06State=boxRef=>extract(m06src,'async function readState(','async function openBoxes(',{db,PO,ID,REF,BOXREF:boxRef})();
const shared=src('g6-hub-kombox-direct-chromium.js');
const initialRef='G6-KOMBOX-'+REF;
const marker=path.join(path.dirname(OUT),'m06-local-departure-'+REF+'.write-journal.json');
let journal=[];
function journalWrite(key){journal.push({key,time:new Date().toISOString(),evidence:OUT});fs.writeFileSync(marker,JSON.stringify(journal,null,2),{flag:journal.length===1?'wx':'w'});}
async function runtime(){const v=await (await fetch(BASE+'/health/version',{redirect:'error'})).json();check(v.commit===input.sha&&v.flags?.stripe_mode==='test','RUNTIME_SHA_DRIFT');
 const r=await fetch(BASE+'/health',{redirect:'error'});let d=r.ok?await r.json():null;
 if(!d?.target?.db_fingerprint){const a=await fetch(BASE+'/api/health',{redirect:'error'});d=a.ok?await a.json():null;}
 check(d?.target?.db_fingerprint===input.fingerprint&&d.target.identity?.komerce_env==='test'&&!d.target.identity?.railway_environment,'LOCAL_RUNTIME_DRIFT');
}
async function gesture(actor,key,endpoint,button,validate){
 check(!armed&&(endpoint.startsWith(API+'/')||endpoint.startsWith('/api/admin/workspaces/shipping-customs/market/KM/international/'))&&!endpoint.includes('?'),'LOCAL_GESTURE_SCOPE');await runtime();
 await button.waitFor({state:'visible',timeout:20000});check(await button.isEnabled(),'LOCAL_UI_DISABLED_'+key);
 console.log('[RUNNING] M06_SHIPMENT_HANDOVER / '+key);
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
function hubControls(){
 const native=section(shared,'async function nativeHub(','async function nativeKombox(').replace("require('./v44-r1-browser-controls')","req('./scripts/recette/v44-r1-browser-controls')");
 const bindings={...gestures,req,BASE,MK};
 return new Function(...Object.keys(bindings),native+'\nreturn {nativeHub,dossier,manualScan,nativePack,nativeDossier};')(...Object.values(bindings));
}
function departureFactory(box,parcel,allocation){
 const s=src('g6-hub-shipment-chromium.js');
 const state=section(s,'async function readback(','async function openDetails(');
 const link=section(s,'function checkShipment(','async function openTransport(');
 let native=section(s,'async function nativeDeparture(','async function main(');
 function replaceNative(from,to){check(native.split(from).length===2,'LOCAL_DEPARTURE_CANONICAL_ANCHOR_DRIFT');native=native.replace(from,()=>to);}
 replaceNative("check(boxes.length===1&&!boxes[0].shipment_ref&&boxes[0].contents?.length>=1", "check(boxes.length===1&&(retained?boxes[0].shipment_ref===retained.shipment_ref:!boxes[0].shipment_ref)&&boxes[0].contents?.length>=1");
 replaceNative("  await nativeDossier(frame,page,'ship:'+group);".trimStart(),"let shipmentId; if(retained){shipmentId=retained.shipment_id;checkShipment(before,shipmentId,'hub_ready');checkLink(before,BOX,placementIds);}else{\n await nativeDossier(frame,page,'ship:'+group);");
 replaceNative("const shipmentId=opened.shipments[0].id;","shipmentId=opened.shipments[0].id;");
 replaceNative("const linkedApi=await dossier(page);","}\n const linkedApi=await dossier(page);");
 replaceNative("await frame.locator('.dispatch-panel').first().getByText(BOXREF,{exact:true}).waitFor({state:'visible',timeout:20000});", "await frame.locator('[data-r1-aux]').waitFor({state:'attached',timeout:20000});\n await attestOverlay(page);\n console.log('[VERT] projection Hub vivante ; retour atelier KOMBOX');");
 replaceNative("await nativeDossier(frame,page,'pack:all');",`await nativeDossier(frame,page,'pack:all');
 const title=frame.getByRole('heading',{name:'Atelier multi-KOMBOX',exact:true});
 try{await title.waitFor({state:'visible',timeout:5000});}catch(e){
  await humanClick(page,frame.getByRole('navigation',{name:'Dossiers ouverts'}).getByRole('button',{name:'Tableau',exact:true}));
  const tile=frame.locator('#app [data-do="open"][data-id="pack:all"]');
  await tile.waitFor({state:'visible',timeout:15000});check(await tile.count()===1,'LOCAL_DEPARTURE_PACK_TILE_SCOPE');
  await humanClick(page,tile);await title.waitFor({state:'visible',timeout:15000});
 }
 const filter=frame.locator('#packFilter');await filter.waitFor({state:'visible',timeout:10000});
 if(await filter.inputValue()!=='ALL')await humanSelect(page,filter,'ALL');
 const verify=frame.locator('[data-do="verify-box"][data-id='+JSON.stringify(BOXREF)+']');
 await verify.waitFor({state:'attached',timeout:10000});check(await verify.count()===1,'LOCAL_DEPARTURE_VERIFY_SCOPE');
 const others=frame.locator('details.other-boxes').filter({has:verify});
 if(await others.count()===1&&!await others.evaluate(e=>e.open))await humanClick(page,others.locator('summary').first());
 check(await verify.isVisible(),'LOCAL_DEPARTURE_VERIFY_HIDDEN');`);
 const attestOverlay=async page=>{
  for(const [asset,expected] of [['/dashboards/v43/hub/v42-adapter.js',input.komBoxOverlay],['/dashboards/v44/bridge/hub.js',input.qrOverlay]]){
   if(!expected)continue;
   const response=await page.request.get(BASE+asset,{headers:{'cache-control':'no-cache'},maxRedirects:0});
   check(response.ok()&&require('node:crypto').createHash('sha256').update(await response.body()).digest('hex')===expected,'LOCAL_DEPARTURE_OVERLAY_HTTP_DRIFT');
  }
 };
 const {checkM06UnitScanCustody,checkM06UnitScanLineage}=req('./scripts/recette/canonical/m06-unit-scan-custody');
 const controls=hubControls();
 const localRequire=name=>{if(name==='./g6-hub-kombox-direct-chromium')return controls;if(name==='../../services/hub-combox-destination-guard')return {effectiveRail};throw Error('LOCAL_UNEXPECTED_REQUIRE '+name);};
 const bindings={...gestures,db,ORDER:ID,PO,REF,MK,BOX:box.id,BOXREF:box.reference,PARCEL:parcel.id,ALLOCATION:allocation,SHIPMENT:input.departureResume?.shipment_ref||'G6-M06-EXP-'+REF,retained:input.departureResume,attestOverlay,API,M06:true,DIRECT:false,SC:{pos:[PO],allocations:[allocation],items:1,units:3},sameSet:(a,b)=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort()),placementIdsOf:s=>s.placement.map(x=>x.placement_id),checkM06UnitScanCustody,checkM06UnitScanLineage,require:localRequire,report,save,gesture,runtime};
 return new Function(...Object.keys(bindings),state+link+native+'\nreturn {readback,checkBase,checkLink,checkShipment,nativeDeparture};')(...Object.values(bindings));
}
function r4Factory(){
 const s=src('v44-r4-m01-checkpoint.js');
 const sharedR4=req('./scripts/recette/v44-r4-m01-checkpoint');
 const localRequire=name=>{if(name==='./canonical/actors/human-gestures')return gestures;throw Error('LOCAL_R4_REQUIRE '+name);};
 const exactHandoverPost=async({page,endpoint,button,body,blocked})=>{
  const key=endpoint.endsWith('/box-scan')?'scan-handover':'transition-handover';
  check(endpoint.startsWith(BASE+'/api/admin/workspaces/shipping-customs/market/KM/international/'),'LOCAL_R4_ENDPOINT');
  const json=await gesture({page,blocked},key,endpoint.slice(BASE.length),button,b=>require('node:util').isDeepStrictEqual(b,body));
  check(json.ok===true,'LOCAL_R4_RESPONSE_INVALID');
  return {status:report.events.at(-1).http,result:json.result};
 };
 const bindings={BASE,UUID,requireProof:check,require:localRequire,exactHandoverPost,qualifyPostgres:sharedR4.qualifyPostgres,qualifyApi:sharedR4.qualifyApi,goldenQuantity:req('./scripts/recette/v44-r1-browser-controls').goldenQuantity};
 return new Function(...Object.keys(bindings),section(s,'async function navigateNative(','// Reconcile the exact marked order')+section(s,'async function scanHandover(','async function openCarrier(')+'\nreturn {navigateNative,scanHandover,priorScan,transitionHandover,openProofPanel,qualifyPostgres,qualifyApi};')(...Object.values(bindings));
}
async function main(){
 boot('CONNECT_PG');
 await db.connect();const {rows:[t]}=await db.query("SELECT current_database() AS name, host(inet_server_addr()) AS host, inet_server_port() AS port, current_setting('transaction_read_only') AS ro");const fp=await computeDbFingerprint(db);
 require('../m06-stage-checkpoint').assertLocalDbIdentity(t,fp,input.fingerprint);await runtime();
 if(input.departureResume){
  const retained=input.departureResume,prior=JSON.parse(fs.readFileSync(path.join(retained.archived,'report.json'),'utf8'));
  check(require('node:crypto').createHash('sha256').update(fs.readFileSync(marker)).digest('hex')===retained.marker_sha256,'LOCAL_DEPARTURE_ATTACH_MARKER_DRIFT');
  journal=JSON.parse(fs.readFileSync(marker,'utf8'));Object.assign(report,prior);save();
  for(const k of ['open-shipment','attach-combox',...(retained.dispatched?['dispatch-box']:[])])fs.copyFileSync(path.join(retained.archived,k+'.png'),path.join(OUT,k+'.png'));
 }else check(!fs.existsSync(marker),'LOCAL_DEPARTURE_WRITE_JOURNAL_EXISTS_RECONCILE_BEFORE_RETRY');
 boot('READ_PACKED_EVIDENCE');
 const previous=path.join(path.dirname(OUT),'kombox');
 const prev=JSON.parse(fs.readFileSync(path.join(previous,'report.json'),'utf8')),pr=JSON.parse(fs.readFileSync(path.join(previous,'progress.json'),'utf8'));
 check(prev.reference===REF&&prev.environment==='LOCAL_TECHNICAL_ONLY'&&prev.certified===false&&prev.after?.state==='PACKED'&&prev.after?.quantity===3&&prev.after?.label_scan_count===3&&pr.steps.filter(x=>x.state==='PASS').length===8,'LOCAL_PACKED_EVIDENCE_INVALID');
 const box={id:prev.after.box_id,reference:prev.after.box_reference};check(UUID.test(box.id)&&/^[A-Za-z0-9_-]+$/.test(box.reference),'LOCAL_BOX_ID_INVALID');
 boot('VERIFY_PACKED_PG');
 const before=await m06State(box.reference);const allocation=before.allocation_id;
 const retainedDispatched=input.departureResume?.dispatched===true,expectedBoxState=retainedDispatched?'DISPATCHED':'PACKED';
 check(before.po_status==='hub_received'&&before.order_id===ID&&before.reference===REF&&before.market==='KM'&&before.payment_status==='paid'&&before.receipt_state==='SUPERSEDED'&&Number(before.received_quantity)===3&&Number(before.payment_authorization_count)===1&&Number(before.external_payment_rows)===0&&Number(before.settlement_rows)===0&&Number(before.local_stock_allocations_count)===0&&before.direct.length===3&&before.direct.every(x=>x.box_id===box.id&&x.state===expectedBoxState&&Number(x.quantity)===1&&x.evidence_method==='SCAN')&&before.scans.length===3&&new Set(before.scans.map(x=>x.label_id)).size===3&&before.scans.every(x=>x.box_unit_id===box.id),'LOCAL_PACKED_PG_DRIFT');
 const parcels=(await db.query("SELECT id FROM parcels WHERE order_id=$1 AND status='preparation' AND cancelled_at IS NULL",[ID])).rows;check(parcels.length===1,'LOCAL_PARCEL_NOT_UNIQUE');const parcel=parcels[0];
 boot('BIND_DEPARTURE_CONTROLS');
 const dep=departureFactory(box,parcel,allocation),s=await dep.readback(),placementIds=s.placement.map(x=>x.placement_id);
 dep.checkBase(s);dep.checkLink(s,box.id,placementIds);
 check(s.box[0].state===expectedBoxState&&s.parcelEvents.length===0&&s.parcelItems.every(x=>Number(x.qty_shipped)===0),'LOCAL_DEPARTURE_ALREADY_STARTED');
 if(input.departureResume){
  const r=input.departureResume;
  check(box.id===r.box_id&&box.reference===r.box_ref,'LOCAL_DEPARTURE_ATTACHED_BOX_DRIFT');
  dep.checkShipment(s,r.shipment_id,'hub_ready');
  check(s.shipments[0].hub_draft===true&&!s.shipments[0].forwarder_name&&!s.shipments[0].transport_mode&&s.shipmentEvents.length===2&&s.shipmentEvents.some(e=>e.event_type==='opened'&&e.actor_id&&e.payload?.hub_units?.length===0)&&s.shipmentEvents.some(e=>e.event_type==='box_attached'&&e.actor_id&&e.payload?.unit_id===box.id)&&s.custody.filter(e=>e.event_type==='STATE_TRANSITION'&&e.from_state==='PACKED'&&e.to_state==='DISPATCHED'&&e.actor_id).length===(retainedDispatched?1:0),'LOCAL_DEPARTURE_ATTACHED_PG_DRIFT');
  const scans=await db.query('SELECT count(*)::int AS n FROM hub_box_custody_scans WHERE shipment_id=$1',[r.shipment_id]);
  check(scans.rows[0].n===0,'LOCAL_DEPARTURE_ATTACHED_CUSTODY_DRIFT');
  console.log('[VERT] REPRISE EXPEDITION '+r.shipment_ref+' ; rattachement rapproche, aucun POST rejoue');
 }else check(s.shipments.length===0&&s.shipmentLinks.length===0,'LOCAL_DEPARTURE_ALREADY_STARTED');
 boot('BIND_R4_CONTROLS');
 const r4=r4Factory();
 for(const id of ['BUYER','RELAY_CASH','HUB_PO','HUB_COMMITMENT','M06_MANUAL_PURCHASE','M06_PAYMENT_AUTHORIZATION','M06_RECEIVING','M06_DIRECT_COMBOX'])status(id,'PASS','existing PostgreSQL checkpoint');
 boot('BEGIN_SHIPMENT_HANDOVER');
 status('M06_SHIPMENT_HANDOVER','RUNNING','V44 Hub departure and R4 handover');
 browser=await chromium.launch({executablePath:input.chrome,headless:false,slowMo:input.slow,args:['--no-proxy-server','--disable-background-networking']});
 const actor=await session();
 if(retainedDispatched){
  const dossier=await hubControls().dossier(page);
  check(dossier.boxes.filter(b=>b.unit_id===box.id&&b.reference===box.reference&&b.shipment_ref===input.departureResume.shipment_ref&&b.shipment_stage==='hub_ready'&&b.state==='DISPATCHED').length===1,'LOCAL_DEPARTURE_RESUME_DISPATCH_API_DRIFT');
  console.log('[VERT] REPRISE DISPATCH : ACK HTTP, API et PostgreSQL rapproches ; aucun POST rejoue');
 }else await dep.nativeDeparture(actor,s,placementIds);
 check(report.api_readback?.stage==='hub_ready'&&report.api_readback?.state==='DISPATCHED'&&UUID.test(report.shipment_id),'LOCAL_DEPARTURE_PROOF_INVALID');
 // The canonical helper has a staging-shaped report; keep local evidence explicitly non-certifying.
 report.verdict='LOCAL_HUB_DEPARTURE_ONLY';save();console.log('[PASS] HUB departure: DISPATCHED / hub_ready');
 const c={scenario_id:'M06',quantity:3,order_id:ID,order_reference:REF,po_id:PO,parcel_id:parcel.id,allocation_id:allocation,box_id:box.id,box_ref:box.reference,shipment_id:report.shipment_id,shipment_ref:report.api_readback.shipment_ref,stage:'hub_ready',box_state:'DISPATCHED'};
 const rail=(await db.query('SELECT requested_transport_rail FROM order_items WHERE order_id=$1',[ID])).rows;check(rail.length===1,'LOCAL_RAIL_SCOPE');
 const transport_mode={SEA_STANDARD:'sea',AIR_EXPRESS:'air'}[req('./services/transport-pricing').resolveOrderItemTransportRail(rail[0].requested_transport_rail||null)];check(!!transport_mode,'LOCAL_RAIL_UNSUPPORTED');
 await r4.qualifyPostgres(db,c,null,transport_mode);
 const url='/api/admin/workspaces/shipping-customs/market/KM/international/'+encodeURIComponent(c.shipment_ref);
 let response=await page.request.get(url,{maxRedirects:0});check(response.status()===200,'LOCAL_R4_API');r4.qualifyApi(await response.json(),c,null);
 const entry=new URL('/admin',BASE);entry.hash=new URLSearchParams({shippingMarket:'KM',shipment:c.shipment_ref}).toString();
 boot('R4_ASSET_PREFLIGHT');
 for(const asset of ['/dashboards/v43/shipping/shipping-adapter.js','/dashboards/v43/shipping/shipping-writer.js','/dashboards/v43/shipping/shipping-boot.js','/dashboards/v44/bridge/transport.js','/dashboards/v44/bridge/logistics-presentation.js','/dashboards/canonical/js/international-journey-panel.js']){
  const res=await page.request.get(BASE+asset,{maxRedirects:0,headers:{'cache-control':'no-cache'}});
  console.log('[DIAG R4 ASSET] '+res.status()+' '+asset);
  check(res.ok(),'LOCAL_R4_ASSET_HTTP_'+res.status());
 }
 boot('R4_PROOF_PANEL');
 await r4.navigateNative(page,entry.href,'LOCAL_R4_NATIVE_TRANSPORT_UNAVAILABLE');await r4.openProofPanel(page);
 const form=page.locator('[data-wform="boxScan"]');await form.waitFor({timeout:25000});check(await form.locator('[name="reference"]').inputValue()===c.shipment_ref&&await form.locator('[name="event_type"]').inputValue()==='HUB_HANDOVER','LOCAL_R4_SCOPE');
 await page.locator('[data-carrier-box='+JSON.stringify(c.box_ref)+']').waitFor({timeout:25000});
 const scan=await r4.scanHandover({page,form,db,checkpoint:c,url,runtime,blocked,proofRef:'SIM-LOCAL-M06-'+REF+'-HUB-HANDOVER'});report.scan=scan;save();console.log('[PASS] R4 HUB_HANDOVER scan / API / PostgreSQL');
 const handoff=await r4.transitionHandover({page,db,checkpoint:c,url,runtime,blocked,scan,body:{to_stage:'handed_over',forwarder_name:'SIMULATED-LOCAL-TRANSITAIRE-'+REF,transport_mode,proof_ref:'SIM-LOCAL-M06-'+REF+'-HANDOFF'}});
 await r4.qualifyPostgres(db,{...c,stage:'handed_over'},scan,transport_mode);check(blocked.length===0&&journal.length===5,'LOCAL_DEPARTURE_FINAL_RECONCILIATION');
 report.handoff=handoff;report.checkpoint={...c,stage:'handed_over'};report.verdict='LOCAL_M06_SHIPMENT_HANDOVER_PASS';report.certified=false;save();await runtime();await new Promise(r=>setTimeout(r,input.pause*1000));await page.screenshot({path:path.join(OUT,'09-after.png')});
 status('M06_SHIPMENT_HANDOVER','PASS','V44 + R4 + API + PostgreSQL; handed_over; 3 units shipped; local technical only');console.log('M06_LOCAL_9_OF_14_PASS no_staging=true certification=false');
}
main().then(()=>{bootDone=true;}).catch(async e=>{bootDone=true;bootFailure(e);status(current,'FAIL',require('../m06-stage-checkpoint').safeFailure(e));await require('../m06-stage-checkpoint').holdFailure(browser,page,OUT,current);process.exitCode=1;}).finally(async()=>{if(ctx)await ctx.close().catch(()=>{});if(browser)await browser.close().catch(()=>{});await db.end().catch(()=>{});});
