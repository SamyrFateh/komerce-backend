/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {GROUPS,groupFor,assertAccounts}=require('../../scripts/recette/local/m06-complete-journey');
const {onStatus,verifiedEvidence,childEnv}=require('../../scripts/recette/local/m06-stage-checkpoint');
const journal=require('../../scripts/recette/local/recipe-journal');
const {graphFor}=require('../../scripts/recette/canonical/stage-registry');
const ids=graphFor('M06').order;
test('all 14 canonical stages bound exactly once; nine source files present',()=>{
 expect(['BUYER',...GROUPS.flatMap(g=>g.stages)]).toEqual(ids);
 expect(ids).toHaveLength(14);expect(GROUPS).toHaveLength(9);
 for(const id of ids.slice(1))expect(groupFor(id)).not.toBeNull();
 for(const g of GROUPS){
  const source=fs.readFileSync(path.join(__dirname,'../../scripts/recette/local/adapters',g.name+'.cjs'),'utf8');
  expect(source).toContain('.onStatus(input,id,state,progress)');
  expect(source).toContain('LOCAL_TECHNICAL_ONLY');
  expect(()=>new Function(source)).not.toThrow();
 }
});
test('child environment excludes all credentials and Railway variables',()=>{
 expect(childEnv({PATH:'local',KOMERCE_RECIPE_ACCOUNTS:'secret',KOMERCE_RECIPE_PG_PASSWORD:'secret',DATABASE_URL:'secret',RAILWAY_ENVIRONMENT:'staging'})).toEqual({PATH:'local',NODE_ENV:'test',KOMERCE_ENV:'test',NO_PROXY:'*'});
 expect(()=>assertAccounts({})).toThrow('LOCAL_FULL_CAMPAIGN_VAULT_REQUIRED');
});
test('stage begins with durable intent, never records a pass for an unstarted stage',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'m06-complete-')),dir=path.join(root,'journal');
 try{
  const c={scenario_id:'M06',market:'KM',run_id:'11111111-1111-4111-8111-111111111111',sha:'a'.repeat(40),db_fingerprint:'b'.repeat(24),environment:'LOCAL_TEST_ONLY',production_permitted:false};
  const order={order_id:'22222222-2222-4222-8222-222222222222',order_reference:'KM-MO01-B7Q4X00'};
  journal.create(dir,c);const i=journal.prepare(dir,c,'BUYER');
  journal.recordReadback(dir,c,{stage_id:'BUYER',intent_id:i.intent_id,order,evidence_sha256:'c'.repeat(64)});
  const input={buyerProof:{order:{id:order.order_id,reference:order.order_reference}},journal:{dir,context:c,cache:root,name:'early',group:GROUPS[0].stages}};
  const progress={reference:order.order_reference,environment:'LOCAL_TECHNICAL_ONLY',certified:false,steps:[]};
  expect(()=>onStatus(input,'HUB_PO','PASS',progress)).toThrow('LOCAL_CHILD_PASS_WITHOUT_INTENT');
  expect(()=>onStatus(input,'RELAY_CASH','RUNNING',progress)).not.toThrow();
  expect(journal.inspect(dir,c).pending.stage_id).toBe('RELAY_CASH');
  expect(()=>onStatus(input,'RELAY_CASH','RUNNING',progress)).toThrow('LOCAL_RECONCILIATION_REQUIRED');
  expect(()=>verifiedEvidence(root,journal.inspect(dir,c))).toThrow();
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('transition errors identify the stage and SQLSTATE without leaking exception messages',()=>{
 const {transitionFailure}=require('../../scripts/recette/local/m06-complete-journey');
 expect(transitionFailure(Error('LOCAL_GROUP_PROGRESS_HASH_DRIFT_early'),'VERIFY_EVIDENCE_EARLY')).toBe('LOCAL_TRANSITION_VERIFY_EVIDENCE_EARLY_LOCAL_GROUP_PROGRESS_HASH_DRIFT_EARLY');
 expect(transitionFailure(Object.assign(Error('raw secret'),{code:'42703'}),'BIND_PO_QUERY')).toBe('LOCAL_TRANSITION_BIND_PO_QUERY_42703');
 expect(transitionFailure(new TypeError('raw secret'),'BIND_ADAPTER_RECEIPT')).toBe('LOCAL_TRANSITION_BIND_ADAPTER_RECEIPT_TYPEERROR');
 expect(transitionFailure(Error('raw secret'),'ATTEST_M06_RECEIVING')).not.toContain('secret');
});
