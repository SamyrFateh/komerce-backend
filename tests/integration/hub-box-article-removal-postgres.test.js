'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration hub-box-article-removal-postgres.test.js
 * @brief V42 (C9) : retrait d'un article d'une KOMBOX ouverte par le moteur de placement canonique (REPACK inverse) : placer en A, retirer, replacer en B ; la réception relais et la lecture PO <-> KOMBOX ne voient que B, l'historique de A est conservé ; refus sur KOMBOX fermée ou expédiée, mauvais article, preuve manquante.
 */

jest.setTimeout(60000);

if (!process.env.DATABASE_URL) {
  describe.skip('retrait d\'un article d\'une KOMBOX (needs DATABASE_URL)', () => { test('skipped', () => {}); });
} else {
  const crypto = require('crypto');
  const db = require('../../db');
  const identity = require('../../services/hub-physical-identity');
  const removal = require('../../services/hub-box-article-removal');
  const relay = require('../../services/relay-shipment-receipt');

  describe('C9 : placer en A, retirer, replacer en B', () => {
    const id = () => crypto.randomUUID();
    const q = (sql, params) => db.query(sql, params);
    const tag = `RMV-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`.toUpperCase();
    const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const alias = () => Array.from(crypto.randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join('');
    let km; let market; let user; let relaisId; let agent; let orderId; let itemId; let allocId; let inbound; let shipmentId; let ref;
    let boxA; let boxB; let boxC;
    const codes = [];

    async function fixture(fn) {
      const client = await db.getClient();
      try { await client.query("SET session_replication_role='replica'"); await fn(client); }
      finally { await client.query("SET session_replication_role='origin'"); client.release(); }
    }
    const place = (toUnitId, code) => db.withTransaction((c) => identity.moveAllocationQuantity(c, {
      fromUnitId: inbound, toUnitId, allocationId: allocId, quantity: 1, operationType: 'REPACK', evidenceMethod: 'SCAN', evidenceCode: code, actorId: user,
    }));
    const remove = (boxUnitId, extra) => db.withTransaction((c) => removal.removeAllocationFromBox(c, {
      boxUnitId, allocationId: allocId, quantity: 1, actorId: user, ...extra,
    }));
    const activePlacements = async () => (await q(
      `SELECT p.physical_unit_id, u.reference, SUM(p.quantity)::int AS qty FROM hub_physical_unit_placements p
         JOIN hub_physical_units u ON u.id = p.physical_unit_id
        WHERE p.allocation_id = $1 AND p.removed_at IS NULL AND u.unit_type = 'MARKET_PARCEL' GROUP BY p.physical_unit_id, u.reference`, [allocId])).rows;

    beforeAll(async () => {
      km = (await q("SELECT id FROM markets WHERE code='KM'")).rows[0].id;
      market = { id: km, code: 'KM' };
      user = id(); relaisId = id(); orderId = id(); itemId = id(); allocId = id(); inbound = id();
      boxA = id(); boxB = id(); boxC = id();
      const productId = id(); const skuId = id(); const supplier = id(); const poId = id();
      await q("INSERT INTO users(id,full_name,email,phone,role) VALUES($1,'RMV Agent',$2,$3,'agent_relais')", [user, `${tag.toLowerCase()}@komerce.test`, `+2693${String(Date.now()).slice(-7)}`]);
      await q("INSERT INTO relais(id,name,agent_name,phone,address,market_id) VALUES($1,$2,'A','+2693000032','R',$3)", [relaisId, `R-${tag}`, km]);
      agent = { id: user, role: 'agent_relais', relais_id: relaisId };
      await q(`INSERT INTO orders(id,user_id,relais_id,market_id,reference,status,payment_status,payment_mode,total_kmf,total_eur)
               VALUES($1,$2,$3,$4,$5,'ordered','paid','stripe_eur',10000,20)`, [orderId, user, relaisId, km, `${tag}-O`]);
      await q("INSERT INTO products(id,name,price_kmf,cost_kmf,volume_cm3,stock,price_aed,inventory_model) VALUES($1,$2,10000,3000,1000,0,100,'SKU')", [productId, `Prod ${tag}`]);
      await q("INSERT INTO suppliers(id,name,platform,is_active) VALUES($1,$2,'local',true)", [supplier, `S ${tag}`]);
      const supplierIdentity = { provider: 'local', version: 1, payload: { supplier_sku: `${tag}-S` } };
      await q(`INSERT INTO product_skus(id,product_id,sku,stock,is_active,source,supplier_sku,supplier_unit_ref,supplier_order_identity)
               VALUES($1,$2,$3,0,true,'SUPPLIER',$4,$5,$6::jsonb)`, [skuId, productId, `${tag}-SKU`, `${tag}-S`, `${tag}-U`, JSON.stringify(supplierIdentity)]);
      await q("INSERT INTO order_items(id,order_id,product_id,quantity,price_kmf,sku_id,fulfillment_source) VALUES($1,$2,$3,3,10000,$4,'IMPORT')", [itemId, orderId, productId, skuId]);
      shipmentId = id(); ref = `${tag}-SHIP`;
      await q(`INSERT INTO international_shipments(id,market_id,reference,forwarder_name,transport_mode,stage,created_by)
               VALUES($1,$2,$3,'Transitaire','sea','local_delivery',$4)`, [shipmentId, km, ref, user]);
      await fixture(async (c) => {
        await c.query(`INSERT INTO purchase_orders(id,order_id,supplier_id,status,trigger_mode,procurement_hub_ref,market_id,qty,supplier_sku)
                       VALUES($1,NULL,$2,'hub_received','manual','DXB',$3,NULL,NULL)`, [poId, supplier, km]);
        await c.query(`INSERT INTO hub_purchase_allocations(id,purchase_order_id,order_id,order_item_id,product_sku_id,supplier_id,supplier_unit_ref,supplier_order_identity,quantity,market_id,destination_ref)
                       VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,3,$9,'KM')`, [allocId, poId, orderId, itemId, skuId, supplier, `${tag}-U`, JSON.stringify(supplierIdentity), km]);
        await c.query("INSERT INTO hub_physical_units(id,reference,unit_type,state,market_id) VALUES($1,$2,'SUPPLIER_PACKAGE','RECEIVED',$3)", [inbound, `${tag}-IN`, km]);
        await c.query("INSERT INTO hub_physical_unit_placements(physical_unit_id,allocation_id,quantity,operation_type) VALUES($1,$2,3,'RECEIVE')", [inbound, allocId]);
        for (const [box, name] of [[boxA, 'A'], [boxB, 'B'], [boxC, 'C']]) {
          await c.query("INSERT INTO hub_physical_units(id,reference,unit_type,state,market_id) VALUES($1,$2,'MARKET_PARCEL','RECEIVED',$3)", [box, `${tag}-BOX${name}`, km]);
        }
        for (let n = 1; n <= 3; n += 1) {
          const qr = `KQ1_${crypto.randomBytes(16).toString('hex').toUpperCase()}`;
          codes.push(qr);
          await c.query(`INSERT INTO hub_scan_labels(id,target_type,allocation_id,unit_number,market_id,relais_id,qr_value,short_alias)
                         VALUES($1,'ARTICLE',$2,$3,$4,$5,$6,$7)`, [id(), allocId, n, km, relaisId, qr, alias()]);
        }
      });
    });
    afterAll(async () => { await db.pool.end().catch(() => {}); });

    test('placer en A, retirer, replacer en B : B seule est active, A reste dans l\'historique, la réception relais ne voit que B', async () => {
      await place(boxA, codes[0]);
      expect((await activePlacements()).map((r) => r.physical_unit_id)).toEqual([boxA]);

      // Sans retrait, replacer la même étiquette en B reste refusé (une étiquette = un placement actif).
      await expect(place(boxB, codes[0])).rejects.toMatchObject({ code: 'HUB_BOX_ITEM_LABEL_ALREADY_USED' });

      const removed = await remove(boxA, { evidenceMethod: 'SCAN', evidenceCode: codes[0] });
      expect(removed.destination_unit_id).toBe(inbound); // l'unité de réception d'origine est encore ouverte (2 articles restants)
      expect(removed.destination_created).toBe(false);
      expect((await q('SELECT state FROM hub_physical_units WHERE id=$1', [boxA])).rows[0].state).toBe('RECEIVED'); // la KOMBOX vidée reste ouverte
      expect(await activePlacements()).toEqual([]);

      await place(boxB, codes[0]);
      expect((await activePlacements()).map((r) => r.physical_unit_id)).toEqual([boxB]);

      // Historique : deux preuves pour la même étiquette, une retirée (A) et une active (B).
      const scans = (await q(
        `SELECT s.box_unit_id, s.removed_at, s.removed_by FROM hub_scan_label_box_scans s JOIN hub_scan_labels l ON l.id = s.label_id
          WHERE l.qr_value = $1 ORDER BY s.scanned_at, s.id`, [codes[0]])).rows;
      expect(scans).toHaveLength(2);
      expect(scans[0]).toMatchObject({ box_unit_id: boxA, removed_by: user });
      expect(scans[0].removed_at).toBeTruthy();
      expect(scans[1]).toMatchObject({ box_unit_id: boxB, removed_at: null });
      // Traçabilité des deux sens dans la garde : sortie de A et entrée dans B, avec la PO d'origine inchangée.
      const events = (await q(
        `SELECT physical_unit_id, event_type, details FROM hub_custody_events WHERE allocation_id=$1 AND operation_type='REPACK' ORDER BY created_at, id`, [allocId])).rows;
      expect(events.some((e) => e.physical_unit_id === boxA && e.event_type === 'PLACEMENT_OUT' && e.details.box_removal === true)).toBe(true);
      expect(events.some((e) => e.physical_unit_id === boxB && e.event_type === 'PLACEMENT_IN')).toBe(true);

      // Réception relais : l'étiquette est vue dans B uniquement (KOMBOX B expédiée, A hors expédition).
      await fixture(async (c) => {
        await c.query("UPDATE hub_physical_units SET state='DISPATCHED' WHERE id=$1", [boxB]);
        await c.query('INSERT INTO international_shipment_hub_units(shipment_id,physical_unit_id) VALUES($1,$2)', [shipmentId, boxB]);
      });
      const parcelId = id();
      await q("INSERT INTO parcels(id,order_id,reference,type,status,relais_id) VALUES($1,$2,$3,'standard','preparation',$4)", [parcelId, orderId, `${tag}-P`, relaisId]);
      await q('INSERT INTO parcel_items(id,parcel_id,order_item_id,product_id,quantity) SELECT $1,$2,$3,product_id,3 FROM order_items WHERE id=$3', [id(), parcelId, itemId]);
      const received = await relay.receiveShipment({ market, actor: agent, reference: ref, body: { proof_ref: 'BORD-RMV', scanned_labels: [codes[0]] } });
      expect(received.receipts).toHaveLength(1);
      expect(received.receipts[0]).toMatchObject({ order_item_id: itemId, box_unit_id: boxB, received: 1 });
    });

    test('refus : mauvais article, preuve manquante, MANUAL trop court', async () => {
      await place(boxC, codes[1]);
      await expect(remove(boxC, { evidenceMethod: 'SCAN', evidenceCode: codes[2] })).rejects.toMatchObject({ code: 'HUB_BOX_ITEM_NOT_IN_BOX' });
      await expect(remove(boxC, { evidenceMethod: null })).rejects.toMatchObject({ code: 'HUB_BOX_ITEM_EVIDENCE_REQUIRED' });
      await expect(remove(boxC, { evidenceMethod: 'MANUAL', evidenceRef: 'abc', evidenceCode: codes[1] })).rejects.toMatchObject({ code: 'HUB_BOX_ITEM_EVIDENCE_REQUIRED' });
      expect((await activePlacements()).map((r) => r.physical_unit_id)).toContain(boxC);
    });

    test('refus : KOMBOX fermée ou expédiée ; retrait manuel avec preuve accepté sur une KOMBOX ouverte', async () => {
      await fixture(async (c) => { await c.query("UPDATE hub_physical_units SET state='PACKED' WHERE id=$1", [boxC]); });
      await expect(remove(boxC, { evidenceMethod: 'SCAN', evidenceCode: codes[1] })).rejects.toMatchObject({ code: 'HUB_PHYSICAL_UNIT_CONTENT_FROZEN' });
      await fixture(async (c) => { await c.query("UPDATE hub_physical_units SET state='DISPATCHED' WHERE id=$1", [boxC]); });
      await expect(remove(boxC, { evidenceMethod: 'SCAN', evidenceCode: codes[1] })).rejects.toMatchObject({ code: 'HUB_PHYSICAL_UNIT_CONTENT_FROZEN' });
      await fixture(async (c) => { await c.query("UPDATE hub_physical_units SET state='RECEIVED' WHERE id=$1", [boxC]); });
      const out = await remove(boxC, { evidenceMethod: 'MANUAL', evidenceRef: 'ETIQ-ILLISIBLE-01', evidenceCode: codes[1] });
      expect(out.label_id).toBeTruthy();
      expect((await activePlacements()).map((r) => r.physical_unit_id)).not.toContain(boxC);
    });
  });
}
