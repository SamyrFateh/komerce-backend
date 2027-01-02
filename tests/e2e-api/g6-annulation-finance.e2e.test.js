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

const { describeE2E, createCleanup, activateLocalPrice, seedPhysicalReceiptForTest, RUN_TAG, tag, uuid } = require('../helpers/e2eDbKit');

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
    await require('../helpers/e2eDbKit').attachTestSupplier(db, id);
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
    const target=require('../helpers/e2eDbKit').assertTestDatabase();
    if(!['127.0.0.1','localhost','::1','[::1]'].includes(target.host))throw new Error('Loopback only');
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


  async function paidOrder(label){
    const productId=await seedProduct(label);
    const order=await createOrder(productId);
    // Seed un encaissement local vérifié, pas de capture PSP.
    await db.query("UPDATE orders SET payment_status='paid',status='confirmed',ordered_at=now() WHERE id=$1",[order.id]);
    await db.query('INSERT INTO cash_collections(order_id,amount_kmf,collected_by,relais_id) VALUES($1,$2,$3,$4)',[order.id,order.total_kmf,adminId,relaisId]);
    cleanup.trackSql(`BEGIN; SET LOCAL session_replication_role=replica;
      DELETE FROM transaction_documents WHERE order_id=$1;
      DELETE FROM wallet_credit_lots WHERE source_order_id=$1;
      DELETE FROM refunds WHERE order_id=$1;
      DELETE FROM wallet_transactions WHERE reference_id=$1;
      DELETE FROM cash_collections WHERE order_id=$1;
      DELETE FROM refund_execution_intents WHERE order_id=$1;
      COMMIT;`.replaceAll('$1',"'"+order.id+"'"));
    return order;
  }
  async function money(id){
    return (await db.query(`SELECT o.status,o.payment_status,o.total_kmf,
      ARRAY(SELECT to_jsonb(r) FROM refunds r WHERE r.order_id=o.id ORDER BY r.id) AS refunds,
      ARRAY(SELECT to_jsonb(w) FROM wallet_transactions w WHERE w.reference_id=o.id ORDER BY w.id) AS credits,
      ARRAY(SELECT to_jsonb(c) FROM cash_collections c WHERE c.order_id=o.id ORDER BY c.id) AS cash,
      ARRAY(SELECT to_jsonb(i) FROM refund_execution_intents i WHERE i.order_id=o.id ORDER BY i.id) AS intents
      FROM orders o WHERE o.id=$1`,[id])).rows[0];
  }
  const cancel=id=>request(app).post('/api/orders/'+id+'/cancel').set('Authorization','Bearer '+clientToken).send({reason:'Annulation G6'});
  it('G6 N39 F1 — dans les 24h, intégralité de l’encaissement restituée une seule fois',async()=>{
    const order=await paidOrder('f1');
    const before=await money(order.id);
    expect(before.refunds).toEqual([]);
    const res=await cancel(order.id);
    expect(res.status).toBe(200);
    const after=await money(order.id);
    expect(after.status).toBe('cancelled');
    expect(after.refunds).toHaveLength(1);
    expect(Number(after.refunds[0].amount_kmf)).toBe(Number(order.total_kmf));
    expect(after.refunds[0].status).toBe('completed');
    expect(after.credits.filter(x=>x.type==='credit')).toHaveLength(1);
    expect(after.cash).toEqual(before.cash);
    expect(after.intents).toEqual([]);
    expect((await cancel(order.id)).status).toBe(422);
    expect(await money(order.id)).toEqual(after);
  });
  it('G6 N39 F2 — achat engagé hors plancher : aucune annulation ou restitution silencieuse',async()=>{
    const order=await paidOrder('f2');
    const {rows:[item]}=await db.query('SELECT id,product_id FROM order_items WHERE order_id=$1',[order.id]);
    const supplier=uuid(),po=uuid(),sku=uuid();
    await db.query("INSERT INTO suppliers(id,name,platform,is_active) VALUES($1,$2,'local',true)",[supplier,tag('f2-supplier')]);
    await db.query("INSERT INTO product_skus(id,product_id,sku,stock,is_active,source,supplier_sku,supplier_unit_ref,supplier_order_identity) VALUES($1,$2,$3,0,true,'SUPPLIER',$3,$3,$4::jsonb)",[sku,item.product_id,tag('f2-sku'),JSON.stringify({provider:'local',version:1,payload:{supplier_sku:'test-f2'}})]);
    cleanup.trackSql(`BEGIN; SET LOCAL session_replication_role=replica; DELETE FROM purchase_orders WHERE id='${po}'; DELETE FROM product_skus WHERE id='${sku}'; DELETE FROM suppliers WHERE id='${supplier}'; COMMIT;`);
    await db.withTransaction(async tx=>{
      await tx.query('SET LOCAL session_replication_role=replica');
      await tx.query("UPDATE orders SET status='ordered',ordered_at=now()-interval '48 hours',created_at=now()-interval '48 hours' WHERE id=$1",[order.id]);
      await tx.query("INSERT INTO purchase_orders(id,order_id,order_item_id,product_sku_id,supplier_id,supplier_sku,status,trigger_mode,qty,market_id) SELECT $1,id,$2,$3,$4,'F2-TEST','confirmed','manual',1,market_id FROM orders WHERE id=$5",[po,item.id,sku,supplier,order.id]);
    });
    const before=await money(order.id);
    const poBefore=(await db.query('SELECT to_jsonb(p) AS po FROM purchase_orders p WHERE id=$1',[po])).rows[0];
    const res=await cancel(order.id);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('CANCEL_REQUEST_REQUIRED');
    expect(await money(order.id)).toEqual(before);
    expect((await db.query('SELECT to_jsonb(p) AS po FROM purchase_orders p WHERE id=$1',[po])).rows[0]).toEqual(poBefore);
  });
  it.each(['draft','notified'])('G6 N39 F2 — PO groupée %s engagée avant projection ordered : refus exact et zéro mutation',async(status)=>{
    const order=await paidOrder('f2-grouped-'+status);
    const {rows:[item]}=await db.query('SELECT id FROM order_items WHERE order_id=$1',[order.id]);
    const supplier=uuid(),po=uuid(),line=uuid();
    await db.query("INSERT INTO suppliers(id,name,platform,is_active) VALUES($1,$2,'local',true)",[supplier,tag('f2-grouped-supplier')]);
    cleanup.trackSql(`BEGIN; SET LOCAL session_replication_role=replica;
      DELETE FROM purchase_order_authorizations WHERE purchase_order_id='${po}';
      DELETE FROM purchase_lines WHERE id='${line}';
      DELETE FROM purchase_orders WHERE id='${po}';
      DELETE FROM suppliers WHERE id='${supplier}'; COMMIT;`);
    // Isolate only the starting state; execute the actual HTTP cancel route.
    await db.withTransaction(async tx=>{
      await tx.query('SET LOCAL session_replication_role=replica');
      await tx.query("UPDATE orders SET status='confirmed',ordered_at=NULL,created_at=now()-interval '48 hours' WHERE id=$1",[order.id]);
      const {rows:[column]}=await tx.query("SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='orders' AND column_name='confirmed_at'");
      if(column)await tx.query("UPDATE orders SET confirmed_at=now()-interval '48 hours' WHERE id=$1",[order.id]);
      await tx.query("INSERT INTO purchase_orders(id,order_id,supplier_id,status,trigger_mode,procurement_hub_ref,market_id,qty,supplier_sku) SELECT $1,NULL,$2,$3,'manual','DXB',market_id,NULL,NULL FROM orders WHERE id=$4",[po,supplier,status,order.id]);
      await tx.query("INSERT INTO purchase_lines(id,purchase_order_id,order_item_id,supplier_id,supplier_sku,quantity,supplier_unit_price,supplier_currency,procurement_hub_ref) VALUES($1,$2,$3,$4,'F2-GROUPED',1,25,'AED','DXB')",[line,po,item.id,supplier]);
      await tx.query("INSERT INTO purchase_order_authorizations(purchase_order_id,authorization_type,decided_by,amount,currency,proof_ref) VALUES($1,'purchase_commitment',$2,25,'AED',$3)",[po,adminId,tag('f2-commitment')]);
    });
    const snapshot=async()=>({money:await money(order.id),
      po:(await db.query('SELECT to_jsonb(p) AS po FROM purchase_orders p WHERE id=$1',[po])).rows,
      lines:(await db.query('SELECT to_jsonb(l) AS line FROM purchase_lines l WHERE id=$1',[line])).rows,
      authorizations:(await db.query('SELECT to_jsonb(a) AS authorization FROM purchase_order_authorizations a WHERE purchase_order_id=$1',[po])).rows,
      documents:(await db.query('SELECT id FROM transaction_documents WHERE order_id=$1 ORDER BY id',[order.id])).rows});
    const before=await snapshot();
    expect(before.money.status).toBe('confirmed');
    for(let i=0;i<2;i++){
      const res=await cancel(order.id);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('CANCEL_REQUEST_REQUIRED');
      expect(await snapshot()).toEqual(before);
    }
  });
});
