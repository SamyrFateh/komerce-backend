/** @komerce-arch-lite
 * @role g6-local-m06-customs-adapter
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
const {humanGoto,humanClick,humanFill,humanSelect,humanCheck}=req('./scripts/recette/canonical/actors/human-gestures');
const BASE='http://127.0.0.1:3917',ID=input.order_id,PO=input.po_id,REF=input.reference,MK={code:'KM'};
const API='/api/admin/workspaces/operations/market/KM',OUT=input.out,UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const check=(ok,code)=>{if(!ok)throw Error(code)};
const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:input.pg,ssl:false,connectionTimeoutMillis:5000,options:'-c default_transaction_read_only=on'});
let browser,ctx,page,current='LOCAL_PREFLIGHT',armed=null,auth=true,blocked=[];
const progress={scenario:'M06',reference:REF,environment:'LOCAL_TECHNICAL_ONLY',certified:false,steps:[],checkpoints:[]};
const saveProgress=()=>fs.writeFileSync(path.join(OUT,'progress.json'),JSON.stringify(progress,null,2));
function status(id,state,reason){current=id;progress.steps.push({id,state,reason,time:new Date().toISOString()});saveProgress();require('../m06-stage-checkpoint').onStatus(input,id,state,progress);if(!/^(?:existing PostgreSQL checkpoint|prior local checkpoint)/.test(reason||''))console.log(`[${state}] ${id} ${reason||''}`);}
const report={events:[],environment:'LOCAL_TECHNICAL_ONLY',certified:false,external_payment_executed:false,reference:REF};
const save=()=>fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify({...report,environment:'LOCAL_TECHNICAL_ONLY',certified:false},null,2));
const src=name=>scopeSource(fs.readFileSync(path.join(root,'scripts/recette',name),'utf8'));
function section(s,start,end){const a=s.indexOf(start),b=s.indexOf(end,a+start.length);check(a>=0&&b>a,'CANONICAL_SOURCE_ANCHOR_MISSING '+start);return s.slice(a,b);}
function extract(s,start,end,bindings){return new Function(...Object.keys(bindings),section(s,start,end)+'\nreturn '+start.match(/function\s+(\w+)/)[1]+';')(...Object.values(bindings));}
const gestures={check,humanGoto,humanClick,humanCheck,humanFill:async(p,f,v)=>{const tag=await f.evaluate(e=>e.tagName);if(tag==="SELECT")return humanSelect(p,f,String(v));if(await f.getAttribute("type")==="hidden"){check(await f.inputValue()===String(v),"LOCAL_CUSTOMS_PRESET_DRIFT");return;}return humanFill(p,f,String(v));},humanSelect:async(p,f,v)=>{if(await f.evaluate(e=>e.tagName)==="SELECT")return humanSelect(p,f,v);check(await f.inputValue()===v,"LOCAL_CUSTOMS_PRESET_DRIFT");}};

let leaseToken=null,leaseRole=null;
const leasePath="/api/admin/workspaces/shipping-customs/market/KM/international/"+input.shipment_binding.shipment_ref+"/task-lease";
async function readLease(){
 check(UUID.test(leaseToken||""),"LOCAL_CUSTOMS_LEASE_TOKEN");
 const r=await ctx.request.get(BASE+leasePath,{headers:{"X-Hub-Task-Session":leaseToken}});
 check(r.ok(),"LOCAL_CUSTOMS_LEASE_READ");return (await r.json()).lease;
}
async function verifyLease(){const l=await readLease();check(l?.mine===true&&Date.parse(l.expires_at)>Date.now(),"LOCAL_CUSTOMS_LEASE_NOT_OWNED");}
async function acquireLease(p){
 const panel=p.locator("[data-v44-international-lease][data-lease-resource="+JSON.stringify(input.shipment_binding.shipment_ref)+"]");
 await panel.waitFor({state:"visible",timeout:25000});check(await panel.count()===1,"LOCAL_CUSTOMS_LEASE_PANEL_AMBIGUOUS");
 for(let i=0;i<100&&!leaseToken;i++)await new Promise(r=>setTimeout(r,200));
 const l=await readLease();if(l?.mine!==true){
  check(!l||Date.parse(l.expires_at)<=Date.now(),"LOCAL_CUSTOMS_LEASE_OCCUPIED");
  const b=panel.locator("[data-lease-claim]");await humanClick(p,b,{timeout:20000});
 }
 for(let i=0;i<80;i++){const x=await readLease();if(x?.mine===true&&Date.parse(x.expires_at)>Date.now()){console.log("[VERT] Reservation douane "+input.shipment_binding.shipment_ref);return;}await new Promise(r=>setTimeout(r,250));}
 throw Error("LOCAL_CUSTOMS_LEASE_CLAIM_TIMEOUT");
}
async function cleanupLease(){
 if(!ctx||!leaseToken)return;
 const l=await readLease();if(l?.mine===true){const r=await ctx.request.post(BASE+leasePath,{headers:{"X-Hub-Task-Session":leaseToken},data:{operation:"release"}});check(r.ok(),"LOCAL_CUSTOMS_LEASE_RELEASE");}
 leaseToken=null;console.log("[VERT] Reservation douane liberee");
}
async function visibleUnique(loc,code){await loc.waitFor({state:"visible",timeout:25000});check(await loc.count()===1,code);return loc;}
async function reveal(loc){
 await loc.waitFor({state:"attached",timeout:25000});
 check(await loc.count()===1,"LOCAL_CUSTOMS_CONTROL_AMBIGUOUS");
 const details=loc.locator("xpath=ancestor::details");
 for(let i=0;i<await details.count();i++){const d=details.nth(i);if(!(await d.evaluate(e=>e.open)))await d.locator(":scope > summary").click();}
 await loc.waitFor({state:"visible",timeout:25000});
}
async function nativeCustoms(p,c,step){
 const row=p.locator("[data-v44-journey-ref="+JSON.stringify(c.shipment_ref)+"]");
 const stage=p.locator("[data-v44-stage="+JSON.stringify(step.from)+"]");
 const identity=p.locator(".v44-dossier-identity h3").filter({hasText:c.shipment_ref});
 if(step.role==="admin"){
  const market=p.locator("#market");
  await market.locator("option[value=KM]").waitFor({state:"attached",timeout:25000});
  if(await market.inputValue()!=="KM"){check(await market.isVisible(),"LOCAL_CUSTOMS_MARKET_HIDDEN");await humanSelect(p,market,"KM");}
  check(await market.inputValue()==="KM","LOCAL_CUSTOMS_MARKET_DRIFT");
  const filter=p.locator("[data-v44-customs-filter=arrived]");
  if(!(await filter.isVisible())){
   const nav=p.locator('[data-v44-shipping-entry="customs"]');
   await visibleUnique(nav,"LOCAL_CUSTOMS_NATIVE_NAV");if(await nav.getAttribute("aria-current")!=="page")await humanClick(p,nav);
  }
  await visibleUnique(filter,"LOCAL_CUSTOMS_FILTER");
  if(await filter.getAttribute("aria-pressed")!=="true")await humanClick(p,filter);
  await visibleUnique(row,"LOCAL_CUSTOMS_JOURNEY_AMBIGUOUS");
  if(await row.getAttribute("aria-current")!=="true")await humanClick(p,row);
  await visibleUnique(identity,"LOCAL_CUSTOMS_IDENTITY");check((await identity.innerText()).trim()===c.shipment_ref,"LOCAL_CUSTOMS_REFERENCE");
  await visibleUnique(stage,"LOCAL_CUSTOMS_STAGE");
  await acquireLease(p);
 }else{
  const form=p.locator("[data-wform=transition]");
  // The Hub entry already contains the exact shipment hash. Open the dossier only via native controls.
  const proof=p.getByRole("button",{name:"Manifestes & preuves",exact:true});
  if(!(await form.count())&&await proof.isVisible())await humanClick(p,proof);
  if(await row.isVisible()&&await row.getAttribute("aria-current")!=="true")await humanClick(p,row);
  await reveal(form);
  check(await form.locator("[name=reference]").inputValue()===c.shipment_ref,"LOCAL_HUB_CUSTOMS_REFERENCE");
  const control=form.locator("[name=to_stage]");
  if(await control.evaluate(e=>e.tagName)!=="SELECT")check(await control.inputValue()==="local_delivery","LOCAL_HUB_CUSTOMS_STAGE");
  const panel=p.locator("[data-v44-international-lease][data-lease-resource="+JSON.stringify(c.shipment_ref)+"]");
  if(await panel.isVisible())await acquireLease(p);
 }
 const form=p.locator("[data-wform="+JSON.stringify(step.kind)+"]");
 await reveal(form);
 check(await form.locator("[name=reference]").inputValue()===c.shipment_ref,"LOCAL_CUSTOMS_FORM_REFERENCE");
 const box=p.locator("[data-carrier-box="+JSON.stringify(c.box_ref)+"]");
 await box.waitFor({state:"attached",timeout:25000});check(await box.count()===1,"LOCAL_CUSTOMS_BOX_SCOPE");
 console.log("[VERT] Dossier natif "+c.shipment_ref+" / "+step.key);
}
function patchCustomsNavigation(code){
 const start=code.indexOf("async function continueCustoms(");
 check(start>=0,"LOCAL_CUSTOMS_CONTINUATION_ANCHOR");
 const a=code.indexOf("  if (step.role === 'admin') {",start),b=code.indexOf("  const form = page.locator(",a);
 check(a>start&&b>a,"LOCAL_CUSTOMS_NAV_SOURCE_DRIFT");
 return code.slice(0,a)+"  await nativeCustoms(page,checkpoint,step);\n"+code.slice(b);
}

const marker=path.join(path.dirname(OUT),'m06-local-customs-'+REF+'.write-journal.json');
let journal=[];
function journalWrite(key){journal.push({key,time:new Date().toISOString(),evidence:OUT});fs.writeFileSync(marker,JSON.stringify(journal,null,2),{flag:journal.length===1?'wx':'w'});}
async function runtime(){const v=await (await fetch(BASE+'/health/version',{redirect:'error'})).json();check(v.commit===input.sha&&v.flags?.stripe_mode==='test','RUNTIME_SHA_DRIFT');
 const r=await fetch(BASE+'/health',{redirect:'error'});let d=r.ok?await r.json():null;
 if(!d?.target?.db_fingerprint){const a=await fetch(BASE+'/api/health',{redirect:'error'});d=a.ok?await a.json():null;}
 check(d?.target?.db_fingerprint===input.fingerprint&&d.target.identity?.komerce_env==='test'&&!d.target.identity?.railway_environment,'LOCAL_RUNTIME_DRIFT');
}
async function gesture(actor,key,endpoint,button,validate){
 check(!armed&&(endpoint==='/api/admin/workspaces/shipping-customs/market/KM/customs/shipments'||(endpoint.startsWith('/api/admin/workspaces/shipping-customs/market/KM/international/'+input.shipment_binding.shipment_ref+'/')&&/\/(link-customs|customs-amount|transition)$/.test(endpoint)))&&!endpoint.includes('?'),'LOCAL_GESTURE_SCOPE');await runtime();
 if(key!=='customs-create'&&(leaseRole==='admin'||leaseToken))await verifyLease();await button.waitFor({state:'visible',timeout:20000});check(await button.isEnabled(),'LOCAL_UI_DISABLED_'+key);
 console.log('[RUNNING] M06_CUSTOMS / '+key);
 const ticket={key,endpoint,validate,count:0};armed=ticket;
 try{
  const pending=actor.page.waitForResponse(r=>r.url()===BASE+endpoint&&r.request().method()==='POST',{timeout:35000});
  await humanClick(actor.page,button,{timeout:15000});const response=await pending;const json=await response.json().catch(()=>({}));
  report.events.push({key,http:response.status(),code:json.code||null});save();await new Promise(r=>setTimeout(r,input.pause*1000));await actor.page.screenshot({path:path.join(OUT,key+'.png')});
  check(ticket.count===1&&blocked.length===0&&response.ok(),'LOCAL_HTTP_'+key+'_'+response.status()+'_'+(json.code||''));
  console.log('[PASS] HTTP '+response.status()+' / '+key);return json;
 }finally{armed=null;}
}
async function session(role){
 if(ctx){await cleanupLease();await ctx.close();}leaseRole=role;leaseToken=null;auth=true;blocked=[];armed=null;
 const account=input.actors[role];check(account?.email&&account?.password,'LOCAL_ACTOR_CREDENTIAL_MISSING');
 ctx=await browser.newContext({baseURL:BASE,serviceWorkers:'block',viewport:{width:1440,height:900}});
 await ctx.route('**/*',async route=>{
  const r=route.request(),u=new URL(r.url());if(u.origin!==BASE)return route.abort();
 if(u.pathname===leasePath&&!u.search){const token=r.headers()["x-hub-task-session"];if(r.method()==="GET"&&UUID.test(token||"")&&!leaseToken)leaseToken=token;if(r.method()==="POST"&&token===leaseToken&&UUID.test(token||"")){let b;try{b=r.postDataJSON()}catch{}if(b&&Object.keys(b).length===1&&["claim","renew","release"].includes(b.operation))return route.continue();}}
  if(['GET','HEAD','OPTIONS'].includes(r.method()))return route.continue();
  if(auth&&r.method()==='POST'&&u.pathname==='/api/auth/login'){auth=false;return route.continue();}
  if(armed&&armed.count===0&&r.method()==='POST'&&u.pathname===armed.endpoint&&!u.search){let b;try{b=r.postDataJSON()}catch{}if((armed.key==='customs-create'||(leaseRole!=='admin'&&!leaseToken)||r.headers()['x-hub-task-session']===leaseToken)&&armed.validate(b,r)){try{journalWrite(armed.key);}catch(e){blocked.push({path:u.pathname,reason:'journal'});return route.abort();}armed.count++;return route.continue();}}
  blocked.push({method:r.method(),path:u.pathname});return route.abort();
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
 const me=await page.request.get('/api/auth/me');const identity=await me.json();check(me.ok()&&identity.role===role&&identity.email===account.email,'LOCAL_ACTOR_MISMATCH');return {page,ctx,blocked};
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
  check(json.ok===true,'LOCAL_R4_RESPONSE_INVALID');if(activeKey==='customs-create'){check(report.events.at(-1).http===201&&isCustomsReference(json.result?.shipment?.reference),'LOCAL_CUSTOMS_GENERATED_REFERENCE_INVALID');bindCustomsReference(json.result.shipment.reference);report.customs_reference=actualCustomsReference;save();}return {status:report.events.at(-1).http,result:json.result};
 };
 const bindings={nativeCustoms,readCustomsReference:()=>actualCustomsReference,bindCustomsReference,isCustomsReference,chooseExistingReference:require('../m06-stage-checkpoint').chooseExistingReference,BASE,UUID,REF:/^[A-Za-z0-9_-]{1,96}$/,REFERENCE:REF,requireProof:check,require:localRequire,exactHandoverPost,qualifyPostgres:sharedR4.qualifyPostgres,qualifyApi:sharedR4.qualifyApi,goldenQuantity:req('./scripts/recette/v44-r1-browser-controls').goldenQuantity,isDeepStrictEqual};
 const transport=section(s,'const TRANSPORT_STEPS =','const customsReference =').replaceAll('SIM-STAGING-','SIM-LOCAL-').replace("step && env.GITHUB_EVENT_NAME === 'issues'","step && env.LOCAL_TECHNICAL_ONLY === true");
 const customs=patchCustomsNavigation(adaptCustomsR4(section(s,'const customsReference =','async function main(').replaceAll('SIM-STAGING-','SIM-LOCAL-').replace("step && env.GITHUB_EVENT_NAME === 'issues'","step && env.LOCAL_TECHNICAL_ONLY === true")));
 const f=new Function(...Object.keys(bindings),section(s,'async function navigateNative(','// Reconcile the exact marked order')+section(s,'async function scanHandover(','async function transitionHandover(')+section(s,'async function openProofPanel(','const TRANSPORT_STEPS =')+transport+customs+'\nreturn {navigateNative,priorScan,continueCustoms,CUSTOMS_STEPS,customsSnapshot};')(...Object.values(bindings));
 return {...f,setKey:key=>{activeKey=key;}};
}
async function main(){
 await db.connect();const {rows:[t]}=await db.query("SELECT current_database() AS name, host(inet_server_addr()) AS host, inet_server_port() AS port, current_setting('transaction_read_only') AS ro");const fp=await computeDbFingerprint(db);
 require('../m06-stage-checkpoint').assertLocalDbIdentity(t,fp,input.fingerprint);await runtime();
 check(!fs.existsSync(marker),'LOCAL_CUSTOMS_WRITE_JOURNAL_EXISTS_RECONCILE_BEFORE_RETRY');
 const previous=path.join(path.dirname(OUT),'forwarder');
 const prev=JSON.parse(fs.readFileSync(path.join(previous,'report.json'),'utf8')),pr=JSON.parse(fs.readFileSync(path.join(previous,'progress.json'),'utf8'));
 const c=prev.checkpoint;
 require('../m06-stage-checkpoint').assertShipmentBinding(c,input.shipment_binding);
 check(prev.reference===REF&&prev.environment==='LOCAL_TECHNICAL_ONLY'&&prev.certified===false&&prev.verdict==='LOCAL_M06_FORWARDER_PASS'&&pr.steps.filter(x=>x.state==='PASS').length===10&&c?.scenario_id==='M06'&&c.quantity===3&&c.order_id===ID&&c.po_id===PO&&c.order_reference===REF&&c.stage==='arrived'&&c.box_state==='DISPATCHED'&&c.shipment_ref===input.shipment_binding.shipment_ref&&[c.parcel_id,c.allocation_id,c.box_id,c.shipment_id].every(x=>UUID.test(x))&&prev.transport?.length===6&&prev.after?.custody?.length===4,'LOCAL_FORWARDER_EVIDENCE_INVALID');
 const finances=(await db.query(`SELECT (SELECT count(*)::int FROM purchase_order_authorizations WHERE purchase_order_id=$1 AND authorization_type='supplier_payment') AS authorizations,(SELECT count(*)::int FROM supplier_execution_payments WHERE purchase_order_id=$1) AS external_payments,(SELECT count(*)::int FROM local_stock_allocations WHERE order_id=$2) AS local_allocations`,[PO,ID])).rows[0];
 check(finances.authorizations===1&&finances.external_payments===0&&finances.local_allocations===0,'LOCAL_FINANCE_DRIFT');
 const r4=r4Factory(),hubProof='SIM-LOCAL-M06-'+REF+'-HUB-HANDOVER',handoffProof='SIM-LOCAL-M06-'+REF+'-HANDOFF',acceptedProof='SIM-LOCAL-M06-'+REF+'-CARRIER-ACCEPTED';
 check(prev.hubProof===hubProof&&prev.handoffProof===handoffProof&&prev.acceptedProof===acceptedProof,'LOCAL_FORWARDER_PROOF_DRIFT');
 const date=new Date().toISOString().slice(0,10),env={LOCAL_TECHNICAL_ONLY:true,G6_V44_R4_SCAN_PROOF_REF:hubProof,G6_V44_R4_ACCEPTED_PROOF_REF:acceptedProof,G6_V44_R4_HANDOFF_PROOF_REF:handoffProof,G6_V44_R4_CUSTOMS_DATE:date};
 const url='/api/admin/workspaces/shipping-customs/market/KM/international/'+encodeURIComponent(c.shipment_ref);
 browser=await chromium.launch({executablePath:input.chrome,headless:false,slowMo:input.slow,args:['--no-proxy-server','--disable-background-networking']});
 let role='admin',actor=await session(role);
 // The V44 bridge canonicalizes the admin landing URL to the pilot index.
 // Pin that exact entry; no dependency on the pilot dashboard data rendering.
 const adminEntry=BASE+'/admin#page=pilot&market=ALL&period=30';
 console.log('[RUNNING] DOUANE admin navigation');
 await r4.navigateNative(page,adminEntry,'LOCAL_R4_NATIVE_CUSTOMS_UNAVAILABLE');
 console.log('[PASS] DOUANE admin V44 navigation');
 let me=await page.request.get('/api/auth/me'),identity=await me.json();check(me.ok()&&UUID.test(identity.id),'LOCAL_ADMIN_IDENTITY_INVALID');
 console.log('[RUNNING] DOUANE preflight API / PostgreSQL');
 const initial=await r4.customsSnapshot({db,checkpoint:c,page,url,env,actor:identity,completed:0,date});check(initial.physical.stage==='arrived'&&initial.record===null,'LOCAL_CUSTOMS_PRECONDITION');
 console.log('[PASS] DOUANE preflight API / PostgreSQL');
 for(const id of ['BUYER','RELAY_CASH','HUB_PO','HUB_COMMITMENT','M06_MANUAL_PURCHASE','M06_PAYMENT_AUTHORIZATION','M06_RECEIVING','M06_DIRECT_COMBOX','M06_SHIPMENT_HANDOVER','M06_FORWARDER'])status(id,'PASS','existing PostgreSQL checkpoint');
 if(input.customsResume){
  // The initial snapshot independently verifies the full transport event chain, arrival and no customs link or payment.
  fs.writeFileSync(path.join(OUT,'reconciliation.json'),JSON.stringify({intent_id:input.customsResume.intent_id,progress_sha256:input.customsResume.progress_sha256,report_sha256:input.customsResume.report_sha256,shipment_id:c.shipment_id,stage:'arrived',customs_link:null,independent_pg_readback:true},null,2),{flag:'wx'});
  console.log('[VERT] DOUANE : intention sans écriture métier précédente conservée');
 }
 status('M06_CUSTOMS','RUNNING','V44 customs and local delivery');report.checkpoint=c;report.hubProof=hubProof;report.handoffProof=handoffProof;report.acceptedProof=acceptedProof;report.customsDate=date;report.customs=[];save();
 for(const step of r4.CUSTOMS_STEPS){
  if(role!==step.role){check(blocked.length===0,'LOCAL_UNEXPECTED_ADMIN_WRITE');role=step.role;actor=await session(role);const entry=new URL('/admin',BASE);entry.hash=new URLSearchParams({shippingMarket:'KM',shipment:c.shipment_ref}).toString();await r4.navigateNative(page,entry.href,'LOCAL_R4_NATIVE_HUB_UNAVAILABLE');}
  r4.setKey(step.key);console.log('[RUNNING] DOUANE '+step.key);
  const proof=await r4.continueCustoms({env:{...env,G6_V44_R4_MODE:step.key},page,blocked,db,checkpoint:c,runtime,url});
  check(proof.step===step.key&&proof.stage===step.to,'LOCAL_CUSTOMS_STEP_INVALID');
  if(step.verb==='create'){check(proof.customs?.reference===actualCustomsReference,'LOCAL_CUSTOMS_GENERATED_PROOF_DRIFT');report.customs_reference=actualCustomsReference;}
  report.customs.push({...proof,verdict:'LOCAL_TECHNICAL_API_PG_PASS'});save();console.log('[PASS] DOUANE '+step.key+' / API / PostgreSQL / '+proof.stage);
 }
 me=await page.request.get('/api/auth/me');identity=await me.json();check(me.ok()&&identity.role==='agent_hub','LOCAL_HUB_IDENTITY_INVALID');
 const final=await r4.customsSnapshot({db,checkpoint:c,page,url,env,actor:identity,completed:5,date});
 check(final.physical.stage==='local_delivery'&&final.physical.custody.length===4&&final.record?.status==='declared'&&Number(final.record.customs_paid_kmf)===0&&journal.length===5&&blocked.length===0,'LOCAL_CUSTOMS_FINAL_RECONCILIATION');
 report.after=final;report.checkpoint={...c,stage:'local_delivery'};report.verdict='LOCAL_M06_CUSTOMS_PASS';save();await runtime();await new Promise(r=>setTimeout(r,input.pause*1000));await page.screenshot({path:path.join(OUT,'11-after.png')});
 status('M06_CUSTOMS','PASS','V44 + HTTP + API + PostgreSQL; local_delivery; customs declared; local technical only');console.log('M06_LOCAL_11_OF_14_PASS no_staging=true certification=false');
}
main().catch(async e=>{console.error('[DIAG] '+String(e.stack||e).split('\n').slice(0,8).join('\n'));status(current,'FAIL',require('../m06-stage-checkpoint').safeFailure(e));await require('../m06-stage-checkpoint').holdFailure(browser,page,OUT,current);process.exitCode=1;}).finally(async()=>{try{await cleanupLease();}catch(e){console.error('[ROUGE] '+e.message);process.exitCode=1;}if(ctx)await ctx.close().catch(()=>{});if(browser)await browser.close().catch(()=>{});await db.end().catch(()=>{});});
