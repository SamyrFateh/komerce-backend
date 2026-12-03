/**
 * @e2e v43-hub.spec.js
 * @feature dashboard
 * @brief Hub V43 (module embarqué de la référence gelée, servi par /dashboards/v43/hub/) : rendu depuis les lectures serveur, refus par la projection de
 * capacités, aucun geste simulé (« Indisponible »), aucune écriture. Parité pixel contre le module de la référence : PIXEL_V43=1.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { openMaquette, extractSeed } = require('./pixel-v43/maquette-hub');
const { mountHub } = require('./pixel-v43/app-hub');
const { compare } = require('./pixel-v42/diff');

const OUT = path.join(__dirname, '..', '..', 'docs', 'recette', 'v43-r1', 'pixel');
const MASK = 'time,.toast,[data-pixel-mask]{visibility:hidden!important}::-webkit-scrollbar{display:none}html{scrollbar-width:none}header,#scanDock,.scannerbar{display:none!important}';
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
test.setTimeout(90000);
let seed;
test.beforeAll(async ({ browser }) => {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await openMaquette(p, { actor: 'direction', market: 'ALL', consultation: true });
  seed = await extractSeed(p); await p.close();
});

test('admin : Hub rendu depuis les lectures serveur, consultation, aucune écriture', async ({ page }) => {
  const writes = [];
  await mountHub(page, { role: 'admin', seed, writes });
  await expect(page.locator('#app .lane').first()).toBeVisible();
  await expect(page.locator('#app')).toContainText('Hub');
  expect(await page.locator('#app [data-do]:visible').count()).toBeGreaterThan(0);
  expect(writes).toEqual([]);
});
test('agent Hub : un geste non relié répond « Indisponible », rien n\'est modifié', async ({ page }) => {
  const writes = [];
  await mountHub(page, { role: 'agent_hub', seed, writes });
  await expect(page.locator('#app .lane').first()).toBeVisible();
  const before = await page.locator('#app').innerHTML();
  await page.evaluate(() => { const b = document.createElement('button'); b.dataset.do = 'v14-purchase-confirm'; b.dataset.id = 'CM-PO-0151'; b.id = 'probe'; document.querySelector('#app').append(b); b.click(); b.remove(); });
  await expect(page.locator('#toast')).toContainText('Indisponible');
  expect(await page.locator('#app').innerHTML()).toBe(before);
  expect(writes).toEqual([]);
});
test('rôle sans destination Hub (agent relais) : refus, aucune lecture du tableau', async ({ page }) => {
  const reads = [];
  page.on('request', r => { if (r.url().includes('/api/hub/')) reads.push(r.url()); });
  await mountHub(page, { role: 'agent_relais', seed });
  await expect(page.locator('#app')).toContainText('Poste non disponible');
  expect(reads).toEqual([]);
});

const results = [];
test.afterAll(() => {
  if (!process.env.PIXEL_V43 || !results.length) return;
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, 'parite.json'); let prev = { resultats: [] };
  try { prev = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const keep = (prev.resultats || []).filter(r => !results.some(n => n.id === r.id));
  fs.writeFileSync(file, JSON.stringify({ ...prev, viewport: '1440x900@1', resultats: [...keep, ...results] }, null, 1) + '\n');
});
const shoot = p => p.evaluate(() => { const rs = [...document.querySelector('#app').children].map(c => c.getBoundingClientRect()).filter(r => r.width && r.height);
  const x = Math.min(...rs.map(r => r.left)), y = Math.min(...rs.map(r => r.top)); return { x: x + scrollX, y: y + scrollY, width: Math.max(...rs.map(r => r.right)) - x, height: Math.max(...rs.map(r => r.bottom)) - y }; })
  .then(clip => p.screenshot({ fullPage: true, clip }));
for (const [id, role, ctx] of [['hub/direction-tableau', 'admin', { actor: 'direction', market: 'ALL', consultation: true }], ['hub/agent-tableau', 'agent_hub', { actor: 'amina', market: 'ALL', consultation: false }]]) {
  test('parité pixel ' + id + ' (module V43)', async ({ browser }) => {
    test.skip(!process.env.PIXEL_V43, 'parité pixel V43 : PIXEL_V43=1');
    const c1 = await browser.newContext({ viewport: { width: 1440, height: 900 } }), c2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const pm = await c1.newPage(), pa = await c2.newPage();
      await openMaquette(pm, ctx);
      const { FROZEN } = require('./pixel-v43/maquette-hub'); await pa.clock.setFixedTime(new Date(FROZEN));
      await mountHub(pa, { role, seed });
      await pa.locator('#app .lane').first().waitFor();
      for (const p of [pm, pa]) { await p.addStyleTag({ content: MASK }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(700); }
      const r = compare(await shoot(pm), await shoot(pa), path.join(OUT, id.replace('/', '--') + '.diff.png'));
      results.push({ id, statut: 'mesuré', ...r });
    } finally { await c1.close(); await c2.close(); }
  });
}
