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

const qualification=require('../../scripts/recette/local/campaign-qualification');
test('canonical-first policy accounts for every original cell and keeps distinct obligations',()=>{
 const p=qualification.plan(expand()),get=k=>p.rows.find(x=>x.key===k);
 expect(p.total).toBe(149);expect(p.rows).toHaveLength(149);
 expect(p.planned_executions).toBe(p.total-p.counts.SHARED);
 expect(get('N07-CM')).toMatchObject({kind:'SHARED',references:['N07-KM']});
 expect(get('N08-CG')).toMatchObject({kind:'SHARED',references:['N08-KM']});
 expect(get('N03-ROUTE_MISSING-CG')).toMatchObject({kind:'SHARED',references:['N03-ROUTE_MISSING-KM']});
 expect(get('M04-C01-CM')).toMatchObject({kind:'SHARED',references:['M01-C01-KM','M04-C03-CM']});
 expect(get('M05-C03-CG').kind).toBe('INTEGRATION');
 expect(get('M02-CG').kind).toBe('INTEGRATION');
 for(const k of ['N31-CG','N39-N39F1-CG','N32-CM','N10-CM','N35-CG'])expect(get(k).kind).toBe('DIFFERENTIAL');
 expect(()=>qualification.plan(expand().filter(c=>c.key!=='N07-KM'))).toThrow('LOCAL_QUALIFICATION_CANONICAL_SIGNATURE_DRIFT');
});
test('mutualization requires direct verified positives, not history, review or inherited proof',()=>{
 const row={kind:'SHARED',references:['A','B']},digest='a'.repeat(64),verify=jest.fn();
 const ledger=[{key:'A',status:'PASS',proof_sha256:digest},{key:'B',status:'HISTORICAL_RECONCILED',proof_sha256:digest}];
 expect(qualification.shareState(row,ledger,verify).status).toBe('SHARED_PENDING');expect(verify).not.toHaveBeenCalled();
 for(const status of ['REVIEW_REQUIRED','COVERED_CANONICAL','SAFE_RETRY','PREREQ']){
  ledger[1].status=status;expect(qualification.shareState(row,ledger,verify).status).toBe('SHARED_PENDING');
 }
 ledger[1].status='PASS';expect(qualification.shareState(row,ledger,verify)).toMatchObject({status:'COVERED_CANONICAL',proofs:[{key:'A',proof_sha256:digest},{key:'B',proof_sha256:digest}]});
 expect(verify).toHaveBeenCalledTimes(2);
 expect(()=>qualification.shareState(row,ledger,()=>{throw Error('BAD_HASH');})).toThrow('BAD_HASH');
 expect(summary({cells:[{key:'A',status:'PASS'},{key:'B',status:'COVERED_CANONICAL'},{key:'C',status:'SHARED_PENDING'}]})).toMatchObject({total:3,PASS:1,COVERED_CANONICAL:1,SHARED_PENDING:1});
});

test('N10 requires runtime scope and an existing marked mobile fixture before checkout',()=>{
 const c=cell('N10-KM'),inventory={markets:[{market:'KM',provider_and_economic_fixtures:{status:'FOUND',facts:{n10_mobile_marked:0}}}]};
 expect(prerequisite(c,inventory,{flags:{}})).toBe('LOCAL_IMPORT_OPT_IN_RUNTIME_REQUIRED');
 const v={flags:{local_recipe_configured:true}};
 expect(prerequisite(c,inventory,v)).toBe('LOCAL_N10_PREREQ_MARKED_MOBILE_MONEY_FIXTURE');
 inventory.markets[0].provider_and_economic_fixtures.facts.n10_mobile_marked=1;
 expect(prerequisite(c,inventory,v)).toBeNull();
});
test('N10 exact fixture helper rejects absent and invalid provider without a writer',async()=>{
 const {readN10Fixture}=require('../../scripts/recette/local/campaign-import-final');
 const db={query:jest.fn().mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{id:'x',provider:'unknown',external_transaction_id:'synthetic'}]}).mockResolvedValueOnce({rows:[{id:'x',provider:'kartapay',external_transaction_id:'synthetic'}]})};
 await expect(readN10Fixture(db,'KM')).rejects.toThrow('LOCAL_N10_PREREQ_MARKED_MOBILE_MONEY_FIXTURE');
 await expect(readN10Fixture(db,'KM')).rejects.toThrow('LOCAL_N10_PREREQ_MARKED_MOBILE_MONEY_FIXTURE');
 await expect(readN10Fixture(db,'KM')).resolves.toMatchObject({provider:'kartapay'});
 expect(db.query.mock.calls.every(([sql,args])=>sql.startsWith('SELECT ')&&args[0]==='KM')).toBe(true);
});

test('N30 requires scope configuration before its available-order dashboard probe',()=>{
 const inventory={markets:[{market:'KM'}]};
 expect(prerequisite(cell('N30-KM'),inventory,{flags:{}})).toBe('LOCAL_IMPORT_OPT_IN_RUNTIME_REQUIRED');
 expect(prerequisite(cell('N30-KM'),inventory,{flags:{local_recipe_configured:true}})).toBeNull();
});
