'use strict';
const {chromium}=require('playwright');
const BASE='http://127.0.0.1:3917',REF='KM-IT01-DLS9300',SHIP='EXP-2026-0015',BOX='KOM-BOX-007A7358267B2B2041';
const accounts=JSON.parse(process.env.KOMERCE_RECIPE_ACCOUNTS||'{}');
const check=(x,c)=>{if(!x)throw Error(c);};
const summary=[],blocked=[];
let browser;
async function exact(loc,name){await loc.waitFor({state:'visible',timeout:20000});check(await loc.count()===1,name+'_AMBIGUOUS');return loc;}
async function click(loc,name){await exact(loc,name);await loc.click({timeout:15000});}
async function auth(role,key,fn){
 const a=accounts[key];check(a?.email&&a?.password,'LOCAL_TEST_ACCOUNT_REQUIRED_'+key);
 const ctx=await browser.newContext({baseURL:BASE,serviceWorkers:'block',viewport:{width:1440,height:900}});
 let login=true;
 try{
  await ctx.route('**/*',async route=>{
   const r=route.request(),u=new URL(r.url());if(u.origin!==BASE)return route.abort();
   if(['GET','HEAD','OPTIONS'].includes(r.method()))return route.continue();
   if(login&&r.method()==='POST'&&u.pathname==='/api/auth/login'&&!u.search){let body;try{body=r.postDataJSON();}catch{}if(body?.email===a.email&&body?.password===a.password){login=false;return route.continue();}}
   blocked.push({role,method:r.method(),path:u.pathname});return route.abort();
  });
  const p=await ctx.newPage();await p.goto(BASE+'/login.html?next='+encodeURIComponent(role==='client'?'/boutique/?market=KM':'/admin'),{waitUntil:'domcontentloaded'});
  await p.locator('#email').fill(a.email);await p.locator('#password').fill(a.password);
  const pending=p.waitForResponse(r=>r.url()===BASE+'/api/auth/login'&&r.request().method()==='POST',{timeout:20000});
  await p.locator('#btn-submit').click();check((await pending).ok(),'LOCAL_LOGIN_FAILED');
  await p.waitForURL(u=>u.origin===BASE&&u.pathname!=='/login.html',{timeout:20000});
  const me=await p.request.get('/api/auth/me');const identity=await me.json();check(me.ok()&&identity.role===role&&identity.email===a.email,'LOCAL_ACTOR_DRIFT');
  await fn(p);
 }finally{await ctx.close();}
}
async function run(name,fn){try{await fn();summary.push({name,pass:true});console.log('[PASS READONLY] '+name);}catch(e){summary.push({name,pass:false,error:String(e.message||e).slice(0,350)});console.log('[FAIL READONLY] '+name+' '+String(e.message||e).split('\n')[0]);}}
async function native(p,entry='/admin'){
 const response=await p.goto(BASE+entry,{waitUntil:'domcontentloaded'})||await p.reload({waitUntil:'domcontentloaded'});
 check(response?.ok()&&response.headers()['x-admin-generation']==='v44-r0','V44_NATIVE_REQUIRED');
 await p.locator('#v44-r0-curtain').waitFor({state:'detached',timeout:25000});
}
async function reveal(loc){await loc.waitFor({state:'attached',timeout:20000});check(await loc.count()===1,'FORM_AMBIGUOUS');const d=loc.locator('xpath=ancestor::details');for(let i=0;i<await d.count();i++){const x=d.nth(i);if(!(await x.evaluate(e=>e.open)))await x.locator(':scope > summary').click();}await loc.waitFor({state:'visible',timeout:20000});}
async function main(){
 const health=await (await fetch(BASE+'/health',{redirect:'error'})).json(),version=await (await fetch(BASE+'/health/version',{redirect:'error'})).json();
 check(health.target?.db_fingerprint==='f107c254bc3f57ba1c07e2eb'&&health.target.identity?.komerce_env==='test'&&!health.target.identity?.railway_environment&&version.commit==='efd5d4f298b4ef7593257208ce7e62ecbb631896'&&version.flags?.stripe_mode==='test','LOCAL_TARGET_DRIFT');
 browser=await chromium.launch({executablePath:process.env.KOMERCE_RECIPE_CHROME,headless:false,args:['--no-proxy-server','--disable-background-networking']});
 await run('11_DOUANE_POSTE_ET_CREATION_VISIBLE',()=>auth('admin','admin',async p=>{
  await native(p,'/admin#page=pilot&market=KM&period=30');
  const market=p.locator('#market');await market.locator('option[value=KM]').waitFor({state:'attached',timeout:20000});if(await market.inputValue()!=='KM')await market.selectOption('KM');check(await market.inputValue()==='KM','MARKET_DRIFT');
  await click(p.locator('[data-v44-shipping-entry="customs"]'),'CUSTOMS_STATION');
  await exact(p.locator('[data-v44-customs-filter="arrived"]'),'CUSTOMS_FILTER');
  const row=p.locator('[data-v44-journey-ref="'+SHIP+'"]');await exact(row,'CUSTOMS_ROW');if(await row.getAttribute('aria-current')!=='true')await row.click();
  const identity=p.locator('.v44-dossier-identity h3').filter({hasText:SHIP});await exact(identity,'CUSTOMS_IDENTITY');check((await identity.innerText()).trim()===SHIP,'CUSTOMS_REFERENCE_DRIFT');
  const form=p.locator('[data-wform=createCustoms]');await reveal(form);check(await form.locator('[name=reference]').inputValue()===SHIP,'CUSTOMS_FORM_DRIFT');
  await exact(form.locator('[name=shipment_date]'),'CUSTOMS_DATE');await exact(form.locator('[name=cif_value_kmf]'),'CUSTOMS_CIF');
  await exact(p.locator('[data-v44-international-lease][data-lease-resource="'+SHIP+'"] [data-lease-claim]'),'CUSTOMS_LEASE_CONTROL');
  await p.locator('[data-carrier-box="'+BOX+'"]').waitFor({state:'attached',timeout:20000});
 }));
 await run('11_HUB_LECTEUR_EXPEDITION',()=>auth('agent_hub','hub',async p=>{await native(p,'/admin#shippingMarket=KM&shipment='+SHIP);await p.locator('[data-carrier-box="'+BOX+'"]').waitFor({state:'attached',timeout:20000});check(await p.locator('[data-carrier-box="'+BOX+'"]').count()===1,'HUB_BOX_SCOPE');}));
 await run('12_RELAIS_RECEPTION_NAVIGATION',()=>auth('agent_relais','relay',async p=>{await native(p);await click(p.locator('[data-v44-post-sidebar] [data-v44-mock-entry="receipt"]'),'RELAY_RECEIPT_TAB');const f=p.frameLocator('#integrated-host iframe');await exact(f.locator('#app'),'RELAY_APP');if(!(await f.locator('#phoneScan').isVisible()))await click(f.locator('[data-do="phone-toggle"]'),'RELAY_SCANNER');await exact(f.locator('#phoneScan'),'RELAY_SCAN_FIELD');}));
 await run('13_RELAIS_COMPTOIR_RETRAIT',()=>auth('agent_relais','relay',async p=>{await native(p);await click(p.locator('[data-v44-post-sidebar] [data-v44-mock-entry="post"]'),'COUNTER');const f=p.frameLocator('#integrated-host iframe');await click(f.locator('[data-counter-filter="pickup"]'),'PICKUP_FILTER');await exact(f.locator('.v44-relay-pickup-metrics'),'PICKUP_QUEUE');}));
 await run('13_CLIENT_SUIVI',()=>auth('client','client',async p=>{if(new URL(p.url()).pathname!=='/boutique/')await p.goto(BASE+'/boutique/?market=KM',{waitUntil:'domcontentloaded'});await click(p.locator('.k-header-actions .k-header-nav-btn[data-tab="track"]'),'CLIENT_TRACK');await exact(p.locator('#k-track-view'),'CLIENT_TRACK_VIEW');}));
 await run('14_SAV_LECTEUR_SANS_CREATION',()=>auth('agent_relais','relay',async p=>{await native(p);await click(p.locator('[data-v44-post-sidebar] [data-v44-mock-entry="exceptions"]'),'SAV_TAB');const f=p.frameLocator('#integrated-host iframe');await exact(f.locator('[data-v44-relay-sav]'),'SAV_SLOT');const section=f.locator('[data-relay-return-requests]');await exact(section,'SAV_LOOKUP');await exact(section.locator('[data-relay-return-reference]'),'SAV_REFERENCE');await exact(section.locator('[data-relay-return-search]'),'SAV_SEARCH');}));
 console.log(JSON.stringify({summary,blocked,businessWrites:0,checkpointWrites:0,certified:false,verdict:summary.every(x=>x.pass)&&blocked.length===0?'P13_NATIVE_READONLY_PASS':'P13_NATIVE_READONLY_REVIEW'}));
 if(summary.some(x=>!x.pass)||blocked.length)process.exitCode=1;
}
main().catch(e=>{console.error('[ROUGE] '+String(e.message||e).slice(0,300));process.exitCode=1;}).finally(async()=>{if(browser)await browser.close().catch(()=>{});});
