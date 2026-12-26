/**
 * @komerce-arch-lite
 * @role full-sweep-local-inventory
 * @domain dashboard
 * @layer script
 * @owner backend-core
 * @purpose Read-only real Chromium inventory of V44 navigation and boutique landing pages.
 * @impact-areas dashboard, boutique, recette
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const BASE = 'http://127.0.0.1:3917';
const EXE = process.env.FULL_SWEEP_CHROMIUM || 'D:\\Komerce\\Recette\\chromium\\chromium-1194\\chrome-win\\chrome.exe';
const ROOT = path.resolve(process.env.FULL_SWEEP_OUT || 'test-results/full-sweep-local');
const OUT = path.join(ROOT, new Date().toISOString().replace(/[:.]/g, '-'));
const actors = process.env.FULL_SWEEP_ACTORS_FILE
  ? JSON.parse(fs.readFileSync(process.env.FULL_SWEEP_ACTORS_FILE, 'utf8')) : [];
const markets = (process.env.FULL_SWEEP_MARKETS || 'KM,CM,CG').split(',').map(s => s.trim());
const viewports = [
  {name:'desktop',width:1440,height:900},
  {name:'tablet',width:768,height:1024},
  {name:'mobile',width:390,height:844},
  {name:'small-mobile',width:320,height:568},
];
const requiredRoles = ['admin','market_operator','agent_hub','agent_relais','agent_transitaire','finance','sourcing','support','client'];
const report = { campaign:'5750-A1', scope:'inventory only; no business certification', target:BASE,
  verdict:'NOT_PROVEN', cases:[], missingRoles:[], limitations:[
    'Only real navigation clicks and market selectors; other interactions inventoried, not certified.',
    'No SQL oracle, authenticated boutique workflow, visual comparison or business mutations in A1.',
    'Blocked external assets may differ from normal staging; screenshots are local sensitive artifacts.',
  ]};
const save = () => fs.writeFileSync(path.join(OUT,'report.json'),JSON.stringify(report,null,2));
const slug = v => String(v).replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,64);
function safePath(url) {
  try { const u = new URL(url); return u.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi,':id').replace(/\d{5,}/g,':number'); }
  catch { return '(non-http)'; }
}
async function runCase(key,fn) {
  const item={key,verdict:'NOT_PROVEN'}; report.cases.push(item);
  try { await fn(item); if(item.verdict==='NOT_PROVEN') item.verdict='OBSERVED'; }
  catch(e) { item.verdict='FAIL'; item.error=String(e.name || 'Error'); item.detail=String(e.message).split('\n')[0].slice(0,180); }
  save(); console.log('['+(item.verdict==='FAIL'?'ROUGE':item.verdict==='OBSERVED'?'OBSERVE':item.verdict)+'] '+key);
}
async function guardedContext(browser,vp,actor) {
  const ctx=await browser.newContext({viewport:{width:vp.width,height:vp.height},serviceWorkers:'block',
    acceptDownloads:false, ...(actor?.storageState?{storageState:actor.storageState}:{})});
  const events=[];
  // Exact origin only; no external resources, mutations or browser download actions.
  await ctx.route('**/*',route=>{
    const req=route.request(); const u=new URL(req.url());
    if(u.origin!==BASE || !['GET','HEAD','OPTIONS'].includes(req.method()) ||
       /(?:logout|signout|\/print(?:\/|$)|\/download(?:\/|$))/i.test(u.pathname)) {
      events.push({type:'guard-block',method:req.method(),external:u.origin!==BASE,path:safePath(req.url())});
      return route.abort();
    }
    return route.continue();
  });
  assert.equal(typeof ctx.routeWebSocket,'function','PLAYWRIGHT_WEBSOCKET_GUARD_REQUIRED');
  await ctx.routeWebSocket('**/*',ws=>ws.close());
  const page=await ctx.newPage();
  page.on('pageerror',()=>events.push({type:'pageerror'}));
  page.on('console',m=>{if(m.type()==='error')events.push({type:'console-error'});});
  page.on('response',r=>{if(r.status()>=400)events.push({type:'http',status:r.status(),path:safePath(r.url())});});
  page.on('requestfailed',r=>events.push({type:'request-failed',path:safePath(r.url())}));
  return {ctx,page,events};
}
async function capabilities(ctx,actor) {
  if(!actor.storageState) {
    // Explicit local test authentication, outside the browser routing surface.
    const email=process.env[actor.emailEnv || '']; const password=process.env[actor.passwordEnv || ''];
    assert.ok(email&&password,'ACTOR_SESSION_OR_ENV_REQUIRED');
    const login=await ctx.request.post(BASE+'/api/auth/login',{data:{email,password},headers:{Origin:BASE},maxRedirects:0});
    assert.equal(login.status(),200,'LOCAL_TEST_LOGIN_FAILED');
  }
  const r=await ctx.request.get(BASE+'/api/market-delegation/session/capabilities',{maxRedirects:0});
  assert.equal(r.status(),200,'SESSION_CAPABILITIES_FAILED');
  const caps=await r.json(); assert.equal(caps.role,actor.role,'ROLE_MISMATCH');
  return caps;
}
async function settle(page) {
  await page.waitForLoadState('domcontentloaded',{timeout:10000}).catch(()=>{});
  await page.waitForTimeout(700); // bounded observation; not a business readiness oracle
}
async function inventory(page,item) {
  item.frames=[];
  for(const frame of page.frames()) {
    try {
      if(frame.parentFrame()) {
        const owner=await frame.frameElement();
        if(!(await owner.isVisible()))continue;
      }
      const m=await frame.evaluate(()=>{
        const visible=e=>{const r=e.getBoundingClientRect();const s=getComputedStyle(e);
          return r.width>0&&r.height>0&&s.visibility==='visible'&&s.display!=='none'&&!e.closest('[hidden],[aria-hidden=true]');};
        const selector='button,a[href],input:not([type=hidden]),select,textarea,summary,[role=button],[role=tab],[contenteditable=true]';
        const controls=[...document.querySelectorAll(selector)].filter(visible).map(e=>{
          const r=e.getBoundingClientRect();const tag=e.tagName.toLowerCase();
          const label=(e.getAttribute('aria-label')||e.getAttribute('title')||((tag==='button'||tag==='a'||tag==='summary'||e.getAttribute('role'))?e.textContent:'')||'').trim().slice(0,100);
          return {tag,role:e.getAttribute('role'),type:e.getAttribute('type'),id:e.id||null,label,
            disabled:!!e.disabled||e.getAttribute('aria-disabled')==='true',
            width:Math.round(r.width),height:Math.round(r.height)};
        });
        return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,
          viewportHeight:innerHeight,controls,brokenImages:[...document.images].filter(e=>visible(e)&&e.complete&&e.naturalWidth===0).length,
          pending:!!document.querySelector('[data-v44-pending]'),ready:document.readyState};
      });
      item.frames.push({path:safePath(frame.url()),...m});
    } catch { item.frames.push({path:safePath(frame.url()),status:'NOT_PROVEN'}); }
  }
  item.screenshot=slug(item.key)+'.png';
  // Screenshots stay on the isolated workstation. Do not publish without manual redaction.
  await page.screenshot({path:path.join(OUT,item.screenshot),animations:'disabled',
    mask:page.locator('input,textarea,[contenteditable=true]')});
}
async function openAdmin(page) {
  const r=await page.goto(BASE+'/admin',{waitUntil:'domcontentloaded',timeout:20000});
  assert.equal(r.status(),200,'ADMIN_HTTP');
  assert.equal(r.headers()['x-admin-generation'],'v44-r0','NOT_V44');
  await settle(page);
}
async function navigate(page,vp,domain,sub) {
  if(vp.width>=768) {
    await page.getByRole('navigation',{name:'Domaines',exact:true}).getByRole('button',{name:domain,exact:true}).click();
    if(sub)await page.getByRole('navigation',{name:'Rubriques du domaine',exact:true}).getByRole('button',{name:sub,exact:true}).click();
  } else {
    await page.getByRole('navigation',{name:'Navigation mobile'}).getByRole('button',{name:'Menu',exact:true}).click();
    const group=page.locator('.km-mobile-menu details').filter({has:page.locator('summary').getByText(domain,{exact:true})});
    assert.equal(await group.count(),1,'MOBILE_DOMAIN_NOT_UNIQUE');
    if(!(await group.getAttribute('open')) && !(await group.evaluate(e=>e.open)))await group.locator('summary').click();
    if(sub)await group.getByRole('button',{name:sub,exact:true}).click();
  }
  await settle(page);
}
async function menu(page,vp) {
  const names=loc=>loc.evaluateAll(es=>es.filter(e=>e.getClientRects().length).map(e=>e.innerText.trim()).filter(Boolean));
  if(vp.width>=768) {
    const domains=await names(page.getByRole('navigation',{name:'Domaines',exact:true}).getByRole('button'));
    const entries=[];
    for(const domain of domains) {
      await navigate(page,vp,domain,null);
      const subs=await names(page.getByRole('navigation',{name:'Rubriques du domaine',exact:true}).getByRole('button'));
      for(const sub of subs)entries.push({domain,sub});
    }
    return entries;
  }
  await page.getByRole('navigation',{name:'Navigation mobile'}).getByRole('button',{name:'Menu',exact:true}).click();
  const entries=await page.locator('.km-mobile-menu details').evaluateAll(ds=>ds.flatMap(d=>[...d.querySelectorAll('button')].map(b=>({domain:d.querySelector('summary').innerText.trim(),sub:b.innerText.trim()}))));
  await page.keyboard.press('Escape');
  return entries;
}
async function main() {
  assert.equal(process.env.FULL_SWEEP_LOCAL_CONFIRMED,'1','CONFIRM_ISOLATED_LOCAL_TEST_RUNTIME');
  assert.ok(fs.existsSync(EXE),'CHROMIUM_ALREADY_INSTALLED_REQUIRED');
  assert.ok(markets.every(m=>/^[A-Z]{2}$/.test(m)),'INVALID_MARKETS');
  assert.ok(Array.isArray(actors)&&actors.every(a=>/^[a-zA-Z0-9_-]+$/.test(a.id)&&requiredRoles.includes(a.role)),'INVALID_ACTORS');
  assert.equal(new Set(actors.map(a=>a.id)).size,actors.length,'DUPLICATE_ACTOR');
  fs.mkdirSync(OUT,{recursive:true});save();
  const health=await fetch(BASE+'/api/health',{redirect:'error',signal:AbortSignal.timeout(10000)});
  assert.equal(health.status,200,'LOCAL_HEALTH_FAILED');
  const h=await health.json();
  assert.equal(h.env||h.environment,'test','LOCAL_TEST_ENV_REQUIRED');
  report.health={status:h.status,env:h.env||h.environment,version:h.version};save();
  const browser=await chromium.launch({executablePath:EXE,headless:process.env.FULL_SWEEP_HEADED!=='1'});
  try {
    for(const vp of viewports)for(const market of markets) {
      await runCase('boutique-'+market+'-'+vp.name,async item=>{
        const {ctx,page,events}=await guardedContext(browser,vp);
        try {
          const r=await page.goto(BASE+'/'+market,{waitUntil:'domcontentloaded',timeout:20000});
          item.http=r.status();assert.equal(item.http,200,'BOUTIQUE_HTTP');
          await settle(page);await inventory(page,item);
        } finally {item.events=events;await ctx.close();}
      });
    }
    // Login once per actor then reuse the state in memory only, never export it.
    for(const actor of actors.filter(a=>a.role!=='client')) {
      let state,caps;
      await runCase('session-'+actor.id,async item=>{
        const {ctx}=await guardedContext(browser,viewports[0],actor);
        try {caps=await capabilities(ctx,actor);state=await ctx.storageState();
          item.role=caps.role;item.expectedDestinations=caps.destinations;
          item.authorizedMarkets=(caps.markets||[]).map(m=>m.market_code);
        } finally {await ctx.close();}
      });
      if(!state)continue;
      for(const vp of viewports) {
        const {ctx,page,events}=await guardedContext(browser,vp,{storageState:state});
        try {
          let entries=[];
          await runCase(actor.id+'-'+vp.name+'-menu',async item=>{
            await openAdmin(page);entries=await menu(page,vp);item.entries=entries;
            assert.ok(entries.length,'EMPTY_MENU');await inventory(page,item);
          });
          for(const [i,e] of entries.entries()) {
            await runCase(actor.id+'-'+vp.name+'-'+i+'-'+slug(e.sub),async item=>{
              await openAdmin(page);const start=events.length;
              await navigate(page,vp,e.domain,e.sub);item.destination=e;
              item.current=await page.evaluate(()=>typeof window.page==='string'?window.page:location.hash);
              await inventory(page,item);item.events=events.slice(start);
            });
          }
        } finally {await ctx.close();}
      }
    }
    report.missingRoles=requiredRoles.filter(r=>!actors.some(a=>a.role===r&&r!=='client'));
    report.inventoryCompleted=true;
    report.counts=Object.fromEntries(['OBSERVED','FAIL','NOT_PROVEN'].map(v=>[v,report.cases.filter(c=>c.verdict===v).length]));
    save();console.log('RAPPORT '+path.join(OUT,'report.json'));
    if(report.cases.some(c=>c.verdict==='FAIL'))process.exitCode=1;
  } finally {await browser.close();}
}
main().catch(e=>{report.blocker=String(e.message).split('\n')[0].slice(0,180);if(fs.existsSync(OUT))save();console.error('BLOCKED '+report.blocker);process.exitCode=2;});
