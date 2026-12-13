'use strict';
/**
 * @test-kind e2e
 * @test-runner jest
 * @test-requires postgres
 * G6 delta 2: cash conservation and N32 authority on actual KM/CM/CG.
 * Dedicated disposable database only. No external calls.
 */
const request=require('supertest');
const {describeE2E,uuid,tag}=require('../helpers/e2eDbKit');
const {createMarketDelegationFixture,makeApp}=require('../helpers/marketDelegationE2EKit');
const deposits=require('../../services/cash-deposit-service');
const custody=require('../../services/cash-custody-service');
jest.setTimeout(60000);
const codes=['KM','CM','CG'];
const foreign=code=>codes.find(x=>x!==code);

describeE2E('G6 delta — garde cash et délégation',({db})=>{
 const q=(sql,args)=>db.query(sql,args);
 beforeAll(()=>{
  const url=new URL(process.env.DATABASE_URL);
  if(url.hostname!=='127.0.0.1'||url.port!=='5433'||url.pathname!=='/komerce_g6_test'||process.env.NODE_ENV!=='test'||process.env.KOMERCE_ENV!=='test')throw Error('G6_DEDICATED_LOOPBACK_DATABASE_REQUIRED');
 });
 test.each(codes)('G6 DELTA2 N32 %s — périmètre et droits de lecture/exécution',async(code)=>{
  const fx=await createMarketDelegationFixture(db,{actualCodes:[code,foreign(code)]});
  try {
   const app=makeApp([
    {mount:'/api/admin/workspaces/operations',modulePath:'../../routes/admin-operations-workspace'},
    {mount:'/api/admin/dashboard',modulePath:'../../routes/admin-dashboard-market'}
   ]);
   const path='/api/admin/workspaces/operations/market/';
   const before=await q("SELECT user_id,market_id,role,projected_from_membership_id FROM operator_market_scopes WHERE user_id=ANY($1::uuid[]) ORDER BY user_id,market_id",[[fx.managerA.id,fx.viewerA.id,fx.managerB.id]]);
   expect(before.rows).toHaveLength(3);
   expect(before.rows).toEqual(expect.arrayContaining([
    expect.objectContaining({user_id:fx.managerA.id,market_id:fx.marketA.id,role:'manager'}),
    expect.objectContaining({user_id:fx.viewerA.id,market_id:fx.marketA.id,role:'viewer'}),
    expect.objectContaining({user_id:fx.managerB.id,market_id:fx.marketB.id,role:'manager'})
   ]));
   for(const actor of [fx.managerA,fx.viewerA]){
    expect((await request(app).get(path+code).set('Authorization',actor.token)).status).toBe(200);
    expect((await request(app).get(path+foreign(code)).set('Authorization',actor.token)).status).toBe(403);
    const injected=await request(app).get(path+code).query({market_id:fx.marketB.id}).set('Authorization',actor.token);
    expect(injected.status).toBe(400);
    expect(injected.body.code).toBe('client_market_id_forbidden');
    const write=await request(app).post(path+code+'/orders/G6-NONEXISTENT/confirm-cash').set('Authorization',actor.token).send({});
    expect(write.status).toBe(403);
   }
   expect((await request(app).get(path+foreign(code)).set('Authorization',fx.managerB.token)).status).toBe(200);
   expect((await request(app).get(path+code).set('Authorization',fx.managerB.token)).status).toBe(403);
   const after=await q("SELECT user_id,market_id,role,projected_from_membership_id FROM operator_market_scopes WHERE user_id=ANY($1::uuid[]) ORDER BY user_id,market_id",[[fx.managerA.id,fx.viewerA.id,fx.managerB.id]]);
   expect(after.rows).toEqual(before.rows);
  } finally {await fx.cleanup.run();}
 });

 test.each(codes)('G6 DELTA2 CASH %s — conservation, contrôle indépendant et devise',async(code)=>{
  const fx=await createMarketDelegationFixture(db,{actualCodes:[code,foreign(code)]});
  const market=fx.marketA.id, currency=fx.marketA.currency;
  const agent=uuid(),relay=uuid(),order=uuid(),collection=uuid(),bank=uuid(),grant=uuid();
  const actors=[agent,fx.managerA.id,fx.viewerA.id,fx.managerB.id,fx.central.id,fx.outsider.id];
  const hold=id=>custody.holdingOf(db,id,market);
  const declare=(from,payload)=>deposits.createDeposit({agentId:from,marketId:market,payload});
  const receive=(actor,ref,amount,extra={})=>custody.recordReceipt(db,{actorId:actor,marketId:market,depositRef:ref,outcome:'received',receivedAmount:amount,...extra});
  const control=(actor,ref)=>custody.recordControl(db,{actorId:actor,marketId:market,depositRef:ref});
  const nominal=code==='KM'?12000:16000;
  const acceptedAmount=nominal*0.75;
  try {
   expect(currency).toBe(code==='KM'?'KMF':'XAF');
   await q("INSERT INTO relais(id,name,phone,address,market_id) VALUES($1,$2,'+269000555','Test G6',$3)",[relay,tag('cash-delta-relay'),market]);
   await q("INSERT INTO users(id,full_name,email,phone,role,relais_id) VALUES($1,'Agent G6',$2,$3,'agent_relais',$4)",[agent,tag('cash-delta-agent')+'@komerce.test','+2694'+String(Math.floor(1000000+Math.random()*9000000)),relay]);
   await q("INSERT INTO membership_capabilities(id,membership_id,capability,granted_by) VALUES($1,$2,'cash.custody.receive',$3)",[grant,fx.viewerAMembership.id,fx.central.id]);
   await q("INSERT INTO market_cash_destinations(id,market_id,kind,label,currency,account_ref,proposed_by) VALUES($1,$2,'BANK',$3,$4,$5,$6)",[bank,market,tag('bank'),currency,tag('account'),fx.managerA.id]);
   await q("UPDATE market_cash_destinations SET status='ACTIVE',activated_by=$2,activated_at=NOW() WHERE id=$1",[bank,fx.viewerA.id]);
   // Starting condition: cash collection already posted. Checkout and receipt
   // themselves have been qualified in the earlier M02 delta.
   await q("INSERT INTO orders(id,reference,relais_id,total_kmf,payment_mode,payment_status,market_id,status) VALUES($1,$2,$3,12000,'cash_relais','paid',$4,'collected')",[order,tag('cash-delta-order'),relay,market]);
   await q("INSERT INTO cash_collections(id,order_id,amount_kmf,collected_by,relais_id) VALUES($1,$2,12000,$3,$4)",[collection,order,agent,relay]);
   expect(await hold(agent)).toBe(12000);
   expect(await hold(fx.managerA.id)).toBe(0);
   await expect(declare(agent,{recipient_user_id:fx.managerB.id,declared_currency:currency,declared_amount:nominal})).rejects.toMatchObject({code:'custody_recipient_not_authorized'});
   const t=await declare(agent,{recipient_user_id:fx.managerA.id,declared_currency:currency,declared_amount:nominal});
   expect(t).toMatchObject({movement_kind:'TRANSFER',status:'pending',declared_currency:currency,market_id:market});
   expect(Number(t.amount_kmf)).toBe(12000);
   expect(await hold(agent)).toBe(12000);
   expect(await hold(fx.managerA.id)).toBe(0);
   await expect(receive(fx.managerB.id,t.deposit_ref,acceptedAmount,{marketId:fx.marketB.id})).rejects.toMatchObject({code:'custody_deposit_not_found'});
   expect((await q("SELECT id FROM cash_custody_receipts WHERE deposit_id=$1",[t.id])).rows).toEqual([]);
   expect(await receive(fx.managerA.id,t.deposit_ref,acceptedAmount)).toMatchObject({state:'ACCEPTED_PARTIAL',received_currency:currency,received_kmf:9000,discrepancy_kmf:3000});
   expect(await hold(agent)).toBe(3000);
   expect(await hold(fx.managerA.id)).toBe(9000);
   const f=await declare(fx.managerA.id,{destination_id:bank,declared_currency:currency,declared_amount:acceptedAmount});
   expect(f).toMatchObject({movement_kind:'FINAL',status:'pending',declared_currency:currency});
   expect(Number(f.amount_kmf)).toBe(9000);
   await expect(control(fx.central.id,f.deposit_ref)).rejects.toMatchObject({code:'custody_nothing_to_control'});
   await expect(receive(fx.managerA.id,f.deposit_ref,acceptedAmount,{proofRef:tag('self')})).rejects.toMatchObject({code:'custody_rule_violation'});
   const received=await receive(fx.viewerA.id,f.deposit_ref,acceptedAmount,{proofRef:tag('bordereau')});
   expect(received).toMatchObject({state:'TO_CONTROL',received_kmf:9000,received_currency:currency});
   expect(await hold(fx.managerA.id)).toBe(9000);
   expect((await q("SELECT status FROM cash_deposits WHERE id=$1",[f.id])).rows[0].status).toBe('pending');
   await expect(control(fx.viewerA.id,f.deposit_ref)).rejects.toMatchObject({code:'custody_rule_violation'});
   expect(await control(fx.central.id,f.deposit_ref)).toMatchObject({state:'CLOSED',controlled_kmf:9000});
   expect(await hold(fx.managerA.id)).toBe(0);
   expect(await hold(agent)).toBe(3000);
   expect((await q("SELECT status FROM cash_deposits WHERE id=$1",[f.id])).rows[0].status).toBe('verified');
   await expect(control(fx.central.id,f.deposit_ref)).rejects.toMatchObject({code:'custody_already_resolved'});
   const {rows:[sum]}=await q(`SELECT COALESCE(SUM(delta_kmf) FILTER (WHERE source='COLLECTION'),0)::int AS collected,
     COALESCE(SUM(delta_kmf),0)::int AS held,
     COALESCE(-SUM(delta_kmf) FILTER (WHERE source='FINAL_CLOSURE'),0)::int AS closed
     FROM cash_custody_movements WHERE market_id=$1 AND holder_id=ANY($2::uuid[])`,[market,[agent,fx.managerA.id]]);
   expect(sum).toEqual({collected:12000,held:3000,closed:9000});
   expect((await q("SELECT count(*)::int AS n FROM cash_custody_movements WHERE deposit_id=$1 AND source='FINAL_CLOSURE'",[f.id])).rows[0].n).toBe(1);
  } finally {
   // All teardown scoped to the freshly minted identities and deposit rows.
   // The replication override is confined to this cleanup transaction.
   try {
    await db.withTransaction(async c=>{
     await c.query("SET LOCAL session_replication_role='replica'");
     await c.query("DELETE FROM cash_custody_receipts WHERE deposit_id IN (SELECT id FROM cash_deposits WHERE agent_id=ANY($1::uuid[]))",[actors]);
     await c.query("DELETE FROM cash_deposit_allocations WHERE deposit_id IN (SELECT id FROM cash_deposits WHERE agent_id=ANY($1::uuid[])) OR collection_id=$2",[actors,collection]);
     await c.query("DELETE FROM cash_deposits WHERE agent_id=ANY($1::uuid[])",[actors]);
     await c.query("DELETE FROM market_cash_destinations WHERE id=$1",[bank]);
     await c.query("DELETE FROM cash_collections WHERE id=$1",[collection]);
     await c.query("DELETE FROM order_status_history WHERE order_id=$1",[order]);
     await c.query("DELETE FROM orders WHERE id=$1",[order]);
     await c.query("DELETE FROM market_delegation_audit WHERE actor_user_id=ANY($1::uuid[])",[actors]);
     await c.query("DELETE FROM membership_capabilities WHERE id=$1",[grant]);
     await c.query("DELETE FROM users WHERE id=$1",[agent]);
     await c.query("DELETE FROM relais WHERE id=$1",[relay]);
    });
   } finally {await fx.cleanup.run();}
  }
 });
});
