/** @komerce-arch-lite
 * @role g6-local-m06-buyer-adapter
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Execute the BUYER stage with canonical Chromium gestures and independent read-only PostgreSQL proof; never replay checkout.
 * @impact-areas recette, orders, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {createRequire}=require('node:module');
const journal=require('./recipe-journal');
const media=require('./m06-synthetic-media');
const BASE='http://127.0.0.1:3917',REF='E2E-M06-DUO1-LOCAL',SKU='E2E-M06-DUO1-SKU';
const EMAIL='g6-e2e-60bc319d@komerce.test',RELAY_EMAIL='e2emt4sbc7iea41-collect-9249@komerce.test';
const check=(v,code)=>{if(!v)throw Error(code)};
const norm=s=>String(s||'').trim().replace(/\s+\d{10,}(?:-[a-z0-9-]+)?$/i,'').toLowerCase();
function matchesItems(b,fixture,quantity){
 const item=b?.items?.[0];
 return Array.isArray(b?.items)&&b.items.length===1&&item.product_id===fixture.product_id&&Number(item.quantity)===quantity&&
 JSON.stringify(Object.entries(item.variant_combo||{}).sort())===JSON.stringify(Object.entries(fixture.variant_combo||{}).sort())&&b.payment_mode==='cash_relais'&&!b.use_wallet;
}
function permitsCheckout({armed,sent,body,fixture,relay,total,key}){
 return armed===true&&sent===0&&matchesItems(body,fixture,3)&&body.relais_id===relay&&Number(body.expected_total_kmf)===total&&typeof key==='string'&&key.trim().length>0;
}
function openJournal(cache,identity){
 const dir=path.join(cache,'m06-permanent-'+identity.db_fingerprint);
 if(!fs.existsSync(dir))journal.create(dir,{scenario_id:'M06',market:'KM',run_id:randomUUID(),sha:identity.sha,db_fingerprint:identity.db_fingerprint,environment:'LOCAL_TEST_ONLY',production_permitted:false});
 const initial=JSON.parse(fs.readFileSync(path.join(dir,'000000.json'),'utf8')).event.context;
 const context={...initial,scenario_id:'M06',market:'KM',sha:identity.sha,db_fingerprint:identity.db_fingerprint,environment:'LOCAL_TEST_ONLY',production_permitted:false};
 return {dir,context,state:journal.inspect(dir,context)};
}
async function runBuyer({env,identity,getHealth}){
 check(identity.visibility_ready===true,'LOCAL_BOUTIQUE_NOT_READY');
 const cache=env.KOMERCE_RECIPE_CACHE,root=env.KOMERCE_RECIPE_RUNTIME;
 check(path.isAbsolute(cache)&&path.isAbsolute(root)&&env.KOMERCE_RECIPE_CLIENT_PASSWORD&&path.isAbsolute(env.KOMERCE_RECIPE_CHROME),'LOCAL_BUYER_CONFIG_INVALID');
 check(!fs.existsSync(path.join(cache,'m06-v2-checkout-'+identity.db_fingerprint+'.json')),'LOCAL_HISTORIC_LEDGER_RECONCILE_FIRST');
 const j=openJournal(cache,identity);
 check(!j.state.pending,'LOCAL_RECONCILIATION_REQUIRED');
 if(j.state.completed.length)return {mode:'LOCAL_JOURNAL_STATUS',...j.state};
 check(j.state.next_stage==='BUYER','LOCAL_BUYER_STAGE_MISMATCH');
 const out=fs.mkdtempSync(path.join(cache,'m06-permanent-buyer-'));
 const report={scenario_id:'M06',stage_id:'BUYER',sha:identity.sha,db_fingerprint:identity.db_fingerprint,run_id:j.context.run_id,verdict:'NOT_PROVEN',steps:[],order:null,external_supplier_calls:0,external_payment_executed:false};
 const reportPath=path.join(out,'report.json');
 const save=()=>fs.writeFileSync(reportPath,JSON.stringify(report,null,2));
 let phase='PREFLIGHT',browser,ctx,page,authenticated=false,armed=false,sent=0,quote,latestQuote,loginAllowed=false,intent=null,fixture,acct;
 const mark=(name)=>{phase=name;console.log('[RUNNING] '+name);};
 const ok=(name,details={})=>{report.steps.push({name,status:'PASS',...details});save();console.log('[VERT] '+name);};
 const req=createRequire(path.join(root,'package.json'));
 const {Client}=req('pg'),{chromium}=req('playwright');
 const {humanGoto,humanFill,humanClick,humanCheck,closeProductSheet,quantityButton}=req('./scripts/recette/canonical/actors/human-gestures');
 const {computeDbFingerprint}=req('./services/target-identity');
 const {parseReference}=req('./services/order-reference-v2');
 const {checkQualifiedCheckout}=req('./services/checkout-qualified-supplier-guard');
 const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,connectionTimeoutMillis:5000,statement_timeout:20000,options:'-c default_transaction_read_only=on'});
 const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
 const runtime=async()=>{
  const [h,v,local,t]=await Promise.all([getHealth('/health'),getHealth('/health/version'),computeDbFingerprint(db),rows("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro")]);
  check(h.target?.db_fingerprint===identity.db_fingerprint&&h.target.identity?.komerce_env==='test'&&!h.target.identity.railway_environment&&v.commit===identity.sha&&v.flags?.stripe_mode==='test'&&local.fingerprint===identity.db_fingerprint&&t[0]?.name==='komerce_m06_test'&&t[0].host==='127.0.0.1'&&Number(t[0].port)===5433&&t[0].ro==='on','LOCAL_BUYER_RUNTIME_DRIFT');
 };
 const shot=async(name)=>{await page.screenshot({path:path.join(out,name+'.png'),animations:'disabled',timeout:8000});};
 try{
  await db.connect();await runtime();
  const accounts=await rows(`SELECT o.user_id,o.relais_id,r.name AS relay_name FROM orders o JOIN users u ON u.id=o.user_id JOIN e2e_test_accounts bu ON bu.user_id=u.id JOIN relais r ON r.id=o.relais_id AND r.is_active JOIN markets m ON m.id=r.market_id AND m.code='KM' JOIN users a ON a.relais_id=r.id AND a.email=$2 AND a.role='agent_relais' JOIN e2e_test_accounts re ON re.user_id=a.id WHERE o.reference='K5JK1ZY' AND u.email=$1 AND u.role='client'`,[EMAIL,RELAY_EMAIL]);
  check(accounts.length===1,'LOCAL_BUYER_RELAY_IDENTITY_NOT_PROVEN');acct=accounts[0];
  const candidates=await rows(`SELECT p.id AS product_id,p.product_ref,p.name,p.lifecycle_status,p.is_active,p.is_available,k.id AS sku_id,k.sku,k.variant_combo,k.stock,s.id AS supplier_id,s.name AS supplier_name,s.platform,s.is_active AS supplier_active,s.deleted_at,d.amount,e.commercial_exposure,cm.id AS media_id,sc.normalized_source_contract->'local_fixture_media' AS media_provenance,v.text_presence,v.source_url,v.reviewed_at
  FROM products p JOIN product_skus k ON k.product_id=p.id AND k.is_active AND k.sku=$2
  JOIN suppliers s ON s.id=p.procurement_supplier_id JOIN markets m ON m.code='KM' AND m.is_active
  JOIN product_market_price_drafts d ON d.product_id=p.id AND d.market_id=m.id AND d.status='LOCAL_ACTIVE'
  JOIN product_market_exposure e ON e.product_id=p.id AND e.market_id=m.id
  JOIN sourcing_candidates sc ON sc.product_id=p.id AND sc.state='imported_to_catalog'
  JOIN catalog_media cm ON cm.product_id=p.id AND cm.is_active AND cm.source_media_id=$3 AND cm.url=$4
  JOIN catalog_media_visual_fr_reviews v ON v.media_id=cm.id AND v.source_media_id=cm.source_media_id AND v.source_url=cm.url
  WHERE p.product_ref=$1`,[REF,SKU,media.MEDIA_ID,media.URL]);
  check(candidates.length===1,'LOCAL_PREPARED_FIXTURE_NOT_UNIQUE');fixture=candidates[0];
  check(fixture.lifecycle_status==='active'&&fixture.is_active===true&&fixture.is_available===true&&fixture.supplier_active===true&&!fixture.deleted_at&&fixture.platform==='local'&&fixture.supplier_name==='E2E-M06-DUO1-SUPPLIER (fixture locale)'&&fixture.commercial_exposure==='ENABLED'&&Number(fixture.amount)===10000&&Number(fixture.stock)>=3&&fixture.text_presence==='NONE'&&fixture.reviewed_at&&fixture.source_url===media.URL&&fixture.media_provenance?.simulated===true&&fixture.media_provenance?.fixture==='M06-LOCAL'&&fixture.media_provenance?.asset_sha256===media.sha256(fs.readFileSync(media.ASSET)),'LOCAL_FIXTURE_SCOPE_OR_MEDIA_DRIFT');
  const q=await checkQualifiedCheckout({client:db,items:[{product_id:fixture.product_id,_resolved_sku_id:fixture.sku_id,quantity:3,_fulfillment_source:'IMPORT'}]});
  check(q.ok===true,'LOCAL_FIXTURE_QUALIFICATION_REFUSED_'+String(q.body?.reason||'UNKNOWN'));
  check((await rows("SELECT 1 FROM local_stock ls JOIN markets m ON m.id=ls.market_id WHERE ls.product_id=$1 AND m.code='KM' AND ls.commercial_exposure='ENABLED'",[fixture.product_id])).length===0,'LOCAL_FIXTURE_LOCAL_STOCK_UNEXPECTED');
  const past=await rows("SELECT DISTINCT o.id,o.reference,o.user_id,o.relais_id,o.status::text,o.payment_status::text,o.reference_v2_unit_count,(SELECT COALESCE(sum(oi.qty_collected),0)::int FROM order_items oi WHERE oi.order_id=o.id) AS collected_units,(SELECT count(*)::int FROM pickup_client_session_items p WHERE p.order_id=o.id AND p.collection_scan_id IS NOT NULL) AS collection_proofs FROM orders o JOIN order_items i ON i.order_id=o.id WHERE i.product_id=$1 AND o.reference_v2_unit_count IS NOT NULL",[fixture.product_id]);
  const {retestHistory,assertRetestOrders}=require('./m06-stage-checkpoint');
  const history=retestHistory(cache,identity);
  if(past.length||history.length)assertRetestOrders(past,history,fixture,acct);
  check((await rows("SELECT 1 FROM pickup_client_sessions WHERE user_id=$1 AND relais_id=$2 AND status IN ('OPEN','ISSUED')",[acct.user_id,acct.relais_id])).length===0,'LOCAL_BUYER_ACTIVE_PICKUP_SESSION');
  const before=(await rows('SELECT id FROM orders WHERE user_id=$1',[acct.user_id])).map(r=>r.id);
  report.fixture={product_ref:REF,product_id:fixture.product_id,sku_id:fixture.sku_id,supplier_id:fixture.supplier_id,quantity:3,unit_price:Number(fixture.amount),relay_id:acct.relais_id};
  ok('PREFLIGHT');
  mark('CHROMIUM_VISIBLE');
  const browserEnv=Object.fromEntries(Object.entries(env).filter(([k])=>['SystemRoot','WINDIR','TEMP','TMP','USERPROFILE','APPDATA','LOCALAPPDATA','PATH','COMSPEC','PATHEXT','SystemDrive','USERNAME','HOMEDRIVE','HOMEPATH','ProgramData'].some(n=>n.toLowerCase()===k.toLowerCase())));
  browser=await chromium.launch({executablePath:env.KOMERCE_RECIPE_CHROME,headless:false,slowMo:450,env:browserEnv,args:['--no-proxy-server','--disable-background-networking']});
  ctx=await browser.newContext({baseURL:BASE,serviceWorkers:'block',viewport:{width:1440,height:900},locale:'fr-FR'});
  page=await ctx.newPage();page.setDefaultTimeout(20000);
  await ctx.route('**/*',async route=>{
   const r=route.request(),u=new URL(r.url());
   if(await media.fulfillSyntheticMedia(route))return;
   if(u.origin!==BASE)return route.abort();
   if(['GET','HEAD','OPTIONS'].includes(r.method()))return route.continue();
   let b;try{b=r.postDataJSON()}catch{}
   if(loginAllowed&&r.method()==='POST'&&u.pathname==='/api/auth/login'&&b?.email===EMAIL&&b.password===env.KOMERCE_RECIPE_CLIENT_PASSWORD){loginAllowed=false;return route.continue();}
   if(authenticated&&r.method()==='POST'&&u.pathname==='/api/orders/preview'&&[1,2,3].some(n=>matchesItems(b,fixture,n)))return route.continue();
   if(r.method()==='POST'&&u.pathname==='/api/orders'&&permitsCheckout({armed,sent,body:b,fixture,relay:acct.relais_id,total:quote,key:r.headers()['idempotency-key']})){
    sent++;report.post_sent=1;save();return route.continue();
   }
   report.blocked_write={method:r.method(),path:u.pathname};save();return route.abort();
  });
  page.on('response',async r=>{try{if(r.url()===BASE+'/api/orders/preview'&&r.request().method()==='POST'&&r.status()===200){
   const b=r.request().postDataJSON();if(matchesItems(b,fixture,3)&&b.relais_id===acct.relais_id)latestQuote=await r.json();
  }}catch{}});
  mark('CLIENT_LOGIN');loginAllowed=true;
  await humanGoto(page,BASE+'/login.html?next='+encodeURIComponent('/boutique/?market=KM'));
  await humanFill(null,page.locator('#email'),EMAIL);await humanFill(null,page.locator('#password'),env.KOMERCE_RECIPE_CLIENT_PASSWORD);
  const lr=page.waitForResponse(r=>r.url()===BASE+'/api/auth/login'&&r.request().method()==='POST');
  await humanClick(null,page.locator('#btn-submit'));check((await lr).status()===200,'LOCAL_BUYER_LOGIN_HTTP');
  await page.waitForURL(u=>u.origin===BASE&&u.pathname!=='/login.html');
  const me=await page.request.get(BASE+'/api/auth/me',{maxRedirects:0}),mj=await me.json();
  check(me.ok()&&(mj.user||mj).id===acct.user_id&&(mj.user||mj).role==='client','LOCAL_BUYER_IDENTITY_MISMATCH');
  authenticated=true;delete env.KOMERCE_RECIPE_CLIENT_PASSWORD;ok('CLIENT_LOGIN');
  mark('BOUTIQUE');await humanGoto(page,BASE+'/boutique/?market=KM',{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>{const e=document.getElementById('k-hero-count');return e&&!e.hidden&&/[1-9]/.test(e.textContent||'')},{},{timeout:30000});
  await shot('01-boutique');await humanFill(null,page.locator('#k-search-input'),fixture.name);
  const item=page.locator('#k-search-dropdown .k-search-item[data-id="'+fixture.product_id+'"]');
  await item.waitFor({state:'visible',timeout:25000});await humanClick(null,item);
  await page.locator('#k-modal-name').waitFor({state:'visible'});await page.locator('#k-modal-variants [data-pdc5-root]').waitFor({state:'attached'});
  const axes=page.locator('#k-modal-variants [data-axis-key]'),combo=fixture.variant_combo||{};
  check(await axes.count()===Object.keys(combo).length,'LOCAL_VARIANT_AXES_MISMATCH');
  for(let i=0;i<await axes.count();i++){
   const a=axes.nth(i),key=await a.getAttribute('data-axis-key'),k=Object.keys(combo).find(z=>z.toLowerCase()===key.toLowerCase());
   check(k!==undefined,'LOCAL_VARIANT_AXIS_UNKNOWN');const buttons=a.locator('button[data-option-state="AVAILABLE"][data-option-value]');let chosen=null;
   for(let j=0;j<await buttons.count();j++){const b=buttons.nth(j);if(await b.getAttribute('data-option-value')===String(combo[k]))chosen=b;}
   check(chosen,'LOCAL_EXACT_VARIANT_UNAVAILABLE');if(await chosen.getAttribute('aria-pressed')!=='true')await humanClick(null,chosen);
  }
  const add=page.locator('#k-add-cart-btn');check(await add.isEnabled(),'LOCAL_PDP_ADD_DISABLED');
  await page.waitForFunction(url=>Array.from(document.querySelectorAll('#k-modal-carousel-track img')).some(i=>i.complete&&i.naturalWidth>0&&(i.currentSrc===url||i.src===url)),media.URL,{timeout:15000});
  await shot('02-fiche-produit');ok('PDP_EXACT_SKU',{synthetic_image_loaded:true});
  mark('PANIER_3_UNITES');const badge=page.locator('#k-modal-cart-badge');
  check((Number(await badge.innerText().catch(()=> '0'))||0)===0,'LOCAL_CART_NOT_EMPTY');
  await humanClick(null,add);await page.waitForFunction(()=>Number(document.querySelector('#k-modal-cart-badge')?.textContent||0)===1);
  for(let n=2;n<=3;n++){await humanClick(null,await quantityButton(page,fixture.product_id));await page.waitForFunction(q=>Number(document.querySelector('#k-modal-cart-badge')?.textContent||0)===q,n);}
  await closeProductSheet(page);await page.locator('#k-side-cart.has-items').waitFor({state:'visible'});
  await shot('03-panier-trois-unites');ok('PANIER_3_UNITES');
  mark('CHECKOUT_CASH');await humanClick(null,page.locator('#k-sc-checkout'));await page.locator('#k-order-modal.open').waitFor({state:'visible'});
  const summary=page.locator('#ck-relais-summary');await summary.waitFor({state:'visible'});
  if(!norm(await summary.locator('.ck-step-header-text').innerText().catch(()=>summary.innerText())).includes(norm(acct.relay_name))){
   await humanClick(null,summary);const picker=page.locator('.ck-relais-overlay.is-open');await picker.waitFor({state:'visible'});
   const match=async()=>norm(await picker.locator('.ck-relais-auto-name').innerText().catch(()=>''))===norm(acct.relay_name);
   for(const island of await picker.locator('button[data-ile]').allTextContents()){if(await match())break;await humanClick(null,picker.locator('button[data-ile]').filter({hasText:island}).first());}
   check(await match(),'LOCAL_TEST_RELAY_NOT_SELECTABLE');await humanClick(null,picker.locator('.ck-relais-sheet-cta'));
  }
  const cash=page.locator('input[name="payment_mode"][value="cash_relais"]');if(await cash.count()&&!(await cash.isChecked()))await humanCheck(null,cash);
  const confirm=page.locator('#btn-confirm-order');await confirm.waitFor({state:'visible'});
  await page.waitForFunction(()=>{const e=document.getElementById('btn-confirm-order');return e&&!e.disabled});
  for(let t=0;t<40&&!latestQuote;t++)await new Promise(r=>setTimeout(r,250));
  quote=Number(latestQuote?.total_kmf);check(Number.isSafeInteger(quote)&&quote>0,'LOCAL_MATCHING_QUOTE_REQUIRED');
  await shot('04-checkout-cash');ok('DEVIS_SERVEUR_ET_RELAIS',{total_kmf:quote});
  mark('CONFIRMATION_V2');await runtime();check(!report.blocked_write,'LOCAL_UNEXPECTED_BROWSER_WRITE');
  // Persist the precommit intent BEFORE enabling the single POST. No automatic retry.
  report.before_order_ids=before;report.accepted_total_kmf=quote;report.buyer_id=acct.user_id;save();
  intent=journal.prepare(j.dir,j.context,'BUYER');report.intent_id=intent.intent_id;save();armed=true;
  const response=page.waitForResponse(r=>r.url()===BASE+'/api/orders'&&r.request().method()==='POST',{timeout:35000});
  await humanClick(null,confirm);const res=await response;armed=false;
  const body=await res.json().catch(()=>({}));report.order_http={status:res.status(),code:body.code||body.reason||null};report.order=body.order?{id:body.order.id,reference:body.order.reference}:null;save();
  check(res.status()===201&&body.order?.id&&sent===1,'LOCAL_ORDER_HTTP_'+res.status());
  await shot('05-confirmation-commande');
  mark('ORACLE_POSTGRES_V2');
  const id=body.order.id,[o]=await rows(`SELECT o.id,o.reference,o.reference_v2_unit_count,o.user_id,o.relais_id,o.status::text,o.payment_status::text,o.payment_mode::text,o.total_kmf,m.code AS market FROM orders o JOIN markets m ON m.id=o.market_id WHERE o.id=$1`,[id]);
  const added=(await rows('SELECT id FROM orders WHERE user_id=$1',[acct.user_id])).filter(r=>!before.includes(r.id));
  check(added.length===1&&added[0].id===id&&o?.reference===body.order.reference&&o.user_id===acct.user_id&&o.relais_id===acct.relais_id&&o.market==='KM'&&o.payment_mode==='cash_relais'&&o.payment_status==='pending'&&o.status==='pending'&&Number(o.total_kmf)===quote,'LOCAL_ORDER_READBACK_MISMATCH');
  const parsed=parseReference(o.reference);check(parsed?.ordinal===0&&Number(o.reference_v2_unit_count)===3,'LOCAL_PARENT_V2_00_NOT_PROVEN');
  const units=await rows(`SELECT u.ordinal,u.item_ordinal,i.product_id,i.sku_id,i.quantity,i.fulfillment_source::text FROM order_reference_units u JOIN order_items i ON i.id=u.order_item_id WHERE u.order_id=$1 ORDER BY u.ordinal`,[id]);
  check(units.length===3&&units.every((u,i)=>Number(u.ordinal)===i+1&&Number(u.item_ordinal)===i+1&&u.product_id===fixture.product_id&&u.sku_id===fixture.sku_id&&Number(u.quantity)===3&&u.fulfillment_source==='IMPORT'),'LOCAL_UNIT_ORDINAL_OR_SOURCE_MISMATCH');
  const [physical]=await rows(`SELECT (SELECT count(*)::int FROM order_reference_unit_labels WHERE order_id=$1) labels,(SELECT count(*)::int FROM cash_collections WHERE order_id=$1) cash,(SELECT count(*)::int FROM local_stock_allocations WHERE order_id=$1) local_allocations`,[id]);
  check(physical.labels===0&&physical.cash===0&&physical.local_allocations===0,'LOCAL_PREMATURE_PHYSICAL_OR_CASH_EFFECT');
  await runtime();
  report.order={id,reference:o.reference,short_reference:parsed.shortReference,units:units.map(u=>({ordinal:Number(u.ordinal),reference:o.reference.slice(0,-2)+String(u.ordinal).padStart(2,'0')})),total_kmf:quote,status:o.status};
  report.verdict='M06_BUYER_V2_PASS';ok('BUYER_CHROMIUM_POSTGRES_V2',report.order);
  const evidence=Buffer.from(JSON.stringify(report,null,2)),evidencePath=path.join(cache,'m06-buyer-proof-'+j.context.run_id+'.json');
  const fd=fs.openSync(evidencePath,'wx');try{fs.writeFileSync(fd,evidence);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  const state=journal.recordReadback(j.dir,j.context,{stage_id:'BUYER',intent_id:intent.intent_id,order:{order_id:id,order_reference:o.reference},evidence_sha256:createHash('sha256').update(evidence).digest('hex')});
  console.log('[VERT] BUYER 1/14 — prochaine etape RELAY_CASH');
  return {mode:'LOCAL_STAGE_RESULT',order:report.order,journal:state,report:reportPath,evidence:evidencePath,verdict:'NOT_PROVEN',full_chain_certified:false};
 }catch(e){
  armed=false;loginAllowed=false;authenticated=false;
  report.verdict='BLOCKED';report.first_ko={stage:phase,reason:String(e.message||e).split('\n')[0].replace(/[^\x20-\x7e]/g,'').slice(0,200)};
  // Login errors can contain a locator dump; retain only a generic code until authenticated.
  if(phase==='CLIENT_LOGIN')report.first_ko.reason='LOCAL_BUYER_LOGIN_FAILED';
  save();console.error('[ROUGE] '+phase+' / '+report.first_ko.reason);
  if(page&&phase!=='CLIENT_LOGIN')await require('./m06-stage-checkpoint').holdFailure(browser,page,out,phase);
  throw Error(intent?'LOCAL_RECONCILIATION_REQUIRED':'LOCAL_BUYER_BLOCKED');
 }finally{delete env.KOMERCE_RECIPE_CLIENT_PASSWORD;if(browser)await browser.close().catch(()=>{});await db.end().catch(()=>{});console.log('RAPPORT '+reportPath);}
}
module.exports={matchesItems,permitsCheckout,runBuyer};
