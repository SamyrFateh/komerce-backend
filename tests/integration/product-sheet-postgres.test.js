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
    // CI restores a schema-only database: provide a real approved FX observation for the AED draft.
    id.fx = (await one("INSERT INTO fx_rate_observations (rate,source_label,as_of,entered_by) VALUES (1.1,$1,now()-interval '1 day','fixture-enter') RETURNING id", [`Product sheet fixture ${tag}`])).id;
    await db.query("UPDATE fx_rate_observations SET approved_by='fixture-approve' WHERE id=$1", [id.fx]);
    require('../../utils/rates').invalidateCache();
    shelf = (await local.readForm(actor('CG'))).shelves.find(s => s.subcategory === 't-paniers');
  });
  // Base partagée par la suite : ces produits ne doivent ni buter sur la limite du catalogue, ni la consommer.
  let already = [];
  beforeAll(async () => {
    already = (await db.query('UPDATE products SET is_active = FALSE WHERE is_active = TRUE RETURNING id')).rows.map(r => r.id);
  });
  afterAll(async () => {
    await db.query('UPDATE products SET is_active = (id = ANY($1::uuid[]))', [already]);
    if (id.fx) await db.withTransaction(async q => {
      await q.query('ALTER TABLE fx_rate_observations DISABLE TRIGGER fx_rate_observations_append_only');
      await q.query('DELETE FROM fx_rate_observations WHERE id=$1', [id.fx]);
      await q.query('ALTER TABLE fx_rate_observations ENABLE TRIGGER fx_rate_observations_append_only');
    });
    require('../../utils/rates').invalidateCache();
    await db.pool?.end?.();
  });

  test('ne demande que ce que le responsable sait, et le dit en clair', async () => {
    expect((await local.readForm(actor('CG'))).currencies).toEqual(['XAF']);
    await expect(local.create(actor('CG'), {}, {})).rejects.toMatchObject({ status: 422, message: 'Il manque : une photo, un nom court, le rayon, le prix d’achat, le nombre de pièces, la facture ou le reçu, le fournisseur.' });
  });

  test('Canon D V2 : brouillon sans achat, même identité et périmètre, aucune offre approuvée ni stock', async () => {
    for (const [market, label] of [['CG','Local'], [null,'Hub']]) {
      const a=market?actor(market):{actorUserId:id.user,actorRole:'admin'};
      const name=`Brouillon ${label} ${tag}`;
      const draft=await local.create(a,{name,category:shelf.category,subcategory:shelf.subcategory,currency:'AED',supplier_name:`Vendeur ${label} ${tag}`,draft_only:'true',variants:[{label:'Rouge',reference:`R-${tag}`}],photo_variants:'["Rouge"]'},{photos:[`https://ik.imagekit.io/test/draft-${label}-${tag}.png`]});
      expect(draft).toMatchObject({status:'TO_APPROVE',draft_only:true});
      const row=await one('SELECT id,is_active,is_available,lifecycle_status,cost_kmf,price_kmf,stock FROM products WHERE product_ref=$1',[draft.product_ref]);
      expect(row).toMatchObject({is_active:false,is_available:false,lifecycle_status:'candidate',cost_kmf:null,price_kmf:null,stock:0});
      const source=await one('SELECT purchase_price,stock_available,normalized_source_contract AS c FROM sourcing_candidates WHERE product_id=$1',[row.id]);
      expect(source.purchase_price).toBeNull();expect(source.stock_available).toBeNull();expect(source.c.sellable_units[0].purchase_price).toBeNull();expect(source.c.sellable_units[0].stock_available).toBeNull();
      expect((await one("SELECT COUNT(*)::int AS n FROM supplier_local_offers WHERE product_id=$1 AND status='APPROVED'",[row.id])).n).toBe(0);
      expect((await one('SELECT COUNT(*)::int AS n FROM local_stock WHERE product_id=$1',[row.id])).n).toBe(0);
      expect((await one("SELECT COUNT(*)::int AS n FROM product_market_exposure WHERE product_id=$1 AND commercial_exposure='ENABLED'",[row.id])).n).toBe(0);
      const v=await review.readProduct(draft.product_ref,market?a:null);
      expect(v.technical.find(t=>t.label==='Prix d’achat')).toMatchObject({value:null,status:'MISSING'});
      if(market){await expect(review.readProduct(draft.product_ref,actor('CM'))).rejects.toMatchObject({status:404});await expect(review.readProduct(draft.product_ref)).rejects.toMatchObject({status:404});}
      await review.saveDraftProduct(draft.product_ref,{name,description:'Panier en fibres naturelles.',category:shelf.category,subcategory:shelf.subcategory,facts:[]},{id:id.user},market?a:null);
      expect((await one('SELECT id,is_active FROM products WHERE product_ref=$1',[draft.product_ref]))).toEqual({id:row.id,is_active:false});
      if(market){
        expect((await local.listHubDraftPurchases({actorUserId:id.user,actorRole:'agent_hub'})).items.some(i=>i.product_ref===draft.product_ref)).toBe(false);
        const before=await local.readDraftPurchase(a,draft.product_ref);
        expect(before.currency).toBe('XAF');expect(before.offers).toHaveLength(1);
        await expect(local.completeDraftPurchase(actor('CM'),draft.product_ref,{price:4000,proof:'Devis 15',offers:before.offers.map(o=>({id:o.id,quantity:6}))})).rejects.toMatchObject({status:404});
        const result=await local.completeDraftPurchase(a,draft.product_ref,{price:4000,proof:'Devis 15',offers:before.offers.map(o=>({id:o.id,quantity:6}))});
        expect(result).toMatchObject({product_ref:draft.product_ref,offers_approved:1,stock_changed:false,publication_changed:false});
        expect((await one('SELECT status,quantity_available,unit_price::float8 AS price,currency,proof_ref FROM supplier_local_offers WHERE id=$1',[before.offers[0].id]))).toEqual({status:'APPROVED',quantity_available:6,price:4000,currency:'XAF',proof_ref:'Devis 15'});
        const after=await one('SELECT normalized_source_contract AS c FROM sourcing_candidates WHERE product_id=$1',[row.id]);
        expect(after.c.sellable_units[0]).toMatchObject({supplier_sku:source.c.sellable_units[0].supplier_sku,supplier_unit_ref:source.c.sellable_units[0].supplier_unit_ref,stock_available:0,currency:'EUR'});
        expect(after.c.sellable_units[0].purchase_price).toBeGreaterThan(0);
        expect((await one('SELECT COUNT(*)::int AS n FROM local_stock WHERE product_id=$1',[row.id])).n).toBe(0);
        expect((await one('SELECT id,is_active FROM products WHERE product_ref=$1',[draft.product_ref]))).toEqual({id:row.id,is_active:false});
        await expect(local.readDraftPurchase(a,draft.product_ref)).rejects.toMatchObject({status:404});
      }else{
        expect((await local.listHubDraftPurchases({...a,actorRole:'agent_hub'})).items).toEqual(expect.arrayContaining([expect.objectContaining({product_ref:draft.product_ref,name})]));
        await expect(local.listHubDraftPurchases(actor('CG'))).rejects.toMatchObject({status:403});
        const before=await local.readHubDraftPurchase(a,draft.product_ref);
        expect(before.currencies).toContain('AED');expect(before.offers).toHaveLength(1);
        const skuBefore=await one('SELECT id,supplier_sku,supplier_unit_ref,supplier_order_identity FROM product_skus WHERE id=$1',[before.offers[0].id]);
        await expect(local.readHubDraftPurchase(actor('CG'),draft.product_ref)).rejects.toMatchObject({status:403});
        const result=await local.completeHubDraftPurchase(a,draft.product_ref,{price:55,currency:'AED',proof:'Devis Hub',offers:before.offers.map(o=>({id:o.id,quantity:7}))});
        expect(result).toMatchObject({product_ref:draft.product_ref,supplier_available:7,physical_stock_changed:false,publication_changed:false});
        expect(await one('SELECT id,is_active,lifecycle_status,price_kmf,stock FROM products WHERE product_ref=$1',[draft.product_ref])).toMatchObject({id:row.id,is_active:false,lifecycle_status:'candidate',price_kmf:null,stock:7});
        expect(await one('SELECT id,supplier_sku,supplier_unit_ref,supplier_order_identity,stock FROM product_skus WHERE id=$1',[skuBefore.id])).toEqual({...skuBefore,stock:7});
        const after=await one('SELECT purchase_price::float8 AS price,stock_available,normalized_source_contract AS c FROM sourcing_candidates WHERE product_id=$1',[row.id]);
        expect(after).toMatchObject({price:55,stock_available:7});expect(after.c.sellable_units[0]).toMatchObject({supplier_sku:source.c.sellable_units[0].supplier_sku,supplier_unit_ref:source.c.sellable_units[0].supplier_unit_ref,purchase_price:55,currency:'AED',stock_available:7});
        expect(await one('SELECT supplier_price_aed::float8 AS price FROM product_suppliers WHERE product_id=$1',[row.id])).toEqual({price:55});
        expect((await one('SELECT COUNT(*)::int AS n FROM local_stock WHERE product_id=$1',[row.id])).n).toBe(0);
        expect((await one("SELECT COUNT(*)::int AS n FROM product_market_exposure WHERE product_id=$1 AND commercial_exposure='ENABLED'",[row.id])).n).toBe(0);
        await expect(local.readHubDraftPurchase(a,draft.product_ref)).rejects.toMatchObject({status:404});
        expect((await local.listHubDraftPurchases(a)).items.some(i=>i.product_ref===draft.product_ref)).toBe(false);
      }

    }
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

  test('le responsable voit l’origine de chaque donnée et valide sans Direction', async () => {
    await expect(review.readProduct(created.product_ref)).rejects.toMatchObject({status:404});
    await expect(review.readProduct(created.product_ref, actor('CM'))).rejects.toMatchObject({status:404});
    expect((await review.listQueue({view:'todo'})).items.some(x=>x.product_ref===created.product_ref)).toBe(false);
    expect((await review.listQueue({view:'todo',marketActor:actor('CG')})).items.some(x=>x.product_ref===created.product_ref)).toBe(true);
    const view = await review.readProduct(created.product_ref, actor('CG'));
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
    await review.validateProduct(created.product_ref, { name: view.name, facts: ['strong'], category: view.category, subcategory: view.subcategory, removed_photos: [], photos_without_text: true }, { id: id.user, role:'market_operator' }, actor('CG'));
    await expect(require('../../services/catalog-market-exposure-service').setExposure(product.id,id.CM,'ENABLED',id.user,db)).rejects.toMatchObject({status:404});
    const after = await one('SELECT is_active, category, weight_kg FROM products WHERE id = $1', [product.id]);
    // Le poids estimé n'est jamais écrit comme un poids réel.
    expect(after).toEqual({ is_active: true, category: 't-vannerie', weight_kg: null });
    expect((await db.query('SELECT sku FROM product_skus WHERE product_id = $1', [product.id])).rows).toEqual([{ sku: `${created.product_ref}-01` }]);
  });

  test('post-visa : brouillon privé, requalification propriétaire, identité et état commercial conservés', async () => {
    const a=actor('CG'),user={id:id.user,role:'market_operator'},ref=created.product_ref;
    const before=await one('SELECT id,name,description,is_active,is_available,quality_validated,price_kmf,cost_kmf,stock,inventory_model FROM products WHERE product_ref=$1',[ref]);
    const skus=async()=> (await db.query('SELECT id,sku,supplier_sku,supplier_unit_ref,stock,supplier_order_identity FROM product_skus WHERE product_id=$1 ORDER BY id',[before.id])).rows;
    const exposure=async()=> (await db.query('SELECT market_id,commercial_exposure FROM product_market_exposure WHERE product_id=$1 ORDER BY market_id',[before.id])).rows;
    const oldSkus=await skus(),oldExposure=await exposure();
    await expect(review.readProduct(ref,actor('CM'),true)).rejects.toMatchObject({status:404});
    await expect(review.readProduct(ref,null,true)).rejects.toMatchObject({status:404});
    const v=await review.readProduct(ref,a,true);
    const payload={base_token:v.revision.base_token,version:v.revision.version,name:'Panier tressé '+tag,description:'Panier en fibres naturelles tressées.',category:v.category,subcategory:v.subcategory,facts:v.facts.map(f=>f.key),removed_photos:[],photos_without_text:true};
    const saved=await review.writeSheetRevision(ref,payload,user,a);
    expect(saved).toMatchObject({version:1,requalified:false});
    expect(await one('SELECT name,description FROM products WHERE product_ref=$1',[ref])).toEqual({name:before.name,description:before.description});
    expect(await review.readProduct(ref,a,true)).toMatchObject({name:payload.name,description:payload.description,revision:{version:1,stale:false}});
    await expect(review.writeSheetRevision(ref,payload,user,a,true)).rejects.toMatchObject({code:'revision_conflict'});
    await expect(review.writeSheetRevision(ref,{...payload,version:1},user,actor('CM'),true)).rejects.toMatchObject({status:404});
    const applied=await review.writeSheetRevision(ref,{...payload,version:1},user,a,true);
    expect(applied).toMatchObject({requalified:true,stock_changed:false,market_exposure_changed:false});
    expect(await one('SELECT id,name,description,is_active,is_available,quality_validated,price_kmf,cost_kmf,stock,inventory_model FROM products WHERE product_ref=$1',[ref])).toEqual({...before,name:payload.name,description:payload.description});
    expect(await skus()).toEqual(oldSkus);expect(await exposure()).toEqual(oldExposure);
    expect(await one('SELECT applied_by,payload FROM catalog_sheet_revisions WHERE product_id=$1 AND applied_at IS NOT NULL',[before.id])).toMatchObject({applied_by:id.user,payload:{name:payload.name}});
  });

  test('post-visa : variantes Full Local, nouveau SKU, ancien inactif, source et offre auditées',async()=>{
    const a=actor('CG'),user={id:id.user,role:'market_operator'};
    const added=await local.create(a,{...five(),name:'Panier choix '+tag,supplier_name:'Vendeur choix '+tag,
      variants:[{label:'Rouge',quantity:0,reference:'ROUGE-'+tag},{label:'Vert',quantity:2,reference:'VERT-'+tag}]},
      {photos:['https://ik.imagekit.io/test/variants-'+tag+'.png']});
    const ref=added.product_ref,initial=await review.readProduct(ref,a);
    await review.validateProduct(ref,{name:initial.name,facts:[],category:initial.category,subcategory:initial.subcategory,removed_photos:[],photos_without_text:true},user,a);
    const before=await one('SELECT id,price_kmf,cost_kmf,stock,is_active FROM products WHERE product_ref=$1',[ref]);
    const old=(await db.query('SELECT id,sku,supplier_sku,supplier_unit_ref,stock,is_active FROM product_skus WHERE product_id=$1 ORDER BY supplier_sku',[before.id])).rows;
    const red=old.find(k=>k.supplier_sku==='ROUGE-'+tag);
    const oldOffer=await one('SELECT id FROM supplier_local_offers WHERE sku_id=$1',[red.id]);
    const v=await review.readProduct(ref,a,true);
    expect(v.revision.variants.add_terms).toEqual({price:4000,currency:'XAF'});
    const b={base_token:v.revision.base_token,version:v.revision.version,name:v.name,description:v.description,category:v.category,subcategory:v.subcategory,facts:v.facts.map(f=>f.key),removed_photos:[],photos_without_text:true,
      variant_token:v.revision.variants.token,variant_changes:[{action:'RETIRE',sku_id:red.id},{action:'ADD',combo:{Couleur:'Bleu'},reference:'BLEU-'+tag,proof:'Devis B'}]};
    const saved=await review.writeSheetRevision(ref,b,user,a);expect(saved.requalified).toBe(false);
    expect((await db.query('SELECT id,sku,supplier_sku,supplier_unit_ref,stock,is_active FROM product_skus WHERE product_id=$1 ORDER BY supplier_sku',[before.id])).rows).toEqual(old);
    await expect(review.writeSheetRevision(ref,{...b,version:saved.version},user,a,true)).rejects.toMatchObject({code:'revision_variants_confirmation'});
    await expect(review.writeSheetRevision(ref,{...b,version:saved.version,variants_confirmed:true},user,actor('CM'),true)).rejects.toMatchObject({status:404});
    expect(await review.writeSheetRevision(ref,{...b,version:saved.version,variants_confirmed:true},user,a,true)).toMatchObject({requalified:true,variants_changed:true,stock_changed:false});
    expect(await one('SELECT id,sku,supplier_sku,supplier_unit_ref,stock,is_active FROM product_skus WHERE id=$1',[red.id])).toEqual({...red,is_active:false});
    const blue=await one('SELECT id,sku,supplier_sku,stock,is_active FROM product_skus WHERE product_id=$1 AND supplier_sku=$2',[before.id,'BLEU-'+tag]);expect(blue).toMatchObject({sku:expect.any(String),stock:0,is_active:true});expect(old.some(k=>k.sku===blue.sku)).toBe(false);
    expect(await one('SELECT status,quantity_available,unit_price::float8 AS price,currency,proof_ref FROM supplier_local_offers WHERE sku_id=$1',[blue.id])).toEqual({status:'APPROVED',quantity_available:0,price:4000,currency:'XAF',proof_ref:'Devis B'});
    expect(await one('SELECT id,price_kmf,cost_kmf,stock,is_active FROM products WHERE id=$1',[before.id])).toEqual(before);
    expect((await local.read(a,before.id)).offers.some(o=>o.id===oldOffer.id)).toBe(false);
    await expect(db.withTransaction(q=>require('../../services/market-supplier-service').approve(q,a,oldOffer.id))).rejects.toMatchObject({code:'local_offer_sku_inactive'});
    await expect((async()=>{const q=await db.getClient();try{return await require('../../services/market-delegation-local-stock-service').declareReceipt(q,{...a,productId:before.id,skuId:red.id,relaisId:id.relaisCG,qtyReceived:1,proofRef:'Reçu test',localOfferId:oldOffer.id,idempotencyKey:'retired-'+tag});}finally{q.release();}})()).rejects.toMatchObject({code:'LOCAL_STOCK_SKU_INACTIVE'});
  });

  test('post-visa : nouvelle photo privée, qualification humaine et lien SKU sans changer le stock', async()=>{
    const a=actor('CG'),user={id:id.user,role:'market_operator'},ref=created.product_ref;
    const before=await one('SELECT id,stock,price_kmf,is_active FROM products WHERE product_ref=$1',[ref]);
    const sku=await one('SELECT id,stock FROM product_skus WHERE product_id=$1 LIMIT 1',[before.id]);
    const count=async()=> (await one('SELECT COUNT(*)::int AS n FROM catalog_media WHERE product_id=$1 AND is_active=TRUE',[before.id])).n;
    const initial=await count(),v=await review.readProduct(ref,a,true);
    const payload={base_token:v.revision.base_token,version:v.revision.version,name:v.name,description:v.description,category:v.category,subcategory:v.subcategory,facts:v.facts.map(f=>f.key),removed_photos:[],photos_without_text:true};
    const saved=await review.writeSheetRevision(ref,payload,user,a);
    const file={buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0c0AAAAASUVORK5CYII=','base64'),detectedMimeType:'image/png',originalname:'photo.png'};
    const storage=require('../../services/product-media-storage'),upload=jest.spyOn(storage,'uploadProductImage').mockResolvedValue({url:'https://ik.imagekit.io/test/revision-'+tag+'.png',fileId:'revision-'+tag});
    try{
      const result=await review.stageRevisionPhoto(ref,{base_token:payload.base_token,version:String(saved.version),sku_id:sku.id},file,user,a);
      expect(await count()).toBe(initial);expect(upload).not.toHaveBeenCalled();
      expect((await review.readRevisionPhoto(ref,result.id,a)).content).toEqual(file.buffer);
      await expect(review.readRevisionPhoto(ref,result.id,actor('CM'))).rejects.toMatchObject({status:404});
      expect((await review.readProduct(ref,a,true)).photos).toEqual(expect.arrayContaining([expect.objectContaining({id:result.id,staged:true})]));
      await expect(review.writeSheetRevision(ref,{...payload,version:result.version,cover_media_id:result.id},user,a,true)).rejects.toMatchObject({code:'revision_new_photos_confirmation'});
      expect(upload).not.toHaveBeenCalled();expect(await count()).toBe(initial);
      await review.writeSheetRevision(ref,{...payload,version:result.version,cover_media_id:result.id,new_photos_without_text:true},user,a,true);
      expect(upload).toHaveBeenCalledTimes(1);expect(await count()).toBe(initial+1);
      expect(await one('SELECT source_media_id,display_order FROM catalog_media WHERE id=$1',[result.id])).toEqual({source_media_id:'manual-revision:'+result.id,display_order:-1});
      expect(await one('SELECT sku_id FROM product_sku_media WHERE media_id=$1',[result.id])).toEqual({sku_id:sku.id});
      expect(await one('SELECT reviewed_by,text_presence FROM catalog_media_visual_fr_reviews WHERE media_id=$1',[result.id])).toEqual({reviewed_by:id.user,text_presence:'NONE'});
      expect(await one('SELECT content,published_media_id FROM catalog_sheet_revision_media WHERE id=$1',[result.id])).toEqual({content:null,published_media_id:result.id});
      await expect(review.readRevisionPhoto(ref,result.id,a)).rejects.toMatchObject({status:404});
      expect(await one('SELECT id,stock,price_kmf,is_active FROM products WHERE product_ref=$1',[ref])).toEqual(before);
      expect(await one('SELECT id,stock FROM product_skus WHERE id=$1',[sku.id])).toEqual(sku);
    }finally{upload.mockRestore();}
  });

  test('post-visa : vidéo proposée, publiée uniquement après confirmation puis retirée sans toucher au produit', async()=>{
    const a=actor('CG'),user={id:id.user,role:'market_operator'},ref=created.product_ref;
    const before=await one('SELECT id,stock,price_kmf,is_active FROM products WHERE product_ref=$1',[ref]);
    const video=require('../../services/catalog-supplier-video');
    const old=await video.publicVideo(db,before.id),v=await review.readProduct(ref,a,true);
    const payload={base_token:v.revision.base_token,version:v.revision.version,name:v.name,description:v.description,category:v.category,subcategory:v.subcategory,facts:v.facts.map(f=>f.key),removed_photos:[],photos_without_text:true,video_action:'REPLACE',video_url:'https://example.test/clip-'+tag+'.mp4'};
    const saved=await review.writeSheetRevision(ref,payload,user,a);
    expect(await video.publicVideo(db,before.id)).toEqual(old);
    expect((await review.readProduct(ref,a,true)).revision).toMatchObject({video_action:'REPLACE',video_url:payload.video_url});
    await expect(review.writeSheetRevision(ref,{...payload,version:saved.version},user,a,true)).rejects.toMatchObject({code:'revision_video_confirmation'});
    await review.writeSheetRevision(ref,{...payload,version:saved.version,video_confirmed:true},user,a,true);
    expect(await video.publicVideo(db,before.id)).toMatchObject({url:payload.video_url});
    const v2=await review.readProduct(ref,a,true);
    const {video_url,...rest}=payload;
    await review.writeSheetRevision(ref,{...rest,base_token:v2.revision.base_token,version:v2.revision.version,video_action:'REMOVE'},user,a,true);
    expect(await video.publicVideo(db,before.id)).toBeNull();
    expect(await video.videoForReview(db,before.id)).toMatchObject({url:video_url,state:'REJECTED'});
    expect(await one('SELECT id,stock,price_kmf,is_active FROM products WHERE product_ref=$1',[ref])).toEqual(before);
  });

  test('rayon sans lien douane : achat local accepté, douane laissée inconnue et jamais inventée', async () => {
    await db.query("INSERT INTO boutique_subcategories (category_key, key, label) VALUES ('t-local','t-divers','Divers') ON CONFLICT DO NOTHING");
    const other = await local.create(actor('CG'), { ...five(), name: `Objet ${tag}`, subcategory: 't-divers', supplier_name: `Autre ${tag}` }, { photos: [`https://ik.imagekit.io/test/${tag}-2.png`] });
    const view = await review.readProduct(other.product_ref, actor('CG'));
    expect(view.customs).toBeNull(); expect(view.blockers).toEqual([]);
    expect(view.technical.find(t => t.label === 'Douane')).toMatchObject({ value: null, status: 'NOT_NEEDED' });
    await review.validateProduct(other.product_ref, { name: view.name, facts: [], category: view.category, subcategory: view.subcategory, photos_without_text: true }, { id: id.user, role:'market_operator' }, actor('CG'));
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

  test('la Direction finit seule un produit local : création et validation dans le pays, tracées à son nom ; un faux rôle est refusé', async () => {
    const direction = { actorUserId: (await db.query("INSERT INTO users (full_name, email, role) VALUES ('Direction', $1, 'admin') RETURNING id", [`direction-${tag}@example.test`])).rows[0].id, actorRole: 'admin', marketCode: 'CG' };
    const body = { ...five(), name: `Direction ${tag}`, supplier_name: `Vendeur direction ${tag}` }, files = { photos: [`https://ik.imagekit.io/test/${tag}-direction.png`] };
    const made = await local.create(direction, { ...body, name: `Direction CG ${tag}`, supplier_name: `Vendeur CG ${tag}` }, files);
    expect(made.status).toBe('TO_APPROVE');
    const { rows: [offer] } = await db.query('SELECT o.created_by, o.status, m.code FROM supplier_local_offers o JOIN products p ON p.id = o.product_id JOIN markets m ON m.id = o.market_id WHERE p.product_ref = $1', [made.product_ref]);
    expect(offer).toMatchObject({ created_by: direction.actorUserId, status: 'APPROVED', code: 'CG' });
    expect((await review.readProduct(made.product_ref, direction)).only_market).toBeTruthy();
    const { rows: [fake] } = await db.query("INSERT INTO users (full_name, email, role) VALUES ('Faux', $1, 'client') RETURNING id", [`faux-${tag}@example.test`]);
    await expect(local.create({ actorUserId: fake.id, actorRole: 'admin', marketCode: 'CG' }, body, files)).rejects.toMatchObject({ status: 403 });
  });

  test('couleurs et tailles : seules les variantes disponibles existent, chaque couleur garde ses photos, le prix suit la bonne variante', async () => {
    const combo = (Couleur, Taille, quantity, price) => ({ label: 'ignoré', options: { Taille, Couleur }, quantity, price });
    const variants = [combo('Bordeaux', 'S', 3), combo('Bordeaux', 'M', 5), combo('Bleu nuit', 'M', 2, 4500)];
    const photos = ['bordeaux', 'bleu', 'commune'].map(x => `https://ik.imagekit.io/test/${tag}-${x}.png`);
    const body = { ...five(), name: `Kasaka ${tag}`, supplier_name: `Couture ${tag}` };
    for (const bad of [[{ options: { Couleur: 'Vert' }, quantity: 1 }, combo('Vert', 'S', 1)], [{ options: { Couleur: 'Vert', Modèle: 'Long' }, quantity: 1 }], [{ options: { Autre: 'x' }, quantity: 1 }], [combo('Vert', 'S', 1), combo('vert', 's', 1)]])
      await expect(local.create(actor('CG'), { ...body, variants: JSON.stringify(bad) }, { photos })).rejects.toMatchObject({ status: 422 });
    const made = await local.create(actor('CG'), { ...body, variants: JSON.stringify(variants), photo_variants: '["Bordeaux","Bleu nuit",""]' }, { photos });
    expect(made.status).toBe('TO_APPROVE');
    const { rows } = await db.query(`SELECT k.variant_combo AS combo, o.quantity_available AS n, o.unit_price::float8 AS price, (SELECT array_agg(m.url) FROM product_sku_media x JOIN catalog_media m ON m.id = x.media_id WHERE x.sku_id = k.id) AS photos
      FROM supplier_local_offers o JOIN product_skus k ON k.id = o.sku_id JOIN products p ON p.id = o.product_id WHERE p.product_ref = $1 ORDER BY k.variant_combo->>'Couleur', k.variant_combo->>'Taille'`, [made.product_ref]);
    expect(rows).toEqual([
      { combo: { Couleur: 'Bleu nuit', Taille: 'M' }, n: 2, price: 4500, photos: [photos[1]] },
      { combo: { Couleur: 'Bordeaux', Taille: 'M' }, n: 5, price: 4000, photos: [photos[0]] },
      { combo: { Couleur: 'Bordeaux', Taille: 'S' }, n: 3, price: 4000, photos: [photos[0]] }]);
    const sheetView = await review.readProduct(made.product_ref, actor('CG'));
    expect(Object.fromEntries(sheetView.choices.map(c => [c.axis, [...c.values].sort()]))).toEqual({ Couleur: ['Bleu nuit', 'Bordeaux'], Taille: ['M', 'S'] });
    expect(sheetView.photos).toHaveLength(3);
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
    // Au produit suivant, le même vendeur est proposé en premier, avec la monnaie de son dernier achat.
    const next = await local.readForm(direction);
    expect(next.suppliers[0]).toMatchObject({ name: `Souk ${tag}`, used: true, currency: 'AED' });
    expect(next.shelves.find(x => x.subcategory === 't-paniers')).toMatchObject({ customs_label: 'Vannerie', estimated_weight_kg: 0.7 });
    await expect(local.create(direction, { ...five(), supplier_name: `Souk ${tag}`, currency: 'AED' }, { photos: ['https://ik.imagekit.io/test/x.png'] })).rejects.toMatchObject({ status: 409 });
  });

  test('la saisie fait foi : rayon et description gardés même si la douane est reconnue dès l’import ; le Hub n’est pas proposé comme vendeur', async () => {
    const direction = { actorUserId: id.user, actorRole: 'admin' }, text = 'Ensemble brodé avec son voile. Se porte aux mariages, trois pièces';
    await db.query('INSERT INTO customs_categories (key, label, default_weight_kg, classification_terms) VALUES ($1, $2, 0.5, $3::jsonb) ON CONFLICT (key) DO NOTHING', ['t-kazaka', 'Habits', '{"kazaka":20}']);
    const made = await local.create(direction, { ...five(), name: `Kazaka ${tag}`, supplier_name: `Atelier kazaka ${tag}`, price: '40', currency: 'EUR', description: text }, { photos: [`https://ik.imagekit.io/test/${tag}-k.png`] });
    expect(made.status).toBe('TO_APPROVE');
    expect(await review.readProduct(made.product_ref)).toMatchObject({ name: `Kazaka ${tag}`, description: text, category: shelf.category, subcategory: shelf.subcategory });
    const hub = await one("SELECT id FROM suppliers WHERE system_key = 'central_hub'");
    expect((await local.readForm(direction)).suppliers.some(s => s.id === hub?.id)).toBe(false);
  });

  test('mettre en vente : une seule suite mène de la fiche au prix actif, achat local comme achat Hub', async () => {
    const { run } = require('../../public/dashboards/v44/bridge/sell-now.js');
    const corridor = require('../../services/pricing-market-corridor'), draft = require('../../services/market-commercial-price-service'), activation = require('../../services/market-local-price-activation-service');
    const market = await one("SELECT * FROM markets WHERE code='CG'"), who = { id: id.user, role: 'admin' };
    const form = await local.readForm(actor('CG')), hubForm = await local.readForm({ actorUserId: id.user, actorRole: 'admin' });
    expect(form.relais).toContainEqual({ id: id.relaisCG, name: `R${tag}CG` });
    expect(hubForm.customs).toContainEqual({ key: 't-vannerie', label: 'Vannerie' });
    for (const where of ['CG', null]) {
      const a = where ? actor(where) : { actorUserId: id.user, actorRole: 'admin' };
      const made = await local.create(a, { ...five(), name: `Vente ${where || 'Hub'} ${tag}`, supplier_name: `Vente ${where || 'Hub'} ${tag}`, price: where ? '4000' : '20', currency: 'AED' }, { photos: [`https://res.cloudinary.com/x/${tag}-vente-${where || 'hub'}.webp`] });
      expect(made.product_id).toBe((await one('SELECT id FROM products WHERE product_ref=$1', [made.product_ref])).id);
      const call = async (url, body) => {
        if (url.endsWith('/validate')) return review.validateProduct(made.product_ref, body, who, where ? a : null);
        if (url.startsWith('/r/')) return review.readProduct(made.product_ref, where ? a : null);
        if (url.startsWith('/l/')) return local.read(a, made.product_id);
        if (url.endsWith('price-preview')) return corridor.previewMarketPrice({ market, productRef: made.product_ref, amount: body.amount });
        if (url.endsWith('/activate')) return activation.activateLocalPrice({ market, productRef: made.product_ref, actorId: id.user, reason: body.reason });
        return draft.setMarketPriceDraft({ market, productRef: made.product_ref, amount: body.amount, reason: body.reason, actorId: id.user });
      };
      const out = await run({ call, send: (url, body, key) => local.receive(a, made.product_id, body, key), key: `vente-${tag}-${where}`, reviewUrl: '/r', localBase: where ? '/l' : null, priceBase: '/p/', verdict: v => ({ text: JSON.stringify(v) }) },
        { ref: made.product_ref, productId: made.product_id, name: `Vente ${where || 'Hub'} ${tag}`, description: '', category: shelf.category, subcategory: shelf.subcategory, relais: id.relaisCG, prices: [{ market: 'CG', name: 'Congo', currency: 'XAF', amount: 60000 }] });
      expect(out).toMatchObject({ stage: null, reason: null, held: [], sold: [{ market: 'CG', amount: 60000 }] });
      expect(await one('SELECT is_active, lifecycle_status FROM products WHERE id=$1', [made.product_id])).toMatchObject({ is_active: true, lifecycle_status: 'active' });
    }
  });

  test('rayon et dessins proposés depuis un nom français ; incohérences signalées, jamais décidées', async () => {
    const sheet = require('../../services/catalog-simple-sheet'); const rules = await sheet.loadRules(db);
    expect((await local.suggest((await one('SELECT name FROM products WHERE id=$1',[product.id])).name)).shelf).toMatchObject({ category: 't-local', subcategory: 't-paniers', origin: 'même nom déjà au Catalogue' });
    expect((await local.suggest('Sac en cuir pour femme')).facts.map(f => f.label)).toEqual(['En cuir', 'Pour femme']);
    expect(await local.suggest('zzz')).toEqual({ shelf: null, facts: [] });
    expect(sheet.checkCoherence({ name: 'Robe verte', title: 'Solar garden light', facts: [{ key: 'leather', label: 'En cuir' }], photos: [{}], variants: [{ combo: { Couleur: 'Bleu' } }, { combo: { Couleur: 'Vert' } }], sharedPhotos: 1, twin: 'KPR-1' }, rules)).toHaveLength(5);
    expect(sheet.checkCoherence({ name: 'Lampe solaire', title: 'Solar garden light', facts: [{ key: 'sun', label: 'Marche au soleil' }], photos: [{}] }, rules)).toEqual([]);
  });

  test('pièces reçues une seule fois, stock ouvert dans le seul pays du fournisseur', async () => {
    const sheet = await local.read(actor('CG'), product.id);
    expect(sheet.offers).toEqual([expect.objectContaining({ quantity_available: 6, proof_ref: 'Reçu 12', status: 'APPROVED' })]);
    await expect(local.read(actor('CM'), product.id)).rejects.toMatchObject({status:404,code:'CATALOG_PRODUCT_NOT_FOUND'});
    const body = { relais_id: id.relaisCG, pieces: [{ offer_id: sheet.offers[0].id, quantity: 6 }] };
    body.pieces[0].quantity = 5;
    expect(await local.receive(actor('CG'), product.id, body, `k${tag}`)).toMatchObject({ quantity: 5, exposed: true, receipts: [{ announced: 6, counted: 5, replayed: false }] });
    expect(await local.receive(actor('CG'), product.id, body, `k${tag}`)).toMatchObject({ quantity: 5, receipts: [{ replayed: true }] });
    expect(await one("SELECT payload_after->>'supplier_name' AS supplier, payload_after->>'proof_ref' AS proof, payload_after->>'note' AS note FROM market_delegation_audit WHERE action = 'LOCAL_STOCK_RECEIPT' AND payload_after->>'product_id' = $1", [product.id])).toEqual({ supplier: `Marché ${tag}`, proof: 'Reçu 12', note: 'Annoncé 6, compté 5' });
    await expect(local.receive(actor('CM'), product.id, { ...body, relais_id: id.relaisCM }, 'x')).rejects.toMatchObject({ status:404,code:'CATALOG_PRODUCT_NOT_FOUND' });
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
