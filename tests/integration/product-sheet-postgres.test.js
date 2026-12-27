'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @brief Produit local par la fiche : cinq informations humaines, champs techniques préremplis et rattachés, vendu dans son seul pays.
 */
jest.mock('../../services/market-delegation-team-service', () => ({ ...jest.requireActual('../../services/market-delegation-team-service'), resolveAuthorization: jest.fn() }));
const crypto = require('crypto');

const suite = process.env.DATABASE_URL ? describe : describe.skip;

suite('Fiche du produit local (PostgreSQL)', () => {
  const tag = crypto.randomBytes(4).toString('hex').toUpperCase(); const id = {};
  let db; let local; let review; let shelf; let created; let product; let advised;
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const actor = code => ({ actorUserId: id.user, actorRole: 'market_operator', marketCode: code });
  const five = () => ({ name: `Panier ${tag}`, category: shelf.category, subcategory: shelf.subcategory, price: '4000', quantity: '6', proof: 'Reçu 12', supplier_name: `Marché ${tag}` });

  beforeAll(async () => {
    process.env.KOMERCE_ENV = process.env.KOMERCE_ENV || 'staging';
    db = require('../../db'); local = require('../../services/product-sheet-service'); review = require('../../services/catalog-to-validate');
    id.user = (await one("INSERT INTO users (email, role, full_name) VALUES ($1,'admin','Lead') RETURNING id", [`lead-${tag}@example.test`])).id;
    for (const m of (await db.query("SELECT id, code FROM markets WHERE code IN ('CG','CM')")).rows) {
      id[m.code] = m.id; id[`relais${m.code}`] = (await one("INSERT INTO relais (name,phone,address,market_id) VALUES ($1,'+242555','x',$2) RETURNING id", [`R${tag}${m.code}`, m.id])).id;
    }
    require('../../services/market-delegation-team-service').resolveAuthorization.mockImplementation(async (_, { marketCode }) => ({ market_id: id[marketCode], market_code: marketCode, assignment_id: null, membership_id: null }));
    await db.query("INSERT INTO customs_categories (key, label, default_weight_kg) VALUES ('t-vannerie','Vannerie',0.7) ON CONFLICT (key) DO NOTHING");
    await db.query("INSERT INTO boutique_categories (key, label) VALUES ('t-local','Artisanat') ON CONFLICT DO NOTHING");
    await db.query("INSERT INTO boutique_subcategories (category_key, key, label, customs_category_key) VALUES ('t-local','t-paniers','Paniers','t-vannerie') ON CONFLICT DO NOTHING");
    shelf = (await local.readForm(actor('CG'))).shelves.find(s => s.subcategory === 't-paniers');
  });
  // Base partagée par la suite : ces produits ne doivent ni buter sur la limite du catalogue, ni la consommer.
  let already = [];
  beforeAll(async () => {
    already = (await db.query('UPDATE products SET is_active = FALSE WHERE is_active = TRUE RETURNING id')).rows.map(r => r.id);
  });
  afterAll(async () => {
    await db.query('UPDATE products SET is_active = (id = ANY($1::uuid[]))', [already]);
    await db.pool?.end?.();
  });

  test('ne demande que ce que le responsable sait, et le dit en clair', async () => {
    expect((await local.readForm(actor('CG'))).currencies).toEqual(['XAF']);
    await expect(local.create(actor('CG'), {}, {})).rejects.toMatchObject({ status: 422, message: 'Il manque : une photo, un nom court, le rayon, le prix d’achat, le nombre de pièces, la facture ou le reçu, le fournisseur.' });
  });

  test('chaque métadonnée est rattachée au bon endroit, avec sa vraie valeur', async () => {
    created = await local.create(actor('CG'), five(), { photos: [`https://ik.imagekit.io/test/${tag}.png`], proofs: [{ url: 'https://ik.imagekit.io/test/recu.png', sha256: 'a'.repeat(64), file_id: 'f1', name: 'recu.png' }] });
    expect(created).toMatchObject({ status: 'TO_APPROVE' });
    product = await one('SELECT * FROM products WHERE product_ref = $1', [created.product_ref]);
    expect(product).toMatchObject({ name: `Panier ${tag}`, name_source: `Panier ${tag}`, source_locale: 'fr', boutique_category_key: 't-local', boutique_subcategory_key: 't-paniers', is_active: false, weight_kg: null });
    expect(Number(product.cost_kmf)).toBeCloseTo(3000, -2);
    const supplier = await one('SELECT id, owner_scope, owner_market_id FROM suppliers WHERE name = $1', [`Marché ${tag}`]);
    expect(supplier).toMatchObject({ owner_scope: 'market', owner_market_id: id.CG });
    const candidate = await one("SELECT supplier_id, supplier_product_id, normalized_source_contract AS c FROM sourcing_candidates WHERE product_id = $1 AND state = 'imported_to_catalog'", [product.id]);
    expect(candidate).toMatchObject({ supplier_id: supplier.id, supplier_product_id: expect.stringMatching(/^CG-[0-9A-F]{10}$/) });
    const { rows: skus } = await db.query('SELECT id, sku, supplier_sku, supplier_unit_ref, supplier_order_identity, stock, source, is_active FROM product_skus WHERE product_id = $1', [product.id]);
    expect(skus).toEqual([expect.objectContaining({ sku: null, supplier_sku: candidate.supplier_product_id, supplier_unit_ref: candidate.supplier_product_id, stock: 0, source: 'SUPPLIER', is_active: true,
      supplier_order_identity: expect.objectContaining({ provider: 'local', payload: expect.objectContaining({ supplier_id: supplier.id }) }) })]);
    expect(await one('SELECT market_id, supplier_id, sku_id, unit_price::float8 AS unit_price, currency, quantity_available, proof_ref, status FROM supplier_local_offers WHERE product_id = $1', [product.id]))
      .toEqual({ market_id: id.CG, supplier_id: supplier.id, sku_id: skus[0].id, unit_price: 4000, currency: 'XAF', quantity_available: 6, proof_ref: 'Reçu 12', status: 'APPROVED' });
    // La quantité annoncée vit sur l'offre : rien n'est en stock avant le comptage au relais.
    expect((await one('SELECT COUNT(*)::int AS n FROM local_stock WHERE product_id = $1', [product.id])).n).toBe(0);
    expect(await one('SELECT url, role, source_media_id IS NOT NULL AS identified, is_active FROM catalog_media WHERE product_id = $1', [product.id])).toEqual({ url: `https://ik.imagekit.io/test/${tag}.png`, role: 'PRODUCT', identified: true, is_active: true });
  });

  test('la Direction voit l’origine de chaque donnée et valide en un geste', async () => {
    const view = await review.readProduct(created.product_ref);
    expect(view).toMatchObject({ name: `Panier ${tag}`, already_french: true, only_market: expect.any(String), blockers: [] });
    expect(view.prices.map(p => p.market)).toEqual(['CG']);
    const by = Object.fromEntries(view.technical.map(t => [t.label, t]));
    expect(by['Annoncé par le vendeur']).toMatchObject({ value: '6 pièces', status: 'REAL' });
    expect(by['Compté au relais']).toMatchObject({ value: '0 pièce', status: 'REAL' });
    expect(by.Poids).toMatchObject({ value: null, status: 'NOT_NEEDED' });
    expect(by.Douane).toMatchObject({ value: 'Vannerie' });
    expect(by['Codes SKU'].status).toBe('COMPUTED');
    expect(view.proofs).toMatchObject({ reference: 'Reçu 12', files: [{ name: 'recu.png', sha256: 'a'.repeat(64) }] });
    advised = view.prices[0].amount;
    expect(advised).toBeGreaterThan(0);
    await review.validateProduct(created.product_ref, { name: view.name, facts: ['strong'], category: view.category, subcategory: view.subcategory, removed_photos: [], photos_without_text: true }, { id: id.user });
    const after = await one('SELECT is_active, category, weight_kg FROM products WHERE id = $1', [product.id]);
    // Le poids estimé n'est jamais écrit comme un poids réel.
    expect(after).toEqual({ is_active: true, category: 't-vannerie', weight_kg: null });
    expect((await db.query('SELECT sku FROM product_skus WHERE product_id = $1', [product.id])).rows).toEqual([{ sku: `${created.product_ref}-01` }]);
  });

  test('rayon sans lien douane : achat local accepté, douane laissée inconnue et jamais inventée', async () => {
    await db.query("INSERT INTO boutique_subcategories (category_key, key, label) VALUES ('t-local','t-divers','Divers') ON CONFLICT DO NOTHING");
    const other = await local.create(actor('CG'), { ...five(), name: `Objet ${tag}`, subcategory: 't-divers', supplier_name: `Autre ${tag}` }, { photos: [`https://ik.imagekit.io/test/${tag}-2.png`] });
    const view = await review.readProduct(other.product_ref);
    expect(view.customs).toBeNull(); expect(view.blockers).toEqual([]);
    expect(view.technical.find(t => t.label === 'Douane')).toMatchObject({ value: null, status: 'NOT_NEEDED' });
    await review.validateProduct(other.product_ref, { name: view.name, facts: [], category: view.category, subcategory: view.subcategory, photos_without_text: true }, { id: id.user });
    expect(await one('SELECT category, weight_kg, is_active FROM products WHERE product_ref = $1', [other.product_ref])).toEqual({ category: 'autre', weight_kg: null, is_active: true });
  });

  test('variantes : une offre par variante avec sa quantité ; doublon et quantité absente refusés', async () => {
    const body = { ...five(), name: `Sandale ${tag}`, supplier_name: `Cordonnier ${tag}` };
    const files = { photos: [`https://ik.imagekit.io/test/${tag}-3.png`] };
    await expect(local.create(actor('CG'), { ...body, variants: '[{"label":"38","quantity":2},{"label":"38","quantity":1}]' }, files)).rejects.toMatchObject({ code: 'product_sheet_variants_duplicate' });
    await expect(local.create(actor('CG'), { ...body, variants: '[{"label":"38","quantity":null},{"label":"39"}]' }, files)).rejects.toMatchObject({ status: 422 });
    expect((await one('SELECT COUNT(*)::int AS n FROM suppliers WHERE name = $1', [`Cordonnier ${tag}`])).n).toBe(0);
    const made = await local.create(actor('CG'), { ...body, variants: '[{"label":"38","quantity":2},{"label":"39","quantity":5}]' }, files);
    const { rows } = await db.query("SELECT k.variant_combo->>'Taille' AS label, o.quantity_available AS n FROM supplier_local_offers o JOIN product_skus k ON k.id = o.sku_id JOIN products p ON p.id = o.product_id WHERE p.product_ref = $1 ORDER BY 1", [made.product_ref]);
    expect(rows).toEqual([{ label: '38', n: 2 }, { label: '39', n: 5 }]);
  });

  test('la Direction utilise la même fiche : fournisseur créé dans le registre, stock annoncé, poids demandé mais jamais inventé', async () => {
    const direction = { actorUserId: id.user, actorRole: 'admin' };
    const made = await local.create(direction, { ...five(), name: `Lanterne ${tag}`, supplier_name: `Souk ${tag}`, price: '12', currency: 'AED' }, { photos: [`https://ik.imagekit.io/test/${tag}-4.png`] });
    expect(made.status).toBe('TO_APPROVE');
    expect(await one('SELECT owner_scope, platform FROM suppliers WHERE name = $1', [`Souk ${tag}`])).toEqual({ owner_scope: null, platform: 'local' });
    const view = await review.readProduct(made.product_ref);
    expect(view.only_market).toBeNull();
    expect(view.technical.find(t => t.label === 'Poids')).toMatchObject({ value: '0,7 kg', status: 'ESTIMATED' });
    expect((await one('SELECT weight_kg FROM products WHERE product_ref = $1', [made.product_ref])).weight_kg).toBeNull();
    await expect(local.create(direction, { ...five(), supplier_name: `Souk ${tag}`, currency: 'AED' }, { photos: ['https://ik.imagekit.io/test/x.png'] })).rejects.toMatchObject({ status: 409 });
  });

  test('rayon et dessins proposés depuis un nom français ; incohérences signalées, jamais décidées', async () => {
    const sheet = require('../../services/catalog-simple-sheet'); const rules = await sheet.loadRules(db);
    expect((await local.suggest(`Panier ${tag}`)).shelf).toMatchObject({ category: 't-local', subcategory: 't-paniers', origin: 'même nom déjà au Catalogue' });
    expect((await local.suggest('Sac en cuir pour femme')).facts.map(f => f.label)).toEqual(['En cuir', 'Pour femme']);
    expect(await local.suggest('zzz')).toEqual({ shelf: null, facts: [] });
    expect(sheet.checkCoherence({ name: 'Robe verte', title: 'Solar garden light', facts: [{ key: 'leather', label: 'En cuir' }], photos: [{}], variants: [{ combo: { Couleur: 'Bleu' } }, { combo: { Couleur: 'Vert' } }], sharedPhotos: 1, twin: 'KPR-1' }, rules)).toHaveLength(5);
    expect(sheet.checkCoherence({ name: 'Lampe solaire', title: 'Solar garden light', facts: [{ key: 'sun', label: 'Marche au soleil' }], photos: [{}] }, rules)).toEqual([]);
  });

  test('pièces reçues une seule fois, stock ouvert dans le seul pays du fournisseur', async () => {
    const sheet = await local.read(actor('CG'), product.id);
    expect(sheet.offers).toEqual([expect.objectContaining({ quantity_available: 6, proof_ref: 'Reçu 12', status: 'APPROVED' })]);
    expect((await local.read(actor('CM'), product.id)).offers).toEqual([]);
    const body = { relais_id: id.relaisCG, pieces: [{ offer_id: sheet.offers[0].id, quantity: 6 }] };
    body.pieces[0].quantity = 5;
    expect(await local.receive(actor('CG'), product.id, body, `k${tag}`)).toMatchObject({ quantity: 5, exposed: true, receipts: [{ announced: 6, counted: 5, replayed: false }] });
    expect(await local.receive(actor('CG'), product.id, body, `k${tag}`)).toMatchObject({ quantity: 5, receipts: [{ replayed: true }] });
    expect(await one("SELECT payload_after->>'supplier_name' AS supplier, payload_after->>'proof_ref' AS proof, payload_after->>'note' AS note FROM market_delegation_audit WHERE action = 'LOCAL_STOCK_RECEIPT' AND payload_after->>'product_id' = $1", [product.id])).toEqual({ supplier: `Marché ${tag}`, proof: 'Reçu 12', note: 'Annoncé 6, compté 5' });
    await expect(local.receive(actor('CM'), product.id, { ...body, relais_id: id.relaisCM }, 'x')).rejects.toMatchObject({ code: 'product_sheet_pieces_invalid' });
    // Le client du pays voit les pièces comptées, celui d'un autre pays ne voit rien.
    const prices = require('../../services/market-commercial-price-service'); const activation = require('../../services/market-local-price-activation-service');
    const sell = { market: await one('SELECT id, code, name, currency FROM markets WHERE id = $1', [id.CG]), productRef: created.product_ref, reason: 'Prix du responsable', source: 'test', actorId: id.user };
    await prices.setMarketPriceDraft({ ...sell, amount: advised });
    await activation.activateLocalPrice(sell);
    await db.query("INSERT INTO product_market_exposure (product_id, market_id, commercial_exposure, decided_by) SELECT $1, unnest(ARRAY[$2,$3]::uuid[]), 'ENABLED', $4", [product.id, id.CG, id.CM, id.user]);
    const { publicCatalogVisibilitySql } = require('../../services/catalog-public-view');
    const visible = async code => (await db.query(`SELECT 1 FROM products p WHERE p.id = $1 AND ${publicCatalogVisibilitySql('p', { marketCodeParamIndex: 2 })}`, [product.id, code])).rowCount;
    expect([await visible('CG'), await visible('CM')]).toEqual([1, 0]);
    const { getProductDetail } = require('../../services/catalog-product-detail');
    expect((await getProductDetail(db, product.id, { marketCode: 'CG' })).sellable_units[0]).toMatchObject({ stock_status: 'AVAILABLE', available_quantity: 5 });
    // Panier : chiffré sur le stock du pays, refusé au-delà des pièces comptées.
    const { quotePublicCart } = require('../../services/public-cart-quote-service');
    const cart = quantity => quotePublicCart({ market_code: 'CG', items: [{ product_id: product.id, quantity }] });
    expect(await cart(5)).toMatchObject({ market_code: 'CG', items: [{ quantity: 5 }] });
    await expect(cart(6)).rejects.toMatchObject({ status: 409 });
    expect((await getProductDetail(db, product.id, { marketCode: 'CM' })).sellable_units[0]).toMatchObject({ stock_status: 'OUT_OF_STOCK', available_quantity: 0 });
    expect((await one('SELECT COUNT(*)::int AS n FROM purchase_orders po JOIN suppliers s ON s.id = po.supplier_id WHERE s.name = $1', [`Marché ${tag}`])).n).toBe(0);
    // Même moteur, même circuit : le conseil est identique avant et après le comptage des pièces.
    const { buildMarketCorridorForProduct } = require('../../services/pricing-market-corridor');
    const row = await one('SELECT *, 0::float8 AS volume_m3 FROM products WHERE id = $1', [product.id]);
    const economics = async code => (await buildMarketCorridorForProduct({ market: await one('SELECT id, code, name, currency FROM markets WHERE id = $1', [id[code]]), product: row })).selected.economics;
    const here = await economics('CG');
    const { projectAmount } = require('../../utils/currency');
    expect(Math.ceil(await projectAmount(here.coverage_reference_price_kmf, 'KMF', 'XAF'))).toBe(advised);
    expect(here.variable_cost_complete_kmf).toBeLessThan((await economics('CM')).variable_cost_complete_kmf);
  });
});
