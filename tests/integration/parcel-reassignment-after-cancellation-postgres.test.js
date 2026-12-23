'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration parcel-reassignment-after-cancellation-postgres.test.js
 * @brief Un colis annulé libère ses articles : réaffectation unique, tracée et atomique ; jamais un article
 *        remboursé, expédié ou déjà couvert par un colis actif.
 */

jest.setTimeout(60000);

if (!process.env.DATABASE_URL) {
  describe.skip('réaffectation après annulation (needs DATABASE_URL)', () => { test('skipped', () => {}); });
} else {
  const crypto = require('crypto');
  const db = require('../../db');
  const { distributeOrder } = require('../../services/auto-parcel');
  const { transitionParcelStatus } = require('../../services/parcel-operations');
  const { addParcelItemTraced } = require('../../services/parcel-item-mutation-service');

  const id = () => crypto.randomUUID();
  const q = (sql, params) => db.query(sql, params);
  const tag = `RAC-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const ids = { orders: [], relais: [], products: [], suppliers: [], units: [] };
  let market; let seq = 0;

  /** Commande IMPORT d'une ou plusieurs lignes, réellement reçues au Hub (triggers et FK actifs). */
  async function seedOrder(lines = 1) {
    seq += 1;
    const order = id(); const relay = id(); const supplier = id();
    ids.orders.push(order); ids.relais.push(relay); ids.suppliers.push(supplier);
    await q("INSERT INTO relais(id,name,agent_name,phone,address,market_id) VALUES($1,$2,'A','+269000','L',$3)", [relay, `${tag}-R${seq}`, market]);
    await q("INSERT INTO suppliers(id,name,platform) VALUES($1,$2,'noon')", [supplier, `${tag}-S${seq}`]);
    await q("INSERT INTO orders(id,reference,relais_id,market_id,total_kmf,payment_mode,status,payment_status) VALUES($1,$2,$3,$4,5000,'cash_relais','ordered','paid')", [order, `${tag}-O${seq}`, relay, market]);
    const items = [];
    for (let i = 0; i < lines; i += 1) {
      const [item, product, sku, po, line, alloc, unit] = Array.from({ length: 7 }, id);
      const ref = `${tag}-${seq}-${i}`;
      ids.products.push(product); ids.units.push(unit); items.push(item);
      await q('INSERT INTO products(id,name,price_kmf,stock) VALUES($1,$2,5000,10)', [product, ref]);
      await q('INSERT INTO product_skus(id,product_id,sku,stock) VALUES($1,$2,$3,10)', [sku, product, ref]);
      await q("INSERT INTO order_items(id,order_id,product_id,sku_id,quantity,price_kmf,fulfillment_source) VALUES($1,$2,$3,$4,1,5000,'IMPORT')", [item, order, product, sku]);
      await q('INSERT INTO purchase_orders(id,order_id,order_item_id,supplier_id,market_id,qty,supplier_sku,received_qty) VALUES($1,$2,$3,$4,$5,1,$6,1)', [po, order, item, supplier, market, ref]);
      await q("INSERT INTO purchase_lines(id,order_item_id,supplier_id,product_sku_id,supplier_sku,quantity,procurement_hub_ref,purchase_order_id) VALUES($1,$2,$3,$4,$5,1,'DXB',$6)", [line, item, supplier, sku, ref, po]);
      await q("INSERT INTO hub_purchase_allocations(id,purchase_order_id,purchase_line_id,order_id,order_item_id,product_sku_id,supplier_id,supplier_unit_ref,supplier_order_identity,quantity,market_id,destination_ref) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,1,$10,'KM')",
        [alloc, po, line, order, item, sku, supplier, ref, JSON.stringify({ provider: 'noon', version: 1, payload: { orderId: po } }), market]);
      await q("INSERT INTO hub_physical_units(id,reference,unit_type,state) VALUES($1,$2,'HANDLING_UNIT','RECEIVED')", [unit, `${tag}-U${seq}-${i}`]);
      await q("INSERT INTO hub_physical_unit_placements(physical_unit_id,allocation_id,quantity,operation_type) VALUES($1,$2,1,'RECEIVE')", [unit, alloc]);
    }
    return { order, items };
  }

  const cancel = (parcelId, reason = 'Erreur de préparation') => db.withTransaction(c => transitionParcelStatus(c, parcelId, 'cancelled', { cancelReason: reason }));
  const lines = async item => (await q(`SELECT pi.parcel_id, p.status, pi.quantity, pi.qty_allocated FROM parcel_items pi JOIN parcels p ON p.id=pi.parcel_id WHERE pi.order_item_id=$1`, [item])).rows;
  const events = async parcelId => (await q("SELECT event_type, metadata FROM parcel_events WHERE parcel_id=$1 AND event_type LIKE 'item_reassigned%'", [parcelId])).rows;
  const parcelsOf = async order => Number((await q('SELECT count(*)::int AS n FROM parcels WHERE order_id=$1', [order])).rows[0].n);
  const code = p => p.then(() => null, e => e.code || e.message);

  beforeAll(async () => { market = (await q("SELECT id FROM markets WHERE code='KM'")).rows[0].id; });

  afterAll(async () => {
    const c = await db.getClient();
    try {
      await c.query("SET session_replication_role='replica'");
      const mine = 'SELECT id FROM parcels WHERE order_id=ANY($1::uuid[])';
      await c.query(`DELETE FROM parcel_events WHERE parcel_id IN (${mine})`, [ids.orders]);
      await c.query(`DELETE FROM parcel_items WHERE parcel_id IN (${mine})`, [ids.orders]);
      await c.query('DELETE FROM parcels WHERE order_id=ANY($1::uuid[])', [ids.orders]);
      await c.query('DELETE FROM hub_physical_unit_placements WHERE physical_unit_id=ANY($1::uuid[])', [ids.units]);
      await c.query('DELETE FROM hub_physical_units WHERE id=ANY($1::uuid[])', [ids.units]);
      await c.query('DELETE FROM hub_purchase_allocations WHERE order_id=ANY($1::uuid[])', [ids.orders]);
      await c.query('DELETE FROM purchase_lines WHERE purchase_order_id IN (SELECT id FROM purchase_orders WHERE order_id=ANY($1::uuid[]))', [ids.orders]);
      await c.query('DELETE FROM purchase_orders WHERE order_id=ANY($1::uuid[])', [ids.orders]);
      await c.query('DELETE FROM order_items WHERE order_id=ANY($1::uuid[])', [ids.orders]);
      await c.query('DELETE FROM order_status_history WHERE order_id=ANY($1::uuid[])', [ids.orders]);
      await c.query('DELETE FROM orders WHERE id=ANY($1::uuid[])', [ids.orders]);
      await c.query('DELETE FROM product_skus WHERE product_id=ANY($1::uuid[])', [ids.products]);
      await c.query('DELETE FROM products WHERE id=ANY($1::uuid[])', [ids.products]);
      await c.query('DELETE FROM suppliers WHERE id=ANY($1::uuid[])', [ids.suppliers]);
      await c.query('DELETE FROM relais WHERE id=ANY($1::uuid[])', [ids.relais]);
    } finally { await c.query("SET session_replication_role='origin'"); c.release(); await db.pool.end(); }
  });

  test('colis annulé : l’article rejoint un nouveau colis actif, une seule fois, avec historique complet', async () => {
    const { order, items: [item] } = await seedOrder();
    const first = await distributeOrder(order);
    await cancel(first.parcel_id);
    const second = await distributeOrder(order);
    expect(second).toMatchObject({ success: true, items_assigned: 1 });
    expect(second.parcel_id).not.toBe(first.parcel_id);
    expect(await lines(item)).toEqual([{ parcel_id: second.parcel_id, status: 'preparation', quantity: 1, qty_allocated: 1 }]);
    const [out] = await events(first.parcel_id);
    expect(out).toMatchObject({ event_type: 'item_reassigned_out', metadata: {
      order_item_id: item, to_parcel_id: second.parcel_id, reason: 'parcel_cancelled',
      parcel_cancel_reason: 'Erreur de préparation', released_line: { quantity: 1, qty_allocated: 1, parcel_id: first.parcel_id } } });
    expect((await events(second.parcel_id)).map(e => e.event_type)).toEqual(['item_reassigned_in']);
    // Le colis annulé reste annulé : l'historique n'est pas réécrit.
    expect((await q('SELECT status FROM parcels WHERE id=$1', [first.parcel_id])).rows[0].status).toBe('cancelled');
    expect(await distributeOrder(order)).toMatchObject({ already_assigned: true });
  });

  test('répartitions concurrentes après annulation : un seul colis actif', async () => {
    const { order, items: [item] } = await seedOrder();
    await cancel((await distributeOrder(order)).parcel_id);
    const runs = await Promise.all([distributeOrder(order), distributeOrder(order), distributeOrder(order)]);
    expect(runs.filter(r => r.items_assigned === 1)).toHaveLength(1);
    expect(runs.filter(r => r.already_assigned)).toHaveLength(2);
    expect((await lines(item)).filter(l => l.status !== 'cancelled')).toHaveLength(1);
    expect(await parcelsOf(order)).toBe(2);
  });

  test('colis actif : double affectation toujours interdite', async () => {
    const { order, items: [item] } = await seedOrder();
    const active = await distributeOrder(order);
    const other = id();
    await q("INSERT INTO parcels(id,order_id,reference,status,type) VALUES($1,$2,$3,'preparation','standard')", [other, order, `${tag}-X${seq}`]);
    expect(await code(db.withTransaction(c => addParcelItemTraced(c, { parcelId: other, orderItemId: item })))).toBe('ITEM_ALREADY_IN_OTHER_PARCEL');
    expect(await code(q('INSERT INTO parcel_items(parcel_id,order_item_id,product_id,quantity) SELECT $1,id,product_id,1 FROM order_items WHERE id=$2', [other, item]))).toBe('23505');
    expect(await lines(item)).toMatchObject([{ parcel_id: active.parcel_id }]);
  });

  test('ajout manuel : autorisé depuis un colis annulé, avec trace', async () => {
    const { order, items: [item] } = await seedOrder();
    const first = await distributeOrder(order);
    await cancel(first.parcel_id);
    const other = id();
    await q("INSERT INTO parcels(id,order_id,reference,status,type) VALUES($1,$2,$3,'preparation','standard')", [other, order, `${tag}-M${seq}`]);
    await db.withTransaction(c => addParcelItemTraced(c, { parcelId: other, orderItemId: item }));
    expect(await lines(item)).toMatchObject([{ parcel_id: other, status: 'preparation' }]);
    expect(await events(first.parcel_id)).toHaveLength(1);
  });

  test('reliquat annulé (client remboursé) : jamais réaffecté, les autres articles partent', async () => {
    const { order, items: [refunded, ready] } = await seedOrder(2);
    const backorder = id();
    await q("INSERT INTO parcels(id,order_id,reference,status,type) VALUES($1,$2,$3,'draft','backorder')", [backorder, order, `${tag}-B${seq}`]);
    await q('INSERT INTO parcel_items(parcel_id,order_item_id,product_id,quantity) SELECT $1,id,product_id,1 FROM order_items WHERE id=$2', [backorder, refunded]);
    await cancel(backorder, 'Annulation backorder client');
    const out = await distributeOrder(order);
    expect(out).toMatchObject({ success: true, items_assigned: 1 });
    expect(await lines(ready)).toMatchObject([{ parcel_id: out.parcel_id }]);
    expect(await lines(refunded)).toMatchObject([{ parcel_id: backorder, status: 'cancelled' }]);
    expect(await code(db.withTransaction(c => addParcelItemTraced(c, { parcelId: out.parcel_id, orderItemId: refunded })))).toBe('PARCEL_LINE_REFUNDED_NOT_REASSIGNABLE');
    expect(await distributeOrder(order)).toMatchObject({ nothing_eligible: true });
  });

  test('article déjà expédié : refus, aucun colis créé, rien n’est modifié', async () => {
    const { order, items: [item] } = await seedOrder();
    const first = await distributeOrder(order);
    const c = await db.getClient();
    try {
      await c.query("SET session_replication_role='replica'");
      await c.query('UPDATE parcel_items SET qty_packed=1,qty_shipped=1 WHERE order_item_id=$1', [item]);
      await c.query("UPDATE parcels SET status='cancelled' WHERE id=$1", [first.parcel_id]);
    } finally { await c.query("SET session_replication_role='origin'"); c.release(); }
    expect(await code(distributeOrder(order))).toBe('PARCEL_LINE_ALREADY_SHIPPED');
    expect(await parcelsOf(order)).toBe(1);
    expect(await lines(item)).toMatchObject([{ parcel_id: first.parcel_id, status: 'cancelled' }]);
    expect(await events(first.parcel_id)).toEqual([]);
  });

  test('atomicité : une panne pendant la réaffectation restaure l’état d’avant', async () => {
    const { order, items: [item] } = await seedOrder();
    const first = await distributeOrder(order);
    await cancel(first.parcel_id);
    await expect(db.withTransaction(async (c) => {
      const query = (sql, args) => (/INSERT\s+INTO\s+parcel_items/i.test(String(sql)) ? Promise.reject(new Error('panne simulée')) : c.query(sql, args));
      await distributeOrder(order, { query });
    })).rejects.toThrow('panne simulée');
    expect(await lines(item)).toMatchObject([{ parcel_id: first.parcel_id, status: 'cancelled' }]);
    expect(await events(first.parcel_id)).toEqual([]);
    expect(await parcelsOf(order)).toBe(1);
  });
}
