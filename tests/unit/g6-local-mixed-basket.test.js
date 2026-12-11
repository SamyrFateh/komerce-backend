/** @komerce-arch-lite
 * @role g6-local-mixed-basket-contract-tests
 * @domain orders
 * @layer test
 * @owner backend-core
 * @purpose Check fixed-quote C05 basket prerequisites and no early collection.
 * @impact-areas recette, checkout, pickup
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const {selectImportBasket,assertBasketOrder}=require('../../scripts/recette/local/campaign-import-basket');
const {assertPhase}=require('../../scripts/recette/canonical/m03-oracles');
const sku=(p,k,s)=>({product_id:p,product_ref:p,sku_id:k,variant_combo:{v:k},supplier_id:s,supplier_currency:'AED'});
const pool=[sku('p1','k1','a'),sku('p1','k2','b'),sku('p2','k3','a'),sku('p3','k4','c'),sku('p4','k5','b')];
test('C05 requires three distinct products and three distinct contractual sources',()=>{
 const b=selectImportBasket(pool,'C05');
 expect(b).toHaveLength(3);
 expect(new Set(b.map(x=>x.product_id)).size).toBe(3);
 expect(new Set(b.map(x=>x.supplier_id)).size).toBe(3);
 expect(()=>selectImportBasket(pool.filter(x=>x.supplier_id!=='c'),'C05')).toThrow('LOCAL_IMPORT_PREREQ_MISSING_C05');
 const basket=[{...sku('local','local-sku',null),quantity:1,fulfillment_source:'LOCAL_STOCK'},...b];
 expect(assertBasketOrder(basket,basket)).toBe(true);
 expect(()=>assertBasketOrder(basket.map((x,i)=>i===0?{...x,fulfillment_source:'IMPORT'}:x),basket)).toThrow('LOCAL_IMPORT_ORDER_LINE_DRIFT');
});
test('canonical M03 oracle refuses early order closure and premature import collection',()=>{
 const state={order:{status:'available',payment_status:'paid'},lines:[{fulfillment_source:'LOCAL_STOCK',quantity:1,qty_received:1,qty_collected:1},...Array.from({length:3},()=>({fulfillment_source:'IMPORT',quantity:1,qty_received:0,qty_collected:0}))],parcels:[]};
 expect(assertPhase(state,'local_collected').phase).toBe('local_collected');
 expect(()=>assertPhase({...state,order:{...state.order,status:'collected'}},'local_collected')).toThrow('order_collected_before_import_delivery');
 expect(()=>assertPhase({...state,lines:state.lines.map((l,i)=>i===1?{...l,qty_collected:1}:l)},'local_collected')).toThrow('import_collected_before_delivery');
});
