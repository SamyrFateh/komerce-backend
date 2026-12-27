/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs=require('fs');
const path=require('path');
const src=fs.readFileSync(path.join(__dirname,'../../scripts/recette/g6-p2-buyer-order-real-chromium.js'),'utf8');
describe('G6 staging real buyer axis selection',()=>{
 test('does not globally alternate available values of the same axis',()=>{
   expect(src).not.toContain('button[data-option-state="AVAILABLE"][data-option-value]:not([aria-pressed="true"])');
   expect(src).toContain("axisLocator.nth(axisIndex)");
   expect(src).toContain("axis.locator('button[data-option-state=\"AVAILABLE\"][aria-pressed=\"true\"]')");
   expect(src).toContain("axis.locator('button[data-option-state=\"AVAILABLE\"][data-option-value]')");
   expect(src).toContain('axisIndex++');
 });
 test('uses genuine Chromium pointer click and observes rerendered selected option',()=>{
   expect(src).toContain('await humanClick(null,choice)');
   expect(src).toContain('await page.waitForFunction(({index,selectedValue})=>');
   expect(src).toContain("b.getAttribute('aria-pressed')==='true'");
   expect(src).toContain("throw Error('G6_NO_AVAILABLE_OPTION_IN_AXIS_'+axisKey)");
 });
 test('allows only a uniquely proven, axisless Central Hub on-order import',()=>{
   expect(src).toContain('if(axisCount===0){');
   expect(src).toContain('Boolean((PARAMS.centralHubManual || PARAMS.basket) &&');
   expect(src).toContain("line.source_key==='central_hub' &&");
   expect(src).toContain("line.fulfillment==='IMPORT' && !line.variant_combo");
   expect(src).toContain("check(actualProduct.inventory_model==='SKU'&&actualProduct.has_variants===false,");
   expect(src).toContain("check(skus.length===1,'G6_AXISLESS_HUB_SKU_NOT_UNIQUE')");
   expect(src).toContain("await isCentralHubOnOrderSku(db,line.id,skus[0].id)");
 });
 test('fail closed if checkout does not persist a unique scoped cash order',()=>{
   expect(src).toContain("o.simulation_scope==='G6-BUYER'");
   expect(src).toContain("o.payment_mode==='cash_relais'");
   expect(src).toContain("LINES.every(l=>o.products?.includes(l.product_ref))");
   expect(src).toContain("check(orders.length===1,'G6_EXACTLY_ONE_ORDER_NOT_SATISFIED')");
 });
 test('chooses a relay through the visible picker when the shop preselects none',()=>{
   const shop=fs.readFileSync(path.join(__dirname,'../../public/boutique/js/b-checkout.js'),'utf8');
   for(const hook of ['ck-relais-summary--todo','ck-relais-auto-name','ck-relais-sheet-cta','data-ile']){
     expect(shop).toContain(hook);
     expect(src).toContain(hook);
   }
   expect(src).toContain("'G6_CHECKOUT_RELAY_NOT_SELECTED'");
 });
});
