/**
 * @e2e hub-v42-pilot.spec.js
 * @feature dashboard + logistics
 * @brief Pilote « maquette = front » : la route /admin/hub-v42 (rendu de la maquette + adaptateur), alimentée par la fixture API issue du seed,
 * comparée pixel à pixel à la maquette d'origine (tableau et dossier PO, rôles Direction et Agent). Activée par PIXEL_V42=1 ; rapport pilote.json.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test } = require('@playwright/test');
const { openMaquette } = require('./pixel-v42/maquette');
const { compare } = require('./pixel-v42/diff');
const { seedToApi } = require('./pixel-v42/api-fixture');
const baseSeed = require('./pixel-v42/fixtures/maquette-seed.json');

const OUT = path.join(__dirname, '..', '..', 'docs', 'recette', 'responsable-hub-v35', 'pixel-v42');
const V42 = path.join(__dirname, '..', '..', 'public', 'dashboards', 'v42');
const ORIGIN = 'http://komerce.test';
const MASK = 'time,.toast,[data-pixel-mask]{visibility:hidden!important}::-webkit-scrollbar{display:none}html{scrollbar-width:none}.scan-test{display:none!important}header,#scanDock{display:none!important}';
const FROZEN = '2026-11-30T09:00:00.000Z';
// Maquette d'origine : open() global ; route V42 : clic réel sur la carte ou la ligne (même markup, closure interne).
const clickOpen = id => p => p.locator(`[data-do="open"][data-id="${id}"]`).first().click({ timeout: 8000 });
const viaArchive = id => async p => { await p.getByRole('button', { name: 'Historique PO' }).click({ timeout: 8000 }); await clickOpen(id)(p); };
const POS = [['po-engagement', 'CM-PO-0143'], ['po-confirmation', 'CG-PO-027B'], ['po-reception-km0142', 'KM-PO-0142'], ['po-reception-km0090', 'KM-PO-0090', true], ['po-reception-cm0088', 'CM-PO-0088', true], ['po-reception-km0091', 'KM-PO-0091', true]];
const SC = [];
for (const [role, me, actor] of [['direction', 'admin', 'direction'], ['agent', 'agent_hub', 'amina']]) {
  SC.push({ id: `${role}/tableau`, me, actor, go: async () => {} });
  for (const [sid, id, arch] of POS) SC.push({ id: `${role}/${sid}`, me, actor, go: arch ? viaArchive(id) : clickOpen(id), goMaq: p => p.evaluate(x => open(x), id) });
}
const only = process.env.PIXEL_V42_ONLY;
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
test.setTimeout(90000);
test.beforeEach(() => { test.skip(!process.env.PIXEL_V42, 'pilote pixel V42 : PIXEL_V42=1'); });
const results = [];
test.afterAll(() => { if (!process.env.PIXEL_V42) return; fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, only ? 'pilote.partiel.json' : 'pilote.json'), JSON.stringify({ viewport: '1440x900@1', resultats: results }, null, 1) + '\n'); });

async function shootApp(page) {
  const clip = await page.evaluate(() => { const rs = [...document.querySelector('#app').children].map(c => c.getBoundingClientRect()).filter(r => r.width && r.height); const x = Math.min(...rs.map(r => r.left)), y = Math.min(...rs.map(r => r.top)); return { x: x + scrollX, y: y + scrollY, width: Math.max(...rs.map(r => r.right)) - x, height: Math.max(...rs.map(r => r.bottom)) - y }; });
  return page.screenshot({ fullPage: true, clip });
}
async function mountV42(page, me, api) {
  await page.clock.setFixedTime(new Date(FROZEN));
  await page.route(ORIGIN + '/**', async route => {
    const u = new URL(route.request().url());
    if (route.request().method() !== 'GET') return route.fulfill({ status: 405, body: 'readonly' });
    if (u.pathname === '/admin/hub-v42') return route.fulfill({ contentType: 'text/html', path: path.join(V42, 'index.html') });
    if (u.pathname.startsWith('/dashboards/v42/')) return route.fulfill({ path: path.join(V42, u.pathname.slice('/dashboards/v42/'.length)) });
    if (u.pathname === '/api/auth/me') return route.fulfill({ json: { id: 'f761a3ed-0000-4000-8000-000000000001', role: me } });
    if (u.pathname === '/api/hub/board') return route.fulfill({ json: api.board });
    if (u.pathname === '/api/hub/dossier') return route.fulfill({ json: api.dossiers[u.searchParams.get('market')] });
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN + '/admin/hub-v42', { waitUntil: 'domcontentloaded' });
  await page.locator('#app .card, #app .lane, #app section').first().waitFor({ timeout: 10000 });
  await page.addStyleTag({ content: MASK });
}
for (const sc of SC.filter(s => !only || s.id.startsWith(only))) {
  test(sc.id, async ({ browser }) => {
    const rec = { id: sc.id, statut: 'mesuré' };
    const c1 = await browser.newContext({ viewport: { width: 1440, height: 900 } }), c2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const pm = await c1.newPage(), pa = await c2.newPage();
      await openMaquette(pm, sc.actor, { state: { ...baseSeed, actor: sc.actor } });
      await (sc.goMaq || sc.go)(pm); await pm.addStyleTag({ content: MASK });
      const bufM = await shootApp(pm);
      await mountV42(pa, sc.me, seedToApi(baseSeed));
      await sc.go(pa); await pa.evaluate(() => document.fonts.ready); await pa.waitForTimeout(900);
      const bufA = await shootApp(pa);
      const slug = sc.id.replace('/', '--');
      Object.assign(rec, compare(bufM, bufA, path.join(OUT, slug + '.pilote.diff.png')));
    } catch (e) { rec.statut = 'état non atteint'; rec.raison = String(e.message).split('\n')[0].slice(0, 200); } finally { await c1.close(); await c2.close(); results.push(rec); }
  });
}
