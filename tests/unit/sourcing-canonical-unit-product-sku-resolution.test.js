'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const { STATUS, resolveCanonicalUnitForProductSku } = require('../../services/sourcing-canonical-unit-product-sku-resolution');

function queryWith(unitIds, identity = { provider: 'cj', version: 1, payload: { pid: 'P', vid: 'VID1', variant_sku: 'SKU' } }) {
  return jest.fn()
    .mockResolvedValueOnce({ rows: [{ id: 'sku1', product_id: 'p1', supplier_sku: 'SKU', supplier_unit_ref: 'VID1', supplier_order_identity: identity }] })
    .mockResolvedValueOnce({ rows: unitIds.map((canonical_entity_id) => ({ canonical_entity_id })) });
}
const opts = (projection, productLinkageFn = async () => ['cp1']) => ({ productLinkageFn, projectionFn: async () => projection });

const cjUnit = (state = {}) => ({
  canonical_unit_id: 'u1',
  identity: { deterministic_refs: [{ namespace: 'api:cj', kind: 'unit.source_ref', value: 'VID1' }] },
  provenance: [{ source_id: 'api:cj', adapter_type: 'cj' }],
  current_state: {
    supplier_order_identity: { provider: 'cj', version: 1, payload: { pid: 'P', vid: 'VID1', variant_sku: 'SKU' } },
    is_active: true,
    ...state,
  },
});

test.each([[[], STATUS.NO_UNIT], [['u1','u2'], STATUS.AMBIGUOUS_UNIT]])('cardinalité Unit exacte %j', async (ids, status) => {
  expect((await resolveCanonicalUnitForProductSku('sku1', queryWith(ids), opts(null))).status).toBe(status);
});

test('plusieurs Canonical Products liés bloquent avant toute recherche Unit', async () => {
  const query = queryWith([]);
  const out = await resolveCanonicalUnitForProductSku('sku1', query, opts(null, async () => ['cp2', 'cp1']));
  expect(out).toMatchObject({ status: 'AMBIGUOUS_PRODUCT', canonical_product_ids: ['cp1', 'cp2'] });
  expect(query).toHaveBeenCalledTimes(1);
});

test('CJ unit.source_ref exact et SOI opaque sont résolus', async () => {
  const soi = { provider: 'cj', version: 1, payload: { pid: 'P', vid: 'VID1', variant_sku: 'SKU' } };
  const out = await resolveCanonicalUnitForProductSku('sku1', queryWith(['u1'], soi), opts(cjUnit({ supplier_order_identity: soi })));
  expect(out).toMatchObject({ status: 'RESOLVED', supplier_unit_ref: 'VID1', supplier_order_identity: soi });
});

test('une ref de même valeur dans un autre namespace provider ne prouve pas la Unit', async () => {
  const unit = {
    ...cjUnit(),
    identity: { deterministic_refs: [{ namespace: 'api:aliexpress', kind: 'unit.source_ref', value: 'VID1' }] },
    provenance: [{ source_id: 'api:aliexpress', adapter_type: 'aliexpress' }],
  };
  const out = await resolveCanonicalUnitForProductSku('sku1', queryWith(['u1']), opts(unit));
  expect(out).toMatchObject({ status: 'NO_SUPPLIER_IDENTITY', reason: 'UNIT_REF_NOT_PROVEN' });
});

test('SOI absente et Unit supprimée bloquent explicitement', async () => {
  const base = cjUnit();
  expect((await resolveCanonicalUnitForProductSku('sku1', queryWith(['u1']), opts({ ...base, current_state: {} }))).status).toBe('NO_SUPPLIER_IDENTITY');
  expect((await resolveCanonicalUnitForProductSku('sku1', queryWith(['u1']), opts({ ...base, current_state: { supplier_order_identity: {}, availability: 'removed' } }))).status).toBe('INACTIVE_UNIT');
});


describe('RM5712: ingestion manuelle et fournisseur réel distincts',()=>{
 const supplier='11111111-1111-4111-8111-111111111111';
 const soi={provider:'local',version:1,payload:{supplier_id:supplier,reference:'VID1'}};
 const source='manual:vendor:proof';
 const unit={canonical_unit_id:'u1',identity:{deterministic_refs:[{namespace:source,kind:'unit.source_ref',value:'VID1'}]},provenance:[{source_id:source,adapter_type:'manual'}],current_state:{supplier_order_identity:soi,is_active:true}};
 const query=namespaces=>jest.fn().mockResolvedValueOnce({rows:[{id:'sku1',product_id:'p1',supplier_sku:'SKU',supplier_unit_ref:'VID1',supplier_order_identity:soi}]}).mockResolvedValueOnce({rows:[{canonical_entity_id:'u1',matched_namespaces:namespaces}]});
 test('source manuelle autorisée uniquement avec preuve de capture liée au fournisseur et unité exacte',async()=>{
  const q=query([source]);
  expect(await resolveCanonicalUnitForProductSku('sku1',q,opts(unit))).toMatchObject({status:'RESOLVED',supplier_unit_ref:'VID1',supplier_order_identity:soi});
  const [sql,args]=q.mock.calls[1];
  expect(sql).toContain("imp.supplier_id::text = $4::jsonb->'payload'->>'supplier_id'");
  expect(sql).toContain("ob.normalized->'supplier_order_identity' = $4::jsonb");
  expect(args.slice(2)).toEqual(['local',JSON.stringify(soi),'VID1']);
 });
 test('namespace manuel non prouvé reste bloqué',async()=>{
  expect(await resolveCanonicalUnitForProductSku('sku1',query([]),opts(unit))).toMatchObject({status:'NO_SUPPLIER_IDENTITY',reason:'UNIT_REF_NOT_PROVEN'});
 });
 test('changement du fournisseur réel, même référence, refusé',async()=>{
  const changed={...soi,payload:{...soi.payload,supplier_id:'22222222-2222-4222-8222-222222222222'}};
  expect(await resolveCanonicalUnitForProductSku('sku1',query([source]),opts({...unit,current_state:{supplier_order_identity:changed}}))).toMatchObject({status:'NO_SUPPLIER_IDENTITY',reason:'SUPPLIER_IDENTITY_MISMATCH'});
 });
});
