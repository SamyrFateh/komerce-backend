/** @komerce-arch-lite
 * @role g6-local-import-departure-contract-tests
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Check exact multi-PO box and ordinal lineage before shipment.
 * @impact-areas recette, logistics
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const {bindBoxes,contentSignature}=require('../../scripts/recette/local/campaign-import-departure');
const alloc=[{allocation_id:'a',line_id:'l1',po_id:'p1',sku_id:'s1',quantity:1},{allocation_id:'b',line_id:'l2',po_id:'p2',sku_id:'s2',quantity:2}];
const box={id:'11111111-1111-4111-8111-111111111111',reference:'BOX1',market:'KM',relay:'IT01',rail:'SEA_STANDARD',allocations:['a','b'],ordinals:[1,2,3],units:3};
const physical={allocations:alloc,boxes:[box],units:3};
test('exact multi-PO lineage with one unit per placement',()=>{
 expect(bindBoxes(physical,'KM')[0]).toMatchObject({key:'KM|IT01|SEA',mode:'sea',lines:alloc});
 expect(contentSignature([alloc[0],{...alloc[1],quantity:1},{...alloc[1],quantity:1}])).toEqual(contentSignature(alloc));
});
test.each([{market:'CM'},{ordinals:[1,1,3]},{allocations:['a','a'],units:2,ordinals:[1,2]},{allocations:['unknown','b']}])('refuse wrong workshop or missing lineage %j',delta=>{
 expect(()=>bindBoxes({...physical,boxes:[{...box,...delta}]},'KM')).toThrow(/^LOCAL_IMPORT_SHIPMENT_/);
});
test('a different rail remains a distinct shipment',()=>{
 const b1={...box,allocations:['a'],ordinals:[1],units:1};
 const b2={...box,id:'22222222-2222-4222-8222-222222222222',reference:'BOX2',rail:'AIR_EXPRESS',allocations:['b'],ordinals:[2,3],units:2};
 expect(bindBoxes({...physical,boxes:[b1,b2]},'KM').map(b=>b.mode)).toEqual(['sea','air']);
 expect(()=>bindBoxes({...physical,boxes:[b1,{...b2,rail:'SEA_STANDARD'}]},'KM')).toThrow('LOCAL_IMPORT_SHIPMENT_WORKSHOP_DRIFT');
});
