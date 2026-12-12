/** @komerce-arch-lite
 * @role g6-local-source-integrity-campaign
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose N34 protected supplier refusals and original explicit-source lineage with local Chromium and PostgreSQL.
 * @impact-areas recette, sourcing, purchasing, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module'),{randomUUID}=require('node:crypto'),{isDeepStrictEqual:equal}=require('node:util');
const BASE='http://127.0.0.1:3917';
const check=(v,c)=>{if(!v)throw Error(c)};
const SOURCE=Object.freeze({candidateId:'4e362b24-dc2b-4dcf-ac7b-fdad9b36e4a3',productId:'938d29e4-e94d-440b-829f-b2065f569f34',expectedSupplierId:'00f5609d-9bb0-4559-b688-8dc28db2f5ae'});
function assertRefusal(response,count,blocked){
 check(count===1&&blocked===0&&response?.status===409&&response?.code==='CENTRAL_HUB_SUPPLIER_IMMUTABLE','LOCAL_N34_DELETE_NOT_REFUSED');
}
function assertUnchanged(before,after){check(equal(before,after),'LOCAL_N34_BUSINESS_EFFECT_DRIFT');}
async function snapshot(db,id){
 const {rows}=await db.query(`SELECT
  (SELECT md5(to_jsonb(s)::text) FROM suppliers s WHERE s.id=$1) AS supplier_hash,
  (SELECT md5(COALESCE(jsonb_agg(to_jsonb(po) ORDER BY po.id)::text,'[]'))
     FROM purchase_orders po WHERE po.supplier_id=$1) AS po_hash,
  (SELECT COUNT(*)::int FROM purchase_orders po WHERE po.supplier_id=$1) AS po_count,
  (SELECT md5(COALESCE(jsonb_agg(to_jsonb(pl) ORDER BY pl.id)::text,'[]'))
     FROM purchase_lines pl WHERE pl.supplier_id=$1) AS purchase_line_hash,
  (SELECT COUNT(*)::int FROM purchase_lines pl WHERE pl.supplier_id=$1 AND pl.cancelled_at IS NULL) AS open_line_count,
  (SELECT md5(COALESCE(jsonb_agg(to_jsonb(ps) ORDER BY ps.id)::text,'[]'))
     FROM product_suppliers ps WHERE ps.supplier_id=$1) AS mapping_hash,
  (SELECT md5(COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.id)::text,'[]'))
     FROM purchase_order_authorizations a
     JOIN purchase_orders po ON po.id=a.purchase_order_id WHERE po.supplier_id=$1) AS authorization_hash,
  (SELECT COUNT(*)::int FROM purchase_order_authorizations a
     JOIN purchase_orders po ON po.id=a.purchase_order_id WHERE po.supplier_id=$1) AS authorization_count`,[id]);
 check(rows.length===1&&!!rows[0].supplier_hash,'LOCAL_N34_PG_SNAPSHOT_MISSING');
 return rows[0];
}

function config(env,identity){
 const root=env.KOMERCE_RECIPE_RUNTIME,cache=env.KOMERCE_RECIPE_CACHE,chrome=env.KOMERCE_RECIPE_CHROME;
 check([root,cache,chrome].every(x=>typeof x==='string'&&path.isAbsolute(x))&&path.basename(root)==='komerce-runtime-main-'+identity.sha.slice(0,9),'LOCAL_N34_PINNED_RUNTIME_REQUIRED');
 const req=createRequire(path.join(root,'package.json')),{Client}=req('pg');
 const defaults=JSON.parse(env.KOMERCE_RECIPE_ACCOUNTS||'null'),vault=Object.assign(Object.create(null),JSON.parse(env.KOMERCE_RECIPE_MARKET_VAULT||'{}'));
 for(const a of Object.values(defaults||{}))if(a?.email&&a.password)vault[a.email]=a;
 check(Object.keys(vault).length>0,'LOCAL_N34_ADMIN_VAULT_REQUIRED');
 const base={host:'127.0.0.1',port:5433,user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000};
 return {req,root,cache,chrome,vault,db:new Client({...base,database:'komerce_m06_test',options:'-c default_transaction_read_only=on'}),isolated:(readOnly=false)=>new Client({...base,database:'komerce_n38_test',...(readOnly?{options:'-c default_transaction_read_only=on'}:{})})};
}
async function attest(db,req,identity,getHealth){
 const {rows:[t]}=await db.query("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro");
 const f=await req('./services/target-identity').computeDbFingerprint(db);
 require('./m06-stage-checkpoint').assertLocalDbIdentity(t,f,identity.db_fingerprint);
 const v=await getHealth('/health/version'),h=await getHealth('/health');
 check(v.commit===identity.sha&&v.flags?.stripe_mode==='test'&&h.target?.db_fingerprint===identity.db_fingerprint&&h.target?.identity?.komerce_env==='test'&&!h.target.identity.railway_environment,'LOCAL_N34_TARGET_DRIFT');
}
async function lineage(db,oracles){
 const evidence=await oracles.explicitSupplierProvenance(db,SOURCE);
 const {rows}=await db.query('SELECT candidate_ref FROM sourcing_candidates WHERE id=$1',[SOURCE.candidateId]);
 check(rows.length===1&&rows[0].candidate_ref==='KSC-000828','LOCAL_N34_ORIGINAL_FIXTURE_MISSING');
 return evidence;
}
async function actorTruth(db,vault){
 const {rows}=await db.query("SELECT DISTINCT u.id,u.email FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id WHERE u.role='admin' AND u.email=ANY($1::text[]) ORDER BY u.email",[Object.keys(vault)]);
 const a=rows.find(x=>vault[x.email]?.email===x.email&&typeof vault[x.email]?.password==='string'&&vault[x.email].password.length>0);
 check(a,'LOCAL_N34_MARKED_ADMIN_REQUIRED');return {...a,password:vault[a.email].password};
}
async function inspectFixture({db,req,env,identity}){
 const oracles=req('./scripts/recette/canonical/n34-source-oracles');
 const hub=await oracles.centralHubIdentity(db),source=await lineage(db,oracles);
 const isolated=await require('./campaign-n38-integration').inspect({env,identity});
 return {hub,source,isolated,origin_market:'KM',new_import:false,execution_authorized:false};
}
async function inspect({env,identity,getHealth}){
 const c=config(env,identity),{db,req,vault}=c;
 try{
  await db.connect();await attest(db,req,identity,getHealth);
  const oracles=req('./scripts/recette/canonical/n34-source-oracles');
  await actorTruth(db,vault);await inspectFixture({db,req,env,identity});
  const isolated=c.isolated(true);try{
   await isolated.connect();
   const {rows:[t]}=await isolated.query("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro");
   check(t?.name==='komerce_n38_test'&&t.host==='127.0.0.1'&&Number(t.port)===5433&&t.ro==='on','LOCAL_N34_ISOLATED_DB_REQUIRED');
   await oracles.centralHubIdentity(isolated);
  }finally{await isolated.end().catch(()=>{});}
  return {status:'N34_PREREQUISITES_READ_ONLY',execution_authorized:false};
 }finally{await db.end().catch(()=>{});}
}
// The DB-only negatives run on the dedicated isolated test database, in a
// transaction with unconditional rollback. No SQL writes to campaign DB.
async function isolatedRefusals({env,identity,c,oracles}){
 await require('./campaign-n38-integration').inspect({env,identity});
 const db=c.isolated();try{
  await db.connect();await db.query('BEGIN');
  const {rows:[t]}=await db.query("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro,EXISTS(SELECT 1 FROM orders WHERE reference NOT LIKE 'N38-%' OR reference IS NULL) foreign_orders");
  check(t?.name==='komerce_n38_test'&&t.host==='127.0.0.1'&&Number(t.port)===5433&&t.ro==='off'&&t.foreign_orders===false,'LOCAL_N34_ISOLATED_DB_REQUIRED');
  const hub=await oracles.centralHubIdentity(db),id=hub.central_hub_id,before=await snapshot(db,id);
  const attempts=[
   ['deactivate','UPDATE suppliers SET is_active=false WHERE id=$1'],
   ['rename',"UPDATE suppliers SET name='N34 prohibited rename' WHERE id=$1"],
   ['detach','UPDATE suppliers SET system_key=NULL WHERE id=$1'],
   ['delete','DELETE FROM suppliers WHERE id=$1']
  ],proof=[];
  for(const [operation,sql] of attempts){
   await db.query('SAVEPOINT n34_negative');let error;
   try{await db.query(sql,[id]);}catch(e){error=e;}
   await db.query('ROLLBACK TO SAVEPOINT n34_negative');await db.query('RELEASE SAVEPOINT n34_negative');
   check(error?.message==='CENTRAL_HUB_SUPPLIER_IMMUTABLE','LOCAL_N34_DB_GUARD_NOT_PROVEN');
   assertUnchanged(before,await snapshot(db,id));proof.push({operation,refused:true,pg_unchanged:true});
  }
  return {database:'komerce_n38_test',scope:'ISOLATED_TRANSACTION_ROLLBACK',attempts:proof};
 }finally{await db.query('ROLLBACK').catch(()=>{});await db.end().catch(()=>{});}
}
async function run({env,identity,getHealth,market,scenario='N34'}){
 check(scenario==='N34'&&['KM','CM','CG'].includes(market),'LOCAL_N34_SCOPE_INVALID');
 const c=config(env,identity),{req,db,vault,cache,chrome}=c;
 const {chromium}=req('playwright'),oracles=req('./scripts/recette/canonical/n34-source-oracles');
 const {humanGoto,humanFill,humanClick,humanSelect}=req('./scripts/recette/canonical/actors/human-gestures');
 const runId=randomUUID(),out=path.join(cache,'g6-local-N34-'+runId),lock=path.join(cache,'g6-local-M02-pending-'+identity.db_fingerprint+'.json');
 check(!fs.existsSync(lock),'LOCAL_N34_PENDING_RECONCILIATION');
 fs.mkdirSync(out);const report={scenario_id:'N34',market,sha:identity.sha,db_fingerprint:identity.db_fingerprint,certified:false,external_effects:false,verdict:'NOT_PROVEN',original_positive_run:45023874015,origin_market:'KM',scope:'GLOBAL_SUPPLIER_INVARIANT_ORIGINAL_KM_LINEAGE_NOT_NEW_IMPORT',attempts:[]};
 const save=()=>fs.writeFileSync(path.join(out,'journey.json'),JSON.stringify(report,null,2));
 let browser,ctx,held=false,blocked=0,login=true,ticket=null;
 try{
  save();await db.connect();await attest(db,req,identity,getHealth);
  const id=(await oracles.centralHubIdentity(db)).central_hub_id;
  const before=await snapshot(db,id),sourceBefore=await lineage(db,oracles),admin=await actorTruth(db,vault);
  report.isolated_guard=await isolatedRefusals({env,identity,c,oracles});save();
  const browserEnv=Object.fromEntries(Object.entries(env).filter(([k])=>['systemroot','windir','temp','tmp','userprofile','appdata','localappdata','path','comspec','pathext','systemdrive','username','homedrive','homepath','programdata'].includes(k.toLowerCase())));
  browser=await chromium.launch({executablePath:chrome,headless:env.KOMERCE_RECIPE_HEADLESS==='1',slowMo:env.KOMERCE_RECIPE_HEADLESS==='1'?0:450,env:browserEnv,args:['--no-proxy-server','--disable-background-networking']});
  ctx=await browser.newContext({baseURL:BASE,serviceWorkers:'block',viewport:{width:1440,height:900},locale:'fr-FR'});
  const endpoint='/api/purchasing/suppliers/'+id;
  await ctx.route('**/*',async route=>{
   const r=route.request(),u=new URL(r.url());
   if(u.origin!==BASE)return route.abort();
   if(['GET','HEAD','OPTIONS'].includes(r.method()))return route.continue();
   let b;try{b=r.postDataJSON()}catch{}
   if(login&&r.method()==='POST'&&u.pathname==='/api/auth/login'&&b?.email===admin.email&&b.password===admin.password){login=false;return route.continue();}
   if(ticket&&ticket.count===0&&r.method()==='DELETE'&&u.pathname===endpoint&&!u.search&&!r.postData()&&(ticket.force?r.headers()['x-force-delete']==='true':!r.headers()['x-force-delete'])){
    ticket.count++;return route.continue();
   }
   blocked++;return route.abort();
  });
  const page=await ctx.newPage();page.setDefaultTimeout(20000);
  await humanGoto(page,BASE+'/login.html?next='+encodeURIComponent('/admin'));
  await humanFill(null,page.locator('#email'),admin.email);await humanFill(null,page.locator('#password'),admin.password);
  const loginResponse=page.waitForResponse(r=>r.url()===BASE+'/api/auth/login'&&r.request().method()==='POST');
  await humanClick(null,page.locator('#btn-submit'));check((await loginResponse).status()===200&&!login,'LOCAL_N34_LOGIN_FAILED');
  await page.waitForURL(u=>u.origin===BASE&&u.pathname!=='/login.html');
  const me=await page.request.get('/api/auth/me',{maxRedirects:0}),data=await me.json(),actor=data.user||data;
  check(me.ok()&&actor.id===admin.id&&actor.email===admin.email&&actor.role==='admin','LOCAL_N34_ACTOR_DRIFT');
  await humanGoto(page,BASE+'/admin/suppliers/'+id);
  const heading=page.locator('.kmc-entity-title');await heading.waitFor({state:'visible'});
  check((await heading.innerText()).trim()==='Fournisseur central Hub'&&await page.getByRole('button',{name:/supprimer|désactiver|modifier|archiver/i}).count()===0,'LOCAL_N34_DESTRUCTIVE_UI_PRESENT');
  await page.screenshot({path:path.join(out,'supplier360.png')});
  // Check real supplier selector and original candidate before allowing a negative API request.
  await humanGoto(page,BASE+'/admin/workspaces/sourcing?mode=manual');
  const open=page.locator('[data-workspace-action="manual-import"]');await open.waitFor({state:'visible'});await humanClick(null,open.first());
  const select=page.locator('[data-manual-supplier]');await select.waitFor({state:'visible'});
  await page.waitForFunction(()=>{const s=document.querySelector('[data-manual-supplier]');return s&&!s.disabled});
  const opt=select.locator('option[value="'+SOURCE.expectedSupplierId+'"]');
  check(await opt.count()===1&&(await opt.getAttribute('data-system-key'))==='','LOCAL_N34_REAL_SOURCE_NOT_SELECTABLE');
  await humanSelect(null,select,SOURCE.expectedSupplierId);
  check(await select.inputValue()===SOURCE.expectedSupplierId&&blocked===0,'LOCAL_N34_SOURCE_SELECTION_DRIFT');
  await page.screenshot({path:path.join(out,'real-source-selected.png')});
  assertUnchanged(sourceBefore,await lineage(db,oracles));report.lineage=sourceBefore;save();
  for(const force of [false,true]){
   await attest(db,req,identity,getHealth);assertUnchanged(before,await snapshot(db,id));check(blocked===0,'LOCAL_N34_UNEXPECTED_WRITE');
   if(!held){fs.writeFileSync(lock,JSON.stringify({run_id:runId,report:path.join(out,'journey.json'),sha:identity.sha,db_fingerprint:identity.db_fingerprint}),{flag:'wx'});held=true;}
   report.attempts.push({force,state:'INTENT',api_negative:true,ui:false});save();ticket={force,count:0};
   const result=await page.evaluate(async ({endpoint,force})=>{const r=await fetch(endpoint,{method:'DELETE',credentials:'same-origin',redirect:'error',headers:force?{'x-force-delete':'true'}:{}});const b=await r.json().catch(()=>({}));return {status:r.status,code:b.code};},{endpoint,force});
   const count=ticket.count;ticket=null;
   Object.assign(report.attempts.at(-1),{http_status:result.status,error_code:typeof result.code==='string'&&/^[A-Z0-9_]+$/.test(result.code)?result.code:null,allowed_count:count,unexpected_requests:blocked});save();
   assertRefusal(result,count,blocked);
   assertUnchanged(before,await snapshot(db,id));check((await oracles.centralHubIdentity(db)).central_hub_id===id,'LOCAL_N34_HUB_DRIFT');
   Object.assign(report.attempts.at(-1),{state:'REFUSED_PG_UNCHANGED'});save();
  }
  await attest(db,req,identity,getHealth);assertUnchanged(sourceBefore,await lineage(db,oracles));assertUnchanged(before,await snapshot(db,id));check(blocked===0,'LOCAL_N34_UNEXPECTED_WRITE');
  report.verdict='LOCAL_N34_GLOBAL_INVARIANTS_AND_ORIGINAL_LINEAGE_REVALIDATED_NOT_NEW_IMPORT';save();
  fs.unlinkSync(lock);held=false;return report;
 }catch(e){report.reason=/^[A-Z0-9_]+$/.test(String(e.message))?e.message:'LOCAL_N34_EXECUTION_FAILED';save();throw Error(report.reason);}
 finally{if(ctx)await ctx.close().catch(()=>{});if(browser)await browser.close().catch(()=>{});await db.end().catch(()=>{});}
}
module.exports={run,inspect,inspectFixture,assertRefusal,assertUnchanged};
