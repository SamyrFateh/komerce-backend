/**
 * @e2e v43-pilot.spec.js
 * @feature dashboard
 * @brief Pilotage V43 (/dashboards/v43/pilot/) : lectures seules (GET /api/admin/dashboard/unified/market/:code et /commerce/market/:code) ; refus par rôle (responsable marché, agent relais : accès refusé, aucun appel) et par marché (403 : « Non disponible ») ;
 * aucun KPI inventé (indicateur sans lecture = « Non certifié » / « Non disponible », jamais zéro) ; aucune écriture, aucun calcul. Fixture dérivée du seed de la référence gelée.
 * Parité pixel contre la page Pilotage de la référence : PIXEL_V43=1.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { mountPilot, pilotFromMaquette } = require('./pixel-v43/app-kpi');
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
  for (const m of ['KM', 'CM']) models[m] = await pilotFromMaquette(p, m);
  await p.close();
});

test('admin : indicateurs lus sur le serveur, rentabilité = résultat ECO tel quel, trois GET bornés, aucune écriture', async ({ page }) => {
  const writes = [], reads = [];
  await mountPilot(page, { role: 'admin', markets: ['KM', 'CM'], models, reads, writes });
  const km = models.KM;
  await expect(page.locator('#main')).toContainText('Comparatif des marchés autorisés');
  await expect(page.locator('#main .v4-queue tbody tr')).toHaveCount(2);
  await expect(page.locator('#main .v4-queue tbody tr').first()).toContainText(km.name);
  await expect(page.locator('#main .v4-queue tbody tr').first()).toContainText('Non disponible');
  await expect(page.locator('#market')).toHaveValue('ALL');
  expect(reads.filter(u => u.includes('/commerce/'))).toEqual([]);
  await page.locator('#market').selectOption('KM');
  await expect(page.locator('#main')).not.toContainText('Comparatif des marchés autorisés');
  await expect(page.locator('#main')).toContainText(km.paid);
  await expect(page.locator('#main')).toContainText(km.result);
  await expect(page.locator('#main')).toContainText(km.cash);
  await expect(page.locator('#main')).toContainText('Novembre 2026 · provisoire');
  await expect(page.locator('#main')).toContainText(/27\/11 \d\d:40/);
  await expect(page.locator('#market')).toHaveCount(1);
  await expect(page.locator('.card[data-kpi="blocked"]')).toContainText('Non certifié');
  await page.locator('#market').selectOption('CM');
  await expect(page.locator('#main')).toContainText(models.CM.paid);
  expect(writes).toEqual([]);
  expect(reads.filter(u => !u.startsWith('/api/market-delegation/') && !/^\/api\/admin\/dashboard\/(unified|commerce)\/market\/[A-Z]{2}\?period=30$/.test(u) && !/^\/api\/admin\/dashboard\/orders\/market\/[A-Z]{2}\?view=records&queue=blocked$/.test(u))).toEqual([]);
  expect(reads.some(u => u.includes('/unified/market/KM?period=30'))).toBe(true);
});
test('responsable marché et agent relais : accès refusé, aucune lecture du tableau de bord', async ({ page }) => {
  for (const role of ['market_operator', 'agent_relais']) {
    const reads = [];
    await mountPilot(page, { role, markets: ['KM'], models, reads, memberships: role === 'market_operator' ? [{ market_code: 'KM', capabilities: ['operations.read'] }] : null });
    await expect(page.locator('[data-v43-denied]')).toBeVisible();
    expect(reads.filter(u => u.includes('/dashboard/'))).toEqual([]);
  }
});
test('marché refusé par le serveur : « Non disponible », jamais un zéro', async ({ page }) => {
  await mountPilot(page, { role: 'admin', markets: ['KM'], models, deny: ['KM'] });
  await expect(page.locator('#main [data-projection="non-projete"]').first()).toBeVisible();
  await expect(page.locator('#main .card')).toHaveCount(0);
});

test('Pilotage intégré : suit le marché du shell, renvoie le geste de sélection au shell', async ({ page }) => {
  const reads = [];
  await mountPilot(page, { role: 'admin', markets: ['KM', 'CM'], models, reads });
  await expect(page.locator('#main .v4-queue tbody tr')).toHaveCount(2);
  reads.length = 0;
  await page.route('http://komerce.test/pilot-parent', route => route.fulfill({ contentType: 'text/html', body:
    '<iframe id="pilot" src="/dashboards/v43/pilot/index.html"></iframe><script>' +
    'let selected="CM",shellOwnsContext=false;function context(){document.querySelector("#pilot").contentWindow.postMessage({type:"km-v43-compact-context",shellOwnsContext,market:{label:"Marché",value:selected,options:[{value:"ALL",text:"Tous"},{value:"KM",text:"KM"},{value:"CM",text:"CM"}]},period:{value:"30 jours",options:[{value:"30 jours",text:"30 jours"}]}},location.origin)}' +
    'addEventListener("message",e=>{if(e.origin!==location.origin||e.source!==document.querySelector("#pilot").contentWindow)return;if(e.data?.type==="km-v43-compact-ready")context();if(e.data?.type==="km-v43-compact-action"&&e.data.action==="market"){selected=e.data.value;context()}});</script>' }));
  await page.goto('http://komerce.test/pilot-parent');
  const frame = page.frameLocator('#pilot');
  await expect(frame.locator('#market')).toHaveValue('CM');
  await expect(frame.locator('#main')).toContainText(models.CM.paid);
  expect(reads.filter(u => u.includes('/market/KM?'))).toEqual([]);
  await frame.locator('#market').selectOption('ALL');
  await expect(frame.locator('#main .v4-queue tbody tr')).toHaveCount(2);
  await page.evaluate(() => { selected = 'KM'; context(); });
  await expect(frame.locator('#market')).toHaveValue('KM');
  await expect(frame.locator('#main')).not.toContainText('Comparatif des marchés autorisés');
  await expect(frame.locator('#main')).toContainText(models.KM.paid);
  // In V44 the persistent shell provides these two exact controls.
  await page.evaluate(() => { shellOwnsContext = true; context(); });
  await expect(frame.locator('#main')).toHaveAttribute('data-pilot-shell-context','');
  await expect(frame.locator('#main #market')).toBeHidden();
  await expect(frame.locator('#main label.pill:has(select#market)')).toBeHidden();
  await expect(frame.locator('#main .km-market:has(select#market) .km-market-trigger')).toBeHidden();
  await expect(frame.locator('#main .km-compact-context select')).toHaveCount(0);
  await expect(frame.getByRole('button',{name:'Actualiser les données'})).toBeVisible();
  await page.evaluate(() => { selected = 'CM'; context(); });
  await expect(frame.locator('#main')).toContainText(models.CM.paid);
});

const results = [];
const shoot = (p, sel) => p.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }; }, sel).then(clip => p.screenshot({ fullPage: true, clip }));
test('parité pixel pilot', async ({ browser }) => {
  test.skip(!process.env.PIXEL_V43, 'parité pixel V43 : PIXEL_V43=1');
  const c1 = await browser.newContext({ viewport: { width: 1440, height: 900 } }), c2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    const pm = await c1.newPage(), pa = await c2.newPage();
    await pm.clock.setFixedTime(new Date(FROZEN)); await pm.goto('file://' + REF);
    await pm.evaluate(() => { role = 'admin'; market = 'KM'; page = 'pilot'; tab = ''; render(); });
    await pa.clock.setFixedTime(new Date(FROZEN)); await mountPilot(pa, { role: 'admin', markets: ['KM'], models });
    await pa.locator('.v4-kpi').first().waitFor();
    for (const p of [pm, pa]) { await p.addStyleTag({ content: MASK }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(500); }
    const r = compare(await shoot(pm, '#main'), await shoot(pa, '#main'), path.join(OUT, 'pilot--page.diff.png'));
    const contenu = await compareRegion(pm, pa, ':nth-match(#main .grid:has(.v4-kpi), 1)', path.join(OUT, 'pilot--indicateurs.diff.png'));
    results.push({ id: 'pilot/page', statut: 'mesuré', verdict: 'écart à qualifier', ...r, contenu });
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

test('Pilot : actualisation explicite du même marché, une seule relecture et reprise après erreur', async ({ page }) => {
  const reads = [], writes = [], localModels = { KM: { ...models.KM, paid: '101 KMF' } };
  await mountPilot(page, { role: 'admin', markets: ['KM'], models: localModels, reads, writes });
  const button = page.getByRole('button', { name: 'Actualiser les données', exact: true });
  const paid = page.locator('.card[data-kpi="paid"]');
  await expect(paid).toContainText('101 KMF');
  await expect(button).toBeVisible();
  const business = () => reads.filter(url => url.includes('/dashboard/'));
  const before = business().length;
  localModels.KM.paid = '202 KMF';
  await button.click();
  await expect(paid).toContainText('202 KMF');
  expect(business().length - before).toBe(3);
  expect(business().every(url => url.endsWith('/KM?period=30') || url.endsWith('/KM?view=records&queue=blocked'))).toBe(true);
  let fail = true;
  await page.route('http://komerce.test/api/admin/dashboard/unified/market/KM?period=30', route =>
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
