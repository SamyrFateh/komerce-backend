/**
 * @e2e v43-action.spec.js
 * @feature dashboard
 * @brief Alertes & exceptions V43 (/dashboards/v43/action/) : lectures seules (GET /api/admin/action-center/market/:code, signaux actifs et résolus, PR #5407) ;
 * refus par rôle (responsable marché, agent relais : accès refusé, aucun appel) et par marché (403 : « Non disponible ») ; aucune écriture, aucun calcul.
 * Fixture dérivée du seed de la référence gelée. Parité pixel contre la page Alertes de la référence : PIXEL_V43=1.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { mountAction, actionRowsFromMaquette } = require('./pixel-v43/app-action');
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
  for (const m of ['KM', 'CM']) models[m] = await actionRowsFromMaquette(p, m);
  await p.close();
});

test('admin : signaux du marché lus en GET (actifs puis résolus), onglets, aucune écriture', async ({ page }) => {
  const writes = [], reads = [];
  await mountAction(page, { role: 'admin', markets: ['KM', 'CM'], models, reads, writes });
  await expect(page.locator('#main')).toContainText(models.KM.rows.length + ' exception(s) · En cours');
  await expect(page.locator('#market')).toHaveCount(1);
  await expect(page.locator('#main tbody tr').first()).toContainText('KSG-000001');
  await page.locator('.tabs button', { hasText: 'En retard' }).click();
  await expect(page.locator('#main [data-projection="non-projete"]')).toContainText('Non disponible');
  await expect(page.locator('#main tbody tr')).toHaveCount(0);
  await page.locator('.tabs button', { hasText: 'Déléguées' }).click();
  await expect(page.locator('#main [data-projection="non-projete"]')).toContainText('Non disponible');
  await expect(page.locator('#main tbody tr')).toHaveCount(0);
  await page.locator('.tabs button', { hasText: 'Historique' }).click();
  await expect(page.locator('#main')).toContainText('0 exception(s) · Historique');
  await page.locator('#market').selectOption('CM');
  await expect(page.locator('#main')).toContainText(models.CM.rows.length + ' exception(s) · En cours');
  expect(writes).toEqual([]);
  expect(reads.filter(u => !u.startsWith('/api/market-delegation/') && !/^\/api\/admin\/action-center\/market\/(KM|CM)(\?status=resolved)?$/.test(u))).toEqual([]);
});
test('Ouvrir relit l’identité et affiche le signal exact sans écriture ni geste non disponible', async ({ page }) => {
  const writes = [], reads = [];
  await mountAction(page, { role: 'admin', markets: ['KM'], models, reads, writes });
  await expect(page.locator('#main tbody tr').first()).toBeVisible();
  const first = page.locator('#main button.open-row').first();
  const ref = await first.getAttribute('data-v43-signal');
  expect(ref).toMatch(/^KSG-/);
  const before = reads.length;
  await first.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate(el=>{const b=el.getBoundingClientRect();return Math.abs(b.right-innerWidth)<=1&&b.width<=480&&b.top>=-1&&b.bottom<=innerHeight+1;})).toBe(true);
  await expect(dialog.getByRole('status')).toContainText(ref);
  await expect(dialog.locator('button[type="submit"]')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /Ouvrir la commande|Ouvrir le dossier fournisseur/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Fermer' }).click();
  await expect(dialog).toHaveCount(0);
  expect(reads.slice(before)).toEqual(['/api/auth/me']);
  expect(writes).toEqual([]);
});
test('responsable marché et agent relais : accès refusé, aucune lecture du centre d’actions', async ({ page }) => {
  for (const role of ['market_operator', 'agent_relais']) {
    const reads = [];
    await mountAction(page, { role, markets: ['KM'], models, reads, memberships: role === 'market_operator' ? [{ market_code: 'KM', capabilities: ['operations.read'] }] : null });
    await expect(page.locator('[data-v43-denied]')).toBeVisible();
    expect(reads.filter(u => u.includes('/action-center/'))).toEqual([]);
  }
});
test('marché refusé par le serveur : « Non disponible », jamais un zéro ; âge et poste : « Non disponible »', async ({ page }) => {
  await mountAction(page, { role: 'admin', markets: ['KM'], models, deny: ['KM'] });
  await expect(page.locator('#main [data-projection="non-projete"]').first()).toBeVisible();
  await expect(page.locator('#main')).not.toContainText('0 exception(s)');
});
test('âge calculé depuis la date serveur ; colonne Poste retirée tant que le serveur ne la fournit pas', async ({ page }) => {
  await mountAction(page, { role: 'admin', markets: ['KM'], models });
  await expect(page.locator('#main tbody tr').first()).toContainText(/\d+ (h|j)/);
  await expect(page.locator('#main thead')).not.toContainText('Poste');
});

const results = [];
const shoot = (p, sel) => p.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }; }, sel).then(clip => p.screenshot({ fullPage: true, clip }));
for (const sc of [{ id: 'en cours', tab: 'En cours' }, { id: 'en retard', tab: 'En retard' }]) {
  test('parité pixel action/' + sc.id, async ({ browser }) => {
    test.skip(!process.env.PIXEL_V43, 'parité pixel V43 : PIXEL_V43=1');
    const c1 = await browser.newContext({ viewport: { width: 1440, height: 900 } }), c2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const pm = await c1.newPage(), pa = await c2.newPage();
      await pm.clock.setFixedTime(new Date(FROZEN)); await pm.goto('file://' + REF);
      await pm.evaluate(t => { role = 'admin'; market = 'KM'; page = 'action'; tab = t; render(); }, sc.tab);
      await pa.clock.setFixedTime(new Date(FROZEN)); await mountAction(pa, { role: 'admin', markets: ['KM'], models });
      await pa.locator('.tabs').waitFor();
      await pa.locator('.tabs button', { hasText: sc.tab }).click();
      for (const p of [pm, pa]) { await p.addStyleTag({ content: MASK }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(500); }
      const slug = 'action--' + sc.id.replace(/[^\w]+/g, '-');
      const raw = compare(await shoot(pm, '#main'), await shoot(pa, '#main'), path.join(OUT, slug + '.diff.png'));
      const contenu = await compareRegion(pm, pa, '#main .sheet', path.join(OUT, slug + '--contenu.diff.png'));
      results.push({ id: 'action/' + sc.id, statut: 'mesuré', verdict: 'écart à qualifier', ...raw, contenu });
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

test('priorité serveur, identité du signal et retour clavier sans écriture', async ({ page }) => {
  const reads = [], writes = [];
  const models = { KM: { name: 'Comores', currency: 'KMF', rows: [
    { id: 'INC-001', priority: 'Critique', owner: 'hub', motif: 'Contrôle', status: 'Ouvert' },
    { id: 'INC-002', priority: 'Urgent', owner: 'hub', motif: 'Retard', status: 'Ouvert' },
  ] } };
  await mountAction(page, { role: 'admin', markets: ['KM'], models, reads, writes });
  await page.getByLabel('Priorité', { exact: true }).selectOption('critical');
  const identity = page.getByRole('button', { name: 'Ouvrir le signal KSG-000001' });
  await expect(identity).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ouvrir le signal KSG-000002' })).toHaveCount(0);
  expect(reads).toContain('/api/admin/action-center/market/KM?severity=critical');
  expect(reads).toContain('/api/admin/action-center/market/KM?status=resolved&severity=critical');
  await identity.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Contrôle' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(identity).toBeFocused();
  expect(writes).toEqual([]);
});

test('registre Alertes : contenu et identité conservés en lecture mobile',async({page})=>{
  const writes=[];
  const models={KM:{name:'Comores',currency:'KMF',rows:[
    {id:'INC-001',priority:'Critique',owner:'hub',motif:'Contrôle du colis',status:'Ouvert'}
  ]}};
  await page.setViewportSize({width:390,height:844});
  await mountAction(page,{role:'admin',markets:['KM'],models,writes});
  const table=page.locator('.km-business-register table');
  await expect(table.locator('thead th')).toHaveCount(7);
  await expect(table.locator('tbody tr').first()).toHaveCSS('display','grid');
  await expect(table.locator('td[data-label="Motif"]')).toHaveText('Contrôle du colis');
  await expect(table.getByRole('button',{name:'Ouvrir le signal KSG-000001'})).toBeVisible();
  expect(await table.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  expect(writes).toEqual([]);
});
