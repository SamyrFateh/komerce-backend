'use strict';

/**
 * @test-kind e2e
 * @test-runner jest
 * @test-requires postgres
 */

const { describeE2E, createCleanup, uuid, tag } = require('../helpers/e2eDbKit');
jest.setTimeout(30000);

const adapter = require('../../services/mobile-money/orange-money-cm');
const registry = require('../../services/mobile-money/registry');
const statusQueue = [];
const getRealAdapter=registry.getAdapter;
const configuredAdapters=new Set(['orange_money','mtn_momo','kartapay']);
const fakeStatus=async()=>{
  const next = statusQueue.shift();
  if (next instanceof Error) throw next;
  if (!next) throw new Error('S5 provider status queue exhausted');
  return next;
};
jest.spyOn(registry,'getAdapter').mockImplementation(provider=>{const real=getRealAdapter(provider);return configuredAdapters.has(provider)?{...real,isConfigured:()=>true,getStatus:fakeStatus}:real;});
const mobileMoney = require('../../services/payment-mobile-money');

describeE2E('S5 — Mobile Money replay, ordering and provider faults', ({ db }) => {
  const marketId = uuid();
  const userId = uuid();
  const productId = uuid();
  const relaisId = uuid();
  let cleanup;

  async function seedAttempt(label) {
    const orderId = uuid(); const txId = uuid();
    const ref = tag(`mm-${label}`); const external = tag(`provider-${label}`);
    await db.query(`INSERT INTO orders (id,reference,user_id,market_id,relais_id,total_kmf,payment_mode,payment_status,status) VALUES ($1,$2,$3,$4,$5,10000,'mobile_money','pending','pending')`, [orderId,ref,userId,marketId,relaisId]);
    cleanup.track('orders','id',orderId);
    cleanup.trackSql('DELETE FROM invoices WHERE order_id=$1',[orderId]);
    cleanup.trackSql('DELETE FROM order_items WHERE order_id=$1',[orderId]);
    cleanup.trackSql('DELETE FROM order_status_history WHERE order_id=$1',[orderId]);
    await db.query(`INSERT INTO order_items (order_id,product_id,quantity,price_kmf) VALUES ($1,$2,1,10000)`,[orderId,productId]);
    await db.query(`INSERT INTO mobile_money_transactions (id,order_id,market_id,provider,currency,minor_unit,amount_minor,external_transaction_id,status,provider_status) VALUES ($1,$2,$3,'orange_money','XAF',0,13334,$4,'pending','PENDING')`,[txId,orderId,marketId,external]);
    cleanup.track('mobile_money_transactions','id',txId);
    return {orderId,txId};
  }

  async function snapshot(orderId,txId) {
    const {rows:[order]}=await db.query('SELECT status,payment_status,confirmed_at FROM orders WHERE id=$1',[orderId]);
    const {rows:[tx]}=await db.query('SELECT status,provider_status,completed_at FROM mobile_money_transactions WHERE id=$1',[txId]);
    const {rows:[h]}=await db.query('SELECT count(*)::int AS n FROM order_status_history WHERE order_id=$1',[orderId]);
    return {order,tx,history:h.n};
  }

  beforeAll(async()=>{
    const target=require('../helpers/e2eDbKit').assertTestDatabase();
    if(!['localhost','127.0.0.1','::1'].includes(target.host)||target.database==='komerce_m06_test')throw Error('G6_TEST_DATABASE_ISOLATED_REQUIRED');
    cleanup=createCleanup(db);
    await db.query(`INSERT INTO markets (id,code,name,currency,minor_unit,is_active,lifecycle_status) VALUES ($1,$2,$3,'XAF',0,true,'ACTIVE')`,[marketId,tag('S5').slice(0,12).toUpperCase(),'S5 Mobile Money Market']); cleanup.track('markets','id',marketId);
    await db.query(`INSERT INTO relais (id,name,agent_name,phone,address,market_id) VALUES ($1,$2,'S5 Agent','+237600000001','S5 Relay',$3)`,[relaisId,tag('S5 Relay'),marketId]); cleanup.track('relais','id',relaisId);
    await db.query(`INSERT INTO users (id,full_name,email,phone,role) VALUES ($1,'S5 Client',$2,$3,'client')`,[userId,`${tag('s5')}@komerce.test`,`+2693${Date.now().toString().slice(-7)}`]); cleanup.track('users','id',userId);
    await db.query(`INSERT INTO products (id,name,price_kmf,stock) VALUES ($1,$2,10000,100)`,[productId,tag('S5 Product')]); cleanup.track('products','id',productId);
  });
  afterEach(()=>{statusQueue.length=0;});
  afterAll(async()=>{if(cleanup) await cleanup.run();});

  // Réutiliser la tentative et le rapprochement réels ; seul GET provider
  // est simulé. Les callbacks CM/CG ne sont jamais une preuve de paiement.
  test.each([['KM','KMF','kartapay'],['CM','XAF','orange_money'],['CG','XAF','mtn_momo']])(
    'G6 N10-%s — webhook/callback falsifié sans règlement, confirmation et rejeu uniques',async(code,currency,provider)=>{
      const {rows:[market]}=await db.query('SELECT id,currency FROM markets WHERE code=$1',[code]);
      expect(market.currency).toBe(currency);
      const relay=uuid(),orderId=uuid(),txId=uuid(),external=tag('provider-'+code),clientId=txId.replace(/-/g,'');
      await db.query("INSERT INTO relais(id,name,agent_name,phone,address,market_id) VALUES($1,$2,'S5','+237600000001','Test',$3)",[relay,tag('N10-relay'),market.id]);
      cleanup.track('relais','id',relay);
      const fx=await require('../../services/order-fx-snapshot').buildOrderFxSnapshot({totalKmf:10000,marketId:market.id,marketCurrency:currency,client:db,exactMarketAmount:10000});
      await db.query("INSERT INTO orders(id,reference,user_id,market_id,relais_id,total_kmf,total_eur,fx_snapshot,payment_mode,payment_status,status) VALUES($1,$2,$3,$4,$5,10000,$6,$7::jsonb,'mobile_money','pending','pending')",[orderId,tag('N10-order'),userId,market.id,relay,fx.totalEur,JSON.stringify(fx.snapshot)]);
      cleanup.track('orders','id',orderId);
      for(const table of ['invoices','order_items','order_status_history'])cleanup.trackSql('DELETE FROM '+table+' WHERE order_id=$1',[orderId]);
      await db.query("INSERT INTO order_items(order_id,product_id,quantity,price_kmf) VALUES($1,$2,1,10000)",[orderId,productId]);
      await db.query("INSERT INTO mobile_money_transactions(id,order_id,market_id,provider,currency,minor_unit,amount_minor,external_transaction_id,status,provider_status,provider_payload) VALUES($1,$2,$3,$4,$5,0,10000,$6,'pending','PENDING',$7::jsonb)",[txId,orderId,market.id,provider,currency,external,JSON.stringify({provider:{client_id:clientId}})]);
      cleanup.track('mobile_money_transactions','id',txId);
      const state=async()=>({...(await snapshot(orderId,txId)),...(await db.query(`SELECT
        (SELECT stock FROM products WHERE id=$2) AS stock,
        (SELECT count(*)::int FROM invoices WHERE order_id=$1) AS invoices,
        (SELECT count(*)::int FROM cash_collections WHERE order_id=$1) AS cash,
        (SELECT count(*)::int FROM refunds WHERE order_id=$1) AS refunds`,[orderId,productId])).rows[0]});
      const app=require('express')();app.use(require('express').json());app.use('/mm',require('../../routes/payments-mobile-money'));
      const request=require('supertest'),before=await state();
      const result={status:'succeeded',providerStatus:'SUCCESSFUL',amount:10000,currency,safePayload:{}};
      const env={KARTAPAY_ENV:'staging',KARTAPAY_CLIENT_ID:'g6-test',KARTAPAY_CLIENT_SECRET:'g6-test',KARTAPAY_MERCHANT_ID:'g6-test-merchant',KARTAPAY_WEBHOOK_SECRET:'g6-test-webhook',KARTAPAY_API_BASE_URL:'http://127.0.0.1:1',KARTAPAY_TOKEN_URL:'http://127.0.0.1:1/token'};
      const saved=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
      try{
        let send;
        if(code==='KM'){
          Object.assign(process.env,env);
          const data={id:external,clientId,total:{value:10000,currency},submittedAt:new Date().toISOString(),status:'SUCCESSFUL'};
          const unsigned=await request(app).post('/mm/webhook/kartapay').send({data});
          expect(unsigned.status).toBe(401);
          expect(unsigned.body.code).toBe('provider_webhook_signature_invalid');
          expect(await state()).toEqual(before);
          const signature=require('node:crypto').createHmac('sha256',env.KARTAPAY_WEBHOOK_SECRET).update([external,env.KARTAPAY_MERCHANT_ID,clientId,data.total.value,currency,data.submittedAt,data.status].join(',')).digest('hex');
          send=()=>request(app).post('/mm/webhook/kartapay').set('KartaPay-Signature',signature).send({data});
        }else{
          send=()=>request(app).post('/mm/callback/'+provider+'/'+txId).send({status:'SUCCESSFUL',amount:10000,currency});
          statusQueue.push({...result,status:'pending',providerStatus:'PENDING'});
          const forged=await send();
          expect(forged.status).toBe(200);
          expect(forged.body.status).toBe('pending');
          expect(await state()).toEqual(before);
          const foreign=await request(app).post('/mm/callback/'+(provider==='orange_money'?'mtn_momo':'orange_money')+'/'+txId).send({status:'SUCCESSFUL'});
          expect(foreign.status).toBe(400);
          expect(foreign.body.code).toBe('mobile_money_provider_mismatch');
          expect(await state()).toEqual(before);
        }
        statusQueue.push(result);
        expect((await send()).body).toMatchObject({received:true,status:'succeeded'});
        const paid=await state();
        expect(paid).toMatchObject({order:{status:'ordered',payment_status:'paid'},tx:{status:'succeeded'},history:2,stock:before.stock-1,invoices:1,cash:0,refunds:0});
        expect(statusQueue).toHaveLength(0);
        const duplicate=await send();
        expect(duplicate.status).toBe(200);
        expect(duplicate.body).toMatchObject({received:true,status:'succeeded'});
        expect(await state()).toEqual(paid);
        expect(statusQueue).toHaveLength(0);
      }finally{for(const key of Object.keys(saved)){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}}
    });

  it('provider timeout leaves canonical state unchanged',async()=>{
    const a=await seedAttempt('timeout'); const before=await snapshot(a.orderId,a.txId);
    const err=new Error('provider timeout'); err.code='ETIMEDOUT'; statusQueue.push(err);
    await expect(mobileMoney.reconcileMobileMoneyTransaction(a.txId)).rejects.toMatchObject({code:'ETIMEDOUT'});
    expect(await snapshot(a.orderId,a.txId)).toEqual(before);
  });

  it('amount mismatch never confirms payment',async()=>{
    const a=await seedAttempt('mismatch'); const before=await snapshot(a.orderId,a.txId);
    statusQueue.push({status:'succeeded',providerStatus:'SUCCESSFUL',amount:13335,currency:'XAF',safePayload:{}});
    await expect(mobileMoney.reconcileMobileMoneyTransaction(a.txId)).rejects.toMatchObject({code:'mobile_money_payment_contract_mismatch'});
    expect(await snapshot(a.orderId,a.txId)).toEqual(before);
  });

  it('failed then late success confirms exactly once',async()=>{
    const a=await seedAttempt('late-success');
    statusQueue.push({status:'failed',providerStatus:'FAILED',amount:13334,currency:'XAF',safePayload:{}});
    expect((await mobileMoney.reconcileMobileMoneyTransaction(a.txId)).transaction.status).toBe('failed');
    statusQueue.push({status:'succeeded',providerStatus:'SUCCESSFUL',amount:13334,currency:'XAF',safePayload:{}});
    expect((await mobileMoney.reconcileMobileMoneyTransaction(a.txId)).transaction.status).toBe('succeeded');
    const once=await snapshot(a.orderId,a.txId);
    expect(once.order.payment_status).toBe('paid'); expect(once.order.status).toBe('ordered'); expect(once.history).toBe(2);
    expect((await mobileMoney.reconcileMobileMoneyTransaction(a.txId)).reconciled).toBe(false);
    expect(await snapshot(a.orderId,a.txId)).toEqual(once);
  });

  it('late old observation cannot downgrade succeeded',async()=>{
    const a=await seedAttempt('monotonic');
    statusQueue.push({status:'succeeded',providerStatus:'SUCCESSFUL',amount:13334,currency:'XAF',safePayload:{}});
    await mobileMoney.reconcileMobileMoneyTransaction(a.txId); const before=await snapshot(a.orderId,a.txId);
    expect((await mobileMoney.reconcileMobileMoneyTransaction(a.txId)).reconciled).toBe(false);
    expect(await snapshot(a.orderId,a.txId)).toEqual(before);
  });
});
