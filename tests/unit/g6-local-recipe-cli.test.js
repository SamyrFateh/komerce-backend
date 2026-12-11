/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const {plan,assertEnvironment,assertTarget,main}=require('../../scripts/recette/local/recipe-cli');
const matrix=require('../../docs/recette/G6_PRE_STRESS_BUSINESS_SCENARIOS.json');
const {M06_STAGE_IDS}=require('../../scripts/recette/canonical/stage-registry');
const sha='a'.repeat(40),fingerprint='b'.repeat(24);
function identity(){return {version:{commit:sha},target:{db_fingerprint:fingerprint,identity:{komerce_env:'test',railway_environment:null}},
 local:{database:'komerce_m06_test',fingerprint},socket:{host:'127.0.0.1',port:5433,ro:'on'},
 expectedSha:sha,expectedFingerprint:fingerprint};}
function env(){return {NODE_ENV:'test',KOMERCE_ENV:'test',KOMERCE_RECIPE_SHA:sha,KOMERCE_RECIPE_DB_FINGERPRINT:fingerprint,KOMERCE_RECIPE_PG_PASSWORD:'test-only-placeholder'};}
describe('G6 permanent local recipe read-only boundary',()=>{
 test('M06 plan uses canonical 14 stages and grants no execution',()=>{
  const p=plan('M06');expect(p.scenarios[0].profiles[0].stages).toEqual(M06_STAGE_IDS);
  expect(p.scenarios[0].profiles[0].stages).toHaveLength(14);expect(p.scenarios[0].profiles[0]).toMatchObject({adapter:'PARTIAL_SCOPE',blocker:{code:'C04_QUALIFIED_MULTI_SELLER_CONTRACT'},cells:[{key:'M06-C04-KM',ready:false,binding:'PARTIAL_SCOPE'}]});expect(p.execution_authorized).toBe(false);expect(p.verdict).toBe('NOT_PROVEN');
 });
 test('all preserves the exact official 46 ids and explicit subcases',()=>{
  const p=plan('all');expect(p.scenarios.map(s=>s.id)).toEqual(matrix.scenarios.map(s=>s.id));expect(p.scenarios).toHaveLength(46);
  expect(p.scenarios.find(s=>s.id==='N26').profiles.map(s=>s.profile)).toEqual(['N26a','N26b']);
  expect(p.scenarios.find(s=>s.id==='N39').profiles.map(s=>s.profile)).toEqual(['N39F1','N39F2','N39F3']);
  expect(p.scenarios.find(s=>s.id==='M04').markets).toEqual(['CM']);
  expect(p.scenarios.find(s=>s.id==='M05').markets).toEqual(['CG']);
  expect(p.scenarios.find(s=>s.id==='N01').profiles[0].adapter).toBe('BOUND_TECHNICAL');
  expect(p.scenarios.find(s=>s.id==='N35').profiles[0].adapter).toBe('BOUND_TECHNICAL');
  expect(p.scenarios.find(s=>s.id==='N27').profiles[0].adapter).toBe('BOUND_TECHNICAL');
 });
 test('unknown scenario and unimplemented execution fail closed',async()=>{
  expect(()=>plan('UNKNOWN')).toThrow('LOCAL_SCENARIO_UNKNOWN');
  await expect(main(['test','M01'])).rejects.toThrow('LOCAL_COMMAND_NOT_IMPLEMENTED');
  await expect(main(['resume','M01'])).rejects.toThrow('LOCAL_COMMAND_NOT_IMPLEMENTED');
 });
 test('local environment is explicit and requires a pinned target',()=>{
  expect(()=>assertEnvironment(env())).not.toThrow();
  expect(()=>assertEnvironment({...env(),NODE_ENV:'production'})).toThrow('LOCAL_TEST_ENV_REQUIRED');
  expect(()=>assertEnvironment({...env(),RAILWAY_ENVIRONMENT_NAME:'staging'})).toThrow('LOCAL_RAILWAY_FORBIDDEN');
  expect(()=>assertEnvironment({...env(),KOMERCE_RECIPE_SHA:''})).toThrow('LOCAL_EXPECTED_SHA_REQUIRED');
  expect(()=>assertEnvironment({...env(),KOMERCE_RECIPE_DB_FINGERPRINT:''})).toThrow('LOCAL_EXPECTED_FINGERPRINT_REQUIRED');
  expect(()=>assertEnvironment({...env(),KOMERCE_RECIPE_PG_PASSWORD:''})).toThrow('LOCAL_VAULT_REQUIRED');
 });
 test('only matching local HTTP and read-only PG is accepted, without certification',()=>{
  expect(assertTarget(identity())).toMatchObject({target_confirmed:true,verdict:'NOT_PROVEN',execution_authorized:false});
  const a=identity();a.version.commit='c'.repeat(40);expect(()=>assertTarget(a)).toThrow('LOCAL_SHA_DRIFT');
  const b=identity();b.target.identity.komerce_env='staging';expect(()=>assertTarget(b)).toThrow('LOCAL_HTTP_ENV_MISMATCH');
  const c=identity();c.target.identity.railway_environment='staging';expect(()=>assertTarget(c)).toThrow('LOCAL_HTTP_ENV_MISMATCH');
  for(const socket of [{host:'192.0.2.1',port:5433,ro:'on'},{host:'127.0.0.1',port:5432,ro:'on'},{host:'127.0.0.1',port:5433,ro:'off'}]){
   expect(()=>assertTarget({...identity(),socket})).toThrow('LOCAL_PG_ADDRESS_OR_READONLY_MISMATCH');
  }
  const d=identity();d.local.database='komerce_rm5712';expect(()=>assertTarget(d)).toThrow('LOCAL_PG_ADDRESS_OR_READONLY_MISMATCH');
  const e=identity();e.target.db_fingerprint='c'.repeat(24);expect(()=>assertTarget(e)).toThrow('LOCAL_DB_FINGERPRINT_MISMATCH');
  const f=identity();f.local.fingerprint='c'.repeat(24);expect(()=>assertTarget(f)).toThrow('LOCAL_DB_FINGERPRINT_MISMATCH');
 });
});
