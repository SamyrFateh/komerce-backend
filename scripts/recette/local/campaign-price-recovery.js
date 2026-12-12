/** @komerce-arch-lite
 * @role g6-local-price-recovery
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Reconcile the observed N06 price mutation and restore its original active price through the authorized business API.
 * @impact-areas recette, pricing, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{createRequire}=require('node:module'),{isDeepStrictEqual:equal}=require('node:util');
const check=(v,c)=>{if(!v)throw Error(c);};
const hash=b=>createHash('sha256').update(b).digest('hex');
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const PIN=Object.freeze({
 sha:'a3cbbfaa5f7413713435f26de5bc0c11186a12a8',fp:'fe7f91d374d2cd65f0834159',run:'b0d82ca7-2942-4ed7-afdf-7b7bd5d5a755',
 lock:'857c3c705ff678cccc14ba1ce8433f3c6ecfb58821c3a8b85b9dae12965bc26c',
 product:'63fcaeac-ee59-4f4f-8df5-be31078739c3',sku:'0dba30d9-c913-41a4-87a9-9c29dba1d5aa',ref:'KPR-000241',market:'KM',
 actor:'1d3c0291-3faf-4cd9-90e5-0fe4937a5735',event:'c7164565-e2d1-49fb-b41a-67941bec0009',previous:'7c3a12f3-a3ae-4f27-ace6-5ff50fe5feb4',
 from:3990,to:3991,requested:'2026-12-12T11:21:09.845Z',committed:'2026-12-12T11:21:09.970Z',
 screen:'1b9e47736114fd1c202e2013bcfaf0434dba9ba893441a0bc297507194a2c295'
});
const BASE='http://127.0.0.1:3917',endpoint='/api/admin/workspaces/pricing/market/KM/products/'+PIN.ref+'/local-price/';
function paths(cache,i){const dir=path.join(cache,'g6-local-N06-'+PIN.run);return {dir,report:path.join(dir,'journey.json'),lock:path.join(cache,'g6-local-M02-pending-'+i.db_fingerprint+'.json'),archive:path.join(dir,'reconciled-price-original-intent.json'),intent:path.join(dir,'price-restore-intent.json'),proof:path.join(dir,'price-restore-proof.json')};}
function applies(cache,i){
 const f=paths(cache,i);
 return i.sha===PIN.sha&&i.db_fingerprint===PIN.fp&&(fs.existsSync(f.archive)||fs.existsSync(f.lock)&&hash(fs.readFileSync(f.lock))===PIN.lock);
}
function validateReport(p,log){
 check(p?.schema==='G6_LOCAL_STOCK_V1'&&p.scenario_id==='N06'&&p.market===PIN.market&&p.run_id===PIN.run&&p.sha===PIN.sha&&p.db_fingerprint===PIN.fp&&p.environment==='LOCAL_TECHNICAL_ONLY'&&p.verdict==='BLOCKED'&&p.certified===false&&p.external_effects===false&&!p.order&&equal(p.steps,[])&&p.failure?.stage==='BUYER'&&p.failure.reason==='LOCAL_N06_PRICE_RESTORE_REQUIRES_RECONCILIATION','LOCAL_PRICE_RECOVERY_SCOPE');
 check(p.fixture?.product_id===PIN.product&&p.fixture.product_ref===PIN.ref&&p.fixture.sku_id===PIN.sku&&p.fixture.quantity===1&&p.n06?.price_before===PIN.from&&p.n06.quote_before===PIN.from&&p.n06.display_before===PIN.from&&equal(p.n06.attempts,[])&&equal(p.n06.screens,[PIN.screen])&&equal(p.n06.restore,{required:true,success:false,reason:'LOCAL_N06_RESTORE_UNCERTAIN_WRITER'}),'LOCAL_PRICE_RECOVERY_REPORT_DRIFT');
 check(equal(p.writes,[{key:'n06-change-preview',endpoint:endpoint+'price-preview',state:'HTTP_ACK',http:200},{key:'n06-change',endpoint:endpoint+'change-active',state:'SENT'}])&&equal(log,[{key:'n06-change-preview',endpoint:endpoint+'price-preview',time:'2026-12-12T11:21:09.619Z'},{key:'n06-change',endpoint:endpoint+'change-active',time:PIN.requested}]),'LOCAL_PRICE_RECOVERY_WRITE_SCOPE');
 return true;
}
function eventMatches(e,oldAmount,newAmount){
 return e?.action==='SET'&&Number(e.old_amount)===oldAmount&&Number(e.new_amount)===newAmount&&e.old_status==='LOCAL_ACTIVE'&&e.new_status==='LOCAL_ACTIVE'&&e.actor_id===PIN.actor&&e.source==='market_catalog_atomic_reprice';
}
function originalEvent(e){return eventMatches(e,PIN.from,PIN.to)&&e.id===PIN.event&&new Date(e.created_at).toISOString()===PIN.committed;}
function restoredEvent(e,intent){return eventMatches(e,PIN.to,PIN.from)&&e.id!==PIN.event&&new Date(e.created_at).getTime()>=Date.parse(intent.started_at)&&new Date(e.created_at).getTime()>Date.parse(PIN.committed);}
function durable(file,obj){const fd=fs.openSync(file,'wx',0o600);try{fs.writeFileSync(fd,JSON.stringify(obj,null,2));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
async function recover({env,identity,getHealth},cells){
 const f=paths(env.KOMERCE_RECIPE_CACHE,identity),x=cells.find(x=>x.key==='N06-KM');
 check(applies(env.KOMERCE_RECIPE_CACHE,identity)&&x?.status==='REVIEW_REQUIRED'&&x.reason==='LOCAL_N06_PRICE_RESTORE_REQUIRES_RECONCILIATION','LOCAL_PRICE_RECOVERY_LEDGER_SCOPE');
 const archived=fs.existsSync(f.archive),originalLock=archived?f.archive:f.lock,lb=fs.readFileSync(originalLock),marker=JSON.parse(lb.toString('utf8')),rb=fs.readFileSync(f.report),p=JSON.parse(rb.toString('utf8'));
 check(hash(lb)===PIN.lock&&marker.run_id===PIN.run&&marker.sha===identity.sha&&marker.db_fingerprint===identity.db_fingerprint&&path.resolve(marker.report)===f.report,'LOCAL_PRICE_RECOVERY_LOCK_DRIFT');
 validateReport(p,fs.readFileSync(path.join(f.dir,'writes.jsonl'),'utf8').trim().split(/\r?\n/).map(JSON.parse));
 check(hash(fs.readFileSync(path.join(f.dir,'n06-before.png')))===PIN.screen,'LOCAL_PRICE_RECOVERY_CAPTURE_DRIFT');
 const report_sha256=hash(rb),req=createRequire(path.join(env.KOMERCE_RECIPE_RUNTIME,'package.json')),{Client}=req('pg');
 const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:10000,options:'-c default_transaction_read_only=on'});
 let browser;
 try{
  await db.connect();
  const q=async(s,p=[]) => (await db.query(s,p)).rows;
  const attest=async()=>{
   const v=await getHealth('/health/version'),h=await getHealth('/health'),[z]=await q("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro");
   require('./m06-stage-checkpoint').assertLocalDbIdentity(z,await req('./services/target-identity').computeDbFingerprint(db),identity.db_fingerprint);
   check(v.commit===identity.sha&&v.flags?.stripe_mode==='test'&&v.flags?.local_recipe_configured===true&&h.target?.db_fingerprint===identity.db_fingerprint&&h.target?.identity?.komerce_env==='test'&&!h.target.identity.railway_environment,'LOCAL_PRICE_RECOVERY_TARGET_DRIFT');
  };
  await attest();
  const state=async()=>{
   const rows=await q("SELECT d.amount,d.currency,d.status,d.decided_by,d.updated_at,e.commercial_exposure FROM product_market_price_drafts d JOIN markets m ON m.id=d.market_id JOIN products p ON p.id=d.product_id JOIN product_market_exposure e ON e.market_id=m.id AND e.product_id=d.product_id WHERE m.code=$1 AND d.product_id=$2 AND p.product_ref=$3",[PIN.market,PIN.product,PIN.ref]);
   check(rows.length===1&&rows[0].currency==='KMF'&&rows[0].status==='LOCAL_ACTIVE'&&rows[0].commercial_exposure==='ENABLED','LOCAL_PRICE_RECOVERY_STATE_DRIFT');return rows[0];
  };
  const events=()=>q("SELECT x.id,x.action,x.old_amount,x.new_amount,x.old_status,x.new_status,x.actor_id,x.source,x.created_at FROM product_market_price_draft_events x JOIN markets m ON m.id=x.market_id WHERE m.code=$1 AND x.product_id=$2 ORDER BY x.created_at DESC,x.id DESC",[PIN.market,PIN.product]);
  const prior=await events(),idx=prior.findIndex(e=>e.id===PIN.event);
  check(idx>=0&&originalEvent(prior[idx])&&prior[idx+1]?.id===PIN.previous&&prior[idx+1].action==='ACTIVATE'&&Number(prior[idx+1].new_amount)===PIN.from,'LOCAL_PRICE_RECOVERY_ORIGINAL_EVENT_DRIFT');
  const scope=await q("SELECT u.id,u.email FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id WHERE u.id=$1 AND u.role='market_operator' AND lower(u.email) LIKE '%@komerce.test'",[PIN.actor]);
  check(scope.length===1,'LOCAL_PRICE_RECOVERY_ACTOR_SCOPE');
  const assertCurrent=async()=>{const z=await state(),rows=await events();check(Number(z.amount)===PIN.to&&z.decided_by===PIN.actor&&new Date(z.updated_at).toISOString()===PIN.committed&&rows.length===4&&originalEvent(rows[0])&&rows[1].id===PIN.previous,'LOCAL_PRICE_RECOVERY_CONCURRENT_DRIFT');};
  const validateProof=async(proof)=>{
   const intent=read(f.intent);
   check(proof?.status==='PRICE_RESTORED_NOT_PASSED'&&proof.run_id===PIN.run&&proof.report_sha256===report_sha256&&proof.lock_sha256===PIN.lock&&proof.original_event_id===PIN.event&&proof.intent_sha256===hash(fs.readFileSync(f.intent))&&intent.run_id===PIN.run&&intent.expected_amount===PIN.to&&intent.amount===PIN.from&&intent.actor===PIN.actor,'LOCAL_PRICE_RECOVERY_PROOF_DRIFT');
   const all=await events(),j=all.findIndex(e=>e.id===proof.restored_event_id);
   check(j>=0&&restoredEvent(all[j],intent)&&all[j+1]?.id===PIN.event&&originalEvent(all[j+1]),'LOCAL_PRICE_RECOVERY_RESTORED_EVENT_DRIFT');
   return proof;
  };
  if(archived){check(fs.existsSync(f.proof),'LOCAL_PRICE_RECOVERY_PROOF_MISSING');return await validateProof(read(f.proof));}
  if(!fs.existsSync(f.proof)){
   let intent;
   if(!fs.existsSync(f.intent)){
    await assertCurrent();
    const [o]=await q("SELECT count(*)::int n FROM orders o JOIN order_items i ON i.order_id=o.id WHERE o.created_at >= $1::timestamptz AND i.product_id=$2",[PIN.requested,PIN.product]);
    check(o.n===0,'LOCAL_PRICE_RECOVERY_DOWNSTREAM_ORDERS');
    const {listAuthorizedMarketsForCapability}=req('./services/market-delegation-service');
    for(const capability of ['pricing.read','pricing.decide','pricing.activate','catalog.expose']){
     const grants=await listAuthorizedMarketsForCapability(db,{userId:PIN.actor,requiredCapability:capability});check(grants.some(g=>g.market_code===PIN.market),'LOCAL_PRICE_RECOVERY_CAPABILITY');
    }
    const a=JSON.parse(env.KOMERCE_RECIPE_MARKET_VAULT||'{}')[scope[0].email];
    check(a?.email===scope[0].email&&typeof a.password==='string'&&a.password.length>0,'LOCAL_PRICE_RECOVERY_VAULT');
    const {chromium}=req('playwright'),{humanGoto,humanFill,humanClick}=req('./scripts/recette/canonical/actors/human-gestures');
    const browserEnv=Object.fromEntries(Object.entries(env).filter(([k])=>['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','PATH','COMSPEC','PATHEXT','SystemDrive','USERNAME','HOMEDRIVE','HOMEPATH','ProgramData'].some(n=>n.toLowerCase()===k.toLowerCase())));
    browser=await chromium.launch({executablePath:env.KOMERCE_RECIPE_CHROME,headless:true,env:browserEnv,args:['--no-proxy-server','--disable-background-networking']});
    const ctx=await browser.newContext({baseURL:BASE,serviceWorkers:'block'});let login=true;const denied=[];
    await ctx.route('**/*',async route=>{
     const request=route.request(),u=new URL(request.url());
     if(u.origin!==BASE)return route.abort();
     if(['GET','HEAD','OPTIONS'].includes(request.method()))return route.continue();
     let body;try{body=request.postDataJSON();}catch{}
     if(login&&request.method()==='POST'&&u.pathname==='/api/auth/login'&&body?.email===a.email&&body.password===a.password){login=false;return route.continue();}
     denied.push(u.pathname);return route.abort();
    });
    const page=await ctx.newPage();await humanGoto(page,BASE+'/login.html?next=%2Fadmin');
    await humanFill(null,page.locator('#email'),a.email);await humanFill(null,page.locator('#password'),a.password);
    const pending=page.waitForResponse(r=>r.url()===BASE+'/api/auth/login'&&r.request().method()==='POST',{timeout:20000});
    await humanClick(null,page.locator('#btn-submit'));check((await pending).status()===200&&!login,'LOCAL_PRICE_RECOVERY_LOGIN');
    await page.waitForURL(u=>u.origin===BASE&&u.pathname!=='/login.html',{timeout:20000});
    const me=await page.request.get(BASE+'/api/auth/me',{maxRedirects:0,timeout:10000}),data=await me.json(),actor=data.user||data;
    check(me.ok()&&actor.id===PIN.actor&&actor.email===a.email&&actor.role==='market_operator'&&denied.length===0,'LOCAL_PRICE_RECOVERY_IDENTITY');
    const opts={headers:{origin:BASE,'content-type':'application/json'},maxRedirects:0,maxRetries:0,timeout:30000};
    const preview=await page.request.post(BASE+endpoint+'price-preview',{...opts,data:{amount:PIN.from}}),body=await preview.json();
    check(preview.status()===200&&body.can_proceed===true&&body.requires_acknowledgement===false,'LOCAL_PRICE_RECOVERY_PREVIEW_REQUIRES_REVIEW');
    await attest();await assertCurrent();
    check(hash(fs.readFileSync(f.lock))===PIN.lock&&hash(fs.readFileSync(f.report))===report_sha256&&denied.length===0,'LOCAL_PRICE_RECOVERY_PREWRITE_DRIFT');
    intent={run_id:PIN.run,started_at:new Date().toISOString(),actor:PIN.actor,expected_amount:PIN.to,amount:PIN.from,endpoint:endpoint+'change-active',original_event_id:PIN.event,acknowledged_risk:false};
    durable(f.intent,intent);console.log('[RESTAURATION PRIX] '+PIN.ref+' '+PIN.to+' -> '+PIN.from);
    try{const response=await page.request.post(BASE+intent.endpoint,{...opts,data:{amount:PIN.from,expected_amount:PIN.to,acknowledged_risk:false}});console.log('[RESTAURATION HTTP] '+response.status());}catch{console.log('[RESTAURATION HTTP INCERTAIN] lecture PG obligatoire');}
    await ctx.close();await browser.close();browser=null;
   }else intent=read(f.intent);
   check(intent.run_id===PIN.run&&intent.actor===PIN.actor&&intent.expected_amount===PIN.to&&intent.amount===PIN.from&&intent.endpoint===endpoint+'change-active'&&intent.original_event_id===PIN.event&&intent.acknowledged_risk===false&&Date.parse(intent.started_at)>Date.parse(PIN.committed),'LOCAL_PRICE_RECOVERY_INTENT_DRIFT');
   await attest();const z=await state(),after=await events();
   check(Number(z.amount)===PIN.from&&z.decided_by===PIN.actor&&after.length===5&&restoredEvent(after[0],intent)&&originalEvent(after[1])&&after[2].id===PIN.previous&&new Date(z.updated_at).getTime()===new Date(after[0].created_at).getTime(),'LOCAL_PRICE_RECOVERY_RESTORE_NOT_PROVEN');
   const proof={status:'PRICE_RESTORED_NOT_PASSED',run_id:PIN.run,product_ref:PIN.ref,market:PIN.market,price_before:PIN.from,price_restored:PIN.from,original_event_id:PIN.event,restored_event_id:after[0].id,report_sha256,lock_sha256:PIN.lock,intent_sha256:hash(fs.readFileSync(f.intent)),external_effects:false};
   durable(f.proof,proof);
  }
  const proof=await validateProof(read(f.proof));
  check(Number((await state()).amount)===PIN.from&&(await events())[0].id===proof.restored_event_id&&hash(fs.readFileSync(f.lock))===PIN.lock&&!fs.existsSync(f.archive),'LOCAL_PRICE_RECOVERY_FINAL_DRIFT');
  fs.renameSync(f.lock,f.archive);console.log('[VERT RESTAURATION] '+PIN.ref+' '+PIN.from+' KMF ; N06 reste en revue');return proof;
 }finally{if(browser)await browser.close().catch(()=>{});await db.end().catch(()=>{});}
}
module.exports={PIN,applies,recover,validateReport,originalEvent,restoredEvent};
