/** @komerce-arch-lite
 * @role v44-d1-final-cash-complement
 * @domain payment
 * @layer test
 * @owner backend-core
 * @purpose Prove fresh relay-held cash independently of D1 historical administrator collections.
 * @impact-areas staging-only, payment, dashboard
 * @db-write market_cash_destinations, audit via canonical service only
 */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const {chromium}=require('playwright');
const db=require('../../db');
const {confirmTarget}=require('./target-guard');
const {readSellable}=require('./canonical/m03-prereq');
const {v44CashAction}=require('./canonical/actors/v44-relay-cash');
const {humanClick}=require('./canonical/actors/human-gestures');
const {reconcileMovements}=require('./v44-r4-cash');
const {resolveAuthorization}=require('../../services/market-delegation-service');
const custody=require('../../services/cash-custody-service');
const BASE='https://komerce-backend-production.up.railway.app';
const SHA='815504dce5c30096296921d43119633e431d08b1';
const TITLE='[staging-op] v44-dashboard-d1-final-cash-815504dc';
const MARKETS=['KM','CM','CG'];
const HISTORICAL=['KM-TE01-AW201','KM-TE01-AW202','CM-EX01-AED01','CM-EX01-BWP01','CG-BR01-AJX01','CG-BR01-BAY01'];
const report={schema:'v44-d1-final-cash/1',runtime:SHA,source_run:'47861228448',diagnostic_run:'47868579770',production_permitted:false,external_payment:false,orders:[],verdict:'NOT_PROVEN',limits:['Complementary staging cash only. No retroactive reassignment, no logistics replay, no original D1 cash closure claim. Native cash collection; custody API and PostgreSQL; final V44 dashboard reconciliation required separately.']};
const save=()=>fs.writeFileSync('v44-d1-final-cash.json',JSON.stringify(report,null,2)+'\n');
const q=async(s,p=[]) => (await db.query(s,p)).rows;
const one=(a,label)=>{assert.equal(a.length,1,label);return a[0];};
const same=(a,b)=>assert.deepEqual(a,b,'HISTORICAL_OR_PREWRITE_DRIFT');
const marked=async id=>assert.equal((await q('SELECT user_id FROM e2e_test_accounts WHERE user_id=$1',[id])).length,1,'RECIPE_ACTOR_REQUIRED');
const baseFor=market=>'/api/admin/workspaces/accounting/market/'+market;
async function guard(){
 assert.equal(process.env.KOMERCE_ENV,'staging');assert.equal(process.env.KOMERCE_TARGET_ENV,'staging');
 assert.equal(process.env.STAGING_BASE_URL,BASE);assert.equal(process.env.EXPECTED_RAILWAY_ENVIRONMENT,'staging');
 assert.equal(process.env.GITHUB_REPOSITORY,'SamyrFateh/komerce-backend');assert.equal(process.env.GITHUB_REF,'refs/heads/main');
 assert.equal(process.env.GITHUB_EVENT_NAME,'issues');assert.equal(process.env.GITHUB_ACTOR,process.env.GITHUB_REPOSITORY_OWNER);
 assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');assert.equal(process.env.D1_ISSUE_TITLE,TITLE);
 const t=await confirmTarget({db});assert.ok(t.confirmed);assert.equal(t.fingerprint,'8acbf99fef010c23eac7d252','STAGING_DB_PIN');
 assert.equal(one(await q('SHOW default_transaction_read_only'),'DB_READ_ONLY').default_transaction_read_only,'on');
 const r=await fetch(BASE+'/health/version',{redirect:'error',signal:AbortSignal.timeout(10000)});assert.equal(r.status,200);assert.equal((await r.json()).commit,SHA,'RUNTIME_SHA');
}
async function request(ctx,path,method='GET',data,headers={}){
 assert.ok(path.startsWith('/api/')&&!path.includes('..'),'API_PATH');
 const r=await ctx.request.fetch(path,{method,data,headers:{Origin:BASE,...headers},maxRedirects:0,timeout:30000});
 return {status:r.status(),body:await r.json().catch(()=>({}))};
}
async function login(browser,prefix,role){
 const email=process.env[prefix+'_EMAIL'],password=process.env[prefix+'_PASSWORD'];
 if(!email||!password)return null;
 const ctx=await browser.newContext({baseURL:BASE});
 try{
  const a=await request(ctx,'/api/auth/login','POST',{email,password});assert.equal(a.status,200,'LOGIN_'+prefix);
  const me=await request(ctx,'/api/auth/me');assert.equal(me.status,200);assert.equal(me.body.role,role);await marked(me.body.id);
  return {ctx,id:me.body.id,role,prefix};
 }catch(e){await ctx.close();throw e;}
}
async function permissions(a,market){
 const r=await request(a.ctx,baseFor(market)+'/custody/actions');
 if(r.status===403)return {};
 assert.equal(r.status,200,'CUSTODY_ACTIONS_HTTP');assert.equal(r.body.market,market);assert.equal(r.body.actor?.id,a.id);return r.body.actions||{};
}
async function historical(){
 return q("SELECT o.reference,o.status::text,o.payment_status::text,c.id AS collection_id,c.collected_by,c.amount_kmf::text FROM orders o LEFT JOIN cash_collections c ON c.order_id=o.id WHERE o.reference=ANY($1::text[]) ORDER BY o.reference",[HISTORICAL]);
}
const movements=(holder,marketId)=>q('SELECT source,ref_id,deposit_id,delta_kmf::text FROM cash_custody_movements WHERE holder_id=$1 AND market_id=$2 ORDER BY occurred_at,ref_id',[holder,marketId]);
async function prequalify(browser,market,staff){
 const holder=await login(browser,'E2E_AGENT_RELAIS_'+market,'agent_relais');assert.ok(holder,'RELAY_ACTOR_MISSING');
 const m=one(await q("SELECT id FROM markets WHERE code=$1 AND is_active",[market]),'ACTIVE_MARKET');
 const relay=one(await q("SELECT r.id FROM users u JOIN relais r ON r.id=u.relais_id WHERE u.id=$1 AND r.market_id=$2 AND r.is_active",[holder.id,m.id]),'RELAY_MARKET_SCOPE');
 assert.equal((await permissions(holder,market)).declare,true,'DECLARER_REQUIRED');
 const actors=[];
 for(const a of staff){
  if(a.id===holder.id||actors.some(x=>x.id===a.id))continue;
  actors.push({...a,actions:await permissions(a,market)});
 }
 const pair=actors.flatMap(a=>actors.filter(b=>a.id!==b.id&&a.actions.receive===true&&b.actions.review===true).map(b=>[a,b]))[0];
 assert.ok(pair,'INDEPENDENT_RECEIVER_REVIEWER_REQUIRED_'+market);
 const history=await movements(holder.id,m.id);
 assert.equal(history.reduce((s,x)=>s+Math.round(Number(x.delta_kmf)*100),0),0,'FRESH_HOLDER_BALANCE_NOT_ZERO');
 assert.equal((await q("SELECT id FROM cash_deposits WHERE agent_id=$1 AND market_id=$2 AND status='pending'",[holder.id,m.id])).length,0,'PENDING_DEPOSIT');
 const existing=await q("SELECT id,kind,currency,label,status,payment_account_id,proposed_by,activated_by FROM market_cash_destinations WHERE market_id=$1 AND status='ACTIVE' AND currency='KMF' AND label ~* '(SIM[- ]STAGING|RECETTE|E2E)' AND payment_account_id IS NULL ORDER BY id",[m.id]);
 assert.ok(existing.length<=1,'AMBIGUOUS_TEST_DESTINATION');
 if(existing.length){await marked(existing[0].proposed_by);await marked(existing[0].activated_by);assert.notEqual(existing[0].proposed_by,existing[0].activated_by);}
 const managers=[];
 if(!existing.length){
  const candidates=await q("SELECT DISTINCT u.id FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id WHERE u.role::text IN ('admin','finance','market_operator') ORDER BY u.id");
  for(const a of candidates){
   try{const auth=await resolveAuthorization(db,{userId:a.id,marketCode:market,requiredCapability:'cash_control.policy.manage'});assert.equal(auth.market_id,m.id);managers.push(a.id);}
   catch(e){if(!['MARKET_MEMBERSHIP_REQUIRED','MARKET_CAPABILITY_REQUIRED','MARKET_CAPABILITY_OUTSIDE_CEILING'].includes(e.code))throw e;}
  }
  assert.ok(managers.length>=2,'TWO_DESTINATION_MANAGERS_REQUIRED_'+market);
 }
 return {market,marketId:m.id,relayId:relay.id,holder,receiver:pair[0],reviewer:pair[1],history,destination:existing[0]?.id||null,managers};
}
async function destination(s){
 if(s.destination)return s.destination;
 await guard();
 const c=await db.getClient();
 try{
  await c.query('BEGIN READ WRITE');
  await c.query("SELECT pg_advisory_xact_lock(hashtext($1))",['D1-FINAL-CASH-'+s.market]);
  const label='SIM-STAGING RECETTE D1 COMPLEMENT '+s.market+' KMF',account_ref='SIM-STAGING-D1-'+s.market+'-NO-BANK';
  assert.equal((await c.query('SELECT id FROM market_cash_destinations WHERE market_id=$1 AND account_ref=$2',[s.marketId,account_ref])).rows.length,0,'DESTINATION_REPLAY');
  const p=await custody.proposeDestination(c,{userId:s.managers[0],marketCode:s.market,payload:{kind:'BANK',currency:'KMF',label,account_ref}});
  const a=await custody.transitionDestination(c,{userId:s.managers[1],marketCode:s.market,destinationId:p.id,verb:'activate'});
  assert.equal(a.status,'ACTIVE');assert.equal(a.currency,'KMF');await guard();await c.query('COMMIT');return a.id;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
async function newOrder(browser,s,out){
 const ctx=await browser.newContext({baseURL:BASE});
 try{
  const email='v44-d1-final-'+process.env.GITHUB_RUN_ID+'-'+s.market.toLowerCase()+'@example.com';
  assert.equal((await q('SELECT id FROM users WHERE email=$1',[email])).length,0,'BUYER_REPLAY');
  let phone;
  for(let n=100;n<=199;n++){const p='+1202555'+String(n).padStart(4,'0');if(!(await q('SELECT 1 FROM users WHERE phone=$1 OR whatsapp_phone=$1 LIMIT 1',[p])).length){phone=p;break;}}
  assert.ok(phone,'FICTIONAL_PHONE_POOL_EXHAUSTED');
  await guard();
  const a=await request(ctx,'/api/auth/register','POST',{email,full_name:'V44 Cash Complement '+s.market,phone,password:crypto.randomBytes(24).toString('hex'),currency_pref:'KMF'});
  assert.equal(a.status,201,'BUYER_REGISTER');assert.equal(a.body.user?.role,'client');
  const products=(await readSellable(db,s.market)).filter(p=>p.source_key&&p.import_ready&&p.price>0&&p.local_available<1).sort((a,b)=>a.price-b.price||a.product_ref.localeCompare(b.product_ref));
  let chosen;
  for(const p of products.slice(0,8)){
   const skus=await q('SELECT variant_combo FROM product_skus WHERE product_id=$1 AND is_active=TRUE AND stock>=1 ORDER BY id LIMIT 1',[p.id]);
   if(!skus.length)continue;
   const body={items:[{product_id:p.id,quantity:1,variant_combo:skus[0].variant_combo}],relais_id:s.relayId,payment_mode:'cash_relais',use_wallet:false,display_market_code:s.market,pickup_code_recipient:'buyer'};
   const r=await request(ctx,'/api/orders/preview','POST',body);
   if(r.status===200&&r.body.market_code===s.market&&Number.isSafeInteger(Number(r.body.total_kmf))&&Number(r.body.total_kmf)>0){chosen={body,amount:Number(r.body.total_kmf)};break;}
  }
  assert.ok(chosen,'NO_EXACT_RELAY_QUOTE');await guard();
  const key=crypto.createHash('sha256').update(email).digest('hex');
  out.phase='ORDER_CREATE_STARTED';save();
  const r=await request(ctx,'/api/orders','POST',{...chosen.body,expected_total_kmf:chosen.amount},{'Idempotency-Key':key});
  assert.equal(r.status,201,'ORDER_CREATE_HTTP');const id=r.body.order?.id;
  out.order_id=id;out.reference=r.body.order?.reference;save();
  const o=one(await q("SELECT o.id,o.reference,o.user_id,o.relais_id,o.market_id,o.total_kmf::text,o.status::text,o.payment_status::text,o.payment_mode::text,o.simulation_scope,m.code AS market FROM orders o JOIN markets m ON m.id=o.market_id WHERE o.id=$1",[id]),'NEW_ORDER');
  assert.equal(o.user_id,a.body.user.id);assert.equal(o.reference,out.reference);assert.equal(o.market,s.market);assert.equal(o.relais_id,s.relayId);assert.equal(o.market_id,s.marketId);assert.equal(o.status,'pending');assert.equal(o.payment_status,'pending');assert.equal(o.payment_mode,'cash_relais');assert.equal(o.simulation_scope,null);assert.equal(Number(o.total_kmf),chosen.amount);assert.ok(!HISTORICAL.includes(o.reference));
  return o;
 }finally{await ctx.close();}
}
async function capture(s,o,out){
 const path='/api/admin/workspaces/operations/market/'+s.market+'/orders/'+o.reference+'/confirm-cash';
 let sent=0,blocked=0;
 const page=await s.holder.ctx.newPage();
 await page.route('**/*',route=>{
  const r=route.request(),u=new URL(r.url());
  if(u.origin!==BASE){blocked++;return route.abort();}
  if(['GET','HEAD','OPTIONS'].includes(r.method()))return route.continue();
  if(r.method()==='POST'&&u.pathname===path&&sent===0){sent++;return route.continue();}
  blocked++;return route.abort();
 });
 try{
  const action=await v44CashAction(page,{base:BASE,order:o,actor:s.holder,resume:true});
  await guard();same(await movements(s.holder.id,s.marketId),s.history);
  out.phase='CASH_CAPTURE_STARTED';save();
  const pending=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===path,{timeout:25000});
  await humanClick(null,action,{mutation:{path,statuses:[200]}});assert.equal((await pending).status(),200);assert.equal(sent,1);assert.equal(blocked,0);
  const c=one(await q("SELECT cc.id,cc.amount_kmf::text,cc.collected_by,cc.relais_id,o.payment_status::text FROM cash_collections cc JOIN orders o ON o.id=cc.order_id WHERE o.id=$1 AND (SELECT count(*) FROM cash_confirmation_controls x WHERE x.order_id=o.id AND x.state='CONFIRMED')=1",[o.id]),'EXACT_CONFIRMED_COLLECTION');
  assert.equal(c.collected_by,s.holder.id);assert.equal(c.relais_id,s.relayId);assert.equal(c.payment_status,'paid');assert.equal(Number(c.amount_kmf),Number(o.total_kmf));
  const read=await request(s.holder.ctx,'/api/relay/orders?view=counter&market='+s.market+'&reference='+encodeURIComponent(o.reference)+'&limit=100');
  assert.equal(read.status,200);assert.equal(one(read.body.orders.filter(r=>r.id===o.id&&r.reference===o.reference),'RELAY_ORDER_READBACK').payment_status,'paid');
  const rec=reconcileMovements(await movements(s.holder.id,s.marketId),c,null,[],0);
  assert.equal(rec.baseline_kmf,0);assert.equal(rec.history_count,s.history.length);out.collection_id=c.id;out.amount_kmf=Number(c.amount_kmf);out.capture='V44_CHROMIUM_API_PG_PASS';save();return c;
 }finally{await page.close();}
}
async function settle(s,o,c,out){
 const base=baseFor(s.market),amount=Number(c.amount_kmf),reference='SIM-STAGING-D1-FINAL-'+o.reference;
 assert.ok(s.destination);assert.notEqual(s.holder.id,s.receiver.id);assert.notEqual(s.receiver.id,s.reviewer.id);assert.notEqual(s.holder.id,s.reviewer.id);
 const d=one(await q("SELECT id,status,currency,payment_account_id FROM market_cash_destinations WHERE id=$1 AND market_id=$2",[s.destination,s.marketId]),'DESTINATION');
 assert.equal(d.status,'ACTIVE');assert.equal(d.currency,'KMF');assert.equal(d.payment_account_id,null);
 const depositRows=()=>q("SELECT id,deposit_ref,agent_id,market_id,movement_kind,destination_id,amount_kmf::text,status,reference FROM cash_deposits WHERE agent_id=$1 AND market_id=$2 AND (status='pending' OR reference=$3)",[s.holder.id,s.marketId,reference]);
 assert.equal((await depositRows()).length,0,'DEPOSIT_ALREADY_STARTED');
 const baseHistory=reconcileMovements(await movements(s.holder.id,s.marketId),c,null,[],0);
 let deposit=null,receipts=[];
 const mutate=async(actor,authority,step,path,body)=>{
  await guard();assert.equal((await permissions(actor,s.market))[authority],true,'AUTHORITY_DRIFT_'+authority);
  out.phase=step+'_STARTED';save();
  const r=await request(actor.ctx,path,'POST',body,{'Idempotency-Key':crypto.randomUUID(),'X-Custody-Actor':actor.id});assert.equal(r.status,201,step+'_HTTP');return r.body;
 };
 await mutate(s.holder,'declare','DECLARE',base+'/deposits',{destination_id:s.destination,declared_currency:'KMF',declared_amount:amount,reference});
 deposit=one(await depositRows(),'DEPOSIT_READBACK');assert.equal(deposit.reference,reference);assert.equal(deposit.destination_id,s.destination);assert.equal(deposit.movement_kind,'FINAL');assert.equal(deposit.status,'pending');assert.equal(Number(deposit.amount_kmf),amount);out.deposit_ref=deposit.deposit_ref;out.phase='DECLARED';save();
 const verify=(n)=>reconcileMovements(movementsCache,c,deposit,receipts,n);
 let movementsCache=await movements(s.holder.id,s.marketId);assert.equal(verify(1).history_sha256,baseHistory.history_sha256);
 const ref=base+'/custody/'+encodeURIComponent(deposit.deposit_ref),proof=reference+'-RECEIPT';
 const readReceipts=()=>q("SELECT id,kind,actor_id,amount_kmf::text,received_amount::text,proof_ref,reverses_id FROM cash_custody_receipts WHERE deposit_id=$1 ORDER BY created_at,id",[deposit.id]);
 const r=await mutate(s.receiver,'receive','RECEIVE',ref+'/receipt',{outcome:'received',received_amount:amount,proof_ref:proof});assert.equal(r.result?.state,'TO_CONTROL');
 receipts=await readReceipts();assert.equal(receipts.length,1);assert.equal(receipts[0].kind,'RECEIVED');assert.equal(receipts[0].actor_id,s.receiver.id);assert.equal(Number(receipts[0].amount_kmf),amount);assert.equal(receipts[0].proof_ref,proof);assert.equal(receipts[0].reverses_id,null);
 movementsCache=await movements(s.holder.id,s.marketId);assert.equal(verify(2).history_sha256,baseHistory.history_sha256);out.phase='RECEIVED';save();
 const z=await mutate(s.reviewer,'review','CONTROL',ref+'/control',{controlled_kmf:amount});assert.equal(z.result?.state,'CLOSED');
 receipts=await readReceipts();assert.equal(receipts.length,2);assert.equal(receipts[1].kind,'CONTROL');assert.equal(receipts[1].actor_id,s.reviewer.id);assert.equal(Number(receipts[1].amount_kmf),amount);assert.equal(receipts[1].reverses_id,null);
 deposit=one(await depositRows(),'CLOSED_DEPOSIT');assert.equal(deposit.status,'verified');
 movementsCache=await movements(s.holder.id,s.marketId);const final=verify(3);assert.equal(final.history_sha256,baseHistory.history_sha256);assert.equal(final.balance_kmf,0);assert.equal(final.own_balance_kmf,0);
 const w=await request(s.reviewer.ctx,base);assert.equal(w.status,200);assert.equal(w.body.scope.code,s.market);
 const transfer=one(w.body.custody.transfers.filter(t=>t.deposit_ref===deposit.deposit_ref),'FINAL_API_TRANSFER');assert.equal(transfer.state,'CLOSED');assert.equal(Number(transfer.amount_kmf),amount);
 out.reconciliation=final;out.phase='CLOSED';out.verdict='COMPLEMENT_CASH_API_PG_PASS';save();
}
async function main(){
 await guard();const baseline=await historical();assert.equal(baseline.length,6);assert.equal(baseline.filter(o=>o.payment_status==='paid').length,5);
 const browser=await chromium.launch();
 try{
  const staff=[];
  for(const [p,role] of [['E2E_ADMIN','admin'],['E2E_FINANCE','finance'],['E2E_MARKET_OPERATOR_KM','market_operator'],['E2E_MARKET_OPERATOR_CM','market_operator'],['E2E_MARKET_OPERATOR_CG','market_operator'],['E2E_MARKET_OPERATOR','market_operator']]){
   const a=await login(browser,p,role);if(a)staff.push(a);
  }
  const scopes=[];
  for(const market of MARKETS){
   const out={market,verdict:'NOT_PROVEN'};report.orders.push(out);save();
   try{scopes.push({s:await prequalify(browser,market,staff),out});out.prequalification='PASS';}
   catch(e){out.prequalification='BLOCKED';out.reason=String(e.message).slice(0,160);}save();
  }
  // All accounts and authority pairs are checked before the first business mutation.
  // Independent qualified markets may proceed; no partial state is replayed.
  for(const {s,out} of scopes){
   try{same(await historical(),baseline);s.destination=await destination(s);out.destination_id=s.destination;save();
    const o=await newOrder(browser,s,out);const c=await capture(s,o,out);await settle(s,o,c,out);same(await historical(),baseline);
   }catch(e){out.verdict='BLOCKED_RECONCILE_NO_RETRY';out.reason=String(e.message).slice(0,160);save();}
  }
  same(await historical(),baseline);await guard();
  report.verdict=report.orders.every(x=>x.verdict==='COMPLEMENT_CASH_API_PG_PASS')?'D1_COMPLEMENT_CASH_PASS_NOT_GLOBAL_D1':'D1_COMPLEMENT_CASH_INCOMPLETE';if(report.verdict.endsWith('INCOMPLETE'))process.exitCode=1;save();
 }finally{await browser.close();}
}
main().catch(e=>{report.verdict='BLOCKED_RECONCILE_NO_RETRY';report.reason=String(e.message).slice(0,160);process.exitCode=1;}).finally(async()=>{save();await db.pool.end();});
