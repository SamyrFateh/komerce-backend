/** @komerce-arch-lite
 * @role g6-local-exhaustive-campaign-tests
 * @domain recette
 * @layer test
 * @owner backend-core
 * @purpose Guard exhaustive campaign accounting and non-replay boundaries.
 * @impact-areas recette, safety
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {expand}=require('../../scripts/recette/local/campaign-registry');
const {readonly,expected,positive,prerequisite,safePrewrite,summary}=require('../../scripts/recette/local/campaign-sweep');
const identity={sha:'a'.repeat(40),db_fingerprint:'b'.repeat(24)};
const cell=k=>expand().find(c=>c.key===k);
test('all 149 cells have an exact positive verdict; prefix and failed proof are not pass',()=>{
 const cells=expand();expect(cells).toHaveLength(149);for(const c of cells)expect(expected(c)).toMatch(/^LOCAL_/);
 const c=cell('M02-KM'),p={...identity,scenario_id:'M02',market:'KM',external_effects:false,verdict:expected(c)};
 expect(positive(c,p,identity)).toBe(true);
 expect(positive(c,{...p,verdict:'LOCAL_M02_PURCHASING_PREFIX_ONLY'},identity)).toBe(false);
 expect(positive(c,{...p,market:'CM'},identity)).toBe(false);
});
test('shared stock uncertainty cannot be treated as independent read-only work',()=>{
 expect(readonly(cell('N01-KM'))).toBe(true);
 expect(readonly(cell('N03-SUSPENDED-KM'))).toBe(true);
 expect(readonly(cell('N03-ROUTE_MISSING-KM'))).toBe(false);
 expect(readonly(cell('N34-KM'))).toBe(false);
 const inventory={markets:[{market:'KM',route:{facts:{market_lifecycle:'ACTIVE',route_available:true}}}]};
 expect(prerequisite(cell('N03-SUSPENDED-KM'),inventory,{flags:{}})).toBe('LOCAL_N03_ISOLATED_SUSPENDED_MARKET_REQUIRED');
 expect(prerequisite(cell('M06-C04-KM'),inventory,{flags:{}})).toBe('LOCAL_IMPORT_OPT_IN_RUNTIME_REQUIRED');
});
test('retry only an exact prewrite report with no order, no steps and no durable intent',()=>{
 const cache=fs.mkdtempSync(path.join(os.tmpdir(),'g6-sweep-'));
 try{
  const c=cell('M02-KM'),d=path.join(cache,'g6-local-M02-example');fs.mkdirSync(d);
  const p={...identity,scenario_id:'M02',market:'KM',verdict:'BLOCKED',failure:{stage:'PREFLIGHT'},steps:[],writes:[]};
  const f=path.join(d,'journey.json');fs.writeFileSync(f,JSON.stringify(p));
  expect(safePrewrite(cache,new Set(),c,identity)).toBe(true);
  fs.writeFileSync(f,JSON.stringify({...p,writes:[{key:'checkout'}]}));expect(safePrewrite(cache,new Set(),c,identity)).toBe(false);
  fs.writeFileSync(f,JSON.stringify(p));fs.writeFileSync(path.join(cache,'g6-local-M02-pending-'+identity.db_fingerprint+'.json'),'{}');
  expect(safePrewrite(cache,new Set(),c,identity)).toBe(false);
 }finally{fs.rmSync(cache,{recursive:true,force:true});}
});
test('group all non-pass cells without counting prerequisites as executed',()=>{
 const r=summary({cells:[{key:'a',status:'PASS'},{key:'b',status:'PREREQ',reason:'LOCK'},{key:'c',status:'PREREQ',reason:'LOCK'},{key:'d',status:'REVIEW_REQUIRED',reason:'UNCERTAIN'}]});
 expect(r).toMatchObject({total:4,PASS:1,PREREQ:2,REVIEW_REQUIRED:1,causes:[{reason:'LOCK',count:2,keys:['b','c']},{reason:'UNCERTAIN',count:1,keys:['d']}]});
});

 test('mixed-SHA historical reconciliation is not counted as current PASS',()=>{const r=summary({cells:[{key:'M02-KM',status:'HISTORICAL_RECONCILED',reason:'LOCAL_M02_LEGACY_MIXED_SHA_NO_REPLAY'},{key:'N01-KM',status:'PASS'}]});expect(r).toMatchObject({total:2,PASS:1,HISTORICAL_RECONCILED:1,PREREQ:0});});
