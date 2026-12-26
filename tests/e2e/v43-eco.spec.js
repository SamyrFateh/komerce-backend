/**
 * @e2e v43-eco.spec.js
 * @feature dashboard
 * @brief Prix & économie V43 (ECO V13, /dashboards/v43/eco/) : lectures seules, six centres, résultat, FX, consolidation, refacturation EUR/XAF ; refus (rôle non habilité,
 * marché hors délégation, lecture refusée = « Non disponible ») ; aucune écriture. Parité pixel contre le module ECO V13 embarqué de la référence gelée : PIXEL_V43=1.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { mount } = require('./pixel-v43/app-eco-finance');
const { ecoHtml } = require('./pixel-v43/maquette-hub');
const { seed } = require('./pixel-v43/seed-eco');
const { compare } = require('./pixel-v42/diff');

const REF = path.join(__dirname, '..', '..', 'docs', 'recette', 'v43-r1', 'Komerce_V43_R1_centre_documents_notifications.html');
const OUT = path.join(__dirname, '..', '..', 'docs', 'recette', 'v43-r1', 'pixel');
const FROZEN = '2026-11-30T09:00:00.000Z';
const MASK = 'time,.toast,[data-pixel-mask]{visibility:hidden!important}::-webkit-scrollbar{display:none}html{scrollbar-width:none}body>header{display:none!important}';
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
test.setTimeout(90000);
const tab = (page, label) => page.locator('#tabs button, #extra button', { hasText: label }).first().click();

test('admin : six centres, résultat et FX du serveur, consolidation, Hub, aucune écriture', async ({ page }) => {
  const writes = [], reads = [];
  await mount(page, 'eco', { role: 'admin', writes, reads });
  await expect(page.locator('#root')).toContainText('Situation économique');
  await expect(page.locator('#root')).toContainText('Provisoire');
  await tab(page, 'Centres de coûts');
  for (const c of ['Achats de marchandises', 'Logistique', 'Marketing et acquisition', 'Commercialisation et encaissement', 'Service après-vente', 'Structure et fonctionnement']) await expect(page.locator('#root')).toContainText(c);
  await expect(page.locator('#root [data-projection="non-projete"]').first()).toBeVisible();
  await tab(page, 'Activité'); await page.locator('.contextlinks button', { hasText: 'Activité du Hub' }).click(); await expect(page.locator('#root')).toContainText('Charges / achats constatés');
  await tab(page, 'Rentabilité');
  await page.locator('#other-actions summary', { hasText: 'Taux de change et consolidation' }).click();
  await expect(page.locator('#other-actions')).toContainText('Parité fixe gouvernée');
  await tab(page, 'Refacturation interne');
  await expect(page.locator('#root')).toContainText('48');
  await expect(page.locator('#root')).toContainText('31');
  await tab(page, 'Règles d’imputation');
  await expect(page.locator('#root')).toContainText('Personnel Hub');
  expect(writes).toEqual([]);
  expect(reads.every(u => u.startsWith('/api/market-delegation/session/capabilities') || u.startsWith('/api/admin/workspaces/pricing/') || u.startsWith('/api/admin/market-settlements/markets/'))).toBe(true);
});
test('responsable marché : son marché seul, pas de groupe ni de refacturation ; marché hors délégation sans appel', async ({ page }) => {
  const reads = [];
  await mount(page, 'eco', { role: 'market_operator', markets: ['CM'], reads });
  await expect(page.locator('#scope option')).toHaveCount(1);
  await expect(page.locator('#root')).toContainText('Situation économique');
  await tab(page, 'Refacturation interne');
  await expect(page.locator('#root [data-projection="non-projete"]')).toBeVisible();
  expect(reads.some(u => u.includes('market-settlements') || u.includes('/cost-centers?') && !u.includes('/market/CM/'))).toBe(false);
});
test('rôle non habilité (agent Hub) : accès refusé, aucune lecture économique', async ({ page }) => {
  const reads = [];
  await mount(page, 'eco', { role: 'agent_hub', reads });
  await expect(page.locator('[data-v43-denied]')).toBeVisible();
  expect(reads.filter(u => !u.includes('capabilities'))).toEqual([]);
});
test('lecture refusée par le serveur : « Non disponible », jamais de valeur', async ({ page }) => {
  await mount(page, 'eco', { role: 'admin', deny: { prefix: '/api/admin/workspaces/pricing/' } });
  await expect(page.locator('#root [data-projection="non-projete"]')).toBeVisible();
  await expect(page.locator('#root')).not.toContainText('Provisoire');
});

const results = [];
const shoot = p => p.evaluate(() => { const r = document.querySelector('.workspace').getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }; }).then(clip => p.screenshot({ fullPage: true, clip }));
for (const [id, label] of [['eco/vue-ensemble', 'Vue d’ensemble'], ['eco/centres', 'Centres de coûts'], ['eco/activite', 'Activité'], ['eco/rentabilite', 'Rentabilité'], ['eco/refacturation', 'Refacturation'], ['eco/regles', 'Règles d’imputation']]) {
  test('parité pixel ' + id, async ({ browser }) => {
    test.skip(!process.env.PIXEL_V43, 'parité pixel V43 : PIXEL_V43=1');
    const c1 = await browser.newContext({ viewport: { width: 1440, height: 900 } }), c2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const pm = await c1.newPage(), pa = await c2.newPage();
      await pm.clock.setFixedTime(new Date(FROZEN)); await pm.setContent(ecoHtml());
      await pa.clock.setFixedTime(new Date(FROZEN)); await mount(pa, 'eco', { role: 'admin', markets: seed.markets.map(m => m.code) });
      await pa.locator('#tabs button').first().waitFor();
      for (const p of [pm, pa]) { await p.locator('#tabs button, #extra button', { hasText: label }).first().click(); await p.addStyleTag({ content: MASK }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(500); }
      const r = compare(await shoot(pm), await shoot(pa), path.join(OUT, id.replace('/', '--') + '.diff.png'));
      results.push({ id, statut: 'mesuré', ...r });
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

test('ECO : menu compact et règles lisibles sur mobile, tablette et desktop sans écriture', async ({ page }) => {
  const writes = [];
  await page.setViewportSize({ width: 390, height: 844 });
  await mount(page, 'eco', { role: 'admin', writes });
  await expect(page.locator('#root')).toContainText('Situation économique');
  await tab(page, 'Règles d’imputation');
  await expect(page.locator('#root')).toContainText('Personnel Hub');
  const menu = page.locator('#tabs[aria-label="Navigation économique"]');
  const rows = page.locator('#root .rule-table tbody tr');
  await expect(rows.first().locator('td')).toHaveCount(5);
  for (const width of [390, 900, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(rows.first().locator('td').nth(2)).toHaveCSS('text-align', 'left');
    if (width === 390) {
      await expect(menu).toHaveCSS('display', 'grid');
      await expect(rows.first()).toHaveCSS('display', 'grid');
      expect(await menu.locator('button').first().evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
      expect(await page.locator('#root .rule-table').evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    } else {
      await expect(rows.first()).toHaveCSS('display', 'table-row');
    }
    await expect(rows.first().locator('td').nth(4)).toBeVisible();
  }
  expect(writes).toEqual([]);
});
