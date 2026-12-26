/**
 * @e2e v43-ops.spec.js
 * @feature dashboard
 * @brief Supervision des opérations V43 (/dashboards/v43/ops/) : lectures seules (GET /api/admin/dashboard/operations/market/:code, recensement et détail de la chaîne) ;
 * refus par rôle (responsable marché, agent relais : accès refusé, aucun appel) et par marché (403 : « Non disponible ») ; aucune écriture, aucun calcul.
 * Fixture dérivée du seed de la référence gelée. Parité pixel contre la page Supervision de la référence : PIXEL_V43=1.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { mountOps, opsRowsFromMaquette } = require('./pixel-v43/app-ops');
const { compare, compareRegion } = require('./pixel-v42/diff');

const REF = path.join(__dirname, '..', '..', 'docs', 'recette', 'v43-r1', 'Komerce_V43_R1_centre_documents_notifications.html');
const OUT = process.env.V43_PIXEL_OUT || path.join(__dirname, '..', '..', 'docs', 'recette', 'v43-r1', 'pixel');
const FROZEN = '2026-11-30T09:00:00.000Z';
const MASK = 'time,.toast,[data-pixel-mask]{visibility:hidden!important}::-webkit-scrollbar{display:none}html{scrollbar-width:none}#main>.notice:first-child,#main>.footer{display:none!important}';
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
test.setTimeout(90000);
let models;
test.beforeAll(async ({ browser }) => {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await p.goto('file://' + REF);
  models = {};
  for (const m of ['KM', 'CM']) { await p.evaluate(mm => { role = 'admin'; market = mm; page = 'ops'; render(); }, m); models[m] = await opsRowsFromMaquette(p, m); }
  await p.close();
});
const KPI = k => 'data-kpi="' + k + '"';

test('admin : chaîne lue sur le recensement serveur, détail par phase et par état, aucune écriture', async ({ page }) => {
  const writes = [], reads = [];
  await mountOps(page, { role: 'admin', markets: ['KM', 'CM'], models, reads, writes });
  await expect(page.locator('#main')).toContainText('Où en sont les commandes ?');
  await expect(page.locator('#main')).toContainText(models.KM.rows.length + ' commandes positionnées');
  await expect(page.locator('#market')).toHaveCount(1);
  const phase = page.locator('.ops52-col button.ops52-phase').first();
  await phase.click();
  await expect(page.locator('.ops52-detail')).toContainText('commande(s)');
  expect(reads.some(u => /chain_drill=ORDER&page=1&token=a{32}$/.test(u))).toBe(true);
  await page.locator('.ops52-legend button').nth(2).click();
  await expect(page.locator('.ops52-detail')).toContainText('Action requise');
  await page.locator('#market').selectOption('CM');
  await expect(page.locator('#main')).toContainText(models.CM.rows.length + ' commandes positionnées');
  expect(writes).toEqual([]);
  expect(reads.filter(u => !u.startsWith('/api/market-delegation/') && !u.startsWith('/api/admin/dashboard/operations/market/'))).toEqual([]);
});
test('responsable marché : supervision limitée au marché portant operations.read', async ({ page }) => {
  const reads = [], writes = [];
  await mountOps(page, { role: 'market_operator', markets: ['KM', 'CM'], models, reads, writes,
    memberships: [{ market_code: 'KM', capabilities: ['operations.read'] }, { market_code: 'CM', capabilities: ['client.read'] }] });
  await expect(page.locator('#main')).toContainText(models.KM.rows.length + ' commandes positionnées');
  expect(reads.filter(u => u.includes('/operations/'))).toEqual(['/api/admin/dashboard/operations/market/KM']);
  await expect(page.locator('select#market option[value="CM"]')).toHaveCount(0);
  expect(writes).toEqual([]);
});

for (const role of ['market_operator', 'agent_relais']) {
  test(role + ' sans capacité operations.read : refus sans lecture de supervision', async ({ page }) => {
    const reads = [], writes = [];
    await mountOps(page, { role, markets: ['KM'], models, reads, writes,
      memberships: [{ market_code: 'KM', capabilities: ['client.read'] }] });
    await expect(page.locator('[data-v43-denied]')).toBeVisible();
    expect(reads.filter(u => u.includes('/operations/'))).toEqual([]);
    expect(writes).toEqual([]);
  });
}
test('marché refusé par le serveur : « Non disponible », jamais un zéro', async ({ page }) => {
  await mountOps(page, { role: 'admin', markets: ['KM'], models, deny: ['KM'] });
  await expect(page.locator('#main [data-projection="non-projete"]').first()).toBeVisible();
  await expect(page.locator('#main')).not.toContainText('0 commandes positionnées');
});
test('ancienneté par étape : « Non disponible » (aucun lecteur serveur), aucune valeur de la maquette', async ({ page }) => {
  await mountOps(page, { role: 'admin', markets: ['KM'], models });
  await expect(page.locator('#main section.panel', { hasText: 'Ancienneté par étape' }).locator('tbody tr').first()).toContainText('Non disponible');
  await expect(page.locator('#main')).not.toContainText('6 h');
});

const results = [];
const shoot = (p, sel) => p.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }; }, sel).then(clip => p.screenshot({ fullPage: true, clip }));
for (const sc of [{ id: 'chaîne', phase: null }, { id: 'phase Relais', phase: 'RELAY' }]) {
  test('parité pixel ops/' + sc.id, async ({ browser }) => {
    test.skip(!process.env.PIXEL_V43, 'parité pixel V43 : PIXEL_V43=1');
    const c1 = await browser.newContext({ viewport: { width: 1440, height: 900 } }), c2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const pm = await c1.newPage(), pa = await c2.newPage();
      await pm.clock.setFixedTime(new Date(FROZEN)); await pm.goto('file://' + REF);
      await pm.evaluate(() => { role = 'admin'; market = 'KM'; page = 'ops'; tab = ''; render(); });
      await pa.clock.setFixedTime(new Date(FROZEN)); await mountOps(pa, { role: 'admin', markets: ['KM'], models });
      await pa.locator('.ops52-flow').waitFor();
      if (sc.phase) { await pm.evaluate(() => opsSelect52('RELAY', null)); await pa.locator('.ops52-col button.ops52-phase', { hasText: 'Relais' }).first().click(); await pa.locator('.ops52-detail').waitFor(); }
      for (const p of [pm, pa]) { await p.addStyleTag({ content: MASK }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(500); }
      const slug = 'ops--' + sc.id.replace(/[^\w]+/g, '-');
      const raw = compare(await shoot(pm, '#main'), await shoot(pa, '#main'), path.join(OUT, slug + '.diff.png'));
      const contenu = await compareRegion(pm, pa, (sc.phase ? '.ops52-detail' : '.ops52-flow'), path.join(OUT, slug + '--contenu.diff.png'));
      results.push({ id: 'ops/' + sc.id, statut: 'mesuré', verdict: 'écart à qualifier', ...raw, contenu });
    } finally { await c1.close(); await c2.close(); }
  });
}
test.afterAll(() => {
  if (!process.env.PIXEL_V43 || !results.length) return;
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, 'parite.json'); let prev = { resultats: [] };
  try { prev = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { /* premier relevé */ }
  const ids = new Set(results.map(r => r.id));
  fs.writeFileSync(file, JSON.stringify({ ...prev, resultats: prev.resultats.filter(r => !ids.has(r.id)).concat(results) }, null, 2));
});
