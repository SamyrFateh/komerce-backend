/** @komerce-arch-lite
 * @role v44-guided-recipe-staging-chromium
 * @domain recette
 * @layer test
 * @owner backend-core
 * @purpose Real V44 Orders → exact order → guided observation, staging attested, no business writes.
 * @impact-areas recette, dashboard, permissions
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {confirmTarget}=require('./target-guard');
const {chromium}=require('playwright');
const {Client}=require('pg');
const BASE='https://komerce-backend-production.up.railway.app', MARKETS=['KM','CM','CG'];
const check=(condition,code)=>{if(!condition)throw Error(code);};
const steps=Array.from({length:12},(_,i)=>'G'+String(i+1).padStart(2,'0'));
const safeError=e=>/^LOCAL_GUIDE_[A-Z0-9_]+$/.test(e?.message)?e.message:'LOCAL_GUIDE_BROWSER_CHECK_FAILED';
async function visible(locator,code){await locator.waitFor({state:'visible',timeout:15000}).catch(()=>{throw Error(code);});}
async function enabled(locator,code){await visible(locator,code);check(await locator.isEnabled(),code);}
async function geometry(page){
 return page.evaluate(()=>{
  const root=document.documentElement;
  const nodes=[...document.querySelectorAll('.km-recipe-shell button:not(:disabled),.km-recipe-shell a[href],.km-recipe-shell select:not(:disabled),.km-recipe-shell input:not(:disabled)')].filter(n=>n.getClientRects().length);
  return {width:root.clientWidth,scrollWidth:root.scrollWidth,overflow:root.scrollWidth>root.clientWidth+4,outside:nodes.filter(n=>{const r=n.getBoundingClientRect();return r.left< -4||r.right>root.clientWidth+4;}).length,smallControls:root.clientWidth<=680?nodes.filter(n=>n.matches('button,input,select')&&n.getBoundingClientRect().height<40).length:0};
 });
}
async function visual(page,row,dir,name,{capture=true,widths=[1440,768,390,320]}={}){
 const previous=page.viewportSize();
 row.visual??=[];
 try{
  for(const width of widths){
   await page.setViewportSize({width,height:width>=768?900:844});
   const size=await geometry(page);
   row.visual.push({screen:name,...size});
   check(!size.overflow&&!size.outside&&!size.smallControls,'LOCAL_GUIDE_VISUAL_OVERFLOW');
   if(capture&&(width===1440||width===390||width===320)){
    const filename=row.role+'-'+row.market+'-'+name+'-'+width+'.png';
    await page.screenshot({path:path.join(dir,filename),fullPage:true});row.captures.push(filename);
   }
  }
 }finally{if(previous)await page.setViewportSize(previous);}
}
async function run(env=process.env){
 check(env.KOMERCE_ENV==='staging'&&env.STAGING_BASE_URL===BASE&&env.EXPECTED_RAILWAY_ENVIRONMENT==='staging'&&/^[a-f0-9]{40}$/.test(env.EXPECTED_DEPLOY_SHA||'')&&env.EXPECTED_DEPLOY_SHA===env.GITHUB_SHA&&!!env.DATABASE_URL,'LOCAL_GUIDE_TARGET_REQUIRED');
 const selection=/^guided-recipe-(KM|CM|CG)-(admin|market_operator)$/.exec(env.GUIDE_SCOPE||'');
 check(selection,'LOCAL_GUIDE_SCOPE_REQUIRED');
 const [,selectedMarket,selectedRole]=selection;
 const vault=Object.create(null);
 for(const key of [selectedRole==='admin'?'ADMIN':'MARKET_OPERATOR_'+selectedMarket]){
  const email=env['E2E_'+key+'_EMAIL'],password=env['E2E_'+key+'_PASSWORD'];
  check(email&&password&&!vault[email],'LOCAL_GUIDE_ACCOUNT_MISSING');
  vault[email]={email,password,expectedRole:key==='ADMIN'?'admin':'market_operator'};
 }
 const db=new Client({connectionString:env.DATABASE_URL,options:'-c default_transaction_read_only=on',statement_timeout:8000,connectionTimeoutMillis:10000});
 const identity={sha:env.EXPECTED_DEPLOY_SHA,db_fingerprint:null};
 async function attest(){
  const target=await confirmTarget({db,env,fetchImpl:url=>fetch(url,{redirect:'error',signal:AbortSignal.timeout(10000)})});
  check(target.confirmed&&(!identity.db_fingerprint||identity.db_fingerprint===target.fingerprint),'LOCAL_GUIDE_TARGET_REQUIRED');
  identity.db_fingerprint=target.fingerprint;
  const r=await fetch(BASE+'/health/version',{redirect:'error',signal:AbortSignal.timeout(10000)});
  check(r.ok&&(await r.json()).commit===identity.sha,'LOCAL_GUIDE_SHA_DRIFT');
  const readOnly=await db.query('SHOW default_transaction_read_only');check(readOnly.rows[0].default_transaction_read_only==='on','LOCAL_GUIDE_DB_NOT_READ_ONLY');
 }
 const dir=path.resolve('v44-guided-staging-proof');fs.mkdirSync(dir,{recursive:true});
 const report={mode:'STAGING_V44_GUIDED_RECIPE',sha:identity.sha,fingerprint:identity.db_fingerprint,scope:{market:selectedMarket,role:selectedRole,full:false},verdict:'NOT_PROVEN',rows:[],gaps:[],limits:['Real Chromium + real staging HTTP and staging PG; no route.fulfill, no business POST, no status change forced.','An unchanged before/after checks wiring, not a successful business gesture. Missing links or fixtures remain NOT_PROVEN.','G11/G12 independent object gestures and G01 checkout commit require separate targeted business evidence.']};
 const save=()=>fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report,null,2)+'\n');
 let browser;
 try{
  await db.connect();await attest();report.fingerprint=identity.db_fingerprint;
  const {rows:accounts}=await db.query("SELECT DISTINCT u.id,u.email,u.role FROM users u WHERE u.email=ANY($1::text[]) AND (u.role='market_operator' AND EXISTS(SELECT 1 FROM e2e_test_accounts t WHERE t.user_id=u.id) OR u.role='admin' AND u.email='admin@komerce.km') ORDER BY u.role,u.email",[Object.keys(vault)]);
  check(accounts.length===Object.keys(vault).length&&accounts.every(a=>vault[a.email]?.expectedRole===a.role),'LOCAL_GUIDE_ACCOUNT_MISSING');
  const browserEnv=Object.fromEntries(Object.entries(env).filter(([k])=>/^(HOME|PATH|LANG|LC_ALL|TMPDIR|DISPLAY|XDG_RUNTIME_DIR)$/i.test(k)));
  browser=await chromium.launch({headless:true,env:browserEnv,args:['--no-proxy-server','--disable-background-networking']});
  const covered=new Set();let rateLimited=false;let rateLimitPath=null;
  for(const [index,actor] of accounts.entries()){
   const ctx=await browser.newContext({baseURL:BASE,serviceWorkers:'block',acceptDownloads:true,viewport:{width:1440,height:900},locale:'fr-FR'});
   const blocked=[],errors=[],bad=[],reads=[];
   let login=true;
   try{
    await ctx.route('**/*',async route=>{
     const r=route.request(),u=new URL(r.url());
     if(u.origin!==BASE||rateLimited)return route.abort();
     if(['GET','HEAD','OPTIONS'].includes(r.method()))return route.continue();
     let body;try{body=r.postDataJSON();}catch{}
     if(login&&r.method()==='POST'&&u.pathname==='/api/auth/login'&&body?.email===actor.email&&body.password===vault[actor.email].password){login=false;return route.continue();}
     blocked.push({method:r.method(),path:u.pathname.replace(/[a-f0-9-]{36}/ig,':id')});return route.abort();
    });
    ctx.on('page',p=>p.on('pageerror',()=>errors.push('PAGE_ERROR')));
    ctx.on('response',r=>{const u=new URL(r.url());if(u.origin!==BASE||!u.pathname.startsWith('/api/'))return;if(r.status()===429){rateLimited=true;rateLimitPath??=u.pathname.replace(/[a-f0-9-]{36}/ig,':id');}if(r.status()>=400)bad.push({status:r.status(),path:u.pathname.replace(/[a-f0-9-]{36}/ig,':id')});else if(r.request().method()==='GET')reads.push(u.pathname);});
    const page=await ctx.newPage();page.setDefaultTimeout(15000);
    await page.goto('/login.html?next='+encodeURIComponent('/admin'));
    await page.locator('#email').fill(actor.email);await page.locator('#password').fill(vault[actor.email].password);
    const loginResponse=page.waitForResponse(r=>r.url()===BASE+'/api/auth/login'&&r.request().method()==='POST');
    await page.locator('#btn-submit').click();check((await loginResponse).status()===200&&!login,'LOCAL_GUIDE_LOGIN_FAILED');
    await page.waitForURL(u=>u.origin===BASE&&u.pathname!=='/login.html');
    const me=await ctx.request.get('/api/auth/me',{maxRedirects:0});if(me.status()===429){rateLimited=true;rateLimitPath??='/api/auth/me';}check(me.ok(),'LOCAL_GUIDE_IDENTITY_FAILED');const m=await me.json();check((m.user||m).id===actor.id&&(m.user||m).role===actor.role,'LOCAL_GUIDE_ACTOR_DRIFT');
    const capResponse=await ctx.request.get('/api/market-delegation/session/capabilities',{maxRedirects:0});if(capResponse.status()===429){rateLimited=true;rateLimitPath??='/api/market-delegation/session/capabilities';}check(capResponse.ok(),'LOCAL_GUIDE_CAPS_FAILED');const caps=await capResponse.json();
    const allowed=(caps.markets||[]).filter(m=>MARKETS.includes(m.market_code)&&(actor.role==='admin'||m.capabilities?.includes('operations.read')&&m.capabilities?.includes('dashboard.market.read'))).map(m=>m.market_code);
    for(const market of allowed.filter(m=>m===selectedMarket)){
     if(actor.role==='market_operator'&&covered.has(market))continue;
     const row={role:actor.role,market,verdict:'NOT_PROVEN',steps:[],captures:[],links:[],objects:[],gaps:[]};report.rows.push(row);
     const start={blocked:blocked.length,errors:errors.length,bad:bad.length};
     let guide,independent;
     try{
      const response=await page.goto('/admin/orders?market='+encodeURIComponent(market));check(response?.headers()['x-admin-generation']==='v44-r0','LOCAL_GUIDE_NOT_V44');
      const frame=page.frameLocator('[data-v44-workspace="orders"] iframe');
      const listEntry=frame.getByRole('link',{name:/Préparer une recette indépendante/});await visible(listEntry,'LOCAL_GUIDE_V44_ENTRY_MISSING');
      const independentPopup=ctx.waitForEvent('page');await listEntry.click();independent=await independentPopup;await independent.waitForLoadState('domcontentloaded');
      await visible(independent.getByRole('button',{name:'Ouvrir la recette checkout'}),'LOCAL_GUIDE_G01_ENTRY_MISSING');
      const checkoutPopup=ctx.waitForEvent('page');await independent.locator('form:has(input[name=observe_checkout]) select[name=market]').selectOption(market);await independent.getByRole('button',{name:'Ouvrir la recette checkout'}).click();const checkout=await checkoutPopup;
      try{await visible(checkout.locator('[data-checkout-observation-form]'),'LOCAL_GUIDE_G01_FORM_MISSING');check(new URL(checkout.url()).searchParams.get('market')===market,'LOCAL_GUIDE_G01_MARKET_DRIFT');await visual(checkout,row,dir,'G01-preparation');}finally{await checkout.close();}
      // Independent readers: choose a real authorized object, never seed one or mutate it.
      for(const kind of ['settlement','deposit','unsold']){
       try{
       const form=independent.locator('form:has(input[name=observe_object][value="'+kind+'"])');
       if(!await form.count()){row.objects.push({kind,verdict:'NOT_AUTHORIZED_OR_NOT_PROJECTED'});continue;}
       const options=await form.locator('select[name=market] option').evaluateAll(nodes=>nodes.map(n=>n.value));
       if(!options.includes(market)){row.objects.push({kind,verdict:'NOT_AUTHORIZED_FOR_MARKET'});continue;}
       const endpoint=kind==='settlement'?(actor.role==='admin'?'/api/admin/market-settlements/markets/':'/api/market-delegation/markets/')+market+'/settlements':kind==='deposit'?'/api/admin/workspaces/accounting/market/'+market:'/api/unsold';
       const res=await ctx.request.get(endpoint,{maxRedirects:0});if(res.status()===429){rateLimited=true;rateLimitPath??=endpoint;}
       check(res.ok(),'LOCAL_GUIDE_OBJECT_LIST_HTTP');
       const data=await res.json();let reference;
       if(kind==='settlement'){check(data.market?.code===market&&Array.isArray(data.settlements),'LOCAL_GUIDE_OBJECT_MARKET_DRIFT');reference=data.settlements.find(r=>/^[a-f0-9-]{36}$/i.test(r.id||''))?.id;}
       if(kind==='deposit'){check(data.scope?.code===market&&Array.isArray(data.deposits),'LOCAL_GUIDE_OBJECT_MARKET_DRIFT');reference=[...(data.custody?.transfers||[]),...data.deposits].find(r=>/^[A-Za-z0-9_-]{1,80}$/.test(r.deposit_ref||''))?.deposit_ref;}
       if(kind==='unsold'){check(Array.isArray(data),'LOCAL_GUIDE_OBJECT_LIST_INVALID');reference=data.find(r=>r.market_code===market&&/^[a-f0-9-]{36}$/i.test(r.id||''))?.id;}
       if(!reference){row.objects.push({kind,verdict:'NOT_PROVEN_NO_EXISTING_OBJECT'});continue;}
       await form.locator('select[name=market]').selectOption(market);await form.locator('input[name=reference]').fill(reference);
       const opened=ctx.waitForEvent('page');await form.getByRole('button',{name:'Observer',exact:true}).click();const objectPage=await opened;
       try{
        // A popup can still be navigating after its page event.
        await objectPage.waitForURL(u=>u.searchParams.get('observe_object')===kind&&u.searchParams.get('reference')===reference&&u.searchParams.get('market')===market);
        const freeze=objectPage.locator('[data-object-before]'),read=objectPage.locator('[data-object-read]');
        await visible(freeze,'LOCAL_GUIDE_OBJECT_FORM_MISSING');
        await objectPage.waitForFunction(()=>{const b=document.querySelector('[data-object-before]');return !!b&&!b.disabled;});
        await freeze.click();const postLink=objectPage.getByRole('link',{name:/Ouvrir (Stock local|Finance)/});await visible(postLink,'LOCAL_GUIDE_OBJECT_POST_MISSING');
        const href=new URL(await postLink.getAttribute('href'),BASE);
        check(href.searchParams.get(kind)===reference&&href.searchParams.get('market')===market&&href.searchParams.get('recette')===(kind==='unsold'?'G12':'G11'),'LOCAL_GUIDE_OBJECT_LINK_DRIFT');
        const popup=ctx.waitForEvent('page');await postLink.click();const post=await popup;
        try{
         const marker=kind==='unsold'?post.locator('#main[data-unsold-id="'+reference+'"]'):post.locator('[data-recipe-'+kind+'="'+reference+'"]');
         await visible(marker,'LOCAL_GUIDE_OBJECT_EXACT_POST_MISSING');
         const postUrl=new URL(post.url());check(postUrl.searchParams.get(kind)===reference&&postUrl.searchParams.get('market')===market,'LOCAL_GUIDE_OBJECT_POST_DRIFT');
         const postCapture=actor.role+'-'+market+'-'+kind+'-poste.png';await post.screenshot({path:path.join(dir,postCapture),fullPage:true});row.captures.push(postCapture);
        }finally{await post.close();}
        await read.click();const verdict=objectPage.locator('#observe-object-verdict');
        await visible(verdict,'LOCAL_GUIDE_OBJECT_DELTA_MISSING');await verdict.selectOption({label:'Observation à compléter'});
        await objectPage.locator('[data-object-record]').click();
        await visible(objectPage.getByText('Constat consigné dans cette fenêtre : Observation à compléter',{exact:true}),'LOCAL_GUIDE_OBJECT_VERDICT_MISSING');
        await visual(objectPage,row,dir,kind+'-constat');
        row.objects.push({kind,verdict:'PASS_OBJECT_CONTROLS',business_gesture:'NOT_PLAYED'});
       }finally{await objectPage.close();}
       }catch(e){row.objects.push({kind,verdict:'FAIL_OBJECT_CONTROLS',reason:safeError(e)});}
      }
      await independent.close();independent=null;
      check(!rateLimited,'LOCAL_GUIDE_RATE_LIMIT_STOP');
      const buttons=frame.locator('[data-b4-open]');
      await visible(buttons.first(),'LOCAL_GUIDE_NO_VISIBLE_ORDER');
      const candidates=await buttons.evaluateAll(nodes=>nodes.map((b,index)=>{
       const cells=b.closest('tr')?.querySelectorAll('td');
       return {index,reference:b.innerText.trim(),market:cells?.[1]?.innerText.trim(),status:cells?.[2]?.querySelector('[title]')?.title||''};
      }).filter(c=>/^[A-Za-z0-9_-]{1,80}$/.test(c.reference)));
      const rank={available:8,in_transit:7,shipped:6,preparation:5,ordered:4,confirmed:3,collected:2,pending:1};
      const eligible=candidates.filter(c=>c.market===market).sort((a,b)=>(rank[b.status]||0)-(rank[a.status]||0)||a.index-b.index);
      check(eligible.length,'LOCAL_GUIDE_NO_VISIBLE_ORDER');
      // Bounded real projections, never fabricate a dossier or select by reference prefix.
      let chosen=null;
      for(const candidate of eligible.slice(0,3)){
       const response=await ctx.request.get('/api/admin/entities/orders/'+encodeURIComponent(candidate.reference),{maxRedirects:0});
       if(response.status()===429){rateLimited=true;rateLimitPath??='/api/admin/entities/orders/:ref';throw Error('LOCAL_GUIDE_RATE_LIMIT_STOP');}
       check(response.ok(),'LOCAL_GUIDE_ORDER_CANDIDATE_HTTP');
       const data=await response.json();check(data.order?.reference===candidate.reference&&data.order.market?.code===market,'LOCAL_GUIDE_LINK_CONTEXT_DRIFT');
       const hasPo=Array.isArray(data.purchasing?.purchase_orders)&&data.purchasing.purchase_orders.length>0;
       const score=(rank[candidate.status]||0)+(hasPo?10:0);
       if(!chosen||score>chosen.score)chosen={...candidate,score,hasPo};
       if(hasPo&&rank[candidate.status]>=5)break;
      }
      check(chosen,'LOCAL_GUIDE_NO_VISIBLE_ORDER');
      const orderButton=buttons.nth(chosen.index),reference=chosen.reference;
      row.selection={reference,status:chosen.status,hasPo:chosen.hasPo,candidates:eligible.length};
      check(/^[A-Za-z0-9_-]{1,80}$/.test(reference),'LOCAL_GUIDE_REFERENCE_INVALID');
      await orderButton.click();
      const entry=frame.getByRole('link',{name:/Ouvrir la recette guidée/});await visible(entry,'LOCAL_GUIDE_ORDER_ENTRY_MISSING');
      const href=await entry.getAttribute('href'),target=new URL(href,BASE);
      check(target.searchParams.get('observe')===reference&&target.searchParams.get('market')===market,'LOCAL_GUIDE_LINK_CONTEXT_DRIFT');
      const popup=ctx.waitForEvent('page');await entry.click();guide=await popup;
      await visible(guide.locator('.km-recipe-guide').filter({has:guide.locator('#observe-step')}),'LOCAL_GUIDE_PAGE_MISSING');
      check(new URL(guide.url()).searchParams.get('observe')===reference,'LOCAL_GUIDE_POPUP_CONTEXT_DRIFT');
      const initial=(await db.query('SELECT status,payment_status,updated_at FROM orders WHERE reference=$1',[reference])).rows;check(initial.length===1,'LOCAL_GUIDE_PG_REFERENCE_MISSING');
      const stepSelect=guide.locator('#observe-step'),before=guide.locator('[data-observe-before]'),refresh=guide.locator('[data-observe-refresh]'),verdict=guide.locator('#observe-verdict'),record=guide.locator('[data-observe-record]');
      for(const [i,step] of steps.entries()){
       check(!rateLimited,'LOCAL_GUIDE_RATE_LIMIT_STOP');
       if(i>0){await enabled(guide.locator('[data-observe-next]'),'LOCAL_GUIDE_NEXT_DISABLED');await guide.locator('[data-observe-next]').click();}
       check(await stepSelect.inputValue()===step,'LOCAL_GUIDE_STEP_DRIFT');
       await visible(guide.locator('.km-recipe-mission').getByText('Votre mission',{exact:true}),'LOCAL_GUIDE_MISSION_MISSING');
       await visible(guide.locator('.km-recipe-mission').getByText('Résultat attendu',{exact:true}),'LOCAL_GUIDE_EXPECTED_MISSING');
       const readsBefore=reads.filter(p=>p==='/api/admin/entities/orders/'+reference).length;
       if(!(await before.isEnabled())){await refresh.click();await guide.waitForFunction(()=>{const b=document.querySelector('[data-observe-before]');return !!b&&!b.disabled;});}
       await enabled(before,'LOCAL_GUIDE_BASELINE_DISABLED');await before.click();
       check(await stepSelect.isDisabled()&&await guide.locator('[data-observe-next]').isDisabled(),'LOCAL_GUIDE_BASELINE_NOT_LOCKED');
       check(await verdict.isDisabled(),'LOCAL_GUIDE_VERDICT_EARLY');
       const links=await guide.locator('.km-recipe-action a[href]').evaluateAll(nodes=>nodes.map(a=>({label:a.textContent.trim(),href:a.getAttribute('href')})));
       for(const link of links){
        try{
        const u=new URL(link.href,BASE);check(u.origin===BASE,'LOCAL_GUIDE_EXTERNAL_LINK');
        const purchase=u.pathname==='/admin/workspaces/purchasing';
        if(!purchase&&!/\/dashboards\/v43\/(hub|shipping|relay)\/index\.html$/.test(u.pathname))continue;
        if(purchase)check(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(u.searchParams.get('po')||''),'LOCAL_GUIDE_PO_LINK_INVALID');
        else check(u.searchParams.get('market')===market&&u.searchParams.get('order')===reference,'LOCAL_GUIDE_POST_LINK_SCOPE');
        check(!rateLimited,'LOCAL_GUIDE_RATE_LIMIT_STOP');
        const linkLocator=guide.locator('.km-recipe-action a[href]').filter({hasText:link.label}).first();
        const opened=ctx.waitForEvent('page');await linkLocator.click();const post=await opened;
        try{
         await post.waitForURL(target=>target.origin===BASE&&target.pathname===u.pathname&&target.search===u.search,{timeout:15000});
         await post.waitForLoadState('domcontentloaded');
         check(new URL(post.url()).pathname===u.pathname&&new URL(post.url()).search===u.search,'LOCAL_GUIDE_POST_NAVIGATION_DRIFT');
         await post.waitForFunction(()=>{const root=document.querySelector('main,#app')||document.body;const text=root?.innerText.trim()||'';return text.length>0&&!/^(Chargement…|Périmètre en attente\.|Lecture serveur…)$/.test(text);},null,{timeout:15000});
         if(purchase){
          await visible(post.locator('[data-purchasing-po="'+u.searchParams.get('po')+'"]'),'LOCAL_GUIDE_PO_EXACT_POST_MISSING');
         }else if(u.pathname.includes('/shipping/')){
          await post.locator('[data-carrier-box="'+u.searchParams.get('box')+'"]') .waitFor({state:'attached',timeout:15000}).catch(()=>{throw Error('LOCAL_GUIDE_SHIPPING_EXACT_BOX_MISSING');});
         }else{
          const context=u.searchParams.get('recette')+' · '+market+' · '+reference+(u.searchParams.get('box')?' · '+u.searchParams.get('box'):'');
          await visible(post.getByRole('status').filter({hasText:context}),'LOCAL_GUIDE_POST_CONTEXT_MISSING');
         }
         const postText=await post.locator('main,body').first().innerText();
         check(!/^(Accès (refusé|indisponible)|Lecture (impossible|indisponible)|Session indisponible)/i.test(postText.trim()),'LOCAL_GUIDE_POST_NOT_ACCESSIBLE');
         row.links.push({step,post:purchase?'purchase':u.pathname.split('/')[3],context:'exact',navigation:'CHROMIUM_OPENED',business_gesture:'NOT_PLAYED'});
        }finally{await post.close();}
        }catch(e){row.gaps.push({step,reason:safeError(e),verdict:'FAIL_LINK_NAVIGATION'});}
        if(rateLimited)throw Error('LOCAL_GUIDE_RATE_LIMIT_STOP');
       }
       if(step==='G07'&&!links.some(l=>/\/hub\/index\.html/.test(l.href)))row.gaps.push({step,post:'hub',reason:'NO_OPEN_EXACT_HUB_SHIPMENT_PROJECTED'});
       if(step==='G07'&&!links.some(l=>/\/shipping\/index\.html/.test(l.href)))row.gaps.push({step,post:'shipping',reason:'NO_EXACT_SHIPPING_TARGET_PROJECTED'});
       if(i>=1&&i<=9&&!links.some(l=>/\/(hub|shipping|relay)\/index\.html/.test(l.href)||new URL(l.href,BASE).pathname==='/admin/workspaces/purchasing'))row.gaps.push({step,reason:'EXACT_POST_LINK_NOT_AVAILABLE_FOR_THIS_ACTOR_OR_ORDER'});
       await refresh.click();await guide.waitForFunction(()=>!!document.querySelector('#observe-verdict')&&!document.querySelector('#observe-verdict').disabled);
       await visible(guide.getByRole('heading',{name:'Comparaison avant / après'}),'LOCAL_GUIDE_DELTA_MISSING');
       check(reads.filter(p=>p==='/api/admin/entities/orders/'+reference).length>readsBefore,'LOCAL_GUIDE_NO_REAL_ORDER_GET');
       await visual(guide,row,dir,step+'-comparaison',{capture:[0,4,9,11].includes(i)});
       if(i===4){const proof=guide.locator('.km-recipe-proof');if(await proof.count()){await proof.locator('summary').click();await visual(guide,row,dir,'G05-preuves');await proof.locator('summary').click();}}
       await verdict.selectOption('inconclusive');await enabled(record,'LOCAL_GUIDE_RECORD_DISABLED');await record.click();
       await visible(guide.getByText((i+1)+' / 12 étapes constatées',{exact:true}),'LOCAL_GUIDE_PROGRESS_DRIFT');
       row.steps.push({step,verdict:'PASS_GUIDE_CONTROLS',business_gesture:'NOT_PLAYED'});
      }
      await guide.locator('#observe-step').selectOption('G01');await refresh.click();await guide.waitForFunction(()=>{const b=document.querySelector('[data-observe-before]');return !!b&&!b.disabled;});
      await visible(guide.getByText(/Fil de recette · 12 constat/),'LOCAL_GUIDE_TRACE_MISSING');
      const exportButton=guide.locator('[data-observe-export]');
      await enabled(exportButton,'LOCAL_GUIDE_EXPORT_MISSING');
      const downloaded=guide.waitForEvent('download');await exportButton.click();const file=await downloaded;
      const exported=JSON.parse(fs.readFileSync(await file.path(),'utf8'));
      check(exported.format==='komerce-recipe-human-v1'&&exported.certification==='NOT_PROVEN'&&exported.market===market&&exported.order_reference===reference,'LOCAL_GUIDE_EXPORT_CONTEXT');
      check(exported.stages?.length===12&&exported.stages.every(r=>steps.includes(r.step)&&r.verdict==='Observation à compléter')&&exported.observations?.length===12,'LOCAL_GUIDE_EXPORT_VERDICT');
      check(exported.observations.every(r=>Object.keys(r).every(k=>['step','verdict','after'].includes(k))),'LOCAL_GUIDE_EXPORT_DATA_SCOPE');
      row.export='PASS_HUMAN_ONLY';await file.delete();
      const upload={name:'recette.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(exported))};
      const resumed=await ctx.newPage();
      try{
       await resumed.goto(guide.url());
       const input=resumed.locator('[data-observe-import]');await visible(input,'LOCAL_GUIDE_IMPORT_MISSING');
       await input.setInputFiles(upload);
       await visible(resumed.getByText('12 / 12 étapes constatées',{exact:true}),'LOCAL_GUIDE_IMPORT_PROGRESS');
       await visible(resumed.getByText(/Bilan importé : constats déclaratifs/),'LOCAL_GUIDE_IMPORT_DISCLOSURE');
       check(!await resumed.locator('[data-observe-reset]').count()&&await resumed.locator('#observe-verdict').isDisabled(),'LOCAL_GUIDE_IMPORT_BASELINE_NOT_FRESH');
       if(!await resumed.locator('[data-observe-before]').isEnabled())await resumed.locator('[data-observe-refresh]').click();
       await resumed.waitForFunction(()=>{const b=document.querySelector('[data-observe-before]');return !!b&&!b.disabled;},null,{timeout:15000});
       await visual(resumed,row,dir,'reprise');
       row.resume='PASS_DECLARED_ONLY';
      }finally{await resumed.close();}
      const consolidated=await ctx.newPage();
      try{
       await consolidated.goto('/dashboards/v43/orders/index.html?market_bilan=1&market='+market);
       const input=consolidated.locator('[data-market-report-files]');await visible(input,'LOCAL_GUIDE_MARKET_REPORT_MISSING');
       await input.setInputFiles(upload);
       await visible(consolidated.getByRole('heading',{name:'1 commande(s) · 12 étapes documentaires'}),'LOCAL_GUIDE_MARKET_REPORT_COUNT');
       await consolidated.locator('.km-recipe-market-order summary').click();await visible(consolidated.getByRole('link',{name:/Reprendre cette commande/}),'LOCAL_GUIDE_MARKET_REPORT_LINK');
       await visual(consolidated,row,dir,'bilan');
       await consolidated.locator('[data-market-report-files]').setInputFiles([upload,{...upload,name:'doublon.json'}]);
       await visible(consolidated.getByText(/Import refusé :/),'LOCAL_GUIDE_MARKET_DUPLICATE');
       check(!await consolidated.locator('.km-recipe-market-order').count(),'LOCAL_GUIDE_MARKET_STALE_REPORT');
       row.marketReport='PASS_SCOPE_AND_DUPLICATE';
      }finally{await consolidated.close();}
      const after=(await db.query('SELECT status,payment_status,updated_at FROM orders WHERE reference=$1',[reference])).rows;
      check(JSON.stringify(initial)===JSON.stringify(after),'LOCAL_GUIDE_PG_ORDER_CHANGED');
      const foreign=MARKETS.find(m=>!allowed.includes(m));
      if(actor.role==='market_operator'&&foreign){const denied=await ctx.newPage();try{await denied.goto('/dashboards/v43/orders/index.html?observe='+encodeURIComponent(reference)+'&market='+foreign);await visible(denied.getByText('Observation non autorisée.',{exact:true}),'LOCAL_GUIDE_CROSS_MARKET_NOT_DENIED');row.crossMarket='PASS_REFUS';}finally{await denied.close();}}
      else row.crossMarket='NOT_APPLICABLE_ALL_SCOPES';
      check(blocked.length===start.blocked&&errors.length===start.errors&&bad.length===start.bad,'LOCAL_GUIDE_HTTP_OR_BROWSER_ERROR');
      row.verdict='PASS_GUIDE_CONTROLS';covered.add(market);
     }catch(e){row.verdict='FAIL_OR_NOT_PROVEN';row.reason=safeError(e);}
     finally{if(guide)await guide.close();if(independent)await independent.close();row.blockedWrites=blocked.slice(start.blocked);row.apiErrors=bad.slice(start.bad);row.pageErrors=errors.length-start.errors;console.log('['+row.verdict+'] '+actor.role+' '+market+' '+row.steps.length+'/12');save();}
    }
   }catch(e){report.gaps.push({actor:actor.role+'-'+(index+1),reason:safeError(e)});}
   finally{await ctx.close();}
   if(rateLimited){report.gaps.push({reason:'STAGING_RATE_LIMIT_STOP',path:rateLimitPath});break;}
  }
  if(!covered.has(selectedMarket))report.gaps.push({role:selectedRole,market:selectedMarket,reason:'LOCAL_GUIDE_MARKET_NOT_COVERED'});
  await attest();
  report.controlsVerdict=covered.has(selectedMarket)&&!report.gaps.length&&report.rows.every(r=>r.verdict==='PASS_GUIDE_CONTROLS')?'PASS_GUIDE_CONTROLS':'FAIL_OR_NOT_PROVEN';
  report.linkVerdict=report.rows.some(r=>r.gaps.some(g=>g.verdict==='FAIL_LINK_NAVIGATION'))?'FAIL_LINK_NAVIGATION':steps.slice(1,10).every(step=>report.rows.some(r=>r.verdict==='PASS_GUIDE_CONTROLS'&&r.links.some(l=>l.step===step)))&&['hub','shipping'].every(post=>report.rows.some(r=>r.verdict==='PASS_GUIDE_CONTROLS'&&r.links.some(l=>l.step==='G07'&&l.post===post)))?'PASS_LINK_NAVIGATION':'NOT_PROVEN';
  report.objectVerdict=report.rows.some(r=>r.objects.some(o=>o.verdict==='FAIL_OBJECT_CONTROLS'))?'FAIL_OBJECT_CONTROLS':['settlement','deposit','unsold'].every(kind=>report.rows.some(r=>r.verdict==='PASS_GUIDE_CONTROLS'&&r.objects.some(o=>o.kind===kind&&o.verdict==='PASS_OBJECT_CONTROLS')))?'PASS_OBJECT_CONTROLS':'NOT_PROVEN';
  report.verdict=report.controlsVerdict==='PASS_GUIDE_CONTROLS'&&report.linkVerdict!=='FAIL_LINK_NAVIGATION'&&report.objectVerdict!=='FAIL_OBJECT_CONTROLS'?'PASS_SCOPED_CONTROLS':'FAIL_OR_NOT_PROVEN';
 }finally{if(browser)await browser.close();await db.end().catch(()=>{});save();}
 return {mode:report.mode,scope:report.scope,verdict:report.verdict,controlsVerdict:report.controlsVerdict,linkVerdict:report.linkVerdict,objectVerdict:report.objectVerdict,sha:identity.sha,report:path.join(dir,'report.json'),rows:report.rows.map(r=>({role:r.role,market:r.market,verdict:r.verdict,selection:r.selection,steps:r.steps.length,links:r.links.length,openedPosts:r.links.map(l=>({step:l.step,post:l.post})),objects:r.objects,export:r.export,resume:r.resume,marketReport:r.marketReport,visualChecks:r.visual?.length||0,gaps:r.gaps.length,details:r.gaps,reason:r.reason})),gaps:report.gaps};
}
if(require.main===module)run().then(result=>{console.log(JSON.stringify(result));if(result.verdict!=='PASS_SCOPED_CONTROLS')process.exitCode=1;}).catch(()=>{console.error('STAGING_GUIDE_REFUSED_OR_FAILED');process.exitCode=1;});
module.exports={run,geometry};
