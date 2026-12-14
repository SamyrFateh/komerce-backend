/** @komerce-arch-lite
 * @role g6-local-storefront-negative-batch
 * @domain checkout
 * @layer script
 * @owner backend-core
 * @purpose First local campaign tranche; canonical negative fixtures, real Chromium, read-only PG non-effects.
 * @impact-areas recette, catalog, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module'),{randomUUID,createHash}=require('node:crypto'),{isDeepStrictEqual:equal}=require('node:util');
const BASE='http://127.0.0.1:3917',EMAIL='g6-e2e-60bc319d@komerce.test';
const CELLS=Object.freeze([{id:'N01',branch:null},{id:'N02',branch:null},{id:'N03',branch:'SUSPENDED'},{id:'N03',branch:'ROUTE_MISSING'},{id:'N05',branch:'NO_ACTIVE_SKU'},{id:'N05',branch:'SOI_INCOMPLETE'}].map(Object.freeze));
const check=(v,code)=>{if(!v)throw Error(code)};
const hash=b=>createHash('sha256').update(b).digest('hex');
function safeCode(e){
 const s=String(e?.message||'');
 return /^[A-Z0-9_]+$/.test(s)?s:e?.name==='TimeoutError'?'LOCAL_STOREFRONT_UI_TIMEOUT':'LOCAL_STOREFRONT_ERROR';
}
function canonicalReads(source,{db,cell,branches,report,market='KM'}){
 // Only the read-only fixture selection and before/after functions are imported.
 // The staging guard, user provisioner, OTP, writes and main are NEVER evaluated.
 const start=source.indexOf('async function productFixture()'),end=source.indexOf('async function fixtureBuyer()',start);
 check(start>=0&&end>start,'LOCAL_STOREFRONT_CANONICAL_ANCHORS');
 const readSource=source.slice(start,end);
 check(!/\b(?:INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP)\b/i.test(readSource),'LOCAL_STOREFRONT_CANONICAL_WRITE_FORBIDDEN');
 return new Function('db','SCENARIO','MARKET','BRANCH','env','report','check','assertRouteMissing','readRouteAvailability','assertSupplierPublicationBlocked',readSource+'\nreturn {productFixture,productMarketTruth,stockAvailable};')(db,cell.id,market,cell.branch,{},report,check,branches.assertRouteMissing,branches.readRouteAvailability,branches.assertSupplierPublicationBlocked);
}
function assertNoEffects(before,after,stockBefore,stockAfter,truthBefore,truthAfter){
 check(equal(before,after),'LOCAL_STOREFRONT_BUYER_EFFECT_DRIFT');
 check(Number.isSafeInteger(stockBefore)&&stockBefore>=0&&stockBefore===stockAfter,'LOCAL_STOREFRONT_STOCK_DRIFT');
 check(equal(truthBefore,truthAfter),'LOCAL_STOREFRONT_MARKET_PRODUCT_DRIFT');
}
async function search(page,name,humanFill){
 check(typeof name==='string'&&name.trim().length>=2,'LOCAL_STOREFRONT_SEARCH_NAME_INVALID');
 const field=page.locator('#k-search-input'),drop=page.locator('#k-search-dropdown');
 await field.waitFor({state:'visible',timeout:20000});
 await humanFill(page,field,'');await drop.waitFor({state:'hidden',timeout:10000});
 await humanFill(page,field,name);
 // The pinned catalogue renders the dropdown only after the actual debounce has run.
 await page.locator('#k-search-dropdown.open').waitFor({state:'visible',timeout:20000});
 check(await field.inputValue()===name,'LOCAL_STOREFRONT_SEARCH_DRIFT');
 check(await drop.locator('.k-search-empty, .k-search-item').count()>0,'LOCAL_STOREFRONT_SEARCH_NOT_RENDERED');
 return drop;
}
function exactRouteBody(body,fixture,{order=false}={}){
 const i=body?.items?.[0];
 return !!(body?.items?.length===1&&i.product_id===fixture.id&&Number(i.quantity)===1&&body.payment_mode==='cash_relais'&&!body.use_wallet&&!body.share_token&&!body.stripe_payment_intent&&!i.shared_cart_item_id&&(!order||!body.relais_id));
}
function routeProbe(source,{market,dir,report,persist,humanGoto,humanFill,humanClick}){
 const start=source.indexOf('async function probeRouteMissing('),end=source.indexOf('async function probe(page',start);
 check(start>=0&&end>start,'LOCAL_N03_CANONICAL_GESTURE_ANCHOR');
 const body=source.slice(start,end);
 check(!/\b(?:fetch|INSERT|UPDATE|DELETE|TRUNCATE|ALTER|DROP)\b/i.test(body)&&!body.includes('page.request.post')&&!body.includes('page.evaluate'),'LOCAL_N03_CANONICAL_GESTURE_DRIFT');
 return new Function('BASE','MARKET','OUT','report','save','check','path','humanGoto','humanFill','humanClick',body+'\nreturn probeRouteMissing;')(BASE,market,dir,report,persist,check,path,humanGoto,humanFill,humanClick);
}
async function run({env,identity,getHealth,market='KM',scenario=null,branch=null}){
 const MARKET=market;check(['KM','CM','CG'].includes(MARKET),'LOCAL_STOREFRONT_MARKET_INVALID');
 const cells=CELLS.filter(x=>(!scenario||x.id===scenario)&&(!branch||x.branch===branch));check(cells.length>0,'LOCAL_STOREFRONT_SCENARIO_INVALID');
 const root=env.KOMERCE_RECIPE_RUNTIME,cache=env.KOMERCE_RECIPE_CACHE,chrome=env.KOMERCE_RECIPE_CHROME;
 check(path.isAbsolute(root)&&path.isAbsolute(cache)&&path.isAbsolute(chrome),'LOCAL_STOREFRONT_CONFIG_INVALID');
 const accounts=JSON.parse(env.KOMERCE_RECIPE_ACCOUNTS||'null');delete env.KOMERCE_RECIPE_ACCOUNTS;
 const client=accounts?.client;check(client?.email===EMAIL&&typeof client.password==='string'&&client.password.length>0,'LOCAL_STOREFRONT_VAULT_REQUIRED');
 const req=createRequire(path.join(root,'package.json')),{Client}=req('pg'),{chromium}=req('playwright');
 const {computeDbFingerprint}=req('./services/target-identity'),branches=req('./scripts/recette/canonical/g5a-negative-branches');
 const {snapshotBuyerEffects,checkPrecondition}=req('./scripts/recette/canonical/g5a-checkout-negative-oracles');
 const {humanGoto,humanFill,humanClick}=req('./scripts/recette/canonical/actors/human-gestures');
 const source=fs.readFileSync(path.join(root,'scripts/recette/g6-negative-g5a-storefront-chromium.js'),'utf8');
 const media=require('./m06-synthetic-media');
 const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000,options:'-c default_transaction_read_only=on'});
 db.on('error',()=>{});
 const runId=randomUUID(),out=path.join(cache,'g6-local-storefront-'+runId);
 fs.mkdirSync(out,{recursive:false});
 const summary={schema:'G6_LOCAL_STOREFRONT_BATCH_V1',run_id:runId,sha:identity.sha,db_fingerprint:identity.db_fingerprint,market:MARKET,proof_scope:'LOCAL_TECHNICAL_ONLY',full_chain_certified:false,external_effects:false,results:[]};
 const save=()=>fs.writeFileSync(path.join(out,'campaign.json'),JSON.stringify(summary,null,2));
 const attest=async()=>{
  const v=await getHealth('/health/version'),h=await getHealth('/health'),f=await computeDbFingerprint(db);
  const {rows:[t]}=await db.query("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro");
  require('./m06-stage-checkpoint').assertLocalDbIdentity(t,f,identity.db_fingerprint);
  check(v.commit===identity.sha&&v.flags?.stripe_mode==='test'&&h.target?.db_fingerprint===identity.db_fingerprint&&h.target?.identity?.komerce_env==='test'&&!h.target.identity.railway_environment,'LOCAL_STOREFRONT_TARGET_DRIFT');
 };
 let browser;
 try{
  await db.connect();await attest();
  const {rows:buyers}=await db.query("SELECT u.id FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id WHERE u.email=$1 AND u.role='client'",[EMAIL]);
  check(buyers.length===1,'LOCAL_STOREFRONT_MARKED_CLIENT_REQUIRED');
  const buyerId=buyers[0].id;
  async function positiveFor(code){
   const sellable=await req('./scripts/recette/canonical/m03-prereq').readSellable(db,code);
   const control=sellable.find(x=>x.local_available>=1)||sellable.find(x=>x.import_ready);
   check(control,'LOCAL_STOREFRONT_POSITIVE_CONTROL_MISSING');
   const {rows}=await db.query('SELECT id,name FROM products WHERE id=$1 AND is_active AND is_available',[control.id]);
   check(rows.length===1,'LOCAL_STOREFRONT_POSITIVE_CONTROL_MISSING');return rows[0];
  }
  const browserEnv=Object.fromEntries(Object.entries(env).filter(([k])=>['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','PATH','COMSPEC','PATHEXT','SystemDrive','USERNAME','HOMEDRIVE','HOMEPATH','ProgramData'].some(n=>n.toLowerCase()===k.toLowerCase())));
  browser=await chromium.launch({executablePath:chrome,headless:env.KOMERCE_RECIPE_HEADLESS==='1',slowMo:env.KOMERCE_RECIPE_HEADLESS==='1'?0:450,env:browserEnv,args:['--no-proxy-server','--disable-background-networking']});
  for(const cell of cells){
   const key=cell.id+(cell.branch?'-'+cell.branch:''),dir=path.join(out,key);fs.mkdirSync(dir);
   const report={scenario_id:cell.id,branch:cell.branch,market:MARKET,environment:'LOCAL_TECHNICAL_ONLY',certified:false,gesture_source:'CHROMIUM',canonical_source_sha256:hash(source),verdict:'NOT_PROVEN',blocked:[]};
   const persist=()=>fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report,null,2));
   let ctx,page,before=null,f,reader,auth=true,unsafe=false,orderPosts=0,lockHeld=false;
   const routeMissing=cell.id==='N03'&&cell.branch==='ROUTE_MISSING',suspended=cell.id==='N03'&&cell.branch==='SUSPENDED';
   const lock=path.join(cache,'g6-local-M02-pending-'+identity.db_fingerprint+'.json');
   report.http_attempts=[];report.screens=[];
   console.log('[RUNNING] '+key+' / '+MARKET);persist();
   try{
    await attest();
    reader=canonicalReads(source,{db,cell,branches,report,market:MARKET});
    f=await reader.productFixture();checkPrecondition(cell.id,f.precondition);
    report.product_ref=f.ref;report.precondition=f.precondition;
    if(routeMissing)check(!fs.existsSync(lock),'LOCAL_N03_PREVIOUS_INTENT_RECONCILE_FIRST');
    let witnessMarket=MARKET;
    if(suspended){const {rows}=await db.query("SELECT code FROM markets WHERE lifecycle_status='ACTIVE' AND is_active AND code<>$1 AND code IN ('KM','CM','CG') ORDER BY code",[MARKET]);check(rows.length>0,'LOCAL_N03_PREREQ_MISSING_ACTIVE_CONTROL_MARKET');witnessMarket=rows[0].code;}
    const positive=await positiveFor(witnessMarket);
    before=await snapshotBuyerEffects(db,buyerId);
    report.before=before;report.stock_before=await reader.stockAvailable(f.id);report.truth_before=await reader.productMarketTruth(f.id);persist();
    ctx=await browser.newContext({baseURL:BASE,serviceWorkers:'block',viewport:{width:1440,height:900},locale:'fr-FR'});
    await ctx.route('**/*',async route=>{
     const r=route.request(),u=new URL(r.url());
     if(await media.fulfillSyntheticMedia(route))return;
     if(u.origin!==BASE)return route.abort();
     if(['GET','HEAD','OPTIONS'].includes(r.method()))return route.continue();
     let body;try{body=r.postDataJSON()}catch{}
     if(auth&&r.method()==='POST'&&u.pathname==='/api/auth/login'&&body?.email===EMAIL&&body.password===client.password){auth=false;return route.continue();}
     if(routeMissing&&!auth&&r.method()==='POST'&&u.pathname==='/api/orders/preview'&&!u.search&&exactRouteBody(body,f))return route.continue();
     if(routeMissing&&!auth&&r.method()==='POST'&&u.pathname==='/api/orders'&&!u.search&&orderPosts===0&&exactRouteBody(body,f,{order:true})&&r.headers()['idempotency-key']){
      try{
       // Shared lock: an unanswered or incorrectly accepted checkout may not be replayed.
       await attest();check(equal(report.route_before,branches.assertRouteMissing(await branches.readRouteAvailability(db,MARKET))),'LOCAL_N03_ROUTE_DRIFT');
       fs.writeFileSync(lock,JSON.stringify({run_id:runId,report:path.join(dir,'report.json'),sha:identity.sha,db_fingerprint:identity.db_fingerprint}),{flag:'wx'});lockHeld=true;
       const fd=fs.openSync(path.join(dir,'writes.jsonl'),'ax');try{fs.writeFileSync(fd,JSON.stringify({key:'route-missing-checkout',endpoint:'/api/orders',time:new Date().toISOString()})+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
       orderPosts++;return route.continue();
      }catch{unsafe=true;report.blocked.push({method:r.method(),path:u.pathname,reason:'prewrite_guard'});persist();return route.abort();}
     }
     report.blocked.push({method:r.method(),path:u.pathname});unsafe=true;persist();return route.abort();
    });
    page=await ctx.newPage();
    await humanGoto(page,BASE+'/login.html?next='+encodeURIComponent('/boutique/?market='+MARKET));
    await humanFill(null,page.locator('#email'),EMAIL);await humanFill(null,page.locator('#password'),client.password);
    const login=page.waitForResponse(r=>r.url()===BASE+'/api/auth/login'&&r.request().method()==='POST',{timeout:20000});
    await humanClick(null,page.locator('#btn-submit'));check((await login).status()===200&&!auth,'LOCAL_STOREFRONT_LOGIN_FAILED');
    await page.waitForURL(u=>u.origin===BASE&&u.pathname!=='/login.html',{timeout:20000});
    const me=await page.request.get('/api/auth/me'),who=await me.json();
    check(me.ok()&&(who.user||who).id===buyerId&&(who.user||who).role==='client','LOCAL_STOREFRONT_ACTOR_DRIFT');
    await humanGoto(page,BASE+'/boutique/?market='+witnessMarket,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>{const e=document.getElementById('k-hero-count');return e&&!e.hidden&&/[1-9]/.test(e.textContent||'')},{},{timeout:30000});
    const good=await search(page,positive.name,humanFill);
    check(await good.locator('.k-search-item[data-id="'+positive.id+'"]').count()===1,'LOCAL_STOREFRONT_POSITIVE_CONTROL_NOT_VISIBLE');
    if(routeMissing){
     const probe=routeProbe(source,{market:MARKET,dir,report,persist,humanGoto,humanFill,humanClick});
     report.ui={positive_control:true,...await probe(page,f)};
     check(report.ui.route_checkout_attempted===true&&report.ui.route_checkout_refused===true&&report.ui.public_routable_relais===0,'LOCAL_N03_ROUTE_REFUSAL_NOT_PROVEN');
     check(orderPosts===report.http_attempts.length&&report.http_attempts.every(x=>x.status===400&&x.code==='relay_required'),'LOCAL_N03_UNCERTAIN_ORDER_RESPONSE');
     report.route_after=branches.assertRouteMissing(await branches.readRouteAvailability(db,MARKET));
     check(equal(report.route_before,report.route_after),'LOCAL_N03_ROUTE_READBACK_DRIFT');
     report.screenshot_sha256=hash(fs.readFileSync(path.join(dir,report.screens[0])));
    }else{
    if(suspended){
     const load=page.waitForResponse(r=>{const u=new URL(r.url());return u.origin===BASE&&u.pathname==='/api/products'&&u.searchParams.get('market')===MARKET&&r.request().method()==='GET'&&r.ok();},{timeout:30000});
     await humanGoto(page,BASE+'/boutique/?market='+MARKET,{waitUntil:'domcontentloaded'});await load;
     report.positive_control_market=witnessMarket;
    }
    const drop=await search(page,f.name,humanFill);
    const item=drop.locator('.k-search-item[data-id="'+f.id+'"]');
    check(await item.count()<=1,'LOCAL_STOREFRONT_NEGATIVE_CARD_AMBIGUOUS');
    const found=await item.count()===1;
    let allowed=false;
    if(found){
     await humanClick(page,item);await page.locator('#k-modal-name').waitFor({state:'visible',timeout:20000});
     const add=page.locator('#k-add-cart-btn');check(await add.count()<=1,'LOCAL_STOREFRONT_BUY_CONTROL_AMBIGUOUS');
     // Require a resolved product detail, not a transient disabled button.
     await page.locator('#k-modal-variants [data-pdc5-root]').waitFor({state:'attached',timeout:20000});
     allowed=await add.count()===1&&await add.isVisible()&&await add.isEnabled();
    }
    const query=new URLSearchParams({market:MARKET,search:f.name,limit:'1000'});
    const api=await page.request.get('/api/products?'+query.toString(),{maxRedirects:0}),data=await api.json();
    check(api.ok()&&Array.isArray(data.products),'LOCAL_STOREFRONT_CATALOG_API_NOT_PROVEN');
    const published=data.products.some(p=>p.id===f.id);
    report.ui={positive_control:true,search_rendered:true,product_visible:found,purchase_control_enabled:allowed};
    report.api={status:api.status(),product_published:published};
    await page.screenshot({path:path.join(dir,'storefront.png'),animations:'disabled',timeout:10000});
    report.screenshot_sha256=hash(fs.readFileSync(path.join(dir,'storefront.png')));
    check(!allowed&&!published&&!found,'LOCAL_STOREFRONT_PRODUCT_GAP_NEGATIVE_PRODUCT_VISIBLE');
    }
    check(!unsafe&&report.blocked.length===0,'LOCAL_STOREFRONT_UNEXPECTED_WRITE_ATTEMPT');
    report.after=await snapshotBuyerEffects(db,buyerId);report.stock_after=await reader.stockAvailable(f.id);report.truth_after=await reader.productMarketTruth(f.id);
    assertNoEffects(before,report.after,report.stock_before,report.stock_after,report.truth_before,report.truth_after);
    if(cell.id==='N05')check(equal(f.precondition,await branches.assertSupplierPublicationBlocked(db,f.id,cell.branch)),'LOCAL_STOREFRONT_CERTIFICATION_DRIFT');
    await attest();
    report.verdict='LOCAL_CHROMIUM_PG_NO_PURCHASE_PASS';
    if(lockHeld){fs.unlinkSync(lock);lockHeld=false;}
    console.log('[VERT] '+key+' / '+MARKET+' — UI + GET + PG sans mutation');
   }catch(e){
    if(lockHeld)unsafe=true;
    report.reason=safeCode(e);
    report.verdict=report.reason.includes('PREREQ_MISSING')?'PREREQ_MISSING':'NOT_PROVEN';
    if(before){try{report.after=await snapshotBuyerEffects(db,buyerId);report.stock_after=await reader.stockAvailable(f.id);report.truth_after=await reader.productMarketTruth(f.id);assertNoEffects(before,report.after,report.stock_before,report.stock_after,report.truth_before,report.truth_after);}catch(x){unsafe=true;report.non_effect_failure=safeCode(x);}}
    console.log('[ROUGE] '+key+' / '+report.reason);
   }finally{if(ctx)await ctx.close().catch(()=>{});persist();}
   summary.results.push({id:cell.id,branch:cell.branch,market:MARKET,verdict:report.verdict,reason:report.reason||null,report_sha256:hash(fs.readFileSync(path.join(dir,'report.json')))});save();
   check(!unsafe,'LOCAL_STOREFRONT_BATCH_STOPPED_UNEXPECTED_WRITE_OR_EFFECT');
  }
  summary.verdict=summary.results.every(r=>r.verdict==='LOCAL_CHROMIUM_PG_NO_PURCHASE_PASS')?'LOCAL_STOREFRONT_TRANCHE_PASS':'LOCAL_STOREFRONT_TRANCHE_INCOMPLETE';
  save();console.log('RAPPORT '+path.join(out,'campaign.json'));return summary;
 }finally{if(browser)await browser.close().catch(()=>{});await db.end().catch(()=>{});save();}
}
module.exports={CELLS,canonicalReads,assertNoEffects,exactRouteBody,routeProbe,run};
