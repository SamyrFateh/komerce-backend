/** @komerce-arch-lite
 * @role g6-relay-receipt-scan
 * @domain logistics
 * @layer script
 * @owner backend-core
 * @purpose V35 : réception relais par scan des étiquettes ARTICLE de la KOMBOX (geste écran), partagée par RELAY_RECEIPT, N19 et N20.
 * @impact-areas staging-only, logistics
 * @db-read hub_scan_labels, hub_scan_label_box_scans, international_shipment_hub_units, hub_purchase_allocations, hub_physical_units
 */
'use strict';
const SCAN_FIELD='input[data-relay-scan]';
const SCANNED_LIST='[data-relay-scanned] li';
/** Lecture seule : les codes des étiquettes ARTICLE placées dans les KOMBOX de l'expédition, pour le relais (ce que le lecteur tape). */
async function articleCodesForShipment(db,shipmentId,relaisId){
 const {rows}=await db.query(
  `SELECT a.order_item_id::text AS order_item_id,l.qr_value AS code,bs.box_unit_id::text AS box_unit_id,b.reference AS box_reference,bl.short_alias AS box_code
     FROM hub_scan_labels l
     JOIN hub_purchase_allocations a ON a.id=l.allocation_id
     JOIN hub_scan_label_box_scans bs ON bs.label_id=l.id AND bs.removed_at IS NULL
     JOIN international_shipment_hub_units h ON h.physical_unit_id=bs.box_unit_id AND h.shipment_id=$1
     JOIN hub_physical_units b ON b.id=bs.box_unit_id
     LEFT JOIN hub_scan_labels bl ON bl.physical_unit_id=b.id AND bl.target_type='COMBOX' AND bl.market_id=l.market_id AND bl.relais_id=l.relais_id
    WHERE l.target_type='ARTICLE' AND l.relais_id=$2
    ORDER BY a.order_item_id,l.unit_number`,[shipmentId,relaisId]);
 return rows;
}
/** Choisit les étiquettes à scanner : toutes, ou `omitPerItem` en moins par ligne. Retourne aussi les quantités attendues par ligne. */
function planScans(rows,{omitPerItem=0,omitLast=0}={}){
 if(!Array.isArray(rows)||!rows.length)throw Error('G6_RELAY_RECEIPT_SCAN_NO_LABELS');
 const byItem=new Map();
 for(const r of rows){if(!byItem.has(r.order_item_id))byItem.set(r.order_item_id,[]);byItem.get(r.order_item_id).push(r.code)}
 const codes=[],lines=[];
 for(const [itemId,list] of byItem){
  const take=list.length-omitPerItem;
  if(take<0)throw Error('G6_RELAY_RECEIPT_SCAN_OMIT_TOO_MANY');
  codes.push(...list.slice(0,take));
  lines.push({order_item_id:itemId,expected:list.length,received_qty:take,codes:list.slice(0,take)});
 }
 // omitLast : un seul article manquant dans toute l'expédition (écart N20) ; le dernier code planifié n'est pas scanné.
 for(let n=0;n<omitLast;n++){
  const dropped=codes.pop();
  if(dropped===undefined)throw Error('G6_RELAY_RECEIPT_SCAN_OMIT_TOO_MANY');
  const line=lines.find(l=>l.codes.includes(dropped));line.codes=line.codes.filter(c=>c!==dropped);line.received_qty-=1;
 }
 return {codes,lines,box:singleBox(rows)};
}
/** Les recettes actuelles portent sur une KOMBOX. Refus explicite si le scope est différent. */
function singleBox(rows){
 const first=rows[0];
 if(!first?.box_unit_id||!first.box_reference||!first.box_code)return null;
 if(!rows.every(r=>r.box_unit_id===first.box_unit_id&&r.box_reference===first.box_reference&&r.box_code===first.box_code))return null;
 return {reference:first.box_reference,code:first.box_code};
}
async function scanBoxOnCard(page,card,box,{humanFill,humanPress}){
 if(!box)throw Error('G6_RELAY_RECEIPT_SINGLE_BOX_LABEL_REQUIRED');
 const field=page.locator('[data-relay-box-scan]');
 await humanFill(null,field,box.code);
 await humanPress(null,field,'Enter');
 const active=card.locator('[data-relay-active-box]');
 await active.waitFor({state:'visible',timeout:15000});
 if((await active.textContent())!=='Contrôle physique · '+box.reference)throw Error('G6_RELAY_RECEIPT_WRONG_ACTIVE_BOX');
}
/** Geste : taper chaque étiquette dans le lecteur puis Entrée ; vérifie que la liste scannée grandit à chaque article. */
async function scanArticlesOnCard(card,codes,{humanFill,humanPress}){
 const field=card.locator(SCAN_FIELD);
 for(let i=0;i<codes.length;i++){
  await humanFill(null,field,codes[i]);
  await humanPress(null,field,'Enter');
  await card.locator(SCANNED_LIST).nth(i).waitFor({state:'visible',timeout:15000});
 }
 const shown=await card.locator(SCANNED_LIST).count();
 if(shown!==codes.length)throw Error('G6_RELAY_RECEIPT_SCAN_COUNT_MISMATCH');
}
const sameBody=(body,proof,codes,extra={})=>!!body&&body.proof_ref===proof&&Object.entries(extra).every(([k,v])=>body[k]===v)&&Array.isArray(body.scanned_labels)&&
 body.scanned_labels.length===codes.length&&[...body.scanned_labels].sort().join('|')===[...codes].sort().join('|')&&body.lines===undefined;
module.exports={SCAN_FIELD,SCANNED_LIST,articleCodesForShipment,planScans,scanBoxOnCard,scanArticlesOnCard,sameBody};
