/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const {matchesItems,permitsCheckout}=require('../../scripts/recette/local/m06-buyer-adapter');
const fixture={product_id:'fixture',variant_combo:{size:'M'}},body={items:[{product_id:'fixture',quantity:3,variant_combo:{size:'M'}}],payment_mode:'cash_relais',use_wallet:false,relais_id:'relay',expected_total_kmf:30000};
const valid={armed:true,sent:0,body,fixture,relay:'relay',total:30000,key:'idempotency-key'};
test('only the exact approved order may leave Chromium once',()=>{
 expect(permitsCheckout(valid)).toBe(true);
 for(const args of [{armed:false},{sent:1},{key:''},{relay:'other'},{total:30001},{body:{...body,use_wallet:true}},{body:{...body,payment_mode:'stripe'}},{body:{...body,items:[{...body.items[0],quantity:2}]}},{body:{...body,items:[{...body.items[0],product_id:'real'}]}},{body:{...body,items:[{...body.items[0],variant_combo:{size:'L'}}]}}]){
  expect(permitsCheckout({...valid,...args})).toBe(false);
 }
 expect(matchesItems(null,fixture,3)).toBe(false);
});
