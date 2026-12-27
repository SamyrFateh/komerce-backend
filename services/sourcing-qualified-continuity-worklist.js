/** @komerce-arch-lite
 * @role sourcing-qualified-continuity-worklist
 * @domain sourcing
 * @layer service
 * @owner backend-core
 * @purpose Liste paginée des offres nécessitant une action de continuité.
 * @db-read products, product_skus, suppliers
 * @db-write none
 * @impact-areas sourcing, admin-dashboard
 */
'use strict';
const db=require('../db');
const {loadScope,review}=require('./sourcing-qualified-continuity-write');
const fail=(code,status=400)=>Object.assign(Error(code),{code,status});
function parsePage(query={}){
 const raw=query.limit??25;
 if(!/^\d+$/.test(String(raw))||!Number.isSafeInteger(Number(raw))||Number(raw)<1||Number(raw)>50)throw fail('CONTINUITY_PAGE_LIMIT_INVALID');
 const a=query.after_product_ref??null,b=query.after_sku??null;
 if((a===null)!==(b===null)||[a,b].some(v=>v!==null&&(typeof v!=='string'||!v.trim()||v.length>300)))throw fail('CONTINUITY_PAGE_CURSOR_INVALID');
 return {limit:Number(raw),after_product_ref:a,after_sku:b};
}
async function inspect(client,row,now){
 const scope=await loadScope(client,row.product_ref,row.sku);
 const result=await review(client,scope,now);
 // Reuse the canonical decision; the list never approves an observation.
 const c=result.continuity;
 return {state:c.state,reason:c.reason,sellable:c.sellable,alert:c.alert,expires_at:c.expires_at??null,
  observed_at:result.observed_at,purchase_price:result.purchase_price,currency:result.currency,stock_available:result.stock_available};
}
async function listPage(client,query={}, {inspectFn=inspect,now=new Date().toISOString()}={}){
 const page=parsePage(query);
 const {rows}=await client.query(`SELECT DISTINCT ON (p.product_ref,k.sku) p.product_ref,k.sku,
   COALESCE(exact.name,assigned.name) AS supplier_name
 FROM product_skus k JOIN products p ON p.id=k.product_id
 LEFT JOIN suppliers assigned ON assigned.id=p.procurement_supplier_id
 LEFT JOIN suppliers exact ON exact.id::text=k.supplier_order_identity->'payload'->>'supplier_id'
 WHERE k.is_active=TRUE AND p.product_ref IS NOT NULL AND k.sku IS NOT NULL
   AND (k.supplier_order_identity->>'provider' IN ('local','whatsapp') OR
        (k.supplier_order_identity IS NULL AND assigned.platform IN ('local','whatsapp')))
   AND ($1::text IS NULL OR (p.product_ref,k.sku)>($1,$2))
 ORDER BY p.product_ref,k.sku,k.id LIMIT $3`,[page.after_product_ref,page.after_sku,page.limit+1]);
 const result=[];
 for(const row of rows.slice(0,page.limit)){
  let verdict;
  try {verdict=await inspectFn(client,row,now);}
  catch(e){
   // Only explicit business refusals are converted to a suspended offer; SQL errors remain errors.
   if(![400,404,409].includes(e?.status)||!/^CONTINUITY_[A-Z_]+$/.test(e?.code||''))throw e;
   verdict={state:'SUSPENDED',sellable:false,alert:true,reason:e.code};
  }
  result.push({product_ref:row.product_ref,sku:row.sku,supplier_name:row.supplier_name??null,...verdict});
 }
 const last=result.at(-1);
 return {items:result,next_cursor:rows.length>page.limit?{after_product_ref:last.product_ref,after_sku:last.sku}:null,
  evaluated_at:now,scope:'local_whatsapp_sourcing_offers',summary_scope:'page_only',
  summary:{total:result.length,alerts:result.filter(x=>x.alert).length,suspended:result.filter(x=>!x.sellable).length}};
}
async function list(query){const c=await db.getClient();try{await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');const result=await listPage(c,query);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}}
module.exports={list,listPage,parsePage,inspect};
