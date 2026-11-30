/** @komerce-arch-lite
 * @role g6-v35-pickup-session-gestures
 * @domain logistics
 * @layer script
 * @owner backend-core
 * @purpose V35 : gestes Chromium de la session de retrait (QR/code client x relais, scan de chaque article, confirmation globale), partagés par V35-REF et les étapes de retrait des scénarios (CLIENT_PICKUP, LOCAL_CLIENT_PICKUP, M06_CLIENT_PICKUP, N09, N23, N24).
 * @db-read parcel_items, parcels, order_items, hub_scan_labels, hub_purchase_allocations, product_sku_physical_codes, pickup_client_sessions, pickup_client_session_items
 * @db-write none
 * @impact-areas staging-only, relais, logistics
 */
'use strict';
const {humanGoto,humanClick,humanFill,humanPress}=require('./actors/human-gestures');
const BASE='https://komerce-backend-production.up.railway.app';
const SESSION_WRITE=/^\/api\/pickup\/client-session\/(open|[0-9a-f-]{36}\/(scan|confirm|cancel))$/;
// Seules les 4 routes de session sont autorisées en écriture pour l'agent ; le garde de connexion bloque le reste.
const allowSessionWrites=page=>page.route(x=>SESSION_WRITE.test(new URL(x).pathname),route=>route.continue());

/** Unités attestées et non remises par ligne (lecture seule), sur les colis disponibles. */
async function remainingByItem(db,orderId){
 return (await db.query(`SELECT oi.id AS order_item_id,oi.sku_id,oi.fulfillment_source::text AS source,
    SUM(pi.qty_received-pi.qty_collected)::int AS remaining
   FROM order_items oi JOIN parcel_items pi ON pi.order_item_id=oi.id
   JOIN parcels p ON p.id=pi.parcel_id AND p.cancelled_at IS NULL AND p.status='available'
  WHERE oi.order_id=$1 GROUP BY oi.id,oi.sku_id,oi.fulfillment_source HAVING SUM(pi.qty_received-pi.qty_collected)>0
  ORDER BY oi.id`,[orderId])).rows;
}
/** Codes que lit le lecteur : QR de l'étiquette article (import) ou code physique du SKU (stock local), un scan = une unité. */
async function scanCodesForOrder(db,orderId){
 const codes=[];
 for(const line of await remainingByItem(db,orderId)){
  if(line.source==='LOCAL_STOCK'){
   const {rows:[c]}=await db.query('SELECT code FROM product_sku_physical_codes WHERE product_sku_id=$1 ORDER BY code LIMIT 1',[line.sku_id]);
   if(!c)throw Error('PREREQ_MISSING_LOCAL_SKU_PHYSICAL_CODE');
   for(let i=0;i<line.remaining;i++)codes.push(c.code);
  }else{
   const {rows}=await db.query(`SELECT l.qr_value FROM hub_scan_labels l JOIN hub_purchase_allocations a ON a.id=l.allocation_id
     WHERE a.order_item_id=$1 AND l.target_type='ARTICLE'
     AND NOT EXISTS (SELECT 1 FROM pickup_client_session_items i JOIN pickup_client_sessions s ON s.id=i.session_id
       WHERE i.label_id=l.id AND s.status IN ('OPEN','CONSUMED'))
     ORDER BY l.allocation_id,l.unit_number LIMIT $2`,[line.order_item_id,line.remaining]);
   if(rows.length<line.remaining)throw Error('PREREQ_MISSING_ARTICLE_LABELS');
   codes.push(...rows.map(r=>r.qr_value));
  }
 }
 return codes;
}
/** Justificatif client lu sur l'écran « Mes retraits » de la boutique (geste Chromium : onglet Suivi, carte du relais, bouton).
 *  Carte absente = aucun article éligible : refus visible, remonté en `G6_PICKUP_SCREEN_WITHDRAWAL_CARD_ABSENT`. Un 2e appel sur la même page clique « Renouveler ». */
async function credentialFor(clientPage,relaisId,report,market){
 const card=clientPage.locator('[data-withdrawal-relay="'+relaisId+'"]');
 if(!(await card.isVisible().catch(()=>false))){
  await humanGoto(clientPage,'/boutique/?market='+market+'&tab=track',{waitUntil:'domcontentloaded'});
  await card.waitFor({state:'visible',timeout:20000}).catch(()=>{});
 }
 if(!(await card.isVisible().catch(()=>false))){
  if(report)(report.probes=report.probes||[]).push({kind:'client_credential',via:'SCREEN',card:false});
  throw Error('G6_PICKUP_SCREEN_WITHDRAWAL_CARD_ABSENT');
 }
 const previous=await card.locator('[data-withdrawal-code]').getAttribute('data-withdrawal-code').catch(()=>null);
 await humanClick(null,card.locator('button.k-withdrawal-action'));
 const codeEl=card.locator('[data-withdrawal-code]');
 await clientPage.waitForFunction(([sel,prev])=>{const e=document.querySelector(sel);return !!e&&e.getAttribute('data-withdrawal-code')!==prev},['[data-withdrawal-relay="'+relaisId+'"] [data-withdrawal-code]',previous],{timeout:20000}).catch(()=>{});
 const code=await codeEl.getAttribute('data-withdrawal-code').catch(()=>null);
 const qrVisible=await card.locator('img.k-withdrawal-qr').isVisible().catch(()=>false);
 if(report)(report.probes=report.probes||[]).push({kind:'client_credential',via:'SCREEN',card:true,qr_visible:qrVisible,code_shown:!!code});
 if(!(code&&/^[A-Z0-9]{8}$/.test(code)&&qrVisible&&code!==previous))throw Error('G6_PICKUP_SCREEN_MISSING_CLIENT_CREDENTIAL');
 return code;
}
async function openSessionScreen(page,token,market){
 await humanGoto(page,'/admin/relais-live?view=execute&market='+market,{waitUntil:'domcontentloaded'});
 await page.locator('[data-relay-execution-jump="collect"]').waitFor({state:'visible',timeout:25000});
 await humanClick(null,page.locator('[data-relay-execution-jump="collect"]'));
 return openOnCurrentScreen(page,token);
}
async function openOnCurrentScreen(page,token){
 await humanFill(null,page.getByLabel('QR ou code de retrait du client'),token);
 const openButton=page.getByRole('button',{name:'Ouvrir la session'});
 // Écran qui refuse la saisie avant toute requête (bouton inactif) : refus visible, aucune requête émise.
 if(!(await openButton.isEnabled().catch(()=>false)))return {opened:false,tone:'critical',text:'bouton Ouvrir la session inactif (saisie refusée par l’écran)',no_request:true};
 await humanClick(null,openButton);
 const tone=await page.locator('[data-pickup-feedback]').getAttribute('data-tone',{timeout:15000}).catch(()=>null);
 return {opened:await page.locator('[data-pickup-active-zone]').isVisible(),tone,text:((await page.locator('[data-pickup-feedback]').textContent().catch(()=>''))||'').trim().slice(0,120)};
}
async function scanScreen(page,code){
 const input=page.getByLabel('Scanner un article du client');
 await humanFill(null,input,code);await humanPress(null,input,'Enter');
 await page.waitForFunction(()=>document.querySelector('[data-pickup-feedback]')?.textContent,null,{timeout:15000});
 return {tone:await page.locator('[data-pickup-feedback]').getAttribute('data-tone'),text:((await page.locator('[data-pickup-feedback]').textContent())||'').trim().slice(0,120),
  counter:((await page.locator('[data-pickup-counter]').textContent())||'').trim()};
}
async function confirmScreen(page){
 await humanClick(null,page.getByRole('button',{name:'Confirmer la remise'}));
 await page.locator('[data-pickup-open-zone]').waitFor({state:'visible',timeout:20000});
}
async function cancelScreen(page){
 await humanClick(null,page.getByRole('button',{name:/Annuler/}));
 await page.locator('[data-pickup-open-zone]').waitFor({state:'visible',timeout:20000});
}
module.exports={BASE,SESSION_WRITE,allowSessionWrites,remainingByItem,scanCodesForOrder,credentialFor,openSessionScreen,openOnCurrentScreen,scanScreen,confirmScreen,cancelScreen};
