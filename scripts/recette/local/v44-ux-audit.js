/** @komerce-arch-lite
 * @role v44-local-readonly-ux-audit
 * @domain recette
 * @layer test
 * @owner backend-core
 * @purpose Real isolated local V44 navigation census, without business writes.
 * @impact-areas recette, dashboard
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createRequire}=require('node:module');
const BASE='http://127.0.0.1:3917';
const roles=['admin','agent_hub','agent_transitaire','agent_relais','sourcing','finance','market_operator','support'];
const markets=['KM','CM','CG'];
const {compose,chainFor,mockMenu}=require('../../../public/dashboards/v44/bridge/post-navigation');
const sizes=[{width:1440,height:900},{width:900,height:1000},{width:390,height:844}];
const groups=[
 ['Pilotage',[['pilot','Pilotage'],['commerce','Commerce']]],
 ['Opérations',[['action','Alertes & exceptions'],['ops','Supervision des opérations'],['hub','Hub'],['shipping','Expéditions & douane'],['relay','Comptoir Relais']]],
 ['Offre',[['sourcing','Sourcing & import'],['catalog','Catalogue'],['stock','Stock local & invendus']]],
 ['Dossiers',[['orders','Commandes'],['clients','Clients']]],
 ['Gestion',[['eco','Prix & économie'],['cash','Finance & comptabilité'],['markets','Marchés & responsables']]],
 ['Administration',[['users','Utilisateurs'],['settings','Paramètres'],['providers','Certifications'],['docs','Documentation']]]
];
const check=(x,c)=>{if(!x)throw Error(c);};
const safe=s=>String(s||'').replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,80);
const redact=u=>u.pathname.replace(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/ig,':id');
function geometry(){
 const visible=n=>{if(!n.getClientRects().length||getComputedStyle(n).visibility!=="visible"||getComputedStyle(n).display==="none")return false;for(let d=n.closest("details:not([open])");d;d=d.parentElement?.closest("details:not([open])")){if(d!==n&&!d.querySelector(":scope > summary")?.contains(n))return false;}return true;};
 const root=document.documentElement;
 const main=[...document.querySelectorAll('main,#integrated-stage,#app')].find(visible)||document.body;
 const view=root.clientWidth;
 const scrolling=[...main.querySelectorAll('div,section,main')].filter(n=>visible(n)&&/^(auto|scroll)$/.test(getComputedStyle(n).overflowY)&&n.scrollHeight>n.clientHeight+10&&n.clientHeight>100);
 const controls=[...main.querySelectorAll('button:not([disabled]),a[href],input:not([type=hidden]),select,textarea')].filter(visible);
 const intendedHorizontal=n=>{const scroller=n.closest('[data-v44-hub-workbench],.ops52-flow,.v44-transport-metrics,.v44-post-stage-strip,[data-v44-value-chain] ol,[data-v44-sourcing-layout] .sl-flow,[data-v44-sourcing-layout] .sl-metrics');if(!scroller)return false;const r=scroller.getBoundingClientRect();return /^(auto|scroll)$/.test(getComputedStyle(scroller).overflowX)&&scroller.scrollWidth>scroller.clientWidth+4&&r.left>=-4&&r.right<=view+4;};
 return {hostFrames:main.id==="main"&&!main.textContent.trim()?[...main.querySelectorAll("iframe")].filter(visible).length:0,width:view,scrollWidth:root.scrollWidth,overflow:root.scrollWidth>view+4,nestedScroll:scrolling.filter(n=>scrolling.some(p=>p!==n&&p.contains(n))).length,outsideControls:controls.filter(n=>{const r=n.getBoundingClientRect();return (r.right>view+4||r.left< -4)&&!intendedHorizontal(n);}).length,tables:[...main.querySelectorAll('table')].filter(visible).length,controls:controls.length,
 ready:main.textContent.trim().length>0&&!/^(Lecture serveur…|Périmètre en attente\.|Chargement…)$/.test(main.textContent.trim()),
 unavailable:!!main.querySelector('[data-v43-denied],[data-v43-read-error]')||/^(Accès refusé ou lecture indisponible\.|Lecture impossible ou accès refusé\.|Session indisponible\.)$/.test(main.textContent.trim())};
}
async function run({env,identity,attest}){
 check(identity?.target_confirmed&&identity.environment==='LOCAL_TEST_ONLY','LOCAL_AUDIT_TARGET_REQUIRED');
 const req=createRequire(path.join(env.KOMERCE_RECIPE_RUNTIME,'package.json'));
 const {chromium}=req('playwright'),{Client}=req('pg');
 const visible=env.KOMERCE_AUDIT_VISIBLE==='1';
 const mockOnly=env.KOMERCE_AUDIT_MOCK_ONLY==='1';
 const hubOnly=env.KOMERCE_AUDIT_HUB_ONLY==='1';
 const kmDesktop=env.KOMERCE_AUDIT_KM_DESKTOP==='1';
 const linkCensus=kmDesktop||env.KOMERCE_AUDIT_LINK_CENSUS==='1';
 check(Number(mockOnly)+Number(hubOnly)+Number(linkCensus)<=1,'LOCAL_AUDIT_SCOPE_INVALID');
 const slowMo=visible?Number(env.KOMERCE_AUDIT_SLOW_MO||350):0;
 const screenPause=visible?Number(env.KOMERCE_AUDIT_SCREEN_PAUSE||1800):600;
 check(Number.isInteger(slowMo)&&slowMo>=0&&slowMo<=2000&&Number.isInteger(screenPause)&&screenPause>=600&&screenPause<=15000,'LOCAL_AUDIT_VISUAL_OPTIONS_INVALID');
 const vault=JSON.parse(env.KOMERCE_RECIPE_MARKET_VAULT||'{}');
 const db=new Client({host:'127.0.0.1',port:5433,database:'komerce_m06_test',user:'postgres',password:env.KOMERCE_RECIPE_PG_PASSWORD,ssl:false,options:'-c default_transaction_read_only=on',statement_timeout:8000});
 const dir=fs.mkdtempSync(path.join(env.KOMERCE_RECIPE_CACHE,'v44-ux-'+identity.sha.slice(0,9)+'-'));
 const report={mode:'LOCAL_V44_UX_AUDIT',sha:identity.sha,fingerprint:identity.db_fingerprint,business_writes:0,browser:{visible,slowMo,screenPause},scope:kmDesktop?'KM_DESKTOP_LINK_CENSUS_READONLY':linkCensus?'LINK_CENSUS_READONLY':hubOnly?'HUB_AND_SUPERVISION_READONLY_ONLY':mockOnly?'MOCK_PRIMARY_MENU':'FULL_CENSUS',verdict:'NOT_PROVEN',rows:[],gaps:[],roleCoverage:{},limits:['Read-only navigation and geometry; no business gesture certification.','External media blocked by isolation.','Subtabs, contextual details, negative authorization and independent SQL equality need explicit cases.',...(hubOnly?['Direction: native authorized page entry validates presentation independently; sidebar navigation is not certified by this targeted run.']:[])]};
 const save=()=>fs.writeFileSync(path.join(dir,'report.json'),JSON.stringify(report,null,2)+'\n');
 let browser;
 try{
  await attest();await db.connect();
  const {rows:accounts}=await db.query("SELECT DISTINCT u.id,u.email,u.role FROM users u WHERE u.email=ANY($1::text[]) AND (u.email='admin@komerce.km' AND u.role='admin' OR EXISTS(SELECT 1 FROM e2e_test_accounts t WHERE t.user_id=u.id)) ORDER BY u.role,u.email",[Object.keys(vault)]);
  // Select KM identities before browser login. The session endpoint re-proves
  // the effective scope below. Central actors remain central (no grant changes).
  let scopedAccounts=accounts;
  if(kmDesktop){
   const {rows:eligible}=await db.query(`SELECT u.id FROM users u WHERE u.id=ANY($1::uuid[]) AND
    (u.role IN ('admin','agent_hub') OR
     (u.role='agent_relais' AND EXISTS (SELECT 1 FROM relais r JOIN markets m ON m.id=r.market_id WHERE r.id=u.relais_id AND r.is_active AND m.code='KM')) OR
     (u.role='market_operator' AND EXISTS (SELECT 1 FROM assignment_memberships am JOIN market_operating_assignments a ON a.id=am.assignment_id JOIN markets m ON m.id=a.market_id WHERE am.user_id=u.id AND am.status='ACTIVE' AND a.status='ACTIVE' AND m.code='KM')))`,[accounts.map(a=>a.id)]);
   const ids=new Set(eligible.map(a=>a.id));scopedAccounts=accounts.filter(a=>ids.has(a.id));
  }
  const browserEnv=Object.fromEntries(Object.entries(env).filter(([k])=>/^(SystemRoot|WINDIR|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|PATH|COMSPEC|PATHEXT|SystemDrive|USERNAME|HOMEDRIVE|HOMEPATH|ProgramData)$/i.test(k)));
  browser=await chromium.launch({executablePath:env.KOMERCE_RECIPE_CHROME,headless:!visible,slowMo,env:browserEnv,args:['--no-proxy-server','--disable-background-networking']});
  for(const role of (kmDesktop?['admin','agent_hub','agent_relais','market_operator']:hubOnly?['agent_hub','admin']:roles)){
   const actors=(hubOnly&&role==='admin'||kmDesktop)?scopedAccounts.filter(a=>a.role===role).slice(0,1):scopedAccounts.filter(a=>a.role===role);report.roleCoverage[role]=[];
   if(!actors.length){report.gaps.push({role,reason:'TEST_ACCOUNT_MISSING'});continue;}
   for(const [index,actor] of actors.entries()){
    const tag=role+'-'+(index+1),ctx=await browser.newContext({baseURL:BASE,serviceWorkers:'block',viewport:sizes[0],locale:'fr-FR'});
    let login=true,blocked=[],errors=[],http=[],external=0,page,phase='route-guard';
    try{
     await ctx.route('**/*',async route=>{
      const r=route.request(),u=new URL(r.url());
      if(u.origin!==BASE){external++;return route.abort();}
      // Same exclusion as the staging audit: this legacy GET is not read-only.
      if(u.pathname==='/api/admin/economic/executive'){
       blocked.push({method:r.method(),path:redact(u),reason:'LEGACY_GET_WRITER_BLOCKED'});return route.abort();
      }
      if(['GET','HEAD','OPTIONS'].includes(r.method()))return route.continue();
      let b;try{b=r.postDataJSON()}catch{}
      if(login&&r.method()==='POST'&&u.pathname==='/api/auth/login'&&b?.email===actor.email&&b.password===vault[actor.email].password){login=false;return route.continue();}
      blocked.push({method:r.method(),path:redact(u)});return route.abort();
     });
     // Track every document, including contextual popups.
     ctx.on('page',p=>{p.setDefaultTimeout(12000);p.on('pageerror',()=>errors.push('PAGE_ERROR'));});
     ctx.on('response',r=>{const u=new URL(r.url());if(u.origin===BASE&&r.status()>=400&&u.pathname.startsWith('/api/'))http.push({path:redact(u),status:r.status()});});
     phase='create-page';page=await ctx.newPage();
     const home=role==='agent_hub'?'hub':role==='agent_relais'?'relay':'pilot';
     const entryPath=kmDesktop?'/admin#page='+home+'&market=KM':'/admin';
     phase='login-page';await page.goto('/login.html?next='+encodeURIComponent(entryPath));
     await page.locator('#email').fill(actor.email);await page.locator('#password').fill(vault[actor.email].password);
     phase='login-submit';const pending=page.waitForResponse(r=>r.url()===BASE+'/api/auth/login'&&r.request().method()==='POST');
     await page.locator('#btn-submit').click();check((await pending).status()===200&&!login,'LOCAL_AUDIT_LOGIN_FAILED');
     phase='login-redirect';await page.waitForURL(u=>u.origin===BASE&&u.pathname!=='/login.html');
     phase='session-identity';const meResponse=await ctx.request.get('/api/auth/me',{maxRedirects:0});check(meResponse.ok(),'LOCAL_AUDIT_IDENTITY_FAILED');const me=await meResponse.json(),user=me.user||me;
     check(user.id===actor.id&&user.role===role,'LOCAL_AUDIT_ACTOR_DRIFT');
     phase='session-capabilities';const capsResponse=await ctx.request.get('/api/market-delegation/session/capabilities',{maxRedirects:0});check(capsResponse.ok(),'LOCAL_AUDIT_CAPS_FAILED');const caps=await capsResponse.json();
     check(caps.role===role&&Array.isArray(caps.destinations),'LOCAL_AUDIT_CAPS_DRIFT');
      if(kmDesktop){
       check(role==='agent_relais'?caps.relay?.market_code==='KM':(caps.markets||[]).some(m=>m.market_code==='KM'),'LOCAL_AUDIT_KM_SCOPE_MISSING');
       check(caps.destinations.includes(home),'LOCAL_AUDIT_KM_HOME_MISSING');
      }
      phase='admin-navigation';const response=await page.reload();check(response?.headers()['x-admin-generation']==='v44-r0','LOCAL_AUDIT_NOT_V44');
     // Native access is inside a closed details element. DOM attachment is not accessibility visibility.
     const domainNav=page.locator('[data-v44-authorized-access] [aria-label="Domaines"]');
     // Wait for the authenticated shell to finish, not the frozen preview.
     phase='authenticated-shell';await page.locator('#v44-r0-curtain').waitFor({state:'detached'});
     phase='menu-attached';await page.locator('[data-v44-mock-menu]').waitFor({state:'attached'});
     const sidebar=page.locator('[data-v44-post-sidebar]');
     phase='sidebar-visible';await sidebar.waitFor({state:'visible'});
     const placement=await sidebar.evaluate(n=>({position:getComputedStyle(n).position,left:n.getBoundingClientRect().left,width:n.getBoundingClientRect().width}));
     check(placement.position==='fixed'&&placement.left===0&&placement.width>=140&&placement.width<=200,'LOCAL_AUDIT_MOCK_SIDEBAR_MISMATCH');
     const allowed=[...new Set([...(caps.markets||[]).map(m=>m.market_code),...(role==='agent_relais'&&caps.relay?.market_code?[caps.relay.market_code]:[])])];
     report.roleCoverage[role].push({actor:tag,markets:allowed,destinations:caps.destinations});
     if(linkCensus){phase='link-census';await require('./v44-link-census').runActor({page,tag,role,report,dir,sizes:kmDesktop?[sizes[0]]:sizes,screenPause,save,blocked,errors,http,market:kmDesktop?'KM':null,entryPath});continue;}
     if(hubOnly){
      phase='hub-readonly';
      const row={actor:tag,role,key:'hub',market:null,verdict:'NOT_PROVEN',views:[]};report.rows.push(row);
      const model=compose(role,caps.destinations);
      let step='hub-navigation';
      // Test presentation independently using the shell's native, authorized
      // page entry. Sidebar navigation of direction remains a separate proof.
      const navigate=async key=>{
       check(caps.destinations.includes(key),'LOCAL_AUDIT_HUB_NOT_AUTHORIZED');
       if(key==="hub"){const group=sidebar.locator("[data-v44-direction-group=logistics]");if(!await group.isVisible())await page.locator("[data-v44-domain=logistics]").click();await group.locator("[data-km-click=\"changePage('hub')\"]").click();}else if(key==="ops"){await sidebar.locator("[data-v44-mock-entry=chain]").click();}else throw Error("LOCAL_AUDIT_UNKNOWN_DESTINATION");
       await page.locator('#v44-r0-curtain').waitFor({state:'detached'});
       await sidebar.waitFor({state:'visible'});
      };
      try{
       const group=model?.groups.find(g=>g.keys.includes('hub'));
       check(group,'LOCAL_AUDIT_HUB_NOT_AUTHORIZED');
       if(role==='agent_hub'){
        await sidebar.locator('[data-v44-mock-entry="post"]').click();
       }else await navigate('hub');
       step='hub-frame';
       let frame;
       for(let i=0;i<100&&!frame;i++){
        for(const candidate of page.frames().slice(1)){
         try{if(await (await candidate.frameElement()).isVisible()&&await candidate.locator('#app .board > .lane').count()>=6){frame=candidate;break;}}catch{}
        }
        if(!frame)await page.waitForTimeout(100);
       }
       check(frame,'LOCAL_AUDIT_HUB_BOARD_MISSING');
       await frame.locator('#app .board > .lane').first().waitFor({state:'visible'});
       const titles=['Commandes clients','Achats','Réception Hub','Emballage','Expédition','Réception Relais'];
       const lanes=()=>frame.locator('#app .board > .lane').evaluateAll(nodes=>nodes.filter(n=>!n.hidden&&n.getClientRects().length).map(n=>{
        const h=n.querySelector(':scope > h3'),r=n.getBoundingClientRect();
        return {title:[...h.childNodes].filter(t=>t.nodeType===3).map(t=>t.textContent).join('').trim(),count:h.querySelector('.count,.v36-count')?.textContent.trim(),top:r.top,left:r.left};
       }));
       const snapshot=async(label,checkBoard=false)=>{
        await page.waitForTimeout(screenPause);
        const data=checkBoard?await lanes():[];
        const file=tag+'-hub-'+label+'.png';await page.screenshot({path:path.join(dir,file),animations:'disabled',timeout:15000});
        row.views.push({width:1440,capture:file,label,lanes:data});
        if(checkBoard){
         check(JSON.stringify(data.map(l=>l.title))===JSON.stringify(titles),'LOCAL_AUDIT_HUB_LANES_DRIFT');
         check(data.every(l=>/^\d+$/.test(l.count||'')),'LOCAL_AUDIT_HUB_COUNT_MISSING');
         check(data.every((l,i)=>Math.abs(l.top-data[0].top)<4&&(!i||l.left>data[i-1].left)),'LOCAL_AUDIT_HUB_NOT_HORIZONTAL');
        }
       };
       step='overview';
       if(role==='agent_hub')await frame.waitForFunction(()=>document.querySelector('#app')?.dataset.v44MockView==='work');
       await snapshot('overview',true);
       if(role==='agent_hub'){
        const app=frame.locator('#app');
        check(await app.getAttribute('data-v44-mock-view')==='work','LOCAL_AUDIT_HUB_DEFAULT_VIEW_DRIFT');
        const shortcuts=await app.locator('[data-v44-hub-lane-shortcuts] button strong').allTextContents();
        check(JSON.stringify(shortcuts.map(s=>s.trim()))===JSON.stringify((await lanes()).map(l=>l.count)),'LOCAL_AUDIT_HUB_SHORTCUT_COUNTS_DRIFT');
        step='single-navigation';
        const duplicate=await sidebar.locator('[data-v44-authorized-access] button').evaluateAll(nodes=>nodes.some(n=>n.dataset.kmClick==="changePage('hub')"));
        check(!duplicate,'LOCAL_AUDIT_HUB_DUPLICATE_DESTINATION');
        check(await app.locator('[data-v44-hub-native-navigation]').isHidden(),'LOCAL_AUDIT_HUB_DUPLICATE_NATIVE_MENU');
        step='metric-filter';await app.locator('[data-v44-hub-lane-shortcuts] button').filter({hasText:'Achats'}).click();
        check(JSON.stringify((await lanes()).map(l=>l.title))===JSON.stringify(['Achats']),'LOCAL_AUDIT_HUB_FILTER_DRIFT');
        await sidebar.locator('[data-v44-mock-entry="post"]').click();
        await frame.waitForFunction(()=>document.querySelector('#app')?.dataset.v44HubFilter==='');
        await snapshot('filter-reset',true);
        step='operations';await app.locator('[data-hub-post-view="operations"]').click();
        await frame.waitForFunction(()=>document.querySelector('#app')?.dataset.v44MockView==='operations');
        check(JSON.stringify((await lanes()).map(l=>l.title))===JSON.stringify(titles.slice(0,5)),'LOCAL_AUDIT_HUB_OPERATIONS_DRIFT');
        await snapshot('operations');
        step='follow';await app.locator('[data-hub-post-view="follow"]').click();
        check(JSON.stringify((await lanes()).map(l=>l.title))===JSON.stringify(titles.slice(5)),'LOCAL_AUDIT_HUB_FOLLOW_DRIFT');
        await snapshot('follow');
        // The frozen V44 has a native period selector, not V43 review tabs.
        step='period-future';await app.locator('[data-hub-post-view="work"]').click();
        await app.locator('#v44HubPeriod').selectOption('future');
        await app.locator('.board > .lane h3').filter({hasText:'Réceptions attendues'}).waitFor({state:'visible'});
        check(JSON.stringify((await lanes()).map(l=>l.title))===JSON.stringify(['Réceptions attendues']),'LOCAL_AUDIT_HUB_FUTURE_DRIFT');
        await snapshot('future');
        step='period-today';await app.locator('#v44HubPeriod').selectOption('today');
        await app.locator('.board > .lane').nth(5).waitFor({state:'visible'});
        step='return';await sidebar.locator('[data-v44-mock-entry="post"]').click();
        await frame.waitForFunction(()=>document.querySelector('#app')?.dataset.v44MockView==='work');
        await snapshot('return',true);
        check(await sidebar.locator('[data-v44-mock-entry="operations"]').count()===0,'LOCAL_AUDIT_HUB_DUPLICATE_POST');
        for(const [entry,expected] of [['exceptions','exceptions'],['history','archive']]){
         step=entry;await sidebar.locator('[data-v44-mock-entry="'+entry+'"]').click();
         await frame.waitForFunction(value=>document.querySelector('#app')?.dataset.v44MockView===value,expected);
         check(await app.locator('.board').count()===0,'LOCAL_AUDIT_HUB_READER_DRIFT');
         if(entry==='exceptions')check(await app.locator('.exception-board').isVisible(),'LOCAL_AUDIT_HUB_EXCEPTIONS_READER_MISSING');
         else check(await app.getByRole('heading',{name:'Historique des PO soldées',exact:true}).isVisible(),'LOCAL_AUDIT_HUB_ARCHIVE_READER_MISSING');
         await snapshot(entry);
        }
        step='return-from-history';await sidebar.locator('[data-v44-mock-entry="post"]').click();
        await frame.waitForFunction(()=>document.querySelector('#app')?.dataset.v44MockView==='work');
        await snapshot('return-from-history',true);
        step='dossier';
        // Real, already present PO; never create or advance a business object.
        const poCards=app.locator('[data-v44-hub-workbench] > .lane').filter({has:frame.locator('h3').filter({hasText:/^(Achats|Réception Hub)/})}).locator('button.ticket[data-do="open"]:visible');
        if(await poCards.count()){
          await poCards.first().click();
          await frame.waitForFunction(()=>document.querySelector('#app')?.dataset.v44HubDossier==='po');
          await snapshot('dossier');
          const tasks=app.locator('[data-v44-hub-dossier-tasks] button[data-hub-task]');
          if(await tasks.count()){
            for(const task of await tasks.all()){
              const key=await task.getAttribute('data-hub-task');
              await task.click();
              check(await app.locator('[data-v44-hub-dossier-tasks] button[aria-pressed="true"]').count()===1,'LOCAL_AUDIT_HUB_TASK_SELECTION');
              check(await app.locator('[data-v44-hub-primary]:visible').count()===1,'LOCAL_AUDIT_HUB_TASK_PANEL_DUPLICATE');
              await snapshot('dossier-'+key);
            }
          }else report.gaps.push({actor:tag,reason:'HUB_CONTEXTUAL_TASKS_NOT_EXERCISED'});
          await sidebar.locator('[data-v44-mock-entry="post"]').click();
          await frame.waitForFunction(()=>document.querySelector('#app')?.dataset.v44MockView==='work');
          await snapshot('return-from-dossier',true);
        }else report.gaps.push({actor:tag,reason:'HUB_EXISTING_PO_MISSING'});
        for(const size of sizes.slice(1)){
          step='responsive-'+size.width;await page.setViewportSize(size);await page.waitForTimeout(screenPause);
          const data=await lanes();const file=tag+'-hub-responsive-'+size.width+'.png';
          await page.screenshot({path:path.join(dir,file),animations:'disabled',timeout:15000});
          row.views.push({width:size.width,capture:file,label:'responsive',lanes:data});
          check(data.length===6&&data.every((l,i)=>Math.abs(l.top-data[0].top)<4&&(!i||l.left>data[i-1].left)),'LOCAL_AUDIT_HUB_NOT_HORIZONTAL');
        }
        await page.setViewportSize(sizes[0]);
       }else{
        step='management';await frame.locator('[data-do="view"][data-id="management"]').first().click();
        await frame.getByRole('heading',{name:'Gestion du Hub',exact:true}).waitFor({state:'visible'});
        await snapshot('management');

       }
       check(!blocked.length&&!errors.length&&!http.length,'LOCAL_AUDIT_HUB_NETWORK_OR_RENDER_ERROR');
       row.verdict='PASS';
      }catch(e){row.verdict='FAIL';row.reason=/^LOCAL_AUDIT_[A-Z_]+$/.test(e.message)?e.message:'HUB_NAVIGATION_OR_RENDER_FAILED';row.step=step;row.errorType=e.name;row.visibleNavigation=await sidebar.locator('button').evaluateAll(nodes=>nodes.filter(n=>n.getClientRects().length).map(n=>({label:n.textContent.trim(),current:n.getAttribute('aria-current')}))).catch(()=>[]);try{row.failureCapture=tag+'-hub-failure.png';await page.screenshot({path:path.join(dir,row.failureCapture),animations:'disabled',timeout:5000});}catch{}}
      row.http=http;row.blocked=blocked;row.pageErrors=errors.length;row.externalBlocked=external;
      console.log('['+row.verdict+'] '+tag+' HUB '+(row.step||'')+' '+(row.reason||''));save();
      if(role==='admin'){
       const opsRow={actor:tag,role,key:'ops',market:null,verdict:'NOT_PROVEN',views:[]};report.rows.push(opsRow);
       const start={blocked:blocked.length,errors:errors.length,http:http.length};
       try{
        step='supervision-navigation';await navigate('ops');
        step='supervision-frame';let supervision;
        for(let i=0;i<100&&!supervision;i++){
         for(const candidate of page.frames().slice(1)){
          try{if(await (await candidate.frameElement()).isVisible()&&await candidate.locator('.ops52-flow[data-v44-post-load] > .ops52-col').count()===6){supervision=candidate;break;}}catch{}
         }
         if(!supervision)await page.waitForTimeout(100);
        }
        check(supervision,'LOCAL_AUDIT_OPS_FLOW_MISSING');
        for(const width of [1440,900]){
         step='supervision-'+width;
         await page.setViewportSize({width,height:900});await page.waitForTimeout(screenPause);
         const positions=await supervision.locator('.ops52-flow > .ops52-col').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return {top:r.top,left:r.left,title:n.querySelector('.ops52-identity b')?.textContent};}));
         const file=tag+'-supervision-'+width+'.png';await page.screenshot({path:path.join(dir,file),animations:'disabled',timeout:15000});
         opsRow.views.push({width,capture:file,label:'supervision',lanes:positions});
         check(positions.length===6&&positions.every((p,i)=>Math.abs(p.top-positions[0].top)<4&&(!i||p.left>positions[i-1].left)),'LOCAL_AUDIT_OPS_NOT_HORIZONTAL');
         check(await supervision.getByRole('heading',{name:'Où en sont les commandes ?',exact:true}).isVisible(),'LOCAL_AUDIT_OPS_NATIVE_HEADING_MISSING');
        }
        check(blocked.length===start.blocked&&errors.length===start.errors&&http.length===start.http,'LOCAL_AUDIT_OPS_NETWORK_OR_RENDER_ERROR');
        opsRow.verdict='PASS';
       }catch(e){opsRow.verdict='FAIL';opsRow.step=step;opsRow.errorType=e.name;opsRow.visibleNavigation=await sidebar.locator('button').evaluateAll(nodes=>nodes.filter(n=>n.getClientRects().length).map(n=>({label:n.textContent.trim(),current:n.getAttribute('aria-current')}))).catch(()=>[]);opsRow.reason=/^LOCAL_AUDIT_[A-Z_]+$/.test(e.message)?e.message:'OPS_NAVIGATION_OR_RENDER_FAILED';try{opsRow.failureCapture=tag+'-ops-failure.png';await page.screenshot({path:path.join(dir,opsRow.failureCapture),animations:'disabled',timeout:5000});}catch{}}
       opsRow.http=http.slice(start.http);opsRow.blocked=blocked.slice(start.blocked);opsRow.pageErrors=errors.length-start.errors;
       console.log('['+opsRow.verdict+'] '+tag+' SUPERVISION '+(opsRow.step||'')+' '+(opsRow.reason||''));save();
      }
      continue;
     }
     const seen=new Set(),marketSelect=page.locator('#market');
     const model=compose(role,caps.destinations);
     check(model&&model.home,'LOCAL_AUDIT_POST_MODEL_MISSING');
     const projected=model.groups.flatMap(g=>g.keys);
     check(projected.length===new Set(projected).size&&projected.length===new Set(caps.destinations).size&&projected.every(k=>caps.destinations.includes(k)),'LOCAL_AUDIT_DESTINATIONS_DRIFT');
     const destNav=page.getByRole('navigation',{name:'Rubriques du domaine'});
     // Native frozen markup uses onclick; some isolated overlays delegate via data-km-click.
     const selector=(handler)=>'button[data-km-click="'+handler+'"],button[onclick="'+handler+'"]';
     const keySelector=key=>selector("changePage('"+key+"')");
     const handlers=locator=>locator.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-km-click')||n.getAttribute('onclick')));
     const primary=mockMenu(role,caps.destinations,caps);
     const activeEntry=await sidebar.locator('[data-v44-mock-entry][aria-current="page"]').getAttribute('data-v44-mock-entry').catch(()=>null);
     const nativeInitial=await handlers(sidebar.locator('button[data-km-click][aria-current="page"]'));
     const initial=activeEntry&&primary.find(e=>e.id===activeEntry)?.page?["changePage('"+primary.find(e=>e.id===activeEntry).page+"')"]:nativeInitial;
     const actualDomains=await handlers(domainNav.locator('button'));
     const coverage=report.roleCoverage[role].at(-1);
     coverage.initialPost={expected:model.home,actual:initial};
     coverage.domains={expected:model.groups.map(g=>"kmOpenDomain('"+g.id+"')"),actual:actualDomains};
     // Record startup defects without suppressing subsequent independent cells.
     if(JSON.stringify(initial)!==JSON.stringify(["changePage('"+model.home+"')"]))report.gaps.push({actor:tag,reason:'LOCAL_AUDIT_HOME_MISMATCH',...coverage.initialPost});
     if(!mockOnly&&JSON.stringify(actualDomains)!==JSON.stringify(coverage.domains.expected))report.gaps.push({actor:tag,reason:'LOCAL_AUDIT_DOMAINS_DRIFT',...coverage.domains});
     const mockEntries=await sidebar.locator('[data-v44-mock-entry]').evaluateAll(nodes=>nodes.map(n=>({label:n.textContent.trim(),disabled:n.disabled})));
     coverage.mockMenu=mockEntries;
     const mockExpected=primary.map(e=>e.label);
     if(JSON.stringify(mockEntries.map(x=>x.label))!==JSON.stringify(mockExpected))report.gaps.push({actor:tag,reason:'LOCAL_AUDIT_MOCK_MENU_DRIFT',actual:mockEntries});
     for(const entry of mockEntries.filter(x=>x.disabled))report.gaps.push({actor:tag,reason:'LOCAL_AUDIT_MOCK_READER_MISSING',entry:entry.label});
     const entryFile=tag+'-initial-1440.png';
     await page.screenshot({path:path.join(dir,entryFile),animations:'disabled',timeout:15000});
     coverage.entryCapture=entryFile;save();
     if(visible)await page.waitForTimeout(screenPause);
     if(mockOnly){
      // A fast, deliberately partial smoke of the contractual primary menu.
      // Keep every gap visible, and do not award full coverage for this mode.
      const entries=mockMenu(role,caps.destinations,caps);
      if(role==='admin'&&caps.destinations.includes('shipping'))entries.push({id:'expeditions',label:'Expéditions internationales',page:'shipping',view:'transport'},{id:'douane',label:'Douane & logistique locale',page:'shipping',view:'customs'});
      for(const entry of entries){
       const row={actor:tag,role,key:entry.id,market:null,view:entry.view,verdict:'NOT_PROVEN',views:[]};report.rows.push(row);
       const start={blocked:blocked.length,errors:errors.length,http:http.length,external};
       try{
        await page.setViewportSize(sizes[0]);
        const atelier=role==='market_operator'&&entry.page==='eco';
        if(['douane','expeditions'].includes(entry.id)&&role==='admin'){
          const group=sidebar.locator('[data-v44-direction-group="logistics"]');
          if(!await group.isVisible())await page.locator('[data-v44-domain="logistics"]').click();
          const station=entry.id==='douane'?'customs':'transport';
          await group.locator('[data-v44-shipping-entry="'+station+'"]').click();
          check(await group.locator('[data-v44-shipping-entry][aria-current="page"]').count()===1,'LOCAL_AUDIT_SHIPPING_ACTIVE_AMBIGUOUS');
          const scope=page.locator('#market');const choices=await scope.locator('option:not([disabled])').evaluateAll(ns=>ns.map(n=>n.value));
          const code=choices.find(v=>/^[A-Z]{2}$/.test(v));check(code,'LOCAL_AUDIT_SCOPE_UNAVAILABLE');
          if(await scope.inputValue()!==code)await scope.selectOption(code);
          await page.locator('[data-v44-shipping-reader="'+station+'"]').waitFor({state:'visible'});
          check(await page.locator('[data-v44-shipping-reader]').count()===1,'LOCAL_AUDIT_SHIPPING_READERS_MIXED');
          if(station==='customs'){
            const filters=page.locator('[data-v44-customs-filter]');await filters.first().waitFor({state:'visible'});
            await page.locator('[data-v44-customs-filter="local"]').click();
            check(await page.locator('[data-v44-customs-filter="local"]').getAttribute('aria-pressed')==='true','LOCAL_AUDIT_CUSTOMS_LOCAL_FILTER');
            check(await page.locator('[data-v44-transport-current]').count()===0,'LOCAL_AUDIT_TRANSPORT_IN_CUSTOMS');
          }else{
            await page.locator('[data-v44-transport-current]').waitFor({state:'visible'});
            check(await page.locator('[data-v44-customs-filter]').count()===0,'LOCAL_AUDIT_CUSTOMS_IN_TRANSPORT');
          }
        }else{
          const button=sidebar.locator('[data-v44-mock-entry="'+entry.id+'"]');
          check(entry.page&&!(await button.isDisabled()),'LOCAL_AUDIT_MOCK_READER_MISSING');
          await button.click();
          if(atelier){
            // V44_DELTA_EMBEDDED_PRICING: reader is owned by the active shell.
            const iframe=page.locator('[data-v44-workspace="eco"] > iframe');
            await iframe.waitFor({state:'visible',timeout:15000});
            const pricing=await (await iframe.elementHandle()).contentFrame();
            check(pricing,'LOCAL_AUDIT_ECO_FRAME_MISSING');
            await pricing.waitForURL(u=>u.origin===BASE&&u.pathname==='/admin/workspaces/pricing'&&u.searchParams.get('v44_embed')==='1',{waitUntil:'domcontentloaded',timeout:15000});
            await pricing.locator('[data-canonical-surface="pricing-workspace"]').waitFor({state:'visible',timeout:15000});
            const centers=pricing.getByRole('button',{name:'Centres de coûts',exact:true});
            const selector=pricing.locator('select.kmc-market-context-select');
            const readable=(caps.markets||[]).filter(m=>m.capabilities?.includes('pricing.read')).map(m=>m.market_code);
            if(await selector.count()&&!(await selector.inputValue())){
              const offered=await selector.locator('option:not([disabled])').evaluateAll(ns=>ns.map(n=>n.value));
              const code=readable.find(m=>offered.includes(m));check(code,'LOCAL_AUDIT_ECO_SCOPE_UNAVAILABLE');await selector.selectOption(code);
            }
            await centers.waitFor({state:'visible',timeout:20000});
            const currentMarket=await pricing.locator('.kmc-market-context-select,[data-fixed-market]').first().evaluate(n=>n.value||n.getAttribute('data-fixed-market')).catch(()=>null);
            check(readable.includes(currentMarket),'LOCAL_AUDIT_ECO_SCOPE_MISMATCH');row.market=currentMarket;
            await page.locator('[data-v44-mock-entry=economy][aria-current=page]').waitFor({state:'visible'});
            row.details=[];
            for(const title of ['Centres de coûts','Activité','Rentabilité']){
              const control=pricing.getByRole('button',{name:title,exact:true});await control.click();
              check(await control.getAttribute('aria-pressed')==='true','LOCAL_AUDIT_ECO_TAB_NOT_CONFIRMED');
              const filename=[tag,'eco',title].map(safe).join('-')+'.png';await page.screenshot({path:path.join(dir,filename),animations:'disabled',timeout:15000});row.details.push({label:title,capture:filename});
            }
            await centers.click();
          }
          else await page.waitForFunction(id=>document.querySelector('[data-v44-mock-entry="'+id+'"][aria-current="page"]')!==null,entry.id,{timeout:14000});
        }
        await page.waitForTimeout(screenPause);
        await page.locator('[data-v44-value-chain]').waitFor({state:'visible'});
        for(const size of sizes){
        await page.setViewportSize(size);await page.waitForTimeout(screenPause);
        const filename=[tag,'mock',entry.id,size.width].map(safe).join('-')+'.png';
        const docs=[await page.evaluate(geometry)];
        for(const frame of page.frames().slice(1)){
         try{if(await (await frame.frameElement()).isVisible()){await frame.waitForFunction(()=>document.readyState==='complete'&&!!document.body&&document.body.innerText.trim().length>0,null,{timeout:8000});docs.push(await frame.evaluate(geometry));}}catch{docs.push({unavailable:true,ready:false});}
        }
        await page.screenshot({path:path.join(dir,filename),animations:'disabled',timeout:15000});
        if(size.width===390){
          const mobile=page.locator('.km-mobile-bar button').filter({hasText:'Menu'});
          await mobile.waitFor({state:'visible',timeout:8000});await mobile.click();
          const expected=await sidebar.locator('[data-v44-mock-entry]').evaluateAll(ns=>ns.map(n=>({id:n.dataset.v44MockEntry,label:n.textContent.trim(),disabled:n.disabled,active:n.getAttribute('aria-current')==='page'})));
          const actual=await page.locator('#km-mobile-menu [data-v44-mobile-entry]').evaluateAll(ns=>ns.map(n=>({id:n.dataset.v44MobileEntry,label:n.textContent.trim(),disabled:n.disabled,active:n.getAttribute('aria-current')==='page'})));
          row.mobileMenu={expected,actual};check(JSON.stringify(actual)===JSON.stringify(expected),'LOCAL_AUDIT_MOBILE_POST_MENU_DRIFT');
          if(role==='admin'&&caps.destinations.includes('shipping')){
            for(const title of ["Expéditions internationales","Douane & logistique locale"]){const station=page.locator("#km-mobile-menu button").filter({hasText:new RegExp("^"+title+"$")});check(await station.count()===1,"LOCAL_AUDIT_MOBILE_SHIPPING_STATION_DRIFT");for(let i=0;i<3;i++){const closed=station.locator("xpath=ancestor::details[not(@open)][1]/summary");if(!await closed.count())break;await closed.click();}check(await station.isVisible()&&await station.isEnabled(),"LOCAL_AUDIT_MOBILE_SHIPPING_STATION_DRIFT");}
          }
          await page.locator('#km-mobile-menu').getByRole('button',{name:'Fermer',exact:true}).click();
        }
        if(!docs[0].ready&&docs[0].hostFrames>0&&!docs[0].unavailable&&docs.length===docs[0].hostFrames+1&&docs.slice(1).every(d=>d.ready&&!d.unavailable)){docs[0].ready=true;docs[0].readyViaFrames=true;} row.views.push({width:size.width,docs,chainVisible:true,capture:filename});
        }
        row.verdict=row.views.length===sizes.length&&row.views.every(v=>v.docs.every(d=>d.ready&&!d.unavailable&&!d.overflow&&!d.nestedScroll&&!d.outsideControls))?'PASS':'FAIL';
        if(row.verdict==='FAIL')row.geometryFailures=row.views.flatMap(v=>v.docs.flatMap((d,i)=>['ready','unavailable','overflow','nestedScroll','outsideControls'].filter(k=>k==='ready'?!d[k]:Boolean(d[k])).map(k=>({width:v.width,document:i,criterion:k,value:d[k]??null}))));
       }catch(e){row.reason=/^LOCAL_AUDIT_[A-Z_]+$/.test(e.message)?e.message:'MOCK_VIEW_NOT_CONFIRMED';row.verdict='FAIL';
        try{const failure=[tag,'mock',entry.id,'failure'].map(safe).join('-')+'.png';await page.screenshot({path:path.join(dir,failure),animations:'disabled',timeout:5000});row.failureCapture=failure;}catch{}
       }
       row.http=http.slice(start.http);row.blocked=blocked.slice(start.blocked);row.pageErrors=errors.length-start.errors;row.externalBlocked=external-start.external;
       if(row.blocked.length||row.pageErrors||row.http.length){row.verdict='FAIL';row.reason=row.reason||'MOCK_NETWORK_OR_RENDER_ERROR';}
       if(row.verdict==='FAIL'&&!row.reason)row.reason='MOCK_GEOMETRY_'+(row.geometryFailures?.map(f=>f.criterion.toUpperCase()).filter((v,i,a)=>a.indexOf(v)===i).join('_')||'INCOMPLETE');
       console.log('['+row.verdict+'] '+tag+' MOCK '+entry.label+' '+(row.reason||''));save();
       if(!new URL(page.url()).pathname.match(/^\/admin\/?$/)){
        const back=page.locator('[data-v44-return]');
        if(await back.isVisible())await back.click();else await page.goto('/admin');
        await page.locator('#v44-r0-curtain').waitFor({state:'detached'});await sidebar.waitFor({state:'visible'});
       }
      }
      continue;
     }
     for(const group of model.groups)for(const key of group.keys){
      seen.add(key);
      const domainLabel=group.label;
      const scopes=[...(role==='admin'?['ALL']:[]),...allowed.filter(m=>markets.includes(m))];
      if(key==='sourcing'){scopes.length=0;scopes.push(null);}
      if(!scopes.length)scopes.push(null);
      for(const market of [...new Set(scopes)]){
       const row={actor:tag,role,key,market,scopeKind:key==='sourcing'?'GLOBAL_SOURCING':null,verdict:'NOT_PROVEN',views:[]};report.rows.push(row);
       const start={blocked:blocked.length,errors:errors.length,http:http.length,external};
       try{
        await page.setViewportSize(sizes[0]);
        const extra=sidebar.locator('[data-v44-authorized-access]');
        if(!await extra.evaluate(n=>n.open))await extra.locator('summary').click();
        await domainNav.getByRole('button',{name:domainLabel,exact:true}).click();
        const actual=await handlers(destNav.locator('button'));
        check(JSON.stringify(actual)===JSON.stringify(group.keys.map(k=>"changePage('"+k+"')")),'LOCAL_AUDIT_GROUP_DESTINATIONS_DRIFT');
        await destNav.locator(keySelector(key)).click();
        check(await destNav.locator(keySelector(key)).getAttribute('aria-current')==='page','LOCAL_AUDIT_ACTIVE_POST_MISMATCH');
        check(await sidebar.isVisible(),'LOCAL_AUDIT_MOCK_SIDEBAR_MISSING');
        if(market){
         // A local-scope reader may own its market selector. Do not force hidden controls.
         let control=marketSelect;
         if(!await control.isVisible()){
          const candidates=[];
          for(const frame of page.frames().slice(1)){
           try{
            if(!await (await frame.frameElement()).isVisible())continue;
            const local=frame.locator('select#market');
            if(await local.count()===1&&await local.isVisible())candidates.push(local);
           }catch{}
          }
          if(candidates.length===1)control=candidates[0];
         }
         const options=await control.locator('option:not([disabled])').evaluateAll(nodes=>nodes.map(n=>n.value));
         check(options.includes(market),'LOCAL_AUDIT_SCOPE_UNAVAILABLE');
         if(await control.inputValue()!==market){
          check(await control.isVisible(),'LOCAL_AUDIT_SCOPE_NOT_EXPOSED');
          await control.selectOption(market);
         }
         check(await control.inputValue()===market,'LOCAL_AUDIT_SCOPE_MISMATCH');
         row.scopeKind='SELECTED';
        }
        for(const size of sizes){
         await page.setViewportSize(size);
         await page.waitForFunction(()=>document.readyState==='complete'&&!!document.querySelector('#main,#integrated-stage'));
         await page.waitForTimeout(screenPause);
         const strip=page.locator('[data-v44-value-chain]');
         await strip.waitFor({state:'visible'});
         const expected=chainFor(role,caps.destinations);
         const actualChain=await strip.locator('li').evaluateAll(nodes=>nodes.map(n=>({
          label:n.lastElementChild?.textContent,
          focus:n.lastElementChild?.hasAttribute('aria-label')||false
         })));
         check(JSON.stringify(actualChain)===JSON.stringify(expected.map(({label,focus})=>({label,focus}))),'LOCAL_AUDIT_CHAIN_DRIFT');
         const docs=[await page.evaluate(geometry)];
         for(const frame of page.frames().slice(1)){
          try{if(await (await frame.frameElement()).isVisible()){await frame.waitForFunction(()=>document.readyState==='complete'&&!!document.body&&document.body.innerText.trim().length>0,null,{timeout:8000});docs.push(await frame.evaluate(geometry));}}catch{docs.push({unavailable:true,ready:false});}
         }
         const filename=[tag,key,market||'default',size.width].map(safe).join('-')+'.png';
         const tabs=[];
         for(const frame of page.frames()){
          try{if(frame!==page.mainFrame()&&!(await (await frame.frameElement()).isVisible()))continue;
           const labels=await frame.locator('.tabs button, [role=tab], [data-record-tab], [data-catalog-tab]').evaluateAll(nodes=>nodes.filter(n=>!n.disabled&&n.getClientRects().length).map(n=>n.textContent.trim()).filter(Boolean));
           tabs.push(...labels);
          }catch{}
         }
         row.discoveredTabs=[...new Set([...(row.discoveredTabs||[]),...tabs])];
         await page.screenshot({path:path.join(dir,filename),animations:'disabled',timeout:15000});
         if(!docs[0].ready&&docs[0].hostFrames>0&&!docs[0].unavailable&&docs.length===docs[0].hostFrames+1&&docs.slice(1).every(d=>d.ready&&!d.unavailable)){docs[0].ready=true;docs[0].readyViaFrames=true;} row.views.push({width:size.width,docs,chainVisible:true,capture:filename});
        }
        row.verdict=row.views.length===sizes.length&&row.views.every(v=>v.docs.every(d=>d.ready&&!d.unavailable&&!d.overflow&&!d.nestedScroll&&!d.outsideControls))?'PASS':'FAIL';
       }catch(e){row.reason=/^LOCAL_AUDIT_[A-Z_]+$/.test(e.message)?e.message:'NAVIGATION_OR_RENDER_FAILED';row.verdict='FAIL';
        // A failed assertion must leave a visual witness, not zero captures.
        try{const failure=[tag,key,market||'default','failure'].map(safe).join('-')+'.png';await page.screenshot({path:path.join(dir,failure),animations:'disabled',timeout:5000});row.failureCapture=failure;}catch{}
       }
       row.http=http.slice(start.http);row.blocked=blocked.slice(start.blocked);row.pageErrors=errors.length-start.errors;row.externalBlocked=external-start.external;
       if(row.blocked.length||row.pageErrors||row.http.length)row.verdict='FAIL';
       console.log('['+row.verdict+'] '+tag+' '+key+' '+(market||'default'));save();
      }
     }
     for(const row of report.rows.filter(r=>r.actor===tag&&r.discoveredTabs?.length>1))report.gaps.push({actor:tag,key:row.key,market:row.market,reason:'SUBTAB_NAVIGATION_REQUIRES_EXPLICIT_CASES',tabs:row.discoveredTabs});
     for(const key of caps.destinations.filter(k=>!seen.has(k)))report.gaps.push({actor:tag,key,reason:'CONTEXTUAL_DESTINATION_NOT_EXERCISED'});
     if(blocked.length)report.gaps.push({actor:tag,reason:'UNEXPECTED_WRITE_BLOCKED',count:blocked.length});
    }catch(e){
     const gap={actor:tag,phase,reason:/^LOCAL_AUDIT_[A-Z_]+$/.test(e.message)?e.message:'ACTOR_SESSION_FAILED',errorType:e.name||'Error',http,blocked,pageErrors:errors.length};
     // Never log raw Playwright error text: it can include a login input value.
     if(page){try{gap.capture=tag+'-session-failure.png';if(!new URL(page.url()).pathname.includes('login'))await page.screenshot({path:path.join(dir,gap.capture),animations:'disabled',timeout:5000});else delete gap.capture;}catch{delete gap.capture;}}
     report.gaps.push(gap);console.log('[FAIL] '+tag+' '+phase+' '+gap.reason+' '+gap.errorType);
    }
    finally{await ctx.close();save();}
   }
  }
  if(!hubOnly)for(const role of ['market_operator','agent_relais'])for(const market of (kmDesktop?['KM']:markets))if(!report.roleCoverage[role]?.some(a=>a.markets.includes(market)))report.gaps.push({role,market,reason:'MARKET_ROLE_NOT_COVERED'});
  await attest();
  if(mockOnly)report.gaps.push({reason:'FULL_COVERAGE_AND_VISUAL_COMPARISON_NOT_RUN'});
  if(linkCensus)report.gaps.push({reason:'VISUAL_REVIEW_AND_UNVERIFIED_LINKS_REQUIRE_HUMAN_REVIEW'});
  report.verdict=report.rows.length&&report.rows.every(r=>r.verdict==='PASS')&&!report.gaps.length?(hubOnly?'PASS_HUB_READONLY':'PASS_READONLY_COVERAGE'):'FAIL_OR_NOT_PROVEN';
 }finally{if(browser)await browser.close();await db.end().catch(()=>{});save();if(linkCensus)require('./v44-link-census').reportHtml(report,dir);}
 return {mode:report.mode,verdict:report.verdict,scope:report.scope,sha:report.sha,report:path.join(dir,'report.json'),...(linkCensus?{gallery:path.join(dir,'index.html'),links:report.rows.filter(r=>r.kind==='LINK').length}:{}),screens:linkCensus?report.rows.filter(r=>r.kind==='SCREEN').length:report.rows.length,captures:report.rows.reduce((n,r)=>n+r.views.length+(r.failureCapture?1:0),0)+report.gaps.filter(g=>g.capture).length+Object.values(report.roleCoverage).flat().filter(a=>a.entryCapture).length,failed:report.rows.filter(r=>r.verdict==='FAIL').length,gaps:report.gaps};
}
module.exports={run,geometry,groups,roles,sizes};
