/**
 * @e2e v44-offer-continuity-ux.spec.js
 * @feature dashboard
 * @brief V44 offer register presentation, direct object review and responsive layout.
 */
'use strict';
const { test, expect } = require('@playwright/test');
const { join } = require('node:path');
const base = join(__dirname, '../../public/dashboards/v44/bridge');
test('offers retain exact identity and reason while the product opens the review', async ({ page }) => {
  await page.setContent('<main id="offers"></main>');
  await page.addStyleTag({path:join(base,'transaction-forms.css')});
  await page.addScriptTag({path:join(base,'offer-continuity.js')});
  await page.evaluate(async () => {
    window.V44QualifiedOfferApproval={mount(host,item){host.textContent=item.product_ref+' / '+item.sku;}};
    window.offerReads=[];
    const item={product_ref:'PROD-1',sku:'SKU-1',sellable:false,alert:true,reason:'CONTINUITY_MANUAL_IDENTITY_REQUIRED',purchase_price:0,currency:'KMF',stock_available:0};
    await window.V44QualifiedOfferContinuity.mount(document.getElementById('offers'),{
      fetcher:async(url,opts)=>{window.offerReads.push({url,method:opts.method||'GET'});return {ok:true,json:async()=>({scope:'local_whatsapp_sourcing_offers',items:[item],next_cursor:null})};}
    });
  });
  const register=page.locator('[data-qualified-offer-continuity]');
  await expect(register.locator('table')).toHaveClass('v44-business-table');
  await expect(register.getByText('Identité à vérifier manuellement')).toHaveAttribute('title','CONTINUITY_MANUAL_IDENTITY_REQUIRED');
  await expect(register.getByText('0 KMF',{exact:true})).toBeVisible();
  await expect(register.getByRole('button',{name:'Précédent'})).toBeHidden();
  await register.getByRole('button',{name:'Examiner PROD-1 / SKU-1'}).click();
  await expect(register.locator('.v44-offer-review')).toHaveText('PROD-1 / SKU-1');
  expect(await page.evaluate(()=>window.offerReads)).toEqual([{url:'/api/admin/workspaces/sourcing/offer-continuity?limit=25',method:'GET'}]);
  for(const width of [1440,900,390]){
    await page.setViewportSize({width,height:900});
    const bounds=await register.evaluate(el=>({scroll:el.scrollWidth,width:el.clientWidth}));
    expect(bounds.scroll).toBeLessThanOrEqual(bounds.width+2);
  }
  await expect(register.locator('tbody tr')).toHaveCSS('display','grid');
});
test('empty offer page is explicit and has no pagination',async({page})=>{
  await page.setContent('<main id="offers"></main>');
  await page.addStyleTag({path:join(base,'transaction-forms.css')});
  await page.addScriptTag({path:join(base,'offer-continuity.js')});
  await page.evaluate(()=>window.V44QualifiedOfferContinuity.mount(document.getElementById('offers'),{fetcher:async()=>({ok:true,json:async()=>({scope:'local_whatsapp_sourcing_offers',items:[],next_cursor:null})})}));
  await expect(page.locator('.v44-empty')).toHaveText('Aucune offre sur cette page.');
  await expect(page.getByRole('button',{name:'Suivant'})).toBeHidden();
});
