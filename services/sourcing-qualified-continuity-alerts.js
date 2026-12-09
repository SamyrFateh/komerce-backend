/** @komerce-arch-lite
 * @role sourcing-qualified-continuity-alerts
 * @domain sourcing
 * @layer service
 * @owner backend-core
 * @purpose Balayage de continuité et synchronisation via la frontière canonique des alertes.
 * @db-read products, product_skus
 * @db-write none
 * @impact-areas sourcing, alerts
 */
'use strict';
const {listPage}=require('./sourcing-qualified-continuity-worklist');
const {createAlert,syncContinuityAlert}=require('../utils/alerts');
const TYPE='supplier_offer_continuity';
function desired(row){
 if(typeof row?.sellable!=='boolean'||typeof row?.alert!=='boolean')throw Error('CONTINUITY_ALERT_VERDICT_INVALID');
 if(row.sellable&&!row.alert)return null;
 const reason=String(row.reason||row.state||'UNKNOWN');
 return {severity:row.sellable?'medium':'high',title:(row.sellable?'Offre à renouveler':'Offre suspendue')+' · '+row.product_ref+' / '+row.sku,
 description:'Fournisseur : '+(row.supplier_name||'Non renseigné')+' ; motif : '+reason+' ; échéance : '+(row.expires_at||'Non renseignée')};
}
async function sweep(client,{page=listPage,sync=syncContinuityAlert,now=new Date().toISOString(),maxPages=100}={}){
 const {rows:[lock]}=await client.query("SELECT pg_try_advisory_xact_lock(hashtext('komerce:supplier-offer-continuity-alerts')) AS locked");
 if(lock?.locked!==true)return {status:'already_running',scanned:0};
 let cursor=null;const stats={status:'complete',scanned:0,created:0,updated:0,resolved:0,unchanged:0,skipped:0};
 for(let i=0;i<maxPages;i++){
  const result=await page(client,{limit:50,...(cursor||{})},{now});
  if(result.scope!=='local_whatsapp_sourcing_offers'||!Array.isArray(result.items))throw Error('CONTINUITY_ALERT_SCOPE_INVALID');
  for(const row of result.items){
   const {rows}=await client.query(`SELECT k.id FROM product_skus k JOIN products p ON p.id=k.product_id
     WHERE p.product_ref=$1 AND k.sku=$2 AND p.is_active=TRUE AND k.is_active=TRUE`,[row.product_ref,row.sku]);
   if(rows.length>1)throw Error('CONTINUITY_ALERT_SKU_AMBIGUOUS');
   if(!rows.length){stats.skipped++;continue;}
   const result=await sync(client,{entityId:rows[0].id,type:TYPE,desired:desired(row),create:createAlert});
   if(!['created','updated','resolved','unchanged'].includes(result))throw Error('CONTINUITY_ALERT_RESULT_INVALID');
   stats.scanned++;stats[result]++;
  }
  if(!result.next_cursor)return stats;
  if(cursor&&JSON.stringify(cursor)===JSON.stringify(result.next_cursor))throw Error('CONTINUITY_ALERT_CURSOR_STALLED');
  cursor=result.next_cursor;
 }
 throw Error('CONTINUITY_ALERT_PAGE_CAP_REACHED'); // Never declare a partial scan successful.
}
async function run(db,options={}){
 const c=await db.getClient();try{
  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  const result=await sweep(c,options);await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
module.exports={desired,sweep,run};
