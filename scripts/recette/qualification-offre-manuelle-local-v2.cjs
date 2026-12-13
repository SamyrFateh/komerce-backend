'use strict';
const assert=require('node:assert/strict');
const {fetchProducts}=require('../../services/suppliers/connectors/manual-connector');
const {evaluateQualifiedSupplierOffer:qualify}=require('../../services/catalog-qualified-supplier-offer');
const {evaluateCatalogProductCertification:certify}=require('../../services/catalog-certification');
const {resolveSupplierUnit}=require('../../services/suppliers/supplier-order-identity');
const supplier={source_supplier_id:'11111111-1111-4111-8111-111111111111',source_supplier_active:true,source_supplier_deleted_at:null,source_supplier_system_key:null,source_supplier_platform:'local'};
const item={schema_version:'2',product_name:'Lampe de recette',supplier_product_id:'LAMPE-01',purchase_price:10,currency:'EUR',stock_available:3,sellable_units:[{supplier_sku:'LAMPE-01',supplier_unit_ref:'LAMPE-01',supplier_order_identity:{provider:'local',version:1,payload:{supplier_id:supplier.source_supplier_id,reference:'LAMPE-01'}},option_values:{},purchase_price:10,currency:'EUR',stock_available:3}]};
const imported=fetchProducts({supplier_name:'Grossiste de recette',items:[item]});assert.equal(imported.products.length,1,JSON.stringify(imported.invalid));
const base={...supplier,normalized_source_contract:imported.products[0],has_sourcing_candidate:true};
let n=0;function ok(name,fn){fn();n++;console.log('[VERT] '+name);}
function changeUnit(p){const v=JSON.parse(JSON.stringify(base));Object.assign(v.normalized_source_contract.sellable_units[0],p);return v;}
function refused(row,code){assert(qualify(row).includes(code),JSON.stringify(qualify(row)));const out=certify(row,{publicationGuard:()=>({ok:true})});assert(!out.certified);assert(out.reasons.includes(code),JSON.stringify(out));}
ok('Offre V2 manuelle fournisseur local qualifiee',()=>assert.deepEqual(qualify(base),[]));
ok('Contrat exact reutilisable par Purchasing',()=>{const v=resolveSupplierUnit(base.normalized_source_contract,'LAMPE-01',3);assert.equal(v.unit_price,10);assert.equal(v.currency,'EUR');assert.equal(v.supplier_unit_ref,'LAMPE-01');});
ok('Fournisseur absent refuse',()=>refused({...base,source_supplier_id:null},'qualified_supplier_required'));
ok('Fournisseur inactif refuse',()=>refused({...base,source_supplier_active:false},'qualified_supplier_required'));
ok('Fournisseur supprime refuse',()=>refused({...base,source_supplier_deleted_at:'2026-12-08'},'qualified_supplier_required'));
ok('Reference exacte absente refusee',()=>refused(changeUnit({supplier_unit_ref:null}),'qualified_supplier_unit_ref_required'));
ok('Identite fournisseur absente refusee',()=>refused(changeUnit({supplier_order_identity:null}),'qualified_supplier_identity_required'));
ok('Identite plateforme divergente refusee',()=>refused(changeUnit({supplier_order_identity:{provider:'cj',version:1,payload:{ref:'x'}}}),'qualified_supplier_identity_mismatch'));
ok('Prix unitaire absent refuse',()=>refused(changeUnit({purchase_price:null}),'qualified_supplier_cost_required'));
ok('Devise absente refusee',()=>refused(changeUnit({currency:null}),'qualified_supplier_currency_required'));
ok('Disponibilite inconnue refusee',()=>refused(changeUnit({stock_available:null}),'qualified_supplier_availability_required'));
ok('Rupture reste un fait valide mais non commandable',()=>{const row=changeUnit({stock_available:0});assert.deepEqual(qualify(row),[]);assert.throws(()=>resolveSupplierUnit(row.normalized_source_contract,'LAMPE-01',1),/stock fournisseur insuffisant/);});
console.log('QUALIFIED_SUPPLIER_OFFER_TESTS_PASS='+n);
