/** @komerce-arch-lite
 * @role c04-guided-oracles
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Independent read-only PostgreSQL oracles for the nine products and the 14 M06 steps; exact order, purchase order, box and shipment lineage; never writes, never infers.
 * @db-read orders, order_items, markets, products, product_skus, suppliers, product_suppliers, product_market_price_drafts, product_market_exposure, purchase_lines, purchase_orders, purchase_order_authorizations, hub_scan_labels, sourcing_candidates, manual_purchase_executions, supplier_execution_orders, supplier_execution_payments, cash_collections, cash_confirmation_controls, order_reference_unit_labels, order_reference_unit_receipts, hub_scan_label_box_scans, hub_physical_units, hub_box_custody_scans, international_shipments, international_shipment_hub_units, pickup_client_session_items, disputes, local_stock_allocations, local_stock, market_delegation_audit
 * @db-write none
 * @impact-areas recette, safety
 */
'use strict';
const {products,MARKETS,COST,step,need,err}=require('./model.cjs');
const rows=async(db,s,p)=>(await db.query(s,p)).rows;
/** Admission commerciale et achat d'un produit : lecture seule + contrôle d'achat natif. */
async function product(db,p,gate){
 if(!gate)gate=require('../../../../services/checkout-qualified-supplier-guard').checkQualifiedCheckout;
 const r=await rows(db,`SELECT p.id product_id,p.product_ref,p.lifecycle_status,p.is_active,p.is_available,p.inventory_model,EXISTS(SELECT 1 FROM sourcing_candidates c WHERE c.product_id=p.id AND c.state='imported_to_catalog') sourced,k.id sku_id,k.sku,k.is_active sku_active,k.stock,k.supplier_order_identity identity,
  s.id supplier_id,s.platform,s.system_key,s.auto_order,s.is_active supplier_active,d.status price_status,d.amount,d.currency,d.authorization_snapshot->>'activation_allowed' allowed,e.commercial_exposure
  FROM product_skus k JOIN products p ON p.id=k.product_id JOIN suppliers s ON s.id::text=k.supplier_order_identity->'payload'->>'supplier_id'
  LEFT JOIN markets m ON m.code=$2 LEFT JOIN product_market_price_drafts d ON d.product_id=p.id AND d.market_id=m.id LEFT JOIN product_market_exposure e ON e.product_id=p.id AND e.market_id=m.id
  WHERE k.supplier_unit_ref=$1`,[p.unit_ref,p.market]);
 if(!r.length)return {ok:false,missing:['PRODUIT_ABSENT'],facts:null};
 if(r.length>1)return {ok:false,missing:['PRODUIT_EN_DOUBLE'],facts:null};
 const x=r[0],miss=[];
 if(x.platform!=='local'||x.auto_order!==false||x.system_key!==null||x.supplier_active!==true||x.identity?.provider!=='local')miss.push('FOURNISSEUR_LOCAL');
 if(x.sku_active!==true||Number(x.stock)<2||!x.sku)miss.push('SKU');
 if(x.lifecycle_status!=='active'||!x.is_active||!x.is_available)miss.push('APPROBATION_CATALOGUE');
 if(x.inventory_model!=='SKU'||!x.sourced)miss.push('CERTIFICATION_CATALOGUE');
 if(x.price_status!=='LOCAL_ACTIVE'||x.currency!==p.currency||Number(x.amount)!==p.price||x.allowed!=='true')miss.push('PRIX_AUTORISE');
 if(x.commercial_exposure!=='ENABLED')miss.push('EXPOSITION');
 const g=await gate({client:db,items:[{product_id:x.product_id,_resolved_sku_id:x.sku_id,quantity:1,_fulfillment_source:'IMPORT'}]});
 if(g?.ok!==true)miss.push('CONTROLE_ACHAT:'+(g?.body?.reason||'REFUS'));
 delete x.identity;return {ok:!miss.length,missing:miss,facts:x};
}
/** La commande de la campagne : trouvée par ses références fournisseur, jamais par une saisie. */
async function findOrder(db,campaign,market,circuit='IMPORT'){
 const refs=products(campaign,market,circuit).map(p=>p.unit_ref);
 const r=await rows(db,`SELECT o.id,o.reference,o.status::text,count(*)::int n,count(DISTINCT k.supplier_unit_ref)::int distinct_n,(SELECT count(*)::int FROM order_items z WHERE z.order_id=o.id) total
  FROM orders o JOIN order_items i ON i.order_id=o.id JOIN product_skus k ON k.id=i.sku_id JOIN markets m ON m.id=o.market_id
  WHERE k.supplier_unit_ref=ANY($1::text[]) AND m.code=$2 GROUP BY o.id ORDER BY o.created_at`,[refs,market]);
 if(r.length>1)throw err('C04_COMMANDE_EN_DOUBLE');
 return r[0]||null;
}
async function verify(db,{campaign,market,stepId,bound,circuit='IMPORT'}){
 const s=step(stepId),ps=products(campaign,market,circuit),miss=[],bad=[],pg={};
 const n=ps.length,imp=ps.filter(p=>p.source==='IMPORT').length,loc=n-imp;
 const want=(v,c)=>{if(!v)miss.push(c);},never=(v,c)=>{if(v)bad.push(c);};
 const found=await findOrder(db,campaign,market,circuit);
 if(!found)return {verdict:'NOT_PROVEN',missing:['COMMANDE_ABSENTE'],pg};
 if(bound&&bound.order_id!==found.id)return {verdict:'BLOCKED',missing:['IDENTITE_COMMANDE_DIVERGENTE'],pg};
 const id=found.id;
 const [o]=await rows(db,`SELECT o.id,o.reference,o.status::text,o.payment_status::text,o.payment_mode::text,o.reference_v2_unit_count units,o.simulation_scope,o.relais_id,o.user_id,m.code market,
  (SELECT count(*)::int FROM cash_collections c WHERE c.order_id=o.id) cash,(SELECT count(*)::int FROM cash_confirmation_controls c WHERE c.order_id=o.id AND c.state='CONFIRMED') confirmed,
  (SELECT count(*)::int FROM local_stock_allocations a WHERE a.order_id=o.id) local_alloc,(SELECT count(*)::int FROM disputes d WHERE d.order_id=o.id) disputes FROM orders o JOIN markets m ON m.id=o.market_id WHERE o.id=$1`,[id]);
 Object.assign(pg,{order_id:o.id,order_reference:o.reference,order_status:o.status,payment_status:o.payment_status});
 const items=await rows(db,`SELECT i.id,k.supplier_unit_ref ref,i.quantity::int quantity,i.fulfillment_source::text source,i.qty_collected::int collected FROM order_items i JOIN product_skus k ON k.id=i.sku_id WHERE i.order_id=$1`,[id]);
 never(!(items.length===n&&ps.every(p=>items.filter(i=>i.ref===p.unit_ref&&i.quantity===1&&i.source===p.source).length===1)),'PANIER_DIFFERENT_DES_3_PRODUITS');
 never(o.payment_mode!=='cash_relais'||o.simulation_scope!=='G6-LOCAL'||Number(o.local_alloc)!==loc,'PERIMETRE_COMMANDE');never(Number(o.units)!==n,'REFERENCE_V2');never(o.status==='cancelled','COMMANDE_ANNULEE');
 const at=s.seq;
 if(at>=2){want(o.payment_status==='paid'&&o.cash===1&&o.confirmed===1,'ENCAISSEMENT');never(o.cash>1,'ENCAISSEMENT_EN_DOUBLE');}
 if(at>2&&loc){const r=await rows(db,'SELECT ordinal::int FROM order_reference_unit_receipts WHERE order_id=$1 AND local_scan_id IS NOT NULL AND shipment_receipt_id IS NULL',[id]);pg.local_units=r.length;want(r.length===loc,'RECEPTION_LOCALE_RELAIS');}
 let pos=[];
 if(at>=3&&imp){
  pos=await rows(db,`SELECT po.id,po.status::text,po.trigger_mode,po.supplier_id,sp.name supplier,pl.id line_id,k.supplier_unit_ref ref,pl.quantity::int quantity,pl.supplier_unit_price::float price,pl.supplier_currency currency,purchase_line_received_quantity(pl.id)::int received,
   (SELECT count(*)::int FROM purchase_lines z WHERE z.purchase_order_id=po.id AND z.cancelled_at IS NULL) lines,
   (SELECT count(*)::int FROM purchase_order_authorizations a WHERE a.purchase_order_id=po.id AND a.authorization_type='purchase_commitment') commitment,
   (SELECT count(*)::int FROM purchase_order_authorizations a WHERE a.purchase_order_id=po.id AND a.authorization_type='supplier_payment') payment,
   (SELECT count(*)::int FROM manual_purchase_executions e WHERE e.purchase_order_id=po.id AND e.quantity=1 AND e.amount=$2 AND e.currency=$3 AND e.seller_supplier_id=po.supplier_id) execution,
   (SELECT count(*)::int FROM manual_purchase_executions e WHERE e.purchase_order_id=po.id) executions,
   (SELECT count(*)::int FROM supplier_execution_orders e WHERE e.purchase_order_id=po.id)+(SELECT count(*)::int FROM supplier_execution_payments e WHERE e.purchase_order_id=po.id) external
   FROM purchase_lines pl JOIN purchase_orders po ON po.id=pl.purchase_order_id JOIN order_items i ON i.id=pl.order_item_id JOIN product_skus k ON k.id=i.sku_id JOIN suppliers sp ON sp.id=po.supplier_id
   WHERE i.order_id=$1 AND pl.cancelled_at IS NULL ORDER BY k.supplier_unit_ref`,[id,COST.amount,COST.currency]);
  pg.po_ids=[...new Set(pos.map(p=>p.id))];
  want(pos.length===imp&&pg.po_ids.length===imp&&new Set(pos.map(p=>p.supplier_id)).size===imp,'TROIS_PO');
  never(pos.length>imp||pos.some(p=>p.lines!==1||p.trigger_mode!=='manual'||p.quantity!==1||p.price!==COST.amount||p.currency!==COST.currency||p.supplier!==ps.find(x=>x.unit_ref===p.ref)?.supplier),'PO_NON_CONFORME');
  never(pos.some(p=>p.external>0),'EXECUTION_EXTERNE');
  never(pos.some(p=>p.commitment>1||p.payment>1||p.executions>1||p.received>1),'OPERATION_EN_DOUBLE');
 }
 const all=k=>!imp||pos.length===imp&&pos.every(p=>p[k]===1);
 if(at>=4)want(all('commitment'),'ENGAGEMENTS_3');if(at>=5)want(all('execution'),'ACHATS_SIMULES_3');if(at>=6)want(all('payment'),'AUTORISATIONS_PAIEMENT_3');if(at>=7)want(all('received'),'RECEPTIONS_3');
 let ship=null;
 if(at>=8&&imp){
  const l=await rows(db,`SELECT u.ordinal::int,x.box_unit_id box,b.reference box_ref,b.state::text,b.gross_weight_kg::float weight FROM order_reference_unit_labels u LEFT JOIN hub_scan_label_box_scans x ON x.label_id=u.label_id AND x.removed_at IS NULL LEFT JOIN hub_physical_units b ON b.id=x.box_unit_id WHERE u.order_id=$1 ORDER BY 1`,[id]);
  const boxes=[...new Set(l.map(x=>x.box).filter(Boolean))];pg.box_ids=boxes;pg.box_refs=[...new Set(l.map(x=>x.box_ref).filter(Boolean))];
  want(l.length===imp&&l.every(x=>x.box),'ETIQUETTES_ET_SCANS_3');want(boxes.length===1&&['PACKED','DISPATCHED'].includes(l[0]?.state)&&l[0].weight>0,'KOMBOX_FERMEE');never(boxes.length>1,'PLUSIEURS_KOMBOX');
  if(at>=9){
   const sh=await rows(db,`SELECT s.id,s.reference,s.stage,s.customs_shipment_id customs,(SELECT count(*)::int FROM hub_box_custody_scans c WHERE c.shipment_id=s.id AND c.box_unit_id=$1) custody FROM international_shipments s JOIN international_shipment_hub_units h ON h.shipment_id=s.id WHERE h.physical_unit_id=$1`,[boxes[0]||null]);
   never(sh.length>1,'PLUSIEURS_EXPEDITIONS');ship=sh[0]||null;pg.shipment=ship&&{id:ship.id,reference:ship.reference,stage:ship.stage};
   const order=['hub_ready','handed_over','forwarder_received','in_transit','arrived','customs_released','local_delivery','relay_received'],reached=x=>!!ship&&order.indexOf(ship.stage)>=order.indexOf(x);
   want(reached('handed_over'),'REMISE_TRANSITAIRE');if(at>=10)want(reached('arrived')&&ship.custody>=2,'ARRIVEE_ET_SCANS_DE_GARDE');if(at>=11)want(reached('local_delivery')&&!!ship.customs,'DOUANE_ET_LIVRAISON_LOCALE');
  }
 }
 if(at>=12&&imp){const r=await rows(db,'SELECT ordinal::int FROM order_reference_unit_receipts WHERE order_id=$1 AND shipment_receipt_id IS NOT NULL AND local_scan_id IS NULL',[id]);pg.relay_units=r.length;want(r.length===imp&&['available','collected'].includes(o.status),'RECEPTION_RELAIS_3');}
 if(at>=13){const r=await rows(db,'SELECT reference_ordinal::int o FROM pickup_client_session_items WHERE order_id=$1 AND collection_scan_id IS NOT NULL',[id]);pg.collected_units=r.length;want(o.status==='collected'&&r.length===n&&new Set(r.map(x=>x.o)).size===n&&items.every(i=>i.collected===1),'REMISE_3');never(r.length>n||items.some(i=>i.collected>1),'REMISE_EN_DOUBLE');}
 if(at>=14)never(Number(o.disputes)!==0,'LITIGE_CREE');
 return {verdict:bad.length?'FAIL':miss.length?'NOT_PROVEN':'PASS',missing:[...bad,...miss],pg};
}
/** Gestes du responsable du marché avant la commande : prix actif et exposé, puis stock local reçu une seule fois et publié. */
async function admission(db,{campaign,market,stepId,circuit},gate){
 const miss=[],pg={products:[]};
 for(const p of products(campaign,market,circuit)){
  if(stepId==='PRICE_PUBLICATION'){const r=await product(db,p,gate);pg.products.push({ref:r.facts?.product_ref||null,amount:Number(r.facts?.amount)||null,currency:r.facts?.currency||null});miss.push(...r.missing.map(m=>p.slot+':'+m));}
  else if(p.source==='LOCAL_STOCK'){
   const [x]=await rows(db,`SELECT p.product_ref,s.qty_physical::int qty,s.commercial_exposure exposure,(SELECT count(*)::int FROM market_delegation_audit a WHERE a.market_id=m.id AND a.action='LOCAL_STOCK_RECEIPT' AND a.payload_after->>'proof_ref'=$3) receipts
    FROM product_skus k JOIN products p ON p.id=k.product_id JOIN markets m ON m.code=$2 LEFT JOIN local_stock s ON s.product_id=p.id AND s.market_id=m.id WHERE k.supplier_unit_ref=$1`,[p.unit_ref,market,'RECETTE-'+p.tag]);
   pg.products.push(x||null);if(x?.receipts>1)return {verdict:'FAIL',missing:['RECEPTION_LOCALE_EN_DOUBLE'],pg};
   if(!x||x.receipts!==1)miss.push(p.slot+':RECEPTION_LOCALE');if(x?.exposure!=='ENABLED')miss.push(p.slot+':PUBLICATION_LOCALE');}
 }
 return {verdict:miss.length?'NOT_PROVEN':'PASS',missing:miss,pg};
}
/** Codes imprimés sur les étiquettes de la commande : affichés pour la saisie manuelle quand il n'y a pas de scanner. */
async function codes(db,orderId){
 const a=await rows(db,`SELECT u.ordinal::int,p.name,l.short_alias code,x.box_unit_id FROM order_reference_unit_labels u JOIN hub_scan_labels l ON l.id=u.label_id JOIN order_items i ON i.id=u.order_item_id JOIN products p ON p.id=i.product_id LEFT JOIN hub_scan_label_box_scans x ON x.label_id=u.label_id AND x.removed_at IS NULL WHERE u.order_id=$1 ORDER BY 1`,[orderId]);
 const b=await rows(db,`SELECT b.reference,l.short_alias code,b.state::text,(SELECT count(*)::int FROM hub_box_custody_scans c WHERE c.box_unit_id=b.id) custody,(SELECT s.reference FROM international_shipments s JOIN international_shipment_hub_units h ON h.shipment_id=s.id WHERE h.physical_unit_id=b.id) shipment FROM hub_physical_units b JOIN hub_scan_labels l ON l.physical_unit_id=b.id AND l.target_type='COMBOX' WHERE b.id=ANY($1::uuid[]) OR ($2 AND b.state='RECEIVED' AND b.unit_type='MARKET_PARCEL' AND b.created_at>(SELECT created_at FROM orders WHERE id=$3) AND b.market_id=(SELECT market_id FROM orders WHERE id=$3)) ORDER BY b.created_at DESC LIMIT 1`,[[...new Set(a.map(x=>x.box_unit_id).filter(Boolean))],!a.some(x=>x.box_unit_id),orderId]);
 return {articles:a.map(({name,code,box_unit_id})=>({name,code,boxed:!!box_unit_id})),box:b[0]||null};
}
module.exports={product,findOrder,verify,admission,codes};
