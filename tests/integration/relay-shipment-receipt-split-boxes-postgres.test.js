'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration relay-shipment-receipt-split-boxes-postgres.test.js
 * @brief V35 #5239 : une même ligne de commande répartie sur deux KOMBOX arrivant à des moments différents s'atteste box par box (attestation additive par article et KOMBOX), sans attendre l'autre box ; historique immuable ; disponibilité = somme attestée.
 */

jest.setTimeout(60000);

if (!process.env.DATABASE_URL) {
  describe.skip('relay-shipment-receipt split boxes (needs DATABASE_URL)', () => { test('skipped', () => {}); });
} else {
  const crypto = require('crypto');
  const db = require('../../db');
  const relay = require('../../services/relay-shipment-receipt');
  const { collectPickupUnits } = require('../../services/scan-engine');

  describe('réception relais : même ligne sur 2 KOMBOX (K5A8D24 : 2 puis 3)', () => {
    const id = () => crypto.randomUUID();
    const q = (sql, params) => db.query(sql, params);
    const tag = `SPL-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`.toUpperCase();
    let km; let market; let user; let relaisId; let agent; let shipmentId; let ref; let orderId; let itemId; let allocId; let parcelId;
    const boxes = [];
    const labels = { 1: [], 2: [] };

    async function fixture(fn) {
      const client = await db.getClient();
      try { await client.query("SET session_replication_role='replica'"); await fn(client); }
      finally { await client.query("SET session_replication_role='origin'"); client.release(); }
    }
    // CHECK hub_scan_labels_short_alias_check : ^[A-HJ-NP-Z2-9]{8}$, UNIQUE : alias aléatoire dans l'alphabet autorisé.
    const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const alias = () => Array.from(crypto.randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('');

    beforeAll(async () => {
      km = (await q("SELECT id FROM markets WHERE code='KM'")).rows[0].id;
      market = { id: km, code: 'KM' };
      user = id(); relaisId = id();
      await q("INSERT INTO users(id,full_name,email,phone,role) VALUES($1,'SPL Agent',$2,$3,'agent_relais')", [user, `${tag.toLowerCase()}@komerce.test`, `+2693${String(Date.now()).slice(-7)}`]);
      await q("INSERT INTO relais(id,name,agent_name,phone,address,market_id) VALUES($1,$2,'A','+2693000031','R',$3)", [relaisId, `R-${tag}`, km]);
      agent = { id: user, role: 'agent_relais', relais_id: relaisId };
      orderId = id(); itemId = id(); allocId = id();
      const productId = id(); const skuId = id(); const supplier = id(); const poId = id();
      await q(`INSERT INTO orders(id,user_id,relais_id,market_id,reference,status,payment_status,payment_mode,total_kmf,total_eur)
               VALUES($1,$2,$3,$4,$5,'ordered','paid','stripe_eur',10000,20)`, [orderId, user, relaisId, km, `${tag}-O`]);
      await q("INSERT INTO products(id,name,price_kmf,cost_kmf,volume_cm3,stock,price_aed,inventory_model) VALUES($1,$2,10000,3000,1000,0,100,'SKU')", [productId, `Prod ${tag}`]);
      await q("INSERT INTO suppliers(id,name,platform,is_active) VALUES($1,$2,'local',true)", [supplier, `S ${tag}`]);
      const identity = { provider: 'local', version: 1, payload: { supplier_sku: `${tag}-S` } };
      await q(`INSERT INTO product_skus(id,product_id,sku,stock,is_active,source,supplier_sku,supplier_unit_ref,supplier_order_identity)
               VALUES($1,$2,$3,0,true,'SUPPLIER',$4,$5,$6::jsonb)`, [skuId, productId, `${tag}-SKU`, `${tag}-S`, `${tag}-U`, JSON.stringify(identity)]);
      await q("INSERT INTO order_items(id,order_id,product_id,quantity,price_kmf,sku_id,fulfillment_source) VALUES($1,$2,$3,5,10000,$4,'IMPORT')", [itemId, orderId, productId, skuId]);
      shipmentId = id(); ref = `${tag}-SHIP`;
      await q(`INSERT INTO international_shipments(id,market_id,reference,forwarder_name,transport_mode,stage,created_by)
               VALUES($1,$2,$3,'Transitaire','sea','local_delivery',$4)`, [shipmentId, km, ref, user]);
      await fixture(async (c) => {
        await c.query(`INSERT INTO purchase_orders(id,order_id,supplier_id,status,trigger_mode,procurement_hub_ref,market_id,qty,supplier_sku)
                       VALUES($1,NULL,$2,'hub_received','manual','DXB',$3,NULL,NULL)`, [poId, supplier, km]);
        await c.query(`INSERT INTO hub_purchase_allocations(id,purchase_order_id,order_id,order_item_id,product_sku_id,supplier_id,supplier_unit_ref,supplier_order_identity,quantity,market_id,destination_ref)
                       VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,5,$9,'KM')`, [allocId, poId, orderId, itemId, skuId, supplier, `${tag}-U`, JSON.stringify(identity), km]);
        const inbound = id();
        await c.query("INSERT INTO hub_physical_units(id,reference,unit_type,state,market_id) VALUES($1,$2,'SUPPLIER_PACKAGE','RECEIVED',$3)", [inbound, `${tag}-IN`, km]);
        await c.query("INSERT INTO hub_physical_unit_placements(physical_unit_id,allocation_id,quantity,operation_type) VALUES($1,$2,5,'RECEIVE')", [inbound, allocId]);
        for (const [index, qty] of [[1, 2], [2, 3]]) {
          const box = id(); boxes[index] = box;
          await c.query("INSERT INTO hub_physical_units(id,reference,unit_type,state,market_id) VALUES($1,$2,'MARKET_PARCEL','DISPATCHED',$3)", [box, `${tag}-BOX${index}`, km]);
          await c.query("INSERT INTO hub_physical_unit_placements(physical_unit_id,allocation_id,quantity,operation_type) VALUES($1,$2,$3,'REPACK')", [box, allocId, qty]);
          await c.query('INSERT INTO international_shipment_hub_units(shipment_id,physical_unit_id) VALUES($1,$2)', [shipmentId, box]);
          for (let n = 1; n <= qty; n += 1) {
            const labelId = id();
            const qr = `KQ1_${crypto.randomBytes(16).toString('hex').toUpperCase()}`;
            await c.query(`INSERT INTO hub_scan_labels(id,target_type,allocation_id,unit_number,market_id,relais_id,qr_value,short_alias)
                           VALUES($1,'ARTICLE',$2,$3,$4,$5,$6,$7)`, [labelId, allocId, (index === 1 ? 0 : 2) + n, km, relaisId, qr, alias(index, n)]);
            await c.query('INSERT INTO hub_scan_label_box_scans(label_id,allocation_id,from_unit_id,box_unit_id,actor_id) VALUES($1,$2,$3,$4,$5)', [labelId, allocId, inbound, box, user]);
            labels[index].push(qr);
          }
        }
      });
      parcelId = id();
      await q("INSERT INTO parcels(id,order_id,reference,type,status,relais_id) VALUES($1,$2,$3,'standard','preparation',$4)", [parcelId, orderId, `${tag}-P`, relaisId]);
      await q('INSERT INTO parcel_items(id,parcel_id,order_item_id,product_id,quantity) VALUES($1,$2,$3,$4,5)', [id(), parcelId, itemId, productId]);
    });
    afterAll(async () => { await db.pool.end().catch(() => {}); });

    const received = async () => Number((await q('SELECT COALESCE(SUM(qty_received),0)::int AS n FROM parcel_items WHERE order_item_id=$1', [itemId])).rows[0].n);

    test('KOMBOX 1 reçue : 2 unités disponibles sans attendre la KOMBOX 2 ; puis KOMBOX 2 : 3 de plus ; historique intact', async () => {
      const first = await relay.receiveShipment({ market, actor: agent, reference: ref, body: { proof_ref: 'BORD-BOX1', scanned_labels: labels[1] } });
      expect(first.complete).toBe(false);
      expect(first.stage).toBe('local_delivery');
      expect(first.receipts).toHaveLength(1);
      expect(first.receipts[0]).toMatchObject({ order_item_id: itemId, box_unit_id: boxes[1], expected: 2, received: 2, incident_id: null });
      expect(await received()).toBe(2);
      const historyBefore = (await q('SELECT id, box_unit_id, expected_qty, received_qty, proof_ref FROM international_shipment_relay_receipts WHERE shipment_id=$1', [shipmentId])).rows;
      expect(historyBefore).toHaveLength(1);

      // Remise des 2 unités disponibles par le moteur canonique (seul propriétaire de qty_collected), puis arrivée de la KOMBOX 2.
      const handed = await db.withTransaction((c) => collectPickupUnits(c, [{ order_item_id: itemId, quantity: 2 }]));
      expect(handed.touchedParcelIds).toEqual([parcelId]);
      expect(handed.completedParcelIds).toEqual([]);
      await expect(db.withTransaction((c) => collectPickupUnits(c, [{ order_item_id: itemId, quantity: 1 }])))
        .rejects.toMatchObject({ code: 'PICKUP_UNITS_NOT_AVAILABLE' });
      const second = await relay.receiveShipment({ market, actor: agent, reference: ref, body: { proof_ref: 'BORD-BOX2', scanned_labels: labels[2] } });
      expect(second.complete).toBe(true);
      expect(second.stage).toBe('relay_received');
      expect(second.receipts[0]).toMatchObject({ box_unit_id: boxes[2], expected: 3, received: 3 });
      expect(await received()).toBe(5);
      const row = (await q('SELECT qty_received, qty_collected FROM parcel_items WHERE order_item_id=$1', [itemId])).rows[0];
      expect(Number(row.qty_collected)).toBe(2);
      expect(Number(row.qty_received)).toBe(5);
      // 3 unités de plus disponibles à la remise après la KOMBOX 2, et pas une de plus.
      const more = await db.withTransaction((c) => collectPickupUnits(c, [{ order_item_id: itemId, quantity: 3 }]));
      expect(more.completedParcelIds).toEqual([parcelId]);
      expect(Number((await q('SELECT qty_collected FROM order_items WHERE id=$1', [itemId])).rows[0].qty_collected)).toBe(5);

      const historyAfter = (await q('SELECT id, box_unit_id, expected_qty, received_qty, proof_ref FROM international_shipment_relay_receipts WHERE shipment_id=$1 ORDER BY received_at', [shipmentId])).rows;
      expect(historyAfter).toHaveLength(2);
      expect(historyAfter[0]).toEqual(historyBefore[0]);
      expect(historyAfter.reduce((n, r) => n + Number(r.received_qty), 0)).toBe(5);
    });

    test('immuabilité par (article, KOMBOX) : une seconde attestation de la KOMBOX 1 est refusée, la somme reste 5', async () => {
      await expect(relay.receiveShipment({ market, actor: agent, reference: ref, body: { proof_ref: 'BORD-BIS', scanned_labels: labels[1] } }))
        .rejects.toMatchObject({ status: 409 });
      await expect(q('UPDATE international_shipment_relay_receipts SET received_qty = received_qty + 1 WHERE shipment_id=$1', [shipmentId]))
        .rejects.toThrow(/immutable/);
      const total = (await q('SELECT COALESCE(SUM(received_qty),0)::int AS n FROM international_shipment_relay_receipts WHERE shipment_id=$1', [shipmentId])).rows[0].n;
      expect(total).toBe(5);
    });
  });
}
