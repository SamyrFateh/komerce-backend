'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const svc = require('../../services/sourcing-human-supplier-qualification');
const { checkQualifiedCheckout } = require('../../services/checkout-qualified-supplier-guard');

const SUP = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const ACTOR = { id: '33333333-3333-4333-8333-333333333333', role: 'sourcing' };
const input = { supplier_id: SUP, product_ref: 'PRD-1', sku: 'SKU-1', supplier_price: '12.5', currency: 'eur', stock_available: '40', note: 'devis' };
const proof = { sha256: 'a'.repeat(64), url: 'https://ik.example/p.png', file_id: 'f1' };
const unitRow = { product_id: 'p1', product_ref: 'PRD-1', name: 'Produit', sku_id: 's1', sku: 'SKU-1', supplier_sku: 'SKU-1', variant_combo: null, supplier_unit_ref: null, supplier_order_identity: null };

function harness({ platform = 'whatsapp', unit = unitRow, mapping = { status: 'RESOLVED', mapping: { supplier_id: SUP } }, resolved, lastSha = null, obs, prior = null } = {}) {
  const calls = { import: [], link: [], apply: [], tx: [] };
  const client = { query: jest.fn(async (sql) => { calls.tx.push(String(sql).trim().split(/\s/)[0]); return { rows: [] }; }), release: jest.fn() };
  const q = jest.fn(async (sql) => {
    if (/FROM suppliers/.test(sql)) return { rows: [{ id: SUP, name: 'Fourn Humain', platform, system_key: null }] };
    if (/FROM products p JOIN product_skus/.test(sql)) return { rows: unit ? [unit] : [] };
    if (/SELECT supplier_product_id, normalized_source_contract/.test(sql)) return { rows: prior ? [prior] : [] };
    if (/sourcing_candidate_events/.test(sql)) return { rows: lastSha ? [{ sha: lastSha }] : [] };
    return { rows: [] };
  });
  const deps = {
    db: { query: q, getClient: async () => client },
    resolveSource: async () => mapping,
    importCatalog: jest.fn(async (body, actor, dispatch) => {
      const { products, principal_ref } = await dispatch(body);
      calls.import.push({ body, actor, product: products[0], principal_ref });
      return { status: 200, body: { import_id: 'imp1', accepted: 1, shadow_ingestion: { status: 'recorded' } } };
    }),
    link: jest.fn(async (_c, a) => { calls.link.push(a); return { candidate_id: 'c1' }; }),
    applyIdentity: jest.fn(async (_c, a) => { calls.apply.push(a); }),
    resolveUnit: jest.fn(async () => resolved || ({ status: 'RESOLVED', canonical_unit_id: 'cu1', supplier_unit_ref: calls.import[0]?.product.sellable_units[0].supplier_unit_ref, supplier_order_identity: calls.import[0]?.product.sellable_units[0].supplier_order_identity })),
    loadObservation: jest.fn(async () => obs || ({ observation_id: 'ob1', normalized: { purchase_price: 12.5, currency: 'EUR', stock_available: 40 } })),
  };
  return { deps, calls, client };
}

test('qualification : capture complète, observation unit avec identité humaine, liaison, audit', async () => {
  const h = harness();
  const out = await svc.qualifyHumanSupplierUnit(input, proof, ACTOR, h.deps);
  const unit = h.calls.import[0].product.sellable_units[0];
  expect(out).toMatchObject({ status: 'QUALIFIED', idempotent: false, canonical_unit_id: 'cu1', observation_id: 'ob1', currency: 'EUR' });
  expect(unit.supplier_order_identity).toEqual({ provider: 'whatsapp', version: 1, payload: { supplier_id: SUP, supplier_unit_ref: unit.supplier_unit_ref } });
  expect(h.calls.import[0].principal_ref).toBe(`human-supplier:${SUP}`);
  expect(h.calls.import[0].body).toMatchObject({ source_type: 'manual', supplier_id: SUP });
  expect(h.calls.link[0].audit).toMatchObject({ proof_sha256: proof.sha256, supplier_id: SUP, note: 'devis' });
  expect(h.calls.link[0].actorId).toBe(ACTOR.id);
  expect(h.calls.apply[0].identity).toEqual(unit.supplier_order_identity);
  expect(h.calls.tx).toEqual(['BEGIN', 'COMMIT']);
});

test('relecture serveur non résolue : ROLLBACK, aucun succès', async () => {
  const h = harness({ resolved: { status: 'NO_UNIT' } });
  await expect(svc.qualifyHumanSupplierUnit(input, proof, ACTOR, h.deps)).rejects.toMatchObject({ code: 'HUMAN_QUALIFICATION_NOT_RESOLVED' });
  expect(h.calls.tx).toEqual(['BEGIN', 'ROLLBACK']);
});

test('idempotence : même preuve et mêmes faits = aucun nouvel import', async () => {
  const first = harness();
  await svc.qualifyHumanSupplierUnit(input, proof, ACTOR, first.deps);
  const id = first.calls.import[0].product.sellable_units[0];
  const second = harness({ lastSha: proof.sha256, unit: { ...unitRow, supplier_unit_ref: id.supplier_unit_ref, supplier_order_identity: id.supplier_order_identity },
    resolved: { status: 'RESOLVED', canonical_unit_id: 'cu1', supplier_unit_ref: id.supplier_unit_ref, supplier_order_identity: id.supplier_order_identity } });
  const out = await svc.qualifyHumanSupplierUnit(input, proof, ACTOR, second.deps);
  expect(out).toMatchObject({ status: 'ALREADY_QUALIFIED', idempotent: true });
  expect(second.deps.importCatalog).not.toHaveBeenCalled();
  expect(second.calls.link).toHaveLength(0);
});

test('refus : preuve absente, acteur absent, fournisseur API, mapping absent, identité en conflit', async () => {
  await expect(svc.qualifyHumanSupplierUnit(input, null, ACTOR, harness().deps)).rejects.toMatchObject({ code: 'HUMAN_QUALIFICATION_PROOF_REQUIRED' });
  await expect(svc.qualifyHumanSupplierUnit(input, { ...proof, sha256: 'x' }, ACTOR, harness().deps)).rejects.toMatchObject({ code: 'HUMAN_QUALIFICATION_PROOF_REQUIRED' });
  await expect(svc.qualifyHumanSupplierUnit(input, proof, { id: 'x' }, harness().deps)).rejects.toMatchObject({ code: 'HUMAN_QUALIFICATION_ACTOR_REQUIRED', status: 403 });
  await expect(svc.qualifyHumanSupplierUnit(input, proof, ACTOR, harness({ platform: 'cj' }).deps)).rejects.toMatchObject({ code: 'HUMAN_QUALIFICATION_SUPPLIER_NOT_HUMAN' });
  await expect(svc.qualifyHumanSupplierUnit(input, proof, ACTOR, harness({ mapping: { status: 'UNRESOLVED' } }).deps)).rejects.toMatchObject({ code: 'HUMAN_QUALIFICATION_SUPPLIER_MAPPING_REQUIRED' });
  const foreign = { ...unitRow, supplier_unit_ref: 'x', supplier_order_identity: { provider: 'whatsapp', version: 1, payload: { supplier_id: OTHER, supplier_unit_ref: 'x' } } };
  const h = harness({ unit: foreign });
  await expect(svc.qualifyHumanSupplierUnit(input, proof, ACTOR, h.deps)).rejects.toMatchObject({ code: 'HUMAN_QUALIFICATION_IDENTITY_CONFLICT' });
  expect(h.deps.importCatalog).not.toHaveBeenCalled();
});

test('validation : prix, devise, stock', () => {
  expect(() => svc.validateInput({ ...input, supplier_price: 0 })).toThrow('HUMAN_QUALIFICATION_PRICE_INVALID');
  expect(() => svc.validateInput({ ...input, currency: 'XOF' })).toThrow('HUMAN_QUALIFICATION_CURRENCY_INVALID');
  expect(() => svc.validateInput({ ...input, stock_available: -1 })).toThrow('HUMAN_QUALIFICATION_STOCK_INVALID');
});

describe('garde de commande (checkout qualifié)', () => {
  const identity = { provider: 'whatsapp', version: 1, payload: { supplier_id: SUP, supplier_unit_ref: 'human-x' } };
  const item = { product_id: 'p1', _resolved_sku_id: 's1', _fulfillment_source: 'IMPORT', quantity: 1 };
  const clientFor = (skuIdentity) => ({ query: jest.fn(async () => ({ rows: [{ product_id: 'p1', procurement_supplier_id: SUP, assigned_platform: 'whatsapp', sku_id: 's1', supplier_sku: 'SKU-1', supplier_unit_ref: skuIdentity ? 'human-x' : null, supplier_order_identity: skuIdentity }] })) });
  const ok = { status: 'RESOLVED', mapping: { supplier_id: SUP } };
  const ready = (id) => ({ ready: true, supplier_unit_ref: 'human-x', identity: id, canonical_unit_id: 'cu1', money: { unit_price: 12.5, currency: 'EUR' } });

  test('produit qualifié : la garde passe', async () => {
    const out = await checkQualifiedCheckout({ client: clientFor(identity), items: [item], resolve: async () => ok, evaluate: async () => ready(identity), readContinuity: async () => ({ sellable: true }) });
    expect(out).toEqual({ ok: true });
  });
  test('sans qualification : MANUAL_SUPPLIER_IDENTITY_REQUIRED', async () => {
    const out = await checkQualifiedCheckout({ client: clientFor(null), items: [item], resolve: async () => ok, evaluate: async () => ready(identity), readContinuity: async () => ({ sellable: true }) });
    expect(out.body.reason).toBe('MANUAL_SUPPLIER_IDENTITY_REQUIRED');
  });
  test('identité incohérente (autre unité / autre fournisseur) : refus', async () => {
    const other = { ...identity, payload: { supplier_id: OTHER, supplier_unit_ref: 'human-x' } };
    const out = await checkQualifiedCheckout({ client: clientFor(identity), items: [item], resolve: async () => ok, evaluate: async () => ready(other), readContinuity: async () => ({ sellable: true }) });
    expect(out.ok).toBe(false);
    expect(out.body.reason).toBe('MANUAL_UNIT_IDENTITY_CHANGED');
  });
});

test('offre déjà constituée (import + promotion) : référence produit, unité, catégorie et médias conservés', async () => {
  const media = [{ supplier_media_id: 'img1', url: 'https://ik.example/i.png', option_values: {}, role: 'PRODUCT' }];
  const prior = { supplier_product_id: 'sp-1', contract: { supplier_product_id: 'sp-1', product_name: 'Demo bag', supplier_category: 'Travel bags', description: 'd', image_url: 'https://ik.example/i.png', media } };
  const h = harness({ prior, unit: { ...unitRow, supplier_unit_ref: 'u-ref-1' } });
  await svc.qualifyHumanSupplierUnit(input, proof, ACTOR, h.deps);
  const p = h.calls.import[0].product;
  expect(p).toMatchObject({ supplier_product_id: 'sp-1', product_name: 'Demo bag', supplier_category: 'Travel bags', media });
  expect(p.sellable_units[0].supplier_unit_ref).toBe('u-ref-1');
  expect(p.sellable_units[0].supplier_order_identity.payload.supplier_unit_ref).toBe('u-ref-1');
  expect(h.calls.link[0].supplierProductId).toBe('sp-1');
});
