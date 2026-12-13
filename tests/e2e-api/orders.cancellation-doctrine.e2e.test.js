'use strict';


/**
 * @test-kind e2e
 * @test-runner jest
 * @test-requires postgres
 */
/**
 * E2E-P0-ORDERS — orders · doctrine d'annulation, référence, snapshot de coût
 *
 * Feature propriétaire : orders
 * Features traversées  : auth (identité), catalog (produit et prix),
 *                        logistics (relais), business-rules (règles de
 *                        fenêtre et de taux), economic-engine (snapshot)
 *
 * Invariants visés (features/orders.feature.js) :
 *   « reference de commande lisible et unique »
 *   « snapshot de cout figure a la creation, jamais recalcule retroactivement »
 *   « transition de statut uniquement via order-status-machine.js »
 *   « annulation libre et 100% avant ordered (plancher 24h) […] »
 *
 * Doctrine mesurée dans routes/orders/cancel.js :
 *   - `CANCEL_CUTOFF_STATUS` (défaut `shipped`) — annulation possible jusqu'à
 *     ce statut EXCLU ;
 *   - `CANCEL_FREE_WINDOW_HOURS` (défaut 24) — remboursement 100 % dedans,
 *     partiel au-delà ;
 *   - 403 si la commande appartient à un autre client ;
 *   - 422 si déjà `cancelled`/`refunded`, si `collected`, ou au-delà du cutoff.
 *
 * FRONTIÈRE RÉSEAU CONTRÔLÉE : aucune. Aucun paiement n'est nécessaire pour
 * les scénarios d'annulation avant `ordered`.
 *
 * DOCTRINE RED — les assertions expriment le contrat métier attendu.
 */

const request = require('../helpers/supertest-order-key');
const express = require('express');
const { signAuthToken } = require('../../utils/auth-session');

const { describeE2E, createCleanup, activateLocalPrice, authorizeCentralCollectionForTest, seedPhysicalReceiptForTest, RUN_TAG, tag, uuid } = require('../helpers/e2eDbKit');

jest.setTimeout(60000);

describeE2E('E2E-P0-ORDERS — orders · annulation, référence, snapshot', ({ db }) => {
  const clientId = uuid();
  const otherClientId = uuid();
  const relaisId = uuid();
  const adminId = uuid();

  let cleanup;
  let app;
  let clientToken;
  let otherToken;

  async function seedProduct(label, priceKmf = 25000) {
    const id = uuid();
    await db.query(
      'INSERT INTO products (id, name, price_kmf, stock) VALUES ($1, $2, $3, 30)',
      [id, `E2E Orders ${tag(label)}`, priceKmf]
    );
    // Marché résolu côté serveur : un marketId exige un LOCAL_ACTIVE pour être
    // achetable (market-local-price-resolution-service.js).
    const { rows: [market] } = await db.query(`SELECT id FROM markets WHERE code = 'KM'`);
    await activateLocalPrice(db, cleanup, { marketId: market.id, productId: id, amount: priceKmf, currency: 'KMF' });
    return id;
  }

  function checkout(productId, { quantity = 1, token = null, key } = {}) {
    const post = request(app).post('/api/orders').set('Authorization', `Bearer ${token || clientToken}`);
    if (key) post.set('Idempotency-Key', key);
    return post.send({
      items: [{ product_id: productId, quantity }],
      relais_id: relaisId,
      payment_mode: 'cash_relais',
      recipient_name: 'Destinataire E2E',
      recipient_phone: '+269000222',
      tracking_phone: '+269000222',
    });
  }

  async function createOrder(productId, options) {
    const res = await checkout(productId, options);
    if (res.status !== 201) {
      throw new Error(`création commande: ${res.status} ${JSON.stringify(res.body)}`);
    }
    return res.body.order;
  }

  const orderRow = async (orderId) => {
    const { rows } = await db.query(
      `SELECT status, payment_status, reference, total_kmf
         FROM orders WHERE id = $1`,
      [orderId]
    );
    return rows[0];
  };

  const historyOf = async (orderId) => {
    const { rows } = await db.query(
      'SELECT status FROM order_status_history WHERE order_id = $1 ORDER BY created_at ASC, status ASC',
      [orderId]
    );
    return rows.map((r) => r.status);
  };

  beforeAll(async () => {
    cleanup = createCleanup(db);

    const ids = [clientId, otherClientId, adminId];
    const ordersOfRun = `SELECT id FROM orders WHERE user_id IN ('${clientId}','${otherClientId}')`;
    cleanup.trackSql('DELETE FROM users WHERE id = ANY($1::uuid[])', [ids]);
    cleanup.trackSql('DELETE FROM products WHERE name LIKE $1', [`E2E Orders ${RUN_TAG}%`]);
    cleanup.trackSql('DELETE FROM relais WHERE id = $1', [relaisId]);
    cleanup.trackSql('DELETE FROM recipients WHERE relais_id = $1', [relaisId]);
    cleanup.trackSql(`DELETE FROM orders WHERE user_id IN ('${clientId}','${otherClientId}')`);
    cleanup.trackSql(`DELETE FROM refunds WHERE order_id IN (${ordersOfRun})`);
    cleanup.trackSql(`DELETE FROM order_status_history WHERE order_id IN (${ordersOfRun})`);
    cleanup.trackSql(`DELETE FROM invoices WHERE order_id IN (${ordersOfRun})`);
    cleanup.trackSql(`DELETE FROM order_items WHERE order_id IN (${ordersOfRun})`);

    await db.query(
      `INSERT INTO users (id, full_name, email, phone, role) VALUES
         ($1, 'E2E Orders Client', $2, $3, 'client'),
         ($4, 'E2E Orders Autre',  $5, $6, 'client')`,
      [
        clientId, `${tag('oclient')}@komerce.test`, `+2693${Math.floor(Math.random() * 9e6 + 1e6)}`,
        otherClientId, `${tag('oautre')}@komerce.test`, `+2693${Math.floor(Math.random() * 9e6 + 1e6)}`,
      ]
    );
    await db.query(
      `INSERT INTO relais (id, name, agent_name, phone, address, island, market_id)
       VALUES ($1, 'E2E Relais Orders', 'E2E Agent', '+269000111', 'Moroni Test', 'Ngazidja', (SELECT id FROM markets WHERE code = 'KM'))`,
      [relaisId]
    );

    await db.query("INSERT INTO users (id, full_name, role) VALUES ($1,'E2E Transport Admin','admin')", [adminId]);

    const sign = (id) => signAuthToken(
      { id, role: 'client' },
      { method: 'e2e' }
    );
    clientToken = sign(clientId);
    otherToken = sign(otherClientId);

    app = express();
    app.use(require('cookie-parser')());
    app.use(express.json());
    app.use('/api/orders', require('../../routes/orders'));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  });

  afterAll(async () => {
    if (cleanup) await cleanup.run();
  });

  // ── 1. RÉFÉRENCE LISIBLE ET UNIQUE ───────────────────────────────────────
  it('1 — la référence est lisible, et la base refuse physiquement un doublon', async () => {
    const productId = await seedProduct('ref');
    const a = await createOrder(productId);
    const b = await createOrder(productId);

    expect(a.reference).toEqual(expect.any(String));
    expect(a.reference).not.toBe(b.reference);
    // « lisible » : pas un UUID brut jeté à la figure du client.
    expect(a.reference).not.toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );

    // Garde de dernier recours : 23505 = unique_violation. Assertion sur le
    // SQLSTATE et non sur le message, que PostgreSQL localise.
    await expect(
      db.query('UPDATE orders SET reference = $1 WHERE id = $2', [a.reference, b.id])
    ).rejects.toMatchObject({ code: '23505' });

    expect((await orderRow(b.id)).reference).toBe(b.reference);
  });

  // ── 2. SNAPSHOT DE COÛT ──────────────────────────────────────────────────
  it("2 — le total est figé à la création : changer le prix du produit ne le recalcule pas", async () => {
    const productId = await seedProduct('snapshot', 25000);
    const order = await createOrder(productId, { quantity: 2 });

    const before = await orderRow(order.id);
    expect(Number(before.total_kmf)).toBeGreaterThan(0);

    // Le catalogue augmente après la commande.
    await db.query('UPDATE products SET price_kmf = 99000 WHERE id = $1', [productId]);

    // Relecture par la route publique de détail : le client doit voir le prix
    // qu'il a accepté, pas le nouveau. Recalculer rétroactivement changerait
    // le montant dû après coup.
    const res = await request(app)
      .get(`/api/orders/${order.id}`)
      .set('Authorization', `Bearer ${clientToken}`);
    expect(res.status).toBe(200);

    // C'est le montant EXPOSÉ au client qui compte, pas seulement la colonne :
    // 2 x 25 000 = 50 000 KMF, et non 2 x 99 000. Se contenter de relire la
    // base laisserait passer une route qui recalcule à l'affichage.
    expect(Number(res.body.total_kmf)).toBe(50000);
    expect(Number(res.body.total_kmf)).toBe(Number(before.total_kmf));
    expect(res.body.reference).toBe(order.reference);

    const after = await orderRow(order.id);
    expect(Number(after.total_kmf)).toBe(Number(before.total_kmf));
  });

  const marketCases = [['KM', 'KMF'], ['CM', 'XAF'], ['CG', 'XAF']];
  async function marketCheckoutFixture(code, currency) {
    const zone = { KM: 'Moroni', CM: 'Yaoundé', CG: 'Brazzaville' }[code];
    const { rows: [market] } = await db.query('SELECT id, currency, lifecycle_status FROM markets WHERE code=$1', [code]);
    expect(market?.currency).toBe(currency);
    const relay = uuid();
    const product = uuid();
    await db.query(
      "INSERT INTO relais (id,name,agent_name,phone,address,market_id,island,zone) VALUES ($1,$2,'E2E','+269000111','Test',$3,$4,$5)",
      [relay, tag('relay-checkout'), market.id, code === 'KM' ? 'Ngazidja' : null, zone]
    );
    cleanup.track('relais', 'id', relay);
    await db.query('INSERT INTO products(id,name,price_kmf,stock) VALUES ($1,$2,25000,30)', [product, `E2E Orders ${tag('price-guard')}`]);
    const decision = await activateLocalPrice(db, cleanup, { marketId: market.id, productId: product, amount: 25000, currency });
    const authorized = await db.query(
      "SELECT revoked_at FROM market_central_collection_modes WHERE market_id=$1 AND payment_mode='stripe_eur'", [market.id]
    );
    if (!authorized.rowCount) await authorizeCentralCollectionForTest(db, cleanup, market.id);
    const scope = [[clientId, otherClientId], relay];
    const orders = 'SELECT id FROM orders WHERE user_id=ANY($1::uuid[]) AND relais_id=$2';
    cleanup.trackSql('DELETE FROM recipients WHERE relais_id=$1', [relay]);
    cleanup.trackSql('DELETE FROM orders WHERE user_id=ANY($1::uuid[]) AND relais_id=$2', scope);
    for (const table of ['refunds', 'order_status_history', 'invoices', 'order_items']) {
      cleanup.trackSql(`DELETE FROM ${table} WHERE order_id IN (${orders})`, scope);
    }
    const payload = {
      items: [{ product_id: product, quantity: 1 }],
      relais_id: relay, payment_mode: 'stripe_eur', tracking_phone: '+269000222',
      recipient_name: 'Destinataire E2E', recipient_phone: '+269000222',
    };
    const snapshot = async () => (await db.query(
      'SELECT id, status, payment_status, total_kmf FROM orders WHERE user_id=ANY($1::uuid[]) AND relais_id=$2 ORDER BY id',
      scope
    )).rows;
    const orderPayload = quantity => ({ ...payload, items: [{ product_id: product, quantity }] });
    const submit = (expected, { quantity = 1, token = clientToken } = {}) => request.keyOnly(app).post('/api/orders')
      .set('Authorization', `Bearer ${token}`).send({ ...orderPayload(quantity), expected_total_kmf: expected });
    const preview = async (quantity = 1) => {
      const response = await request(app).post('/api/orders/preview')
        .set('Authorization', `Bearer ${clientToken}`).send(orderPayload(quantity));
      if (response.status !== 200) throw new Error(`Aperçu ${code}: ${response.status} ${JSON.stringify(response.body)}`);
      return response.body;
    };
    return { market, relay, product, decision, snapshot, submit, preview };
  }

  async function checkoutEffects(fixture) {
    const { rows: [effects] } = await db.query(`
      SELECT stock,
        (SELECT count(*)::int FROM order_checkout_idempotency WHERE user_id=$2) AS claims,
        (SELECT count(*)::int FROM recipients WHERE relais_id=$3) AS recipients
      FROM products WHERE id=$1`, [fixture.product, clientId, fixture.relay]);
    return { orders: await fixture.snapshot(), ...effects };
  }

  test.each(marketCases)('G6 N03-SUSPENDED-%s — marché suspendu, aucun checkout persisté', async (code, currency) => {
    const fixture = await marketCheckoutFixture(code, currency);
    const quote = await fixture.preview();
    const before = await checkoutEffects(fixture);
    await db.query("UPDATE markets SET lifecycle_status='SUSPENDED' WHERE id=$1", [fixture.market.id]);
    try {
      const result = await fixture.submit(quote.total_kmf);
      expect(result.status).toBe(409);
      expect(result.body.code).toBe('MARKET_SUSPENDED');
      expect(await checkoutEffects(fixture)).toEqual(before);
    } finally {
      await db.query('UPDATE markets SET lifecycle_status=$2 WHERE id=$1', [fixture.market.id, fixture.market.lifecycle_status]);
    }
  });

  test.each(marketCases)('G6 N03-ROUTE_MISSING-%s — destination absente, aucun checkout persisté', async (code, currency) => {
    const fixture = await marketCheckoutFixture(code, currency);
    const quote = await fixture.preview();
    const before = await checkoutEffects(fixture);
    await db.query('UPDATE relais SET island=NULL, island_code=NULL, zone=NULL WHERE id=$1', [fixture.relay]);
    const result = await fixture.submit(quote.total_kmf);
    expect(result.status).toBe(400);
    expect(result.body.code).toBe(code === 'KM' ? 'ISLAND_CODE_MISSING' : 'RELAIS_ZONE_MISSING');
    expect(await checkoutEffects(fixture)).toEqual(before);
  });

  test.each(marketCases)('G6 N04-%s — stock zéro et limite 100/101 sans mutation', async (code, currency) => {
    const fixture = await marketCheckoutFixture(code, currency);
    await db.query('UPDATE products SET stock=101 WHERE id=$1', [fixture.product]);
    const quote = await fixture.preview(100);
    expect(quote.total_kmf).toBeGreaterThan(0);
    const accepted = await fixture.submit(quote.total_kmf, { quantity: 100 });
    expect(accepted.status).toBe(201);
    const { rows: lines } = await db.query('SELECT quantity FROM order_items WHERE order_id=$1', [accepted.body.order.id]);
    expect(lines).toEqual([{ quantity: 100 }]);
    const before = await checkoutEffects(fixture);
    const overLimit = await fixture.submit(quote.total_kmf, { quantity: 101 });
    expect(overLimit.status).toBe(400);
    expect(await checkoutEffects(fixture)).toEqual(before);

    await db.query('UPDATE products SET stock=0 WHERE id=$1', [fixture.product]);
    const empty = await checkoutEffects(fixture);
    const unavailable = await fixture.submit(quote.total_kmf);
    expect(unavailable.status).toBe(409);
    expect(unavailable.body.available_stock).toBe(0);
    expect(await checkoutEffects(fixture)).toEqual(empty);
  });

  test.each(marketCases)('G6 N04-%s — deux clients, une seule réservation de la dernière unité locale', async (code, currency) => {
    const fixture = await marketCheckoutFixture(code, currency);
    const stockId = uuid();
    await db.query(
      "INSERT INTO local_stock (id,product_id,market_id,location,qty_physical,commercial_exposure) VALUES ($1,$2,$3,'KM_MAIN',1,'ENABLED')",
      [stockId, fixture.product, fixture.market.id]
    );
    cleanup.track('local_stock', 'id', stockId);
    cleanup.track('local_stock_allocations', 'local_stock_id', stockId);
    const quote = await fixture.preview();
    const [first, second] = await Promise.all([
      fixture.submit(quote.total_kmf),
      fixture.submit(quote.total_kmf, { token: otherToken }),
    ]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
    const winner = first.status === 201 ? first : second;
    const loser = first.status === 409 ? first : second;
    expect(loser.body.code).toBe('local_stock_insufficient');
    expect(await fixture.snapshot()).toEqual([
      expect.objectContaining({ id: winner.body.order.id, payment_status: 'pending' }),
    ]);
    const { rows } = await db.query(`
      SELECT s.qty_physical, a.order_id, a.quantity, a.consumed_at
      FROM local_stock s JOIN local_stock_allocations a ON a.local_stock_id=s.id
      WHERE s.id=$1`, [stockId]);
    expect(rows).toEqual([{ qty_physical: 1, order_id: winner.body.order.id, quantity: 1, consumed_at: null }]);
  });

  test.each(marketCases)('G6 N05-NO_ACTIVE_SKU-%s — aucun achat sans SKU actif', async (code, currency) => {
    const fixture = await marketCheckoutFixture(code, currency);
    const quote = await fixture.preview();
    const sku = uuid();
    await db.query("UPDATE products SET inventory_model='SKU' WHERE id=$1", [fixture.product]);
    await db.query(
      'INSERT INTO product_skus (id,product_id,sku,stock,is_active) VALUES ($1,$2,$3,30,false)',
      [sku, fixture.product, tag('inactive-sku')]
    );
    cleanup.track('product_skus', 'id', sku);
    const before = await checkoutEffects(fixture);
    const result = await fixture.submit(quote.total_kmf);
    expect(result.status).toBe(409);
    expect(result.body.error).toMatch(/^Combinaison indisponible/);
    expect(await checkoutEffects(fixture)).toEqual(before);
  });

  test.each(marketCases)('G6 N05-SOI_INCOMPLETE-%s — aucun achat avec identité fournisseur incomplète', async (code, currency) => {
    const fixture = await marketCheckoutFixture(code, currency);
    const quote = await fixture.preview();
    const sku = uuid();
    const supplierSku = tag('partial-identity');
    await db.query("UPDATE products SET inventory_model='SKU' WHERE id=$1", [fixture.product]);
    await db.query(`
      INSERT INTO product_skus
        (id,product_id,sku,stock,is_active,source,supplier_sku,supplier_unit_ref,supplier_order_identity)
      VALUES ($1,$2,$3,30,true,'SUPPLIER',$3,$3,$4)`,
    [sku, fixture.product, supplierSku, JSON.stringify({
      provider: 'local', version: 1, payload: { supplier_sku: supplierSku },
    })]);
    cleanup.track('product_skus', 'id', sku);
    const before = await checkoutEffects(fixture);
    const result = await fixture.submit(quote.total_kmf);
    expect(result.status).toBe(409);
    expect(result.body).toMatchObject({
      code: 'qualified_supplier_offer_unavailable',
      reason: 'MANUAL_SUPPLIER_IDENTITY_REQUIRED',
      product_id: fixture.product,
    });
    expect(await checkoutEffects(fixture)).toEqual(before);
    const { rows } = await db.query('SELECT stock FROM product_skus WHERE id=$1', [sku]);
    expect(rows).toEqual([{ stock: 30 }]);
  });

  test.each(marketCases)('G6 N01-%s — le checkout refuse un prix local inactif', async (code, currency) => {
    const fixture = await marketCheckoutFixture(code, currency);
    await fixture.preview();
    await db.query('DELETE FROM product_market_price_drafts WHERE id=$1', [fixture.decision.id]);
    const before = await fixture.snapshot();
    const refused = await fixture.submit(25000);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('market_price_not_purchasable');
    expect(await fixture.snapshot()).toEqual(before);
  });

  test.each(marketCases)('G6 N02-%s — un prix actif ne rend pas un produit masqué achetable', async (code, currency) => {
    const fixture = await marketCheckoutFixture(code, currency);
    await fixture.preview();
    await db.query("UPDATE product_market_exposure SET commercial_exposure='DISABLED' WHERE market_id=$1 AND product_id=$2",
      [fixture.market.id, fixture.product]);
    const before = await fixture.snapshot();
    const refused = await fixture.submit(25000);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('market_product_not_exposed');
    expect(await fixture.snapshot()).toEqual(before);
    const { rows: [exposure] } = await db.query(
      'SELECT commercial_exposure FROM product_market_exposure WHERE market_id=$1 AND product_id=$2',
      [fixture.market.id, fixture.product]
    );
    expect(exposure.commercial_exposure).toBe('DISABLED');
  });

  test.each(marketCases)('G6 N06-%s — le nouveau prix exige une acceptation explicite', async (code, currency) => {
    const fixture = await marketCheckoutFixture(code, currency);
    const quote = await fixture.preview();
    expect(quote.market_currency).toBe(currency);
    await db.query('UPDATE product_market_price_drafts SET amount=30000 WHERE id=$1', [fixture.decision.id]);
    const before = await fixture.snapshot();
    const refused = await fixture.submit(quote.total_kmf);
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: 'price_changed', expected_total_kmf: quote.total_kmf });
    expect(refused.body.current_total_kmf).toBeGreaterThan(quote.total_kmf);
    expect(await fixture.snapshot()).toEqual(before);
    const accepted = await fixture.submit(refused.body.current_total_kmf);
    expect(accepted.status).toBe(201);
    expect(await fixture.snapshot()).toEqual([
      expect.objectContaining({ id: accepted.body.order.id, total_kmf: refused.body.current_total_kmf, payment_status: 'pending' }),
    ]);
  });

  it('G6 N07/N08 — deux soumissions concurrentes et rejeu : une seule commande encaissable', async () => {
    const productId = await seedProduct('checkout-replay');
    const key = uuid();
    const [first, second] = await Promise.all([checkout(productId, { key }), checkout(productId, { key })]);
    expect([first.status, second.status].sort()).toEqual([200, 201]);
    const created = first.status === 201 ? first : second;
    const replay = first.status === 200 ? first : second;
    const orderId = created.body.order.id;
    expect(replay.body).toMatchObject({ replayed: true, order: { id: orderId } });
    const effects=async()=>(await db.query(`SELECT o.status,o.payment_status,(SELECT count(*)::int FROM cash_collections WHERE order_id=o.id) AS cash,(SELECT count(*)::int FROM refunds WHERE order_id=o.id) AS refunds,(SELECT count(*)::int FROM wallet_transactions WHERE reference_id=o.id) AS wallet,(SELECT stock FROM products WHERE id=$2) AS stock FROM orders o WHERE o.id=$1`,[orderId,productId])).rows[0];
    const beforeRetry=await effects();
    expect(beforeRetry).toEqual({status:'pending',payment_status:'pending',cash:0,refunds:0,wallet:0,stock:30});
    const retry = await checkout(productId, { key });
    expect(retry.status).toBe(200);
    expect(retry.body).toMatchObject({ replayed: true, order: { id: orderId } });
    expect((await checkout(productId, { key, quantity: 2 })).status).toBe(409);
    expect(await effects()).toEqual(beforeRetry);

    const { rows } = await db.query(`
      SELECT o.id,o.payment_status,oi.quantity,p.stock,k.order_id AS claimed_order
      FROM order_items oi JOIN orders o ON o.id=oi.order_id
      JOIN products p ON p.id=oi.product_id
      JOIN order_checkout_idempotency k ON k.user_id=o.user_id AND k.idempotency_key=$3
      WHERE o.user_id=$1 AND oi.product_id=$2`, [clientId, productId, key]);
    expect(rows).toEqual([{ id: orderId, payment_status: 'pending', quantity: 1, stock: 30, claimed_order: orderId }]);
    expect(await historyOf(orderId)).toEqual(['pending']);
  });

  // ── 3. ANNULATION AVANT ordered ──────────────────────────────────────────
  it('3 — annulation avant ordered : acceptée, statut cancelled, trace de transition', async () => {
    const productId = await seedProduct('cancelok');
    const order = await createOrder(productId);

    expect((await orderRow(order.id)).status).toBe('pending');

    const res = await request(app)
      .post(`/api/orders/${order.id}/cancel`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ reason: 'e2e — changement d’avis' });

    expect(res.status).toBe(200);

    const row = await orderRow(order.id);
    expect(row.status).toBe('cancelled');

    // Invariant « transition uniquement via order-status-machine.js » : la
    // machine est le seul chemin qui écrit dans order_status_history.
    expect(await historyOf(order.id)).toContain('cancelled');
  });

  // ── 4. GARDE DE PROPRIÉTÉ ────────────────────────────────────────────────
  it("4 — un autre client ne peut pas annuler la commande d'autrui", async () => {
    const productId = await seedProduct('idor');
    const order = await createOrder(productId);

    const res = await request(app)
      .post(`/api/orders/${order.id}/cancel`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ reason: 'tentative' });

    expect(res.status).toBe(403);
    expect((await orderRow(order.id)).status).toBe('pending');
    expect(await historyOf(order.id)).not.toContain('cancelled');
  });

  // ── 5. DOUBLE ANNULATION ─────────────────────────────────────────────────
  it('5 — annuler deux fois : le second appel est refusé sans second effet', async () => {
    const productId = await seedProduct('twice');
    const order = await createOrder(productId);

    const first = await request(app)
      .post(`/api/orders/${order.id}/cancel`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ reason: 'e2e' });
    expect(first.status).toBe(200);
    const historyAfterFirst = await historyOf(order.id);

    const second = await request(app)
      .post(`/api/orders/${order.id}/cancel`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ reason: 'e2e-rejeu' });

    expect(second.status).toBe(422);
    expect((await orderRow(order.id)).status).toBe('cancelled');
    expect(await historyOf(order.id)).toEqual(historyAfterFirst);
  });

  // ── 6. AU-DELÀ DU CUTOFF ─────────────────────────────────────────────────
  it("G6 N39 F3 — commande payée et embarquée : annulation refusée, aucun remboursement", async () => {
    const productId = await seedProduct('cutoff');
    const order = await createOrder(productId);

    // On amène la commande au-delà du cutoff par la machine de statut réelle. Ce test porte sur le cutoff
    // d'annulation, pas sur la réception : la matière est reçue par fixture pour franchir le gate C2.
    const { rows: [ctx] } = await db.query(
      `SELECT o.market_id, o.relais_id, oi.id AS item_id, oi.product_id
         FROM orders o JOIN order_items oi ON oi.order_id = o.id WHERE o.id = $1 LIMIT 1`, [order.id]);
    await seedPhysicalReceiptForTest(db, cleanup, {
      orderId: order.id, itemId: ctx.item_id, productId: ctx.product_id, marketId: ctx.market_id, relaisId: ctx.relais_id, quantity: 1,
    });
    await db.query("UPDATE orders SET payment_status='paid' WHERE id=$1", [order.id]);
    const { transitionOrderStatus } = require('../../services/order-status-machine');
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      for (const s of ['confirmed', 'ordered', 'purchasing', 'preparation', 'shipped']) {
        await transitionOrderStatus({
          client, orderId: order.id, newStatus: s, actorRole: 'admin', source: 'e2e_cutoff_setup',
        });
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    expect(await orderRow(order.id)).toMatchObject({ status: 'shipped', payment_status: 'paid' });
    const shipId = uuid();
    const boxId = uuid();
    const shipmentRef = tag('n39-f3-shipment');
    cleanup.trackSql(`
      BEGIN;
      SET LOCAL session_replication_role = replica;
      DELETE FROM international_shipment_events WHERE shipment_id='${shipId}';
      DELETE FROM international_shipment_hub_units WHERE shipment_id='${shipId}';
      DELETE FROM international_shipments WHERE id='${shipId}';
      DELETE FROM hub_physical_unit_placements WHERE physical_unit_id='${boxId}';
      DELETE FROM hub_physical_units WHERE id='${boxId}';
      COMMIT;
    `);
    await db.withTransaction(async tx => {
      await tx.query('SET LOCAL session_replication_role = replica');
      await tx.query(`
        INSERT INTO hub_physical_units(id, reference, unit_type, state, market_id)
        VALUES($1,$2,'MARKET_PARCEL','DISPATCHED',$3)`, [boxId, tag('n39-f3-box'), ctx.market_id]);
      await tx.query(`
        INSERT INTO hub_physical_unit_placements(physical_unit_id, allocation_id, quantity, operation_type)
        SELECT $1,id,1,'REPACK' FROM hub_purchase_allocations WHERE order_id=$2 AND order_item_id=$3`,
      [boxId, order.id, ctx.item_id]);
      await tx.query(`
        INSERT INTO international_shipments(id,market_id,reference,created_by,stage,forwarder_name,transport_mode)
        VALUES($1,$2,$3,$4,'hub_ready','Transitaire test','sea')`, [shipId, ctx.market_id, shipmentRef, adminId]);
      await tx.query('INSERT INTO international_shipment_hub_units(shipment_id,physical_unit_id) VALUES($1,$2)', [shipId, boxId]);
    });
    const journey = require('../../services/international-shipment-journey');
    await expect(journey.transition({ id: ctx.market_id, code: 'KM' }, { id: adminId, role: 'admin' }, shipmentRef,
      { to_stage: 'handed_over', proof_ref: 'TEST-N39-HANDOVER' })).resolves.toMatchObject({ stage: 'handed_over' });
    const shipmentState = async () => (await db.query(`
      SELECT s.stage,u.state AS box_state,p.quantity,
        (SELECT count(*)::int FROM international_shipment_events WHERE shipment_id=s.id AND to_stage='handed_over') AS handovers
      FROM international_shipments s JOIN international_shipment_hub_units h ON h.shipment_id=s.id
      JOIN hub_physical_units u ON u.id=h.physical_unit_id
      JOIN hub_physical_unit_placements p ON p.physical_unit_id=u.id
      JOIN hub_purchase_allocations a ON a.id=p.allocation_id WHERE s.id=$1 AND a.order_id=$2`,
    [shipId, order.id])).rows[0];
    const shipped = await shipmentState();
    expect(shipped).toEqual({ stage: 'handed_over', box_state: 'DISPATCHED', quantity: 1, handovers: 1 });
    const historyBefore = await historyOf(order.id);
    const money = async () => (await db.query(`
      SELECT (SELECT count(*)::int FROM refunds WHERE order_id=$1) AS refunds,
             (SELECT count(*)::int FROM refund_execution_intents WHERE order_id=$1) AS intents,
             (SELECT count(*)::int FROM wallet_transactions WHERE reference_id=$1 AND type='credit') AS wallet_credits`,
    [order.id])).rows[0];
    const before = await money();
    expect(before).toEqual({ refunds: 0, intents: 0, wallet_credits: 0 });

    const res = await request(app)
      .post(`/api/orders/${order.id}/cancel`)
      .set('Authorization', `Bearer ${clientToken}`)
      .send({ reason: 'trop tard' });

    // Une commande expédiée ne s'annule pas côté client : c'est un retour SAV.
    expect(res.status).toBe(422);
    expect((await orderRow(order.id)).status).toBe('shipped');
    expect(await historyOf(order.id)).toEqual(historyBefore);
    expect(await money()).toEqual(before);
    expect(await shipmentState()).toEqual(shipped);
  });
});
