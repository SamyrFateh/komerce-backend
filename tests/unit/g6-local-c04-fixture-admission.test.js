/** @komerce-arch-lite
 * @role g6-local-c04-fixture-admission-tests
 * @domain recette
 * @layer test
 * @owner backend-core
 * @purpose Fail closed on non-synthetic or non-exact C04 fixture provenance.
 * @impact-areas recette, safety
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const {configuredSkuIds,assertTriplet,assertEvidence}=require('../../scripts/recette/local/c04-fixture-admission');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const row=n=>({sku_id:uuid(n),product_id:uuid(n+10),supplier_id:uuid(n+20),product_ref:'E2E-M06-C04-P'+n,sku:'E2E-M06-C04-SKU'+n,supplier_name:'E2E-M06-C04-SELLER'+n,supplier_unit_ref:'E2E-M06-C04-U'+n,supplier_sku:'E2E-M06-C04-S'+n,platform:'local',identity:{provider:'local',payload:{supplier_id:uuid(n+20)}},system_key:null,supplier_active:true,supplier_deleted_at:null,source:'SUPPLIER',sku_active:true,product_active:true,product_available:true,lifecycle_status:'active',commercial_exposure:'ENABLED',local_stock_exposed:false,stock:1,market_price:1000,market_currency:'KMF'});
const rows=[1,2,3].map(row),ids=rows.map(r=>r.sku_id);
const fact=r=>({source_id:'manual:'+r.platform+':'+r.supplier_unit_ref,principal_ref:r.supplier_id,status:'complete',stats:{fixture:'M06-C04-LOCAL',simulated:true},raw_fragment:{fixture:'M06-C04-LOCAL',simulated:true}});
const evidence=r=>({approval_bound:true,latest_bound:true,approval_grain:'unit',latest_grain:'unit',approved:fact(r),latest:fact(r)});
test('exactly three separately qualified synthetic fixtures',()=>{
 expect(configuredSkuIds({KOMERCE_LOCAL_C04_SKU_IDS:[...ids].reverse().join(',')})).toEqual(ids);
 expect(assertTriplet(rows,ids)).toBe(true);
 expect(assertEvidence(rows[0],evidence(rows[0]))).toBe(true);
 expect(()=>configuredSkuIds({KOMERCE_LOCAL_C04_SKU_IDS:[ids[0],ids[0],ids[1]].join(',')})).toThrow('LOCAL_C04_EXACT_THREE_FIXTURE_SKUS_REQUIRED');
});
test.each([
 [{product_ref:'KPR-000255'},'LOCAL_C04_SYNTHETIC_IDENTITY_REQUIRED'],
 [{supplier_name:'Real seller'},'LOCAL_C04_SYNTHETIC_IDENTITY_REQUIRED'],
 [{system_key:'central_hub'},'LOCAL_C04_SUPPLIER_SCOPE'],
 [{local_stock_exposed:true},'LOCAL_C04_SELLABLE_FIXTURE_REQUIRED'],
 [{supplier_id:rows[1].supplier_id},'LOCAL_C04_FIXTURE_DISTINCT_SUPPLIER_ID']
])('rejects fixture drift %j',(delta,code)=>expect(()=>assertTriplet([{...rows[0],...delta},...rows.slice(1)],ids)).toThrow(code));
test('both original approval and latest observation require synthetic provenance',()=>{
 const r=rows[0],e=evidence(r);
 expect(()=>assertEvidence(r,{...e,approval_bound:false})).toThrow('LOCAL_C04_EVIDENCE_BINDING_REQUIRED');
 expect(()=>assertEvidence(r,{...e,approved:{...e.approved,stats:{fixture:'M06-C04-LOCAL',simulated:false}}})).toThrow('LOCAL_C04_SYNTHETIC_PROVENANCE_REQUIRED');
 expect(()=>assertEvidence(r,{...e,latest:{...e.latest,raw_fragment:{fixture:'other',simulated:true}}})).toThrow('LOCAL_C04_SYNTHETIC_PROVENANCE_REQUIRED');
});
