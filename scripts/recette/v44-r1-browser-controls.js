/** @komerce-arch-lite
 * @role v44-r1-browser-controls
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Shared native controls for isolated rehearsal and staging proof.
 * @impact-areas hub, staging-only
 */
'use strict';
const {humanClick}=require('./canonical/actors/human-gestures');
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
   if(!await tile.isVisible())await humanClick(page,nav.getByRole('button',{name:'Tableau',exact:true}));
   await tile.waitFor({state:'visible',timeout:20000});
   check(await tile.count()===1,'G6_KOMBOX_V44_WORKSHOP_AMBIGUOUS');
   await humanClick(page,tile);
 }
}
async function nativePack(frame,page,group){
 await nativeDossier(frame,page,'pack:'+group);
 await frame.locator('[data-do="new-box"]').waitFor({state:'visible',timeout:20000});
}
module.exports={manualScan,nativeDossier,nativePack};
