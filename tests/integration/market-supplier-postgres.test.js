/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 */
'use strict';
jest.mock('../../services/market-delegation-team-service', () => ({ resolveAuthorization: jest.fn() }));
const crypto = require('crypto');
const URL_OK = /^postgres(?:ql)?:\/\/[^/]*@(?:localhost|127\.0\.0\.1)(?::\d+)?\/[a-z0-9_]*test/i.test(process.env.TEST_DATABASE_URL || '');
const suite = URL_OK ? describe : describe.skip;
if (URL_OK) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

suite('fournisseurs : circuit local et circuit Hub sur le même registre (PG réel)', () => {
  const tag = crypto.randomBytes(4).toString('hex').toUpperCase();
  const id = {};
  let db; let service; let registry; let resolution; let stock;
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const actor = code => ({ actorUserId: id.user, actorRole: 'market_operator', marketCode: code });
  const run = (name, ...args) => db.withTransaction(client => service[name](client, ...args));

  beforeAll(async () => {
    db = require('../../db'); service = require('../../services/market-supplier-service'); registry = require('../../services/supplier-registry-service');
    resolution = require('../../services/supplier-source-resolution'); stock = require('../../services/market-delegation-local-stock-service');
    id.user = (await one('INSERT INTO users (full_name) VALUES ($1) RETURNING id', ['Lead ' + tag])).id;
    const markets = (await db.query("SELECT id, code FROM markets WHERE code IN ('CG','CM')")).rows;
    for (const m of markets) { id[m.code] = m.id; id['relais' + m.code] = (await one("INSERT INTO relais (name,phone,address,market_id) VALUES ($1,'+242555','x',$2) RETURNING id", ['R' + tag + m.code, m.id])).id; }
    require('../../services/market-delegation-team-service').resolveAuthorization.mockImplementation(async (_, { marketCode }) => ({ market_id: id[marketCode], market_code: marketCode, assignment_id: null, membership_id: null }));
    id.product = (await one("INSERT INTO products (name, product_ref, is_active) VALUES ($1,$2,TRUE) RETURNING id", ['Robe ' + tag, 'KPR-T' + tag])).id;
    for (const v of ['M', 'L']) id[v] = (await one("INSERT INTO product_skus (product_id, sku, variant_combo) VALUES ($1,$2,$3) RETURNING id", [id.product, v + tag, { taille: v }])).id;
  });

  test('le responsable crée un fournisseur visible dans son seul pays et absent des achats Hub', async () => {
    id.local = (await run('create', actor('CG'), { name: 'Maison ' + tag, platform: 'local' })).supplier_id;
    expect((await run('list', actor('CG'))).map(s => s.supplier_id)).toContain(id.local);
    expect((await run('list', actor('CM'))).map(s => s.supplier_id)).not.toContain(id.local);
    await expect(run('read', actor('CM'), id.local)).rejects.toMatchObject({ status: 404 });
    await expect(run('change', actor('CM'), id.local, 'update', { contact_name: 'X' })).rejects.toMatchObject({ status: 404 });
    await expect(registry.updateSupplier(id.local, { contact_name: 'X' }, null)).rejects.toMatchObject({ code: 'supplier_not_managed_here' });
    // Se dire Direction ne suffit pas : le rôle est relu en base.
    await expect(service.list(db, { ...actor('CG'), actorRole: 'admin' })).rejects.toMatchObject({ status: 403 });
  });

  test('offre : rattacher, confirmer avec preuve et devise, approuver ; toute nouvelle condition redemande une approbation', async () => {
    id.offer = (await run('attach', actor('CG'), id.local, { sku_id: id.M, supplier_sku: 'PP-M' })).local_offer_id;
    await expect(run('attach', actor('CG'), id.local, { sku_id: id.M, supplier_sku: 'PP-M' })).rejects.toMatchObject({ code: 'supplier_product_linked' });
    await expect(run('approve', actor('CG'), id.offer)).rejects.toMatchObject({ code: 'local_offer_not_confirmed' });
    const terms = { unit_price: 9500, currency: 'XAF', quantity_available: 14, proof_ref: 'Facture 1' };
    for (const [bad, code] of [[{ unit_price: 0 }, 'price'], [{ currency: 'X' }, 'currency'], [{ quantity_available: '' }, 'quantity'], [{ proof_ref: ' ' }, 'proof']]) {
      await expect(run('confirm', actor('CG'), id.offer, { ...terms, ...bad })).rejects.toMatchObject({ status: 400, code: expect.stringContaining(code) });
    }
    await expect(run('confirm', actor('CM'), id.offer, terms)).rejects.toMatchObject({ status: 404 });
    await run('confirm', actor('CG'), id.offer, terms);
    await expect(run('approve', actor('CG'), id.offer)).resolves.toMatchObject({ status: 'APPROVED', currency: 'XAF', unit_price: 9500 });
    await expect(run('confirm', actor('CG'), id.offer, { ...terms, unit_price: 9900 })).resolves.toMatchObject({ status: 'CONFIRMED' });
    await run('approve', actor('CG'), id.offer);
    expect((await db.query("SELECT 1 FROM market_delegation_audit WHERE actor_user_id = $1 AND action LIKE 'LOCAL_SUPPLY_OFFER_%'", [id.user])).rows).toHaveLength(5);
  });

  test('une offre locale n’est jamais une source d’achat du Hub ; aucune PO créée', async () => {
    await expect(resolution.resolveSupplierSource(db, { productId: id.product, provider: 'local' })).resolves.toMatchObject({ status: 'UNRESOLVED' });
    expect((await one('SELECT COUNT(*)::int AS n FROM purchase_orders WHERE supplier_id = $1', [id.local])).n).toBe(0);
  });

  test('réception : fournisseur et variante conservés ; autre variante, autre pays ou variante absente refusés', async () => {
    const receive = (over = {}, key = 'k1') => db.getClient().then(async c => { try { return await stock.declareReceipt(c, { ...actor('CG'), productId: id.product, skuId: id.M, relaisId: id.relaisCG, qtyReceived: 14, proofRef: 'F1', idempotencyKey: key + tag, localOfferId: id.offer, ...over }); } finally { c.release(); } });
    await expect(receive({ skuId: id.L }, 'k2')).rejects.toMatchObject({ code: 'LOCAL_STOCK_OFFER_INVALID' });
    await expect(receive({ skuId: null, localOfferId: null }, 'k3')).rejects.toMatchObject({ code: 'LOCAL_STOCK_SKU_REQUIRED' });
    await expect(receive({ ...actor('CM'), relaisId: id.relaisCM }, 'k4')).rejects.toMatchObject({ code: 'LOCAL_STOCK_OFFER_INVALID' });
    await expect(receive()).resolves.toMatchObject({ supplier_id: id.local, local_offer_id: id.offer, qty_after: 14 });
    await expect(receive()).resolves.toMatchObject({ replayed: true });
    expect((await one('SELECT v.qty_physical FROM local_stock_variants v WHERE v.sku_id = $1', [id.M])).qty_physical).toBe(14);
  });

  test('un fournisseur central : même produit par les deux circuits, marché local accordé par la Direction', async () => {
    id.central = (await registry.createSupplier({ name: 'Savonnerie ' + tag, platform: 'whatsapp' }, { id: id.user })).supplier_id;
    await expect(run('attach', actor('CG'), id.central, { sku_id: id.L, supplier_sku: 'S' })).rejects.toMatchObject({ status: 404 });
    await registry.setLocalMarkets(id.central, ['CG'], { id: id.user });
    await registry.attachProduct(id.central, { product_ref: 'KPR-T' + tag, supplier_sku: 'EXP-1' }, { id: id.user });
    await run('attach', actor('CG'), id.central, { sku_id: id.L, supplier_sku: 'LOC-1' });
    const record = await registry.getSupplier(id.central);
    expect([...new Set(record.offers.map(o => o.circuit))].sort()).toEqual(['HUB', 'LOCAL']);
    await expect(run('change', actor('CG'), id.central, 'update', { contact_name: 'X' })).rejects.toMatchObject({ code: 'supplier_not_managed_here' });
    await expect(resolution.resolveSupplierSource(db, { productId: id.product, provider: 'whatsapp' })).resolves.toMatchObject({ status: 'RESOLVED', mapping: { supplier_id: id.central, supplier_price_aed: null } });
  });

  test('promotion : le fournisseur suit le produit, dans son circuit', async () => {
    const fresh = (await one("INSERT INTO products (name, product_ref) VALUES ($1,$2) RETURNING id", ['Neuf ' + tag, 'KPR-N' + tag])).id;
    await db.query("INSERT INTO product_skus (product_id, sku) VALUES ($1,$2)", [fresh, 'N' + tag]);
    const keep = supplier => db.withTransaction(c => registry.keepSupplierOnPromotion(c, { candidate: { supplier_id: supplier, supplier_product_id: 'REF', currency: 'XAF', purchase_price: 5 }, productId: fresh, actorId: id.user }));
    await expect(keep(id.local)).resolves.toEqual({ circuit: 'LOCAL', linked: true });
    await expect(keep(id.central)).resolves.toEqual({ circuit: 'HUB', linked: true });
    await expect(keep(null)).resolves.toBeNull();
    expect((await one('SELECT supplier_price_aed FROM product_suppliers WHERE product_id = $1', [fresh])).supplier_price_aed).toBeNull();
  });

  test('fiche complète : brouillon inactif rattaché au fournisseur ; doublon et fiche incomplète refusés ; import brut conservé', async () => {
    const workspace = require('../../services/sourcing-workspace');
    const { rows: [pair] } = await db.query('SELECT s.category_key, s.key FROM boutique_subcategories s JOIN boutique_categories c ON c.key = s.category_key WHERE s.is_active AND c.is_active AND c.filter_type IS NULL ORDER BY 1,2 LIMIT 1');
    const body = { name: 'Pagne tissé ' + tag, reference: 'PG' + tag, description: 'Pagne tissé à la main, six yards, coton épais.', category: pair.category_key, subcategory: pair.key, weight_g: 700, price: 12, currency: 'EUR', stock: 9, variants: 'Bleu, Rouge' };
    const photo = ['https://ik.imagekit.io/test/' + tag + '.png'];
    await expect(workspace.createSupplierProduct(id.central, { ...body, weight_g: '' }, photo, { id: id.user })).rejects.toMatchObject({ status: 422, message: 'À compléter : poids' });
    await expect(workspace.createSupplierProduct(id.central, { ...body, name: 'Robe ' + tag }, photo, { id: id.user })).rejects.toMatchObject({ code: 'supplier_product_exists' });
    const created = await workspace.createSupplierProduct(id.central, body, photo, { id: id.user });
    expect(created).toMatchObject({ status: 'TO_APPROVE', product_ref: expect.any(String) });
    const row = await one(`SELECT p.is_active, (SELECT COUNT(*)::int FROM product_skus k WHERE k.product_id = p.id) AS skus, (SELECT COUNT(*)::int FROM catalog_media m WHERE m.product_id = p.id) AS photos,
      (SELECT supplier_id FROM product_suppliers ps WHERE ps.product_id = p.id) AS supplier_id FROM products p WHERE p.product_ref = $1`, [created.product_ref]);
    expect(row).toEqual({ is_active: false, skus: 2, photos: 1, supplier_id: id.central });
    await expect(workspace.importSupplierProducts(id.local, { items: [{ reference: 'B1', name: 'Sac brut ' + tag, price: 4000, currency: 'XAF' }] }, { id: id.user })).rejects.toMatchObject({ code: 'supplier_not_managed_here' });
    await workspace.importSupplierProducts(id.local, { items: [{ reference: 'B1', name: 'Sac brut ' + tag, price: 4000, currency: 'XAF' }] }, { id: id.user }, { marketId: id.CG });
    expect((await one('SELECT supplier_id FROM sourcing_candidates WHERE product_name = $1', ['Sac brut ' + tag])).supplier_id).toBe(id.local);
  });
});
