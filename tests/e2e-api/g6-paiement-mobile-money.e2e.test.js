'use strict';
/**
 * @test-kind e2e
 * @test-runner jest
 * @test-requires postgres
 * G6 N10 L11: three provider/market contracts; only provider read is simulated.
 */
const {describeE2E,createCleanup,uuid,tag}=require('../helpers/e2eDbKit');
jest.setTimeout(30000);
const mockStatusQueue=[];
jest.mock('../../services/mobile-money/registry',()=>{
 const actual=jest.requireActual('../../services/mobile-money/registry');
 return {...actual,getAdapter(provider){
  const adapter=actual.getAdapter(provider);
  return {...adapter,isConfigured:()=>true,getStatus:async()=>{
   const next=mockStatusQueue.shift();
   if(!next)throw Error('G6 provider status queue exhausted');
   return next;
  }};
 }};
});
const mobileMoney=require('../../services/payment-mobile-money');
const markets=[['KM','kartapay','KMF'],['CM','orange_money','XAF'],['CG','mtn_momo','XAF']];
describeE2E('G6 paiement — Mobile Money',({db})=>{
 const q=(s,p)=>db.query(s,p);
 const user=uuid(),product=uuid(),fixtures={};
 let cleanup;
 beforeAll(async()=>{
  cleanup=createCleanup(db);
  await q("INSERT INTO users(id,full_name,email,phone,role) VALUES($1,'G6 Client',$2,$3,'client')",[user,tag('mm')+'@komerce.test','+2693'+Date.now().toString().slice(-7)]);
  cleanup.track('users','id',user);
  await q("INSERT INTO products(id,name,price_kmf,stock) VALUES($1,$2,10000,100)",[product,tag('mm-product')]);
  cleanup.track('products','id',product);
  for(const [code,provider,currency] of markets){
   const {rows:[market]}=await q('SELECT id,currency FROM markets WHERE code=$1',[code]);
   if(!market||market.currency!==currency)throw Error('G6_FIXTURE_MARKET_CURRENCY_'+code);
   const relay=uuid();
   await q("INSERT INTO relais(id,name,agent_name,phone,address,market_id) VALUES($1,$2,'G6 Agent','+269000111','Test',$3)",[relay,tag('mm-relay'),market.id]);
   cleanup.track('relais','id',relay);
   fixtures[code]={marketId:market.id,relay,provider,currency};
  }
 });
 afterEach(()=>{mockStatusQueue.length=0;});
 afterAll(async()=>{if(cleanup)await cleanup.run();});
 async function seed(code){
  const f=fixtures[code],orderId=uuid(),txId=uuid();
  await q("INSERT INTO orders(id,reference,user_id,market_id,relais_id,total_kmf,payment_mode,payment_status,status) VALUES($1,$2,$3,$4,$5,10000,'mobile_money','pending','pending')",[orderId,tag('mm-order'),user,f.marketId,f.relay]);
  cleanup.track('orders','id',orderId);
  cleanup.trackSql('DELETE FROM invoices WHERE order_id=$1',[orderId]);
  cleanup.trackSql('DELETE FROM order_items WHERE order_id=$1',[orderId]);
  cleanup.trackSql('DELETE FROM order_status_history WHERE order_id=$1',[orderId]);
  await q('INSERT INTO order_items(order_id,product_id,quantity,price_kmf) VALUES($1,$2,1,10000)',[orderId,product]);
  await q("INSERT INTO mobile_money_transactions(id,order_id,market_id,provider,currency,minor_unit,amount_minor,external_transaction_id,status,provider_status) VALUES($1,$2,$3,$4,$5,0,13334,$6,'pending','PENDING')",[txId,orderId,f.marketId,f.provider,f.currency,tag('mm-provider')]);
  cleanup.track('mobile_money_transactions','id',txId);
  cleanup.trackSql("DELETE FROM alerts WHERE entity_type='order' AND entity_id=$1",[orderId]);
  return {orderId,txId};
 }
 async function snapshot({orderId,txId}){
  const {rows:[order]}=await q('SELECT status,payment_status,confirmed_at FROM orders WHERE id=$1',[orderId]);
  const {rows:[tx]}=await q('SELECT status,provider_status,completed_at FROM mobile_money_transactions WHERE id=$1',[txId]);
  const {rows:[history]}=await q('SELECT count(*)::int AS n FROM order_status_history WHERE order_id=$1',[orderId]);
  return {order,tx,history:history.n};
 }
 test.each(markets.flatMap(([code,provider,currency])=>[[code,provider,currency,'amount_missing',{currency}],[code,provider,currency,'currency_missing',{amount:13334}]]))('G6 N10 L11 %s / %s / %s — %s : aucun encaissement',async(code,provider,currency,reason,fields)=>{
  const a=await seed(code),before=await snapshot(a);
  mockStatusQueue.push({status:'succeeded',providerStatus:'SUCCESSFUL',safePayload:{},...fields});
  await expect(mobileMoney.reconcileMobileMoneyTransaction(a.txId,{expectedProvider:provider})).rejects.toMatchObject({code:'mobile_money_payment_contract_mismatch'});
  expect(await snapshot(a)).toEqual(before);
  expect(before.order.payment_status).toBe('pending');
  const {rows}=await q("SELECT description FROM alerts WHERE entity_type='order' AND entity_id=$1 AND type='mobile_money_payment_contract_mismatch'",[a.orderId]);
  expect(rows).toHaveLength(1);
  expect(rows[0].description).toContain(reason);
 });
});
