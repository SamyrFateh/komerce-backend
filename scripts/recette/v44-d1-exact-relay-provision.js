'use strict';
/**
 * @komerce-arch-lite
 * @role v44-d1-exact-relay-provision
 * @domain infrastructure
 * @layer test
 * @owner backend-core
 * @purpose Provision only the three absent E2E relay actors for existing D1 orders, using canonical writers.
 * @impact-areas staging-only, auth-identity, market-delegation, logistics
 */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {assertProvisionAllowed,ensureRelayAgentMembership,markE2eTestAccount}=require('./staging-e2e-provision');
const SHA='815504dce5c30096296921d43119633e431d08b1';
const TITLE='[staging-op] v44-d1-exact-relay-provision';
const FIXTURES=Object.freeze([
 Object.freeze({market:'KM',reference:'KM-TE01-AW201',relay:'00000000-0000-0000-0000-0000000000a1',currency:'KMF'}),
 Object.freeze({market:'CM',reference:'CM-EX01-AED01',relay:'258157ee-96b9-4905-a436-888c5c7a867f',currency:'XAF'}),
 Object.freeze({market:'CG',reference:'CG-BR01-AJX01',relay:'05644329-8078-4466-a174-49fb4606a67b',currency:'XAF'}),
]);
function validate(mode,env){
 assertProvisionAllowed(mode,env);
 assert.equal(env.GITHUB_REPOSITORY,'SamyrFateh/komerce-backend');
 assert.equal(env.GITHUB_REF,'refs/heads/main');
 assert.equal(env.GITHUB_EVENT_NAME,'issues');
 assert.equal(env.GITHUB_ACTOR,env.GITHUB_REPOSITORY_OWNER);
 assert.equal(env.GITHUB_RUN_ATTEMPT,'1');
 assert.equal(env.D1_ISSUE_TITLE,TITLE+'-'+mode);
 assert.equal(env.STAGING_BASE_URL,'https://komerce-backend-production.up.railway.app');
 assert.ok(env.E2E_ADMIN_EMAIL,'ADMIN_FIXTURE_REQUIRED');
 const accounts=FIXTURES.map(f=>{
  const prefix='E2E_AGENT_RELAIS_'+f.market;
  const email=String(env[prefix+'_EMAIL']||'').trim().toLowerCase();
  const password=String(env[prefix+'_PASSWORD']||'');
  assert.ok(email==='recette-relais-'+f.market.toLowerCase()+'@komerce.co','EXACT_E2E_EMAIL_'+f.market);
  assert.ok(password.length>=8&&/[A-Z]/.test(password)&&/[0-9]/.test(password),'E2E_PASSWORD_POLICY_'+f.market);
  return {...f,email,password};
 });
 assert.equal(new Set(accounts.map(x=>x.password)).size,accounts.length,'DISTINCT_E2E_PASSWORDS_REQUIRED');
 return accounts;
}
async function run({mode,env=process.env,db,deps,guard,fetchImpl=fetch}){
 const accounts=validate(mode,env);
 assert.ok((await guard({db,env})).confirmed,'TARGET_NOT_CONFIRMED');
 const version=async()=>{
  const r=await fetchImpl(env.STAGING_BASE_URL+'/health/version',{redirect:'error',signal:AbortSignal.timeout(10000)});
  assert.equal(r.status,200);assert.equal((await r.json()).commit,SHA,'RUNTIME_SHA_DRIFT');
 };
 await version();
 const c=await db.getClient();
 const q=async(sql,args=[]) => (await c.query(sql,args)).rows;
 const one=async(sql,args,code)=>{const a=await q(sql,args);assert.equal(a.length,1,code);return a[0];};
 const report={mode,runtime:SHA,accounts:[],business_writes:false,committed:false};
 try{
  await c.query('BEGIN');
  const admin=await one("SELECT u.id FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id WHERE lower(u.email)=lower($1) AND u.role='admin' AND u.account_activation_required IS FALSE",[env.E2E_ADMIN_EMAIL],'EXACT_EXISTING_E2E_ADMIN');
  // Preflight every identity before creating any. An existing account is never modified.
  for(const a of accounts){
   const destination=await one("SELECT r.id FROM orders o JOIN relais r ON r.id=o.relais_id JOIN markets m ON m.id=r.market_id WHERE o.reference=$1 AND o.simulation_scope IS NULL AND m.code=$2 AND m.is_active AND r.is_active",[a.reference,a.market],'EXACT_D1_DESTINATION_'+a.market);
   assert.equal(destination.id,a.relay,'D1_RELAY_DRIFT_'+a.market);
   assert.equal((await q('SELECT id FROM users WHERE lower(email)=$1',[a.email])).length,0,'EXISTING_ACCOUNT_REFUSED_'+a.market);
  }
  for(const a of accounts){
   const {rows:[created]}=await deps.users.createAdminUser(c,{fullName:'E2E Recette Relais '+a.market,email:a.email,phone:null,role:'agent_relais',currencyPref:a.currency,passwordHash:await deps.bcrypt.hash(a.password,12)});
   assert.ok(created?.id,'CREATE_FAILED_'+a.market);
   await markE2eTestAccount(c,{userId:created.id,actorId:admin.id});
   const assigned=await deps.users.assignAgentRelais(c,{userId:created.id,relaisId:a.relay});
   assert.equal(assigned.status,'assigned','ASSIGN_FAILED_'+a.market);
   await ensureRelayAgentMembership(c,deps,{userId:created.id,marketCode:a.market,actorId:admin.id});
   const readback=await one("SELECT u.role::text AS role,u.relais_id,u.account_activation_required FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id WHERE u.id=$1",[created.id],'EXACT_E2E_USER');
   assert.equal(readback.role,'agent_relais');assert.equal(readback.relais_id,a.relay);assert.equal(readback.account_activation_required,false);
   const membership=await q("SELECT m.code FROM assignment_memberships am JOIN market_operating_assignments a ON a.id=am.assignment_id JOIN markets m ON m.id=a.market_id WHERE am.user_id=$1 AND am.status='ACTIVE' AND a.status='ACTIVE'",[created.id]);
   assert.deepEqual(membership.map(x=>x.code),[a.market],'EXACT_SINGLE_MARKET_MEMBERSHIP');
   report.accounts.push({market:a.market,relay:a.relay,reference:a.reference,user_id:created.id,role:'agent_relais',membership:'ACTIVE',activation_required:false});
  }
  await version();
  await c.query(mode==='execute'?'COMMIT':'ROLLBACK');
  report.committed=mode==='execute';
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 if(mode==='execute'){
  for(const a of accounts){
   const proof=report.accounts.find(x=>x.market===a.market);
   try{
    await version();
    const res=await fetchImpl(env.STAGING_BASE_URL+'/api/auth/login',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Origin:env.STAGING_BASE_URL},body:JSON.stringify({email:a.email,password:a.password}),signal:AbortSignal.timeout(10000)});
    assert.equal(res.status,200);
    const cookie=res.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
    assert.ok(cookie);
    const me=await fetchImpl(env.STAGING_BASE_URL+'/api/auth/me',{headers:{Cookie:cookie},redirect:'error',signal:AbortSignal.timeout(10000)});
    assert.equal(me.status,200);const u=await me.json();assert.equal(u.id,proof.user_id);assert.equal(u.role,'agent_relais');
    proof.login='PASS';
   }catch{proof.login='FAIL';}
  }
 }
 report.status=mode==='dry-run'?'DRY_RUN_ROLLED_BACK':report.accounts.every(x=>x.login==='PASS')?'THREE_E2E_RELAYS_READY':'ACCOUNTS_CREATED_LOGIN_NOT_PROVEN';
 return report;
}
async function main(){
 const db=require('../../db');
 const mode=process.argv[2];let report;
 try{
  report=await run({mode,db,guard:require('./target-guard').confirmTarget,deps:{users:require('../../services/user-mutation-service'),delegation:require('../../services/market-delegation-service'),bcrypt:require('bcryptjs')}});
  if(!['DRY_RUN_ROLLED_BACK','THREE_E2E_RELAYS_READY'].includes(report.status))process.exitCode=1;
 }catch(e){report={status:'REFUSED_OR_ROLLED_BACK',mode,error:String(e.code||e.name||'ERROR'),business_writes:false};process.exitCode=1;}
 finally{fs.writeFileSync('v44-d1-exact-relay-provision.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));await db.pool.end();}
}
if(require.main===module)main();
module.exports={FIXTURES,validate,run};
