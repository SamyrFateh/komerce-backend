'use strict';


/**
 * @test-kind e2e
 * @test-runner jest
 * @test-requires postgres
 */
/** G6 N10 : variantes L09/L10/L11, gestes réels et PostgreSQL. */

const request = require('../helpers/supertest-order-key');
const express = require('express');
const Stripe = require('stripe');
const { signAuthToken } = require('../../utils/auth-session');
const { setStripePaymentId } = require('../../services/order-mutation-service');

const { describeE2E, createCleanup, activateLocalPrice, authorizeCentralCollectionForTest, RUN_TAG, tag, uuid } = require('../helpers/e2eDbKit');

jest.setTimeout(30000);

describeE2E('G6 paiement — Stripe', ({ db }) => {
  const stripe = Stripe(process.env.STRIPE_SECRET_KEY || 'sk_test_dummy');
  const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || 'whsec_dummy';

  const userId = uuid();
  const productId = uuid();
  const relaisId = uuid();
  const userEmail = `${tag('client')}@komerce.test`;

  let cleanup;
  let app;
  let token;

  /** Signe un événement Stripe comme le ferait Stripe — pas de mock de signature. */
  function signedWebhook(payload) {
    const raw = JSON.stringify(payload);
    const signature = stripe.webhooks.generateTestHeaderString({ payload: raw, secret: WEBHOOK_SECRET });
    return { raw, signature };
  }

  function paymentIntentSucceeded({ eventId, intentId, orderId, amountCents, orderReference = null }) {
    return {
      id: eventId,
      object: 'event',
      type: 'payment_intent.succeeded',
      created: Math.floor(Date.now() / 1000),
      data: {
        object: {
          id: intentId,
          object: 'payment_intent',
          amount: amountCents,
          currency: 'eur',
          status: 'succeeded',
          metadata: { order_id: orderId, order_reference: orderReference, komerce: 'true' },
        },
      },
    };
  }

  beforeAll(async () => {
    cleanup = createCleanup(db);

    // Balayage final (empilé en premier => dépilé en dernier). La route
    // webhook déclenche `triggerPurchasing` en fire-and-forget : une écriture
    // dans stripe_events_processed peut atterrir APRÈS la suppression ciblée
    // de l'événement. Le balayage par préfixe de run rattrape ce cas sans
    // jamais toucher aux données d'un autre run.
    cleanup.trackSql(
      'DELETE FROM stripe_events_processed WHERE stripe_event_id LIKE $1',
      [`evt_${RUN_TAG}%`]
    );

    // ── Précondition métier : identité réelle en base ────────────────────────
    await db.query(
      `INSERT INTO users (id, full_name, email, phone, role)
       VALUES ($1, 'E2E Client', $2, $3, 'client')`,
      [userId, userEmail, `+2693${Math.floor(Math.random() * 9000000 + 1000000)}`]
    );
    cleanup.track('users', 'id', userId);

    // ── Précondition métier : produit consultable ───────────────────────────
    await db.query(
      `INSERT INTO products (id, name, price_kmf, stock)
       VALUES ($1, $2, 25000, 50)`,
      [productId, `E2E Produit ${tag('sku')}`]
    );
    cleanup.track('products', 'id', productId);
    // Depuis la doctrine L1 (market-local-price-resolution-service.js), un
    // marketId résolu côté serveur exige un LOCAL_ACTIVE pour être achetable.
    const { rows: [market] } = await db.query(`SELECT id FROM markets WHERE code = 'KM'`);
    await activateLocalPrice(db, cleanup, { marketId: market.id, productId, amount: 25000, currency: 'KMF' });
    // Stripe central est interdit par défaut. Ce scénario positif établit
    // explicitement la permission de ce marché de TEST, sans modifier la doctrine.
    await authorizeCentralCollectionForTest(db, cleanup, market.id, 'stripe_eur');

    // ── Précondition métier : point de retrait ──────────────────────────────
    await db.query(
      `INSERT INTO relais (id, name, agent_name, phone, address, island, market_id)
       VALUES ($1, 'E2E Relais Moroni', 'E2E Agent', '+269000111', 'Moroni Test', 'Ngazidja', (SELECT id FROM markets WHERE code = 'KM'))`,
      [relaisId]
    );
    cleanup.track('relais', 'id', relaisId);
    cleanup.trackSql('DELETE FROM recipients WHERE relais_id = $1', [relaisId]);

    token = signAuthToken(
      { id: userId, role: 'client' },
      { method: 'e2e' }
    );

    // Application réelle : mêmes routeurs que bootstrap/api-routes.js.
    app = express();
    app.use(require('cookie-parser')());
    // /api/payments doit voir le corps BRUT sur /stripe/webhook (I-07) : le
    // routeur payments pose lui-même son express.raw(), on ne met donc pas de
    // express.json() global devant lui.
    app.use('/api/payments', require('../../routes/payments'));
    app.use(express.json());
    app.use('/api/orders', require('../../routes/orders'));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  });

  afterAll(async () => {
    if (cleanup) await cleanup.run();
  });

  async function createPendingOrder() {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${token}`)
      .send({
        items: [{ product_id: productId, quantity: 2 }],
        relais_id: relaisId,
        payment_mode: 'stripe_eur',
        recipient_name: 'Destinataire E2E',
        recipient_phone: '+269000222',
        tracking_phone: '+269000222',
      });
    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('order');
    const order = res.body.order;
    cleanup.track('orders', 'id', order.id);
    cleanup.trackSql('DELETE FROM invoices WHERE order_id = $1', [order.id]);
    cleanup.trackSql('DELETE FROM order_items WHERE order_id = $1', [order.id]);
    cleanup.trackSql('DELETE FROM order_status_history WHERE order_id = $1', [order.id]);
    return order;
  }

  it('G6 N10 L09 — trois livraisons du même webhook, un seul encaissement', async () => {
    const { id: orderId } = await createPendingOrder();
    const eventId = `evt_${tag('replay')}`;
    const intentId = `pi_${tag('replay')}`;
    await setStripePaymentId(db, { orderId, stripePaymentId: intentId });
    const { rows: [order] } = await db.query('SELECT reference, total_eur FROM orders WHERE id = $1', [orderId]);
    const amountCents = Math.round(Number(order.total_eur) * 100);
    expect(amountCents).toBeGreaterThan(0);
    const { raw, signature } = signedWebhook(paymentIntentSucceeded({
      eventId, intentId, orderId, amountCents, orderReference: order.reference,
    }));
    const send = () => request(app).post('/api/payments/stripe/webhook')
      .set('stripe-signature', signature)
      .set('Content-Type', 'application/json')
      .send(raw);
    const readSettlement = async () => {
      const { rows: [state] } = await db.query(`
        SELECT status,payment_status,confirmed_at,stripe_payment_id,
          ARRAY(SELECT to_jsonb(h) FROM order_status_history h WHERE h.order_id=o.id ORDER BY h.id) AS history,
          (SELECT count(*)::int FROM stripe_events_processed WHERE stripe_event_id=$2) AS event_count,
          (SELECT stock FROM products WHERE id=$3) AS stock
        FROM orders o WHERE id=$1`, [orderId, eventId, productId]);
      return state;
    };
    expect(await readSettlement()).toMatchObject({ payment_status: 'pending', event_count: 0 });
    cleanup.trackSql('DELETE FROM stripe_events_processed WHERE stripe_event_id = $1', [eventId]);
    const first = await send();
    expect(first.status).toBe(200);
    expect(first.body.rejected).toBeUndefined();
    const settled = await readSettlement();
    expect(settled).toMatchObject({ status: 'ordered', payment_status: 'paid', stripe_payment_id: intentId, event_count: 1 });
    expect(settled.confirmed_at).not.toBeNull();

    for (let attempt = 0; attempt < 2; attempt++) {
      const replay = await send();
      expect(replay.status).toBe(200);
      expect(replay.body).toMatchObject({ received: true, idempotent: true });
      expect(await readSettlement()).toEqual(settled);
    }
  });

  it('G6 N10 L10 — capture Stripe après encaissement cash : aucun second règlement, une seule alerte', async () => {
    const orderId = uuid(), collector = uuid(), eventId = 'evt_'+tag('cash-conflict');
    const intentId = 'pi_'+tag('cash-conflict');
    // Fixture d'état initial : une commande déjà encaissée, avec sa trace cash.
    // Le seul geste sous test est le webhook Stripe signé.
    await db.query("INSERT INTO users (id,full_name,email,phone,role,relais_id) VALUES ($1,'E2E Agent Cash',$2,$3,'agent_relais',$4)",
      [collector,tag('cash-agent')+'@komerce.test','+2694'+String(Math.floor(1000000+Math.random()*9000000)),relaisId]);
    cleanup.track('users','id',collector);
    await db.query("INSERT INTO orders (id,reference,user_id,relais_id,market_id,total_kmf,total_eur,payment_mode,payment_status,status) VALUES ($1,$2,$3,$4,(SELECT market_id FROM relais WHERE id=$4),25000,50,'cash_relais','paid','ordered')",
      [orderId,'E2E-'+tag('cash'),userId,relaisId]);
    cleanup.track('orders','id',orderId);
    cleanup.trackSql('DELETE FROM cash_collections WHERE order_id=$1',[orderId]);
    cleanup.trackSql('DELETE FROM alerts WHERE entity_type=\'order\' AND entity_id=$1',[orderId]);
    cleanup.trackSql('DELETE FROM stripe_events_processed WHERE stripe_event_id=$1',[eventId]);
    await db.query('INSERT INTO cash_collections (order_id,amount_kmf,collected_by,relais_id) VALUES ($1,25000,$2,$3)',[orderId,collector,relaisId]);
    const snapshot = async () => (await db.query(`SELECT to_jsonb(o) AS order_state,
      ARRAY(SELECT to_jsonb(c) FROM cash_collections c WHERE c.order_id=o.id ORDER BY c.id) AS cash,
      ARRAY(SELECT to_jsonb(h) FROM order_status_history h WHERE h.order_id=o.id ORDER BY h.id) AS history,
      (SELECT count(*)::int FROM refunds f WHERE f.order_id=o.id) AS refunds,
      (SELECT count(*)::int FROM wallet_transactions w WHERE w.reference_id=o.id) AS wallet,
      (SELECT stock FROM products WHERE id=$2) AS stock
      FROM orders o WHERE o.id=$1`,[orderId,productId])).rows[0];
    const before = await snapshot();
    expect(before.cash).toHaveLength(1);
    expect(before.order_state.payment_status).toBe('paid');
    const {raw,signature} = signedWebhook(paymentIntentSucceeded({eventId,intentId,orderId,amountCents:5000,orderReference:before.order_state.reference}));
    const send = () => request(app).post('/api/payments/stripe/webhook').set('stripe-signature',signature).set('Content-Type','application/json').send(raw);
    const first = await send();
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({received:true,rejected:true});
    const replay = await send();
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({received:true,idempotent:true});
    expect(await snapshot()).toEqual(before);
    const events = (await db.query('SELECT payload_summary FROM stripe_events_processed WHERE stripe_event_id=$1',[eventId])).rows;
    expect(events).toHaveLength(1);
    expect(events[0].payload_summary).toMatchObject({rejected:'already_paid',order_id:orderId});
    const alerts = (await db.query("SELECT severity FROM alerts WHERE entity_type='order' AND entity_id=$1 AND type='stripe_capture_reconciliation_required'",[orderId])).rows;
    expect(alerts).toEqual([{severity:'high'}]);
  });
});

const adapter = require('../../services/mobile-money/orange-money-cm');
const registry = require('../../services/mobile-money/registry');
const statusQueue = [];
const testAdapter = { ...adapter, isConfigured: () => true, getStatus: async () => {
  const next = statusQueue.shift();
  if (next instanceof Error) throw next;
  if (!next) throw new Error('S5 provider status queue exhausted');
  return next;
}};
jest.spyOn(registry, 'getAdapter').mockImplementation((provider) => provider === adapter.name ? testAdapter : registry.getAdapter(provider));
const mobileMoney = require('../../services/payment-mobile-money');

describeE2E('G6 paiement — Mobile Money', ({ db }) => {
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
    cleanup=createCleanup(db);
    await db.query(`INSERT INTO markets (id,code,name,currency,minor_unit,is_active,lifecycle_status) VALUES ($1,$2,$3,'XAF',0,true,'ACTIVE')`,[marketId,tag('S5').slice(0,12).toUpperCase(),'S5 Mobile Money Market']); cleanup.track('markets','id',marketId);
    await db.query(`INSERT INTO relais (id,name,agent_name,phone,address,market_id) VALUES ($1,$2,'S5 Agent','+237600000001','S5 Relay',$3)`,[relaisId,tag('S5 Relay'),marketId]); cleanup.track('relais','id',relaisId);
    await db.query(`INSERT INTO users (id,full_name,email,phone,role) VALUES ($1,'S5 Client',$2,$3,'client')`,[userId,`${tag('s5')}@komerce.test`,`+2693${Date.now().toString().slice(-7)}`]); cleanup.track('users','id',userId);
    await db.query(`INSERT INTO products (id,name,price_kmf,stock) VALUES ($1,$2,10000,100)`,[productId,tag('S5 Product')]); cleanup.track('products','id',productId);
  });
  afterEach(()=>{statusQueue.length=0;});
  afterAll(async()=>{if(cleanup) await cleanup.run();});

  it.each([
    ['montant absent', {currency:'XAF'}, 'amount_missing'],
    ['devise absente', {amount:13334}, 'currency_missing']
  ])('G6 N10 L11 — Mobile Money %s : aucun encaissement', async (label,fields,reason)=>{
    const a=await seedAttempt(reason);
    cleanup.trackSql("DELETE FROM alerts WHERE entity_type='order' AND entity_id=$1",[a.orderId]);
    const before=await snapshot(a.orderId,a.txId);
    statusQueue.push({status:'succeeded',providerStatus:'SUCCESSFUL',safePayload:{},...fields});
    await expect(mobileMoney.reconcileMobileMoneyTransaction(a.txId)).rejects.toMatchObject({code:'mobile_money_payment_contract_mismatch'});
    expect(await snapshot(a.orderId,a.txId)).toEqual(before);
    expect(before.order.payment_status).toBe('pending');
    const alerts=(await db.query("SELECT description FROM alerts WHERE entity_type='order' AND entity_id=$1 AND type='mobile_money_payment_contract_mismatch'",[a.orderId])).rows;
    expect(alerts).toHaveLength(1);
    expect(alerts[0].description).toContain(reason);
  });
});
