/** @komerce-arch-lite
 * @role g6-local-import-physical-contract-tests
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Validate exact receipt payload and multi-PO workshop partition before browser execution.
 * @impact-areas recette, safety
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const {checkReceiptLabel,planReceipt,receiptPayload,matchesReceipt,qualityPayload,matchesQuality,workshopPlan}=require('../../scripts/recette/local/campaign-import-physical');
const po={id:'11111111-1111-4111-8111-111111111111',trigger_mode:'manual',supplier_id:'supplier',lines:[{id:'one',quantity:1,unit_price:25,currency:'AED'},{id:'two',quantity:2,unit_price:12.5,currency:'AED'}]};
const order={id:'order'};
const rows=po.lines.map((l,i)=>({id:l.id,purchase_order_id:po.id,order_id:order.id,simulation_scope:'G6-LOCAL',fulfillment_source:'IMPORT',payment_status:'paid',po_status:'confirmed',supplier_id:po.supplier_id,product_sku_id:(i?'2':'3').repeat(8)+'-1111-4111-8111-111111111111',order_item_id:'item'+i,quantity:l.quantity,confirmed_quantity:l.quantity,received:0,allocations:0,supplier_unit_price:l.unit_price,supplier_currency:l.currency,auth_count:2,external_count:0}));
test('same exact multi-line plan supports both native contracts',()=>{
 const plan=planReceipt(po,order,rows),legacy=receiptPayload(plan),v3=qualityPayload(plan);
 expect(matchesReceipt({...legacy,contents:[...legacy.contents].reverse()},plan)).toBe(true);
 expect(matchesQuality({...v3,observations:[...v3.observations].reverse()},plan)).toBe(true);
 expect(matchesReceipt({...legacy,contents:[legacy.contents[0]]},plan)).toBe(false);
 expect(matchesQuality({...v3,observations:[{...v3.observations[0],rejected_quantity:1},v3.observations[1]]},plan)).toBe(false);
 expect(matchesQuality({...v3,physical_confirmed:false},plan)).toBe(false);
});
test.each([{received:1},{external_count:1},{auth_count:1},{simulation_scope:'G6-BUYER'},{supplier_unit_price:999}])('receipt refuses incompatible checkpoint %j',delta=>expect(()=>planReceipt(po,order,[{...rows[0],...delta},rows[1]])).toThrow('LOCAL_IMPORT_RECEIPT_SCOPE_DRIFT'));
test('multiple POs consolidate only within exact effective workshop',()=>{
 const as=[{allocation_id:'a',po_id:'p1',receipt_unit_id:'r1',quantity:1},{allocation_id:'b',po_id:'p2',receipt_unit_id:'r2',quantity:2},{allocation_id:'c',po_id:'p3',receipt_unit_id:'r3',quantity:1}];
 const fs=as.map((a,i)=>({allocation_id:a.allocation_id,purchase_order_id:a.po_id,from_unit_id:a.receipt_unit_id,quantity:a.quantity,effective_transport_rail:i===2?'AIR_EXPRESS':'SEA_STANDARD',requested_transport_rail:i===2?'AIR_EXPRESS':'SEA_STANDARD',relais_code:'IT01'}));
 const groups=workshopPlan(as,fs,'KM',x=>x);
 expect(groups.map(g=>[g.key,g.allocations.length])).toEqual([['KM|IT01|SEA',2],['KM|IT01|AIR',1]]);
 expect(()=>workshopPlan(as,[...fs,fs[0]],'KM',x=>x)).toThrow('LOCAL_IMPORT_FILLABLE_NOT_UNIQUE');
 expect(()=>workshopPlan(as,fs.map((f,i)=>i===1?{...f,purchase_order_id:'wrong'}:f),'KM',x=>x)).toThrow('LOCAL_IMPORT_FILLABLE_SCOPE_DRIFT');
});

test('N14 exact receipt retains one commitment but no supplier payment authorization',()=>{
 const single={...po,lines:[po.lines[0]]},r=[{...rows[0],auth_count:1}];
 expect(()=>planReceipt(single,order,r)).toThrow('LOCAL_IMPORT_RECEIPT_SCOPE_DRIFT');
 expect(planReceipt(single,order,r,{authCount:1}).lines[0].quantity).toBe(1);
 expect(()=>planReceipt(single,order,[{...r[0],external_count:1}],{authCount:1})).toThrow('LOCAL_IMPORT_RECEIPT_SCOPE_DRIFT');
});

test('receipt label uses the existing runtime click, then verifies checked state',async()=>{
 const page={},label={count:jest.fn().mockResolvedValue(1)},input={count:jest.fn().mockResolvedValue(1),isEnabled:jest.fn().mockResolvedValue(true),isChecked:jest.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),locator:jest.fn().mockReturnValue(label)};
 const click=jest.fn().mockResolvedValue({});
 await checkReceiptLabel(page,input,click);
 expect(input.locator).toHaveBeenCalledWith('xpath=parent::label');
 expect(click).toHaveBeenCalledTimes(1);expect(click).toHaveBeenCalledWith(page,label);
 await checkReceiptLabel(page,{...input,isChecked:jest.fn().mockResolvedValue(true)},click);
 expect(click).toHaveBeenCalledTimes(1);
});
test('receipt label refuses a click that does not select the control',async()=>{
 const label={count:jest.fn().mockResolvedValue(1)},input={count:jest.fn().mockResolvedValue(1),isEnabled:jest.fn().mockResolvedValue(true),isChecked:jest.fn().mockResolvedValue(false),locator:jest.fn().mockReturnValue(label)};
 await expect(checkReceiptLabel({},input,jest.fn().mockResolvedValue({}))).rejects.toThrow('LOCAL_IMPORT_RECEIPT_LABEL_NOT_CHECKED');
});
