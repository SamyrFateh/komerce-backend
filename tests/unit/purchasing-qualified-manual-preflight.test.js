/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const {checkQualifiedManualGroups,snapshotConflicts}=require('../../services/purchasing-qualified-manual-preflight');
const identity={provider:'whatsapp',version:1,payload:{supplier_id:'s1',supplier_sku:'SKU'}};
const group={product_sku_id:'sku1',supplier_sku:'SKU',supplier_unit_ref:'U1',identity,quantity:2,supplier_unit_price:10,supplier_currency:'EUR'};
function evaluate(overrides={}){return jest.fn().mockResolvedValue({ready:true,supplier_unit_ref:'U1',identity,money:{unit_price:10,currency:'EUR'},...overrides});}
const check=(g,fn)=>checkQualifiedManualGroups({groups:[g],supplierId:'s1',evaluate:fn});
describe('préparation manuelle qualifiée',()=>{
 test('référence et prix exacts',async()=>{const fn=evaluate();expect(await check(group,fn)).toMatchObject([{ready:true,status:'MANUAL_QUALIFIED_PRECHECK_READY'}]);expect(fn).toHaveBeenCalledWith(group);});
 test.each([[{snapshot_conflict:true},'MANUAL_PO_SNAPSHOT_CONFLICT'],[{supplier_sku:null},'MANUAL_SUPPLIER_IDENTITY_MISMATCH'],[{supplier_unit_price:null},'MANUAL_PO_PRICE_UNKNOWN']])('refuse un snapshot incohérent %j',async(change,reason)=>{const fn=evaluate();expect(await check({...group,...change},fn)).toMatchObject([{ready:false,reason}]);expect(fn).not.toHaveBeenCalled();});
 test.each([[{ready:false,reason:'OBSERVATION_EXPIRED'},'OBSERVATION_EXPIRED'],[{supplier_unit_ref:'U2'},'MANUAL_UNIT_IDENTITY_CHANGED'],[{money:{unit_price:11,currency:'EUR'}},'MANUAL_PRICE_REVIEW_REQUIRED']])('refuse une relecture incohérente %j',async(change,reason)=>{expect(await check(group,evaluate(change))).toMatchObject([{ready:false,reason}]);});
 test('échec de lecture : refus fermé',async()=>{expect(await check(group,jest.fn().mockRejectedValue(new Error('db')))).toMatchObject([{ready:false,reason:'MANUAL_READINESS_UNAVAILABLE'}]);});
 test('détecte le prix divergent entre deux lignes du même groupe',()=>{const line={...group,supplier_order_identity:identity};expect(snapshotConflicts(group,line)).toBe(false);expect(snapshotConflicts(group,{...line,supplier_unit_price:11})).toBe(true);});
});
