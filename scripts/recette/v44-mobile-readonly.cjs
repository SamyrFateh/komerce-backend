#!/usr/bin/env node
/**
 * @komerce-arch-lite
 * @role v44-mobile-readonly-proof
 * @domain dashboard
 * @layer test
 * @owner backend-core
 * @purpose Shared Chromium audit of authorized V44 readers; local-only UX extensions with strict target identity.
 * @impact-areas dashboard, recette, staging-only
 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright');
const local = process.env.V44_AUDIT_LOCAL === '1';
const origin = local ? 'http://127.0.0.1:3917' : process.env.STAGING_BASE_URL;
const { execFileSync } = require('node:child_process');
const { confirmTarget } = require('./target-guard');
function localPreflight() {
  assert.equal(process.env.NODE_ENV,'test','LOCAL_NODE_ENV');
  assert.ok(['test','staging'].includes(process.env.KOMERCE_ENV),'LOCAL_KOMERCE_ENV');
  assert.ok(!process.env.RAILWAY_ENVIRONMENT_NAME,'RAILWAY_ENV_FORBIDDEN');
  let target;
  try { target = new URL(process.env.DATABASE_URL || ''); } catch { throw Error('LOCAL_DB_URL_REQUIRED'); }
  assert.ok(['postgres:','postgresql:'].includes(target.protocol),'LOCAL_DB_PROTOCOL');
  assert.equal(target.hostname,'127.0.0.1','LOCAL_DB_HOST');
  assert.equal(target.port,'5433','LOCAL_DB_PORT');
  assert.ok(/^[a-f0-9]{24}$/.test(process.env.V44_LOCAL_DB_FINGERPRINT||''),'LOCAL_FINGERPRINT_REQUIRED');
  assert.ok(fs.existsSync(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||''),'EXISTING_CHROMIUM_REQUIRED');
  assert.equal(process.env.PGOPTIONS,'-c default_transaction_read_only=on','LOCAL_READ_ONLY_REQUIRED');
}
if(local) localPreflight();
const db = require('../../db');
const { computeDbFingerprint } = require('../../services/target-identity');
async function attestTarget() {
  if(!local) return assert.ok((await confirmTarget({db})).confirmed,'STAGING_DB_IDENTITY');
  const fp = await computeDbFingerprint(db);
  assert.equal(fp.fingerprint,process.env.V44_LOCAL_DB_FINGERPRINT,'LOCAL_DB_FINGERPRINT_DRIFT');
  assert.notEqual(fp.fingerprint,'8acbf99fef010c23eac7d252','STAGING_FINGERPRINT_FORBIDDEN');
  const response = await fetch(origin+'/health',{redirect:'error',signal:AbortSignal.timeout(10000)});
  assert.equal(response.status,200,'LOCAL_HEALTH');
  const health = await response.json();
  assert.equal(health.node_env,'test','LOCAL_SERVER_NODE_ENV');
  assert.ok(['test','staging'].includes(health.target?.identity?.komerce_env),'LOCAL_SERVER_KOMERCE_ENV');
  assert.ok(!health.target?.identity?.railway_environment,'LOCAL_SERVER_RAILWAY_FORBIDDEN');
  assert.equal(health.target?.db_fingerprint,fp.fingerprint,'LOCAL_SERVER_DB_MISMATCH');
  report.db_fingerprint=fp.fingerprint;
}
// SHA-only and SHA+roles remain valid. Optional widths=390,900,1440.
const command = String(process.env.EXPECTED_DEPLOY_SHA||'').trim().split(/\r?\n/);
assert.match(command[0],/^[0-9a-f]{40}$/,'EXPECTED_EXACT_RUNTIME_SHA');
const options = Object.create(null);
for (const line of command.slice(1)) {
  const match = /^(roles|widths)=([a-z0-9_,]+)$/.exec(line);
  assert.ok(match && !Object.hasOwn(options,match[1]),'INVALID_AUDIT_COMMAND');
  options[match[1]]=match[2];
}
assert.ok(command.length<=3,'INVALID_AUDIT_COMMAND');
const expected = command[0];
const requestedRoles = (process.env.AUDIT_ROLES || options.roles || '').split(',').map(s=>s.trim()).filter(Boolean);
const allWidths=local?[320,360,390,430,900,1440]:[390,900,1440];
const widthInput=(process.env.AUDIT_WIDTHS||options.widths||'');
const rawWidths=widthInput?widthInput.split(',').map(s=>s.trim()):[];
assert.ok(rawWidths.every(s=>allWidths.map(String).includes(s)),'UNKNOWN_AUDIT_WIDTH');
assert.equal(new Set(rawWidths).size,rawWidths.length,'DUPLICATE_AUDIT_WIDTH');
const widths=rawWidths.length?allWidths.filter(n=>rawWidths.includes(String(n))):allWidths;
const out = local ? 'lab-artifacts/v44-mobile-ux-'+new Date().toISOString().replace(/[:.]/g,'-') : 'v44-mobile-proof';
fs.mkdirSync(out,{recursive:true});
const report = {sha:expected, environment:local?'local':'staging', run_id:process.env.GITHUB_RUN_ID, business_actions:false,
  browser_write_methods_blocked:true, captures:[], failures:[], navigation:[], links:[], requests:[], unproven:[], expectedCells:[],orderReturns:[],terrain:[],support:[]};
const allProfiles = [
  ['admin','ADMIN',['orders','hub','shipping','relay']],
  ['market_operator','MARKET_OPERATOR_KM',['orders','hub']],
  ['agent_hub','AGENT_HUB',['hub']],
  ['agent_transitaire','AGENT_TRANSITAIRE',['shipping']],
  ['agent_relais','AGENT_RELAIS',['relay']],
  ['sourcing','SOURCING',['sourcing']],
  ['finance','FINANCE',['cash']],
];
const knownRoles = allProfiles.map(([role])=>role);
assert.ok(requestedRoles.every(role=>knownRoles.includes(role)), 'UNKNOWN_AUDIT_ROLE');
assert.equal(new Set(requestedRoles).size,requestedRoles.length,'DUPLICATE_AUDIT_ROLE');
const profiles = requestedRoles.length ? allProfiles.filter(([role])=>requestedRoles.includes(role)) : allProfiles;
report.scope = {requested:profiles.map(([role])=>role), omitted:knownRoles.filter(role=>!profiles.some(([selected])=>selected===role)), widths, omittedWidths:allWidths.filter(n=>!widths.includes(n)), full:profiles.length===allProfiles.length&&widths.length===allWidths.length};
// Stop the audit on the first saturation signal, not the application.
// No auth retry, automatic backoff, quota change or synthetic response.
let rateBlocked=null;
function noteRateLimit(role,path,retryAfter) {
  if(rateBlocked)return;
  rateBlocked={role,path,retryAfter:retryAfter||null};
  report.rateLimit=rateBlocked;
}
function checkBudget() {
  if(rateBlocked)throw Error('AUDIT_RATE_LIMIT_BLOCKED');
}
const expectedDestinations = [
  'pilot','commerce','action','ops','hub','shipping','relay','sourcing','catalog','stock',
  'orders','clients','eco','cash','markets','users','settings','providers','docs','communications',
];
async function version() {
  const r = await fetch(origin+'/health/version',{signal:AbortSignal.timeout(10000),...(local?{redirect:'error'}:{})});
  assert.equal(r.status,200);
  assert.equal((await r.json()).commit,expected,local?'LOCAL_SHA_MISMATCH':'STAGING_SHA_MISMATCH');
}
async function settle(page) {
  await page.waitForTimeout(600);
  for(const f of page.frames()) {
    if(f===page.mainFrame()) continue;
    await f.waitForLoadState('domcontentloaded',{timeout:5000}).catch(()=>{});
  }
}
async function waitVisibleFrameContent(page) {
  // A navigation can mount an iframe before its async reader has rendered.
  // Wait boundedly for actual rendered text, retaining an empty frame as a finding.
  await Promise.all(page.frames().filter(f=>f!==page.mainFrame()).map(async f=>{
    try {
      if(!(await (await f.frameElement()).isVisible()))return;
      await f.waitForFunction(()=>{
        const main=document.querySelector('#main,#app,main')||document.body;
        return !!main?.getClientRects().length && !!main.innerText.trim();
      },null,{timeout:8000});
    } catch { /* inspectSurface reports any still empty or inaccessible frame. */ }
  }));
}
async function measure(page) {
  const top=await page.evaluate(()=>({
    innerWidth:innerWidth,clientWidth:document.documentElement.clientWidth,
    scrollWidth:Math.max(document.documentElement.scrollWidth,document.body.scrollWidth),
    viewport:visualViewport?.width,
    mobile:document.body.classList.contains('km-mobile-m1'),
    nav:!!document.querySelector('.km-mobile-bar')?.getClientRects().length &&
      getComputedStyle(document.querySelector('.km-mobile-bar')).display!=='none',
    page:typeof kmNavGroups==='function' ? String(window.location.hash || '') : '',
    controls:[...document.querySelectorAll('.km-mobile-bar button')].map(b=>({
      label:b.textContent.trim(),width:Math.round(b.getBoundingClientRect().width),
      height:Math.round(b.getBoundingClientRect().height)}))
  }));
  const frames=[];
  for(const f of page.frames()) {
    if(f===page.mainFrame())continue;
    try {
      const visible=await (await f.frameElement()).isVisible();
      if(!visible)continue;
      frames.push(await f.evaluate(()=>({url:location.pathname,clientWidth:document.documentElement.clientWidth,
        scrollWidth:Math.max(document.documentElement.scrollWidth,document.body?.scrollWidth||0),
        adapted:document.documentElement.classList.contains('km-mobile-components'),
        physical:document.documentElement.classList.contains('km-mobile-physical'),
        poPicker:!!document.querySelector('[data-km-mobile-po-picker]')})));
    } catch {}
  }
  return {top,frames};
}
async function capture(page,name,meta) {
  await settle(page);
  await waitVisibleFrameContent(page);
  await page.screenshot({path:out+'/'+name+'.png',animations:'disabled',timeout:15000});
  const data=await measure(page);
  report.captures.push({name,...meta,...data});
  if(data.top.scrollWidth>data.top.clientWidth+2)
    report.failures.push({name,code:'TOP_OVERFLOW',width:data.top.scrollWidth,viewport:data.top.clientWidth});
  for(const f of data.frames)if(f.clientWidth>0&&f.scrollWidth>f.clientWidth+2)
    report.failures.push({name,code:'FRAME_OVERFLOW',...f});
  if(meta.mobile&&(!data.top.mobile||!data.top.nav))report.failures.push({name,code:'MOBILE_NAV_NOT_VISIBLE'});
  if(!meta.mobile&&(data.top.mobile||data.top.nav))report.failures.push({name,code:'DESKTOP_CHANGED'});
  if(meta.mobile&&data.top.controls.some(b=>b.height<44||b.width<44))
    report.failures.push({name,code:'TOUCH_TARGET_TOO_SMALL'});
}

async function inspectMobileUx(page,role,target,width) {
  const metrics=[];
  for(const frame of page.frames()){
    try {
      if(frame!==page.mainFrame()&&!(await (await frame.frameElement()).isVisible()))continue;
      const data=await frame.evaluate(()=>{
        const shown=el=>!!el?.getClientRects().length&&getComputedStyle(el).visibility!=='hidden';
        const tables=[...document.querySelectorAll('table[data-v44-flat-list],table[data-v44-mobile-order-list]')].filter(shown);
        const first=table=>{
          const row=table.tBodies[0]?.rows[0];
          if(!row)return null;
          const box=row.getBoundingClientRect();
          return {top:Math.round(box.top),bottom:Math.round(box.bottom),
            initiallyVisible:box.top<innerHeight&&box.bottom>0,
            cells:[...row.cells].length,visibleCells:[...row.cells].filter(shown).length};
        };
        return {path:location.pathname,reader:document.documentElement.classList.contains('km-mobile-reader'),
          viewport:innerHeight,tables:tables.map(table=>({orderIndex:table.hasAttribute('data-v44-mobile-order-list'),
            width:table.clientWidth,scrollWidth:table.scrollWidth,first:first(table)}))};
      });
      metrics.push(data);
      for(const table of data.tables){
        if(table.scrollWidth>table.width+2)report.failures.push({role,target,width,code:'FLAT_LIST_OVERFLOW',path:data.path});
        if(table.first&&table.first.cells!==table.first.visibleCells)report.failures.push({role,target,width,code:'FLAT_LIST_CELL_HIDDEN',path:data.path});
        if(table.orderIndex&&table.first&&!table.first.initiallyVisible)report.failures.push({role,target,width,code:'ORDER_FIRST_ROW_BELOW_VIEWPORT',path:data.path});
      }
    }catch{report.unproven.push({role,target,width,code:'MOBILE_UX_METRICS_UNAVAILABLE'});}
  }
  if(target==='orders'&&!metrics.some(doc=>doc.tables.some(table=>table.orderIndex&&table.first)))report.unproven.push({role,target,width,code:'NO_POPULATED_ORDER_INDEX'});
  return metrics;
}


async function orderReturnProof(page,role,width) {
  const selector='[data-v44-workspace="orders"] iframe';
  const frame=page.frameLocator(selector);
  const rows=frame.locator('table[data-v44-mobile-order-list] tbody tr:has(button[data-b4-open]:enabled)');
  if(!await rows.count()){
    report.unproven.push({role,width,target:'orders',code:'NO_OPENABLE_ORDER_FOR_RETURN'});
    return;
  }
  const row=rows.last(), button=row.locator('button[data-b4-open]');
  await button.scrollIntoViewIfNeeded();
  const before=await row.evaluate(el=>({offset:el.getBoundingClientRect().top,
    search:document.querySelector('#list-search')?.value,
    tab:document.querySelector('[data-record-tab].on')?.dataset.recordTab,
    pagination:document.querySelector('nav[aria-label="Pagination des dossiers"]')?.textContent.trim()}));
  await button.click();
  await frame.locator('[data-record-command="back"]').waitFor({state:'visible',timeout:12000});
  await frame.getByRole('heading',{name:'Commande 360',exact:true}).waitFor({state:'visible',timeout:12000});
  const detailScroll=await frame.locator('body').evaluate(()=>window.scrollY);
  await frame.locator('[data-record-command="back"]').click();
  await rows.last().waitFor({state:'visible',timeout:12000});
  await frame.locator('table[data-v44-mobile-order-list] [data-b4-open]:focus').waitFor({timeout:5000});
  const after=await frame.locator('table[data-v44-mobile-order-list] [data-b4-open]:focus').evaluate(el=>({
    offset:el.closest('tr').getBoundingClientRect().top,
    search:document.querySelector('#list-search')?.value,
    tab:document.querySelector('[data-record-tab].on')?.dataset.recordTab,
    pagination:document.querySelector('nav[aria-label="Pagination des dossiers"]')?.textContent.trim()}));
  const pass=detailScroll<=2&&Math.abs(after.offset-before.offset)<=8&&
    before.search===after.search&&before.tab===after.tab&&before.pagination===after.pagination;
  // Do not export search input, references or identity values.
  report.orderReturns.push({role,width,pass,detailScroll,offsetDelta:Math.abs(after.offset-before.offset)});
  if(!pass)report.failures.push({role,width,target:'orders',code:'ORDER_RETURN_CONTEXT_LOST'});
}


async function relayMobileProof(page,role,width) {
  const post=page.frameLocator('iframe[data-v44-mobile-post="relay"]');
  const spaces=post.getByRole('combobox',{name:'Espace relais',exact:true});
  await spaces.waitFor({state:'visible',timeout:12000});
  if(!await spaces.locator('option[value="tracking"]').count()){
    report.unproven.push({role,width,target:'relay',code:'RELAY_TRACKING_NOT_AVAILABLE'});
    return;
  }
  await spaces.selectOption('tracking');
  const slot=post.locator('[data-v44-relay-tracking]');
  await slot.waitFor({state:'visible',timeout:12000});
  await slot.locator('[role=status]').first().filter({hasNotText:'Lecture des commandes…'}).waitFor({timeout:12000});
  const cards=slot.locator('article[data-tracking-order]');
  if(!await cards.count()){
    report.unproven.push({role,width,target:'relay',code:'NO_RELAY_ORDER_FOR_DETAIL'});
    return;
  }
  const first=cards.first();
  await first.locator('summary').click();
  await first.locator('details[open] [data-v44-relay-return]').waitFor({state:'visible'});
  assert.equal(await slot.locator('article[data-tracking-order]:visible').count(),1,'RELAY_DETAIL_NOT_EXCLUSIVE');
  assert.equal(await slot.locator('form').isVisible(),false,'RELAY_LIST_FILTER_VISIBLE_IN_DETAIL');
  await first.locator('[data-v44-relay-return]').click();
  await slot.locator('form').waitFor({state:'visible'});
  assert.equal(await slot.locator('details[open]').count(),0,'RELAY_DETAIL_NOT_CLOSED');
  report.terrain.push({role,width,target:'relay',verdict:'PASS',proof:'TRACKING_DETAIL_RETURN_WITHOUT_IDENTITY'});
}
async function transportMobileProof(page,role,width) {
  const jump=page.getByRole('combobox',{name:'Accéder à un geste',exact:true});
  if(!await jump.isVisible()){
    report.unproven.push({role,width,target:'shipping',code:'TRANSPORT_JUMP_NOT_AVAILABLE'});
    return;
  }
  const scan=page.locator('[data-v44-shipping-mounted] [data-wform="boxScan"]');
  if(!await jump.locator('option[value="boxScan"]').count()){
    report.unproven.push({role,width,target:'shipping',code:'NO_TRANSPORT_SCAN_SECTION'});
    return;
  }
  await jump.selectOption('boxScan');
  await scan.locator('h3:focus').waitFor({timeout:5000});
  assert.equal(await jump.inputValue(),'','TRANSPORT_JUMP_NOT_RESET');
  assert.ok(await scan.locator('[data-w="boxScan"]').isVisible(),'TRANSPORT_NATIVE_GESTURE_MISSING');
  report.terrain.push({role,width,target:'shipping',verdict:'PASS',proof:'JUMP_TO_NATIVE_SCAN_NO_WRITE'});
  await page.evaluate(()=>window.scrollTo(0,0));
}


async function supportMobileProof(page,role,target,width) {
  const item={role,target,width,verdict:'NOT_PROVEN'};
  report.support.push(item);
  if(target==='pilot'){
    const frame=page.frameLocator('[data-v44-workspace="pilot"] iframe');
    const metrics=frame.locator('.v4-pilot > .grid > button[data-km-metric]');
    if(!await metrics.count()){item.reason='PILOT_PRIORITY_NOT_AVAILABLE';return;}
    const rows=await metrics.evaluateAll(nodes=>nodes.map(el=>{
      const r=el.getBoundingClientRect();
      return {x:r.x,y:r.y,width:r.width,height:r.height,hasLabel:!!el.querySelector('.label')?.textContent.trim(),
        hasValue:!!el.querySelector('.value')?.textContent.trim(),hasSource:!!el.querySelector('.muted')?.textContent.trim()};
    }));
    assert.ok(rows.every(row=>row.hasLabel&&row.hasValue&&row.hasSource&&row.height>=44),'PILOT_METRIC_INCOMPLETE');
    assert.ok(rows.every((row,i)=>i===0||row.y>=rows[i-1].y+rows[i-1].height-2),'PILOT_PRIORITY_NOT_VERTICAL');
    item.metrics=rows.length;
  }else if(target==='cash'){
    const frame=page.frameLocator('[data-v44-workspace="cash"] iframe');
    const select=frame.getByRole('combobox',{name:'Rubrique financière',exact:true});
    if(!await select.isVisible()){item.reason='FINANCE_NORMAL_TABS_NOT_AVAILABLE';return;}
    const match=await select.evaluate(el=>{
      const tabs=el.closest('[data-v44-finance-tabs]').nextElementSibling;
      const native=[...tabs.querySelectorAll('button[data-tab]')];
      return native.length===el.options.length&&native.every((b,i)=>b.dataset.tab===el.options[i].value&&
        b.textContent.trim()===el.options[i].textContent.trim()&&b.classList.contains('on')===el.options[i].selected);
    });
    assert.ok(match,'FINANCE_TAB_PROJECTION_MISMATCH');
    item.options=await select.locator('option').count();
  }else if(target==='sourcing'){
    const shell=page.locator('main [data-v44-sourcing]');
    if(!await shell.isVisible()){item.reason='SOURCING_READER_NOT_AVAILABLE';return;}
    const tabs=page.getByRole('navigation',{name:'Rubriques Sourcing',exact:true});
    const original=(await tabs.locator('button.on').textContent())?.trim();
    item.subviews=[];
    try {
      for(const label of ['Sources','Candidats','Portefeuille']){
        const button=tabs.getByRole('button',{name:label,exact:true});
        if(!await button.isVisible()||!await button.isEnabled()){
          item.subviews.push({label,verdict:'NOT_PROVEN',reason:'TAB_UNAVAILABLE'});continue;
        }
        await button.click();
        await tabs.locator('button.on').filter({hasText:label}).waitFor();
        const selector=label==='Sources'?'.sl-source-grid > section.sl-source':'table[data-v44-flat-list]';
        const rows=shell.locator(selector);
        await rows.first().waitFor({state:'visible',timeout:8000}).catch(()=>{});
        const data=await rows.evaluateAll(nodes=>nodes.map(el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,scrollWidth:el.scrollWidth};}));
        if(!data.length){item.subviews.push({label,verdict:'NOT_PROVEN',reason:'NO_POPULATED_LIST'});continue;}
        assert.ok(data.every(row=>row.scrollWidth<=row.w+2),'SOURCING_LIST_OVERFLOW');
        if(label==='Sources')assert.ok(data.every((row,i)=>i===0||row.y>=data[i-1].y+data[i-1].h-2),'SOURCING_SOURCES_NOT_VERTICAL');
        item.subviews.push({label,verdict:'PASS',count:data.length});
      }
    } finally {
      if(original&&await tabs.getByRole('button',{name:original,exact:true}).isVisible()){
        await tabs.getByRole('button',{name:original,exact:true}).click();
        await settle(page);
      }
    }
    if(item.subviews.some(view=>view.verdict!=='PASS')){item.reason='SOURCING_SUBVIEW_NOT_PROVEN';return;}
  }else{item.reason='NOT_A_SUPPORT_SURFACE';return;}
  item.verdict='PASS';
}

async function setup(browser,role,key) {
  const email=process.env['E2E_'+key+'_EMAIL'],password=process.env['E2E_'+key+'_PASSWORD'];
  assert.ok(email&&password,'MISSING_FIXTURE_CREDENTIALS');
  const ctx=await browser.newContext({baseURL:origin,viewport:{width:390,height:844},serviceWorkers:'block',deviceScaleFactor:1});
  const login=await ctx.request.post('/api/auth/login',{data:{email,password},headers:{Origin:origin},...(local?{maxRedirects:0}:{})});
  if(login.status()===429) {
    noteRateLimit(role,'/api/auth/login',login.headers()['retry-after']);
    report.failures.push({role,code:'LOGIN_RATE_LIMITED',status:429,retryAfter:login.headers()['retry-after']||null});
  }
  if(login.status()!==200){await ctx.close();throw Error('LOGIN_FAILED '+login.status());}
  const response=await ctx.request.get('/api/market-delegation/session/capabilities',local?{maxRedirects:0}:{});
  if(response.status()===429)noteRateLimit(role,'/api/market-delegation/session/capabilities',response.headers()['retry-after']);
  if(response.status()!==200){await ctx.close();throw Error('CAPABILITIES_FAILED '+response.status());}
  const caps=await response.json();
  if(caps.role!==role){await ctx.close();throw Error('ROLE_MISMATCH');}
  return {ctx,caps};
}
async function open(ctx,role) {
  const page=await ctx.newPage();
  page.on('pageerror',error=>{
    // Keep exception class and same-origin application script only.
    // Do not export arbitrary messages, tokens or user data.
    const urls=String(error.stack||'').match(/https?:\/\/[^\s)]+/g)||[];
    const source=urls.map(value=>{try{return new URL(value);}catch{return null;}})
      .find(url=>url?.origin===origin && /^\/dashboards\/[a-zA-Z0-9_./-]+\.js(?::\d+){0,2}$/.test(url.pathname));
    const name=['Error','TypeError','ReferenceError','SyntaxError','RangeError','URIError','EvalError'].includes(error.name)?error.name:'OtherError';
    const position=source?.pathname.match(/:(\d+):(\d+)$/);
    report.failures.push({role,code:'PAGE_ERROR',name,source:source?.pathname.replace(/:\d+(?::\d+)?$/,'')||null,
      line:position?Number(position[1]):null,column:position?Number(position[2]):null});
  });
  page.on('response',response=>{
    const u=new URL(response.url());
    if(u.origin!==origin || !['document','xhr','fetch','stylesheet','script'].includes(response.request().resourceType()))return;
    const status=response.status();
    if(status===429)noteRateLimit(role,u.pathname,response.headers()['retry-after']);
    report.requests.push({role,path:u.pathname,status});
    if(status>=400)report.failures.push({role,code:'HTTP_ERROR',path:u.pathname,status,
      ...(status===429?{retryAfter:response.headers()['retry-after']||null}: {})});
  });
  await ctx.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(!['GET','HEAD','OPTIONS'].includes(request.method())) {
      report.failures.push({role,code:'BROWSER_WRITE_BLOCKED',method:request.method(),path:url.pathname});
      return route.abort();
    }
    if(url.origin!==origin&&['http:','https:'].includes(url.protocol)) return route.abort();
    // Known legacy GET writer is excluded from a read-only visual campaign.
    if(url.pathname==='/api/admin/economic/executive') return route.abort();
    // Once saturation is observed, stop issuing new network reads.
    if(rateBlocked)return route.abort();
    return route.continue();
  });
  const r=await page.goto('/admin',{waitUntil:'domcontentloaded',timeout:30000});
  assert.equal(r.headers()['x-admin-generation'],'v44-r0','NOT_V44');
  await page.locator('#v44-r0-curtain').waitFor({state:'detached',timeout:30000});
  assert.ok(await page.locator('#role').isDisabled(),'ROLE_PREVIEW_VISIBLE');
  return page;
}
async function menu(page) {
  const button=page.locator('.km-mobile-bar').getByRole('button',{name:'Menu',exact:true});
  await button.click({timeout:10000});
  await page.locator('#km-mobile-menu[open]').waitFor();
  return page.locator('#km-mobile-menu');
}
async function destinations(page,caps,role) {
  const groups=await page.evaluate(()=>kmNavGroups().map(g=>({label:g.label,keys:g.keys.map(k=>({key:k,label:kmNavLabel(k)}))})));
  const keys=groups.flatMap(g=>g.keys.map(k=>k.key));
  assert.ok(keys.every(k=>caps.destinations.includes(k)),'UNAUTHORIZED_NAVIGATION');
  const d=await menu(page);
  const actual=await d.locator('.km-mobile-menu-list button').allTextContents();
  const wanted=groups.flatMap(g=>g.keys.map(k=>k.label));
  assert.deepEqual(actual.map(s=>s.trim()),wanted.map(s=>s.trim()),'MENU_DESTINATIONS_MISMATCH');
  const missing=caps.destinations.filter(k=>!keys.includes(k));
  if(missing.length)report.failures.push({role,code:'CAPABILITIES_NOT_IN_MENU',missing});
  await capture(page,role+'-390-menu',{role,mobile:true});
  await d.getByRole('button',{name:'Fermer',exact:true}).click();
  return groups;
}
async function select(page,groups,key,mobile=true) {
  checkBudget();
  const group=groups.find(g=>g.keys.some(k=>k.key===key));
  if(!group)return false;
  if(!mobile){
    await page.getByRole('navigation',{name:'Domaines'}).getByRole('button',{name:group.label,exact:true}).click();
    await page.getByRole('navigation',{name:'Rubriques du domaine'}).getByRole('button',{name:group.keys.find(k=>k.key===key).label,exact:true}).click();
    return true;
  }
  const d=await menu(page);
  // Identify the canonical group by its own summary, avoiding ambiguous global labels.
  const summaries=d.locator('summary');
  const index=(await summaries.allTextContents()).findIndex(s=>s.trim()===group.label);
  assert.ok(index>=0,'MISSING_GROUP');
  const item=d.locator('details').nth(index);
  if(!(await item.getAttribute('open')!==null))await item.locator('summary').click();
  await item.getByRole('button',{name:group.keys.find(k=>k.key===key).label,exact:true}).click();
  await d.waitFor({state:'hidden'});
  return true;
}
async function inspectSurface(page,role,target,width) {
  // A rendered heading alone is not evidence of a wired destination.
  const docs=[];
  for(const frame of page.frames()){
    try{
      if(frame!==page.mainFrame() && !(await (await frame.frameElement()).isVisible()))continue;
      const data=await frame.evaluate(isShell=>{
        const visible=el=>!!el.getClientRects().length && getComputedStyle(el).visibility!=='hidden' && getComputedStyle(el).display!=='none';
        const stage=document.querySelector('#integrated-stage');
        const main=isShell&&stage&&visible(stage)?stage:document.querySelector('#main,#app,main')||document.body;
        const anchors=[...main.querySelectorAll('a[href]')].filter(visible).map(el=>{
          const raw=el.getAttribute('href');
          try{
            const u=new URL(raw,document.baseURI);
            return {path:u.pathname,scheme:u.protocol,sameOrigin:u.origin===new URL(document.baseURI).origin,fragmentOnly:raw.startsWith('#'),hasQuery:!!u.search};
          }catch{return {invalid:true};}
        });
        const controls=[...main.querySelectorAll('form input,form select,form textarea,form button,.v4-form input,.v4-form select,.v4-form button')].filter(visible).map(el=>{
          const r=el.getBoundingClientRect();
          return {width:Math.round(r.width),height:Math.round(r.height),type:el.type||el.tagName.toLowerCase()};
        });
        return {path:location.pathname,shell:isShell,visible:visible(main),body:main.innerText.trim().length,
          pending:[...main.querySelectorAll('[data-v44-pending],[role=status]')].filter(visible).some(el=>/^(En cours de raccordement|Poste Expéditions indisponible\.|Chargement des expéditions…)$/u.test(el.innerText.trim())),
          anchors,controls};
      },frame===page.mainFrame());
      docs.push(data);
    }catch{report.unproven.push({role,target,width,code:'VISIBLE_FRAME_NOT_INSPECTABLE'});}
  }
  const safeHtmlRoutes=new Set(['/admin','/admin/pilotage','/admin/commerce','/admin/operations','/admin/orders','/admin/clients','/admin/action-center','/admin/finance','/admin/workspaces/operations','/admin/workspaces/shipping-customs','/admin/workspaces/catalog','/admin/workspaces/accounting','/admin/workspaces/sourcing','/admin/workspaces/purchasing','/admin/workspaces/pricing','/admin/hub','/admin/relais-live']);
  for(const doc of docs){
    // The shell may intentionally contain only an iframe (orders/mobile)
    // or an integrated stage. A nonempty embedded reader is not an empty shell.
    if(!doc.body&&(!doc.shell||!docs.some(other=>!other.shell&&other.visible&&other.body)))
      report.failures.push({role,target,width,code:'EMPTY_VISIBLE_SURFACE',path:doc.path});
    if(doc.pending)report.failures.push({role,target,width,code:'UNCONNECTED_SURFACE',path:doc.path});
    if(width<768)for(const control of doc.controls)if(!['checkbox','radio','hidden'].includes(control.type)&&(control.height<44||control.width<44))report.failures.push({role,target,width,code:'FORM_TOUCH_TARGET_TOO_SMALL',path:doc.path,...control});
    for(const link of doc.anchors){
      let verdict=link.invalid?'INVALID':'INVENTORIED_NOT_ACTIVATED';
      if(link.sameOrigin&&!link.hasQuery&&!link.fragmentOnly&&safeHtmlRoutes.has(link.path)){
        let proof=report.links.find(r=>r.role===role&&r.path===link.path&&r.verdict==='HTTP_ROUTE_OK');
        if(!proof){
          checkBudget();
          const response=await page.request.get(link.path,{maxRedirects:0,timeout:8000});
          const status=response.status(),next=response.headers()['location'];
          if(status===429)noteRateLimit(role,link.path,response.headers()['retry-after']);
          const redirected=next?new URL(next,origin):null;
          if(status===200||([301,302,303,307,308].includes(status)&&redirected?.origin===origin&&safeHtmlRoutes.has(redirected.pathname)))proof={status};
          else report.failures.push({role,target,width,code:'LINK_HTTP_ERROR',path:link.path,status});
        }
        if(proof)verdict='HTTP_ROUTE_OK';
      }
      report.links.push({role,target,width,frame:doc.path,...link,verdict});
      if(link.invalid||link.scheme==='javascript:')report.failures.push({role,target,width,code:'INVALID_LINK'});
    }
  }
  return docs;
}
async function assertDestination(page,role,key,width) {
  await page.waitForFunction(target=>typeof window.kmNavGroups==='function'&&page===target,key,{timeout:10000});
  await settle(page);
  report.navigation.push({role,target:key,width,verdict:'ROUTED'});
}
async function contextLinks(page,caps,groups,role,source,width,mobile) {
  // Only the existing navigation contract is invoked; never click arbitrary
  // buttons, links with undocumented GET semantics or mutation controls.
  const candidates=[];
  for(const frame of page.frames()){
    try{
      if(frame!==page.mainFrame()&&!(await (await frame.frameElement()).isVisible()))continue;
      const rows=await frame.locator('[data-km-nav],.km-context-links button[onclick]').evaluateAll(nodes=>nodes
        .filter(el=>el.getClientRects().length&&getComputedStyle(el).visibility!=='hidden'&&!el.disabled)
        .map(el=>({key:el.getAttribute('data-km-nav')||/^changePage\('([a-z]+)'\)$/.exec(el.getAttribute('onclick')||'')?.[1],
          hook:el.hasAttribute('data-km-nav')?'data':'context'})).filter(x=>x.key));
      for(const row of rows)if(!candidates.some(c=>c.key===row.key&&c.hook===row.hook))candidates.push(row);
    }catch{report.unproven.push({role,source,width,code:'CONTEXT_LINK_INVENTORY_UNAVAILABLE'});}
  }
  for(const {key,hook} of candidates){
    checkBudget();
    // A contextual permission is distinct from the main menu.
    // Still exercise the real click and require proof of routing.
    if(!caps.destinations.includes(key)&&!caps.contextual?.includes(key)){report.failures.push({role,source,width,key,code:'UNAUTHORIZED_VISIBLE_CONTEXT_LINK'});continue;}
    if(key===source)continue;
    try{
      const selector=hook==='data'?'[data-km-nav="'+key+'"]':'.km-context-links button[onclick="changePage(\''+key+'\')"]';
      let link=null;
      for(const frame of page.frames()){
        if(frame!==page.mainFrame()&&!(await (await frame.frameElement()).isVisible()))continue;
        const match=frame.locator(selector+':visible').first();
        if(await match.count()){link=match;break;}
      }
      if(!link)throw Error('CONTEXT_LINK_DISAPPEARED');
      await link.click({timeout:5000});
      await assertDestination(page,role,key,width);
      report.links.push({role,source,target:key,width,hook,verdict:'CLICK_ROUTED'});
    }catch{report.failures.push({role,source,width,key,code:'CONTEXT_LINK_FAILED'});}
    finally{
      if(!(await select(page,groups,source,mobile)))throw Error('SOURCE_RETURN_MISSING');
      await assertDestination(page,role,source,width);
    }
  }
}
(async()=>{
  assert.match(expected, /^[0-9a-f]{40}$/, 'EXPECTED_EXACT_RUNTIME_SHA');
  if(local) {
    assert.equal(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),expected,'LOCAL_CHECKOUT_SHA');
    execFileSync('git',['diff','--quiet','HEAD','--','public/dashboards/v44/bridge/mobile.js','scripts/recette/v44-mobile-readonly.cjs']);
  }
  await version();
  await attestTarget();
  const {rows:[mode]}=await db.query('SHOW default_transaction_read_only');
  assert.equal(mode.default_transaction_read_only,'on');
  const browser=await chromium.launch(local?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:process.env.V44_AUDIT_HEADED!=='1'}:{});
  try {
    for(const [role,key,targets] of profiles) {
      if(rateBlocked){
        report.unproven.push({role,code:'ROLE_BLOCKED_BY_RATE_LIMIT',reason:'No further login attempted after HTTP 429.'});
        continue;
      }
      let ctx;
      try {
        const setupResult=await setup(browser,role,key);ctx=setupResult.ctx;
        const caps=setupResult.caps,page=await open(ctx,role);
        await page.locator('.km-mobile-bar').waitFor({state:'visible',timeout:20000});
        await capture(page,role+'-390-home',{role,mobile:true});
        const groups=await destinations(page,caps,role);
        const market = page.locator('#market');
        if (await market.isVisible() && await market.isEnabled() &&
            await market.locator('option[value="KM"]:not([disabled])').count()) {
          await market.selectOption('KM');
        }
        const inventory=[...new Set([...targets,...groups.flatMap(group=>group.keys.map(item=>item.key))])];
        for(const width of widths)for(const target of inventory)
          report.expectedCells.push({role,target,width});
        for(const width of widths){
          checkBudget();
          const mobile=width<768;
          try {
            await page.setViewportSize({width,height:mobile?844:900});
            // V44's desktop landmark is an aside#nav, not a nav element.
            await page.locator(mobile?'.km-mobile-bar':'#nav[aria-label="Navigation principale"]').waitFor({state:'visible',timeout:12000});
          } catch(e) {
            report.failures.push({role,width,code:'VIEWPORT_NAV_FAILED',message:String(e.message).slice(0,240)});
            await page.screenshot({path:out+'/'+role+'-'+width+'-nav-failed.png',timeout:15000}).catch(()=>{});
            continue;
          }
          for(const target of inventory){
            checkBudget();
            const name=role+'-'+width+'-'+target;
            try{
              const requestStart=report.requests.length;
              if(!(await select(page,groups,target,mobile)))throw Error('EXPECTED_DESTINATION_MISSING');
              await assertDestination(page,role,target,width);
              if(role==='agent_hub'&&target==='hub'||role==='agent_relais'&&target==='relay'){
                const post=page.frameLocator('iframe[data-v44-mobile-post="'+target+'"]');
                await post.locator('#app').filter({hasText:/\S/}).waitFor({state:'visible',timeout:12000});
              }
              await capture(page,name,{role,mobile,destination:target,width});
              const docs=await inspectSurface(page,role,target,width);
              const entry=report.captures[report.captures.length-1];
              entry.surfaces=docs;
              if(local&&mobile)entry.mobileUx=await inspectMobileUx(page,role,target,width);
              if(local&&mobile&&target==='orders')await orderReturnProof(page,role,width);
              if(local&&mobile&&target==='relay'&&role==='agent_relais')await relayMobileProof(page,role,width);
              if(local&&mobile&&target==='shipping'&&role==='agent_transitaire')await transportMobileProof(page,role,width);
              if(local&&mobile&&['pilot','cash','sourcing'].includes(target))await supportMobileProof(page,role,target,width);
              entry.apiReads=report.requests.slice(requestStart).filter(r=>r.path.startsWith('/api/')&&r.status>=200&&r.status<300);
              if(!entry.apiReads.length)report.unproven.push({role,target,width,code:'NO_FRESH_API_READ_OBSERVED',reason:'May be a cached workspace; wiring not inferred.'});
              await contextLinks(page,caps,groups,role,target,width,mobile);
              checkBudget();
              console.log('[CAPTURE] '+name);
            }catch(e){report.failures.push({role,target,width,code:'DESTINATION_PROOF_FAILED',message:String(e.message).slice(0,160)});console.log('[ROUGE] '+name);}
          }
          checkBudget();
          await version();
        }
      } catch(e) {report.failures.push({role,code:'ROLE_PROOF_FAILED',message:String(e.message).slice(0,240)});}
      finally {if(ctx)await ctx.close();}
      if(!rateBlocked)await version();
    }
  } finally {await browser.close();}
  const captured = new Set(report.captures.map(item=>item.destination).filter(Boolean));
  for(const cell of report.expectedCells)if(!report.captures.some(item=>item.role===cell.role&&item.destination===cell.target&&item.width===cell.width))report.failures.push({...cell,code:'MATRIX_CELL_MISSING'});
  if(report.scope.requested.includes('admin'))for(const key of expectedDestinations)for(const width of widths)if(!report.expectedCells.some(cell=>cell.role==='admin'&&cell.target===key&&cell.width===width))report.failures.push({key,width,code:'ADMIN_MATRIX_CELL_NOT_IN_INVENTORY'});
  for(const entry of report.support)if(entry.verdict!=='PASS')report.unproven.push({role:entry.role,target:entry.target,width:entry.width,code:entry.reason||'SUPPORT_PRESENTATION_NOT_PROVEN'});
  report.unproven.push({code:'ARBITRARY_ANCHORS_NOT_EXECUTED',reason:'Only existing navigation contracts and allowlisted HTML GET routes executed; arbitrary anchors remain unproven. No transaction or API/PG parity inferred.'});
  report.coverage = {
    captured:[...captured].sort(),
    missing:(report.scope.full||report.scope.requested.includes('admin')?expectedDestinations:[...new Set(report.expectedCells.map(cell=>cell.target))]).filter(key=>!captured.has(key)),
    globalMissing:expectedDestinations.filter(key=>!captured.has(key)),
  };
  for(const target of report.coverage.missing)report.failures.push({target,code:'DESTINATION_NOT_CAPTURED'});
  for(const role of report.scope.omitted)report.unproven.push({role,code:'ROLE_NOT_SELECTED',reason:'Targeted campaign; never infer global certification.'});
  for(const width of report.scope.omittedWidths)report.unproven.push({width,code:'WIDTH_NOT_SELECTED',reason:'Targeted campaign; never infer global certification.'});
  if(rateBlocked)report.failures.push({code:'CAMPAIGN_RATE_LIMIT_BLOCKED',...rateBlocked});
  assert.equal(report.failures.length,0,'VISUAL_PROOF_HAS_FINDINGS');
})().catch(e=>{report.failures.push({code:'CAMPAIGN_FAILED',message:String(e.message).slice(0,240)});process.exitCode=1;})
.finally(async()=>{fs.writeFileSync(out+'/report.json',JSON.stringify(report,null,2));console.log('RAPPORT '+out+'/report.json');await db.pool.end();});
