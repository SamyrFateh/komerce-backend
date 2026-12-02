/**
 * @e2e v43-shell-pixel.spec.js
 * @feature dashboard
 * @brief Parité pixel du shell V43 (en-tête + navigation horizontale) contre la référence gelée, et du Hub servi par V43 contre la maquette
 * V42 dont il reprend le rendu. Activée par PIXEL_V43=1 ; n'écrit rien (ni capture ni rapport) sans ce drapeau. Fixture dérivée du seed, tests seulement.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test } = require('@playwright/test');
const { openMaquette } = require('./pixel-v42/maquette');
const { compare } = require('./pixel-v42/diff');
const { seedToApi } = require('./pixel-v42/api-fixture');
const { capsResponse } = require('./v43-capabilities-fixture');
const baseSeed = require('./pixel-v42/fixtures/maquette-seed.json');

const ROOT = path.join(__dirname, '..', '..');
const V43 = path.join(ROOT, 'public', 'dashboards', 'v43');
const REF = path.join(ROOT, 'docs', 'recette', 'v43-r1', 'Komerce_V43_R1_centre_documents_notifications.html');
const OUT = path.join(ROOT, 'docs', 'recette', 'v43-r1', 'pixel');
const ORIGIN = 'http://komerce.test';
const FROZEN = '2026-11-30T09:00:00.000Z';
// Exclusions documentées : textes propres à la session serveur (étiquette, sélecteurs, compteurs), remplaçant le prototype.
const MASK = 'time,.toast,[data-pixel-mask]{visibility:hidden!important}::-webkit-scrollbar{display:none}html{scrollbar-width:none}body>header .profile,body>header .tag,body>header select,body>header #market-label,body>header #exception-shortcut{visibility:hidden!important}';
const results = [];
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
test.setTimeout(90000);
test.beforeEach(() => { test.skip(!process.env.PIXEL_V43, 'parité pixel V43 : PIXEL_V43=1'); });
test.afterAll(() => { if (!process.env.PIXEL_V43) return; fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'parite.json'), JSON.stringify({ viewport: '1440x900@1', resultats: results }, null, 1) + '\n'); });

async function route(page, me, entry) {
  const api = seedToApi(baseSeed);
  await page.clock.setFixedTime(new Date(FROZEN));
  await page.route(ORIGIN + '/**', async r => {
    const u = new URL(r.request().url());
    if (r.request().method() !== 'GET') return r.fulfill({ status: 405, body: 'readonly' });
    if (u.pathname === '/admin/v43') return r.fulfill({ contentType: 'text/html', path: path.join(V43, 'index.html') });
    if (u.pathname.startsWith('/dashboards/v43/')) return r.fulfill({ path: path.join(V43, u.pathname.slice('/dashboards/v43/'.length)) });
    if (u.pathname === '/api/auth/me') return r.fulfill({ json: { id: 'f761a3ed-0000-4000-8000-000000000001', role: me } });
    if (u.pathname === '/api/market-delegation/session/capabilities') { const c = capsResponse(me); return r.fulfill({ status: c.status, json: c.json }); }
    if (u.pathname === '/api/hub/board') return r.fulfill({ json: api.board });
    if (u.pathname === '/api/hub/dossier') return r.fulfill({ json: api.dossiers[u.searchParams.get('market')] });
    return r.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN + entry, { waitUntil: 'domcontentloaded' });
}
async function record(id, fn) {
  const rec = { id, statut: 'mesuré' };
  try { Object.assign(rec, await fn()); } catch (e) { rec.statut = 'état non atteint'; rec.raison = String(e.message).split('\n')[0].slice(0, 200); } finally { results.push(rec); }
  if (rec.statut !== 'mesuré') throw new Error(rec.raison);
}
const slug = id => id.replace('/', '--');

test('shell : en-tête + navigation horizontale (admin, Pilotage)', async ({ browser }) => {
  await record('shell/admin-pilotage', async () => {
    const c1 = await browser.newContext({ viewport: { width: 1440, height: 900 } }), c2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const pm = await c1.newPage(), pa = await c2.newPage();
      await pm.clock.setFixedTime(new Date(FROZEN)); await pm.goto('file://' + REF);
      await route(pa, 'admin', '/admin/v43');
      await pa.locator('#nav .km-domains button').first().waitFor();
      for (const p of [pm, pa]) { await p.addStyleTag({ content: MASK }); await p.evaluate(() => document.fonts.ready); }
      const clip = await pm.evaluate(() => { const h = document.querySelector('body>header').getBoundingClientRect(), n = document.querySelector('#nav').getBoundingClientRect(); return { x: 0, y: 0, width: 1440, height: Math.ceil(n.bottom) }; });
      const bufM = await pm.screenshot({ clip }), bufA = await pa.screenshot({ clip });
      return compare(bufM, bufA, path.join(OUT, slug('shell/admin-pilotage') + '.diff.png'));
    } finally { await c1.close(); await c2.close(); }
  });
});

test('Hub : page servie par V43 (/dashboards/v43/hub/) contre la maquette V42, direction, tableau', async ({ browser }) => {
  await record('hub/direction-tableau', async () => {
    const c1 = await browser.newContext({ viewport: { width: 1440, height: 900 } }), c2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const pm = await c1.newPage(), pa = await c2.newPage();
      await openMaquette(pm, 'direction', { state: { ...baseSeed, actor: 'direction' } }); await pm.addStyleTag({ content: MASK });
      await route(pa, 'admin', '/dashboards/v43/hub/index.html');
      await pa.locator('#app .card, #app .lane, #app section').first().waitFor({ timeout: 10000 });
      await pa.addStyleTag({ content: MASK + 'header,#scanDock{display:none!important}' }); await pa.evaluate(() => document.fonts.ready); await pa.waitForTimeout(900);
      const shoot = p => p.evaluate(() => { const rs = [...document.querySelector('#app').children].map(c => c.getBoundingClientRect()).filter(r => r.width && r.height); const x = Math.min(...rs.map(r => r.left)), y = Math.min(...rs.map(r => r.top)); return { x: x + scrollX, y: y + scrollY, width: Math.max(...rs.map(r => r.right)) - x, height: Math.max(...rs.map(r => r.bottom)) - y }; }).then(clip => p.screenshot({ fullPage: true, clip }));
      return compare(await shoot(pm), await shoot(pa), path.join(OUT, slug('hub/direction-tableau') + '.diff.png'));
    } finally { await c1.close(); await c2.close(); }
  });
});
