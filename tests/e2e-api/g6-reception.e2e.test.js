'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration relay-shipment-receipt-postgres.test.js
 * @brief HUB lot 3 — Relais live : contenu réellement expédié (expédition → KOM-BOX → commandes → articles), réception attestée par le relais article par article, écart → incident, étape relay_received jamais posée par Hub/admin.
 */

jest.setTimeout(60000);

if (!process.env.DATABASE_URL) {
  describe.skip('relay-shipment-receipt (needs DATABASE_URL)', () => { test('skipped', () => {}); });
} else {
  const crypto = require('crypto');
  const db = require('../../db');
  const relay = require('../../services/relay-shipment-receipt');
  const journey = require('../../services/international-shipment-journey');

  const id = () => crypto.randomUUID();
  const q = (sql, params) => db.query(sql, params);
  const tag = `RSR-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  let km; let market; let admin; let relaisA; let relaisB; let agentA; let agentB; let shipmentId; let ref;
  let items;

  async function fixture(fn) {
    const client = await db.getClient();
    try { await client.query("SET session_replication_role='replica'"); await fn(client); }
    finally { await client.query("SET session_replication_role='origin'"); client.release(); }
  }

  async function makeOrderWithItem(label, relais, qty) {
    const orderId = id(); const itemId = id(); const productId = id(); const skuId = id(); const supplier = id(); const allocId = id();
    await q(`INSERT INTO orders(id,user_id,relais_id,market_id,reference,status,payment_status,payment_mode,total_kmf,total_eur)
             VALUES($1,$2,$3,$4,$5,'ordered','paid','stripe_eur',10000,20)`, [orderId, admin, relais, km, `${tag}-${label}`]);
    await q(`INSERT INTO products(id,name,price_kmf,cost_kmf,volume_cm3,stock,price_aed,inventory_model) VALUES($1,$2,10000,3000,1000,0,100,'SKU')`, [productId, `Prod ${label} ${tag}`]);
    await q("INSERT INTO suppliers(id,name,platform,is_active) VALUES($1,$2,'local',true)", [supplier, `S ${label} ${tag}`]);
    const identity = { provider: 'local', version: 1, payload: { supplier_sku: `${tag}-${label}` } };
    await q(`INSERT INTO product_skus(id,product_id,sku,stock,is_active,source,supplier_sku,supplier_unit_ref,supplier_order_identity)
             VALUES($1,$2,$3,0,true,'SUPPLIER',$4,$5,$6::jsonb)`, [skuId, productId, `${tag}-SKU-${label}`, `${tag}-${label}`, `${tag}-${label}-U`, JSON.stringify(identity)]);
    await q(`INSERT INTO order_items(id,order_id,product_id,quantity,price_kmf,sku_id,fulfillment_source) VALUES($1,$2,$3,$4,10000,$5,'IMPORT')`, [itemId, orderId, productId, qty, skuId]);
    const poId = id();
    await fixture(async (c) => {
      await c.query(`INSERT INTO purchase_orders(id,order_id,supplier_id,status,trigger_mode,procurement_hub_ref,market_id,qty,supplier_sku)
                     VALUES($1,NULL,$2,'hub_received','manual','DXB',$3,NULL,NULL)`, [poId, supplier, km]);
      await c.query(`INSERT INTO hub_purchase_allocations(id,purchase_order_id,order_id,order_item_id,product_sku_id,supplier_id,supplier_unit_ref,supplier_order_identity,quantity,market_id,destination_ref)
                     VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,'KM')`, [allocId, poId, orderId, itemId, skuId, supplier, `${tag}-${label}-U`, JSON.stringify(identity), qty, km]);
    });
    return { orderId, itemId, allocId, productId };
  }

  beforeAll(async () => {
    km = (await q("SELECT id FROM markets WHERE code='KM'")).rows[0].id;
    market = { id: km, code: 'KM' };
    admin = id();
    await q("INSERT INTO users(id,full_name,email,phone,role) VALUES($1,'RSR Admin',$2,$3,'admin')", [admin, `${tag.toLowerCase()}@komerce.test`, `+2693${String(Date.now()).slice(-7)}`]);
    relaisA = id(); relaisB = id();
    await q("INSERT INTO relais(id,name,agent_name,phone,address,market_id) VALUES($1,$2,'A','+2693000011','R',$3)", [relaisA, `RA-${tag}`, km]);
    await q("INSERT INTO relais(id,name,agent_name,phone,address,market_id) VALUES($1,$2,'B','+2693000012','R',$3)", [relaisB, `RB-${tag}`, km]);
    agentA = { id: admin, role: 'agent_relais', relais_id: relaisA };
    agentB = { id: admin, role: 'agent_relais', relais_id: relaisB };
    require('../helpers/e2eDbKit').assertTestDatabase();
  });

  async function makeShipmentFixture(label) {
    const items = {
      a: await makeOrderWithItem(`${label}-A`, relaisA, 4),
      b: await makeOrderWithItem(`${label}-B`, relaisB, 2),
    };
    const shipmentId = id();
    const ref = `${tag}-${label}-SHIP`;
    await q(`INSERT INTO international_shipments(id,market_id,reference,forwarder_name,transport_mode,stage,created_by)
             VALUES($1,$2,$3,'Transitaire','sea','local_delivery',$4)`, [shipmentId, km, ref, admin]);
    const box = id();
    await fixture(async (c) => {
      await c.query(`INSERT INTO hub_physical_units(id,reference,unit_type,state,market_id) VALUES($1,$2,'MARKET_PARCEL','DISPATCHED',$3)`, [box, `${tag}-${label}-BOX`, km]);
      // A : 3 expédiés sur 4 commandés (reliquat 1) ; B : 2 sur 2.
      await c.query('INSERT INTO hub_physical_unit_placements(physical_unit_id,allocation_id,quantity,operation_type) VALUES($1,$2,3,$3)', [box, items.a.allocId, 'REPACK']);
      await c.query('INSERT INTO hub_physical_unit_placements(physical_unit_id,allocation_id,quantity,operation_type) VALUES($1,$2,2,$3)', [box, items.b.allocId, 'REPACK']);

      await c.query('INSERT INTO international_shipment_hub_units(shipment_id,physical_unit_id) VALUES($1,$2)', [shipmentId, box]);
      // Réceptions fournisseur distinctes des REPACK dans KOM-BOX : matérialité complète.
      const inbound = id();
      await c.query(`INSERT INTO hub_physical_units(id,reference,unit_type,state,market_id)
                     VALUES($1,$2,'SUPPLIER_PACKAGE','RECEIVED',$3)`, [inbound, `${tag}-${label}-IN`, km]);
      await c.query('INSERT INTO hub_physical_unit_placements(physical_unit_id,allocation_id,quantity,operation_type) VALUES($1,$2,3,$3)', [inbound, items.a.allocId, 'RECEIVE']);
      await c.query('INSERT INTO hub_physical_unit_placements(physical_unit_id,allocation_id,quantity,operation_type) VALUES($1,$2,2,$3)', [inbound, items.b.allocId, 'RECEIVE']);
    });
    // Colis clients distincts de la KOM-BOX ; le trigger 363 les alimente depuis les preuves du Hub.
    for (const [key, count] of [['a', 4], ['b', 2]]) {
      const source = items[key];
      const parcelId = id();
      await q(`INSERT INTO parcels(id,order_id,reference,type,status,relais_id)
               VALUES($1,$2,$3,'standard','preparation',$4)`,
        [parcelId, source.orderId, `${tag}-${label}-CLIENT-${key}`, key === 'a' ? relaisA : relaisB]);
      await q(`INSERT INTO parcel_items(id,parcel_id,order_item_id,product_id,quantity)
               VALUES($1,$2,$3,$4,$5)`, [id(), parcelId, source.itemId, source.productId, count]);
    }
    return { items, shipmentId, ref };
  }
  afterAll(async () => { await db.pool.end().catch(() => {}); });


  const money=async(orderId)=>(await q(`SELECT payment_mode,payment_status,total_kmf,total_eur,wallet_applied_kmf,stripe_payment_id,
    ARRAY(SELECT to_jsonb(r) FROM refunds r WHERE r.order_id=o.id ORDER BY r.id) AS refunds,
    ARRAY(SELECT to_jsonb(i) FROM refund_execution_intents i WHERE i.order_id=o.id ORDER BY i.id) AS intents,
    ARRAY(SELECT to_jsonb(w) FROM wallet_transactions w WHERE w.reference_id=o.id ORDER BY w.id) AS wallet,
    ARRAY(SELECT to_jsonb(c) FROM cash_collections c WHERE c.order_id=o.id ORDER BY c.id) AS cash
    FROM orders o WHERE o.id=$1`,[orderId])).rows[0];

  test('G6 N20 — écart reçu : quantité réelle, incident et encaissement inchangé',async()=>{
    const f=await makeShipmentFixture('n20-fin'), a=f.items.a;
    const before=await money(a.orderId);
    expect(before.payment_status).toBe('paid');
    expect(before.refunds).toEqual([]);
    expect(before.intents).toEqual([]);
    expect(before.wallet).toEqual([]);
    const body={proof_ref:'N20-ECART',lines:[{order_item_id:a.itemId,received_qty:2}]};
    const out=await relay.receiveShipment({market,actor:agentA,reference:f.ref,body});
    expect(out.receipts[0]).toMatchObject({expected:3,received:2});
    const {rows:[state]}=await q(`SELECT pi.qty_shipped,pi.qty_received,pi.qty_collected,i.incident_type
      FROM international_shipment_relay_receipts r JOIN incidents i ON i.id=r.incident_id
      JOIN parcel_items pi ON pi.order_item_id=r.order_item_id WHERE r.shipment_id=$1 AND r.order_item_id=$2`,[f.shipmentId,a.itemId]);
    expect(state).toMatchObject({qty_shipped:3,qty_received:2,qty_collected:0,incident_type:'missing_item'});
    expect(await money(a.orderId)).toEqual(before);
    await expect(relay.receiveShipment({market,actor:agentA,reference:f.ref,body:{...body,proof_ref:'N20-DUP',lines:[{order_item_id:a.itemId,received_qty:3}]}})).rejects.toMatchObject({code:'RELAY_RECEIPT_ALREADY_ATTESTED'});
    expect(await money(a.orderId)).toEqual(before);
  });

  test('G6 N19 — signal de retard transport : incident unique et aucune fausse remise',async()=>{
    const f=await makeShipmentFixture('n19-delay'), a=f.items.a;
    const {rows:[p]}=await q('SELECT id FROM parcels WHERE order_id=$1',[a.orderId]);
    const snapshot=async()=>(await q(`SELECT o.status,pi.qty_received,pi.qty_collected,
      (SELECT count(*)::int FROM scans WHERE order_id=o.id AND step='collected') AS collected
      FROM orders o JOIN parcel_items pi ON pi.order_item_id=$2 WHERE o.id=$1`,[a.orderId,a.itemId])).rows[0];
    const before=await snapshot();
    expect(before.qty_collected).toBe(0);
    const {createAlertEngineIncidentIfNew}=require('../../services/incident-write-service');
    // Signal de retard déjà observé : writer réel, pas de balayage global de la base clonée.
    const input={type:'delay',parcelId:p.id,orderId:a.orderId,severity:'high',description:'Retard local constaté N19',metadata:{days_in_transit:30}};
    const first=await createAlertEngineIncidentIfNew(db,input);
    expect(first).toMatchObject({incident_type:'delay',severity:'high',parcel_id:p.id,order_id:a.orderId});
    expect(await createAlertEngineIncidentIfNew(db,input)).toBeNull();
    expect((await q("SELECT id FROM incidents WHERE parcel_id=$1 AND incident_type='delay'",[p.id])).rows).toEqual([{id:first.id}]);
    expect(await snapshot()).toEqual(before);
  });
}
