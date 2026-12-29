/** @komerce-arch-lite
 * @role catalog-sheet-revision-variants
 * @domain catalog
 * @layer service
 * @owner catalog
 * @purpose Planifier les variantes manuelles post-visa et appliquer via les writers existants.
 * @db-read products, sourcing_candidates, suppliers, product_skus, supplier_local_offers, order_items, purchase_lines, local_stock_variants, local_stock_allocations, local_stock, market_delegation_audit
 * @db-write none
 * @db-txn caller_owned
 */
'use strict';
const {createHash}=require('node:crypto');
const err=(code,message,status=409)=>Object.assign(new Error(message),{code,status});
const denied=()=>err('revision_variants_scope','Variantes : utilisez le Sourcing pour cette origine ou structure.');
const key=o=>JSON.stringify(Object.entries(o||{}).sort(([a],[b])=>a.localeCompare(b)));
const normalized=s=>String(s||'').trim().toLocaleLowerCase('fr');
const validText=(s,max)=>typeof s==='string'&&s.trim().length>0&&s.trim().length<=max;
const stockZero=n=>n!==null&&n!==undefined&&Number(n)===0;

async function state(q,row,lock=false){
  if(!row.candidate_id||!row.supplier_id||!['local','whatsapp'].includes(row.supplier_platform))return null;
  const {rows:[source]}=await q.query(`SELECT c.id,c.candidate_ref,c.normalized_source_contract AS contract,c.supplier_id,s.platform,s.owner_scope,s.owner_market_id,p.inventory_model,p.has_variants
    FROM sourcing_candidates c JOIN suppliers s ON s.id=c.supplier_id JOIN products p ON p.id=c.product_id
    WHERE c.id=$1 AND c.product_id=$2 AND c.supplier_id=$3 AND c.state='imported_to_catalog' AND s.is_active=TRUE AND s.deleted_at IS NULL
      AND s.system_key IS DISTINCT FROM 'central_hub' ${lock?'FOR UPDATE OF c,s':''}`,[row.candidate_id,row.id,row.supplier_id]);
  if(!source||source.inventory_model!=='SKU'||String(source.contract?.schema_version)!=='2')return null;
  const axes=source.contract.option_axes,units=source.contract.sellable_units;
  if(!Array.isArray(axes)||axes.length>5||Boolean(axes.length)!==Boolean(source.has_variants)||!Array.isArray(units)||!units.length||axes.some(a=>!validText(a.key,50)||['__proto__','constructor','prototype'].includes(a.key)||!Array.isArray(a.values))||new Set(axes.map(a=>a.key)).size!==axes.length)return null;
  const {rows:skus}=await q.query(`SELECT id,sku,supplier_sku,supplier_unit_ref,supplier_order_identity,source,variant_combo,stock,price_kmf,is_active
    FROM product_skus WHERE product_id=$1 ORDER BY id ${lock?'FOR UPDATE':''}`,[row.id]);
  const {rows:offers}=await q.query(`SELECT id,sku_id,supplier_id,market_id,status,unit_price::float8 AS unit_price,currency,quantity_available,proof_ref
    FROM supplier_local_offers WHERE product_id=$1 ORDER BY id ${lock?'FOR UPDATE':''}`,[row.id]);
  if(source.owner_scope==='market'?offers.some(o=>o.market_id!==source.owner_market_id||o.supplier_id!==source.supplier_id):offers.length>0)return null;
  const active=skus.filter(k=>k.is_active===true);
  if(!active.length||skus.some(k=>!validText(k.sku,200)||k.source!=='SUPPLIER')||active.some(k=>(axes.length?(!k.variant_combo||Object.keys(k.variant_combo).length!==axes.length||axes.some(a=>!Object.hasOwn(k.variant_combo,a.key)||!a.values.includes(k.variant_combo[a.key]))):k.variant_combo!==null)||
    units.filter(u=>u.is_active!==false&&u.supplier_sku===k.supplier_sku&&u.supplier_unit_ref===k.supplier_unit_ref&&u.supplier_order_identity?.provider===source.platform&&u.supplier_order_identity?.payload?.supplier_id===source.supplier_id&&key(u.option_values)===key(k.variant_combo)).length!==1)||
    units.filter(u=>u.is_active!==false).length!==active.length)return null;
  const token=createHash('sha256').update(JSON.stringify({source,skus,offers})).digest('hex');
  return {source,skus,offers,token};
}
function view(s){
  if(!s)return null;
  const {source,skus,offers}=s;
  const terms=additionTerms(source,skus,offers);
  return {token:s.token,axes:source.contract.option_axes.map(a=>a.key),
    items:skus.filter(k=>k.is_active).map(k=>({id:k.id,label:Object.values(k.variant_combo||{}).join(' · ')||'Modèle unique',sku:k.sku,retirable:stockZero(k.stock)&&stockZero(source.contract.sellable_units.find(u=>u.supplier_sku===k.supplier_sku)?.stock_available)&&offers.filter(o=>o.sku_id===k.id).every(o=>stockZero(o.quantity_available))})),
    add_terms:terms?{price:terms.price,currency:terms.currency}:null};
}
function additionTerms(source,skus,offers){
  const c=source.contract,active=c.sellable_units.filter(u=>u.is_active!==false);
  if(skus.some(k=>k.is_active&&k.price_kmf!=null))return null;
  if(typeof c.purchase_price!=='number'||!(c.purchase_price>0)||!Number.isFinite(c.purchase_price)||!validText(c.currency,3)||
    active.some(u=>u.purchase_price!==c.purchase_price||u.currency!==c.currency))return null;
  if(source.owner_scope==='market'){
    const own=offers.filter(o=>o.supplier_id===source.supplier_id&&o.market_id===source.owner_market_id&&o.status==='APPROVED'&&skus.some(k=>k.id===o.sku_id&&k.is_active));
    if(own.length!==skus.filter(k=>k.is_active).length||!own.length||own.some(o=>o.unit_price!==own[0].unit_price||o.currency!==own[0].currency)||!(own[0].unit_price>0))return null;
    return {price:own[0].unit_price,currency:own[0].currency,sourcePrice:c.purchase_price,sourceCurrency:c.currency};
  }
  if(offers.length)return null; // mixed circuits: separate sourcing decision
  return {price:c.purchase_price,currency:c.currency,sourcePrice:c.purchase_price,sourceCurrency:c.currency};
}
function plan(s,changes,token){
  if(!s)throw denied();
  if(token!==s.token)throw err('revision_variants_conflict','Les variantes ou conditions fournisseur ont changé. Rechargez la fiche.');
  if(!Array.isArray(changes)||!changes.length||changes.length>20)throw err('revision_variants_invalid','Décisions de variantes invalides.',422);
  const {source,skus,offers}=s,c=source.contract;
  const axes=c.option_axes.map(a=>({...a,values:[...a.values]})),units=c.sellable_units.map(u=>({...u})),adds=[],retires=[],seen=new Set();
  if(!axes.length){
    const first=changes.find(a=>a?.action==='ADD');
    const chosen=first?.combo&&Object.keys(first.combo);
    if(!chosen||chosen.length!==1||!['Couleur','Taille','Modèle'].includes(chosen[0]))throw err('revision_variants_invalid','Choisissez un axe de variante.',422);
    axes.push({key:chosen[0],values:[]});
  }
  for(const a of changes){
    if(!a||typeof a!=='object'||Array.isArray(a))throw err('revision_variants_invalid','Décision invalide.',422);
    if(a.action==='RETIRE'){
      if(Object.keys(a).some(k=>!['action','sku_id'].includes(k)))throw err('revision_variants_invalid','Champs de retrait invalides.',422);
      const k=skus.find(k=>k.id===a.sku_id&&k.is_active);
      const u=units.find(u=>u.supplier_sku===k?.supplier_sku&&u.is_active!==false);
      if(!k||!u||seen.has(k.id)||!stockZero(k.stock)||!stockZero(u.stock_available)||offers.filter(o=>o.sku_id===k.id).some(o=>!stockZero(o.quantity_available)))throw err('revision_variant_in_use','Retrait refusé : variante inconnue, doublon ou disponibilité non nulle.');
      seen.add(k.id);u.is_active=false;retires.push(k);
    }else if(a.action==='ADD'){
      if(Object.keys(a).some(k=>!['action','combo','reference','proof'].includes(k))||!validText(a.reference,120)||!validText(a.proof,200)||!a.combo||typeof a.combo!=='object'||Array.isArray(a.combo)||
        Object.keys(a.combo).length!==axes.length||axes.some(x=>!Object.hasOwn(a.combo,x.key)||!validText(a.combo[x.key],50)))throw err('revision_variants_invalid','Renseignez chaque choix, la référence fournisseur et le justificatif.',422);
      const terms=additionTerms(source,skus,offers);if(!terms)throw err('revision_variant_cost','Conditions différentes : qualifiez la nouvelle offre au Sourcing.');
      const reference=a.reference.trim(),combo=Object.fromEntries(axes.map(x=>[x.key,x.values.find(v=>normalized(v)===normalized(a.combo[x.key]))||a.combo[x.key].trim()]));
      const folded=o=>key(Object.fromEntries(Object.entries(o||{}).map(([k,v])=>[k,normalized(v)])));
      if(skus.some(k=>[k.supplier_sku,k.supplier_unit_ref].some(x=>normalized(x)===normalized(reference))||folded(k.variant_combo)===folded(combo))||
        units.some(u=>[u.supplier_sku,u.supplier_unit_ref].some(x=>normalized(x)===normalized(reference))||folded(u.option_values)===folded(combo)))throw err('revision_variant_duplicate','Ce choix ou cette référence a déjà une identité. Ne la réutilisez pas.');
      for(const ax of axes){if(!ax.values.includes(combo[ax.key]))ax.values.push(combo[ax.key]);}
      const unit={supplier_sku:reference,supplier_unit_ref:reference,option_values:combo,stock_available:0,purchase_price:terms.sourcePrice,currency:terms.sourceCurrency,is_active:true,media_refs:[],
        supplier_order_identity:{provider:source.platform,version:1,payload:{supplier_id:source.supplier_id,supplier_unit_ref:reference}}};
      units.push(unit);adds.push({unit,proof:a.proof.trim(),terms});
    }else throw err('revision_variants_invalid','Action variante inconnue.',422);
  }
  if(!source.has_variants&&(adds.length<2||retires.length!==1||retires[0].variant_combo!==null))throw err('revision_variant_default','Pour transformer un modèle unique, retirez-le et créez au moins deux variantes distinctes.');
  if(skus.filter(k=>k.is_active).length-retires.length+adds.length<1)throw err('revision_last_variant','Conservez au moins une variante.');
  // The canonical current source list must not contain retired units: full re-promotion
  // otherwise reactivates them. Preserve their entire previous record in the source audit.
  const next={...c,option_axes:axes,sellable_units:units.filter(u=>!retires.some(k=>k.supplier_sku===u.supplier_sku))};
  return {adds,retires,next};
}
async function checkRetirements(q,productId,p){
  for(const k of p.retires){
    // Historical records remain untouched; conservatively block any past/active use, even legacy unallocated order lines.
    const {rows:[used]}=await q.query(`SELECT (EXISTS(SELECT 1 FROM order_items WHERE sku_id=$1 OR (product_id=$2 AND sku_id IS NULL))
      OR EXISTS(SELECT 1 FROM purchase_lines WHERE product_sku_id=$1)
      OR EXISTS(SELECT 1 FROM local_stock_variants WHERE sku_id=$1)
      OR EXISTS(SELECT 1 FROM local_stock WHERE product_id=$2 AND qty_physical<>0 AND NOT EXISTS(SELECT 1 FROM local_stock_variants v WHERE v.local_stock_id=local_stock.id))
      OR EXISTS(SELECT 1 FROM local_stock_allocations WHERE sku_id=$1)
      OR EXISTS(SELECT 1 FROM market_delegation_audit WHERE action='LOCAL_STOCK_RECEIPT' AND payload_after->>'sku_id'=($1::uuid)::text)) AS blocked`,[k.id,productId]);
    if(!used||used.blocked!==false)throw err('revision_variant_in_use','Variante déjà utilisée ou réservée : retrait refusé.');
  }
}
async function apply(q,row,s,p,actor,marketActor){
  await checkRetirements(q,row.id,p);
  const promotion=require('./catalog-promotion'),sourceActions=require('./sourcing-candidate-actions'),skuService=require('./product-sku-service');
  promotion.validateForPromotion(p.next);
  const local=s.source.owner_scope==='market';
  if(local!==Boolean(marketActor))throw denied();
  for(const added of p.adds){
    const id=await promotion.appendRevisionSupplierSku(q,row.id,added.unit,p.next.option_axes);
    if(local){
      const suppliers=require('./market-supplier-service');
      const offer=await suppliers.attach(q,marketActor,s.source.supplier_id,{sku_id:id,supplier_sku:added.unit.supplier_sku});
      await suppliers.confirm(q,marketActor,offer.local_offer_id,{unit_price:added.terms.price,currency:added.terms.currency,quantity_available:0,proof_ref:added.proof});
      await suppliers.approve(q,marketActor,offer.local_offer_id);
    }
  }
  for(const k of p.retires){const out=await skuService.deactivateProductSku(q,row.id,k.id);if(out.status!==200)throw err('revision_variants_conflict','Variante introuvable.');}
  if(!s.source.has_variants)await promotion.setRevisionHasVariants(q,row.id);
  if(p.adds.length)await skuService.assignMissingSkuCodes(q,row.id);
  await sourceActions.applyVariantRevisionSource(q,s.source,p.next,{added:p.adds.map(a=>({reference:a.unit.supplier_sku,proof:a.proof})),retired:p.retires.map(k=>({sku_id:k.id,reference:k.supplier_sku,previous_unit:s.source.contract.sellable_units.find(u=>u.supplier_sku===k.supplier_sku)}))},actor.id);
}
module.exports={state,view,plan,checkRetirements,apply};
