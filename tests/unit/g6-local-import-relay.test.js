/** @komerce-arch-lite
 * @role g6-local-import-relay-contract-tests
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Test multi-PO exact V2 receipt and pickup contracts.
 * @impact-areas recette, relay, pickup, safety
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const {bindLabels,exactReceiptLines,exactSelected,exactResult}=require('../../scripts/recette/local/campaign-import-relay');
const refs=require('../../services/order-reference-v2');
const order={id:'order',reference:'KM-IT01-ASNLQ00'},c={order_id:order.id,order_reference:order.reference,quantity:2};
const box={id:'box',reference:'BOX1',units:2,ordinals:[1,2],lines:[{allocation_id:'alloc-a',order_item_id:'item-a',quantity:1},{allocation_id:'alloc-b',order_item_id:'item-b',quantity:1}]};
const rows=[1,2].map((n,i)=>({label_id:'label'+n,code:'KQ1_'+String(n).repeat(32),ordinal:n,allocation_id:i?'alloc-b':'alloc-a',order_id:order.id,order_item_id:i?'item-b':'item-a',box_unit_id:box.id,box_reference:box.reference,box_code:'ABCDEFGH'}));
const labels=bindLabels(rows,box,order,refs);
test('receipt binds exact unit identities across two POs',()=>{
 const receipts=labels.map(l=>({order_item_id:l.order_item_id,box_unit_id:box.id,expected:1,received:1,incident_id:null,article_references:[l.article]}));
 expect(exactReceiptLines(receipts,labels,box,refs)).toBe(true);
 expect(exactReceiptLines(receipts.slice(0,1),labels,box,refs)).toBe(false);
 expect(exactReceiptLines([{...receipts[0],article_references:receipts[1].article_references},receipts[1]],labels,box,refs)).toBe(false);
 expect(exactReceiptLines([{...receipts[0],received:0},receipts[1]],labels,box,refs)).toBe(false);
});
test.each([{ordinal:1},{order_id:'foreign'},{allocation_id:'alloc-a'},{box_unit_id:'foreign'},{code:rows[0].code}])('rejects invalid label lineage %j',delta=>{
 expect(()=>bindLabels([rows[0],{...rows[1],...delta}],box,order,refs)).toThrow(/^LOCAL_IMPORT_RELAY_/);
});
test('multi-item API grouping does not weaken exact selected label checks',()=>{
 const view={id:order.id,reference:order.reference,available:2,scanned:1,...refs.orderProjection(order.reference),article_references:[{...labels[1].article,local_unit:false,selected:true},{...labels[0].article,local_unit:false,selected:false}]};
 expect(exactSelected([view],c,labels,['label2'],refs)).toBe(true);
 expect(exactSelected([view],c,labels,['label1'],refs)).toBe(false);
 expect(exactSelected([view],c,labels,['unknown'],refs)).toBe(false);
 expect(exactSelected([{...view,article_references:[{...view.article_references[0],local_unit:true},view.article_references[1]]}],c,labels,['label2'],refs)).toBe(false);
});
test('final proof contains the complete exact V2 population',()=>{
 const result={order_id:order.id,reference:order.reference,units:2,order_status:'collected',partial:false,article_references:[labels[1].article,labels[0].article]};
 expect(exactResult([result],c,refs)).toBe(true);
 expect(exactResult([{...result,partial:true}],c,refs)).toBe(false);
 expect(exactResult([{...result,article_references:[labels[0].article,labels[0].article]}],c,refs)).toBe(false);
});
