'use strict';

/**
 * @test-kind helper
 * @test-runner jest
 * @test-requires postgres
 * @brief Jeu de données Hub Scan First : commandes payées, PO regroupée soumise par les vrais services d'achat, relais, KOMBOX d'atelier.
 */
const crypto = require('crypto');
const db = require('../../db');
const grouped = require('../../services/purchasing-grouped-service');
const engagement = require('../../services/purchasing-engagement-service');
const hubOps = require('../../services/hub-operations');
const hubLabels = require('../../services/hub-opaque-labels');
const referenceV2 = require('../../services/order-reference-v2');
const { submitAuthorized } = require('./submit-authorized');

const id = () => crypto.randomUUID();
const q = (sql, params) => db.query(sql, params);
const ean13 = (base12) => base12 + ((10 - ([...base12].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0) % 10)) % 10);
const L = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const pick = (set) => set[crypto.randomInt(set.length)];

/** clients : [{ relay: 0|1, rail, paidAt, items: [[variantIndex, qty], …] }] — l'ordre de paiement décide du service (D1). */
async function seedPurchaseOrder({ marketCode, clients, actor, variants = [['T-shirt', 'L', 'Bleu'], ['Polo', 'M', 'Rouge']], images = [] }) {
  const tag = crypto.randomBytes(3).toString('hex').toUpperCase();
  const market = (await q('SELECT id FROM markets WHERE code=$1', [marketCode])).rows[0].id;
  const relays = [];
  for (let n = 0; n < 2; n++) {
    let code; // jamais un code déjà pris dans ce marché, y compris par une autre suite
    do { code = `${pick(L)}${pick(L)}${pick('0123456789')}${pick('123456789')}`; } while ((await q('SELECT 1 FROM relais WHERE market_id=$1 AND short_code=$2', [market, code])).rows.length);
    relays.push({ id: id(), code });
    await q('INSERT INTO relais(id,name,agent_name,phone,address,market_id,short_code) VALUES($1,$2,$3,$4,$5,$6,$7)', [relays[n].id, `Relais ${code}`, 'Agent', '+2693000009', 'Centre', market, code]);
  }
  const skus = [];
  for (const [i, [name, size, color]] of variants.entries()) {
    const productId = id(); const skuId = id(); const unitRef = `${tag}-U${i}`;
    const identity = { provider: 'aliexpress', version: 1, payload: { supplier_sku: `${tag}-S${i}` } };
    const ean = ean13(String(crypto.randomInt(1e11, 9e11)));
    await q("INSERT INTO products(id,name,price_kmf,cost_kmf,volume_cm3,stock,price_aed,inventory_model,image_url) VALUES($1,$2,10000,3000,1000,0,100,'SKU',$3)", [productId, name, images[i] || null]);
    await q(`INSERT INTO product_skus(id,product_id,sku,stock,is_active,source,supplier_sku,supplier_unit_ref,supplier_order_identity,variant_combo)
             VALUES($1,$2,$3,0,true,'SUPPLIER',$4,$5,$6::jsonb,$7::jsonb)`, [skuId, productId, `${tag}-SKU${i}`, identity.payload.supplier_sku, unitRef, JSON.stringify(identity), JSON.stringify({ taille: size, couleur: color })]);
    skus.push({ id: skuId, productId, ean, name, size });
  }
  const supplier = id();
  await q("INSERT INTO suppliers(id,name,platform,is_active) VALUES($1,$2,'local',true)", [supplier, `Fournisseur ${tag}`]);
  for (const sku of skus) {
    sku.mapping = id();
    await q('INSERT INTO product_suppliers(id,product_id,supplier_id,supplier_sku,supplier_price_aed,priority) VALUES($1,$2,$3,$4,42,1)', [sku.mapping, sku.productId, supplier, `${tag}-L`]);
    await q("INSERT INTO product_sku_physical_codes(product_sku_id,code,code_type,trust) VALUES($1,$2,'EAN_GTIN','DECLARED')", [sku.id, sku.ean]);
  }
  const lineIds = []; const orders = [];
  for (const client of clients) {
    const orderId = id(); const relay = relays[client.relay || 0]; const letter = pick(L); const items = [];
    // Comme le checkout : vague, racine V2, commande, lignes et ordinaux dans une seule transaction (gardes différées).
    const reference = await db.withTransaction(async (c) => {
      const recipient = id();
      await c.query('INSERT INTO recipients(id,user_id,relais_id,full_name,phone) VALUES($1,$2,$3,$4,$5)', [recipient, actor.id, relay.id, 'Client recette', '+2693000001']);
      const { rows: [wave] } = await c.query('INSERT INTO order_delivery_waves(subject_recipient_id,market_id,relais_id,client_code) VALUES($1,$2,$3,$4) RETURNING id', [recipient, market, relay.id, `${letter}:${id().replace(/-/g, '')}`]);
      const root = await referenceV2.reserveRoot(c, { marketId: market, relaisId: relay.id, marketCode, relayCode: relay.code, letter });
      await c.query(`INSERT INTO orders(id,user_id,recipient_id,relais_id,market_id,delivery_wave_id,reference,reference_v2_unit_count,status,payment_status,payment_mode,total_kmf,total_eur,confirmed_at,created_at)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,'ordered','paid','stripe_eur',10000,20,$9,$9)`,
      [orderId, actor.id, recipient, relay.id, market, wave.id, root.reference, client.items.reduce((n, i) => n + i[1], 0), client.paidAt]);
      let ordinal = 1;
      for (const [variant, quantity] of client.items) {
        const itemId = id(); const sku = skus[variant];
        await c.query(`INSERT INTO order_items(id,order_id,product_id,quantity,price_kmf,sku_id,fulfillment_source,requested_transport_rail)
               VALUES($1,$2,$3,$4,10000,$5,'IMPORT',$6)`, [itemId, orderId, sku.productId, quantity, sku.id, client.rail || 'AIR_EXPRESS']);
        await referenceV2.reserveOrderUnits(c, { orderId, orderItemId: itemId, firstOrdinal: ordinal, quantity });
        ordinal += quantity; items.push({ itemId, sku, quantity });
      }
      return root.reference;
    });
    for (const { itemId, sku, quantity } of items) {
      lineIds.push((await engagement.createManualLine({ order_item_id: itemId, product_supplier_id: sku.mapping, quantity }, { actor })).line.line_id);
    }
    orders.push({ id: orderId, reference });
  }
  const po = (await grouped.preparePurchaseOrder({ supplier_id: supplier, procurement_hub_ref: 'DXB', line_ids: lineIds }, { actor })).purchase_order;
  await submitAuthorized(engagement, po.id, { actor });
  return { poId: po.id, tag: `KOM-IN-${po.id.replace(/-/g, '').toUpperCase()}`, market, marketCode, relays, skus, orders, lineIds };
}

async function openBox({ po, relay = 0, rail = 'AIR_EXPRESS', actor }) {
  const out = await hubOps.createOperatorUnitCommand({ unit_type: 'MARKET_PARCEL' }, actor.id, {
    idempotencyKey: id(), marketId: po.market, idempotencyScope: po.market, workshop: { market_id: po.market, relay: po.relays[relay].code, rail },
  });
  if (out.status !== 201) throw new Error(JSON.stringify(out.body));
  const label = await db.withTransaction((c) => hubLabels.issueBoxLabel(c, { boxId: out.body.physical_unit.id, marketId: po.market, actorId: actor.id }));
  return { id: out.body.physical_unit.id, alias: label.short_alias, qr: label.qr_value, code: `KOMBOX ${label.short_alias}` };
}
const labelsOf = async (poId) => (await q(
  `SELECT l.*, pl.product_sku_id, oi.order_id FROM hub_scan_labels l JOIN purchase_lines pl ON pl.id=l.purchase_line_id JOIN order_items oi ON oi.id=pl.order_item_id JOIN orders o ON o.id=oi.order_id
    WHERE pl.purchase_order_id=$1 ORDER BY o.confirmed_at, pl.id, l.unit_number`, [poId])).rows;

// Les vagues et curseurs V2 référencent les relais (RESTRICT) : laissés en place, ils bloqueraient les suites suivantes sur la même base.
async function dropFixtures() {
  require('./e2eDbKit').assertTestDatabase(process.env.DATABASE_URL);
  await q('TRUNCATE order_delivery_waves, order_reference_v2_cursors, hub_sort_lanes CASCADE');
}

module.exports = { dropFixtures, seedPurchaseOrder, openBox, labelsOf, q };
