/** @komerce-arch-lite
 * @role g6-local-account-census
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Diagnose actor shortages without reading or exporting passwords, changing roles or clearing security state.
 * @impact-areas recette, safety
 */
'use strict';
const path=require('node:path'),{createRequire}=require('node:module');
const check=(v,c)=>{if(!v)throw Error(c);};
async function run({env,identity}){
 const req=createRequire(path.join(env.KOMERCE_RECIPE_RUNTIME,'package.json')),{Client}=req('pg');
 const vault=new Set([...Object.values(JSON.parse(env.KOMERCE_RECIPE_ACCOUNTS||'{}')).map(x=>x.email),...Object.keys(JSON.parse(env.KOMERCE_RECIPE_MARKET_VAULT||'{}'))].filter(Boolean));
 const allowed=String(env.KOMERCE_RECIPE_BUYER_IDS||'').split(',').filter(Boolean);
 check(allowed.length>0&&allowed.every(x=>/^[a-f0-9-]{36}$/.test(x)),'LOCAL_CENSUS_SCOPE_REQUIRED');
 const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000,options:'-c default_transaction_read_only=on'});
 try{
  await db.connect();
  const {rows:[t]}=await db.query("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro");
  require('./m06-stage-checkpoint').assertLocalDbIdentity(t,await req('./services/target-identity').computeDbFingerprint(db),identity.db_fingerprint);
  const {rows}=await db.query("SELECT DISTINCT m.code market,u.id buyer_id,r.id relay_id,a.id agent_id,u.email=ANY($1::text[]) buyer_in_vault,a.email=ANY($1::text[]) agent_in_vault,u.id=ANY($2::uuid[]) AND lower(u.email) LIKE '%@komerce.test' buyer_in_scope,EXISTS(SELECT 1 FROM pickup_client_sessions s WHERE s.user_id=u.id AND s.relais_id=r.id AND s.status IN ('OPEN','ISSUED')) session_open,EXISTS(SELECT 1 FROM orders p WHERE p.user_id=u.id AND p.relais_id=r.id AND p.payment_status='paid' AND p.status='available') available_order,EXISTS(SELECT 1 FROM pickup_collect_failures f WHERE f.agent_id=a.id AND f.created_at>now()-interval '15 minutes') recent_failure FROM orders o JOIN users u ON u.id=o.user_id AND u.role='client' JOIN e2e_test_accounts t ON t.user_id=u.id JOIN relais r ON r.id=o.relais_id AND r.is_active JOIN markets m ON m.id=r.market_id JOIN users a ON a.relais_id=r.id AND a.role='agent_relais' JOIN e2e_test_accounts at ON at.user_id=a.id WHERE m.code IN ('KM','CM','CG')",[Array.from(vault),allowed]);
  const markets=['KM','CM','CG'].map(market=>{
   const all=rows.filter(x=>x.market===market),creds=all.filter(x=>x.buyer_in_vault&&x.agent_in_vault),scoped=creds.filter(x=>x.buyer_in_scope),free=scoped.filter(x=>!x.session_open&&!x.available_order);
   const count=(xs,k)=>new Set(xs.map(x=>x[k])).size;
   return {market,marked_pairs:all.length,marked_buyers:count(all,'buyer_id'),marked_agents:count(all,'agent_id'),buyer_vault_missing:all.filter(x=>!x.buyer_in_vault).length,agent_vault_missing:all.filter(x=>!x.agent_in_vault).length,pairs_with_credentials:creds.length,pairs_in_scope:scoped.length,blocked_open_session:scoped.filter(x=>x.session_open).length,blocked_available_order:scoped.filter(x=>x.available_order).length,eligible_pairs:free.length,eligible_distinct_buyers:count(free,'buyer_id'),eligible_relay_v2_pairs:free.filter(x=>!x.recent_failure).length,free_relays:count(free,'relay_id')};
  });
  return {mode:'READ_ONLY_ACCOUNT_CENSUS',sha:identity.sha,db_fingerprint:identity.db_fingerprint,markets,external_effects:false,execution_authorized:false};
 }finally{await db.end().catch(()=>{});}
}
module.exports={run};
