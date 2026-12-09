'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {checkQualifiedCheckout:check}=require('../../services/checkout-qualified-supplier-guard');
const {SOURCE_STATUS}=require('../../services/supplier-source-resolution');
const A='11111111-1111-4111-8111-111111111111';
const identity={provider:'local',version:1,payload:{supplier_id:A,reference:'L1'}};
const item={product_id:'p1',_resolved_sku_id:'sku1',quantity:2,_fulfillment_source:'IMPORT'};
const row={product_id:'p1',sku_id:'sku1',assigned_platform:'local',supplier_sku:'L1',supplier_unit_ref:'L1',supplier_order_identity:identity};
const readiness={ready:true,identity,supplier_unit_ref:'L1',canonical_unit_id:'unit1',money:{unit_price:10,currency:'EUR'}};
const never=async()=>{throw Error('Unexpected call');};
const base={items:[item],client:{query:async()=>({rows:[row]})},resolve:async()=>({status:SOURCE_STATUS.RESOLVED,mapping:{supplier_id:A}}),evaluate:async()=>readiness,readContinuity:async()=>({sellable:true})};
let n=0;async function ok(name,fn){await fn();n++;console.log('[VERT] '+name);}
async function refused(p,reason){const r=await check({...base,...p});assert.equal(r.ok,false);assert.equal(r.status,409);assert.equal(r.body.reason,reason);}
(async()=>{
await ok('Offre import valide autorisee',async()=>assert((await check(base)).ok));
await ok('Stock relais hors controle fournisseur',async()=>assert((await check({...base,items:[{...item,_fulfillment_source:'LOCAL_STOCK'}],client:{query:never},resolve:never,evaluate:never,readContinuity:never})).ok));
await ok('API hors perimetre conservee',async()=>assert((await check({...base,client:{query:async()=>({rows:[{...row,supplier_order_identity:{provider:'cj'}}]})},resolve:never,evaluate:never,readContinuity:never})).ok));
await ok('Import manuel sans identite refuse',()=>refused({client:{query:async()=>({rows:[{...row,supplier_order_identity:null}]})}},'MANUAL_SUPPLIER_IDENTITY_REQUIRED'));
await ok('Fournisseur exact non mappe refuse',()=>refused({resolve:async()=>({status:SOURCE_STATUS.UNRESOLVED})},'MANUAL_SUPPLIER_MAPPING_REQUIRED'));
await ok('Hub central refuse comme vendeur',()=>refused({resolve:async()=>({status:SOURCE_STATUS.RESOLVED,mapping:{supplier_id:A,system_key:'central_hub'}})},'MANUAL_SUPPLIER_MAPPING_REQUIRED'));
await ok('Offre expiree refusee',()=>refused({readContinuity:async()=>({sellable:false,reason:'OBSERVATION_EXPIRED'})},'OBSERVATION_EXPIRED'));
await ok('Tarif modifie refuse',()=>refused({readContinuity:async()=>({sellable:false,reason:'PRICE_REVIEW_REQUIRED'})},'PRICE_REVIEW_REQUIRED'));
await ok('Absence approbation refusee',()=>refused({readContinuity:async()=>({sellable:false,reason:'MANUAL_OFFER_APPROVAL_REQUIRED'})},'MANUAL_OFFER_APPROVAL_REQUIRED'));
await ok('Reference canonique divergente refusee',()=>refused({evaluate:async()=>({...readiness,supplier_unit_ref:'L2'})},'MANUAL_UNIT_IDENTITY_CHANGED'));
await ok('Quantite cumulee controlee',async()=>{let calls=0;assert((await check({...base,items:[item,{...item,quantity:3}],evaluate:async v=>{calls++;assert.equal(v.quantity,5);return readiness;},readContinuity:async v=>{assert.equal(v.group.quantity,5);return {sellable:true};}})).ok);assert.equal(calls,1);});
await ok('Garde branche apres routage avant ecriture commande',()=>{const s=fs.readFileSync(path.resolve(__dirname,'../../services/order-checkout-service.js'),'utf8');const anchor=s.indexOf('const qualifiedCheckout = await checkQualifiedCheckout({client,items});');assert(anchor>s.indexOf('item._fulfillment_source ='));assert(anchor<s.indexOf('const transport_price_kmf = 0;'));assert(s.includes('return fail(qualifiedCheckout.status, qualifiedCheckout.body);'));});
console.log('QUALIFIED_CHECKOUT_TESTS_PASS='+n);
})().catch(e=>{console.error(e);process.exitCode=1;});
