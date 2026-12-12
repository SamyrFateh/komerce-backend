/** @komerce-arch-lite
 * @role g6-local-import-vendor
 * @domain purchasing
 * @layer script
 * @owner backend-core
 * @purpose Native V44 fixed-quote supplier simulation and internal payment authorization with independent PG checks.
 * @impact-areas recette, safety, purchasing
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {isDeepStrictEqual:equal}=require('node:util');
function quoteFor(po){
 const currencies=new Set(po.lines.map(l=>l.currency));
 if(po.trigger_mode!=='manual'||!po.lines.length||currencies.size!==1||po.lines.some(l=>!Number.isSafeInteger(l.quantity)||l.quantity<1||!(l.unit_price>0)))throw Error('LOCAL_IMPORT_PO_QUOTE_INVALID');
 const amount=Number(po.lines.reduce((a,l)=>a+l.quantity*l.unit_price,0).toFixed(4));
 if(!Number.isFinite(amount)||amount<=0)throw Error('LOCAL_IMPORT_PO_AMOUNT_INVALID');
 return {amount,currency:po.lines[0].currency};
}
function simulatedPayload(po,confirming,qualified=false){
 const supplier_order_id='SIM-LOCAL-'+po.id;
 return confirming?{simulated:true,supplier_order_id,purchase_proof_ref:'SIM-LOCAL-ACHAT-'+po.id,seller_label:'SIMULATED-LOCAL-FOURNISSEUR-'+po.id,
  lines:po.lines.map(l=>({purchase_line_id:l.id,confirmed_quantity:l.quantity,...(qualified?{confirmed_unit_price:l.unit_price,confirmed_currency:l.currency}:{})})).sort((a,b)=>a.purchase_line_id.localeCompare(b.purchase_line_id)),...(qualified?{seller_supplier_id:po.supplier_id,channel:'in_person'}:{})}
 :{simulated:true,channel:'other',supplier_order_id};
}
function matchesSimulation(body,po,confirming,qualified=false){
 if(!body||typeof body!=='object')return false;
 if(confirming&&!Array.isArray(body.lines))return false;
 const normalized=confirming?{...body,lines:[...body.lines].sort((a,b)=>String(a.purchase_line_id).localeCompare(String(b.purchase_line_id)))}:body;
 return equal(normalized,simulatedPayload(po,confirming,qualified));
}
function dossierFactory(root,market,poId,orderId,check,humanGoto,humanClick,humanFill,humanSelect){
 const raw=fs.readFileSync(path.join(root,'scripts/recette/g6-hub-commitment-chromium.js'),'utf8');
 const start=raw.indexOf('async function nativePo('),end=raw.indexOf('async function nativePoStatus(',start);
 check(start>=0&&end>start,'LOCAL_IMPORT_CANONICAL_DOSSIER_MISSING');
 let source=raw.slice(start,end);
 check((source.match(/'KM'/g)||[]).length===3,'LOCAL_IMPORT_CANONICAL_MARKET_ANCHOR_DRIFT');
 // The canonical nativePo already declares a local locator named market.
 // Keep the injected code distinct from that locator; do not weaken the board identity check.
 source=source.replaceAll("'KM'","marketCode");
 return new Function('check','humanGoto','humanClick','humanFill','humanSelect','env','report','marketCode',source+'\nreturn nativePo;')(check,humanGoto,humanClick,humanFill,humanSelect,{G6_CANONICAL_PO_ID:poId,G6_CANONICAL_ORDER_ID:orderId},{},market);
}
async function run({root,req,db,market,order,pos,director,stage,pass,post,attest,shot,humanGoto,humanClick,humanFill,humanSelect,check,scenario='M01',restricted=null,probe=null,oracles=null,checkpoint=null,onCommitted=null,onPriceGap=null,freshDirector=null}){
 const m06=scenario==='M06';if(m06)check(market==='KM'&&pos.length===3&&new Set(pos.map(p=>p.supplier_id)).size===3&&pos.every(p=>p.lines.length===1&&p.lines[0].quantity===1),'LOCAL_C04_THREE_PO_SCOPE');
 let page=director.page;
 const q=async(s,p)=>(await db.query(s,p)).rows;
 const expected=pos.map(p=>{const native=dossierFactory(root,market,p.id,order.id,check,humanGoto,humanClick,humanFill,humanSelect);
 return {po:p,quote:quoteFor(p),open:async(current,options)=>{
  if(m06&&freshDirector){director=await freshDirector();page=director.page;}
  console.log('[RUNNING] dossier '+p.id+(options?.payment?' paiement':''));
  return native(m06&&freshDirector?page:current,options);
 }};
 });
 async function read(po,status){
  const res=await page.request.get('/api/purchasing/po/'+po.id,{maxRedirects:0}),d=await res.json();
  check(res.ok()&&d.purchase_order?.id===po.id&&d.purchase_order.supplier_id===po.supplier_id&&d.purchase_order.trigger_mode==='manual'&&d.purchase_order.status===status&&d.local_recipe?.scope==='G6-LOCAL'&&d.local_recipe?.eligible===true&&Boolean(d.local_recipe?.qualified_human)===m06&&
   equal(d.lines?.map(l=>l.line_id).sort(),[...po.line_ids].sort())&&d.lines.every(l=>l.order_id===order.id&&l.market_code===market&&l.simulation_scope==='G6-LOCAL'),'LOCAL_IMPORT_VENDOR_API_SCOPE_DRIFT');
  const h=await q("SELECT id,status::text,supplier_id,trigger_mode,sent_at,sent_channel,sent_note,supplier_order_id,(SELECT count(*)::int FROM supplier_execution_orders e WHERE e.purchase_order_id=p.id) external_orders,(SELECT count(*)::int FROM supplier_execution_payments e WHERE e.purchase_order_id=p.id) external_payments FROM purchase_orders p WHERE p.id=$1",[po.id]);
  check(h.length===1&&h[0].status===status&&h[0].supplier_id===po.supplier_id&&h[0].trigger_mode==='manual'&&h[0].external_orders===0&&h[0].external_payments===0,'LOCAL_IMPORT_VENDOR_PG_SCOPE_DRIFT');
  return h[0];
 }
 async function authorization(po,type,quote,proof){
  const a=await q("SELECT amount,currency,proof_ref,decided_by FROM purchase_order_authorizations WHERE purchase_order_id=$1 AND authorization_type=$2",[po.id,type]);
  check(a.length===1&&Number(a[0].amount)===quote.amount&&a[0].currency===quote.currency&&a[0].proof_ref===proof&&a[0].decided_by===director.identity.id,'LOCAL_IMPORT_AUTHORIZATION_DRIFT');
 }
 async function gesture(po,key,suffix,button,validate,statuses){
  await button.waitFor({state:'visible',timeout:30000});check(await button.count()===1&&await button.isEnabled(),'LOCAL_IMPORT_VENDOR_BUTTON_SCOPE');
  const previous=await button.elementHandle();check(previous,'LOCAL_IMPORT_VENDOR_BUTTON_HANDLE');
  try{const response=await post(director,key,'/api/purchasing/po/'+po.id+'/'+suffix,validate,()=>humanClick(page,button),statuses);await previous.waitForElementState('hidden',{timeout:30000});return response;}finally{await previous.dispose().catch(()=>{});}
 }
 const edge=async()=>{
  check(expected.length===1,'LOCAL_PURCHASING_EDGE_SINGLE_PO_REQUIRED');
  return require('./campaign-import-purchasing-edge').run({scenario,req,db,order,pos,director,restricted,open:expected[0].open,read,stage,pass,probe,post,attest,shot,humanClick,oracles});
 };
 if(scenario==='N11')return edge();
 const bodyMoney=(b,quote,proof)=>b?.proof_ref===proof&&(b.amount==null||b.amount===''||Number(b.amount)===quote.amount)&&(b.currency==null||b.currency===''||b.currency===quote.currency);
 stage('HUB_COMMITMENT');const commitment=[];
 for(const {po,quote,open} of expected){
  await attest();const before=await read(po,'draft');check(!before.sent_at&&!before.supplier_order_id,'LOCAL_IMPORT_DRAFT_SENT');
  if(checkpoint)await checkpoint('N11',{po,open,read});
  const panel=await open(page),proof='SIM-LOCAL-COMMIT-'+po.id;
  const field=panel.locator('#proof');await field.waitFor({state:'visible',timeout:20000});check(await field.count()===1&&await field.isEditable(),'LOCAL_IMPORT_COMMITMENT_FIELD');
  // Quoted POs derive money on the server; never invent an amount for an unpriced PO.
  check(await panel.locator('input[name="amount"]').count()===0,'LOCAL_IMPORT_UNPRICED_PO');
  await humanFill(null,field,proof);
  await gesture(po,'commitment','authorize-commitment',panel.locator('[data-do="engage"]'),b=>bodyMoney(b,quote,proof),[201]);
  await authorization(po,'purchase_commitment',quote,proof);await read(po,'draft');
  const submitPanel=await open(page);
  const submitted=await gesture(po,'internal-submit','submit',submitPanel.locator('[data-do="v4-launch"]'),b=>b!=null&&Object.keys(b).length===0,[200,201]);
  check(submitted.notification?.channel==='simulation_no_notification'&&submitted.place_order_invoked===false,'LOCAL_IMPORT_SUBMIT_EXTERNAL_EFFECT');
  const h=await read(po,'notified');check(!h.sent_at&&!h.supplier_order_id,'LOCAL_IMPORT_SUBMIT_IS_NOT_SENT');
  commitment.push({po_id:po.id,amount:quote.amount,currency:quote.currency,internal_only:true});
 }
 pass('HUB_COMMITMENT',{pos:commitment,screenshot:await shot(director,'04-commitment')});
 if(scenario==='N39F2')return {commitment_only:true,pos:commitment};
 if(onCommitted){check(scenario==='M01'&&market==='KM'&&expected.length===1,'LOCAL_INLINE_N39_F2_SCOPE');await onCommitted();}
 if(!m06)stage('HUB_VENDOR_READINESS');const readiness=[];
 for(const {po,open} of expected){
  const h=await read(po,'notified');check(!h.sent_at&&!h.supplier_order_id,'LOCAL_IMPORT_VENDOR_ALREADY_SENT');
  const panel=await open(page),button=panel.locator('[data-v44-vendor-simulation="sent"]');
  await button.waitFor({state:'visible',timeout:25000});check(await button.count()===1&&await button.isEnabled(),'LOCAL_IMPORT_SIMULATION_SEND_NOT_READY');
  readiness.push({po_id:po.id,local_simulation_action_visible:true,live_supplier_readiness_certified:false});
 }
 if(!m06)pass('HUB_VENDOR_READINESS',{pos:readiness,screenshot:await shot(director,'05-local-readiness')});
 if(scenario==='N27')return {readiness_only:true,pos:readiness};
 if(['N13','N40'].includes(scenario)){
  check(expected.length===1&&pos[0].lines.length===1,'LOCAL_VARIABLE_CONFIRMATION_SINGLE_LINE');
  const {po,open}=expected[0],line=po.lines[0],action=scenario==='N13'?'N13_SUPPLIER_BACKORDER':'N40_SUPPLIER_PRICE_GAP',oracleId=scenario==='N13'?'N13_BACKORDER_ORACLE':'N40_PRICE_GAP_ORACLE';
  stage(action);
  const panel=await open(page);
  const sent=await gesture(po,'edge-sim-local-sent','sent',panel.locator('[data-v44-vendor-simulation="sent"]'),b=>matchesSimulation(b,po,false),[200]);
  check(sent.simulated===true,'LOCAL_VARIABLE_CONFIRMATION_SEND_NOT_SIMULATED');const h=await read(po,'notified');
  check(h.sent_at&&h.supplier_order_id==='SIM-LOCAL-'+po.id,'LOCAL_VARIABLE_CONFIRMATION_SENT_SCOPE');
  const body=simulatedPayload(po,true),typed=scenario==='N13'?line.quantity-1:line.quantity,price=scenario==='N40'?Math.round(line.unit_price*1.1*100)/100+0.01:null;
  body.lines[0].confirmed_quantity=typed;if(price!==null)body.lines[0].confirmed_unit_price=price;
  // V44 offers a fixed-quantity/fixed-price simulation button. The variable
  // supplier response is an explicit authenticated HTTP probe, not a fake UI.
  const confirm=await probe(director,'negative-'+scenario+'-confirm','/api/purchasing/po/'+po.id+'/confirm',body);
  const negative=req('./scripts/recette/canonical/negative-scenarios');
  const oracle=()=>scenario==='N13'?negative.oracleN13(db,{orderId:order.id,poId:po.id,ordered:line.quantity,typed}):negative.oracleN40(db,{orderId:order.id,poId:po.id,confirm,quoted:line.unit_price});
  if(scenario==='N13')check(confirm.http===200,'LOCAL_N13_BACKORDER_HTTP_'+confirm.http);
  else check([400,409,422].includes(confirm.http),'LOCAL_N40_PRICE_VARIANCE_NOT_REFUSED');
  await oracle();
  pass(action,{confirm,typed_quantity:typed,typed_price:price,via:'AUTHENTICATED_API_PROBE',screenshot:await shot(director,'negative-'+scenario)});
  stage(oracleId);const facts=await oracle(),finance=await oracles.financeOracle(db,{orderId:order.id,reference:order.reference});
  pass(oracleId,{oracle:facts,finance});return {scenario,confirm,oracle:facts};
 }
 stage(m06?'M06_MANUAL_PURCHASE':'HUB_VENDOR_SIMULATION');const finished=[];
 const {nativePaymentFields}=req('./scripts/recette/v44-r1-browser-controls');
 for(const {po,quote,open} of expected){
  const panel=await open(page);
  const sent=await gesture(po,'sim-local-sent','sent',panel.locator('[data-v44-vendor-simulation="sent"]'),b=>matchesSimulation(b,po,false),[200]);
  check(sent.simulated===true,'LOCAL_IMPORT_SEND_NOT_SIMULATED');
  const afterSend=await read(po,'notified');
  check(afterSend.sent_at&&afterSend.sent_channel==='other'&&afterSend.supplier_order_id==='SIM-LOCAL-'+po.id&&afterSend.sent_note?.startsWith('[SIMULATED / LOCAL ONLY]'),'LOCAL_IMPORT_SEND_PG_DRIFT');
  if(onPriceGap){check(scenario==='M01'&&market==='KM'&&expected.length===1,'LOCAL_INLINE_N40_SCOPE');await onPriceGap(po,read);}
  // Stay on the active tab and wait for the real re-rendered confirmation action.
  await gesture(po,'sim-local-confirm','confirm',panel.locator('[data-v44-vendor-simulation="confirm"]'),b=>matchesSimulation(b,po,true,m06),[200]);
  await read(po,'confirmed');
  const lines=await q('SELECT id,confirmed_quantity,confirmed_unit_price,confirmed_currency,supplier_unit_price,supplier_currency FROM purchase_lines WHERE purchase_order_id=$1 AND cancelled_at IS NULL ORDER BY id',[po.id]);
  check(lines.length===po.lines.length&&po.lines.every(l=>lines.some(x=>x.id===l.id&&Number(x.confirmed_quantity)===l.quantity&&Number(x.confirmed_unit_price??x.supplier_unit_price)===l.unit_price&&(x.confirmed_currency||x.supplier_currency)===l.currency)),'LOCAL_IMPORT_CONFIRM_LINE_DRIFT');
  const executions=await q('SELECT purchase_line_id,seller_supplier_id,quantity,amount,currency,proof_ref,recorded_by FROM manual_purchase_executions WHERE purchase_order_id=$1 ORDER BY purchase_line_id',[po.id]);
  check(executions.length===po.lines.length&&po.lines.every(l=>executions.some(x=>x.purchase_line_id===l.id&&Number(x.quantity)===l.quantity&&Math.abs(Number(x.amount)-l.quantity*l.unit_price)<0.0001&&x.currency===l.currency&&x.proof_ref==='SIM-LOCAL-ACHAT-'+po.id&&x.recorded_by===director.identity.id&&(!m06||x.seller_supplier_id===po.supplier_id))),'LOCAL_IMPORT_CONFIRM_EXECUTION_DRIFT');
  if(m06){finished.push({po_id:po.id,seller_supplier_id:po.supplier_id,units:1,money:quote,executions,simulated:true,external_orders:0,external_payments:0});continue;}
  if(['N12','N14'].includes(scenario)){
   finished.push({po_id:po.id,units:po.lines.reduce((n,l)=>n+l.quantity,0),money:quote,simulated:true,external_orders:0,external_payments:0,live_preflight_performed:false,payment_authorization_skipped:true});continue;
  }
  if(checkpoint)await checkpoint('N12',{po,open,read});
  const paymentPanel=await open(page,{payment:true}),proof='SIM-LOCAL-PAY-AUTH-'+po.id;
  const payButton=await nativePaymentFields(page,paymentPanel,{amount:quote.amount,proof_ref:proof});
  await gesture(po,'internal-payment-auth','authorize-payment',payButton,b=>b?.proof_ref===proof&&Number(b.amount)===quote.amount&&b.currency===quote.currency,[201]);
  await authorization(po,'supplier_payment',quote,proof);await read(po,'confirmed');
  finished.push({po_id:po.id,units:po.lines.reduce((n,l)=>n+l.quantity,0),money:quote,simulated:true,external_orders:0,external_payments:0,live_preflight_performed:false});
 }
 if(m06){
  pass('M06_MANUAL_PURCHASE',{pos:finished,readiness,screenshot:await shot(director,'06-c04-purchases')});
  stage('M06_PAYMENT_AUTHORIZATION');const paid=[];
  for(const {po,quote,open} of expected){
   await attest();await read(po,'confirmed');
   const panel=await open(page,{payment:true}),proof='SIM-LOCAL-PAY-AUTH-'+po.id;
   const button=await nativePaymentFields(page,panel,{amount:quote.amount,proof_ref:proof});
   await gesture(po,'internal-payment-auth','authorize-payment',button,b=>b?.proof_ref===proof&&Number(b.amount)===quote.amount&&b.currency===quote.currency,[201]);
   await authorization(po,'supplier_payment',quote,proof);await read(po,'confirmed');
   paid.push({po_id:po.id,seller_supplier_id:po.supplier_id,money:quote,internal_only:true,external_payments:0});
  }
  pass('M06_PAYMENT_AUTHORIZATION',{pos:paid,screenshot:await shot(director,'06-c04-payment-authorizations')});
  return finished.map(x=>({...x,payment_authorization:paid.find(y=>y.po_id===x.po_id)}));
 }
 pass('HUB_VENDOR_SIMULATION',{pos:finished,screenshot:await shot(director,'06-local-vendor')});
 if(scenario==='N12')return edge();
 if(scenario==='N14')return {pos:finished,receiptEdge:true};
 return finished;
}
module.exports={run,quoteFor,simulatedPayload,matchesSimulation,dossierFactory};
