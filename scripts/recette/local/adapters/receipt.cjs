/** @komerce-arch-lite
 * @role g6-local-m06-receipt-adapter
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
const {buildM06ReceiptPlan}=req('./scripts/recette/canonical/m06-receipt-plan');
const BASE='http://127.0.0.1:3917',ID=input.order_id,PO=input.po_id,REF=input.reference,MK={code:'KM'};
const reference='SUPPLIER_PACKAGE-'+PO,check=(ok,code)=>{if(!ok)throw Error(code)},sleep=ms=>new Promise(r=>setTimeout(r,ms));
const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:input.pg,ssl:false,connectionTimeoutMillis:5000,options:'-c default_transaction_read_only=on'});
let browser,ctx,page,current='LOCAL_PREFLIGHT';
const progress={scenario:'M06',reference:REF,environment:'LOCAL_TECHNICAL_ONLY',certified:false,steps:[]};
function status(id,state,reason){current=id;progress.steps.push({id,state,reason:reason||null,time:new Date().toISOString()});fs.writeFileSync(path.join(input.out,'progress.json'),JSON.stringify(progress,null,2));require('../m06-stage-checkpoint').onStatus(input,id,state,progress);if(!/^(?:existing PostgreSQL checkpoint|prior local checkpoint)/.test(reason||''))console.log((state==='PASS'?'[PASS]':state==='FAIL'?'[FAIL]':'[RUNNING]')+' '+id+(reason?' '+reason:''));}
function extract(source,start,end,bindings){const a=source.indexOf(start),b=source.indexOf(end,a+start.length);check(a>=0&&b>a,'CANONICAL_SOURCE_ANCHOR_MISSING '+start);return new Function(...Object.keys(bindings),source.slice(a,b)+'\nreturn '+start.match(/function\s+(\w+)/)[1]+';')(...Object.values(bindings));}
const src=name=>scopeSource(fs.readFileSync(path.join(root,'scripts/recette',name),'utf8'));
const gestures={check,humanGoto,humanClick,humanFill,humanSelect,humanCheck};
const receiptHelper=String.raw`async function fillV44ReceiptQuantity(page,panel,quantity){
 check(Number.isSafeInteger(quantity)&&quantity>0,'G6_RECEIPT_V44_QUANTITY_INVALID');
 const row=panel.locator('[data-quality-row="0"]');
 check(await row.count()===1,'G6_RECEIPT_V44_UI_LINE_COUNT');
 if(quantity===1){
  const radio=row.locator('input[value="good"]');
  check(await radio.count()===1,'G6_RECEIPT_V44_SINGLE_QUALITY_CONTROL');
  await humanCheck(page,radio,{viaLabel:true});
  check(await radio.isChecked(),'G6_RECEIPT_V44_SINGLE_QUALITY_DRIFT');
 }else{
  const good=row.locator('[data-quality-good]'),bad=row.locator('[data-quality-bad]');
  const confirmed=panel.locator('[data-quality-proof="0"] [data-quality-confirmed]');
  check(await good.count()===1&&await bad.count()===1&&await confirmed.count()===1,'G6_RECEIPT_V44_MULTI_QUALITY_CONTROL');
  await humanFill(page,good,String(quantity));
  await humanFill(page,bad,'0');
  await humanCheck(page,confirmed,{viaLabel:true});
  check(await good.inputValue()===String(quantity)&&await bad.inputValue()==='0'&&await confirmed.isChecked(),'G6_RECEIPT_V44_MULTI_QUALITY_DRIFT');
 }
}
`;
function patchReceipt(){
 const s=src('g6-hub-receiving-chromium.js');
 check(s.includes('async function fillV44ReceiptQuantity(')&&s.includes(' await fillV44ReceiptQuantity(page,panel,quantity);'),'LOCAL_RECEIPT_HELPER_NOT_INSTALLED');
 const marker=s.includes('// M01/M06')?'// M01/M06':'// M01/KM';
 const fill=extract(s,'async function fillV44ReceiptQuantity(',marker,gestures);
 return extract(s,'async function openV44Receipt(','async function main()', {...gestures,fillV44ReceiptQuantity:fill,PO,MK});
}
const readState=extract(src('g6-m06-receiving-chromium.js'),'async function readState(','async function readPhysical(',{db,PO,ID,REF});
const readPhysical=extract(src('g6-m06-receiving-chromium.js'),'async function readPhysical(','async function main(',{db,PO});
const nativePo=extract(src('g6-hub-commitment-chromium.js'),'async function nativePo(','async function nativePoStatus(',{...gestures,env:{G6_CANONICAL_PO_ID:PO,G6_CANONICAL_ORDER_ID:ID},report:{}});
const paymentFields=extract(src('v44-r1-browser-controls.js'),'async function nativePaymentFields(','// Bind the quantity',gestures);
function assertBase(r){check(qualifiedReceiptFacts(r),'LOCAL_M06_QUALIFIED_PURCHASE_CHECKPOINT_DRIFT');}
async function session(email,password,endpoint,match){
 ctx=await browser.newContext({baseURL:BASE,serviceWorkers:'block',viewport:{width:1440,height:900}});let auth=true,armed=false,allowed=0,blocked=0;
 await ctx.route('**/*',route=>{const r=route.request(),u=new URL(r.url());if(u.origin!==BASE)return route.abort();if(['GET','HEAD','OPTIONS'].includes(r.method()))return route.continue();if(auth&&r.method()==='POST'&&u.pathname==='/api/auth/login'){auth=false;return route.continue();}if(armed&&allowed===0&&r.method()==='POST'&&u.pathname===endpoint){let b;try{b=r.postDataJSON()}catch{}if(match(b)){allowed++;return route.continue();}}blocked++;return route.abort();});
 page=await ctx.newPage();await humanGoto(page,BASE+'/login.html?next='+encodeURIComponent('/admin'));
 await humanFill(null,page.locator('#email'),email);await humanFill(null,page.locator('#password'),password);
 const login=page.waitForResponse(r=>new URL(r.url()).origin===BASE&&new URL(r.url()).pathname==='/api/auth/login'&&r.request().method()==='POST',{timeout:20000});
 await humanClick(null,page.locator('#btn-submit'));check((await login).status()===200,'LOCAL_LOGIN_FAILED');await page.waitForURL(u=>u.origin===BASE&&u.pathname!=='/login.html',{timeout:20000});
 const me=await page.request.get('/api/auth/me');const identity=await me.json();check(me.ok()&&identity.role==='agent_hub'&&identity.email===email,'LOCAL_ACTOR_MISMATCH');
 return {page,arm:()=>{armed=true;},verify:()=>check(allowed===1&&blocked===0,'LOCAL_WRITE_SCOPE_DRIFT'),close:async()=>{await ctx.close();ctx=null;page=null;}};
}
async function submit(s,button,endpoint){await runtime();await page.waitForTimeout(input.pause*1000);s.arm();const pending=page.waitForResponse(r=>new URL(r.url()).origin===BASE&&new URL(r.url()).pathname===endpoint&&r.request().method()==='POST',{timeout:35000});await humanClick(null,button);const response=await pending;s.verify();check(response.status()===201,'LOCAL_WRITE_HTTP_'+response.status());await page.waitForTimeout(input.pause*1000);return response;}
async function runtime(){const h=await (await fetch(BASE+'/health',{redirect:'error'})).json(),v=await (await fetch(BASE+'/health/version',{redirect:'error'})).json();check(h.target?.db_fingerprint===input.fingerprint&&h.target.identity?.komerce_env==='test'&&!h.target.identity?.railway_environment&&v.commit===input.sha&&v.flags?.stripe_mode==='test','RUNTIME_DRIFT');}
async function main(){await runtime();
 await db.connect();const {rows:[t]}=await db.query("SELECT current_database() AS name, host(inet_server_addr()) AS host, inet_server_port() AS port, current_setting('transaction_read_only') AS ro");const fp=await computeDbFingerprint(db);
 require('../m06-stage-checkpoint').assertLocalDbIdentity(t,fp,input.fingerprint);
 let before=await readState();assertBase(before);check(before.po_status==='confirmed'&&Number(before.received_quantity)===0&&Number(before.purchase_allocations_count)===0&&Number(before.receive_placements_count)===0&&(await readPhysical(reference)).length===0,'LOCAL_RECEIPT_RECONCILE_REQUIRED');
 const {rows:[cash]}=await db.query("SELECT (SELECT count(*)::int FROM cash_collections WHERE order_id=$1) AS n,(SELECT count(*)::int FROM cash_confirmation_controls WHERE order_id=$1 AND state='CONFIRMED') AS c",[ID]);check(cash.n===1&&cash.c===1,'LOCAL_CASH_DRIFT');
 for(const id of ['BUYER','RELAY_CASH','HUB_PO','HUB_COMMITMENT','M06_MANUAL_PURCHASE'])status(id,'PASS','existing PostgreSQL checkpoint');
 const openReceipt=patchReceipt();
 browser=await chromium.launch({executablePath:input.chrome,headless:false,slowMo:input.slow,args:['--no-proxy-server','--disable-background-networking']});
 check(Number(before.payment_authorization_count)===(input.completed.includes('M06_PAYMENT_AUTHORIZATION')?1:0),'LOCAL_PAYMENT_JOURNAL_DB_DRIFT');if(Number(before.payment_authorization_count)===0){
  status('M06_PAYMENT_AUTHORIZATION','RUNNING');const proof=simulationScope===simulation.LOCAL?'SIM-LOCAL-PAY-AUTH-'+PO:'SIMULATED-LOCAL-M06-PAYMENT-'+REF+'-NO-DEBIT',endpoint='/api/purchasing/po/'+PO+'/authorize-payment';
  const s=await session(input.director,input.directorPassword,endpoint,b=>b?.proof_ref===proof&&Number(b.amount)===75&&b.currency==='AED');
  const grant=await page.request.get('/api/hub/administration');check(grant.ok()&&(await grant.json()).viewer_grants?.supplier_payment===true,'LOCAL_DIRECTOR_GRANT_MISSING');
  const panel=await nativePo(page,{payment:true});const button=await paymentFields(page,panel,{amount:75,proof_ref:proof});await new Promise(r=>setTimeout(r,input.pause*1000));await page.screenshot({path:path.join(input.out,'06-before.png')});await submit(s,button,endpoint);
  const api=await page.request.get('/api/purchasing/po/'+PO);const body=await api.json();check(api.ok()&&body.purchase_order?.id===PO&&body.purchase_order.status==='confirmed'&&body.lines?.length===1&&body.lines[0].order_id===ID,'LOCAL_PAYMENT_API_READBACK');await s.close();
 }
 before=await readState();assertBase(before);const proof='SIMULATED-LOCAL-M06-RECEIPT-'+REF+'-NO-PHYSICAL-EVENT';const plan=buildM06ReceiptPlan(before,proof);check(plan.quantity===3&&plan.confirmed_total===75,'LOCAL_RECEIPT_PLAN_DRIFT');const {rows:payProof}=await db.query("SELECT decided_by,amount,currency FROM purchase_order_authorizations WHERE purchase_order_id=$1 AND authorization_type='supplier_payment'",[PO]);check(payProof.length===1&&payProof[0].decided_by===input.director_id&&Number(payProof[0].amount)===75&&payProof[0].currency==='AED','LOCAL_PAYMENT_ACTOR_READBACK_DRIFT');status('M06_PAYMENT_AUTHORIZATION','PASS','one internal authorization by responsable Hub; no payment executed');
 status('M06_RECEIVING','RUNNING');const endpoint='/api/scans/hub/receive';const s=await session(input.email,input.password,endpoint,b=>b?.reference===reference&&b.contents?.length===1&&b.contents[0].purchase_order_id===PO&&b.contents[0].product_sku_id===plan.product_sku_id&&Number(b.contents[0].quantity)===3&&b.contents[0].evidence_method==='MANUAL'&&b.contents[0].evidence_ref===proof);
 const button=await openReceipt(page,before,proof,reference,{quantity:3});check(await button.isEnabled(),'LOCAL_RECEIPT_BUTTON_DISABLED');await new Promise(r=>setTimeout(r,input.pause*1000));await page.screenshot({path:path.join(input.out,'07-before.png')});const response=await submit(s,button,endpoint);const json=await response.json();
 const {validateM06ReceiptResponse}=req('./scripts/recette/canonical/m06-receipt-response');validateM06ReceiptResponse({http:response.status(),json,receiptRef:reference,poId:PO,orderId:ID,skuId:plan.product_sku_id,quantity:3});
 const reread=await page.request.get('/api/scans/hub/receivable');check(reread.ok(),'LOCAL_RECEIPT_API_READBACK');const pos=(await reread.json()).purchase_orders;check(Array.isArray(pos)&&pos.filter(p=>p.purchase_order_id===PO).every(p=>Array.isArray(p.lines)&&p.lines.every(l=>Number(l.remaining_quantity)===0)),'LOCAL_RECEIPT_REMAINING');
 const after=await readState(),physical=await readPhysical(reference);assertBase(after);check(after.po_status==='hub_received'&&Number(after.received_quantity)===3&&Number(after.purchase_allocations_count)===1&&Number(after.receive_placements_count)===1&&Number(after.payment_authorization_count)===1&&physical.length===1&&physical[0].state==='RECEIVED'&&physical[0].unit_type==='SUPPLIER_PACKAGE'&&Number(physical[0].allocation_quantity)===3&&Number(physical[0].received_quantity)===3&&physical[0].operation_type==='RECEIVE'&&physical[0].evidence_method==='MANUAL'&&physical[0].evidence_ref===proof,'LOCAL_RECEIPT_PG_READBACK');
 await new Promise(r=>setTimeout(r,input.pause*1000));await page.screenshot({path:path.join(input.out,'07-after.png')});status('M06_RECEIVING','PASS','Chromium + HTTP 201 + API + PostgreSQL; 3 units; local technical only');await page.waitForTimeout(input.pause*1000);await s.close();console.log('M06_LOCAL_7_OF_14_PASS no_staging=true certification=false');
}
main().catch(async e=>{status(current,'FAIL',require('../m06-stage-checkpoint').safeFailure(e));await require('../m06-stage-checkpoint').holdFailure(browser,page,input.out,current);process.exitCode=1;}).finally(async()=>{if(ctx)await ctx.close().catch(()=>{});if(browser)await browser.close().catch(()=>{});await db.end().catch(()=>{});});
