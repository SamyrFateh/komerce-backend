'use strict';

/** @test-kind unit @test-runner jest @test-requires none */

const mockBuildCorridor = jest.fn();
const mockShape = jest.fn();

jest.mock('../../services/pricing-market-corridor', () => ({
  buildMarketCorridorForProduct: (...args) => mockBuildCorridor(...args),
}));
jest.mock('../../services/market-local-price-resolution-service', () => ({
  assertProductPriceShapeCompatible: (...args) => mockShape(...args),
}));

jest.mock('../../utils/currency', () => ({
  projectAmount: jest.fn(),
}));

const projection = require('../../services/market-ready-to-sell-projection');

function executor(priceRows, productRows) {
  return {
    query: jest.fn(async sql => {
      if (String(sql).includes('FROM product_market_price_drafts')) return { rows: priceRows };
      if (String(sql).includes('FROM products')) return { rows: productRows };
      throw new Error('unexpected SQL: ' + sql);
    }),
  };
}

function corridorFor(ref, active = false) {
  return {
    product: { product_ref: ref },
    selected: { source: active ? 'LOCAL_ACTIVE' : 'GLOBAL_BASE', local_amount: active ? 19000 : null },
    candidate: null,
    corridor: {
      local: {
        status: 'READY',
        confidence: 'high',
        sample_count: 8,
        low: { observed_amount: 16000 },
        target: { observed_amount: 18000 },
        high: { observed_amount: 21000 },
        viability: { status: 'VIABLE', label: 'Viable' },
      },
    },
  };
}

describe('market-ready-to-sell-projection', () => {
  beforeEach(() => {
    mockBuildCorridor.mockReset();
    mockShape.mockReset().mockResolvedValue(true);
  });

  test('assemble candidat prêt, publié sans décision et exposition sans prix', async () => {
    const db = executor(
      [
        { product_id: 'p2', amount: 19000, currency: 'KMF', status: 'LOCAL_ACTIVE' },
        { product_id: 'p3', amount: 17500, currency: 'KMF', status: 'DRAFT_PENDING_GATE' },
      ],
      [
        { id: 'p1', product_ref: 'KPR-1', name: 'Candidat', category: 'phones', price_kmf: 18000, cost_kmf: 9000, is_active: false },
        { id: 'p2', product_ref: 'KPR-2', name: 'Publié', category: 'phones', price_kmf: 18000, cost_kmf: 9000, is_active: true },
        { id: 'p3', product_ref: 'KPR-3', name: 'Prix inachevé', category: 'phones', price_kmf: 18000, cost_kmf: 9000, is_active: true },
      ]
    );
    mockBuildCorridor
      .mockResolvedValueOnce(corridorFor('KPR-1'))
      .mockResolvedValueOnce(corridorFor('KPR-2', true))
      .mockResolvedValueOnce(corridorFor('KPR-3'));

    const result = await projection.buildReadyToSell({
      executor: db,
      market: { id: 'mkt-km', code: 'KM', name: 'Comores', currency: 'KMF' },
      capabilities: ['catalog.expose', 'pricing.decide', 'pricing.activate'],
      reviewQueue: { items: [{ product_id: 'p1', product_ref: 'KPR-1' }] },
      exposure: [
        { product_id: 'p2', product_ref: 'KPR-2', decision_recorded: false, commercial_exposure: 'DISABLED' },
        { product_id: 'p3', product_ref: 'KPR-3', decision_recorded: true, commercial_exposure: 'ENABLED' },
      ],
    });

    expect(result.items).toHaveLength(3);
    expect(result.items[0]).toMatchObject({
      product_ref: 'KPR-1',
      catalog_state: 'candidate',
      proposed_price: { amount: 18000, source: 'MARKET_TARGET' },
      bulk_eligible: true,
    });
    expect(result.items[1]).toMatchObject({
      product_ref: 'KPR-2',
      local_price_active: true,
      decision_state: { key: 'READY' },
      bulk_eligible: true,
    });
    expect(result.items[2]).toMatchObject({
      product_ref: 'KPR-3',
      proposed_price: { amount: 17500, source: 'EXISTING_LOCAL_DECISION' },
      bulk_eligible: false,
    });
    expect(result.summary).toEqual({ total: 3, ready: 3, review: 0, blocked: 0, bulk_eligible: 2 });
  });

  test('un produit publié mais volontairement masqué reste dans la liste et peut être republié', async () => {
    const db = executor(
      [{ product_id: 'p4', amount: 28000, currency: 'KMF', status: 'LOCAL_ACTIVE' }],
      [{ id: 'p4', product_ref: 'KPR-4', name: 'Masqué', category: 'audio', price_kmf: 18000, cost_kmf: 9000, is_active: true }]
    );
    mockBuildCorridor.mockResolvedValueOnce(corridorFor('KPR-4', true));

    const result = await projection.buildReadyToSell({
      executor: db,
      market: { id: 'mkt-km', code: 'KM', name: 'Comores', currency: 'KMF' },
      capabilities: ['catalog.expose', 'pricing.decide', 'pricing.activate'],
      reviewQueue: { items: [] },
      exposure: [
        { product_id: 'p4', product_ref: 'KPR-4', product_name: 'Masqué',
          decision_recorded: true, commercial_exposure: 'DISABLED' },
      ],
    });

    expect(result.pagination.total).toBe(1);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      product_ref: 'KPR-4', local_price_active: true,
      exposure_enabled: false, proposed_price: { amount: 28000, source: 'LOCAL_ACTIVE' },
    });
  });

  test('un viewer voit la file mais ne peut pas approuver', async () => {
    const db = executor([], [
      { id: 'p1', product_ref: 'KPR-1', name: 'Candidat', category: 'phones', price_kmf: 18000, cost_kmf: 9000, is_active: false },
    ]);
    mockBuildCorridor.mockResolvedValueOnce(corridorFor('KPR-1'));

    const result = await projection.buildReadyToSell({
      executor: db,
      market: { id: 'mkt-km', code: 'KM', name: 'Comores', currency: 'KMF' },
      capabilities: ['catalog.read', 'pricing.read'],
      reviewQueue: { items: [{ product_id: 'p1', product_ref: 'KPR-1' }] },
      exposure: [],
    });

    expect(result.items[0].can_approve).toBe(false);
    expect(result.items[0].bulk_eligible).toBe(false);
  });

  test('la projection reste strictement read-only', () => {
    const fs = require('fs');
    const path = require('path');
    const source = fs.readFileSync(path.join(__dirname, '..', '..', 'services', 'market-ready-to-sell-projection.js'), 'utf8');
    expect(source).not.toMatch(/\b(?:INSERT|UPDATE|DELETE)\b\s+(?:INTO|FROM|products|product_)/i);
  });
  test('XAF sans observations : repère économique via FX, jamais prix concurrent ni bulk', async () => {
    const { projectAmount } = require('../../utils/currency');
    const db = executor([], [
      { id: 'p-xaf', product_ref: 'KPR-CM', name: 'Exemple', category: 'Maison',
        cost_kmf: 7000, price_kmf: null, is_active: true },
    ]);
    mockBuildCorridor.mockResolvedValueOnce({
      selected: { economics: {
        variable_cost_complete_kmf: 8000, minimum_safe_price_kmf: 9000,
        coverage_reference_price_kmf: 12000, strategy_risk: 'covered',
      } },
      corridor: { local: { status: 'LOCAL_EVIDENCE_MISSING', sample_count: 0,
        target: null, viability: { status: 'MARKET_EVIDENCE_INSUFFICIENT' } } },
    });
    projectAmount.mockResolvedValue(15000);
    const result = await projection.buildReadyToSell({
      executor: db,
      market: { id: 'mkt-cm', code: 'CM', currency: 'XAF' },
      capabilities: ['catalog.expose', 'pricing.decide', 'pricing.activate'],
      exposure: [{ product_id: 'p-xaf', product_ref: 'KPR-CM', decision_recorded: false,
        commercial_exposure: 'DISABLED' }],
    });
    expect(result.items[0]).toMatchObject({
      proposed_price: { amount: 15000, currency: 'XAF', source: 'ECONOMIC_REFERENCE_TO_CONFIRM' },
      corridor: { status: 'LOCAL_EVIDENCE_MISSING', sample_count: 0, target: null },
      local_price_active: false, bulk_eligible: false, can_approve: true,
      decision_state: { key: 'REVIEW' },
    });
    expect(projectAmount).toHaveBeenCalledWith(12000, 'KMF', 'XAF');
  });

  test('coût incomplet/dangereux ne fabrique jamais de prix de référence', () => {
    expect(projection.costReferenceKmf({ coverage_reference_price_kmf: 12000 })).toBeNull();
    expect(projection.costReferenceKmf({ variable_cost_complete_kmf: 15000, coverage_reference_price_kmf: 12000 })).toBeNull();
    expect(projection.costReferenceKmf({ variable_cost_complete_kmf: 10000, coverage_reference_price_kmf: 12000,
      minimum_safe_price_kmf: 13000 })).toBeNull();
    expect(projection.costReferenceKmf({ variable_cost_complete_kmf: 10000, coverage_reference_price_kmf: 12000,
      minimum_safe_price_kmf: 11000 })).toBe(12000);
    expect(projection.costReferenceKmf({ variable_cost_complete_kmf: 10000, coverage_reference_price_kmf: 12000,
      strategy_risk: 'destructive' })).toBeNull();
  });

});

test('la lecture des prix ne charge les décisions que pour la page sélectionnée',async()=>{
 mockBuildCorridor.mockResolvedValue(corridorFor('KPR-100'));
 mockShape.mockResolvedValue(true);
 const db=executor([], [{id:'p100',product_ref:'KPR-100',name:'Chemise'}]);
 const result=await projection.buildReadyToSell({
  executor:db,market:{id:'mkt-km',code:'KM',currency:'KMF'},
  reviewQueue:{items:Array.from({length:101},(_,i)=>({product_id:'p'+i,product_ref:'KPR-'+i}))},
  offset:100,limit:100,
 });
 expect(result.pagination).toMatchObject({offset:100,total:101,has_more:false});
 expect(result.items.map(row=>row.product_id)).toEqual(['p100']);
 const priceCall=db.query.mock.calls.find(([sql])=>sql.includes('FROM product_market_price_drafts'));
 expect(priceCall[1]).toEqual(['mkt-km',['p100']]);
});

  test('liste des produits décidés : en vente d’abord, retirés ensuite, jamais un produit sans décision', async () => {
    const product = id => ({ id, product_ref: id.toUpperCase(), name: id, category: 'phones', price_kmf: 18000, cost_kmf: 9000, is_active: true });
    const db = executor([{ product_id: 'p1', amount: 19000, currency: 'KMF', status: 'LOCAL_ACTIVE' }], ['p1', 'p2', 'p3'].map(product));
    mockBuildCorridor.mockImplementation(async () => corridorFor('P', true));
    const row = (id, extra) => ({ product_id: id, product_name: id, product_ref: id.toUpperCase(), ...extra });
    const out = await projection.buildReadyToSell({
      executor: db, market: { id: 'mkt-km', code: 'KM', currency: 'KMF' }, decidedOnly: true,
      exposure: [
        row('p2', { decision_recorded: true, commercial_exposure: 'DISABLED' }),
        row('p3', { decision_recorded: false, commercial_exposure: 'DISABLED' }),
        row('p1', { decision_recorded: true, commercial_exposure: 'ENABLED' }),
      ],
    });
    expect(out.items.map(i => [i.product_id, i.exposure_enabled])).toEqual([['p1', true], ['p2', false]]);
    expect(out.pagination.total).toBe(2);
  });
