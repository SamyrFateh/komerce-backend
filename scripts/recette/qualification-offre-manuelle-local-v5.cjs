'use strict';
const assert=require('node:assert/strict');
const {checkQualifiedManualGroups:check,snapshotConflicts}=require('../../services/purchasing-qualified-manual-preflight');
const identity={provider:'local',version:1,payload:{supplier_id:'supplier-a',reference:'L-1'}};
const g={supplier_unit_ref:'L-1',supplier_sku:'L-1',product_sku_id:'sku-1',identity,quantity:3,supplier_unit_price:'10.00',supplier_currency:'EUR'};
const ready={ready:true,supplier_unit_ref:'L-1',identity,money:{unit_price:10,currency:'EUR'}};
const base={groups:[g],supplierId:'supplier-a',evaluate:async()=>ready};
let n=0;async function ok(name,fn){await fn();n++;console.log('[VERT] '+name);}
async function refuse(p,reason){const [r]=await check({...base,...p});assert.equal(r.ready,false);assert.equal(r.reason,reason);}
(async()=>{
await ok('PO manuelle conforme autorisee',async()=>assert.equal((await check(base))[0].ready,true));
await ok('Autre fournisseur refuse avant achat',()=>refuse({supplierId:'supplier-b'},'MANUAL_SUPPLIER_IDENTITY_MISMATCH'));
await ok('Prix augmente bloque avant achat',()=>refuse({evaluate:async()=>({...ready,money:{unit_price:11,currency:'EUR'}})},'MANUAL_PRICE_REVIEW_REQUIRED'));
await ok('Prix baisse impose egalement revue',()=>refuse({evaluate:async()=>({...ready,money:{unit_price:9,currency:'EUR'}})},'MANUAL_PRICE_REVIEW_REQUIRED'));
await ok('Devise modifiee bloque',()=>refuse({evaluate:async()=>({...ready,money:{unit_price:10,currency:'AED'}})},'MANUAL_PRICE_REVIEW_REQUIRED'));
await ok('Rupture bloque avant achat',()=>refuse({evaluate:async()=>({ready:false,status:'OUT_OF_STOCK'})},'OUT_OF_STOCK'));
await ok('Reference modifiee bloque',()=>refuse({evaluate:async()=>({...ready,supplier_unit_ref:'L-2'})},'MANUAL_UNIT_IDENTITY_CHANGED'));
await ok('Prix inconnu bloque',()=>refuse({groups:[{...g,supplier_unit_price:null}]},'MANUAL_PO_PRICE_UNKNOWN'));
await ok('Snapshots contradictoires refuses',()=>refuse({groups:[{...g,snapshot_conflict:true}]},'MANUAL_PO_SNAPSHOT_CONFLICT'));
await ok('Comparaison des lignes groupees',()=>{const l={...g,supplier_order_identity:identity};assert.equal(snapshotConflicts(g,l),false);assert.equal(snapshotConflicts(g,{...l,supplier_unit_price:11}),true);});
await ok('API hors perimetre non appelee',async()=>{const r=await check({...base,groups:[{...g,identity:{...identity,provider:'cj'}}],evaluate:async()=>{throw Error('must not call');}});assert.deepEqual(r,[]);});
console.log('QUALIFIED_MANUAL_PREFLIGHT_TESTS_PASS='+n);
})().catch(e=>{console.error(e);process.exitCode=1;});
