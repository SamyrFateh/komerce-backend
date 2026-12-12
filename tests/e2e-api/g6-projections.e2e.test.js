'use strict';
/**
 * @test-kind e2e
 * @test-runner jest
 * @test-requires postgres
 * G6 N30: canonical Order 360 and commercial dashboard readers versus actual PostgreSQL.
 * Scope: market-invariant filtering and identity; no UI claim.
 */
const {describeE2E,createCleanup,tag,uuid}=require('../helpers/e2eDbKit');
const {resolveOrder,loadOrder360}=require('../../services/order-360');
const {buildOrders,listOrderRecords}=require('../../services/dashboard-orders');
jest.setTimeout(60000);

describeE2E('G6 N30 — lecteurs canoniques',({db})=>{
 const q=(sql,args)=>db.query(sql,args);
 let cleanup;
 beforeEach(()=>{cleanup=createCleanup(db);});
 afterEach(async()=>{if(cleanup)await cleanup.run();});
 test('G6 N30 — même commande et montants que PG ; commande de recette visible par référence mais exclue des KPI commerciaux',async()=>{
  const {rows:[market]}=await q("SELECT id,code,name,currency FROM markets WHERE code='KM'");
  if(!market)throw Error('G6_FIXTURE_MARKET_MISSING_KM');
  const relay=uuid(),prefix=tag('n30'),ids=[uuid(),uuid()];
  await q("INSERT INTO relais(id,name,agent_name,phone,address,island,market_id) VALUES($1,$2,'E2E','+269000111','Test','Ngazidja',$3)",[relay,prefix,market.id]);
  cleanup.track('relais','id',relay);
  const snapshot=async()=> (await q('SELECT id,reference,status,payment_status,payment_mode,total_kmf,simulation_scope,market_id FROM orders WHERE id=ANY($1::uuid[]) ORDER BY id',[ids])).rows;
  for(const [i,scope] of [null,'RCT1'].entries()){
   const id=ids[i];
   // Cleanup LIFO: register parent first then the dependent rows.
   cleanup.trackSql("DELETE FROM orders WHERE id=$1",[id]);
   cleanup.trackSql("DELETE FROM order_status_history WHERE order_id=$1",[id]);
   await q("INSERT INTO orders(id,reference,relais_id,market_id,status,payment_status,payment_mode,total_kmf,total_eur,simulation_scope) VALUES($1,$2,$3,$4,'confirmed','pending','cash_relais',$5,2,$6)",[id,prefix+'-'+i,relay,market.id,1000+i*500,scope]);
  }
  const before=await snapshot();
  expect(before).toHaveLength(2);
  for(const row of before){
   const resolved=await resolveOrder(row.reference);
   expect(resolved.invalid).toBe(false);
   expect(resolved.order.id).toBe(row.id);
   const detail=await loadOrder360(resolved.order);
   expect(detail.order).toMatchObject({reference:row.reference,status:row.status,simulation_scope:row.simulation_scope,market:{code:market.code,currency:market.currency},payment:{status:row.payment_status,mode:row.payment_mode,total_kmf:Number(row.total_kmf)}});
  }
  const pg=(await q("SELECT status,count(*)::int AS n FROM orders WHERE market_id=$1 AND simulation_scope IS NULL GROUP BY status",[market.id])).rows;
  const counts=Object.fromEntries(pg.map(r=>[r.status,r.n]));
  const dashboard=await buildOrders({market});
  expect(dashboard.summary.total_orders).toBe(pg.reduce((n,r)=>n+r.n,0));
  for(const row of dashboard.lifecycle)expect(row.count).toBe(counts[row.status]||0);
  expect(dashboard.kpis.find(k=>k.key==='total_orders').value).toBe(dashboard.summary.total_orders);
  const list=await listOrderRecords({search:prefix},market);
  expect(list.pagination.total).toBe(1);
  expect(list.orders).toEqual([expect.objectContaining({reference:prefix+'-0',status:'confirmed',market_code:'KM'})]);
  expect(await snapshot()).toEqual(before);
 });
});
