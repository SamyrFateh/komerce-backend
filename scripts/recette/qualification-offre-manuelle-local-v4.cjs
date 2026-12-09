'use strict';
const assert=require('node:assert/strict');
const {evaluateQualifiedSupplierOffer:qualify}=require('../../services/catalog-qualified-supplier-offer');
const {resolveSupplierSource:resolve,skuSourceResolvedSql,SOURCE_STATUS}=require('../../services/supplier-source-resolution');
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222',P='33333333-3333-4333-8333-333333333333';
const unit={supplier_sku:'L1',supplier_unit_ref:'L1',supplier_order_identity:{provider:'local',version:1,payload:{supplier_id:A,reference:'L1'}},purchase_price:10,currency:'EUR',stock_available:3};
const row={source_supplier_id:A,source_supplier_active:true,source_supplier_deleted_at:null,source_supplier_platform:'local',normalized_source_contract:{schema_version:'2',supplier_product_id:'P1',sellable_units:[unit]}};
let n=0;async function ok(name,fn){await fn();n++;console.log('[VERT] '+name);}
(async()=>{
await ok('Offre liee au grossiste exact',()=>assert.deepEqual(qualify(row),[]));
await ok('Autre grossiste meme plateforme refuse',()=>assert(qualify({...row,source_supplier_id:B}).includes('qualified_supplier_identity_supplier_mismatch')));
await ok('Identite fournisseur sans identifiant refusee',()=>{const v=JSON.parse(JSON.stringify(row));delete v.normalized_source_contract.sellable_units[0].supplier_order_identity.payload.supplier_id;assert(qualify(v).includes('qualified_supplier_identity_supplier_mismatch'));});
await ok('Garde catalogue SQL lie identite et fournisseur',()=>{const s=skuSourceResolvedSql('sku');assert(s.includes("s.id::text = (sku.supplier_order_identity->'payload'->>'supplier_id')"));assert(s.includes("s.system_key IS DISTINCT FROM 'central_hub'"));});
await ok('Resolution impose fournisseur exact dans SQL',async()=>{const result=await resolve({query:async(sql,params)=>{assert(sql.includes('s.id::text = ($3::text)'));assert.deepEqual(params,[P,'local',A]);return {rows:[{supplier_id:A,priority:5}]};}},{productId:P,provider:'local',requiredSupplierId:A});assert.equal(result.mapping.supplier_id,A);});
await ok('Fournisseur exact non mappe sans fallback',async()=>{let calls=0;const r=await resolve({query:async()=>{calls++;return {rows:[]};}},{productId:P,provider:'local',requiredSupplierId:A,assignedSupplierId:B});assert.equal(r.status,SOURCE_STATUS.UNRESOLVED);assert.equal(calls,1);});
await ok('Identifiant fournisseur invalide bloque sans SQL',async()=>{const r=await resolve({query:async()=>{throw Error('SQL unexpected');}},{productId:P,provider:'local',requiredSupplierId:'unknown'});assert.equal(r.status,SOURCE_STATUS.UNRESOLVED);});
await ok('Resolution API existante conserve contrat deux parametres',async()=>{const r=await resolve({query:async(sql,params)=>{assert.deepEqual(params,[P,'cj']);assert(!sql.includes('$3::text'));return {rows:[{supplier_id:B,priority:1}]};}},{productId:P,provider:'cj'});assert.equal(r.mapping.supplier_id,B);});
console.log('EXACT_SUPPLIER_BINDING_TESTS_PASS='+n);
})().catch(e=>{console.error(e);process.exitCode=1;});
