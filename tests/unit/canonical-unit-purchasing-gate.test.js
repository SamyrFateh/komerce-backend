'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const { prepareCanonicalUnitPurchase, evaluateCanonicalProcurementReadiness, readCanonicalUnitLocalSnapshot } = require('../../services/suppliers/canonical-unit-purchasing-gate');

const soi = (provider, payload) => ({ provider, version: 1, payload });
const resolved = (identity, state = {}) => ({
  status: 'RESOLVED', canonical_unit_id: 'u1', supplier_unit_ref: state.ref || 'UNIT1',
  supplier_order_identity: identity, legacy_sku: { id: 'sku1', product_id: 'p1', supplier_sku: 'SKU' },
  canonical_unit: { canonical_unit_id: 'u1', current_state: { stock_available: 5, purchase_price: 10, currency: 'USD', is_active: true, ...state } },
});
function adapter(provider) {
  return { provider, evaluate: jest.fn(async ({ identity }) => ({ ready: true, status: 'FULFILLMENT_READY', evidence: { identity }, reason: null })),
    buildOrderPayload: jest.fn(async ({ items: [{ identity }] }) => ({ provider: identity.provider, native: identity.payload })) };
}

test.each([
  ['aliexpress', { sku_id: 'AE1', sku_attr: '14:10' }],
  ['cj', { pid: 'P1', vid: 'V1', variant_sku: 'CJ-SKU' }],
])('%s garde le payload natif opaque dans son adapter', async (provider, payload) => {
  const a = adapter(provider);
  const out = await prepareCanonicalUnitPurchase({ productSkuId: 'sku1', adapters: { [provider]: a }, resolveFn: async () => resolved(soi(provider, payload)) });
  expect(out).toMatchObject({ status: 'HARD_STOP', provider, place_order_invoked: false, payload: { provider, native: payload } });
  expect(a.buildOrderPayload).toHaveBeenCalledTimes(1);
});

test.each([
  ['NO_UNIT'], ['AMBIGUOUS_PRODUCT'], ['AMBIGUOUS_UNIT'], ['NO_SUPPLIER_IDENTITY'], ['INACTIVE_UNIT'],
])('%s bloque avant adapter', async (status) => {
  const a = adapter('cj');
  const out = await prepareCanonicalUnitPurchase({ productSkuId: 'sku1', adapters: { cj: a }, resolveFn: async () => ({ status }) });
  expect(out.status).toBe('BLOCKED_SUPPLIER_IDENTITY');
  expect(a.evaluate).not.toHaveBeenCalled();
});

test('adapter absent, stock zéro, stock inconnu et prix absent bloquent', async () => {
  expect((await prepareCanonicalUnitPurchase({ productSkuId: 'sku1', resolveFn: async () => resolved(soi('cj', { vid: 'V1' })) })).status).toBe('BLOCKED_SUPPLIER_IDENTITY');
  expect((await prepareCanonicalUnitPurchase({ productSkuId: 'sku1', adapters: { cj: adapter('cj') }, resolveFn: async () => resolved(soi('cj', { vid: 'V1' }), { stock_available: 0 }) })).reason).toBe('OUT_OF_STOCK');
  expect((await prepareCanonicalUnitPurchase({ productSkuId: 'sku1', adapters: { cj: adapter('cj') }, resolveFn: async () => resolved(soi('cj', { vid: 'V1' }), { stock_available: null }) })).reason).toBe('STOCK_UNAVAILABLE');
  expect((await prepareCanonicalUnitPurchase({ productSkuId: 'sku1', adapters: { cj: adapter('cj') }, resolveFn: async () => resolved(soi('cj', { vid: 'V1' }), { purchase_price: null }) })).reason).toBe('PRICE_UNAVAILABLE');
});

test('quantité invalide bloque avant résolution', async () => {
  const resolveFn = jest.fn();
  const out = await prepareCanonicalUnitPurchase({ productSkuId: 'sku1', quantity: 0, resolveFn });
  expect(out).toMatchObject({ status: 'BLOCKED_SUPPLIER_IDENTITY', reason: 'INVALID_QUANTITY', place_order_invoked: false });
  expect(resolveFn).not.toHaveBeenCalled();
});

test('exception resolver, preflight et build payload restent fail-closed', async () => {
  const resolverFailure = await prepareCanonicalUnitPurchase({
    productSkuId: 'sku1',
    resolveFn: async () => { throw new Error('db unavailable'); },
  });
  expect(resolverFailure.reason).toBe('CANONICAL_RESOLUTION_UNAVAILABLE');

  const preflightAdapter = adapter('cj');
  preflightAdapter.evaluate.mockImplementation(async () => { throw new Error('provider down'); });
  const preflightFailure = await prepareCanonicalUnitPurchase({
    productSkuId: 'sku1', adapters: { cj: preflightAdapter },
    resolveFn: async () => resolved(soi('cj', { vid: 'V1' })),
  });
  expect(preflightFailure).toMatchObject({ status: 'BLOCKED_SUPPLIER_IDENTITY', reason: 'PREFLIGHT_ERROR', place_order_invoked: false });

  const payloadAdapter = adapter('cj');
  payloadAdapter.buildOrderPayload.mockImplementation(async () => { throw new Error('payload fail'); });
  const payloadFailure = await prepareCanonicalUnitPurchase({
    productSkuId: 'sku1', adapters: { cj: payloadAdapter },
    resolveFn: async () => resolved(soi('cj', { vid: 'V1' })),
  });
  expect(payloadFailure).toMatchObject({ status: 'BLOCKED_SUPPLIER_IDENTITY', reason: 'BUILD_ORDER_PAYLOAD_ERROR', place_order_invoked: false });
});

test('manual/CSV sans SOI reste sourcing mais Purchasing blocked; placeOrder est inexistant', async () => {
  const out = await prepareCanonicalUnitPurchase({ productSkuId: 'sku1', resolveFn: async () => ({ status: 'NO_SUPPLIER_IDENTITY' }) });
  expect(out).toMatchObject({ status: 'BLOCKED_SUPPLIER_IDENTITY', place_order_invoked: false });
  expect(out).not.toHaveProperty('placeOrder');
});

describe('evaluateCanonicalProcurementReadiness (GAP-4A)', () => {
  // allegro/aliexpress : preflight distant REQUIRED (provider-authority).
  // local/whatsapp/noon/amazon_uae : NOT_REQUIRED. Un provider réellement inconnu
  // sert à prouver le cas UNKNOWN fail-closed.

  test('provider REQUIRED + adapter présent + evaluate ready → FULFILLMENT_READY avec money exposé, sans payload construit', async () => {
    const a = adapter('allegro');
    const out = await evaluateCanonicalProcurementReadiness({
      productSkuId: 'sku1', quantity: 2, adapters: { allegro: a },
      resolveFn: async () => resolved(soi('allegro', { offer_id: '1' }), { purchase_price: 29.9, currency: 'PLN' }),
    });
    expect(out).toMatchObject({
      status: 'FULFILLMENT_READY', ready: true, provider: 'allegro', canonical_unit_id: 'u1',
      money: { unit_price: 29.9, currency: 'PLN' }, place_order_invoked: false,
    });
    expect(out).not.toHaveProperty('payload');
    expect(a.evaluate).toHaveBeenCalledTimes(1);
    expect(a.buildOrderPayload).not.toHaveBeenCalled();
  });

  test('provider REQUIRED + adapter absent → HARD_STOP, jamais un fallback silencieux vers "pas nécessaire"', async () => {
    const out = await evaluateCanonicalProcurementReadiness({
      productSkuId: 'sku1',
      resolveFn: async () => resolved(soi('allegro', { offer_id: '1' })),
    });
    expect(out).toMatchObject({ status: 'BLOCKED_SUPPLIER_IDENTITY', ready: false, reason: 'REMOTE_PREFLIGHT_ADAPTER_UNAVAILABLE' });
  });

  test('provider REQUIRED + adapter.evaluate non ready → verdict passthrough, jamais forcé ready', async () => {
    const a = adapter('allegro');
    a.evaluate.mockResolvedValueOnce({ ready: false, status: 'OUT_OF_STOCK', reason: 'sold out at source', evidence: {} });
    const out = await evaluateCanonicalProcurementReadiness({
      productSkuId: 'sku1', adapters: { allegro: a },
      resolveFn: async () => resolved(soi('allegro', { offer_id: '1' })),
    });
    expect(out).toMatchObject({ ready: false, status: 'OUT_OF_STOCK', place_order_invoked: false });
  });

  test('provider NOT_REQUIRED → ready sans aucun appel adapter, même si aucun adapter fourni', async () => {
    const out = await evaluateCanonicalProcurementReadiness({
      productSkuId: 'sku1',
      resolveFn: async () => resolved(soi('local', { ref: 'LOCAL-1' }), { purchase_price: 12.5, currency: 'AED' }),
    });
    expect(out).toMatchObject({ status: 'FULFILLMENT_READY', ready: true, provider: 'local', money: { unit_price: 12.5, currency: 'AED' }, preflight: null });
  });

  test('provider inconnu de l\'autorité (capability UNKNOWN) → HARD_STOP, jamais NOT_REQUIRED par défaut', async () => {
    const out = await evaluateCanonicalProcurementReadiness({
      productSkuId: 'sku1', adapters: { unknown_provider: adapter('unknown_provider') },
      resolveFn: async () => resolved(soi('unknown_provider', { ref: 'X1' })),
    });
    expect(out).toMatchObject({ status: 'BLOCKED_SUPPLIER_IDENTITY', ready: false, reason: 'REMOTE_PREFLIGHT_REQUIREMENT_UNKNOWN' });
  });

  test('soldIdentity fournie et identique → passe (cross-check OK)', async () => {
    const identity = soi('local', { ref: 'LOCAL-1' });
    const out = await evaluateCanonicalProcurementReadiness({
      productSkuId: 'sku1', soldIdentity: identity,
      resolveFn: async () => resolved(identity),
    });
    expect(out.ready).toBe(true);
  });

  test('soldIdentity fournie et divergente (provider, version ou payload) → HARD_STOP fail-closed', async () => {
    const canonical = soi('local', { ref: 'LOCAL-1' });
    const soldDifferentPayload = soi('local', { ref: 'LOCAL-STALE' });
    const out = await evaluateCanonicalProcurementReadiness({
      productSkuId: 'sku1', soldIdentity: soldDifferentPayload,
      resolveFn: async () => resolved(canonical),
    });
    expect(out).toMatchObject({ status: 'BLOCKED_SUPPLIER_IDENTITY', ready: false });
    expect(out.reason).toMatch(/divergente/);
  });

  test('soldIdentity omise (appelant prospectif) → cross-check ignoré, pas d\'erreur', async () => {
    const out = await evaluateCanonicalProcurementReadiness({
      productSkuId: 'sku1',
      resolveFn: async () => resolved(soi('local', { ref: 'LOCAL-1' })),
    });
    expect(out.ready).toBe(true);
  });

  test('checks natifs stock/prix partagés avec prepareCanonicalUnitPurchase restent appliqués', async () => {
    const outOfStock = await evaluateCanonicalProcurementReadiness({
      productSkuId: 'sku1',
      resolveFn: async () => resolved(soi('local', { ref: 'L1' }), { stock_available: 0 }),
    });
    expect(outOfStock.reason).toBe('OUT_OF_STOCK');

    const noPrice = await evaluateCanonicalProcurementReadiness({
      productSkuId: 'sku1',
      resolveFn: async () => resolved(soi('local', { ref: 'L1' }), { purchase_price: null }),
    });
    expect(noPrice.reason).toBe('PRICE_UNAVAILABLE');
  });
});

describe('local canonical snapshot is not live procurement readiness',()=>{
 const identity=soi('allegro',{offer_id:'1'});
 test('required remote provider remains blocked by regular gate; local snapshot has no ready flag',async()=>{
  const args={productSkuId:'sku1',quantity:2,soldIdentity:identity,resolveFn:async()=>resolved(identity)};
  const snapshot=await readCanonicalUnitLocalSnapshot(args);
  expect(snapshot).toMatchObject({snapshot_valid:true,provenance:'CANONICAL_LOCAL_DB_SNAPSHOT_NOT_LIVE',money:{unit_price:10,currency:'USD'},live_preflight_performed:false,place_order_invoked:false});
  expect(snapshot).not.toHaveProperty('ready');expect(snapshot).not.toHaveProperty('payload');
  await expect(evaluateCanonicalProcurementReadiness(args)).resolves.toMatchObject({ready:false,reason:'REMOTE_PREFLIGHT_ADAPTER_UNAVAILABLE'});
 });
 test('identity divergence, no identity, insufficient stock and unpriced unit fail closed',async()=>{
  const args={productSkuId:'sku1',quantity:2,soldIdentity:identity,resolveFn:async()=>resolved(identity)};
  await expect(readCanonicalUnitLocalSnapshot({...args,soldIdentity:soi('allegro',{offer_id:'2'})})).resolves.toMatchObject({snapshot_valid:false,reason:'LOCAL_SNAPSHOT_IDENTITY_MISMATCH'});
  await expect(readCanonicalUnitLocalSnapshot({...args,soldIdentity:null})).resolves.toMatchObject({snapshot_valid:false});
  await expect(readCanonicalUnitLocalSnapshot({...args,resolveFn:async()=>resolved(identity,{stock_available:1})})).resolves.toMatchObject({snapshot_valid:false,reason:'OUT_OF_STOCK'});
  await expect(readCanonicalUnitLocalSnapshot({...args,resolveFn:async()=>resolved(identity,{purchase_price:null})})).resolves.toMatchObject({snapshot_valid:false,reason:'PRICE_UNAVAILABLE'});
 });
});
