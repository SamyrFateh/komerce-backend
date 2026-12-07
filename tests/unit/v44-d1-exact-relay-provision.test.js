'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
/**
 * @komerce-arch-lite
 * @role test exact D1 relay provisioning guards
 * @domain infrastructure
 * @layer test
 * @owner backend-core
 * @impact-areas staging-only, auth-identity
 */
const {FIXTURES,validate,run}=require('../../scripts/recette/v44-d1-exact-relay-provision');
const title='[staging-op] v44-d1-exact-relay-provision';
function env(mode='dry-run'){
 const e={NODE_ENV:'test',KOMERCE_ENV:'staging',DATABASE_URL:'postgresql://fixture@localhost:5432/fixture',KOMERCE_STAGING_RESET_DB_PIN:'localhost:5432/fixture',STAGING_BASE_URL:'https://komerce-backend-production.up.railway.app',EXPECTED_RAILWAY_ENVIRONMENT:'staging',GITHUB_REPOSITORY:'SamyrFateh/komerce-backend',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'issues',GITHUB_ACTOR:'owner',GITHUB_REPOSITORY_OWNER:'owner',GITHUB_RUN_ATTEMPT:'1',D1_ISSUE_TITLE:title+'-'+mode,E2E_ADMIN_EMAIL:'fixture@example.com'};
 for(const a of FIXTURES){e['E2E_AGENT_RELAIS_'+a.market+'_EMAIL']='recette-relais-'+a.market.toLowerCase()+'@komerce.co';e['E2E_AGENT_RELAIS_'+a.market+'_PASSWORD']='Fixture9'+a.market;}
 if(mode==='execute')e.KOMERCE_STAGING_E2E_PROVISION_ACK='PROVISION-STAGING-E2E';
 return e;
}
test('exact three market and relay targets; execute also permits mandatory dry-run',()=>{
 expect(validate('dry-run',env('execute')).map(x=>x.market)).toEqual(['KM','CM','CG']);
 expect(validate('execute',env('execute')).map(x=>x.relay)).toEqual(FIXTURES.map(x=>x.relay));
});
test.each([
 ['KOMERCE_ENV','production'],['GITHUB_ACTOR','not-owner'],['GITHUB_RUN_ATTEMPT','2'],['D1_ISSUE_TITLE','unrelated'],['KOMERCE_STAGING_RESET_DB_PIN','other:5432/db'],['E2E_AGENT_RELAIS_CM_EMAIL','wrong@example.com'],['E2E_AGENT_RELAIS_CG_PASSWORD','short']
])('rejects invalid %s before connection',(key,value)=>{
 expect(()=>validate('dry-run',{...env(),[key]:value})).toThrow();
});
test('execute requires canonical confirmation',()=>{
 expect(()=>validate('execute',{...env('execute'),KOMERCE_STAGING_E2E_PROVISION_ACK:''})).toThrow();
});
function harness({existing=false,failAssign=false}={}){
 let created=0;
 const c={release:jest.fn(),query:jest.fn(async(sql,args=[])=>{
  if(sql.startsWith('SELECT u.id FROM users u JOIN'))return {rows:[{id:'admin'}]};
  if(sql.startsWith('SELECT r.id FROM orders'))return {rows:[{id:FIXTURES.find(f=>f.reference===args[0]).relay}]};
  if(sql.startsWith('SELECT id FROM users WHERE lower'))return {rows:existing?[{id:'existing'}]:[]};
  if(sql.startsWith('INSERT INTO e2e_test_accounts'))return {rowCount:1};
  if(sql.includes('assignment_capability_ceiling'))return {rows:[]};
  if(sql.startsWith('SELECT u.role::text'))return {rows:[{role:'agent_relais',relais_id:FIXTURES[Number(args[0])-1].relay,account_activation_required:false}]};
  if(sql.startsWith('SELECT m.code FROM assignment_memberships'))return {rows:[{code:FIXTURES[Number(args[0])-1].market}]};
  return {rows:[]};
 })};
 const deps={bcrypt:{hash:jest.fn(async()=> 'hash')},users:{createAdminUser:jest.fn(async()=>({rows:[{id:String(++created)}]})),assignAgentRelais:jest.fn(async()=>({status:failAssign?'not_agent_relais':'assigned'}))},delegation:{resolveActiveAssignmentByMarketCode:jest.fn(async()=>({assignment_id:'assignment'})),addMembership:jest.fn(async()=>({}))}};
 return {c,deps,db:{getClient:jest.fn(async()=>c)},guard:jest.fn(async()=>({confirmed:true})),fetchImpl:jest.fn(async()=>({status:200,json:async()=>({commit:'815504dce5c30096296921d43119633e431d08b1'})}))};
}
test('dry-run creates only three exact fixtures via canonical writers and rolls back',async()=>{
 const h=harness();const report=await run({...h,mode:'dry-run',env:env()});
 expect(report.status).toBe('DRY_RUN_ROLLED_BACK');expect(report.committed).toBe(false);
 expect(h.deps.users.createAdminUser).toHaveBeenCalledTimes(3);
 expect(h.deps.users.assignAgentRelais.mock.calls.map(x=>x[1].relaisId)).toEqual(FIXTURES.map(x=>x.relay));
 expect(h.c.query).toHaveBeenCalledWith('ROLLBACK');expect(h.c.query).not.toHaveBeenCalledWith('COMMIT');
 expect(h.fetchImpl).toHaveBeenCalledTimes(2);
});
test('existing identity refuses entire operation before any writer',async()=>{
 const h=harness({existing:true});await expect(run({...h,mode:'dry-run',env:env()})).rejects.toThrow('EXISTING_ACCOUNT_REFUSED_KM');
 expect(h.deps.users.createAdminUser).not.toHaveBeenCalled();expect(h.c.query).toHaveBeenCalledWith('ROLLBACK');
});
test('failed relay assignment rolls back without committing',async()=>{
 const h=harness({failAssign:true});await expect(run({...h,mode:'execute',env:env('execute')})).rejects.toThrow('ASSIGN_FAILED_KM');
 expect(h.c.query).toHaveBeenCalledWith('ROLLBACK');expect(h.c.query).not.toHaveBeenCalledWith('COMMIT');
});
