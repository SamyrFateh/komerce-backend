/**
 * @e2e v43-shipping.spec.js
 * @feature dashboard
 * @brief Expéditions & douane V43 (/dashboards/v43/shipping/) : lecture seule (GET /api/admin/workspaces/shipping-customs/market/:code) ; refus par rôle (responsable marché, agent relais :
 * accès refusé, aucun appel) et par marché (403 : « Non disponible ») ; vue Transitaire minimale (onglets de coûts et de preuves absents, aucun montant) ; aucune écriture, aucun calcul.
 * Fixture dérivée du seed de la référence gelée. Parité pixel contre la page de la référence : PIXEL_V43=1.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { mountShipping, shippingRowsFromMaquette } = require('./pixel-v43/app-shipping');
const { compare, compareRegion } = require('./pixel-v42/diff');

const REF = path.join(__dirname, '..', '..', 'docs', 'recette', 'v43-r1', 'Komerce_V43_R1_centre_documents_notifications.html');
const OUT = process.env.V43_PIXEL_OUT || path.join(__dirname, '..', '..', 'docs', 'recette', 'v43-r1', 'pixel');
const FROZEN = '2026-11-30T09:00:00.000Z';
const MASK = 'time,.toast,[data-pixel-mask]{visibility:hidden!important}::-webkit-scrollbar{display:none}html{scrollbar-width:none}';
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
test.setTimeout(90000);
let models;
test.beforeAll(async ({ browser }) => {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await p.goto('file://' + REF);
  models = {};
  for (const m of ['KM', 'CM']) { await p.evaluate(mm => { role = 'admin'; market = mm; page = 'shipping'; render(); }, m); models[m] = await shippingRowsFromMaquette(p, m); }
  await p.close();
});

test('admin : quatre onglets de la référence, lignes lues sur le workspace serveur, aucune écriture', async ({ page }) => {
  const writes = [], reads = [];
  await mountShipping(page, { role: 'admin', markets: ['KM', 'CM'], models, reads, writes });
  await expect(page.locator('#main .tabs button')).toHaveText(['En transit', 'En douane', 'Manifestes & preuves', 'Coûts documentés']);
  await expect(page.locator('#main section.panel tbody tr')).toHaveCount(models.KM.rows.length);
  await page.locator('[data-tab="En douane"]').click();
  await expect(page.locator('#main section.panel tbody tr')).toHaveCount(Math.max(1, models.KM.rows.filter(x => x.stage === 'CUSTOMS').length));
  await page.locator('[data-tab="Coûts documentés"]').click();
  await expect(page.locator('#main')).toContainText('Prix & économie');
  await page.locator('#market').selectOption('CM');
  await expect(page.locator('#main .tabs button.on')).toHaveText('En transit');
  expect(writes).toEqual([]);
  expect(reads.filter(u => !u.startsWith('/api/market-delegation/') && !u.startsWith('/api/admin/workspaces/shipping-customs/market/'))).toEqual([]);
  expect(reads.every(u => !/\/(confirm-transit|customs\/shipments|box-scan|transition|tracking|freight|costs)/.test(u))).toBe(true);
});
test('transitaire : vue minimale, onglets En transit et En douane seuls, aucun montant ni dossier de coûts', async ({ page }) => {
  await mountShipping(page, { role: 'agent_transitaire', markets: ['KM'], models });
  await expect(page.locator('#main .tabs button')).toHaveText(['En transit', 'En douane']);
  await expect(page.locator('#other-actions')).not.toContainText('Dossiers de douane du marché');
  await expect(page.locator('body')).not.toContainText('Valeur CIF');
});
test('responsable marché et agent relais : accès refusé, aucune lecture du workspace', async ({ page }) => {
  for (const role of ['market_operator', 'agent_relais']) {
    const reads = [];
    await mountShipping(page, { role, markets: ['KM'], models, reads, memberships: role === 'market_operator' ? [{ market_code: 'KM', capabilities: ['operations.read'] }] : null });
    await expect(page.locator('[data-v43-denied]')).toBeVisible();
    expect(reads.filter(u => u.includes('shipping-customs'))).toEqual([]);
  }
});
test('marché refusé par le serveur : « Non disponible », jamais un zéro', async ({ page }) => {
  await mountShipping(page, { role: 'admin', markets: ['KM'], models, deny: ['KM'] });
  await expect(page.locator('#main [data-projection="non-projete"]').first()).toBeVisible();
});

const results = [];
const shoot = (p, sel) => p.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }; }, sel).then(clip => p.screenshot({ fullPage: true, clip }));
for (const sc of [{ id: 'En transit', tab: 'En transit' }, { id: 'En douane', tab: 'En douane' }, { id: 'Manifestes & preuves', tab: 'Manifestes & preuves' }, { id: 'Coûts documentés', tab: 'Coûts documentés' }]) {
  test('parité pixel shipping/' + sc.id, async ({ browser }) => {
    test.skip(!process.env.PIXEL_V43, 'parité pixel V43 : PIXEL_V43=1');
    const c1 = await browser.newContext({ viewport: { width: 1440, height: 900 } }), c2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const pm = await c1.newPage(), pa = await c2.newPage();
      await pm.clock.setFixedTime(new Date(FROZEN)); await pm.goto('file://' + REF);
      await pm.evaluate(t => { role = 'admin'; market = 'KM'; page = 'shipping'; tab = t; render(); }, sc.tab);
      await pa.clock.setFixedTime(new Date(FROZEN)); await mountShipping(pa, { role: 'admin', markets: ['KM'], models });
      await pa.locator('#main .tabs').waitFor();
      await pa.locator('[data-tab="' + sc.tab + '"]').click();
      for (const p of [pm, pa]) { await p.addStyleTag({ content: MASK }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(500); }
      // Recadrage identique des deux côtés : zone de contenu = de l'onglet actif au bas du panneau ; l'entête est mesurée à part. Hors zone (chrome de démonstration, résidus nommés) : bandeau « MAQUETTE INTÉGRÉE », lanceur « Tester le poste Transitaire », pied « #5315 · L3 » (aucun masque de contenu).
      const zone = p => p.evaluate(() => { const a = document.querySelector('#main .tabs').getBoundingClientRect(), z = document.querySelector('#main .panel:last-of-type, #main .panel').getBoundingClientRect(), panels = [...document.querySelectorAll('#main .panel')], l = panels[panels.length - 1].getBoundingClientRect(); return { x: a.left + scrollX, y: a.top + scrollY, width: a.width, height: l.bottom - a.top }; }).then(clip => p.screenshot({ fullPage: true, clip }));
      const slug = 'shipping--' + sc.id.replace(/[^\w]+/g, '-');
      const raw = compare(await shoot(pm, '#main'), await shoot(pa, '#main'), path.join(OUT, slug + '--brut.diff.png'));
      const contenu = await compareRegion(pm, pa, ':nth-match(#main .panel, 1)', path.join(OUT, slug + '--panneau.diff.png'));
      const r = compare(await zone(pm), await zone(pa), path.join(OUT, 'shipping--' + sc.id.replace(/[^\w]+/g, '-') + '.diff.png'));
      results.push({ id: 'shipping/' + sc.id, statut: 'mesuré (zone de contenu recadrée)', ...r, brut: raw, contenu });
      const rh = compare(await shoot(pm, '#main .heading'), await shoot(pa, '#main .heading'), path.join(OUT, 'shipping--' + sc.id.replace(/[^\w]+/g, '-') + '--entete.diff.png'));
      results.push({ id: 'shipping/' + sc.id + '/entête', statut: 'mesuré', ...rh });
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
