/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const {assertSyntheticHistory,prepareSynthetic}=require('../../scripts/recette/local/m06-fixture-preparation');
const seller='11111111-1111-4111-8111-111111111111',unit='22222222-2222-4222-8222-222222222222';
function facts(){
 const identity={provider:'local',payload:{supplier_id:seller}};
 const base={source_id:'manual:local:E2E-M06-DUO1',status:'complete',principal_ref:seller,raw_fragment:{fixture:'M06-LOCAL',simulated:true},stats:{fixture:'M06-LOCAL',import_id:'import-1'}};
 const history=[{...base,grain:'product',source_ref:'E2E-M06-DUO1-SP',observation_id:'p',parent_observation_id:null},
 {...base,grain:'offer',source_ref:'E2E-M06-DUO1-SP-offer',observation_id:'o',parent_observation_id:'p'},
 {...base,grain:'unit',source_ref:'E2E-M06-DUO1-REF-U',observation_id:'u',parent_observation_id:'o',canonical_entity_id:unit,
 normalized:{supplier_unit_ref:'E2E-M06-DUO1-REF-U',supplier_sku:'E2E-M06-DUO1-REF',purchase_price:25,currency:'AED',availability:'available',is_active:true,supplier_order_identity:identity}}];
 return {history,scope:{supplier_id:seller,canonical_unit_id:unit,product_id:'product-1'},old:{observation_id:'u'},identity,stock:47,
 imports:[{product_id:'product-1',supplier_product_id:'E2E-M06-DUO1-SP',supplier_name:'E2E-M06-DUO1-SUPPLIER (fixture locale)',source_type:'manual',notes:'M06 fixture locale simulee'}],identitiesMatch:(a,b)=>a===b};
}
test('only the exact synthetic lineage may be renewed',()=>{
 expect(assertSyntheticHistory(facts()).map(r=>r.grain)).toEqual(['product','offer','unit']);
 const a=facts();a.history[1].raw_fragment={fixture:'M06-LOCAL',simulated:false};
 expect(()=>assertSyntheticHistory(a)).toThrow('LOCAL_FIXTURE_PROVENANCE_INVALID');
 const b=facts();b.history[2].parent_observation_id='other';expect(()=>assertSyntheticHistory(b)).toThrow('LOCAL_FIXTURE_ANCESTRY_INVALID');
 const c=facts();c.imports[0].product_id='other';expect(()=>assertSyntheticHistory(c)).toThrow('LOCAL_FIXTURE_IMPORT_INVALID');
 const d=facts();d.history[2].normalized.purchase_price=26;expect(()=>assertSyntheticHistory(d)).toThrow('LOCAL_FIXTURE_FACTS_INVALID');
 expect(()=>assertSyntheticHistory({...facts(),stock:51})).toThrow('LOCAL_FIXTURE_FACTS_INVALID');
});
test('refused runtime is checked before any DB access',async()=>{
 const db={query:jest.fn()};
 await expect(prepareSynthetic({db,services:{},assertRuntime:async()=>{throw Error('PIN_REFUSED');}})).rejects.toThrow('PIN_REFUSED');
 expect(db.query).not.toHaveBeenCalled();
});
test('scope mismatch rolls back without any mutation',async()=>{
 const db={query:jest.fn().mockResolvedValue({rows:[]})};
 await expect(prepareSynthetic({db,services:{},assertRuntime:async()=>{}})).rejects.toThrow('LOCAL_FIXTURE_SCOPE_NOT_UNIQUE');
 expect(db.query.mock.calls.at(-1)[0]).toBe('ROLLBACK');
 expect(db.query.mock.calls.some(([sql])=>/^\s*(INSERT|UPDATE|DELETE)/i.test(sql))).toBe(false);
});
