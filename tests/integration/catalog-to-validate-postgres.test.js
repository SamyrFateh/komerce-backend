'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @brief « À valider » : fiche simple proposée par le glossaire, puis un seul geste jusqu'au Catalogue, sans exposer aucun pays.
 */
const { randomUUID } = require('crypto');

const suite = process.env.DATABASE_URL ? describe : describe.skip;

suite('À valider : une fiche, un geste (PostgreSQL)', () => {
  let db; let service; let detail; let actor; let supplier; let cat;
  const seed = async ({ title = 'Garden solar light waterproof for outdoor yard', units = true, decision = 'TEST' } = {}) => {
    const ref = `cj-${randomUUID()}`;
    const { rows: [p] } = await db.query(
      `INSERT INTO products (name, name_source, description_source, category, content_source, needs_review, lifecycle_status, is_active, is_available, cost_kmf, stock, inventory_model, source_locale)
       VALUES ($1,$1,'Supplier text','maison','connector_raw',TRUE,'candidate',FALSE,FALSE,2500,5,'SKU','en') RETURNING id, product_ref`, [title]);
    const { rows: [imp] } = await db.query("INSERT INTO supplier_catalog_imports (supplier_name, source_type, total_items) VALUES ('CJdropshipping','api',1) RETURNING id");
    const identity = { provider: 'cj', version: 1, payload: { variant_id: ref } };
    await db.query(
      `INSERT INTO sourcing_candidates (import_id, supplier_name, supplier_product_id, product_name, state, product_id, scan_result, normalized_source_contract)
       VALUES ($1,'CJdropshipping',$2,$3,'imported_to_catalog',$4,$5::jsonb,$6::jsonb)`,
      [imp.id, ref, title, p.id, JSON.stringify({ sourcing_decision: decision }),
        JSON.stringify({ schema_version: 2, supplier_name: 'CJdropshipping', supplier_product_id: ref, sellable_units: units ? [{ supplier_sku: ref, supplier_unit_ref: ref, supplier_order_identity: identity }] : [] })]);
    if (units) await db.query(`INSERT INTO product_skus (product_id, sku, supplier_sku, supplier_unit_ref, supplier_order_identity, variant_combo, stock, is_active, source) VALUES ($1,$2,$2,$2,$3::jsonb,'{"Couleur":"Bleu"}',5,TRUE,'SUPPLIER')`, [p.id, ref, JSON.stringify(identity)]);
    for (const n of [1, 2]) await db.query("INSERT INTO catalog_media (product_id, source_media_id, url, role, display_order) VALUES ($1,$2,$3,'PRODUCT',$4)", [p.id, `${ref}-${n}`, `https://img.test/${ref}-${n}.jpg`, n]);
    await db.query("INSERT INTO product_attributes (product_id, kind, group_key, attribute_key, label, source, is_active) VALUES ($1,'HIGHLIGHT','','h1','Waterproof solar panel','SUPPLIER',TRUE)", [p.id]);
    return p;
  };
  const gesture = (view, more = {}) => ({ name: view.name, facts: view.facts.map(f => f.key), category: cat.category_key, subcategory: cat.key, removed_photos: [], photos_without_text: true, ...more });

  beforeAll(async () => {
    process.env.KOMERCE_ENV = process.env.KOMERCE_ENV || 'staging';
    db = require('../../db'); service = require('../../services/catalog-to-validate'); detail = require('../../services/catalog-product-detail');
    actor = (await db.query("INSERT INTO users (email, role, full_name) VALUES ($1,'admin','Direction') RETURNING id, role", [`dir-${randomUUID()}@example.test`])).rows[0];
    await db.query("UPDATE suppliers SET is_active = FALSE WHERE LOWER(platform) = 'cj'");
    supplier = (await db.query("INSERT INTO suppliers (name, platform) VALUES ($1,'cj') RETURNING id", [`CJ ${randomUUID()}`])).rows[0].id;
    await db.query("INSERT INTO boutique_categories (key, label) VALUES ('t-maison','Maison') ON CONFLICT DO NOTHING");
    await db.query("INSERT INTO boutique_subcategories (category_key, key, label) VALUES ('t-maison','t-deco','Déco') ON CONFLICT DO NOTHING");
    cat = { category_key: 't-maison', key: 't-deco' };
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

  describe('photos et vidéo déposées dans la fiche', () => {
    const png = seed => ({ buffer: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(seed)]), originalname: 'photo.png', mimetype: 'image/png', detectedMimeType: 'image/png' });
    const mp4 = () => ({ buffer: Buffer.from('0000ftypisom0000'), originalname: 'demo.mp4', mimetype: 'video/mp4', detectedMimeType: 'video/mp4' });
    // Seul le stockage externe est simulé ; la base et les règles métier sont réelles.
    let storage; let sent; let erased;
    beforeEach(() => {
      storage = require('../../services/product-media-storage'); sent = []; erased = [];
      const put = async file => { sent.push(file.originalname); return { url: `https://ik.imagekit.io/bench/${randomUUID()}`, fileId: `f${sent.length}` }; };
      jest.spyOn(storage, 'uploadProductImage').mockImplementation(put);
      jest.spyOn(storage, 'uploadProductVideo').mockImplementation(put);
      jest.spyOn(storage, 'deleteProductImage').mockImplementation(async id => { erased.push(id); return true; });
    });
    afterEach(() => jest.restoreAllMocks());

    test('la photo rejoint la fiche, puis suit la même validation humaine', async () => {
      const p = await seed(); const { photo } = await service.addDraftPhoto(p.product_ref, png('a'));
      const view = await service.readProduct(p.product_ref);
      expect(view.photos).toHaveLength(3); expect(view.photos.at(-1)).toMatchObject({ id: photo.id, text: false });
      await service.validateProduct(p.product_ref, gesture(view), actor);
      expect((await db.query('SELECT text_presence FROM catalog_media_visual_fr_reviews WHERE media_id=$1', [photo.id])).rows).toHaveLength(1);
      await expect(service.addDraftPhoto(p.product_ref, png('b'))).rejects.toMatchObject({ status: 404 });
      expect(sent).toHaveLength(1);
    });

    test('même photo refusée avant tout envoi, et trente photos au plus', async () => {
      const p = await seed(); await service.addDraftPhoto(p.product_ref, png('a'));
      await expect(service.addDraftPhoto(p.product_ref, png('a'))).rejects.toMatchObject({ code: 'sheet_photo_duplicate' });
      expect(sent).toHaveLength(1);
      for (let n = 4; n <= 30; n += 1) await db.query("INSERT INTO catalog_media (product_id, source_media_id, url, role, display_order) VALUES ($1,$2,$3,'PRODUCT',$4)", [p.id, `x-${n}-${p.id}`, `https://img.test/x-${n}-${p.id}.jpg`, n]);
      await expect(service.addDraftPhoto(p.product_ref, png('z'))).rejects.toMatchObject({ code: 'sheet_photo_limit' });
      expect(sent).toHaveLength(1);
    });

    test('deux dépôts simultanés de la même photo : une seule ligne, le fichier perdant est effacé', async () => {
      const p = await seed(); const done = await Promise.allSettled([service.addDraftPhoto(p.product_ref, png('a')), service.addDraftPhoto(p.product_ref, png('a'))]);
      expect(done.filter(d => d.status === 'fulfilled')).toHaveLength(1);
      expect((await service.readProduct(p.product_ref)).photos).toHaveLength(3);
      expect(erased).toHaveLength(sent.length - 1);
    });

    test('la vidéo reste à vérifier et n’est jamais publique toute seule', async () => {
      const p = await seed(); const { video } = await service.addSheetVideo(p.product_ref, mp4());
      expect(video).toMatchObject({ state: 'PENDING', url: expect.stringContaining('ik.imagekit.io') });
      const view = await service.readProduct(p.product_ref);
      expect(view.video.url).toBe(video.url); expect(view.photos).toHaveLength(2);
    });
  });

  test('propose, valide en un geste, rattache CJ, retire une photo et n’expose aucun pays', async () => {
    const p = await seed();
    const view = await service.readProduct(p.product_ref);
    expect(view.blockers).toEqual([]);
    expect(view).toMatchObject({ name: 'Lampe solaire', sure: true, blockers: [], supplier: { automatic: true } });
    expect(view.facts.map(f => f.label)).toEqual(['Pour le jardin', 'Marche au soleil', 'Résiste à l’eau']);
    expect(view.choices).toEqual([{ axis: 'Couleur', values: ['Bleu'] }]);
    await expect(service.validateProduct(p.product_ref, gesture(view, { photos_without_text: false }), actor)).rejects.toMatchObject({ code: 'simple_photos_confirmation_required' });
    await expect(service.validateProduct(p.product_ref, gesture(view, { removed_photos: view.photos.map(x => x.id) }), actor)).rejects.toMatchObject({ code: 'simple_photo_required' });
    expect(await service.validateProduct(p.product_ref, gesture(view, { removed_photos: [view.photos[0].id] }), actor)).toMatchObject({ approved: true, market_exposure_changed: false });
    const { rows: [after] } = await db.query('SELECT name, name_source, is_active FROM products WHERE id = $1', [p.id]);
    expect(after).toEqual({ name: 'Lampe solaire', name_source: 'Garden solar light waterproof for outdoor yard', is_active: true });
    expect((await db.query('SELECT supplier_id FROM product_suppliers WHERE product_id = $1', [p.id])).rows).toEqual([{ supplier_id: supplier }]);
    expect((await db.query('SELECT is_active FROM catalog_media WHERE product_id = $1 ORDER BY display_order', [p.id])).rows.map(r => r.is_active)).toEqual([false, true]);
    expect((await db.query("SELECT label FROM product_attributes WHERE product_id = $1 AND kind = 'HIGHLIGHT' AND is_active ORDER BY display_order", [p.id])).rows.map(r => r.label)).toEqual(['Pour le jardin', 'Marche au soleil', 'Résiste à l’eau']);
    expect((await db.query("SELECT 1 FROM product_market_exposure WHERE product_id = $1 AND commercial_exposure = 'ENABLED'", [p.id])).rowCount).toBe(0);
    await expect(service.readProduct(p.product_ref)).rejects.toMatchObject({ status: 404 });
  });

  test('sans variante à commander, l’alerte est en clair et le produit reste à valider', async () => {
    const p = await seed({ units: false });
    const view = await service.readProduct(p.product_ref);
    expect(view.blockers.join()).toContain('aucune variante à commander chez le fournisseur');
    await expect(service.validateProduct(p.product_ref, gesture(view), actor)).rejects.toMatchObject({ code: 'simple_validation_blocked', status: 409 });
    expect((await service.readProduct(p.product_ref)).product_ref).toBe(p.product_ref);
  });

  test('le produit validé arrive chez chaque responsable ; un produit local reste dans son pays', async () => {
    const { listExposureForMarket } = require('../../services/catalog-market-exposure-service');
    const { buildReadyToSell } = require('../../services/market-ready-to-sell-projection');
    const { rows: markets } = await db.query('SELECT id, code, name, currency FROM markets WHERE is_active = TRUE ORDER BY code LIMIT 2');
    const seen = async (market, ref) => {
      const out = await buildReadyToSell({ market, exposure: await listExposureForMarket(market.id), undecidedOnly: true, search: ref });
      return out.items.map(i => i.product_ref);
    };
    const p = await seed(); await service.validateProduct(p.product_ref, gesture(await service.readProduct(p.product_ref)), actor);
    expect(await seen(markets[0], p.product_ref)).toEqual([p.product_ref]);
    expect(await seen(markets[1], p.product_ref)).toEqual([p.product_ref]);
    const { rows: [local] } = await db.query("INSERT INTO suppliers (name, platform, owner_scope, owner_market_id) VALUES ($1,'local','market',$2) RETURNING id", [`Local ${randomUUID()}`, markets[0].id]);
    await db.query('UPDATE sourcing_candidates SET supplier_id = $1 WHERE product_id = $2', [local.id, p.id]);
    expect(await seen(markets[0], p.product_ref)).toEqual([p.product_ref]);
    expect(await seen(markets[1], p.product_ref)).toEqual([]);
  });

  test('deux fournisseurs CJ actifs : aucun choix automatique', async () => {
    const { rows: [twin] } = await db.query("INSERT INTO suppliers (name, platform) VALUES ($1,'cj') RETURNING id", [`CJ bis ${randomUUID()}`]);
    const p = await seed(); const view = await service.readProduct(p.product_ref);
    expect(view.supplier).toMatchObject({ linked: false, automatic: false });
    expect(view.blockers.join()).toContain('fournisseur');
    await db.query('UPDATE suppliers SET is_active = FALSE WHERE id = $1', [twin.id]);
  });

  test('le nom corrigé sert au produit suivant, sans toucher aux termes historiques', async () => {
    const word = `zorgwidget${Date.now()}`;
    const p = await seed({ title: `New ${word} garden set` });
    const view = await service.readProduct(p.product_ref);
    await service.validateProduct(p.product_ref, gesture(view, { name: 'Arrosoir', learn_term: word }), actor);
    const next = await seed({ title: `Blue ${word}` });
    expect((await service.readProduct(next.product_ref)).name).toBe('Arrosoir');
    const { rows: [terms] } = await db.query("SELECT COUNT(*) FILTER (WHERE kind = 'OBJECT')::int AS objects, COUNT(*) FILTER (WHERE kind = 'FACT')::int AS facts FROM catalog_glossary");
    expect(terms.objects).toBeGreaterThan(500); expect(terms.facts).toBeGreaterThan(90);
  });
});
