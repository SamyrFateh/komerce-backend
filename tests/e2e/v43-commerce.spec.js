/**
 * @e2e v43-commerce.spec.js
 * @feature dashboard
 * @brief Commerce V43 (/dashboards/v43/commerce/) : lectures seules (GET /api/admin/dashboard/commerce/market/:code) ; refus par rôle (responsable marché, agent relais : accès refusé, aucun appel) et par marché (403 : « Non disponible ») ;
 * aucun KPI inventé (indicateur sans lecture = « Non certifié » / « Non disponible », jamais zéro) ; aucune écriture, aucun calcul. Fixture dérivée du seed de la référence gelée.
 * Parité pixel contre la page Commerce de la référence : PIXEL_V43=1.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { mountCommerce, commerceFromMaquette } = require('./pixel-v43/app-kpi');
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
  for (const m of ['KM', 'CM']) models[m] = await commerceFromMaquette(p, m);
  await p.close();
});

test('admin : ventes payées, commandes créées et assortiment lus sur le serveur ; un seul GET ; aucun KPI inventé ; aucune écriture', async ({ page }) => {
  const writes = [], reads = [];
  await mountCommerce(page, { role: 'admin', markets: ['KM', 'CM'], models, reads, writes });
  const km = models.KM;
  await expect(page.locator('#main')).toContainText(km.paid);
  await expect(page.locator('.card[data-kpi="orders"]')).toContainText(km.orders);
  for (const [name] of km.products) await expect(page.locator('#main')).toContainText(name);
  await expect(page.locator('.card[data-kpi="pendingPay"]')).toContainText('Non certifié');
  await expect(page.locator('.card[data-kpi="buyers"]')).toContainText('Non disponible');
  await page.locator('#market').selectOption('CM');
  await expect(page.locator('#main')).toContainText(models.CM.paid);
  expect(writes).toEqual([]);
  expect(reads.filter(u => !u.startsWith('/api/market-delegation/') && !/^\/api\/admin\/dashboard\/commerce\/market\/[A-Z]{2}\?period=30$/.test(u))).toEqual([]);
});
test('responsable marché et agent relais : accès refusé, aucune lecture du tableau de bord', async ({ page }) => {
  for (const role of ['market_operator', 'agent_relais']) {
    const reads = [];
    await mountCommerce(page, { role, markets: ['KM'], models, reads, memberships: role === 'market_operator' ? [{ market_code: 'KM', capabilities: ['operations.read'] }] : null });
    await expect(page.locator('[data-v43-denied]')).toBeVisible();
    expect(reads.filter(u => u.includes('/dashboard/'))).toEqual([]);
  }
});
test('marché refusé par le serveur : « Non disponible », jamais un zéro', async ({ page }) => {
  await mountCommerce(page, { role: 'admin', markets: ['KM'], models, deny: ['KM'] });
  await expect(page.locator('#main [data-projection="non-projete"]').first()).toBeVisible();
  await expect(page.locator('#main .card')).toHaveCount(0);
});

const results = [];
const shoot = (p, sel) => p.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }; }, sel).then(clip => p.screenshot({ fullPage: true, clip }));
test('parité pixel commerce', async ({ browser }) => {
  test.skip(!process.env.PIXEL_V43, 'parité pixel V43 : PIXEL_V43=1');
  const c1 = await browser.newContext({ viewport: { width: 1440, height: 900 } }), c2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const pm = await c1.newPage(), pa = await c2.newPage();
    await pm.clock.setFixedTime(new Date(FROZEN)); await pm.goto('file://' + REF);
    await pm.evaluate(() => { role = 'admin'; market = 'KM'; page = 'commerce'; tab = ''; render(); });
    await pa.clock.setFixedTime(new Date(FROZEN)); await mountCommerce(pa, { role: 'admin', markets: ['KM'], models });
    await pa.locator('.v4-kpi').first().waitFor();
    for (const p of [pm, pa]) { await p.addStyleTag({ content: MASK }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(500); }
    const r = compare(await shoot(pm, '#main'), await shoot(pa, '#main'), path.join(OUT, 'commerce--page.diff.png'));
    const contenu = await compareRegion(pm, pa, ':nth-match(#main .grid:has(.v4-kpi), 1)', path.join(OUT, 'commerce--indicateurs.diff.png'));
    results.push({ id: 'commerce/page', statut: 'mesuré', verdict: 'écart à qualifier', ...r, contenu });
  } finally { await c1.close(); await c2.close(); }
});
test.afterAll(() => {
  if (!process.env.PIXEL_V43 || !results.length) return;
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, 'parite.json'); let prev = { resultats: [] };
  try { prev = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { /* premier relevé */ }
  const ids = new Set(results.map(r => r.id));
  fs.writeFileSync(file, JSON.stringify({ ...prev, resultats: prev.resultats.filter(r => !ids.has(r.id)).concat(results) }, null, 2));
});

test('Commerce : actualisation explicite du même marché, une seule relecture et reprise après erreur', async ({ page }) => {
  const reads = [], writes = [], localModels = { KM: { ...models.KM, paid: '101 KMF' } };
  await mountCommerce(page, { role: 'admin', markets: ['KM'], models: localModels, reads, writes });
  const button = page.getByRole('button', { name: 'Actualiser les données', exact: true });
  const paid = page.locator('.card[data-kpi="paid"]');
  await expect(paid).toContainText('101 KMF');
  await expect(button).toBeVisible();
  const business = () => reads.filter(url => url.includes('/dashboard/'));
  const before = business().length;
  localModels.KM.paid = '202 KMF';
  await button.click();
  await expect(paid).toContainText('202 KMF');
  expect(business().length - before).toBe(1);
  expect(business().every(url => url.endsWith('/KM?period=30'))).toBe(true);
  let fail = true;
  await page.route('http://komerce.test/api/admin/dashboard/commerce/market/KM?period=30', route =>
    fail ? route.fulfill({ status: 503, json: { code: 'unavailable' } }) : route.fallback());
  await button.click();
  await expect(page.locator('[data-v43-read-error]')).toBeVisible();
  await expect(paid).toHaveCount(0);
  fail = false;
  localModels.KM.paid = '303 KMF';
  await button.click();
  await expect(paid).toContainText('303 KMF');
  expect(writes).toEqual([]);
});
