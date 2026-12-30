/**
 * @e2e v44-douane-retenue.spec.js
 * @feature dashboard
 * @brief Le responsable de marché voit ses dossiers de douane et peut en retenir ou en libérer un.
 */
'use strict';
const {test,expect}=require('@playwright/test');
const {join}=require('node:path');
const base=join(__dirname,'../../public/dashboards/v44/bridge');

test('Retenues en douane : tableau visible, retenir et libérer accessibles',async({page})=>{
 await page.setContent('<main data-v44-shipping-reader><div id="host"></div></main>');
 await page.addStyleTag({path:join(base,'transaction-forms.css')});
 for(const file of ['logistics-presentation.js','customs.js'])await page.addScriptTag({path:join(base,file)});
 await page.evaluate(()=>{
  const state={role:'market_operator',market:'CM',caps:{markets:[{market_code:'CM',capabilities:['customs.clear','hub.supervise']}]},transit:{shipments:[]},journeys:[],journey:null,
   customs:{shipments:[{ref:'CUS-1',journey:'EXP-1',active:true,held:false},{ref:'CUS-2',journey:'EXP-2',active:true,held:true,holdReason:'Pièce manquante'}]}};
  document.getElementById('host').innerHTML=window.KomerceV44Customs(state,{});
 });
 await expect(page.getByRole('heading',{name:'Retenues en douane'})).toBeVisible();
 for(const [ref,summary,action] of [['CUS-1','Retenir le dossier','Placer en retenue'],['CUS-2','Lever la retenue','Libérer la retenue']]){
  const row=page.locator('tr[data-customs-ref="'+ref+'"]');await row.locator('summary').filter({hasText:summary}).click();await expect(row.getByRole('button',{name:action})).toBeVisible();}
});
