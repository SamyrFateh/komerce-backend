'use strict';
/**
 * @test-kind e2e
 * @test-runner jest
 * @test-requires postgres
 * @feature orders
 * @brief G6: isolation du retrait multi-relais et expiration du justificatif.
 */
const request = require('supertest');
const express = require('express');
const { randomInt, createHash } = require('node:crypto');
const { signAuthToken } = require('../../utils/auth-session');
const { issueClientPickupCredential } = require('../../services/qr-collection-core');
const { describeE2E, createCleanup, assertTestDatabase, tag, uuid } = require('../helpers/e2eDbKit');

jest.setTimeout(90000);
// Le garde du kit autorise certaines bases distantes sur opt-in : ce lot est
// volontairement réservé au PostgreSQL local, même en présence d'un opt-in.
if (!process.env.DATABASE_URL) throw new Error('G6: DATABASE_URL locale requise');
const target = assertTestDatabase();
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(target.host)) {
  throw new Error('G6: PostgreSQL loopback uniquement');
}

describeE2E('G6 — relais / retrait', ({ db }) => {
  const app = express();
  app.use(require('cookie-parser')());
  app.use(express.json());
  app.use('/api/orders', require('../../routes/orders/status'));
  app.use('/api/pickup', require('../../routes/pickup-secret'));
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  const q = (sql, params = []) => db.query(sql, params);
  const auth = (id, role) => 'Bearer ' + signAuthToken({ id, role }, { method: 'e2e' });
  const phone = () => '+269' + randomInt(1000000, 9999999);
  const path = '/api/pickup/client-session';
  const post = (suffix, token, body) => request(app).post(path + suffix).set('Authorization', token).send(body);
  const get = (suffix, token) => request(app).get(path + suffix).set('Authorization', token);
  let cleanup, cleanupClient;

  beforeEach(() => {
    cleanup = createCleanup({ query: (sql, params) => cleanupClient.query(sql, params) });
  });
  afterEach(async () => {
    if (!cleanup) return;
    // Même teardown local transactionnel que orders.local-relay-receipt.
    const client = await db.getClient();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL session_replication_role = replica');
      cleanupClient = client;
      await cleanup.run();
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      cleanupClient = null;
      client.release();
    }
  });

  async function seed(twoOrders = false) {
    const { rows: [market] } = await q("SELECT id FROM markets WHERE code='KM'");
    expect(market).toBeDefined();
    const buyer = uuid(), product = uuid(), stock = uuid();
    const relays = [uuid(), uuid()], agents = [uuid(), uuid()];
    const orders = Array.from({ length: twoOrders ? 2 : 1 }, (_, i) => ({
      id: uuid(), item: uuid(), stock, ref: 'E2E-LR-' + tag('g6'), relay: relays[i], agent: agents[i],
    }));
    const ids = orders.map(o => o.id);
    // Reprise des seeds local-stock de la #5815. Une fixture neuve par test.
    cleanup.trackSql('DELETE FROM relais WHERE id=ANY($1::uuid[])', [relays]);
    cleanup.trackSql('DELETE FROM users WHERE id=ANY($1::uuid[])', [[buyer, ...agents]]);
    cleanup.trackSql('DELETE FROM pickup_collect_failures WHERE agent_id=ANY($1::uuid[])', [agents]);
    cleanup.trackSql('DELETE FROM pickup_client_sessions WHERE user_id=$1', [buyer]);
    cleanup.trackSql('DELETE FROM pickup_client_session_items WHERE order_id=ANY($1::uuid[])', [ids]);
    cleanup.trackSql('DELETE FROM products WHERE id=$1', [product]);
    cleanup.trackSql('DELETE FROM local_stock WHERE id=ANY($1::uuid[])', [[stock]]);
    const children = [
      'DELETE FROM scans WHERE order_id=ANY($1::uuid[])',
      'DELETE FROM parcel_events WHERE parcel_id IN (SELECT id FROM parcels WHERE order_id=ANY($1::uuid[]))',
      'DELETE FROM parcel_items WHERE parcel_id IN (SELECT id FROM parcels WHERE order_id=ANY($1::uuid[]))',
      'DELETE FROM parcels WHERE order_id=ANY($1::uuid[])',
      'DELETE FROM order_status_history WHERE order_id=ANY($1::uuid[])',
      'DELETE FROM pickup_reveal_codes WHERE order_id=ANY($1::uuid[])',
      'DELETE FROM pickup_print_tokens WHERE order_id=ANY($1::uuid[])',
      "DELETE FROM client_notifications WHERE entity_type='order' AND entity_id=ANY($1::uuid[])",
      'DELETE FROM local_stock_allocations WHERE order_id=ANY($1::uuid[])',
      'DELETE FROM order_items WHERE order_id=ANY($1::uuid[])',
      'DELETE FROM orders WHERE id=ANY($1::uuid[])',
    ];
    for (const sql of children.reverse()) cleanup.trackSql(sql, [ids]);
    await q("INSERT INTO users (id,full_name,email,phone,role) VALUES ($1,'G6 Client',$2,$3,'client')", [buyer, tag('buyer')+'@komerce.test', phone()]);
    for (let i=0;i<2;i++) {
      await q("INSERT INTO relais (id,name,agent_name,phone,address,market_id) VALUES ($1,$2,'G6 Agent',$3,'Test',$4)", [relays[i],tag('relay'),phone(),market.id]);
      await q("INSERT INTO users (id,full_name,email,phone,role,relais_id) VALUES ($1,'G6 Agent',$2,$3,'agent_relais',$4)", [agents[i],tag('agent')+'@komerce.test',phone(),relays[i]]);
    }
    await q('INSERT INTO products (id,name,price_kmf,stock) VALUES ($1,$2,10000,0)', [product,tag('product')]);
    await q("INSERT INTO local_stock (id,product_id,market_id,location,qty_physical,commercial_exposure) VALUES ($1,$2,$3,'KM_MAIN',0,'ENABLED')", [stock,product,market.id]);
    for (const o of orders) {
      await q("INSERT INTO orders (id,user_id,relais_id,market_id,reference,status,payment_status,payment_mode,total_kmf,total_eur) VALUES ($1,$2,$3,$4,$5,'confirmed','paid','cash_relais',10000,20)", [o.id,buyer,o.relay,market.id,o.ref]);
      await q("INSERT INTO order_items (id,order_id,product_id,quantity,price_kmf,fulfillment_source) VALUES ($1,$2,$3,1,10000,'LOCAL_STOCK')", [o.item,o.id,product]);
      await q('INSERT INTO local_stock_allocations (local_stock_id,order_id,quantity,consumed_at) VALUES ($1,$2,1,NOW())', [o.stock,o.id]);
      const received = await request(app).post('/api/orders/'+o.id+'/local-relay-receipt').set('Authorization',auth(o.agent,'agent_relais')).send({ physical_received:true,note:'Unités contrôlées au relais' });
      expect(received.status).toBe(200);
      o.parcel = received.body.parcel_reference;
      expect(o.parcel).toBeTruthy();
    }
    return { buyer, relays, agents, orders, client:auth(buyer,'client'), tokens:agents.map(a=>auth(a,'agent_relais')) };
  }
  async function snapshot(o) {
    const { rows: [state] } = await q(`SELECT to_jsonb(o) AS order_state,
      ARRAY(SELECT to_jsonb(s) FROM scans s WHERE s.order_id=o.id ORDER BY s.id) AS scans,
      ARRAY(SELECT to_jsonb(h) FROM order_status_history h WHERE h.order_id=o.id ORDER BY h.id) AS history,
      ARRAY(SELECT to_jsonb(p) FROM parcels p WHERE p.order_id=o.id ORDER BY p.id) AS parcels,
      ARRAY(SELECT to_jsonb(pi) FROM parcel_items pi JOIN parcels p ON p.id=pi.parcel_id WHERE p.order_id=o.id ORDER BY pi.id) AS items,
      ARRAY(SELECT to_jsonb(i) FROM pickup_client_session_items i WHERE i.order_id=o.id ORDER BY i.id) AS selections
      FROM orders o WHERE o.id=$1`, [o.id]);
    expect(state).toBeDefined();
    return state;
  }
  async function session(code) {
    const hash = createHash('sha256').update(code).digest('hex');
    const { rows: [row] } = await q('SELECT id,status,opened_by,attempts FROM pickup_client_sessions WHERE code_hash=$1', [hash]);
    expect(row).toBeDefined();
    return row;
  }
  async function credential(f, i) {
    const r = await post('/credential', f.client, { relais_id:f.relays[i] });
    expect(r.status).toBe(201);
    expect(r.body.code).toBeTruthy();
    return r.body.code;
  }
  function expectUnknown(r) {
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ code:'PICKUP_SESSION_UNKNOWN' });
  }

  test('G6 N21 — mauvais relais : ouverture, reprise et confirmation refusées sans mutation', async () => {
    const f = await seed();
    const [order] = f.orders, [own, foreign] = f.tokens;
    const code = await credential(f,0);
    const before = await snapshot(order), issued = await session(code);
    expect(issued.status).toBe('ISSUED');
    expectUnknown(await post('/open',foreign,{credential:code}));
    expect(await session(code)).toEqual(issued);
    expect(await snapshot(order)).toEqual(before);
    const opened = await post('/open',own,{credential:code});
    expect(opened.status).toBe(200);
    expect(opened.body.orders.map(o=>o.id)).toEqual([order.id]);
    const id = opened.body.sessionId, openState = await session(code);
    expectUnknown(await get('/'+id,foreign));
    expectUnknown(await post('/'+id+'/scan',foreign,{code:order.parcel}));
    expectUnknown(await post('/'+id+'/confirm',foreign,{}));
    expect(await session(code)).toEqual(openState);
    expect(await snapshot(order)).toEqual(before);
    const read = await get('/'+id,own);
    expect(read.status).toBe(200);
    expect(read.body.orders.map(o=>o.id)).toEqual([order.id]);
  });

  test('G6 N22 — même client, deux relais : justificatifs et sélections strictement séparés', async () => {
    const f = await seed(true);
    const [a,b] = f.orders;
    const codes = await Promise.all([credential(f,0),credential(f,1)]);
    const before = await Promise.all(f.orders.map(snapshot));
    const opened = [];
    for (let i=0;i<2;i++) {
      expectUnknown(await post('/open',f.tokens[1-i],{credential:codes[i]}));
      const r = await post('/open',f.tokens[i],{credential:codes[i]});
      expect(r.status).toBe(200);
      expect(r.body.orders.map(o=>o.id)).toEqual([f.orders[i].id]);
      opened.push(r.body.sessionId);
    }
    for (let i=0;i<2;i++) {
      const foreign = f.tokens[1-i], id=opened[i], order=f.orders[i];
      expectUnknown(await get('/'+id,foreign));
      expectUnknown(await post('/'+id+'/scan',foreign,{code:order.parcel}));
      expectUnknown(await post('/'+id+'/confirm',foreign,{}));
      const wrong = await post('/'+opened[i]+'/scan',f.tokens[i],{code:f.orders[1-i].parcel});
      expect(wrong.status).toBe(409);
      expect(wrong.body).toEqual({code:'PICKUP_SESSION_ITEM_OUT_OF_SCOPE',feedback:'red'});
    }
    expect(await Promise.all(f.orders.map(snapshot))).toEqual(before);
    for (let i=0;i<2;i++) {
      const ok = await post('/'+opened[i]+'/scan',f.tokens[i],{code:f.orders[i].parcel});
      expect(ok.status).toBe(200);
      expect(ok.body.orders.map(o=>o.id)).toEqual([f.orders[i].id]);
    }
    const after = await Promise.all([a,b].map(snapshot));
    for (let i=0;i<2;i++) {
      expect(after[i].selections).toHaveLength(1);
      expect(after[i].selections[0].session_id).toBe(opened[i]);
      expect({...after[i],selections:[]}).toEqual(before[i]);
    }
  });

  test('G6 N23 — justificatif expiré : refus HTTP, aucune sélection ni remise', async () => {
    const f = await seed();
    const [order] = f.orders;
    // Seed via le service canonique, sans UPDATE SQL métier ni horloge globale.
    const c = await db.getClient();
    let issued;
    try {
      await c.query('BEGIN');
      issued = await issueClientPickupCredential({client:c,userId:f.buyer,relaisId:order.relay,ttlMinutes:-1});
      await c.query('COMMIT');
    } catch (error) {
      await c.query('ROLLBACK');
      throw error;
    } finally { c.release(); }
    const before = await snapshot(order);
    const denied = await post('/open',f.tokens[0],{credential:issued.code});
    expect(denied.status).toBe(410);
    expect(denied.body).toEqual({code:'PICKUP_SESSION_EXPIRED'});
    const current = await session(issued.code);
    expect(current.opened_by).toBeNull();
    expect(await snapshot(order)).toEqual(before);
    const fresh = await credential(f,0);
    const ok = await post('/open',f.tokens[0],{credential:fresh});
    expect(ok.status).toBe(200);
    expect(ok.body.orders.map(o=>o.id)).toEqual([order.id]);
  });
  test('G6 N29 — session JWT expirée, absente ou rôle interdit : aucune mutation', async () => {
    const f=await seed(), order=f.orders[0], own=f.tokens[0];
    const code=await credential(f,0), before=await snapshot(order), initial=await session(code);
    const jwt=require('jsonwebtoken');
    const claims=jwt.decode(own.slice(7));
    delete claims.exp; delete claims.iat;
    const expired='Bearer '+jwt.sign(claims,process.env.JWT_SECRET,{expiresIn:-60});
    const body={credential:code};
    expect((await request(app).post(path+'/open').send(body)).status).toBe(401);
    const denied=await post('/open',expired,body);
    expect(denied.status).toBe(401);
    expect(denied.body.error).toMatch(/expir/i);
    expect((await post('/open',f.client,body)).status).toBe(403);
    expect(await session(code)).toEqual(initial);
    expect(await snapshot(order)).toEqual(before);
    const ok=await post('/open',own,body);
    expect(ok.status).toBe(200);
    expect(ok.body.orders.map(o=>o.id)).toEqual([order.id]);
    const id=ok.body.sessionId, opened=await session(code);
    expect((await get('/'+id,expired)).status).toBe(401);
    expect((await post('/'+id+'/confirm',expired,{})).status).toBe(401);
    expect((await get('/'+id,f.client)).status).toBe(403);
    expect((await post('/'+id+'/confirm',f.client,{})).status).toBe(403);
    expect(await session(code)).toEqual(opened);
    expect(await snapshot(order)).toEqual(before);
    expect((await get('/'+id,own)).status).toBe(200);
  });

  test('G6 N24 — deux confirmations concurrentes : une seule remise et encaissement invariant', async () => {
    const f=await seed(), order=f.orders[0], first=f.tokens[0], secondId=uuid();
    cleanup.trackSql('DELETE FROM users WHERE id=$1',[secondId]);
    cleanup.trackSql('DELETE FROM cash_collections WHERE order_id=$1',[order.id]);
    await q("INSERT INTO users (id,full_name,email,phone,role,relais_id) VALUES ($1,'G6 Concurrent',$2,$3,'agent_relais',$4)",[secondId,tag('race')+'@komerce.test',phone(),order.relay]);
    // État initial payé en espèces, trace d'encaissement attestée dans la fixture.
    await q('INSERT INTO cash_collections (order_id,amount_kmf,collected_by,relais_id) VALUES ($1,10000,$2,$3)',[order.id,f.agents[0],order.relay]);
    const finance=async()=> (await q(`SELECT payment_status,payment_mode,total_kmf,total_eur,wallet_applied_kmf,
      ARRAY(SELECT to_jsonb(c) FROM cash_collections c WHERE c.order_id=o.id ORDER BY c.id) AS cash,
      ARRAY(SELECT to_jsonb(r) FROM refunds r WHERE r.order_id=o.id ORDER BY r.id) AS refunds,
      ARRAY(SELECT to_jsonb(w) FROM wallet_transactions w WHERE w.reference_id=o.id ORDER BY w.id) AS wallet,
      ARRAY(SELECT to_jsonb(i) FROM refund_execution_intents i WHERE i.order_id=o.id ORDER BY i.id) AS refund_intents
      FROM orders o WHERE o.id=$1`,[order.id])).rows[0];
    const code=await credential(f,0);
    const opened=await post('/open',first,{credential:code});
    expect(opened.status).toBe(200);
    const id=opened.body.sessionId;
    expect((await post('/'+id+'/scan',first,{code:order.parcel})).status).toBe(200);
    const before=await finance();
    expect(before.cash).toHaveLength(1);
    expect(before.payment_status).toBe('paid');
    expect(before.refunds).toEqual([]);
    expect(before.wallet).toEqual([]);
    expect(before.refund_intents).toEqual([]);
    expect((await post('/'+id+'/confirm',auth(secondId,'agent_relais'),{})).status).toBe(403); expect(await finance()).toEqual(before); const results=await Promise.all([first,first].map(t=>post('/'+id+'/confirm',t,{})));
    expect(results.map(x=>x.status).sort()).toEqual([200,409]);
    const winner=results.findIndex(x=>x.status===200);
    expect(results[1-winner].body.code).toBe('PICKUP_SESSION_NOT_OPEN');
    expect(results[winner].body.orders).toMatchObject([{order_id:order.id,units:1,order_status:'collected'}]);
    const after=await snapshot(order);
    expect(after.order_state.status).toBe('collected');
    expect(after.items).toMatchObject([{qty_collected:1}]);
    expect(after.scans.filter(s=>s.step==='collected')).toMatchObject([{scanned_by:f.agents[0]}]);
    expect((await session(code)).status).toBe('CONSUMED');
    expect(after.selections).toHaveLength(1);
    expect(await finance()).toEqual(before);
  });

});
