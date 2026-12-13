/** @komerce-arch-lite
 * @role g6-local-import-final-oracles
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Shared readback of completed import, finance, documents and access; no provider execution.
 * @impact-areas recette, finance, documents, safety
 */
'use strict';
const check=(v,c)=>{if(!v)throw Error(c)};
const BASE='http://127.0.0.1:3917';
function assertDocumentAccess(owner,foreign,anonymous){
 check(owner?.list_http===200&&Array.isArray(owner.downloads)&&owner.downloads.filter(d=>d.type==='invoice').length===1&&owner.downloads.filter(d=>d.type==='pickup_proof').length===1&&owner.downloads.every(d=>d.http===200&&d.pdf===true),'LOCAL_N37_OWNER_DOCUMENTS_INCOMPLETE');
 check(Array.isArray(foreign)&&foreign.length>=2&&foreign.every(x=>[200,401,403,404].includes(x.list_http)&&x.count===0&&x.downloads?.length===owner.downloads.length&&x.downloads.every(d=>[401,403,404].includes(d.http)&&d.pdf===false)),'LOCAL_N37_FOREIGN_DOCUMENT_DISCLOSURE');
 check(anonymous?.length===owner.downloads.length&&anonymous.every(x=>[401,403].includes(x.http)),'LOCAL_N37_ANONYMOUS_DOCUMENT_DISCLOSURE');
 return true;
}
async function documentAccess({owner,relay,foreign,order,attest}){
 check(owner.identity.role==='client'&&relay.identity.role==='agent_relais'&&foreign.identity.role==='agent_relais'&&new Set([owner.identity.id,relay.identity.id,foreign.identity.id]).size===3,'LOCAL_N37_ACTOR_SCOPE');
 const list='/api/auth/me/documents?order_reference='+encodeURIComponent(order.reference);
 const read=async a=>{
  await attest();const r=await a.page.request.get(BASE+list,{maxRedirects:0,maxRetries:0,timeout:30000});
  const body=r.status()===200?await r.json():{};
  check(r.status()!==200||Array.isArray(body.documents),'LOCAL_N37_DOCUMENT_LIST_INVALID');
  return {http:r.status(),docs:body.documents||[]};
 };
 const download=async(a,d)=>{
  check(/^[a-f0-9-]{36}$/i.test(d.id),'LOCAL_N37_DOCUMENT_ID');
  await attest();const url=BASE+'/api/auth/me/documents/'+d.id+'/download';
  const r=await a.page.request.get(url,{maxRedirects:0,maxRetries:0,timeout:30000});
  const pdf=r.status()===200&&(await r.body()).subarray(0,4).toString()==='%PDF';
  return {type:d.document_type,http:r.status(),pdf};
 };
 let listOwner;
 for(let i=0;i<6;i++){
  listOwner=await read(owner);
  if(listOwner.http===200&&listOwner.docs.filter(d=>d.document_type==='invoice').length===1&&listOwner.docs.filter(d=>d.document_type==='pickup_proof').length===1)break;
  if(i<5)await new Promise(r=>setTimeout(r,2000));
 }
 check(listOwner.http===200&&listOwner.docs.length>=2&&new Set(listOwner.docs.map(d=>d.id)).size===listOwner.docs.length,'LOCAL_N37_OWNER_LIST_INCOMPLETE');
 const ownerProof={list_http:listOwner.http,downloads:[]};
 for(const d of listOwner.docs)ownerProof.downloads.push(await download(owner,d));
 const foreignProof=[];
 for(const a of [relay,foreign]){
  const l=await read(a),downloads=[];
  for(const d of listOwner.docs)downloads.push(await download(a,d));
  foreignProof.push({role:a.identity.role,list_http:l.http,count:l.docs.length,downloads});
 }
 const anonymous=[];
 for(const d of listOwner.docs){
  await attest();const response=await fetch(BASE+'/api/auth/me/documents/'+d.id+'/download',{redirect:'manual',signal:AbortSignal.timeout(30000)});
  anonymous.push({type:d.document_type,http:response.status});
  await response.body?.cancel();
 }
 assertDocumentAccess(ownerProof,foreignProof,anonymous);
 return {owner:ownerProof,foreign:foreignProof,anonymous,via:'AUTHENTICATED_READ_PROBES_NOT_UI',external_effects:false};
}
function assertFloorDetail(breakdown,n1,n2,quantity){
 const b=breakdown?.minimum_safe_floor;
 const fields=['product_purchase','sourcing','hub','packaging','freight','customs','port_transitary','local_distribution','relay'];
 const raw=[...fields.map(k=>breakdown?.landed_relay?.[k]),breakdown?.business?.payment,breakdown?.business?.risk_provision];
 check(b?.schema==='N1_N2_MINIMUM_SAFE_V1'&&b.authority==='ECONOMIC_REFERENCE_NOT_MARKET_DECISION'&&b.fixed_structure_in_price===false&&raw.every(x=>typeof x==='number'&&Number.isFinite(x)&&x>=0),'LOCAL_N35_FLOOR_DETAIL_MISSING');
 const vals=['n1_unit_kmf','n2_unit_kmf','variable_unit_kmf','safety_margin_pct','minimum_safe_unit_kmf','safety_buffer_unit_kmf','rounding_adjustment_unit_kmf'];
 check(vals.every(k=>typeof b[k]==='number'&&Number.isFinite(b[k]))&&Number.isSafeInteger(quantity)&&quantity>0&&b.safety_margin_pct>=0&&b.minimum_safe_unit_kmf>=0,'LOCAL_N35_FLOOR_INPUT_INVALID');
 const a=raw.slice(0,fields.length).reduce((x,y)=>x+y,0),v=raw.slice(fields.length).reduce((x,y)=>x+y,0),base=a+v;
 const close=(x,y)=>Math.abs(x-y)<0.000001;
 check(close(a,b.n1_unit_kmf)&&close(v,b.n2_unit_kmf)&&close(base,b.variable_unit_kmf)&&close(a*quantity,n1)&&close(v*quantity,n2),'LOCAL_N35_FLOOR_COST_DETAIL_DRIFT');
 // Independent arithmetic on frozen inputs; use the existing pricing rounding
 // convention, including its 990/1990 boundaries. Never manufacture a floor
 // by recomputing live market configuration on an old order.
 const buffer=base*b.safety_margin_pct/100,unrounded=base+buffer;
 const rounded=unrounded<=0?0:unrounded<500?Math.ceil(unrounded/10)*10:unrounded<1000?Math.ceil(unrounded/100)*100-10:Math.ceil(unrounded/1000)*1000-10;
 check(close(buffer,b.safety_buffer_unit_kmf)&&close(rounded,b.minimum_safe_unit_kmf)&&close(rounded-unrounded,b.rounding_adjustment_unit_kmf)&&close(base+buffer+b.rounding_adjustment_unit_kmf,b.minimum_safe_unit_kmf),'LOCAL_N35_FLOOR_SUM_DRIFT');
 return {floor_unit_kmf:rounded,floor_line_kmf:rounded*quantity,n1_unit_kmf:a,n2_unit_kmf:v,safety_buffer_unit_kmf:buffer,rounding_adjustment_unit_kmf:b.rounding_adjustment_unit_kmf};
}
function assertEconomicSnapshot(rows,orderEstimate,classification){
 check(Array.isArray(rows)&&rows.length>0&&new Set(rows.map(r=>r.item_id)).size===rows.length&&typeof classification==='function','LOCAL_N35_SNAPSHOT_SCOPE');
 let total=0,sales=0,contribution=0,floorTotal=0;const floorLines=[];
 for(const r of rows){
  check(r.imputation_id&&r.snapshot_order_id===r.order_id&&r.snapshot_product_id===r.product_id&&Number(r.snapshot_quantity)===Number(r.quantity)&&r.quantity>0&&r.pricing_source!=='fallback','LOCAL_N35_SNAPSHOT_IDENTITY');
  const vals=[r.n1,r.n2,r.variable_total,r.sale_total,r.margin,r.unit_price];
  check(vals.every(v=>v!==null&&v!==''&&Number.isFinite(Number(v)))&&r.n3===null,'LOCAL_N35_N3_OR_INCOMPLETE_SNAPSHOT');
  const [n1,n2,n12,sale,margin,unit]=vals.map(Number);
  // Persisted costs have cent precision. Compare cent-rounded values and allow one
  // cent of independently rounded components, not arbitrary business tolerance.
  check(n1>=0&&n2>=0&&n12>=0&&sale>0&&Math.abs(n1+n2-n12)<=0.011&&Math.abs(sale-unit*Number(r.quantity))<=0.011&&Math.abs(sale-n12-margin)<=0.011,'LOCAL_N35_N1_N2_CONTRIBUTION_DRIFT');
  check(Array.isArray(r.cost_types)&&r.cost_types.every(c=>classification(c)==='variable_actual'||classification(c)==='provision'),'LOCAL_N35_STRUCTURE_IN_ORDER_COST');
  const floor=assertFloorDetail(r.cost_breakdown,n1,n2,Number(r.quantity));floorLines.push({item_id:r.item_id,...floor});floorTotal+=floor.floor_line_kmf;
  total+=n12;sales+=sale;contribution+=margin;
 }
 check(orderEstimate!==null&&orderEstimate!==''&&Number.isFinite(Number(orderEstimate))&&Math.abs(Math.round(total)-Number(orderEstimate))<=0.0001,'LOCAL_N35_ORDER_ESTIMATE_DRIFT');
 return {items:rows.length,variable_cost_kmf:Number(total.toFixed(2)),sale_kmf:Number(sales.toFixed(2)),contribution_kmf:Number(contribution.toFixed(2)),n3_in_order:false,estimated_cost_matches_lines:true,floor_total_equals_detail:true,minimum_safe_floor_total_kmf:floorTotal,floor_lines:floorLines,floor_authority:'ECONOMIC_REFERENCE_NOT_MARKET_DECISION'};
}
async function economicSnapshot({db,order,classify}){
 const {rows:[o]}=await db.query("SELECT reference,simulation_scope,cost_estimated_kmf FROM orders WHERE id=$1",[order.id]);
 check(o?.reference===order.reference&&o.simulation_scope==='G6-LOCAL','LOCAL_N35_ORDER_SCOPE');
 const {rows}=await db.query(`SELECT i.id item_id,i.order_id,i.product_id,i.quantity,i.price_kmf unit_price,
   p.id imputation_id,p.order_id snapshot_order_id,p.product_id snapshot_product_id,p.quantity snapshot_quantity,p.pricing_source,
   p.estimated_landed_relay_cost_kmf n1,p.estimated_business_variable_cost_kmf n2,p.estimated_fixed_overhead_kmf n3,
   p.estimated_business_complete_cost_kmf variable_total,p.sale_total_kmf sale_total,p.estimated_margin_kmf margin,p.cost_breakdown,
   ARRAY(SELECT DISTINCT a.cost_type::text FROM order_item_real_cost_allocations a WHERE a.order_id=i.order_id AND a.order_item_id=i.id ORDER BY a.cost_type::text) cost_types
   FROM order_items i LEFT JOIN order_item_cost_imputations p ON p.order_item_id=i.id WHERE i.order_id=$1 ORDER BY i.id`,[order.id]);
 return assertEconomicSnapshot(rows,o.cost_estimated_kmf,classify);
}
async function finalReadback({db,order,poIds,pickup,negative,oracles,attest,expectedHandoffs=1,operationalOnly=false}){
 await attest();
 check(pickup?.order_status==='collected'&&pickup.collection_scan_id&&poIds.length>0&&new Set(poIds).size===poIds.length,'LOCAL_IMPORT_FINAL_SCOPE');
 const {rows:[o]}=await db.query("SELECT status::text,payment_status::text,simulation_scope,reference FROM orders WHERE id=$1",[order.id]);
 check(o?.status==='collected'&&o.payment_status==='paid'&&o.simulation_scope==='G6-LOCAL'&&o.reference===order.reference,'LOCAL_IMPORT_FINAL_ORDER_DRIFT');
 const finance=await oracles.financeOracle(db,{orderId:order.id,reference:order.reference});
 // Existing canonical document and notification oracle is shared by every import profile.
 let documents=null;
 for(let i=0;i<6;i++){try{documents=[];for(const poId of poIds)documents.push(await negative.oracleN37(db,{orderId:order.id,reference:order.reference,poId,expectedHandoffs}));break;}catch(e){if(i===5)throw e;await new Promise(r=>setTimeout(r,2000));}}
 let eco;
 if(operationalOnly){
  // Physical/SAV success does not imply a financial closing. Do not waive N35.
  const {rows:[cost]}=await db.query("SELECT count(*)::int allocations FROM order_item_real_cost_allocations WHERE order_id=$1",[order.id]);
  if(cost.allocations===0)eco={status:'UNRECONCILED',allocations:0,reason:'G6_N35_PRODUCT_GAP_NO_REAL_COST_ALLOCATIONS',actual_contribution:null,financial_closure_certified:false,n35_pass:false};
  else eco={status:'REVIEW_REQUIRED',allocations:cost.allocations,allocation_checks:await negative.oracleN35(db,{orderId:order.id}),actual_contribution:null,financial_closure_certified:false,n35_pass:false};
 }else eco=await negative.oracleN35(db,{orderId:order.id});
 await attest();return {finance,documents,eco,limits:[operationalOnly?'Operational and SAV qualification only; economic reconciliation is an independent outstanding obligation':'Economic reconciliation not fully certified']};
}
async function dryRun({admin,order,attest,persistIntent,report,save,db,negative}){
 check(admin.identity.role==='admin'&&!admin.ticket&&admin.blocked.length===0,'LOCAL_N38_ADMIN_SCOPE');
 await attest();const endpoint='/api/admin/documents/reconcile';
 persistIntent('n38-reconcile-dry-run',endpoint);
 const w=report.writes.at(-1),r=await admin.page.request.post(BASE+endpoint,{headers:{origin:BASE,'content-type':'application/json'},data:{dry_run:true,limit:200},maxRedirects:0,maxRetries:0,timeout:30000});
 const j=await r.json();w.state='HTTP_ACK';w.http=r.status();save();
 check(r.status()===200&&j.dry_run===true&&j.issued===0&&j.failed===0&&j.families,'LOCAL_N38_DRY_RUN_NOT_PROVEN');
 return {via:'API_PROBE_NO_SCREEN_GESTURE',http:200,dry_run:true,issued:0,failed:0,families:j.families};
}
function assertCancelBoundary(scenario,before,after,attempt){
 check(before?.credits===0&&before.refunds===0&&before.psp_intents===0&&after?.psp_intents===0,'LOCAL_N39_BASELINE_OR_EXTERNAL_INTENT');
 if(scenario==='N39F1'){
  check(before.commitments===0&&before.active_lines>=1&&attempt?.http===200&&attempt.request_sent===true&&after.status==='cancelled'&&after.credits===1&&after.refunds===1&&after.active_lines===0,'LOCAL_N39_F1_EFFECT_DRIFT');
 }else{
  check(['N39F2','N39F3'].includes(scenario)&&before.commitments>=1&&before.active_lines>=1&&after.status===before.status&&after.commitments===before.commitments&&after.active_lines===before.active_lines&&after.credits===0&&after.refunds===0&&attempt?.request_sent===true&&[403,422].includes(attempt.http)&&attempt.message_visible===true,'LOCAL_N39_REFUSAL_EFFECT_DRIFT');
 }
 return true;
}
async function cancelAt({scenario,db,order,scope,customer,market,stage,pass,post,attest,shot,humanGoto,humanClick,report,negative,oracles}){
 check(['N39F1','N39F2','N39F3'].includes(scenario)&&customer.identity.id===scope.user_id&&customer.identity.role==='client','LOCAL_N39_ACTOR_SCOPE');
 await attest();
 const {rows:[o]}=await db.query("SELECT o.reference,o.user_id,o.relais_id,o.status::text,o.payment_status::text,o.simulation_scope,m.code market,o.display_currency,o.display_total_amount,o.display_parity_snapshot FROM orders o JOIN markets m ON m.id=o.market_id WHERE o.id=$1",[order.id]);
 check(o?.reference===order.reference&&o.user_id===scope.user_id&&o.relais_id===scope.relais_id&&o.market===market&&o.payment_status==='paid'&&o.simulation_scope==='G6-LOCAL'&&!['cancelled','refunded','collected'].includes(o.status),'LOCAL_N39_ORDER_SCOPE');
 let before=await negative.cancelEffects(db,order.id);
 if(scenario==='N39F1'){
  for(let i=0;i<30&&before.active_lines===0;i++){await new Promise(r=>setTimeout(r,500));before=await negative.cancelEffects(db,order.id);}
 }
 const fxBefore=scenario==='N39F1'?await negative.oracleN31(db,{orderId:order.id,market}):null;
 check(before.credits===0&&before.refunds===0&&before.psp_intents===0&&before.active_lines>=1&&(scenario==='N39F1'?before.commitments===0:before.commitments>=1),'LOCAL_N39_PRECONDITION_DRIFT');
 if(scenario==='N39F3'){
  const {rows:[x]}=await db.query("SELECT count(DISTINCT s.id)::int n FROM international_shipments s JOIN international_shipment_hub_units h ON h.shipment_id=s.id JOIN hub_box_effective_placements p ON p.box_unit_id=h.physical_unit_id JOIN hub_purchase_allocations a ON a.id=p.allocation_id WHERE a.order_id=$1 AND s.stage='handed_over'",[order.id]);
  check(x?.n>=1,'LOCAL_N39F3_HANDOVER_NOT_PROVEN');
 }
 const action=scenario+'_CLIENT_CANCEL_ATTEMPT',oracleId=scenario+'_CANCEL_EFFECTS_ORACLE';stage(action);
 const page=customer.page;
 await humanGoto(page,BASE+'/boutique/?market='+market+'&tab=track',{waitUntil:'domcontentloaded'});
 const card=page.locator('.k-myorder-card[data-ref='+JSON.stringify(order.reference)+']');
 await card.waitFor({state:'visible',timeout:30000});check(await card.count()===1,'LOCAL_N39_CARD_SCOPE');await humanClick(null,card);
 const detail=page.locator('.k-order-card').filter({has:page.locator('.k-order-ref').filter({hasText:order.reference})});
 await detail.waitFor({state:'visible',timeout:20000});check(await detail.count()===1&&(await detail.locator('.k-order-ref').innerText()).trim()===order.reference,'LOCAL_N39_DETAIL_SCOPE');
 const button=detail.locator('.k-order-cancel-btn'),output=detail.locator('.k-order-cancel-output');
 await button.waitFor({state:'visible',timeout:15000});check(await button.count()===1&&await button.isEnabled(),'LOCAL_N39_CANCEL_ACTION_MISSING');
 let dialogs=0;page.once('dialog',async d=>{if(d.type()==='confirm'&&/Annuler cette commande/.test(d.message())){dialogs++;await d.accept();}else await d.dismiss();});
 const endpoint='/api/orders/'+order.id+'/cancel';
 const response=await post(customer,'cancel-'+scenario,endpoint,b=>b!=null&&Object.keys(b).length===0,()=>humanClick(null,button),scenario==='N39F1'?[200]:[403,422]);
 const http=report.writes.at(-1)?.http;check(dialogs===1,'LOCAL_N39_HUMAN_CONFIRMATION_MISSING');
 await output.filter({hasText:/\S/}).waitFor({state:'visible',timeout:15000});
 const message=await output.innerText(),attempt={button_visible:true,http,request_sent:true,message_visible:!!message.trim(),response_code:response.code||null};
 check(attempt.message_visible&&(scenario==='N39F1'?await button.isHidden():/^Annulation refusée/.test(message))&&customer.blocked.length===0,'LOCAL_N39_UI_OUTCOME_DRIFT');
 const after=await negative.cancelEffects(db,order.id);assertCancelBoundary(scenario,before,after,attempt);
 pass(action,{attempt,before,after,screenshot:await shot(customer,'cancel-'+scenario)});
 stage(oracleId);
 const oracle=await negative['oracle'+scenario](db,{orderId:order.id,cancel:attempt});
 const finance=await oracles.financeOracle(db,{orderId:order.id,reference:order.reference});
 const {rows:[fx]}=await db.query('SELECT display_currency,display_total_amount,display_parity_snapshot FROM orders WHERE id=$1',[order.id]);
 check(fx&&fx.display_currency===o.display_currency&&Number(fx.display_total_amount)===Number(o.display_total_amount)&&require('node:util').isDeepStrictEqual(fx.display_parity_snapshot,o.display_parity_snapshot),'LOCAL_N39_ORIGINAL_FX_SNAPSHOT_MUTATED');
 const proof={oracle,finance,fx_snapshot_unchanged:true,fx_before:fxBefore,display_currency:o.display_currency,display_total:Number(o.display_total_amount)};
 pass(oracleId,proof);return {attempt,before,after,...proof};
}
function joinFxRefundProof(local,refund,identity,market){
 check(local?.scenario_id==='N31'&&local.verdict==='LOCAL_N31_DISPLAY_SNAPSHOT_4_OF_4'&&refund?.scenario_id==='N39F1'&&refund.verdict==='LOCAL_N39F1_CANCEL_TECHNICAL_ONLY'&&local.order?.id&&refund.order?.id&&local.order.id!==refund.order.id&&[local,refund].every(p=>p.market===market&&p.sha===identity.sha&&p.db_fingerprint===identity.db_fingerprint&&p.external_effects===false),'LOCAL_N31_SHARED_REFUND_SCOPE');
 const c=refund.cancellation,fx=c?.fx_before,want=market==='KM'?'KMF':'XAF';
 const available=local.steps?.find(x=>x.id==='N31_FX_SNAPSHOT_ORACLE')?.proof?.oracle;
 check(available?.display_currency===want&&available.display_total>0&&available.refunds===0&&Array.isArray(available.snapshot_keys)&&available.snapshot_keys.length>0&&fx?.display_currency===want&&fx.display_total>0&&fx.refunds===0&&Array.isArray(fx.snapshot_keys)&&fx.snapshot_keys.length>0&&c.fx_snapshot_unchanged===true&&c.display_currency===want&&c.display_total===fx.display_total&&c.oracle?.wallet_amount===fx.display_total&&c.oracle.currency===want&&c.oracle.wallet_credits===1&&c.oracle.psp_intents===0&&c.after?.refunds===1&&c.after?.status==='cancelled'&&c.finance?.cohort_violations===0,'LOCAL_N31_REFUND_SNAPSHOT_OR_CURRENCY_DRIFT');
 return {local_order_id:local.order.id,refund_order_id:refund.order.id,refund_run_id:refund.run_id,display_currency:want,original_refund_snapshot_total:fx.display_total,wallet_amount:c.oracle.wallet_amount,snapshot_unchanged:true,external_psp_intents:0};
}
async function readN10Fixture(db,market){
 const {rows:fixtures}=await db.query("SELECT tx.id,tx.provider,tx.external_transaction_id FROM mobile_money_transactions tx JOIN orders o ON o.id=tx.order_id JOIN e2e_test_accounts t ON t.user_id=o.user_id JOIN markets m ON m.id=o.market_id WHERE o.simulation_scope='G6-LOCAL' AND m.code=$1 AND tx.external_transaction_id IS NOT NULL AND tx.provider IN ('orange_money','mtn_momo','kartapay') ORDER BY tx.created_at DESC,tx.id LIMIT 1",[market]);
 const tx=fixtures[0];
 check(tx&&tx.external_transaction_id&&['orange_money','mtn_momo','kartapay'].includes(tx.provider),'LOCAL_N10_PREREQ_MARKED_MOBILE_MONEY_FIXTURE');
 return tx;
}
async function webhookRefusals({db,order,scope,market,stage,pass,attest,persistIntent,report,save,negative,oracles}){
 // Only the canonical negative, locally isolated HTTP signatures; never use
 // a real provider secret, external URL or a non-test order.
 await attest();
 const {rows:[owner]}=await db.query("SELECT o.reference,o.user_id,o.relais_id,o.simulation_scope,o.payment_status::text,m.code market FROM orders o JOIN markets m ON m.id=o.market_id JOIN e2e_test_accounts t ON t.user_id=o.user_id WHERE o.id=$1",[order.id]);
 check(owner?.reference===order.reference&&owner.user_id===scope.user_id&&owner.relais_id===scope.relais_id&&owner.market===market&&owner.simulation_scope==='G6-LOCAL'&&owner.payment_status==='pending','LOCAL_N10_MARKED_ORDER_SCOPE');
 const tx=await readN10Fixture(db,market);
 const prefix='evt_g6_n10_'+order.id.replaceAll('-','');
 const snap=()=>negative.snapN10(db,{orderId:order.id,prefix,txId:tx.id});
 const before=await snap(),attempts=[];
 check(before.payment_status==='pending'&&before.cash_count===0&&before.psp_events===0&&before.tx_status!==null,'LOCAL_N10_BASELINE_DRIFT');
 stage('N10_WEBHOOK_ATTEMPTS');
 const reject=async(key,endpoint,headers,body,expected)=>{
  await attest();
  check(endpoint==='/api/payments/stripe/webhook'||endpoint==='/api/payments/mobile-money/webhook/'+tx.provider,'LOCAL_N10_ENDPOINT_SCOPE');
  persistIntent(key,endpoint);const w=report.writes.at(-1);
  const res=await fetch(BASE+endpoint,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(30000)});
  w.state='HTTP_ACK';w.http=res.status;save();
  const raw=await res.text();
  let signatureInvalid=raw==='Webhook signature invalid';
  if(endpoint.includes('/mobile-money/')){let data;try{data=JSON.parse(raw);}catch{}signatureInvalid=data?.received===false&&data.code==='provider_webhook_signature_invalid';}
  check(res.status===expected&&signatureInvalid,'LOCAL_N10_SIGNATURE_NOT_REFUSED');
  negative.oracleN10(before,await snap());
  attempts.push({key,http:res.status,signature_invalid:true,via:'LOCAL_UNSIGNED_API_PROBE_NO_SCREEN_GESTURE'});
 };
 const stripe={id:prefix,object:'event',type:'payment_intent.succeeded',data:{object:{id:'pi_g6_n10_'+order.id.replaceAll('-',''),object:'payment_intent',status:'succeeded',amount:100,currency:'eur',metadata:{order_reference:order.reference}}}};
 for(let i=0;i<3;i++)await reject('n10-stripe-invalid-'+(i+1),'/api/payments/stripe/webhook',{'stripe-signature':'t='+Math.floor(Date.now()/1000)+',v1='+'0'.repeat(64)},stripe,400);
 await reject('n10-stripe-missing-signature','/api/payments/stripe/webhook',{},stripe,400);
 const mm={data:{id:tx.external_transaction_id,clientId:'g6-n10-invalid-test',status:'SUCCESS',submittedAt:new Date().toISOString(),total:{value:'100',currency:'XAF'}}};
 for(let i=0;i<2;i++)await reject('n10-mobile-invalid-'+(i+1),'/api/payments/mobile-money/webhook/'+tx.provider,{'KartaPay-Signature':'0'.repeat(64)},mm,401);
 pass('N10_WEBHOOK_ATTEMPTS',{attempts,chromium:'NOT_APPLICABLE',before,fixture_provider:tx.provider,signed_duplicate:'NOT_PROVEN_NO_DEDICATED_PSP_FIXTURE'});
 stage('N10_NO_SETTLEMENT_ORACLE');
 const after=await snap(),oracle=negative.oracleN10(before,after);
 const finance=await oracles.financeOracle(db,{orderId:order.id,reference:order.reference});
 const result={before,after,oracle,finance,attempts,chromium:'NOT_APPLICABLE',external_psp_calls:0,signed_duplicate:'NOT_PROVEN_NO_DEDICATED_PSP_FIXTURE'};
 pass('N10_NO_SETTLEMENT_ORACLE',result);return result;
}
module.exports={assertDocumentAccess,documentAccess,finalReadback,dryRun,assertCancelBoundary,cancelAt,joinFxRefundProof,readN10Fixture,webhookRefusals,assertEconomicSnapshot,economicSnapshot,assertFloorDetail};
