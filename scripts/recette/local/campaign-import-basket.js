/** @komerce-arch-lite
 * @role g6-local-import-basket
 * @domain checkout
 * @layer script
 * @owner backend-core
 * @purpose Resolve exact market-specific contract supplier SKU baskets without external calls.
 * @impact-areas recette, catalog, purchasing
 */
'use strict';
const check=(v,c)=>{if(!v)throw Error(c)};
const sig=v=>JSON.stringify(Object.entries(v||{}).filter(([,x])=>x!=null).map(([k,x])=>[k,String(x)]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0));
const unitKey=x=>x.product_id+'|'+sig(x.variant_combo);
// C04 has a different authority from fixed-quote API imports: the sold
// identity, exact qualified source and approved continuity precede checkout.
function selectQualifiedC04(rows){
 const pool=rows.filter(x=>['local','whatsapp'].includes(x.supplier_platform)&&x.qualified===true&&x.supplier_id&&x.product_id&&x.sku_id&&x.supplier_unit_ref&&x.system_key!=='central_hub'&&Number(x.available)>=1&&Number(x.supplier_unit_price)>0&&/^[A-Z]{3}$/.test(x.supplier_currency||'')&&Number(x.unit_price)>0).sort((a,b)=>a.product_ref.localeCompare(b.product_ref)||a.sku_id.localeCompare(b.sku_id));
 check(new Set(pool.map(unitKey)).size===pool.length,'LOCAL_C04_AMBIGUOUS_UNIT');
 for(const a of pool)for(const z of pool){
  if(a.supplier_id===z.supplier_id||a.product_id===z.product_id)continue;
  const c=pool.find(c=>c.supplier_id!==a.supplier_id&&c.supplier_id!==z.supplier_id&&c.product_id!==a.product_id&&c.product_id!==z.product_id);
  if(c)return [a,z,c].map(x=>({...x,quantity:1,fulfillment_source:'IMPORT'}));
 }
 throw Error('LOCAL_C04_THREE_QUALIFIED_SELLERS_REQUIRED');
}
async function inspectQualifiedC04({db,req,market}){
 check(market==='KM','LOCAL_C04_MARKET_SCOPE');
 const {readSellable}=req('./scripts/recette/canonical/m03-prereq');
 const {resolveSupplierSource,SOURCE_STATUS}=req('./services/supplier-source-resolution');
 const {checkQualifiedCheckout}=req('./services/checkout-qualified-supplier-guard');
 const {evaluateCanonicalProcurementReadiness}=req('./services/suppliers/canonical-unit-purchasing-gate');
 const products=(await readSellable(db,market)).filter(p=>p.local_available<1&&p.import_ready&&p.source_key?.startsWith('supplier:'));
 const pool=[];
 for(const p of products){
  const {rows}=await db.query(`SELECT p.id product_id,p.product_ref,k.id sku_id,k.variant_combo,k.stock available,k.supplier_unit_ref,k.supplier_order_identity
   FROM products p JOIN product_skus k ON k.product_id=p.id AND k.is_active AND k.source='SUPPLIER' AND k.stock>0
   WHERE p.id=$1 AND k.supplier_order_identity->>'provider' IN ('local','whatsapp')
   AND NOT EXISTS(SELECT 1 FROM local_stock ls JOIN markets m ON m.id=ls.market_id WHERE ls.product_id=p.id AND m.code=$2 AND ls.location='KM_MAIN' AND ls.commercial_exposure='ENABLED') ORDER BY k.id`,[p.id,market]);
  for(const row of rows){
   const identity=row.supplier_order_identity,sid=identity?.payload?.supplier_id;
   if(!sid||!row.supplier_unit_ref)continue;
   const source=await resolveSupplierSource(db,{productId:p.id,provider:identity.provider,requiredSupplierId:sid});
   if(source.status!==SOURCE_STATUS.RESOLVED||source.mapping?.supplier_id!==sid||source.mapping.system_key==='central_hub')continue;
   const approved=await checkQualifiedCheckout({client:db,items:[{product_id:p.id,_resolved_sku_id:row.sku_id,quantity:1,_fulfillment_source:'IMPORT'}]});
   if(!approved.ok)continue;
   const ready=await evaluateCanonicalProcurementReadiness({productSkuId:row.sku_id,quantity:1,soldIdentity:identity,query:db.query.bind(db),adapters:{}});
   if(!ready.ready||ready.supplier_unit_ref!==row.supplier_unit_ref)continue;
   pool.push({product_id:row.product_id,product_ref:row.product_ref,sku_id:row.sku_id,variant_combo:row.variant_combo||{},supplier_id:sid,supplier_platform:source.mapping.platform,system_key:source.mapping.system_key,supplier_unit_ref:row.supplier_unit_ref,unit_price:p.price,supplier_unit_price:ready.money?.unit_price,supplier_currency:ready.money?.currency,available:Number(row.available),qualified:true});
  }
 }
 const basket=selectQualifiedC04(pool);
 // A qualified offer is not an executable local simulation. Reuse the
 // actual unchanged guard contract, not an invented successful eligibility.
 const runtime_admission=checkC04Admission(basket,req('./services/g6-local-recipe-scope-guard'));
 return {basket,qualified_candidates:pool.length,qualified_sellers:new Set(pool.map(x=>x.supplier_id)).size,expected_purchase_orders:3,scope:'READ_ONLY_CANDIDATES_NOT_EXECUTION',runtime_admission,execution_authorized:false};
}
function checkC04Admission(basket,guard){
 check(Array.isArray(basket)&&basket.length===3&&typeof guard?.assertPoRows==='function','LOCAL_C04_ADMISSION_CONTRACT');
 // Pure synthetic inputs: every ordinary PO scope fact is satisfied solely
 // to identify the provider-class refusal. These are never persisted or
 // supplied to an HTTP endpoint and do not attest a buyer or runtime.
 const buyer='C04-PURE-CONTRACT-BUYER';
 const decisions=basket.map(x=>{
  check(['local','whatsapp'].includes(x.supplier_platform),'LOCAL_C04_PROVIDER_SCOPE');
  const po={supplier_id:x.supplier_id,trigger_mode:'manual'};
  const row={line_id:x.sku_id,order_id:'C04-PURE-CONTRACT-ORDER',user_id:buyer,simulation_scope:guard.SCOPE,payment_mode:'cash_relais',payment_status:'paid',wallet_applied_kmf:0,buyer_marked:true,scope_event:true,supplier_id:x.supplier_id,supplier_active:true,supplier_deleted:false,supplier_system_key:null,provider:x.supplier_platform,supplier_platform:x.supplier_platform,supplier_unit_ref:x.supplier_unit_ref,product_sku_id:x.sku_id,quantity:x.quantity,supplier_unit_price:x.supplier_unit_price,supplier_currency:x.supplier_currency,external_execution:false};
  let code=null;
  try{guard.assertPoRows([row],po,{buyers:new Set([buyer.toLowerCase()])});}
  catch(e){code=e.code||e.message;}
  check(code==='LOCAL_RECIPE_FIXED_QUOTE_REQUIRED','LOCAL_C04_PROVIDER_ADMISSION_CONTRACT_CHANGED');
  return {sku_id:x.sku_id,provider:x.supplier_platform,admitted:false,code};
 });
 return {status:'BLOCKED',scope:'PURE_GUARD_CONTRACT_NOT_RUNTIME_PROOF',decisions,execution_authorized:false};
}
function selectImportBasket(rows,config,preferred='KPR-000165'){
 const pool=[...rows].sort((a,b)=>(a.product_ref===preferred?-1:0)-(b.product_ref===preferred?-1:0)||a.product_ref.localeCompare(b.product_ref)||a.sku_id.localeCompare(b.sku_id));
 check(new Set(pool.map(unitKey)).size===pool.length&&new Set(pool.map(x=>x.sku_id)).size===pool.length,'LOCAL_IMPORT_SKU_AMBIGUOUS');
 const bySupplier=new Map();
 for(const x of pool){const key=x.supplier_id+'|'+(x.supplier_currency||'');const list=bySupplier.get(key)||[];list.push(x);bySupplier.set(key,list);}
 let selected;
 if(config==='C01'){selected=pool.filter(x=>x.product_ref===preferred).slice(0,1);}
 else if(config==='C02'){selected=[...bySupplier.values()].find(x=>x.length>=3)?.slice(0,3);}
 else if(config==='C33'){
  outer33:for(const a of pool)for(const z of pool){
   if(a.product_id===z.product_id&&a.sku_id!==z.sku_id&&a.supplier_id===z.supplier_id&&a.supplier_currency===z.supplier_currency&&Object.keys(a.variant_combo||{}).length>0&&Object.keys(z.variant_combo||{}).length>0&&sig(a.variant_combo)!==sig(z.variant_combo)){selected=[a,z];break outer33;}
  }
 }
 else if(config==='C05'){
  // Fixed-quote subset of the mixed scenario. Never label a contractual
  // supplier as central Hub or substitute a fictitious supplier.
  outerMixed:for(const x of pool)for(const y of pool){
   if(x.supplier_id===y.supplier_id||x.product_id===y.product_id)continue;
   const z=pool.find(z=>z.supplier_id!==x.supplier_id&&z.supplier_id!==y.supplier_id&&z.product_id!==x.product_id&&z.product_id!==y.product_id);
   if(z){selected=[x,y,z];break outerMixed;}
  }
 }
 else if(config==='C03'){
  const groups=[...bySupplier.values()];
  // Search all legitimate supplier/product combinations; do not conclude that
  // a fixture is missing merely because the first group cannot supply it.
  outer:for(let i=0;i<groups.length;i++){
   const first=groups[i],products=[...new Map(first.map(x=>[x.product_id,x])).values()];
   for(let j=0;j<products.length;j++)for(let k=j+1;k<products.length;k++){
    const pair=[products[j],products[k]],used=new Set(pair.map(x=>x.product_id));
    for(let b=0;b<groups.length;b++)for(let c=b+1;c<groups.length;c++){
     if(b===i||c===i||new Set([first[0].supplier_id,groups[b][0].supplier_id,groups[c][0].supplier_id]).size!==3)continue;
     for(const x of groups[b]){if(used.has(x.product_id))continue;const y=groups[c].find(y=>!used.has(y.product_id)&&y.product_id!==x.product_id);if(y){selected=[...pair,x,y];break outer;}}
    }
   }
  }
 }
 const wanted={C01:1,C02:3,C03:4,C05:3,C33:2}[config];
 check(wanted&&selected?.length===wanted,'LOCAL_IMPORT_PREREQ_MISSING_'+config);
 check(new Set(selected.map(x=>x.supplier_id)).size===(['C03','C05'].includes(config)?3:1),'LOCAL_IMPORT_SUPPLIER_COUNT');
 if(['C03','C05'].includes(config))check(new Set(selected.map(x=>x.product_id)).size===wanted,'LOCAL_IMPORT_PRODUCT_COUNT');
 return selected.map(x=>({...x,quantity:1,fulfillment_source:'IMPORT'}));
}
async function resolveImportBasket({db,req,market,config,getDetail,quantity=1}){
 check(quantity===1||(config==='C01'&&quantity===2),'LOCAL_IMPORT_QUANTITY_SCOPE');
 const {readSellable}=req('./scripts/recette/canonical/m03-prereq');
 const {resolveSupplierSource,SOURCE_STATUS}=req('./services/supplier-source-resolution');
 const {checkQualifiedCheckout}=req('./services/checkout-qualified-supplier-guard');
 const {readCanonicalUnitLocalSnapshot}=req('./services/suppliers/canonical-unit-purchasing-gate');
 check(typeof readCanonicalUnitLocalSnapshot==='function','LOCAL_IMPORT_SNAPSHOT_RUNTIME_REQUIRED');
 const candidates=(await readSellable(db,market)).filter(p=>p.local_available<1&&p.import_ready&&p.source_key?.startsWith('supplier:'));
 const pool=[];
 for(const p of candidates){
  const {rows}=await db.query("SELECT p.id product_id,p.product_ref,p.name,k.id sku_id,k.variant_combo,k.stock available,k.supplier_unit_ref,k.supplier_order_identity FROM products p JOIN product_skus k ON k.product_id=p.id AND k.is_active AND k.source='SUPPLIER' AND k.stock>0 WHERE p.id=$1 ORDER BY k.id",[p.id]);
  if(!rows.length)continue;
  if(config==='C33'){
   if(rows.length<2)continue;
   const lane=await db.query("SELECT 1 FROM local_stock ls JOIN markets m ON m.id=ls.market_id WHERE ls.product_id=$1 AND m.code=$2 AND ls.location='KM_MAIN' AND ls.commercial_exposure='ENABLED'",[p.id,market]);
   if(lane.rows.length)continue; // zero exposed stock is REVIEW_REQUIRED, not IMPORT
  }
  const detail=await getDetail(p.id);
  if(!Array.isArray(detail?.sellable_units))throw Error('LOCAL_IMPORT_PUBLIC_DETAIL_INVALID');
  for(const row of rows){
   const identity=row.supplier_order_identity;
   if(!identity?.provider||['local','whatsapp','ebay'].includes(identity.provider)||!row.supplier_unit_ref)continue;
   const source=await resolveSupplierSource(db,{productId:p.id,provider:identity.provider,...(['local','whatsapp'].includes(identity.provider)?{requiredSupplierId:identity.payload?.supplier_id||null}:{})});
   if(source.status!==SOURCE_STATUS.RESOLVED||!source.mapping?.supplier_id||source.mapping.system_key==='central_hub')continue;
   const units=detail.sellable_units.filter(u=>u.sku_id===row.sku_id&&u.stock_status==='AVAILABLE'&&Number(u.available_quantity)>=quantity&&sig(u.option_values)===sig(row.variant_combo));
   if(units.length!==1)continue;
   const gate=await checkQualifiedCheckout({client:db,items:[{product_id:p.id,_resolved_sku_id:row.sku_id,quantity,_fulfillment_source:'IMPORT'}]});
   if(gate.ok!==true)continue;
   const snapshot=await readCanonicalUnitLocalSnapshot({productSkuId:row.sku_id,quantity,soldIdentity:identity,query:db.query.bind(db)});
   if(!snapshot.snapshot_valid||snapshot.supplier_unit_ref!==row.supplier_unit_ref||snapshot.live_preflight_performed!==false||snapshot.place_order_invoked!==false)continue;
   pool.push({product_id:row.product_id,product_ref:row.product_ref,name:row.name,sku_id:row.sku_id,variant_combo:row.variant_combo||{},supplier_id:source.mapping.supplier_id,supplier_name:source.mapping.supplier_name,supplier_platform:source.mapping.platform,supplier_unit_ref:row.supplier_unit_ref,unit_price:p.price,supplier_unit_price:snapshot.money.unit_price,supplier_currency:snapshot.money.currency,snapshot_provenance:snapshot.provenance,available:Number(row.available)});
  }
 }
 return selectImportBasket(pool,config).map(x=>({...x,quantity}));
}
function matchesBasket(body,basket,relay,quote,{partial=false}={}){
 if(!Array.isArray(body?.items)||body.items.length===0||body.items.length>basket.length||(!partial&&body.items.length!==basket.length)||body.payment_mode!=='cash_relais'||body.use_wallet||(relay!==undefined&&body.relais_id!==relay)||(quote!==undefined&&Number(body.expected_total_kmf)!==quote))return false;
 const seen=new Set();
 return body.items.every(i=>{const key=unitKey(i),f=basket.find(x=>unitKey(x)===key);if(!f||seen.has(key)||Number(i.quantity)!==f.quantity)return false;seen.add(key);return true;});
}
function assertBasketOrder(rows,basket){
 check(rows.length===basket.length&&new Set(rows.map(r=>r.sku_id)).size===rows.length,'LOCAL_IMPORT_ORDER_LINE_COUNT');
 check(basket.every(b=>rows.some(r=>r.product_id===b.product_id&&r.sku_id===b.sku_id&&Number(r.quantity)===b.quantity&&r.fulfillment_source===b.fulfillment_source)),'LOCAL_IMPORT_ORDER_LINE_DRIFT');
 return true;
}
function groupPurchaseLines(rows,basket,orderId,market){
 check(rows.length===basket.length&&new Set(rows.map(x=>x.id)).size===rows.length&&new Set(rows.map(x=>x.product_sku_id)).size===basket.length,'LOCAL_IMPORT_PURCHASE_LINE_COUNT');
 const grouped=new Map();
 for(const r of rows){
  const b=basket.find(x=>x.sku_id===r.product_sku_id);
  check(b&&r.order_id===orderId&&r.market===market&&r.supplier_id===b.supplier_id&&Number(r.quantity)===b.quantity&&r.supplier_unit_ref===b.supplier_unit_ref&&!r.purchase_order_id&&r.procurement_hub_ref,'LOCAL_IMPORT_PURCHASE_LINE_DRIFT');
  const key=r.supplier_id+'|'+r.procurement_hub_ref;
  if(!grouped.has(key))grouped.set(key,{supplier_id:r.supplier_id,supplier_name:b.supplier_name,procurement_hub_ref:r.procurement_hub_ref,line_ids:[],lines:[]});
  const g=grouped.get(key);g.line_ids.push(r.id);g.lines.push(r);
 }
 const groups=[...grouped.values()].map(g=>({...g,line_ids:g.line_ids.sort()}));
 check(groups.length===new Set(basket.map(x=>x.supplier_id)).size,'LOCAL_IMPORT_HUB_GROUP_DRIFT');
 return groups;
}
module.exports={selectImportBasket,resolveImportBasket,matchesBasket,assertBasketOrder,groupPurchaseLines,selectQualifiedC04,inspectQualifiedC04,checkC04Admission};
