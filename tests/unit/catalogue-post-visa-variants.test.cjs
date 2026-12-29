'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const service=require('../../services/catalog-sheet-revision-variants');
const supplier='supplier1';
function unit(ref,combo,stock=0,price=10){return {supplier_sku:ref,supplier_unit_ref:ref,option_values:combo,purchase_price:price,currency:'EUR',stock_available:stock,is_active:true,media_refs:[],supplier_order_identity:{provider:'local',version:1,payload:{supplier_id:supplier,supplier_unit_ref:ref}}};}
function fixture({local=false,single=false,stock=0}={}){
 const units=single?[unit('unique',{})]:[unit('red',{Couleur:'Rouge'},stock),unit('green',{Couleur:'Vert'})];
 const skus=units.map((u,i)=>({id:'s'+i,sku:'KPR-'+i,supplier_sku:u.supplier_sku,supplier_unit_ref:u.supplier_unit_ref,supplier_order_identity:u.supplier_order_identity,variant_combo:single?null:u.option_values,source:'SUPPLIER',stock:u.stock_available,price_kmf:null,is_active:true}));
 return {source:{id:'c',contract:{schema_version:2,purchase_price:10,currency:'EUR',stock_available:stock,option_axes:single?[]:[{key:'Couleur',values:['Rouge','Vert']}],sellable_units:units},supplier_id:supplier,platform:'local',owner_scope:local?'market':'global',owner_market_id:local?'market1':null,has_variants:!single,inventory_model:'SKU'},skus,offers:local?skus.map(k=>({sku_id:k.id,supplier_id:supplier,market_id:'market1',status:'APPROVED',unit_price:6500,currency:'XAF',quantity_available:0})):[],token:'vt'};
}
const add=(label='Bleu',reference='blue')=>({action:'ADD',combo:{Couleur:label},reference,proof:'Devis A'});
const retire=(id='s0')=>({action:'RETIRE',sku_id:id});
test('variantes : nouvel SKU fournisseur distinct, coût confirmé identique et zéro disponibilité, ancien contrat intact',()=>{
 const s=fixture(),before=JSON.stringify(s),p=service.plan(s,[add()],'vt');
 assert.equal(JSON.stringify(s),before);assert.equal(p.next.sellable_units.length,3);assert.deepEqual(p.next.sellable_units.slice(0,2),s.source.contract.sellable_units);
 assert.deepEqual(p.adds[0].unit,unit('blue',{Couleur:'Bleu'}));
 assert.equal(p.next.stock_available,s.source.contract.stock_available);assert.deepEqual(p.next.option_axes[0].values,['Rouge','Vert','Bleu']);
});
test('variantes : doublon de référence/choix, champ prix, coût distinct et token périmé refusés',()=>{
 const s=fixture();for(const a of [add('Bleu','RED'),add(' rouge ','other'),{...add(),stock:1},{...add(),proof:''}])assert.throws(()=>service.plan(s,[a],'vt'));
 assert.throws(()=>service.plan(s,[add()],'old'),{code:'revision_variants_conflict'});assert.throws(()=>service.plan(null,[add()],'vt'),{code:'revision_variants_scope'});
 s.source.contract.sellable_units[0].purchase_price=11;assert.throws(()=>service.plan(s,[add()],'vt'),{code:'revision_variant_cost'});
});
test('variantes : retrait conserve les SKU et exclut la référence de la projection source active, jamais le dernier SKU',()=>{
 const s=fixture(),p=service.plan(s,[retire()],'vt');assert.equal(p.retires[0].id,'s0');assert.equal(s.skus[0].is_active,true);
 assert.equal(p.next.sellable_units.length,1);assert.equal(p.next.sellable_units[0].supplier_sku,'green');assert.throws(()=>service.plan(s,[retire(),retire('s1')],'vt'),{code:'revision_last_variant'});
 assert.throws(()=>service.plan(fixture({stock:1}),[retire()],'vt'),{code:'revision_variant_in_use'});
});
test('variantes : modèle unique transformé seulement par retrait et deux identités distinctes',()=>{
 const s=fixture({single:true});assert.throws(()=>service.plan(s,[add()],'vt'),{code:'revision_variant_default'});
 const p=service.plan(s,[retire(),add(),add('Rose','pink')],'vt');assert.equal(p.next.sellable_units.length,2);assert(p.next.sellable_units.every(u=>Object.hasOwn(u.option_values,'Couleur')));assert.equal(p.retires[0].variant_combo,null);
});
test('variantes : stock local, réservations, commandes et engagements refusent le retrait',async()=>{
 const s=fixture(),p=service.plan(s,[retire()],'vt');let sql;
 await assert.rejects(service.checkRetirements({query:async(q)=>{sql=q;return {rows:[{blocked:true}]};}},'p',p),{code:'revision_variant_in_use'});
 for(const table of ['order_items','purchase_lines','local_stock_variants','local_stock_allocations'])assert(sql.includes(table));
 await service.checkRetirements({query:async()=>({rows:[{blocked:false}]})},'p',p);
});
test('variantes : Full Local utilise l’offre réelle en XAF, aucune conversion ni annonce positive',()=>{
 const s=fixture({local:true}),p=service.plan(s,[add()],'vt');assert.equal(p.adds[0].terms.price,6500);assert.equal(p.adds[0].terms.currency,'XAF');assert.equal(p.adds[0].unit.currency,'EUR');assert.equal(p.adds[0].unit.stock_available,0);
 s.offers[0].quantity_available=2;assert.throws(()=>service.plan(s,[retire()],'vt'),{code:'revision_variant_in_use'});
});
test('variantes : application via writers existants, offre locale et audit source complet, sans transfert de stock',async()=>{
 const calls=[],record=n=>async(...args)=>{calls.push([n,...args]);};
 const mocks={'node:crypto':require('node:crypto'),'./catalog-promotion':{validateForPromotion:()=>{},appendRevisionSupplierSku:async(...a)=>{calls.push(['add',...a]);return 'new';}},'./sourcing-candidate-actions':{applyVariantRevisionSource:record('audit')},'./product-sku-service':{deactivateProductSku:async(...a)=>{calls.push(['retire',...a]);return {status:200};},assignMissingSkuCodes:record('codes')},'./market-supplier-service':{attach:async(...a)=>{calls.push(['attach',...a]);return {local_offer_id:'offer'};},confirm:record('confirm'),approve:record('approve')}};
 const m={exports:{}};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../services/catalog-sheet-revision-variants.js'),'utf8'),{module:m,exports:m.exports,require:n=>mocks[n]});
 const s=fixture({local:true}),p=service.plan(s,[add(),retire()],'vt'),q={query:async()=>({rows:[{blocked:false}]})};
 await m.exports.apply(q,{id:'p'},s,p,{id:'u'},{marketCode:'CG'});
 assert.deepEqual(calls.map(x=>x[0]),['add','attach','confirm','approve','retire','codes','audit']);
 assert.equal(calls.find(x=>x[0]==='confirm')[4].quantity_available,0);assert.equal(calls.find(x=>x[0]==='audit')[4].retired[0].previous_unit.supplier_sku,'red');
});
test('variantes : projection source exacte et verrouillage des identités, fournisseur API non modifiable',async()=>{
 const s=fixture({local:true}),queries=[],q={query:async(sql)=>{queries.push(sql);return {rows:sql.includes('FROM sourcing_candidates')?[s.source]:sql.includes('FROM product_skus')?s.skus:s.offers};}};
 const row={id:'p',candidate_id:'c',supplier_id:supplier,supplier_platform:'local'};
 const loaded=await service.state(q,row,true);assert(loaded);assert.equal(service.view(loaded).items.length,2);assert.equal(service.view(loaded).add_terms.currency,'XAF');assert(queries.every(sql=>sql.includes('FOR UPDATE')));
 assert.equal(await service.state(q,{...row,supplier_platform:'cj'},true),null);
 s.skus[0].variant_combo={Couleur:'Nouvelle'};assert.equal(await service.state(q,row,true),null);
});
test('variantes : garde réception après rejeu exact, avant toute écriture et offre retirée protégée',()=>{
 const file=n=>fs.readFileSync(path.join(__dirname,'../../services',n),'utf8');
 const receipt=file('market-delegation-local-stock-service.js'),offer=file('market-supplier-service.js'),sheet=file('product-sheet-service.js');
 assert(receipt.indexOf('return { replayed: true')<receipt.indexOf('LOCAL_STOCK_SKU_INACTIVE'));
 assert(receipt.indexOf('LOCAL_STOCK_SKU_INACTIVE')<receipt.indexOf('await localStock.setLocalStock'));
 assert.match(receipt,/FROM product_skus WHERE id=\$1 AND product_id=\$2 FOR KEY SHARE/);
 assert.match(offer,/sku_active !== true/);assert.match(offer,/FOR UPDATE OF o FOR KEY SHARE OF k/);assert.match(sheet,/o.status <> 'TO_CONFIRM' AND k.is_active=TRUE/);
});
