'use strict';

/**
 * @test-kind e2e
 * @test-runner jest
 * @test-requires postgres
 */
/**
 * E2E-MA-07 — Workspace Opérations : supervision pays sans autorité terrain implicite
 *
 * Feature propriétaire : market-delegation
 * Feature traversée    : operations
 *
 * Prouve :
 * - manager et viewer lisent les opérations de leur Market ID ;
 * - A ne lit jamais B et market_id navigateur est rejeté ;
 * - être manager pays ne transforme pas silencieusement l'utilisateur en agent_hub/agent_relais.
 *
 * Les actions terrain execution.* font l'objet d'un lane séparé : elles doivent
 * être explicitement déléguées, jamais héritées du simple statut de manager.
 */

const request = require('supertest');
const { describeE2E } = require('../helpers/e2eDbKit');
const {
  createMarketDelegationFixture,
  makeApp,
  bearer,
  uuid,
  tag,
} = require('../helpers/marketDelegationE2EKit');

jest.setTimeout(30000);

describeE2E('E2E-MA-07 — market-delegation · opérations lecture', ({ db }) => {
  let fx;
  let app;

  beforeAll(async () => {
    fx = await createMarketDelegationFixture(db);
    fx.cleanup.trackSql('DELETE FROM market_delegation_audit WHERE market_id IN ($1,$2)', [fx.marketA.id, fx.marketB.id]);
    app = makeApp([
      { mount: '/api/hub', modulePath: '../../routes/hub' },
      { mount: '/api/admin/workspaces/operations', modulePath: '../../routes/admin-operations-workspace' },
    ]);
  });

  afterAll(async () => {
    if (fx) await fx.cleanup.run();
  });

  it('1 — manager et viewer lisent le workspace Opérations de A', async () => {
    for (const actor of [fx.managerA, fx.viewerA]) {
      const res = await request(app)
        .get(`/api/admin/workspaces/operations/market/${fx.marketA.code}`)
        .set('Authorization', actor.token);
      expect(res.status).toBe(200);
    }
  });

  it('2 — le manager A ne peut lire le workspace de B', async () => {
    const res = await request(app)
      .get(`/api/admin/workspaces/operations/market/${fx.marketB.code}`)
      .set('Authorization', fx.managerA.token);
    expect(res.status).toBe(403);
  });

  it('3 — market_id navigateur est refusé avant le workspace', async () => {
    const res = await request(app)
      .get(`/api/admin/workspaces/operations/market/${fx.marketA.code}?market_id=${fx.marketB.id}`)
      .set('Authorization', fx.managerA.token);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('client_market_id_forbidden');
  });

  it('4 — le manager pays n’hérite d’aucune action terrain par son rôle projeté', async () => {
    const hubAction = await request(app)
      .post(`/api/admin/workspaces/operations/market/${fx.marketA.code}/distribution/run`)
      .set('Authorization', fx.managerA.token)
      .send({});
    expect(hubAction.status).toBe(403);

    const relayAction = await request(app)
      .post(`/api/admin/workspaces/operations/market/${fx.marketA.code}/orders/DOES-NOT-MATTER/confirm-cash`)
      .set('Authorization', fx.managerA.token)
      .send({});
    expect(relayAction.status).toBe(403);
  });

  it.each(['A','B'])('G6 N32 — marché synthétique %s : confirmation physique bornée par les droits et le marché', async side => {
    const [supplier, relais, product, sku, order, item, po, line] = Array.from({ length: 8 }, uuid);
    const label = tag('n32').toUpperCase();
    const market = side==='A'?fx.marketA:fx.marketB;
    const otherMarket = side==='A'?fx.marketB:fx.marketA;
    const otherAssignment = side==='A'?fx.assignmentB:fx.assignmentA;
    const localManager = side==='A'?fx.managerA:fx.managerB;
    const otherManager = side==='A'?fx.managerB:fx.managerA;
    expect((await request(app).get('/api/admin/workspaces/operations/market/'+market.code).set('Authorization',localManager.token)).status).toBe(200);
    expect((await request(app).get('/api/admin/workspaces/operations/market/'+market.code).set('Authorization',otherManager.token)).status).toBe(403);
    async function seed(table, sql, params) {
      fx.cleanup.track(table, 'id', params[0]);
      await db.query(sql, params);
    }

    await seed('suppliers', "INSERT INTO suppliers(id,name,platform,is_active) VALUES($1,$2,'noon',true)", [supplier, label]);
    await seed('relais', "INSERT INTO relais(id,name,agent_name,phone,address,market_id) VALUES($1,$2,'E2E','+269000555','E2E',$3)",
      [relais, label, market.id]);
    await seed('products', "INSERT INTO products(id,name,price_kmf,stock,inventory_model) VALUES($1,$2,10000,0,'SKU')", [product, label]);
    const identity = JSON.stringify({ provider: 'noon', version: 1, payload: { supplier_sku: label } });
    await seed('product_skus', `
      INSERT INTO product_skus(id,product_id,sku,stock,is_active,source,supplier_sku,supplier_unit_ref,supplier_order_identity)
      VALUES($1,$2,$3,0,true,'SUPPLIER',$3,$3,$4)`, [sku, product, label, identity]);
    await seed('orders', `
      INSERT INTO orders(id,user_id,relais_id,market_id,reference,status,payment_status,payment_mode,total_kmf,total_eur)
      VALUES($1,$2,$3,$4,$5,'ordered','paid','cash_relais',10000,20)`, [order, fx.outsider.id, relais, market.id, label]);
    await seed('order_items', `
      INSERT INTO order_items(id,order_id,product_id,sku_id,quantity,price_kmf,fulfillment_source)
      VALUES($1,$2,$3,$4,1,10000,'IMPORT')`, [item, order, product, sku]);
    await seed('purchase_orders', `
      INSERT INTO purchase_orders(id,supplier_id,market_id,procurement_hub_ref,trigger_mode,status,qty,supplier_sku)
      VALUES($1,$2,$3,'DXB','manual','draft',NULL,NULL)`, [po, supplier, market.id]);
    fx.cleanup.trackSql(`
      BEGIN;
      SET LOCAL session_replication_role = replica;
      DELETE FROM purchase_lines WHERE id='${line}';
      COMMIT;
    `);
    await db.query( `
      INSERT INTO purchase_lines(id,purchase_order_id,order_item_id,supplier_id,product_sku_id,supplier_sku,
        supplier_unit_ref,supplier_order_identity,quantity,supplier_unit_price,supplier_currency,procurement_hub_ref)
      VALUES($1,NULL,$2,$3,$4,$5,$5,$6,1,7,'USD','DXB')`, [line, item, supplier, sku, label, identity]);
    await db.query('UPDATE purchase_lines SET purchase_order_id=$2 WHERE id=$1', [line, po]);
    await db.query("UPDATE purchase_orders SET status='confirmed' WHERE id=$1", [po]);
    fx.cleanup.trackSql('DELETE FROM product_sku_physical_codes WHERE product_sku_id=$1', [sku]);
    fx.cleanup.trackSql('DELETE FROM market_delegation_audit WHERE market_id IN ($1,$2)', [otherMarket.id, market.id]);

    const body = { purchase_order_id: po, product_sku_id: sku, code: label, code_type: 'SUPPLIER_BARCODE', proof_ref: 'TEST-N32' };
    const confirm = actor => request(app).post('/api/hub/physical-codes/confirm').set('Authorization', actor.token).send(body);
    const codes = async () => (await db.query(
      'SELECT code,trust,confirmed_by,confirmation_proof_ref FROM product_sku_physical_codes WHERE product_sku_id=$1', [sku])).rows;

    const hubId = uuid();
    const membership = uuid();
    await seed('users', "INSERT INTO users(id,full_name,email,role) VALUES($1,$2,$3,'agent_hub')",
      [hubId, label, `${label.toLowerCase()}@komerce.test`]);
    await seed('assignment_memberships', "INSERT INTO assignment_memberships(id,assignment_id,user_id,status,granted_by) VALUES($1,$2,$3,'ACTIVE',$4)",
      [membership, otherAssignment.id, hubId, fx.central.id]);
    await seed('membership_capabilities', "INSERT INTO membership_capabilities(id,membership_id,capability,granted_by) VALUES($1,$2,'operations.read',$3)",
      [uuid(), membership, fx.central.id]);

    expect(await codes()).toEqual([]);
    const outside = await confirm({ token: bearer(hubId, 'agent_hub') });
    expect(outside.status).toBe(403);
    expect(outside.body.code).toBe('HUB_PHYSICAL_MARKET_SCOPE_MISMATCH');
    expect(await codes()).toEqual([]);
    for(const actor of [fx.viewerA,otherManager,fx.outsider]){
      expect((await confirm(actor)).status).toBe(403);
      expect(await codes()).toEqual([]);
    }
    const accepted = await confirm(fx.central);
    expect(accepted.status).toBe(201);
    expect(accepted.body).toMatchObject({ code: label, product_sku_id: sku, trust: 'CONFIRMED' });
    expect(await codes()).toEqual([{
      code: label, trust: 'CONFIRMED', confirmed_by: fx.central.id, confirmation_proof_ref: 'TEST-N32',
    }]);
  });

  async function mkUser(role) {
    const id = uuid();
    await db.query(
      `INSERT INTO users (id, full_name, email, phone, role) VALUES ($1,$2,$3,$4,$5)`,
      [id, `E2E ${role}`, `e2e-${role}-${id.slice(0, 8)}@komerce.test`, `+2693${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`, role]
    );
    fx.cleanup.track('users', 'id', id);
    fx.cleanup.trackSql('DELETE FROM market_delegation_audit WHERE actor_user_id = $1', [id]);
    return bearer(id, role);
  }

  it('5 — Hub central : agent_hub sans aucune membership lit et agit sur tout marché ACTIVE ; finance et sourcing restent refusés', async () => {
    const hub = await mkUser('agent_hub');
    for (const code of [fx.marketA.code, fx.marketB.code]) {
      const read = await request(app).get(`/api/admin/workspaces/operations/market/${code}`).set('Authorization', hub);
      expect(read.status).toBe(200);
    }
    const action = await request(app)
      .post(`/api/admin/workspaces/operations/market/${fx.marketB.code}/distribution/run`)
      .set('Authorization', hub).send({});
    expect(action.status).not.toBe(403);
    for (const role of ['finance', 'sourcing']) {
      const denied = await request(app)
        .get(`/api/admin/workspaces/operations/market/${fx.marketA.code}`).set('Authorization', await mkUser(role));
      expect(denied.status).toBe(403);
    }
  });

  it('6 — le Hub central ne confère aucun droit au-delà du Hub : suspendu = retour à la preuve de membership ; relais inchangé', async () => {
    await db.query("UPDATE markets SET lifecycle_status='SUSPENDED' WHERE id=$1", [fx.marketB.id]);
    try {
      const hub = await mkUser('agent_hub');
      const res = await request(app).post(`/api/admin/workspaces/operations/market/${fx.marketB.code}/distribution/run`).set('Authorization', hub).send({});
      expect(res.status).toBe(403);
      const relay = await request(app).post(`/api/admin/workspaces/operations/market/${fx.marketA.code}/orders/X/confirm-cash`).set('Authorization', await mkUser('agent_relais')).send({});
      expect(relay.status).toBe(403);
    } finally {
      await db.query("UPDATE markets SET lifecycle_status='ACTIVE' WHERE id=$1", [fx.marketB.id]);
    }
  });
});
