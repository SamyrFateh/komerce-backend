'use strict';
// node --test : isolated service unit tests, no network/PG, no business certification.
const test=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module');
const original=Module._load;
let context={};
Module._load=function(id,parent,...rest){
 if(id==='../db')return {};
 if(id==='../utils/logger')return {child:()=>({info(){},warn(){}})};
 if(id==='../utils/alerts')return {};
 if(id==='../utils/rules')return {getRuleNumber:async()=>120};
 if(id==='./catalog-overrides')return {};
 if(id==='./catalog-certification')return {};
 if(id==='./catalog-visual-fr-evidence-read')return {};
 if(id==='./product-publication-guard')return {};
 if(id==='./product-sku-service')return {};
 if(id==='./catalog-publication-decision-audit')return {};
 if(id==='./market-supplier-service')return {authorize:async(_,a)=>{if(a.marketCode!=='KM')throw Object.assign(Error('forbidden'),{status:403});return {market_id:'KM'};}};
 return original.call(this,id,parent,...rest);
};
const exp=require('../../services/catalog-market-exposure-service');
const approval=require('../../services/catalog-approval');
const pending={id:'p',lifecycle_status:'candidate',is_active:false,content_source:'manual'};
test('canonical origin predicate does not use attached offers (F04)',()=>{
 const sql=exp.localSourceSql('p','$2::uuid');assert.match(sql,/sourcing_candidates/);assert.match(sql,/owner_market_id IS DISTINCT FROM \$2::uuid/);assert.doesNotMatch(sql,/supplier_local_offers/);assert.throws(()=>exp.localSourceSql('p;'));
});
test('foreign market exposure is denied before write',async()=>{
 const q={query:async(sql,params)=>{assert.match(sql,/NOT EXISTS/);assert.deepEqual(params,['p','CM']);return {rows:[]};}};
 await assert.rejects(exp.setExposure('p','CM','ENABLED','u',q),{code:'CATALOG_PRODUCT_NOT_FOUND'});
});
test('own market or central exposure uses canonical writer',async()=>{
 let n=0;const q={query:async(sql)=>{n++;if(n===1){assert.match(sql,/NOT EXISTS/);return {rows:[{}]};}assert.match(sql,/INSERT INTO product_market_exposure/);return {rows:[{commercial_exposure:'ENABLED'}]};}};
 assert.equal((await exp.setExposure('p','KM','ENABLED','u',q)).commercial_exposure,'ENABLED');assert.equal(n,2);
});
test('Direction cannot approve Full Local',async()=>{
 const q={query:async()=>({rows:[{...pending,local_source:true,sourced:true}]})};
 const r=await approval.approveProduct(q,'p',{id:'dir'});assert.equal(r.status,403);assert.equal(r.body.code,'LOCAL_APPROVAL_REQUIRED');
});
test('market cannot approve F01/F02',async()=>{
 const q={query:async()=>({rows:[{...pending,local_source:false,sourced:true}]})};
 const r=await approval.approveProduct(q,'p',{id:'lead'},{marketActor:{marketCode:'KM',actorUserId:'lead'}});assert.equal(r.status,403);assert.equal(r.body.code,'CENTRAL_APPROVAL_REQUIRED');
});
test('foreign lead cannot approve local candidate',async()=>{
 const q={query:async()=>({rows:[{...pending,local_source:true,sourced:true}]})};
 await assert.rejects(approval.approveProduct(q,'p',{id:'lead'},{marketActor:{marketCode:'CM',actorUserId:'lead'}}),{status:403});
});
