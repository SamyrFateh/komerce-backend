'use strict';

/** @test-kind unit @test-runner jest @test-requires none */

const exposureService = require('../../services/catalog-market-exposure-service');

function executor() {
  return { query: jest.fn() };
}

describe('catalog-market-exposure-service (catalog write boundary)', () => {
  test('getExposure renvoie DISABLED (fail-closed) si aucune ligne n’existe', async () => {
    const db = executor();
    db.query.mockResolvedValueOnce({ rows: [] });
    const exposure = await exposureService.getExposure('p1', 'mkt-cm', db);
    expect(exposure).toBe('DISABLED');
  });

  test('getExposure renvoie la valeur stockée si une ligne existe', async () => {
    const db = executor();
    db.query.mockResolvedValueOnce({ rows: [{ commercial_exposure: 'ENABLED' }] });
    const exposure = await exposureService.getExposure('p1', 'mkt-cm', db);
    expect(exposure).toBe('ENABLED');
  });

  test('setExposure refuse une valeur hors ENABLED/DISABLED', async () => {
    const db = executor();
    await expect(exposureService.setExposure('p1', 'mkt-cm', 'MAYBE', 'u1', db))
      .rejects.toThrow(/exposition invalide/);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('setExposure refuse un produit introuvable, avant toute écriture', async () => {
    const db = executor();
    db.query.mockResolvedValueOnce({ rows: [] }); // productExists -> false
    await expect(exposureService.setExposure('ghost', 'mkt-cm', 'ENABLED', 'u1', db))
      .rejects.toThrow(/produit introuvable/i);
    expect(db.query).toHaveBeenCalledTimes(1); // uniquement le SELECT d'existence
  });

  test('setExposure fait un upsert (INSERT ... ON CONFLICT), jamais deux lignes pour la même paire', async () => {
    const db = executor();
    db.query.mockResolvedValueOnce({ rows: [{ id: 'p1' }] }); // productExists -> true
    db.query.mockImplementationOnce(async (sql, params) => {
      expect(sql).toMatch(/INSERT INTO product_market_exposure/);
      expect(sql).toMatch(/ON CONFLICT \(product_id, market_id\)/);
      expect(params).toEqual(['p1', 'mkt-cm', 'ENABLED', 'u1']);
      return { rows: [{ id: 'e1', product_id: 'p1', market_id: 'mkt-cm', commercial_exposure: 'ENABLED' }] };
    });
    const result = await exposureService.setExposure('p1', 'mkt-cm', 'ENABLED', 'u1', db);
    expect(result.commercial_exposure).toBe('ENABLED');
  });

  test('listExposureForMarket projette tous les produits actifs, y compris sans décision explicite', async () => {
    const db = executor();
    db.query.mockResolvedValueOnce({
      rows: [
        { product_id: 'p1', commercial_exposure: 'ENABLED', decision_recorded: true, product_name: 'Samsung A16' },
        { product_id: 'p2', commercial_exposure: 'DISABLED', decision_recorded: false, product_name: 'Bouilloire' },
      ],
    });
    const rows = await exposureService.listExposureForMarket('mkt-cm', db);
    expect(rows).toHaveLength(2);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(/FROM products p/i);
    expect(sql).toMatch(/LEFT JOIN product_market_exposure pme/i);
    expect(sql).toMatch(/pme\.market_id = \$1/);
    expect(sql).toMatch(/WHERE p\.is_active = TRUE/i);
    expect(sql).toMatch(/COALESCE\(pme\.commercial_exposure, 'DISABLED'\)/i);
    expect(sql).toMatch(/pme\.product_id IS NOT NULL\) AS decision_recorded/i);
    expect(sql).toMatch(/catalog_product_sale_holds h WHERE h.product_id=p.id AND h.released_at IS NULL\) AS quality_frozen/i);
    expect(params).toEqual(['mkt-cm']);
  });

  test('listReviewCandidatesForMarket ne montre que les candidats déjà publiables et sans décision marché', async () => {
    const db = executor();
    db.query.mockResolvedValueOnce({
      rows: [
        {
          id: 'p-ready',
          product_ref: 'KPR-READY',
          name: 'Chemise Oxford homme',
          description: 'Chemise en coton à manches longues pour un usage quotidien.',
          category: 'Mode',
          subcategory: 'Chemises',
          price_kmf: 14900,
          stock: 12,
          content_source: 'manual',
          source_locale: 'en',
          lifecycle_status: 'candidate',
          is_active: false,
          is_available: false,
          active_media: 3,
        },
        {
          id: 'p-blocked',
          product_ref: 'KPR-BLOCKED',
          name: 'Produit sans prix',
          description: 'Description suffisamment longue mais prix absent.',
          category: 'Maison',
          price_kmf: 0,
          stock: 2,
          content_source: 'manual',
          source_locale: 'en',
          lifecycle_status: 'candidate',
          is_active: false,
          is_available: false,
          active_media: 1,
        },
      ],
    });

    const result = await exposureService.listReviewCandidatesForMarket('mkt-cm', db, { limit: 100 });
    expect(result.total).toBe(1);
    expect(result.items).toEqual([
      expect.objectContaining({
        product_id: 'p-ready',
        product_ref: 'KPR-READY',
        product_name: 'Chemise Oxford homme',
        media_count: 3,
      }),
    ]);

    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(/p\.content_source = 'manual'/);
    expect(sql).toMatch(/p\.needs_review = FALSE/);
    expect(sql).toMatch(/pme\.product_id IS NULL/);
    expect(params).toEqual(['mkt-cm']);
  });

  test('le marché voit un brouillon sourcé sans prix global lorsque le contenu est déjà validé', async () => {
    const db = executor();
    db.query.mockResolvedValueOnce({ rows: [
      {
        id:'p-sourced', product_ref:'KPR-000123', name:'Chargeur USB-C',
        description:'Chargeur de voyage compact adapté aux appareils récents.',
        category:'Tech', price_kmf:null, stock:5, is_active:false,
        is_available:false, lifecycle_status:'candidate',
        content_source:'manual', source_locale:'fr', needs_review:false,
        has_sourcing_candidate:true, active_media:1,
      },
      {
        id:'p-unsourced', product_ref:'KPR-000124', name:'Chargeur non sourcé',
        description:'Chargeur de voyage compact adapté aux appareils récents.',
        category:'Tech', price_kmf:null, stock:5, is_active:false,
        is_available:false, lifecycle_status:'candidate',
        content_source:'manual', source_locale:'fr', needs_review:false,
        has_sourcing_candidate:false, active_media:1,
      },
    ]});
    const result = await exposureService.listReviewCandidatesForMarket('mkt-km',db);
    expect(result.total).toBe(1);
    expect(result.items[0].product_ref).toBe('KPR-000123');
    const sql = db.query.mock.calls[0][0];
    expect(sql).toMatch(/EXISTS\s*\(\s*SELECT 1 FROM sourcing_candidates sc/);
  });

  test('le module n’écrit jamais dans products — le catalogue reste unique et intact', () => {
    const fs = require('fs');
    const path = require('path');
    const source = fs.readFileSync(path.join(__dirname, '..', '..', 'services', 'catalog-market-exposure-service.js'), 'utf8');
    expect(source).not.toMatch(/UPDATE products/i);
    expect(source).not.toMatch(/INSERT INTO products/i);
    expect(source).not.toMatch(/DELETE FROM products/i);
  });
});

describe('isProductExposedForMarketCode', () => {
  test('renvoie true quand une ligne ENABLED existe pour ce code marché', async () => {
    const db = executor();
    db.query.mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
    const exposed = await exposureService.isProductExposedForMarketCode('p1', 'CM', db);
    expect(exposed).toBe(true);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(/JOIN markets m ON m\.id = pme\.market_id/);
    expect(sql).toMatch(/m\.code = \$2/);
    expect(sql).toMatch(/commercial_exposure = 'ENABLED'/);
    expect(params).toEqual(['p1', 'CM']);
  });

  test('renvoie false — fail-closed — en l’absence de ligne (nouveau produit ou nouveau marché)', async () => {
    const db = executor();
    db.query.mockResolvedValueOnce({ rows: [] });
    const exposed = await exposureService.isProductExposedForMarketCode('p1', 'CG', db);
    expect(exposed).toBe(false);
  });
});

test('recherche et pagination n’avancent que sur les candidats publiables du marché', async () => {
 const db=executor();
 const ready={name:'Chemise Oxford homme',description:'Chemise en coton à manches longues pour un usage quotidien.',
  category:'Mode',subcategory:'Chemises',price_kmf:14900,stock:12,content_source:'manual',
  source_locale:'en',lifecycle_status:'candidate',is_active:false,is_available:false,active_media:3};
 db.query.mockResolvedValueOnce({rows:[
  {...ready,id:'one',product_ref:'KPR-ONE'},
  {...ready,id:'blocked',product_ref:'KPR-BLOCKED',price_kmf:0},
  {...ready,id:'two',product_ref:'KPR-TWO'},
  {...ready,id:'other',product_ref:'KPR-OTHER',name:'Pantalon coton'},
 ]});
 const result=await exposureService.listReviewCandidatesForMarket('mkt-km',db,{limit:1,offset:1,search:' OXFORD ',includeBaseline:true});
 expect(result.pagination).toEqual({offset:1,limit:1,total:2,has_more:false});
 expect(result.items.map(row=>row.product_id)).toEqual(['two']);
 expect(result.baseline.total).toBe(3);
 expect(result.baseline.items.map(row=>row.product_id)).toEqual(['one']);
 expect(db.query).toHaveBeenCalledTimes(1);
 expect(db.query.mock.calls[0][1]).toEqual(['mkt-km']);
});

test('la population interne de prix inclut les entrants au-delà de la page et exclut les produits bloqués',async()=>{
 const db=executor();
 const ready={name:'Chemise Oxford homme',description:'Chemise en coton à manches longues pour un usage quotidien.',
  category:'Mode',subcategory:'Chemises',price_kmf:14900,stock:12,content_source:'manual',
  source_locale:'en',lifecycle_status:'candidate',is_active:false,is_available:false,active_media:3};
 db.query.mockResolvedValueOnce({rows:[...Array.from({length:101},(_,i)=>({...ready,id:'p'+i,product_ref:'KPR-'+i})),
  {...ready,id:'blocked',product_ref:'KPR-BLOCKED',price_kmf:0}]});
 const result=await exposureService.listReviewCandidatesForMarket('mkt-km',db,{limit:100,search:'KPR-100',includePricingPopulation:true});
 expect(result.items.map(row=>row.product_id)).toEqual(['p100']);
 expect(result.pricingPopulation.total).toBe(101);
 expect(result.pricingPopulation.items).toHaveLength(101);
 expect(result.pricingPopulation.items[100].product_id).toBe('p100');
 expect(result.pricingPopulation.items.some(row=>row.product_id==='blocked')).toBe(false);
 expect(db.query).toHaveBeenCalledTimes(1);
});
