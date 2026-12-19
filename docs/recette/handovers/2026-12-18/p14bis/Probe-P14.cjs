'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createRequire}=require('node:module');
const BASE='http://127.0.0.1:3917',CODES=['KM','CM','CG'];
const env=process.env,root=env.KOMERCE_RECIPE_RUNTIME,cli=require('./recipe-cli.js');
const check=(x,c)=>{if(!x)throw Error(c);};
const report={mode:'P14BIS_MARKET_OPERATOR_NATIVE_READONLY',certified:false,businessWrites:0,checkpointWrites:0,rows:[],actors:[],blocked:[],limits:['Native navigation and GET authorization only; business writes and write authorization not tested.','Shared accounts cannot prove independent single-market identities.']};
let dir,browser,db;
const save=()=>{if(dir)fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report,null,2));};
function result(name,pass,details={}){if(pass)delete details.reason;report.rows.push({name,pass,...details});console.log(`[${pass?'PASS':'FAIL'} READONLY] ${name}${pass?'':' '+(details.reason||'')}`);save();}
async function test(name,fn){let phase='START';try{result(name,true,await fn(p=>{phase=p;})||{});}catch(e){result(name,false,{phase,reason:/^P14_[A-Z0-9_]+$/.test(e.message)?e.message:e.name==='TimeoutError'?'P14_UI_TIMEOUT':'P14_CHECK_FAILED'});console.log('[DIAG] '+name+' / '+phase);}}
const sorted=a=>[...new Set(a)].sort();const same=(a,b)=>JSON.stringify(sorted(a))===JSON.stringify(sorted(b));
async function exact(l){await l.waitFor({state:'visible',timeout:12000});check(await l.count()===1,'P14_UI_AMBIGUOUS');return l;}
async function main(){
 const id=await cli.status();check(id.target_confirmed&&id.environment==='LOCAL_TEST_ONLY'&&id.sha==='efd5d4f298b4ef7593257208ce7e62ecbb631896'&&id.db_fingerprint==='f107c254bc3f57ba1c07e2eb','P14_TARGET_DRIFT');
 const req=createRequire(path.join(root,'package.json')),{Client}=req('pg'),{chromium}=req('playwright');
 const {compose,mockMenu}=req('./public/dashboards/v44/bridge/post-navigation.js');
 const {geometry}=require('./v44-ux-audit.js');
 const vault=JSON.parse(env.KOMERCE_RECIPE_MARKET_VAULT||'{}');
 dir=fs.mkdtempSync(path.join(env.KOMERCE_RECIPE_CACHE,'p14bis-market-readonly-'));report.sha=id.sha;report.fingerprint=id.db_fingerprint;
 db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,options:'-c default_transaction_read_only=on',statement_timeout:8000});
 await db.connect();const {rows:[ro]}=await db.query("SELECT current_setting('transaction_read_only') AS ro");check(ro.ro==='on','P14_DB_NOT_READONLY');
 const {rows}=await db.query(`SELECT DISTINCT u.id,u.email,m.code FROM users u JOIN e2e_test_accounts t ON t.user_id=u.id JOIN assignment_memberships am ON am.user_id=u.id AND am.status='ACTIVE' JOIN market_operating_assignments a ON a.id=am.assignment_id AND a.status='ACTIVE' JOIN markets m ON m.id=a.market_id WHERE u.role='market_operator' AND u.email=ANY($1::text[]) ORDER BY u.email,m.code`,[Object.keys(vault)]);
 const accounts=new Map();for(const r of rows){if(!accounts.has(r.id))accounts.set(r.id,{id:r.id,email:r.email,markets:[]});accounts.get(r.id).markets.push(r.code);}
 const actors=[...accounts.values()];const picked=new Map();for(const market of CODES){const a=actors.filter(x=>x.markets.includes(market)).sort((a,b)=>a.markets.length-b.markets.length)[0];if(!a){result(market+'_ACCOUNT',false,{reason:'P14_TEST_ACCOUNT_MISSING'});continue;}if(!picked.has(a.id))picked.set(a.id,{...a,targets:[]});picked.get(a.id).targets.push(market);}
 const browserEnv=Object.fromEntries(Object.entries(env).filter(([k])=>/^(SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PATH|COMSPEC|PATHEXT|SystemDrive|USERNAME|HOMEDRIVE|HOMEPATH|ProgramData)$/i.test(k)));
 browser=await chromium.launch({executablePath:env.KOMERCE_RECIPE_CHROME,headless:false,env:browserEnv,args:['--no-proxy-server','--disable-background-networking']});
 for(const a of picked.values()){
  const tag=a.targets.join('-'),ctx=await browser.newContext({baseURL:BASE,serviceWorkers:'block',viewport:{width:1440,height:900},locale:'fr-FR'});let login=true,errors=[],http=[],page;
  try{
   await ctx.route('**/*',async route=>{const r=route.request(),u=new URL(r.url());if(u.origin!==BASE)return route.abort();if(u.pathname==='/api/admin/economic/executive'||/\/labels\/.*\/print$/.test(u.pathname)){report.blocked.push({actor:tag,method:r.method(),path:u.pathname,reason:'LEGACY_GET_WRITER'});return route.abort();}if(['GET','HEAD','OPTIONS'].includes(r.method()))return route.continue();let b;try{b=r.postDataJSON();}catch{}if(login&&r.method()==='POST'&&u.pathname==='/api/auth/login'&&!u.search&&b?.email===a.email&&b.password===vault[a.email].password){login=false;return route.continue();}report.blocked.push({actor:tag,method:r.method(),path:u.pathname});return route.abort();});
   ctx.on('page',p=>{p.setDefaultTimeout(12000);p.on('pageerror',()=>errors.push('PAGE_ERROR'));});
   ctx.on('response',r=>{const u=new URL(r.url());if(u.origin===BASE&&u.pathname.startsWith('/api/')&&r.status()>=400)http.push({path:u.pathname,status:r.status()});});
   page=await ctx.newPage();await page.goto('/login.html?next='+encodeURIComponent('/admin#page=pilot&market='+a.targets[0]));await page.locator('#email').fill(a.email);await page.locator('#password').fill(vault[a.email].password);
   const pending=page.waitForResponse(r=>r.url()===BASE+'/api/auth/login'&&r.request().method()==='POST');await page.locator('#btn-submit').click();check((await pending).status()===200&&!login,'P14_LOGIN_FAILED');await page.waitForURL(u=>u.origin===BASE&&u.pathname!=='/login.html');
   const get=async p=>{check(p.startsWith('/api/')&&!p.startsWith('//'),'P14_GET_PATH');return ctx.request.get(p,{maxRedirects:0,timeout:12000});};
   const me=await get('/api/auth/me');check(me.ok(),'P14_IDENTITY_HTTP');const m=await me.json(),user=m.user||m;check(user.id===a.id&&user.role==='market_operator','P14_IDENTITY_DRIFT');
   const cr=await get('/api/market-delegation/session/capabilities');check(cr.ok(),'P14_CAPS_HTTP');const caps=await cr.json();check(caps.role==='market_operator'&&Array.isArray(caps.markets)&&Array.isArray(caps.destinations),'P14_CAPS_SCHEMA');
   const allowed=caps.markets.map(x=>x.market_code);report.actors.push({tag,markets:allowed,targets:a.targets,capabilities:caps.markets.map(x=>({market:x.market_code,capabilities:x.capabilities})),destinations:caps.destinations});
   result(tag+'_PG_SESSION_SCOPE',same(allowed,a.markets)&&a.targets.every(x=>allowed.includes(x)),{pg:a.markets,api:allowed});
   for(const market of CODES){try{const permitted=caps.markets.some(x=>x.market_code===market&&x.capabilities?.includes('operations.read'));const p='/api/admin/workspaces/operations/market/'+market;const r=await get(p),t=await get(p+'/supply/trace?order_id=00000000-0000-4000-8000-000000000000'),expected=permitted?200:403;result(tag+'_API_'+market,r.status()===expected&&t.status()===expected,{expected,read:r.status(),trace:t.status(),reason:'P14_API_SCOPE_MISMATCH'});}catch(e){result(tag+'_API_'+market,false,{reason:'P14_API_SCOPE_REQUEST_FAILED'});}}
   const model=compose('market_operator',caps.destinations),primary=mockMenu('market_operator',caps.destinations,caps);check(model?.home&&primary.length,'P14_MENU_MODEL_EMPTY');
   for(const market of a.targets){
    const sidebar=page.locator('[data-v44-post-sidebar]');const scope=page.locator('#market');
    async function shell(){await page.locator('#v44-r0-curtain').waitFor({state:'detached'});await exact(sidebar);}
    async function home(){const r=await page.goto('/admin#page='+model.home+'&market='+market);if(!r){const reload=await page.reload();check(reload?.headers()['x-admin-generation']==='v44-r0','P14_NOT_V44');}else check(r.headers()['x-admin-generation']==='v44-r0','P14_NOT_V44');await shell();}
    await test(market+'_MENU_SCOPE',async()=>{await home();const opts=await scope.locator('option:not([disabled])').evaluateAll(ns=>ns.map(n=>n.value).filter(x=>/^[A-Z]{2}$/.test(x)));check(same(opts,allowed),'P14_UI_MARKET_OPTIONS');check(await scope.inputValue()===market,'P14_UI_MARKET_DRIFT');const entries=await sidebar.locator('[data-v44-mock-entry]').evaluateAll(ns=>ns.map(n=>({id:n.dataset.v44MockEntry,disabled:n.disabled})));check(same(entries.map(e=>e.id),primary.map(e=>e.id))&&entries.every(e=>!e.disabled),'P14_UI_MENU_DRIFT');return {entries:entries.map(e=>e.id),marketOptions:opts};});
    const tasks=[...primary.map(e=>({...e,kind:'primary'})),...model.groups.flatMap(g=>g.keys.filter(k=>!primary.some(e=>e.page===k)).map(k=>({id:k,page:k,group:g,kind:'secondary'})))];
    let reset=!report.rows.at(-1).pass;
    for(const entry of tasks){const name=market+'_'+entry.id;await test(name,async phase=>{
      phase('SHELL');if(reset)await home();else await shell();
      const start={errors:errors.length,http:http.length,blocked:report.blocked.length};
      const nav=sidebar.getByRole('navigation',{name:'Fonctions métier',exact:true});
      const control=entry.kind==='primary'?nav.locator('[data-v44-mock-entry="'+entry.id+'"]'):nav.locator('[data-km-click="changePage(\''+entry.page+'\')"]');
      phase('NATIVE_MENU');const button=await exact(control);check(await button.isEnabled(),'P14_MENU_DISABLED');await button.click();
      phase('ACTIVE_DESTINATION');await control.and(page.locator('[aria-current="page"]')).waitFor({state:'visible',timeout:12000});
      check(await nav.locator('button[aria-current="page"]').count()===1,'P14_ACTIVE_AMBIGUOUS');
      phase('MARKET_SCOPE');check(await scope.inputValue()===market,'P14_UI_MARKET_DRIFT');
      phase('NATIVE_READER');let frame=null,host;
      if(entry.page==='shipping'){
        host=await exact(page.locator('[data-v44-shipping-reader="customs"]'));
        await page.waitForFunction(()=>{const n=document.querySelector('[data-v44-shipping-reader="customs"]');return n&&n.innerText.trim()&&!/^(Chargement des expéditions…|Poste Expéditions indisponible\.)$/.test(n.innerText.trim());},null,{timeout:12000});
      }else if(entry.page==='hub'){
        const iframe=await exact(page.locator('#integrated-host iframe[data-v44-mobile-post="hub"][data-hub-market="'+market+'"]'));
        frame=await (await iframe.elementHandle()).contentFrame();check(frame,'P14_HUB_FRAME');
      }else{
        const iframe=await exact(page.locator('[data-v44-workspace="'+entry.page+'"] > iframe'));
        frame=await (await iframe.elementHandle()).contentFrame();check(frame,'P14_WORKSPACE_FRAME');
        const expected=entry.page==='eco'?'/admin/workspaces/pricing':'/dashboards/v43/'+(entry.page==='cash'?'finance':entry.page)+'/index.html';
        await frame.waitForURL(u=>u.origin===BASE&&u.pathname===expected,{waitUntil:'domcontentloaded',timeout:12000});
      }
      if(entry.page==='eco'){
        phase('PRICING_SCOPE');await frame.locator('[data-canonical-surface="pricing-workspace"]').waitFor({state:'visible'});
        const local=frame.locator('.kmc-market-context-select,[data-fixed-market]').first();await local.waitFor({state:'attached'});let current=await local.evaluate(n=>n.value||n.getAttribute('data-fixed-market'));
        if(current!==market&&await local.isVisible()&&await local.evaluate(n=>n.tagName==='SELECT')){await local.selectOption(market);current=await local.inputValue();}check(current===market,'P14_PRICING_SCOPE');
        for(const [i,title] of ['Centres de coûts','Activité','Rentabilité'].entries()){phase('PRICING_TAB_'+i);const b=await exact(frame.getByRole('button',{name:title,exact:true}));await b.click();check(await b.getAttribute('aria-pressed')==='true','P14_PRICING_TAB');}
      }
      phase('READER_READY');if(frame){await frame.waitForFunction(()=>document.readyState==='complete'&&!!document.body&&!!document.body.innerText.trim(),null,{timeout:12000});}
      // The reference chain strip was intentionally removed by the V44 menu delta.
      // Check the actual reader, not decorative chrome nor a frozen shell heading.
      let docs=[];for(let i=0;i<20;i++){
        docs=[await page.evaluate(geometry)];if(frame)docs.push(await frame.evaluate(geometry));
        const pending=await page.locator('#main [data-v44-pending]:visible').count();
        const frameReady=frame?docs[1].ready&&!docs[1].unavailable:!!host&&await host.isVisible();
        if(frameReady&&(!pending||entry.page==='hub')&&!docs[0].unavailable){if(!docs[0].ready&&frame)docs[0].ready=true;break;}
        await page.waitForTimeout(300);
      }
      check(docs.every(d=>d.ready&&!d.unavailable)&&(entry.page==='hub'||!await page.locator('#main [data-v44-pending]:visible').count()),'P14_READER_NOT_READY');
      phase('NETWORK_READBACK');check(errors.length===start.errors&&http.length===start.http&&report.blocked.length===start.blocked,'P14_NETWORK_OR_RENDER');
      phase('CAPTURE');await page.screenshot({path:path.join(dir,name+'.png'),animations:'disabled',timeout:10000});return {page:entry.page,kind:entry.kind,geometry:docs.map(d=>({overflow:d.overflow,outsideControls:d.outsideControls,nestedScroll:d.nestedScroll}))};
    });reset=!report.rows.at(-1).pass;if(reset){report.rows.at(-1).lastHttp=http.slice(-8);report.rows.at(-1).pageErrors=errors.length;await page.screenshot({path:path.join(dir,name+'-failure.png'),animations:'disabled',timeout:5000}).catch(()=>{});save();}}
    await test(market+'_MOBILE_MENU',async()=>{await home();await page.setViewportSize({width:390,height:844});try{const mobile=await exact(page.locator('.km-mobile-bar button').filter({hasText:'Menu'}));await mobile.click();const actual=await page.locator('#km-mobile-menu [data-v44-mobile-entry]').evaluateAll(ns=>ns.map(n=>n.dataset.v44MobileEntry));check(same(actual,primary.map(e=>e.id)),'P14_MOBILE_MENU_DRIFT');await page.screenshot({path:path.join(dir,market+'-mobile.png')});return {entries:actual};}finally{await page.setViewportSize({width:1440,height:900});}});
   }
  }catch(e){result(tag+'_SESSION',false,{reason:/^P14_[A-Z0-9_]+$/.test(e.message)?e.message:'P14_SESSION_FAILED'});}
  finally{if(page&&!page.url().includes('/login.html'))await page.screenshot({path:path.join(dir,tag+'-end.png'),timeout:5000}).catch(()=>{});await ctx.close();save();}
 }
 for(const code of CODES){const actor=report.actors.find(x=>x.targets.includes(code));const rivals=report.actors.filter(x=>!x.markets.includes(code)&&x.targets.some(c=>c!==code));result(code+'_INDEPENDENT_ISOLATION',!!actor&&actor.markets.length===1&&rivals.length>0&&rivals.every(x=>report.rows.some(r=>r.name===x.tag+'_API_'+code&&r.pass&&r.expected===403)),{reason:'P14_SINGLE_MARKET_PROOF_REQUIRED'});}
 await cli.status();report.verdict=report.rows.length&&report.rows.every(r=>r.pass)&&!report.blocked.length?'P14BIS_NATIVE_READONLY_PASS':'P14BIS_NATIVE_READONLY_NOT_PROVEN';save();console.log(JSON.stringify({verdict:report.verdict,passed:report.rows.filter(r=>r.pass).length,total:report.rows.length,failed:report.rows.filter(r=>!r.pass),blocked:report.blocked,businessWrites:0,checkpointWrites:0,certified:false,report:path.join(dir,'report.json')},null,2));if(report.verdict!=='P14BIS_NATIVE_READONLY_PASS')process.exitCode=1;
}
main().catch(e=>{console.error('[ROUGE] '+(/^[A-Z][A-Z0-9_]+$/.test(e.message)?e.message:'P14_PREFLIGHT_FAILED'));process.exitCode=1;}).finally(async()=>{if(browser)await browser.close();if(db)await db.end().catch(()=>{});save();});
