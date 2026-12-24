/** @komerce-arch-lite
 * @role v44-r1-browser-controls
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Shared native controls for isolated rehearsal and staging proof.
 * @impact-areas hub, staging-only
 */
'use strict';
const {humanClick,humanFill}=require('./canonical/actors/human-gestures');
const check=(ok,code)=>{if(!ok)throw Error(code);};
async function manualScan(frame,page,field='#boxScan'){
 check(['#boxScan','#unitScan'].includes(field),'G6_KOMBOX_V44_SCAN_FIELD');
 const input=frame.locator(field);
 const details=frame.locator('details.manual-scan').filter({has:input});
 await details.waitFor({state:'attached',timeout:20000});
 check(await details.count()===1,'G6_KOMBOX_V44_SCAN_PANEL_AMBIGUOUS');
 if(!await details.evaluate(el=>el.open))await humanClick(page,details.locator('summary').first());
 await input.waitFor({state:'visible',timeout:20000});
 check(await input.count()===1&&await input.isEditable(),'G6_KOMBOX_V44_SCAN_FIELD_UNAVAILABLE');
}
async function nativeDossier(frame,page,key){
 check(key==='pack:all'||/^(pack|ship):[A-Z]{2}\|[A-Z0-9_-]+\|(SEA|AIR)$/i.test(key),'G6_V44_DOSSIER_KEY');
 const id=JSON.stringify(key);
 const nav=frame.getByRole('navigation',{name:'Dossiers ouverts'});
 const tab=nav.locator('[data-do="hub-tab-focus"][data-id='+id+']');
 const tile=frame.locator('[data-do="open"][data-id='+id+']');
 // V44 retains the already opened workshop. Its Tableau is the native board, not the old review tab.
 if(await tab.isVisible()){check(await tab.count()===1,'G6_V44_DOSSIER_TAB_AMBIGUOUS');await humanClick(page,tab);}
 else{
   // V44_NATIVE_KANBAN_CONTROL: stable native action, not the old label Tableau.
   if(!await tile.isVisible()&&!await frame.locator('#app .board').isVisible()){
    const board=nav.locator('[data-do="view"][data-id="board"]');
    await board.waitFor({state:'visible',timeout:20000});
    check(await board.count()===1,'G6_V44_DOSSIER_BOARD_AMBIGUOUS');
    await humanClick(page,board);
   }
   await tile.waitFor({state:'visible',timeout:20000});
   check(await tile.count()===1,'G6_KOMBOX_V44_WORKSHOP_AMBIGUOUS');
   await humanClick(page,tile);
 }
}
async function nativePack(frame,page,group){
 await nativeDossier(frame,page,'pack:'+group);
 await frame.locator('[data-do="new-box"]').waitFor({state:'visible',timeout:20000});
}
// The physical gesture is identical for M01 and M06; the scenario only sets quantity.
// Validate the exact QR population before any article scan.
function articleScanPlan({quantity,allocationId,aliases,labels}){
 check(Number.isSafeInteger(quantity)&&quantity>0&&Array.isArray(aliases)&&aliases.length===quantity&&
  new Set(aliases).size===quantity,'G6_KOMBOX_V44_ARTICLE_LABEL_COUNT');
 const matching=labels.filter(l=>l.allocation_id===allocationId);
 check(matching.length===quantity,'G6_KOMBOX_V44_ARTICLE_LABEL_PG_COUNT');
 const plan=aliases.map(alias=>{
  const hits=matching.filter(l=>l.short_alias===alias);
  check(hits.length===1&&/^KQ1_[A-F0-9]{32}$/.test(hits[0].qr_value||'')&&
   typeof hits[0].label_id==='string'&&hits[0].label_id.length>0,'G6_KOMBOX_V44_ARTICLE_QR');
  return Object.freeze({alias,qr:hits[0].qr_value,label_id:hits[0].label_id});
 });
 check(new Set(plan.map(l=>l.qr)).size===quantity&&new Set(plan.map(l=>l.label_id)).size===quantity,'G6_KOMBOX_V44_DUPLICATE_ARTICLE_QR');
 return Object.freeze(plan);
}
// The same human form drives nominal supplier payment and M06 actual totals.
async function nativePaymentFields(page,panel,{amount,proof_ref}){
 check(Number.isFinite(amount)&&amount>0&&typeof proof_ref==='string'&&proof_ref.trim().length>=4,'G6_V44_PAYMENT_INPUT_INVALID');
 const amountField=panel.locator('#v11PayAmount'),proofField=panel.locator('#v11PayProof'),button=panel.locator('[data-do="v11-pay"]');
 check(await amountField.count()===1&&await proofField.count()===1&&await button.count()===1,'G6_V44_PAYMENT_FIELDS_AMBIGUOUS');
 await humanFill(page,amountField,String(amount));
 await humanFill(page,proofField,proof_ref);
 check(Number(await amountField.inputValue())===amount&&await proofField.inputValue()===proof_ref&&await button.isEnabled(),'G6_V44_PAYMENT_INPUT_DRIFT');
 return button;
}
// Bind the quantity to a known scenario, not an arbitrary observed count.
function goldenQuantity(checkpoint){
 const scenario=checkpoint.scenario_id??'M01',quantity=scenario==='M01'?1:scenario==='M06'?3:0;
 check(quantity>0&&(scenario==='M01'?checkpoint.quantity===undefined||checkpoint.quantity===1:checkpoint.quantity===3),'G6_V44_GOLDEN_QUANTITY_SCOPE');
 return quantity;
}
module.exports={manualScan,nativeDossier,nativePack,articleScanPlan,nativePaymentFields,goldenQuantity};
