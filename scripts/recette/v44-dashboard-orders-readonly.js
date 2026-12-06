'use strict';
/**
 * @komerce-arch-lite
 * @role v44-orders-independent-staging-proof
 * @domain dashboard
 * @layer e2e
 * @owner backend-core
 * @purpose Read-only PostgreSQL facts -> API pagination -> visible V44 orders.
 * @impact-areas dashboard, permissions, staging-only
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { chromium } = require('playwright');
const db = require('../../db');
const { confirmTarget } = require('./target-guard');
const origin = 'https://komerce-backend-production.up.railway.app';
const runtime = 'ec54ad23e7f309126c133e9f5ed2fba66f109052';
const report = { runtime, status: 'NOT_PROVEN', role: 'admin', business_writes: false, results: [], limits: ['UI first and second pages; API all pages; no other blocking causes than sourcing in current contract', 'market operator isolation and other dashboards not covered'] };
const queues = { all: 'Toutes', blocked: 'Bloquées', pending: 'Paiement en attente', history: 'Historique' };
const terminal = new Set(['cancelled', 'collected', 'refunded']);
const save = () => fs.writeFileSync('v44-orders-proof.json', JSON.stringify(report, null, 2));
async function snapshot() {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows } = await client.query(`SELECT o.reference, o.status, o.payment_status, o.sourcing_blocked,
      o.simulation_scope, m.code AS market_code,
      (SELECT SUM(i.quantity) FROM order_items i WHERE i.order_id=o.id) AS units
      FROM orders o LEFT JOIN markets m ON m.id=o.market_id
      ORDER BY o.created_at DESC,o.id DESC`);
    return rows;
  } finally { await client.query('ROLLBACK'); client.release(); }
}
const digest = rows => createHash('sha256').update(JSON.stringify(rows)).digest('hex');
function expected(rows, scope, queue, search = '') {
  return rows.filter(o => o.simulation_scope === null && (scope === 'ALL' || o.market_code === scope)
    && String(o.reference).toLowerCase().includes(search.toLowerCase())
    && (queue === 'all' || (queue === 'history' && o.status === 'collected')
      || (queue === 'pending' && o.payment_status === 'pending' && !terminal.has(o.status))
      || (queue === 'blocked' && o.payment_status === 'paid' && o.sourcing_blocked === true && !terminal.has(o.status))))
    .map(o => ({ reference: o.reference, status: o.status, market_code: o.market_code,
      sourcing_blocked: o.sourcing_blocked, units: o.units === null ? null : Number(o.units) }));
}
function url(scope, queue, page, search = '') {
  return '/api/admin/dashboard/orders' + (scope === 'ALL' ? '' : '/market/' + scope)
    + '?' + new URLSearchParams({ view: 'records', queue, page: String(page), search });
}
async function apiPage(context, scope, queue, page, rows, search = '') {
  const response = await context.request.get(url(scope, queue, page, search));
  assert.equal(response.status(), 200, 'ORDERS_API_HTTP');
  const data = await response.json();
  assert.equal(data.scope?.mode, scope === 'ALL' ? 'global' : 'market', 'SCOPE_MODE');
  if (scope !== 'ALL') assert.equal(data.scope.market.code, scope, 'SCOPE_MARKET');
  assert.equal(data.pagination.total, rows.length, 'TOTAL');
  assert.equal(data.pagination.page, page, 'PAGE');
  assert.equal(data.pagination.page_size, 25, 'PAGE_SIZE');
  assert.equal(data.pagination.total_pages, Math.ceil(rows.length / 25), 'TOTAL_PAGES');
  const actual = data.orders.map(o => ({ reference: o.reference, status: o.status, market_code: o.market_code,
    sourcing_blocked: o.sourcing_blocked, units: o.units === null ? null : Number(o.units) }));
  assert.ok(JSON.stringify(actual) === JSON.stringify(rows.slice((page - 1) * 25, page * 25)), 'API_ROWS_DIFFER');
}
async function uiPage(browserPage, scope, queue, rows, page = 1) {
  const wanted = rows.slice((page - 1) * 25, page * 25).map(o => [
    o.reference, o.market_code ?? 'Non projeté', queue === 'blocked' ? 'Bloquée · sourcing' : o.status,
    o.units === null ? 'Non projeté' : String(o.units)]);
  await browserPage.waitForFunction(({wanted, label, page, scopeLabel, totalPages}) => {
    const doc = document.querySelector('[data-v44-workspace="orders"] iframe')?.contentDocument;
    if (!doc) return false;
    const result = doc.querySelector('[data-record-results]');
    const active = doc.querySelector('[data-record-tab].on');
    if (![...doc.querySelectorAll('.heading .pill')].some(el=>el.textContent.trim()===scopeLabel)) return false;
    if (!result || active?.textContent.trim() !== label) return false;
    const observed = [...result.querySelectorAll('tbody tr')].map(tr => [...tr.querySelectorAll('td')].slice(0,4).map(td=>td.textContent.trim()));
    const pagination = result.parentElement.querySelector('[aria-label="Pagination des dossiers"]');
    return JSON.stringify(observed) === JSON.stringify(wanted)
      && doc.querySelector('#match-count')?.textContent.trim() === wanted.length + ' dossier(s) affiché(s)'
      && (wanted.length > 0 || result.textContent.includes('Aucun résultat.'))
      && (totalPages > 1 ? Boolean(pagination?.textContent.includes('Page '+page+' sur '+totalPages)) : !pagination);
  }, {wanted, label: queues[queue], page, totalPages: Math.ceil(rows.length/25), scopeLabel: scope==='ALL'?'Tous les marchés autorisés':'Marché '+scope}, {timeout: 20000});
}
async function run() {
  assert.equal(process.env.STAGING_BASE_URL, origin);
  assert.ok((await confirmTarget({db})).confirmed, 'STAGING_DB_IDENTITY');
  assert.equal((await db.query('SHOW default_transaction_read_only')).rows[0].default_transaction_read_only, 'on');
  const version = async () => {
    const res = await fetch(origin+'/health/version', {signal: AbortSignal.timeout(10000)});
    assert.equal(res.status,200); assert.equal((await res.json()).commit, runtime,'STAGING_SHA');
  };
  await version();
  const before = await snapshot();
  const m01 = before.find(o => o.reference === 'K2O7M8Q');
  assert.ok(m01, 'M01_MISSING');
  assert.equal(m01.status,'collected','M01_NOT_COLLECTED');
  report.m01 = {reference:'K2O7M8Q', market:m01.market_code, status:m01.status, simulation_excluded:m01.simulation_scope !== null};
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({baseURL:origin,viewport:{width:1440,height:900}});
    const login = await context.request.post('/api/auth/login',{data:{email:process.env.E2E_ADMIN_EMAIL,password:process.env.E2E_ADMIN_PASSWORD},headers:{Origin:origin}});
    assert.equal(login.status(),200,'ADMIN_LOGIN');
    const capsRes = await context.request.get('/api/market-delegation/session/capabilities');
    assert.equal(capsRes.status(),200);
    const caps = await capsRes.json();
    assert.equal(caps.role,'admin');assert.equal(caps.central,true);assert.ok(caps.destinations.includes('orders'));
    const scopes = ['ALL',...['KM','CM','CG'].filter(code=>caps.markets.some(m=>m.market_code===code))];
    for (const code of ['KM','CM','CG']) if (!scopes.includes(code)) report.results.push({scope:code,verdict:'NOT_PROVEN',reason:'market not authorized'});
    // Only the audited read endpoints are allowed from the browser. The landing dashboard
    // can attempt other GETs; these are deliberately blocked, not counted as coverage.
    await context.route('**/*', route => {
      const req=route.request(), u=new URL(req.url());
      if (u.origin!==origin) return route.abort();
      if (!['GET','HEAD','OPTIONS'].includes(req.method())) return route.abort();
      if (u.pathname.startsWith('/api/') && !['/api/auth/me','/api/market-delegation/session/capabilities'].includes(u.pathname)
        && !/^\/api\/admin\/dashboard\/orders(?:\/market\/[A-Z]{2})?$/.test(u.pathname)) return route.abort();
      return route.continue();
    });
    const page=await context.newPage();
    const response=await page.goto('/admin');
    assert.equal(response.headers()['x-admin-generation'],'v44-r0');
    await page.getByRole('navigation',{name:'Domaines'}).getByRole('button',{name:'Dossiers',exact:true}).click();
    await page.getByRole('navigation',{name:'Rubriques du domaine'}).getByRole('button',{name:'Commandes',exact:true}).click();
    // The bridge re-mounts the iframe when the market changes. Resolve it lazily.
    const frame=page.frameLocator('[data-v44-workspace="orders"] iframe');
    await frame.locator('#list-search').waitFor();
    for (const scope of scopes) {
      if (scope!=='ALL') await page.locator('#market').selectOption(scope);
      await uiPage(page,scope,'all',expected(before,scope,'all'));
      for (const queue of Object.keys(queues)) {
        const row={scope,queue,verdict:'NOT_PROVEN'};report.results.push(row);
        try {
          const wanted=expected(before,scope,queue);
          row.postgresql_total=wanted.length;
          const pages=Math.max(1,Math.ceil(wanted.length/25));
          assert.ok(pages<=200,'API_PAGE_BUDGET_EXCEEDED');
          for(let n=1;n<=pages;n++) await apiPage(context,scope,queue,n,wanted);
          row.api_pages=pages;row.api_total=wanted.length;
          // Returning to first page before each queue: select the queue; if it is
          // already selected after a scope change its loadList starts at page 1.
          await frame.locator('[data-record-tab='+JSON.stringify(queues[queue])+']').click();
          await uiPage(page,scope,queue,wanted);
          row.ui_pages=1;
          if(pages>1) {
            await frame.locator('[data-record-command="next"]').click();
            await uiPage(page,scope,queue,wanted,2);
            row.ui_pages=2;
          }
          row.verdict='PASS';
        } catch(e) {row.verdict='FAIL';row.reason=String(e.code||e.message).slice(0,160);}
        save();
      }
    }
    await page.locator('#market').selectOption('KM');
    await frame.locator('[data-record-tab="Toutes"]').click();
    const search=frame.locator('#list-search');
    const searchResponse=page.waitForResponse(res=>{const u=new URL(res.url());return u.pathname==='/api/admin/dashboard/orders/market/KM'&&u.searchParams.get('search')==='K2O7M8Q'&&res.status()===200;});
    await search.fill('K2O7M8Q');
    await searchResponse;
    const wanted=expected(before,'KM','all','K2O7M8Q');
    const row={scope:'KM',queue:'all',search:'K2O7M8Q',postgresql_total:wanted.length,verdict:'NOT_PROVEN'};
    report.results.push(row);
    try {
      await apiPage(context,'KM','all',1,wanted,'K2O7M8Q');
      await uiPage(page,'KM','all',wanted);
      row.api_total=wanted.length;row.ui_total=wanted.length;row.verdict='PASS';
    } catch(e) {row.verdict='FAIL';row.reason=String(e.code||e.message).slice(0,160);}
    await version();
    const after=await snapshot();
    report.snapshot_stable=digest(before)===digest(after);
    assert.ok(report.snapshot_stable,'ORDER_POPULATION_CHANGED_DURING_READ');
    report.pagination_exercised=report.results.some(row=>row.ui_pages>1);
    report.nonempty_queues=report.results.filter(row=>row.postgresql_total>0).length;
    report.status=report.results.every(row=>row.verdict==='PASS')?'PASS_ORDERS_SCOPE_ONLY':'FAIL_OR_NOT_PROVEN';
    if(report.status!=='PASS_ORDERS_SCOPE_ONLY') process.exitCode=1;
  } finally {await browser.close();}
}
run().catch(e=>{report.status='FAIL_OR_NOT_PROVEN';report.reason=String(e.code||e.message).slice(0,160);process.exitCode=1;})
  .finally(async()=>{save();await db.pool.end();});
