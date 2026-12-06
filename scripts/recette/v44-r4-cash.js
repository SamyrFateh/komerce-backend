/** @komerce-arch-lite
 * @role v44-r4-cash
 * @domain payment
 * @layer test
 * @owner backend-core
 * @purpose Verify isolated M01 cash custody, final receipt and independent control via V44 only.
 * @db-read orders, parcels, parcel_items, cash_collections, cash_confirmation_controls, cash_deposits, cash_custody_receipts, cash_custody_movements, market_cash_destinations, markets
 * @db-write none
 * @impact-areas staging-only, payment
 */
'use strict';
const {isDeepStrictEqual}=require('node:util');
const {createHash}=require('node:crypto');
const {humanClick,humanSelect}=require('./canonical/actors/human-gestures');
const BASE='https://komerce-backend-production.up.railway.app';
const API='/api/admin/workspaces/accounting/market/KM';
const freshReference = c => { const ref=c?.order_reference; check(typeof ref==='string' && /^K[A-Za-z0-9]{6}$/.test(ref) && ref!=='KZSJS56','FRESH_REFERENCE_REQUIRED'); return ref; };
const cashReference = c => 'SIM-STAGING-R4-' + freshReference(c) + '-CASH';
const receiptProof = c => cashReference(c) + '-RECEIPT';
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const check=(condition,code)=>{if(!condition)throw Error('V44_R4_CASH_'+code)};
const STEPS=Object.freeze([
 {key:'cash-declare',role:'agent_relais',authority:'declare',action:'create-cash-deposit',state:'AWAITING_PROOF'},
 {key:'cash-receive',role:'finance',authority:'receive',action:'record-custody-receipt',state:'TO_CONTROL'},
 {key:'cash-control',role:'admin',authority:'review',action:'control-final-reception',state:'CLOSED'},
]);
// The role label does not confer custody rights. Use only a configured, marked
// recipe account already authorized by the canonical market delegation service.
async function selectCashActor(db,step,env=process.env,authorize=require('../../services/market-delegation-service').resolveAuthorization,excluded=[]){
 if(step.authority==='declare')return {prefix:'E2E_AGENT_RELAIS_',role:'agent_relais'};
 const review=step.authority==='review';
 const operators=[['E2E_MARKET_OPERATOR_KM_','market_operator'],['E2E_MARKET_OPERATOR_','market_operator']];
 const candidates=review?[['E2E_ADMIN_','admin'],...operators]:[['E2E_FINANCE_','finance'],...operators];
 const requiredCapability=review?'finance.act':'cash.custody.receive';
 for(const [prefix,role] of candidates){
  if(!env[prefix+'EMAIL']||!env[prefix+'PASSWORD'])continue;
  const {rows}=await db.query('SELECT u.id FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id WHERE lower(u.email)=lower($1) AND u.role::text=$2',[env[prefix+'EMAIL'],role]);
  if(rows.length!==1||!UUID.test(rows[0].id||''))continue;
  const id=rows[0].id;
  if(excluded.includes(id))continue;
  try{
   await authorize(db,{userId:id,marketCode:'KM',requiredCapability});
   return {prefix,role,id};
  }catch(error){
   if(!['MARKET_MEMBERSHIP_REQUIRED','MARKET_CAPABILITY_REQUIRED','MARKET_CAPABILITY_OUTSIDE_CEILING'].includes(error.code))throw error;
  }
 }
 throw Error(review?'V44_R4_CASH_NO_AUTHORIZED_RECIPE_REVIEWER':'V44_R4_CASH_NO_AUTHORIZED_RECIPE_RECEIVER');
}
async function selectCashPair(db,env=process.env,authorize){
 const excluded=[];
 while(true){
  let receiver;
  try{receiver=await selectCashActor(db,STEPS[1],env,authorize,excluded)}
  catch(e){if(excluded.length&&e.message==='V44_R4_CASH_NO_AUTHORIZED_RECIPE_RECEIVER')throw Error('V44_R4_CASH_NO_INDEPENDENT_AUTHORIZED_PAIR');throw e}
  try{
   const reviewer=await selectCashActor(db,STEPS[2],env,authorize,[receiver.id]);
   return {receive:receiver,review:reviewer};
  }catch(e){
   if(e.message!=='V44_R4_CASH_NO_AUTHORIZED_RECIPE_REVIEWER')throw e;
   excluded.push(receiver.id);
  }
 }
}
function payload(step,destination,amount,c){
 check(STEPS.includes(step)&&UUID.test(destination||'')&&Number.isFinite(amount)&&amount>0&&Number(amount.toFixed(2))===amount,'PAYLOAD_INVALID');
 freshReference(c);
 if(step.key==='cash-declare')return {destination_id:destination,declared_currency:'KMF',declared_amount:amount,reference:cashReference(c)};
 if(step.key==='cash-receive')return {outcome:'received',received_amount:amount,proof_ref:receiptProof(c)};
 return {controlled_kmf:amount};
}
// Work in hundredths of KMF to compare sums without floating-point drift.
function cents(value){
 const str=String(value);
 check(/^-?\d+(?:\.\d{1,2})?$/.test(str),'INVALID_MOVEMENT_AMOUNT');
 const n=Math.round(Number(str)*100);
 check(Number.isSafeInteger(n),'INVALID_MOVEMENT_AMOUNT');
 return n;
}
function reconcileMovements(movements,collection,deposit,receipts,completed){
 const amount=cents(collection.amount_kmf);
 const own=movements.filter(m=>m.ref_id===collection.id||(deposit&&m.deposit_id===deposit.id));
 const history=movements.filter(m=>!own.includes(m));
 check(new Set(movements.map(m=>m.source+':'+m.ref_id)).size===movements.length,'DUPLICATE_MOVEMENT');
 check(own.length===(completed===3?2:1)&&own.filter(m=>m.source==='COLLECTION'&&m.ref_id===collection.id&&m.deposit_id==null&&cents(m.delta_kmf)===amount).length===1&&
 (completed!==3||own.filter(m=>m.source==='FINAL_CLOSURE'&&m.deposit_id===deposit.id&&m.ref_id===receipts[1].id&&cents(m.delta_kmf)===-amount).length===1),'OWN_CASH_MOVEMENT_DRIFT');
 const baseline=history.reduce((s,m)=>s+cents(m.delta_kmf),0);
 const total=movements.reduce((s,m)=>s+cents(m.delta_kmf),0);
 check(Number.isSafeInteger(baseline)&&Number.isSafeInteger(total)&&baseline>=0&&total===baseline+(completed===3?0:amount),'CASH_BALANCE_DRIFT');
 const history_sha256=createHash('sha256').update(JSON.stringify(history)).digest('hex');
 return {baseline_kmf:baseline/100,balance_kmf:total/100,history_count:history.length,history_sha256,own_balance_kmf:completed===3?0:amount/100};
}
function verifyHolding(workspace,snapshot){
 const holders=workspace.custody?.holders;
 check(Array.isArray(holders),'HOLDINGS_MISSING');
 const own=holders.filter(h=>h.holder_id===snapshot.collection.collected_by);
 check(own.length===(snapshot.balance>0?1:0)&&(!own.length||cents(own[0].balance_kmf)===cents(snapshot.balance)),'HOLDING_API_PG_DRIFT');
 if(workspace.scope?.relay_scoped===true)
  check(cents(workspace.summary?.held_kmf)===cents(snapshot.balance),'RELAY_BALANCE_API_PG_DRIFT');
}
async function cashSnapshot(db,c,destination,completed){
 // Cash custody depends on the confirmed collection, not the physical delivery stage.
 const rows=(await db.query(
  "SELECT cc.id,cc.amount_kmf,cc.collected_by,cc.relais_id,m.id AS market_id,o.user_id "+
  "FROM cash_collections cc JOIN orders o ON o.id=cc.order_id JOIN markets m ON m.id=o.market_id "+
  "WHERE o.id=$1 AND o.reference=$3 AND o.simulation_scope='G6-BUYER' AND o.payment_status='paid' "+
  "AND o.status NOT IN ('cancelled','refunded') AND m.code='KM' "+
  "AND EXISTS (SELECT 1 FROM parcels p WHERE p.order_id=o.id AND p.id=$2) "+
  "AND (SELECT count(*) FROM cash_confirmation_controls q WHERE q.order_id=o.id AND q.state='CONFIRMED')=1",
  [c.order_id,c.parcel_id,freshReference(c)])).rows;
 check(rows.length===1&&Number(rows[0].amount_kmf)>0&&UUID.test(rows[0].collected_by||''),'CONFIRMED_CASH_COLLECTION_REQUIRED');
 const collection=rows[0],amount=Number(collection.amount_kmf);
 const dest=(await db.query("SELECT id,label,currency,status FROM market_cash_destinations WHERE id=$1 AND market_id=$2",[destination,collection.market_id])).rows;
 check(dest.length===1&&dest[0].status==='ACTIVE'&&dest[0].currency==='KMF'&&/SIM[- ]STAGING|RECETTE|E2E/i.test(dest[0].label),'TEST_DESTINATION_REQUIRED');
 const deposits=(await db.query(
  "SELECT id,deposit_ref,agent_id,market_id,movement_kind,destination_id,amount_kmf,declared_amount,declared_currency,status,reference "+
  "FROM cash_deposits WHERE market_id=$1 AND agent_id=$2 AND (status='pending' OR reference=$3) ORDER BY id",
  [collection.market_id,collection.collected_by,cashReference(c)])).rows;
 check(deposits.length===(completed?1:0),'OTHER_PENDING_DEPOSIT_OR_REPLAY');
 const deposit=deposits[0];
 if(deposit)check(deposit.reference===cashReference(c)&&deposit.destination_id===destination&&deposit.movement_kind==='FINAL'&&
  deposit.declared_currency==='KMF'&&Number(deposit.amount_kmf)===amount&&Number(deposit.declared_amount)===amount&&
  deposit.status===(completed===3?'verified':'pending'),'DEPOSIT_DRIFT');
 const receipts=deposit?(await db.query(
  "SELECT id,kind,actor_id,amount_kmf,received_amount,received_currency,proof_ref,reverses_id FROM cash_custody_receipts WHERE deposit_id=$1 ORDER BY created_at,id",[deposit.id])).rows:[];
 check(receipts.length===Math.max(0,completed-1)&&(!receipts.length||(receipts[0].kind==='RECEIVED'&&
  receipts[0].actor_id!==collection.collected_by&&Number(receipts[0].amount_kmf)===amount&&Number(receipts[0].received_amount)===amount&&
  receipts[0].received_currency==='KMF'&&receipts[0].proof_ref===receiptProof(c)&&receipts[0].reverses_id==null))&&
  (completed!==3||(receipts[1].kind==='CONTROL'&&receipts[1].actor_id!==collection.collected_by&&
  receipts[1].actor_id!==receipts[0].actor_id&&Number(receipts[1].amount_kmf)===amount&&receipts[1].reverses_id==null)),'RECEIPT_CONTROL_DRIFT');
 const movements=(await db.query(
  'SELECT source,ref_id,deposit_id,delta_kmf FROM cash_custody_movements WHERE holder_id=$1 AND market_id=$2 ORDER BY occurred_at,ref_id',
  [collection.collected_by,collection.market_id])).rows;
 const reconciliation=reconcileMovements(movements,collection,deposit,receipts,completed);
 return {collection,destination:dest[0],deposit:deposit||null,receipts,movements,balance:reconciliation.balance_kmf,reconciliation};
}
async function readJson(page,path){
 const response=await page.request.get(path,{maxRedirects:0});
 check(response.ok(),'READ_REFUSED');
 return response.json();
}
async function cash({db,page,blocked,checkpoint,runtime,destination,step,selectedActor}){
 const completed=STEPS.indexOf(step);
 check(completed>=0&&UUID.test(destination||''),'MODE_DESTINATION_INVALID');
 const actor=await readJson(page,'/api/auth/me');
 check(actor.role===(selectedActor?.role||step.role)&&UUID.test(actor.id||'')&&(!selectedActor?.id||actor.id===selectedActor.id),'ACTOR_INVALID');
 const before=await cashSnapshot(db,checkpoint,destination,completed);
 const {collection,deposit,receipts}=before,amount=Number(collection.amount_kmf);
 check(completed===0?actor.id===collection.collected_by:actor.id!==collection.collected_by&&
  (completed!==2||actor.id!==receipts[0].actor_id),'INDEPENDENT_ACTOR_REQUIRED');
 const authority=await readJson(page,API+'/custody/actions');
 check(authority.market==='KM'&&authority.actor?.id===actor.id&&authority.actor.role===actor.role&&authority.actions?.[step.authority]===true,'AUTHORITY_REFUSED');
 const workspace=await readJson(page,API),custody=workspace.custody;
 check(workspace.scope?.code==='KM'&&Array.isArray(custody?.transfers),'WORKSPACE_SCOPE');
 verifyHolding(workspace,before);
 const expected=payload(step,destination,amount,checkpoint);
 const cashRoot=page.locator('[data-v44-custody]');
 const market=page.locator('#market');
 if(await market.count()===1&&await market.inputValue()!=='KM'){
  await humanSelect(page,market,'KM');
 }
 await cashRoot.waitFor({state:'visible',timeout:25000});
 let control,answers,confirmPattern;
 if(completed===0){
  const targets=[...(custody.recipients||[]).filter(r=>r.user_id!==actor.id).map(r=>({id:r.user_id})),
   ...(custody.destinations||[]).filter(d=>d.status==='ACTIVE')];
  const index=targets.findIndex(t=>t.id===destination);
  check(index>=0&&targets.filter(t=>t.id===destination).length===1,'DESTINATION_NOT_OFFERED');
  control=cashRoot.locator('[data-workspace-action="create-cash-deposit"]');
  answers=[String(index+1),'KMF',String(amount),cashReference(checkpoint),''];
  confirmPattern=/Annoncer/;
 }else{
  const projected=custody.transfers.filter(t=>t.deposit_ref===deposit.deposit_ref);
  check(projected.length===1&&projected[0].state===(completed===1?'AWAITING_PROOF':'TO_CONTROL')&&
   projected[0].remitter_id===collection.collected_by&&Number(projected[0].amount_kmf)===amount,'TRANSFER_PROJECTION_DRIFT');
  // The relative has locator must not contain the enclosing cashRoot.
  // Wait for the asynchronous native workspace render before checking uniqueness.
  const row=cashRoot.locator('tbody tr').filter({has:page.getByText(deposit.deposit_ref,{exact:true})});
  await row.first().waitFor({state:'visible',timeout:25000});
  check(await row.count()===1,'DEPOSIT_ROW_AMBIGUOUS');
  control=row.locator('[data-workspace-action="'+step.action+'"]');
  answers=completed===1?[String(amount),receiptProof(checkpoint)]:[String(amount)];
  confirmPattern=completed===1?/réception|reçu/i:/contrôl|clôtur/i;
 }
 check(await control.count()===1&&await control.isEnabled(),'ACTION_UNAVAILABLE');
 const endpoint=BASE+API+(completed===0?'/deposits':'/custody/'+encodeURIComponent(deposit.deposit_ref)+'/'+(completed===1?'receipt':'control'));
 let key=null,sent=false,dialogError=false;
 const dialog=async d=>{
  if(d.type()==='prompt'&&answers.length)return d.accept(answers.shift());
  if(d.type()==='confirm'&&!answers.length&&confirmPattern.test(d.message()))return d.accept();
  dialogError=true;return d.dismiss();
 };
 const handler=async route=>{
  const request=route.request();
  if(request.method()!=='POST')return route.fallback();
  let body;try{body=request.postDataJSON()}catch(_){}
  const headers=request.headers();
  if(!sent&&!dialogError&&!answers.length&&isDeepStrictEqual(body,expected)&&
   UUID.test(headers['idempotency-key']||'')&&headers['x-custody-actor']===actor.id){
   sent=true;key=headers['idempotency-key'];return route.continue();
  }
  blocked.push({method:request.method(),path:new URL(request.url()).pathname});return route.abort('blockedbyclient');
 };
 await runtime();
 check(isDeepStrictEqual(await cashSnapshot(db,checkpoint,destination,completed),before)&&blocked.length===0,'PREWRITE_DRIFT');
 page.on('dialog',dialog);await page.route(endpoint,handler);
 let result;
 try{
  const [response]=await Promise.all([page.waitForResponse(r=>r.url()===endpoint&&r.request().method()==='POST',{timeout:30000}),humanClick(page,control)]);
  const body=await response.json();
  check(sent&&!dialogError&&!answers.length&&response.ok()&&body.ok===true&&blocked.length===0,'HTTP_UNCONFIRMED');
  result=body.result;
 }finally{await page.unroute(endpoint,handler);page.off('dialog',dialog)}
 const proofPath=API+(completed===0?'/deposits':'/custody/'+(completed===1?'receipt':'control'))+'/operation/'+key;
 const proof=await readJson(page,proofPath);
 check(proof.actor_id===actor.id&&proof.market==='KM'&&proof.proof,'OPERATION_PROOF_MISSING');
 const after=await cashSnapshot(db,checkpoint,destination,completed+1);
 check(after.reconciliation.history_sha256===before.reconciliation.history_sha256&&after.reconciliation.history_count===before.reconciliation.history_count&&after.reconciliation.baseline_kmf===before.reconciliation.baseline_kmf&&cents(after.balance)===cents(before.balance)-(completed===2?cents(amount):0),'HISTORY_OR_DELTA_DRIFT');
 check(result?.deposit_ref===after.deposit.deposit_ref&&isDeepStrictEqual(after.collection,before.collection)&&
  isDeepStrictEqual(after.receipts.slice(0,before.receipts.length),before.receipts)&&
  (completed===0?result.kind==='FINAL'&&Number(result.amount_kmf)===amount:
   completed===1?result.state==='TO_CONTROL'&&result.receipt_id===after.receipts[0].id&&Number(result.received_kmf)===amount&&Number(result.discrepancy_kmf)===0:
   result.state==='CLOSED'&&result.control_id===after.receipts[1].id&&Number(result.controlled_kmf)===amount),'RESULT_PG_DRIFT');
 const feedback=cashRoot.locator('[data-workspace-feedback]');
 await feedback.filter({hasText:completed===0?'Remise annoncée':completed===1?'Réception enregistrée.':'Réception finale contrôlée'}).waitFor({timeout:20000});
 const reread=await readJson(page,API);
 verifyHolding(reread,after);
 const projection=(reread.custody?.transfers||[]).filter(t=>t.deposit_ref===after.deposit.deposit_ref);
 check(projection.length===1&&projection[0].state===step.state&&blocked.length===0,'API_PG_DRIFT');
 await runtime();
 return {verdict:'V44_R4_M01_CASH_STEP_API_PG_PASS',step:step.key,checkpoint,deposit_ref:after.deposit.deposit_ref,
  actor_id:actor.id,amount_kmf:amount,balance_kmf:after.balance,state:step.state,operation_key:key,
  reconciliation:after.reconciliation,before_balance_kmf:before.balance,external_payment_executed:false,order_payment_repeated:false};
}
async function prequalifyCash({db,browser,checkpoint,runtime,destination,login,navigateNative}){
 check(UUID.test(destination||''),'TEST_DESTINATION_REQUIRED');
 const before=await cashSnapshot(db,checkpoint,destination,0),actors=[];
 const pair=await selectCashPair(db);
 for(const step of STEPS){
  await runtime();
  const selected=pair[step.authority]||await selectCashActor(db,step);
  const {ctx,page,blocked}=await login(browser,selected.prefix,selected.role);
  try{
   const actor=await readJson(page,'/api/auth/me'),authority=await readJson(page,API+'/custody/actions');
   check(UUID.test(actor.id||'')&&actor.role===selected.role&&(!selected.id||actor.id===selected.id)&&authority.market==='KM'&&
    authority.actor?.id===actor.id&&authority.actor.role===actor.role,'AUTHORITY_SCOPE_'+step.role.toUpperCase());
   check(authority.actions?.[step.authority]===true,'AUTHORITY_REFUSED_'+step.authority.toUpperCase());
   check(!actors.some(a=>a.id===actor.id)&&(step.role==='agent_relais'?actor.id===before.collection.collected_by:actor.id!==before.collection.collected_by),'INDEPENDENT_ACTOR_REQUIRED');
   const workspace=await readJson(page,API);
   check(workspace.scope?.code==='KM'&&Array.isArray(workspace.custody?.transfers),'WORKSPACE_SCOPE');
   verifyHolding(workspace,before);
   if(step.role==='agent_relais'){
    const targets=(workspace.custody.destinations||[]).filter(d=>d.id===destination&&d.status==='ACTIVE'&&d.currency==='KMF');
    check(targets.length===1,'DESTINATION_NOT_OFFERED');
   }
   await navigateNative(page,BASE+'/admin#cash','V44_R4_NATIVE_CASH_UNAVAILABLE');
   await page.locator('[data-v44-custody]').waitFor({state:'visible',timeout:25000});
   check(blocked.length===0,'UNEXPECTED_UI_WRITE');
   actors.push({id:actor.id,role:actor.role,authority:step.authority});
  }finally{await ctx.close()}
 }
 await runtime();
 check(isDeepStrictEqual(await cashSnapshot(db,checkpoint,destination,0),before),'PREQUAL_CASH_DRIFT');
 return {verdict:'V44_R4_M01_CASH_PREQUAL_API_PG_READ_ONLY',step:'prequalify-cash',checkpoint,
  collection_id:before.collection.id,destination_id:destination,amount_kmf:Number(before.collection.amount_kmf),actors,
  isolated_cash:before.reconciliation.history_count===0,reconciliation:before.reconciliation,db_write:false,business_write:false};
}
module.exports={cash,cashSnapshot,prequalifyCash,payload,STEPS,selectCashActor,selectCashPair,reconcileMovements,verifyHolding};
