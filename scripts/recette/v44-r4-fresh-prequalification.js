/** @komerce-arch-lite
 * @role v44-r4-fresh-prequalification
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Read-only prequalification before creating a fresh M01 KM order.
 * @db-read markets, users, relais, market_cash_destinations, cash_custody_movements, cash_deposits
 * @db-write none
 * @impact-areas staging-only
 */
'use strict';
const fs=require('node:fs');
const {confirmTarget}=require('./target-guard');
const BASE='https://komerce-backend-production.up.railway.app';
const TITLE='[staging-op] v44-r4-fresh-M01-KM prequalify';
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const ACTORS=[
 ['admin','E2E_ADMIN_','admin','cash','review'],
 ['finance','E2E_FINANCE_','finance','cash','receive'],
 ['relay','E2E_AGENT_RELAIS_','agent_relais','relay','declare'],
 ['hub','E2E_AGENT_HUB_','agent_hub','hub'],
 ['director','E2E_HUB_DIRECTOR_','agent_hub','hub'],
 ['forwarder','E2E_AGENT_TRANSITAIRE_','agent_transitaire','shipping'],
];
function check(ok,code){if(!ok)throw Error('V44_M01_PREQUAL_'+code)}
function guard(env){
 return env.GITHUB_REPOSITORY==='SamyrFateh/komerce-backend'&&env.GITHUB_EVENT_NAME==='issues'&&
 env.GITHUB_ACTOR===env.GITHUB_REPOSITORY_OWNER&&env.GITHUB_RUN_ATTEMPT==='1'&&env.R4_ISSUE_TITLE===TITLE&&
 env.NODE_ENV==='test'&&env.KOMERCE_ENV==='staging'&&env.KOMERCE_TARGET_ENV==='staging'&&
 env.EXPECTED_RAILWAY_ENVIRONMENT==='staging'&&env.STAGING_BASE_URL===BASE&&
 /^[a-f0-9]{40}$/.test(env.GITHUB_SHA||'')&&(env.GITHUB_SHA===env.E2E_EXPECTED_DEPLOY_SHA||env.G6_V44_R4_RUNTIME_EQUIVALENT==='1');
}
async function runtime(env){
 const res=await fetch(BASE+'/health/version',{redirect:'error'});
 check(res.ok&&(await res.json()).commit===env.E2E_EXPECTED_DEPLOY_SHA,'SHA_DRIFT');
}
async function actorRead(env,prefix,role){
 check(env[prefix+'EMAIL']&&env[prefix+'PASSWORD'],'CREDENTIALS_MISSING_'+role);
 const res=await fetch(BASE+'/api/auth/login',{method:'POST',redirect:'error',
  headers:{'content-type':'application/json',origin:BASE},
  body:JSON.stringify({email:env[prefix+'EMAIL'],password:env[prefix+'PASSWORD']})});
 check(res.ok,'LOGIN_REFUSED_'+role);
 const data=await res.json();
 check(data.user?.role===role,'LOGIN_ROLE_DRIFT_'+role);
 const cookies=typeof res.headers.getSetCookie==='function'?res.headers.getSetCookie():[res.headers.get('set-cookie')||''];
 const cookie=cookies.map(v=>v.split(';')[0]).filter(Boolean).join('; ');
 check(cookie,'COOKIE_MISSING_'+role);
 return async path=>{
  const r=await fetch(BASE+path,{method:'GET',redirect:'error',headers:{cookie,origin:BASE}});
  check(r.ok,'READ_REFUSED_'+role+'_'+r.status);
  return r.json();
 };
}
async function main(env=process.env){
 check(guard(env),'OWNER_STAGING_GUARD');
 const db=require('../../db');
 const dir='test-results/v44-r4-phase';
 fs.mkdirSync(dir,{recursive:true});
 const report={schema:'komerce-v44-m01-prequalification/1',sha:env.E2E_EXPECTED_DEPLOY_SHA,run_id:env.GITHUB_RUN_ID,market:'KM',
  verdict:'BLOCKED',actors:[],business_write:false,sql_write:false,production_permitted:false};
 const save=()=>fs.writeFileSync(dir+'/prequalification.json',JSON.stringify(report,null,2)+'\n');
 try{
  await runtime(env);
  const target=await confirmTarget({db,env});
  check(target.confirmed,'TARGET_DRIFT');
  report.db_fingerprint=target.fingerprint;
  check((await db.query('SHOW default_transaction_read_only')).rows[0]?.default_transaction_read_only==='on','SQL_NOT_READ_ONLY');
  const markets=(await db.query("SELECT id,code,currency,lifecycle_status,is_active FROM markets WHERE code='KM'")).rows;
  check(markets.length===1&&markets[0].currency==='KMF'&&markets[0].lifecycle_status==='ACTIVE'&&markets[0].is_active===true,'MARKET_NOT_ACTIVE');
  const market=markets[0];report.market_id=market.id;
  const destinations=(await db.query("SELECT id,label,currency,status FROM market_cash_destinations WHERE market_id=$1 AND status='ACTIVE' AND currency='KMF' ORDER BY id",[market.id])).rows.filter(d=>/SIM[- ]STAGING|RECETTE|E2E/i.test(d.label));
  report.test_destinations=destinations.map(d=>({id:d.id,label:d.label}));
  const destination=env.G6_V44_R4_CASH_TEST_DESTINATION_ID;
  check(UUID.test(destination||'')&&destinations.some(d=>d.id===destination),'TEST_DESTINATION_NOT_PINNED');
  report.destination_id=destination;
  const date=env.G6_V44_R4_CUSTOMS_DATE;
  check(/^\d{4}-\d{2}-\d{2}$/.test(date||'')&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date,'CUSTOMS_FIXTURE_DATE_REQUIRED');
  report.customs_fixture_date=date;
  for(const [name,prefix,role,view,authority] of ACTORS){
   await runtime(env);
   const get=await actorRead(env,prefix,role),me=await get('/api/auth/me'),caps=await get('/api/market-delegation/session/capabilities');
   check(UUID.test(me.id||'')&&me.role===role&&caps.role===role&&caps.destinations?.includes(view)&&!report.actors.some(a=>a.id===me.id),'ACTOR_SCOPE_'+name);
   const actor={name,id:me.id,role,destinations:caps.destinations,market_km:caps.markets?.some(x=>x.market_code==='KM')===true};
   const rows=(await db.query('SELECT id,role::text AS role,relais_id FROM users WHERE id=$1',[me.id])).rows;
   check(rows.length===1&&rows[0].role===role,'ACTOR_PG_'+name);
   if(name==='relay'){
    const relays=(await db.query("SELECT id FROM relais WHERE id=$1 AND market_id=$2 AND is_active=TRUE",[rows[0].relais_id,market.id])).rows;
    check(relays.length===1&&caps.relay?.relais_id===relays[0].id&&caps.relay.market_code==='KM','RELAY_SCOPE');
    actor.relais_id=relays[0].id;
    const movements=(await db.query("SELECT COUNT(*)::int AS count,COALESCE(SUM(delta_kmf),0)::text AS balance FROM cash_custody_movements WHERE holder_id=$1 AND market_id=$2",[me.id,market.id])).rows[0];
    const pending=(await db.query("SELECT COUNT(*)::int AS count FROM cash_deposits WHERE agent_id=$1 AND market_id=$2 AND status='pending'",[me.id,market.id])).rows[0];
    actor.cash_history_count=movements.count;actor.cash_balance_kmf=Number(movements.balance);actor.pending_deposits=pending.count;
   }else check(actor.market_km,'MARKET_SCOPE_'+name);
   if(authority){
    const api='/api/admin/workspaces/accounting/market/KM',a=await get(api+'/custody/actions');
    check(a.market==='KM'&&a.actor?.id===me.id&&a.actor.role===role&&a.actions?.[authority]===true,'CASH_AUTHORITY_'+name);
    actor.cash_authority=authority;
    if(name==='relay'){
     const workspace=await get(api);
     check(workspace.scope?.code==='KM'&&workspace.custody?.destinations?.some(d=>d.id===destination&&d.status==='ACTIVE'&&d.currency==='KMF'),'DESTINATION_NOT_OFFERED');
    }
   }
   if(name==='director'){
    const rights=await get('/api/hub/administration');
    check(rights.viewer_grants?.purchase_commitment===true&&rights.viewer_grants?.supplier_payment===true,'DIRECTOR_GRANTS');
    actor.director_grants={purchase_commitment:true,supplier_payment:true};
   }
   report.actors.push(actor);save();
  }
  const relay=report.actors.find(a=>a.name==='relay');
  // The current cash oracle demands an isolated holder's entire history.
  // Never create a new paid order if that later condition is already impossible.
  check(relay.cash_history_count===0&&relay.cash_balance_kmf===0&&relay.pending_deposits===0,'CASH_HOLDER_NOT_ISOLATED');
  await runtime(env);
  check((await confirmTarget({db,env})).fingerprint===report.db_fingerprint,'DB_DRIFT');
  report.verdict='V44_M01_PREQUALIFICATION_READ_ONLY_PASS_OWNER_REVIEW_REQUIRED';
 }catch(e){report.blocker=/^V44_M01_PREQUAL_[A-Za-z0-9_]+$/.test(e.message)?e.message:'V44_M01_PREQUAL_READ_FAILED';process.exitCode=1}
 finally{save();await db.pool.end();console.log(JSON.stringify(report))}
}
if(require.main===module)main().catch(e=>{console.error(/^V44_M01_PREQUAL_[A-Z0-9_]+$/.test(e.message)?e.message:'V44_M01_PREQUAL_FAILED');process.exitCode=1});
module.exports={guard};
