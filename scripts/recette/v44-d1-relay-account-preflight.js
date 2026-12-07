'use strict';
/**
 * @komerce-arch-lite
 * @role v44-d1-relay-account-preflight
 * @domain purchasing
 * @layer test
 * @owner backend-core
 * @purpose Read-only identity and relay assignment diagnostics for three existing D1 orders.
 * @impact-areas staging-only, logistics
 */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const db=require('../../db');
const {confirmTarget}=require('./target-guard');
const SHA='815504dce5c30096296921d43119633e431d08b1';
const TITLE='[staging-op] v44-d1-relay-account-preflight';
const fixtures=[['KM','KM-TE01-AW201'],['CM','CM-EX01-AED01'],['CG','CG-BR01-AJX01']];
const report={runtime:SHA,source_run:'47811935556',business_writes:false,accounts:[]};
const q=async(sql,args=[]) => (await db.query(sql,args)).rows;
const save=()=>fs.writeFileSync('v44-d1-relay-account-preflight.json',JSON.stringify(report,null,2)+'\n');
async function main(){
 assert.equal(process.env.KOMERCE_ENV,'staging');
 assert.equal(process.env.GITHUB_REPOSITORY,'SamyrFateh/komerce-backend');
 assert.equal(process.env.GITHUB_EVENT_NAME,'issues');
 assert.equal(process.env.GITHUB_ACTOR,process.env.GITHUB_REPOSITORY_OWNER);
 assert.equal(process.env.GITHUB_RUN_ATTEMPT,'1');assert.equal(process.env.D1_ISSUE_TITLE,TITLE);
 assert.ok((await confirmTarget({db})).confirmed);
 const v=await fetch(process.env.STAGING_BASE_URL+'/health/version',{redirect:'error',signal:AbortSignal.timeout(10000)});
 assert.equal(v.status,200);assert.equal((await v.json()).commit,SHA);
 assert.equal((await q('SHOW default_transaction_read_only'))[0].default_transaction_read_only,'on');
 for(const [market,reference] of fixtures){
  const wanted='recette-relais-'+market.toLowerCase()+'@komerce.co';
  const email=String(process.env['E2E_AGENT_RELAIS_'+market+'_EMAIL']||'').trim().toLowerCase();
  const r={market,reference,configured_email_matches_proposed:email===wanted,configured_email_present:Boolean(email),issues:[]};
  const destination=await q("SELECT r.id,r.name,r.is_active FROM orders o JOIN relais r ON r.id=o.relais_id JOIN markets m ON m.id=r.market_id WHERE o.reference=$1 AND m.code=$2 AND o.simulation_scope IS NULL",[reference,market]);
  assert.equal(destination.length,1,'EXACT_D1_RELAY_'+market);
  r.expected_relay=destination[0];
  const accounts=await q("SELECT id,role::text AS role,relais_id,account_activation_required FROM users WHERE lower(email)=$1",[wanted]);
  r.proposed_account_exists=accounts.length===1;
  if(!r.configured_email_matches_proposed)r.issues.push('CI_EMAIL_DOES_NOT_MATCH_PROPOSED_ACCOUNT');
  if(accounts.length!==1){r.issues.push('PROPOSED_ACCOUNT_NOT_FOUND');report.accounts.push(r);save();continue;}
  const u=accounts[0];
  r.role=u.role;r.activation_required=u.account_activation_required;r.relay_matches=u.relais_id===destination[0].id;
  if(u.role!=='agent_relais')r.issues.push('WRONG_ROLE');
  if(u.account_activation_required===true)r.issues.push('ACCOUNT_ACTIVATION_REQUIRED');
  if(!r.relay_matches)r.issues.push('WRONG_RELAY_ASSIGNMENT');
  if(!destination[0].is_active)r.issues.push('RELAY_INACTIVE');
  const membership=await q("SELECT 1 FROM assignment_memberships am JOIN market_operating_assignments a ON a.id=am.assignment_id JOIN markets m ON m.id=a.market_id WHERE am.user_id=$1 AND am.status='ACTIVE' AND a.status='ACTIVE' AND m.code=$2",[u.id,market]);
  r.active_market_membership=membership.length>0;
  if(!r.active_market_membership)r.issues.push('ACTIVE_MARKET_MEMBERSHIP_MISSING');
  r.note='Read-only metadata check; password and login not verified.';
  report.accounts.push(r);save();
 }
 report.status=report.accounts.every(x=>x.issues.length===0)?'METADATA_READY_LOGIN_NOT_VERIFIED':'ACCOUNT_METADATA_BLOCKED';
 console.log(JSON.stringify(report,null,2));if(report.status==='ACCOUNT_METADATA_BLOCKED')process.exitCode=1;
}
main().catch(e=>{report.status='GUARD_OR_QUERY_FAILED';report.reason=String(e.code||e.name||'ERROR');process.exitCode=1;}).finally(async()=>{save();await db.pool.end();});
