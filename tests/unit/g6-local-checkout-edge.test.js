/** @komerce-arch-lite
 * @role g6-local-checkout-edge-tests
 * @domain checkout
 * @layer test
 * @owner backend-core
 * @purpose Verify grouped local checkout probe scope, deltas and exact variants.
 * @impact-areas recette, checkout, safety
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const {checkEffects,replayPlan,twoLocalVariants,observeResponses}=require('../../scripts/recette/local/campaign-checkout-edge');
const {exactRouteBody}=require('../../scripts/recette/local/campaign-storefront');
const {judgeN08}=require('../../scripts/recette/canonical/n08-replay');
const before={orders:4,order_items:5,cash_collections:2,allocations:3,purchase_lines:2,completed_keys:4};
const after={...before,orders:5,order_items:6,allocations:4,completed_keys:5};
test('existing buyer uses exact deltas rather than fabricated fresh identity',()=>{
 expect(checkEffects(before,after,1)).toMatchObject({orders:1,order_items:1,cash_collections:0,allocations:1,purchase_lines:0,completed_keys:1});
 for(const delta of [{orders:6},{cash_collections:3},{allocations:5},{purchase_lines:3},{completed_keys:6}]){
  expect(()=>checkEffects(before,{...after,...delta},1)).toThrow('LOCAL_CHECKOUT_DUPLICATE_OR_PREMATURE_EFFECT');
 }
});
test('N07 permits only actual successful order plus scoped idempotent response',()=>{
 const first={http:201,order_id:'o',reference:'ref'};
 expect(observeResponses([first], 'o','ref')).toBe(true);
 expect(observeResponses([first,{http:409,code:'idempotency_in_progress'}],'o','ref')).toBe(true);
 expect(()=>observeResponses([first,{...first,order_id:'other'}],'o','ref')).toThrow('LOCAL_N07_DOUBLE_CLICK_RESPONSE_DRIFT');
});
test('N08 exact replay plan covers canonical contract, no implicit retries',()=>{
 const body=JSON.stringify({items:[{product_id:'p',quantity:1}],payment_mode:'cash_relais',expected_total_kmf:100});
 const r=replayPlan({key:'canonical-test-key',body});
 expect(r.parallel).toHaveLength(5);expect(r.parallel.every(x=>x.key==='canonical-test-key'&&x.body===body)).toBe(true);
 expect(JSON.parse(r.different.body).items[0].quantity).toBe(2);
 expect(r.noKey.key).toBeNull();expect(JSON.parse(r.noTotal.body)).not.toHaveProperty('expected_total_kmf');
 expect(judgeN08({parallel_same_key:r.parallel.map(()=>({http:200,order_id:'o'})),different_content:{http:409,code:'idempotency_key_reused'},no_key:{http:400},no_accepted_total:{http:428}},'o')).toEqual([]);
 expect(()=>replayPlan({key:'k',body:JSON.stringify({items:[{quantity:1}],payment_mode:'stripe',expected_total_kmf:100})})).toThrow('LOCAL_N08_CAPTURE_SCOPE');
});
test('N33 local candidate requires two distinct visible SKU and sufficient shared stock',()=>{
 const rows=[{product_id:'p',sku_id:'a',stock_id:'s',available:2,variant_combo:{size:'S'}},{product_id:'p',sku_id:'b',stock_id:'s',available:2,variant_combo:{size:'M'}}];
 const units=rows.map(r=>({sku_id:r.sku_id,stock_status:'AVAILABLE',available_quantity:1,option_values:r.variant_combo}));
 expect(twoLocalVariants(rows,units,JSON.stringify).map(x=>x.sku_id)).toEqual(['a','b']);
 expect(()=>twoLocalVariants(rows,units.slice(0,1),JSON.stringify)).toThrow('LOCAL_N33_PREREQ_MISSING_TWO_VARIANTS');
 expect(()=>twoLocalVariants(rows.map(r=>({...r,available:1})),units,JSON.stringify)).toThrow('LOCAL_N33_PREREQ_MISSING_TWO_VARIANTS');
});
test('N03 possible real refused POST confined to same product and cash without relay',()=>{
 const b={items:[{product_id:'p',quantity:1}],payment_mode:'cash_relais'};
 expect(exactRouteBody(b,{id:'p'},{order:true})).toBe(true);
 for(const changed of [{relais_id:'other'},{use_wallet:true},{payment_mode:'stripe'},{items:[{product_id:'other',quantity:1}]},{items:[{product_id:'p',quantity:2}]}]){
  expect(exactRouteBody({...b,...changed},{id:'p'},{order:true})).toBe(false);
 }
});

test('N04 exact cash-only negative bodies and refusal reasons',()=>{
 const {n04Body,n04Refusal,assertN04NoEffects}=require('../../scripts/recette/local/campaign-checkout-edge');
 const f={product_id:'p',variant_combo:{size:'M'},sku_stock:3},z={product_id:'z',variant_combo:{size:'S'},sku_stock:0};
 const b={items:[{product_id:'p',quantity:1}],relais_id:'r',payment_mode:'cash_relais'};
 expect(n04Body(b,f,z,'r',1,100)).toEqual({items:[{product_id:'z',quantity:1,variant_combo:{size:'S'},confection_type:'aucun',requested_transport_rail:null}],relais_id:'r',payment_mode:'cash_relais',expected_total_kmf:100});
 expect(()=>n04Body({...b,use_wallet:true},f,z,'r',1,100)).toThrow('LOCAL_N04_PROBE_BODY_SCOPE');
 expect(n04Refusal(409,{code:'local_stock_insufficient'},f,4)).toBe('local_stock_insufficient');
 expect(n04Refusal(409,{error:'Stock insuffisant pour Produit',available_stock:0},z,1)).toBe('CANONICAL_SKU_STOCK_INSUFFICIENT');
 for(const body of [{code:'price_changed'},{error:'Stock insuffisant pour Produit',available_stock:2},{code:'local_stock_insufficient',order:{id:'unexpected'}}])expect(()=>n04Refusal(409,body,z,1)).toThrow('LOCAL_N04_STOCK_REFUSAL_NOT_PROVEN');
 const snapshot={effects:before,stocks:[{id:'p',physical:3,reserved:0},{id:'z',physical:0,reserved:0}]};
 expect(assertN04NoEffects(snapshot,snapshot)).toBe(true);
 expect(()=>assertN04NoEffects(snapshot,{...snapshot,effects:after})).toThrow('LOCAL_N04_NO_EFFECT_DRIFT');
});

test('N06 restoration is tied to the exact market writer and append-only price event',()=>{
 const {assertN06PriceTransition}=require('../../scripts/recette/local/campaign-checkout-edge');
 const before={amount:100,status:'LOCAL_ACTIVE',commercial_exposure:'ENABLED',currency:'KMF',event_count:3,last_event:{id:'old'}};
 const after={...before,amount:101,event_count:4,decided_by:'operator',last_event:{id:'new',action:'SET',old_amount:100,new_amount:101,old_status:'LOCAL_ACTIVE',new_status:'LOCAL_ACTIVE',actor_id:'operator',source:'market_catalog_atomic_reprice'}};
 expect(assertN06PriceTransition(before,after,101,'operator')).toBe(true);
 for(const a of [{...after,event_count:5},{...after,decided_by:'other'},{...after,commercial_exposure:'DISABLED'},{...after,last_event:{...after.last_event,actor_id:'other'}}])expect(()=>assertN06PriceTransition(before,a,101,'operator')).toThrow('LOCAL_N06_PRICE_EVENT_DRIFT');
});

test('N33 import pair requires distinct variants of the same product and explicit same supplier',()=>{
 const {selectImportBasket}=require('../../scripts/recette/local/campaign-import-basket');
 const a={product_id:'p',product_ref:'KPR-000165',sku_id:'a',variant_combo:{size:'S'},supplier_id:'s',supplier_currency:'USD'};
 const b={...a,sku_id:'b',variant_combo:{size:'M'}};
 expect(selectImportBasket([a,b],'C33').map(x=>x.sku_id)).toEqual(['a','b']);
 for(const row of [{...b,product_id:'other'},{...b,supplier_id:'other'},{...b,variant_combo:a.variant_combo}])expect(()=>selectImportBasket([a,row],'C33')).toThrow();
});
