'use strict';
const assert=require('node:assert/strict');
const {evaluateApprovedContinuity:check,readQualifiedContinuity:read}=require('../../services/sourcing-qualified-continuity-read');
const identity={provider:'local',version:1,payload:{supplier_id:'supplier-a',reference:'L1'}};
const facts={supplier_unit_ref:'L1',supplier_order_identity:identity,stock_available:3,purchase_price:10,currency:'EUR',is_active:true};
const group={product_sku_id:'sku-a',supplier_unit_ref:'L1',identity,quantity:3,supplier_unit_price:'10.00',supplier_currency:'EUR'};
const row={supplier_id:'supplier-a',canonical_unit_id:'unit-a',supplier_active:true,supplier_deleted_at:null,supplier_system_key:null,approval_bound:true,approved_grain:'unit',approved_capture_status:'complete',approved_at:'2026-12-08T10:01:00Z',approved_observed_at:'2026-12-08T10:00:00Z',approved_normalized:facts,approved_source_id:'src-a',approved_principal_ref:'principal-a',max_age_ms:'3600000',renew_before_ms:'600000',latest_capture_status:'complete',latest_observation_id:'obs-a',latest_source_id:'src-a',latest_principal_ref:'principal-a',latest_observed_at:'2026-12-08T10:00:00Z',latest_normalized:facts};
const base={row,group,supplierId:'supplier-a',canonicalUnitId:'unit-a',now:'2026-12-08T10:15:00Z'};
let n=0;async function ok(name,fn){await fn();n++;console.log('[VERT] '+name);}
function refused(p,reason){const r=check({...base,...p});assert.equal(r.sellable,false);assert.equal(r.reason,reason);}
(async()=>{
await ok('Tarif approuve et observation fraiche',()=>assert.equal(check(base).sellable,true));
await ok('Sans approbation aucun engagement',()=>refused({row:null},'MANUAL_OFFER_APPROVAL_REQUIRED'));
await ok('Fournisseur different bloque',()=>refused({row:{...row,supplier_id:'other'}},'MANUAL_OFFER_APPROVAL_SCOPE_INVALID'));
await ok('Unite canonique differente bloque',()=>refused({canonicalUnitId:'other'},'MANUAL_OFFER_APPROVAL_SCOPE_INVALID'));
await ok('Preuve non liee refusee',()=>refused({row:{...row,approval_bound:false}},'MANUAL_OFFER_APPROVAL_EVIDENCE_INVALID'));
await ok('PO divergente du tarif approuve',()=>refused({group:{...group,supplier_unit_price:11}},'MANUAL_OFFER_APPROVAL_PRICE_MISMATCH'));
await ok('Derniere observation changee non approuvee',()=>refused({row:{...row,latest_normalized:{...facts,purchase_price:11}}},'PRICE_REVIEW_REQUIRED'));
await ok('Offre expiree refusee',()=>refused({now:'2026-12-08T11:00:00Z'},'OBSERVATION_EXPIRED'));
await ok('Alerte avant echeance',()=>{const r=check({...base,now:'2026-12-08T10:55:00Z'});assert.equal(r.state,'RENEW');assert(r.alert&&r.sellable);});
await ok('Politique non configuree refusee',()=>refused({row:{...row,max_age_ms:null,renew_before_ms:null}},'POLICY_MISSING_OR_INVALID'));
await ok('Approbation future refusee',()=>refused({row:{...row,approved_at:'2026-12-09T10:00:00Z'}},'MANUAL_OFFER_APPROVAL_TIME_INVALID'));
await ok('Capture echouee refusee',()=>refused({row:{...row,latest_capture_status:'failed'}},'MANUAL_OFFER_OBSERVATION_UNVERIFIED'));
await ok('Lecture scopee SKU et fournisseur',async()=>{const r=await read({...base,query:async(sql,params)=>{assert.deepEqual(params,['sku-a','supplier-a']);assert(sql.includes('ORDER BY o.observed_at DESC'));return {rows:[row]};}});assert(r.sellable);});
console.log('APPROVED_CONTINUITY_TESTS_PASS='+n);
})().catch(e=>{console.error(e);process.exitCode=1;});
