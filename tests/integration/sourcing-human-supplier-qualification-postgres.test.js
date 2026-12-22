'use strict';
/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration sourcing-human-supplier-qualification-postgres.test.js
 * @brief Fournisseur humain qualifié par le service : résolution canonique, continuité et garde de commande sur PostgreSQL réel.
 */
const crypto = require('crypto');
const db = require('../../db');
const svc = require('../../services/sourcing-human-supplier-qualification');
const { checkQualifiedCheckout } = require('../../services/checkout-qualified-supplier-guard');
const { resolveCanonicalUnitForProductSku } = require('../../services/sourcing-canonical-unit-product-sku-resolution');
const continuity = require('../../services/sourcing-qualified-continuity-write');

jest.setTimeout(60000);
const describeDb = process.env.DATABASE_URL ? describe : describe.skip;
const uuid = () => crypto.randomUUID();

describeDb('qualification fournisseur humain — chaîne réelle PostgreSQL', () => {
  const run = uuid().slice(0, 8);
  const ids = { admin: uuid(), supA: uuid(), supB: uuid(), product: uuid(), sku1: uuid(), sku2: uuid() };
  const refs = { product: `HQ-${run}-P`, sku1: `HQ-${run}-S1`, sku2: `HQ-${run}-S2` };
  const actor = { id: ids.admin, role: 'admin' };
  const proof = { sha256: crypto.createHash('sha256').update(run).digest('hex'), url: `https://ik.example/${run}.png`, file_id: 'f' };
  const input = (o = {}) => ({ supplier_id: ids.supA, product_ref: refs.product, sku: refs.sku1, supplier_price: 12.5, currency: 'EUR', stock_available: 40, note: 'devis WhatsApp', ...o });
  const guard = async (skuId) => {
    const client = await db.getClient();
    try {
      return await checkQualifiedCheckout({ client, items: [{ product_id: ids.product, _resolved_sku_id: skuId, _fulfillment_source: 'IMPORT', quantity: 1 }] });
    } finally { client.release(); }
  };

  beforeAll(async () => {
    await db.query(`INSERT INTO users (id, full_name, email, phone, role) VALUES ($1,'HQ admin',$2,$3,'admin')`,
      [ids.admin, `hq-${run}@komerce.test`, '+2693' + String(parseInt(run, 16) % 10000000).padStart(7, '0')]);
    for (const [id, label] of [[ids.supA, 'A'], [ids.supB, 'B']]) {
      await db.query(`INSERT INTO suppliers(id,name,platform,is_active) VALUES ($1,$2,'whatsapp',true)`, [id, `HQ-${run}-${label}`]);
    }
    await db.query(`INSERT INTO products(id,name,product_ref,price_kmf,cost_kmf,stock,price_aed,weight_kg,volume_cm3,inventory_model,is_active,procurement_supplier_id)
      VALUES ($1,$2,$3,10000,3000,0,100,1,1000,'SKU',TRUE,$4)`, [ids.product, `HQ produit ${run}`, refs.product, ids.supA]);
    for (const [id, sku, color] of [[ids.sku1, refs.sku1, 'rouge'], [ids.sku2, refs.sku2, 'bleu']]) {
      await db.query(`INSERT INTO product_skus(id,product_id,sku,stock,is_active,source,supplier_sku,variant_combo) VALUES ($1,$2,$3,50,true,'SUPPLIER',$3,$4::jsonb)`, [id, ids.product, sku, JSON.stringify({ couleur: color })]);
    }
    await db.query(`INSERT INTO product_suppliers(id,product_id,supplier_id,supplier_sku,supplier_price_aed,priority,is_active) VALUES ($1,$2,$3,$4,42,1,true)`,
      [uuid(), ids.product, ids.supA, refs.sku1]);
  });
  afterAll(async () => { await db.pool.end().catch(() => {}); });

  test('1. sans qualification : MANUAL_SUPPLIER_IDENTITY_REQUIRED', async () => {
    const out = await guard(ids.sku1);
    expect(out.ok).toBe(false);
    expect(out.body.reason).toBe('MANUAL_SUPPLIER_IDENTITY_REQUIRED');
  });

  test('2. autre fournisseur non mappé : qualification refusée, rien écrit', async () => {
    await expect(svc.qualifyHumanSupplierUnit(input({ supplier_id: ids.supB }), proof, actor)).rejects.toMatchObject({ code: 'HUMAN_QUALIFICATION_SUPPLIER_MAPPING_REQUIRED' });
    const { rows } = await db.query('SELECT supplier_order_identity FROM product_skus WHERE id=$1', [ids.sku1]);
    expect(rows[0].supplier_order_identity).toBeNull();
  });

  let first;
  test('3. qualification : relecture serveur, résolution canonique et identité cohérente', async () => {
    first = await svc.qualifyHumanSupplierUnit(input(), proof, actor);
    expect(first).toMatchObject({ status: 'QUALIFIED', idempotent: false });
    const r = await resolveCanonicalUnitForProductSku(ids.sku1);
    expect(r.status).toBe('RESOLVED');
    expect(r.supplier_unit_ref).toBe(first.supplier_unit_ref);
    expect(r.supplier_order_identity).toEqual(first.supplier_order_identity);
    expect(first.supplier_order_identity.payload.supplier_id).toBe(ids.supA);
  });

  test('4. continuité : l’observation est trouvée ; politique + approbation puis la garde passe', async () => {
    const target = { productRef: refs.product, sku: refs.sku1, actor };
    await continuity.operate({ ...target, action: 'policy', body: { max_age_ms: 86400000, renew_before_ms: 3600000 } });
    const review = await continuity.operate({ ...target, action: 'review' });
    await continuity.operate({ ...target, action: 'approve', body: { review_token: review.review_token } });
    const approved = await continuity.operate({ ...target, action: 'review' });
    expect(approved.continuity?.sellable).toBe(true);
    expect(await guard(ids.sku1)).toEqual({ ok: true });
    const snapshot=require('../../services/purchase-line-snapshot');
    const client=await db.getClient();
    try{
      const exact=await snapshot.loadExactSoldSku(client,{sku_id:ids.sku1,product_id:ids.product});
      const ready=await snapshot.resolveExactSkuProcurementReadiness(client,exact,2);
      expect(ready).toMatchObject({unit_price:12.5,currency:'EUR',supplier_unit_ref:first.supplier_unit_ref,supplier_order_identity:first.supplier_order_identity,preflight:null});
      expect(ready.canonical_unit_id).toBeTruthy();
    }finally{client.release();}
  });

  test('5. autre unité du même produit non qualifiée : refus', async () => {
    const out = await guard(ids.sku2);
    expect(out.ok).toBe(false);
    expect(out.body.reason).toBe('MANUAL_SUPPLIER_IDENTITY_REQUIRED');
  });

  test('6. requalification idempotente (même preuve et faits), identité stable si le prix change', async () => {
    const again = await svc.qualifyHumanSupplierUnit(input(), proof, actor);
    expect(again).toMatchObject({ status: 'ALREADY_QUALIFIED', idempotent: true, observation_id: first.observation_id });
    const changed = await svc.qualifyHumanSupplierUnit(input({ supplier_price: 13 }), { ...proof, sha256: crypto.createHash('sha256').update(run + 'x').digest('hex') }, actor);
    expect(changed.status).toBe('QUALIFIED');
    expect(changed.supplier_order_identity).toEqual(first.supplier_order_identity);
    expect(changed.supplier_unit_ref).toBe(first.supplier_unit_ref);
  });

  test('7. identité en conflit sur le SKU : requalification refusée', async () => {
    await db.query(`UPDATE product_skus SET supplier_order_identity = jsonb_set(supplier_order_identity,'{payload,supplier_id}', to_jsonb($2::text)) WHERE id=$1`, [ids.sku1, ids.supB]);
    await expect(svc.qualifyHumanSupplierUnit(input(), proof, actor)).rejects.toMatchObject({ code: 'HUMAN_QUALIFICATION_IDENTITY_CONFLICT' });
  });
});
