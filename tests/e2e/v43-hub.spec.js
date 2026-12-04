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

const OUT = process.env.V43_PIXEL_OUT || path.join(__dirname, '..', '..', 'docs', 'recette', 'v43-r1', 'pixel');
const MASK = 'time,.toast,[data-pixel-mask]{visibility:hidden!important}::-webkit-scrollbar{display:none}html{scrollbar-width:none}';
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
test('agent relais : tableau Hub en consultation seule, aucune lecture de dossier fournisseur ni écriture', async ({ page }) => {
  const reads = [], writes = [];
  await mountHub(page, { role: 'agent_relais', seed, reads, writes, patch: api => {
    api.board.orders = [{ reference: 'KTEST01', market: 'KM', current_phase: 'Hub', current_status: 'En cours', current_expected: 'Départ' }];
  } });
  await expect(page.locator('#app')).toContainText('Suivi des commandes au Hub');
  await expect(page.locator('#app')).toContainText('Consultation du tableau uniquement');
  await expect(page.locator('#app [data-hub-consult-detail]')).toHaveText('KTEST01');
  await page.locator('#app [data-hub-consult-detail]').click();
  await expect(page.locator('#app')).toContainText('KTEST01');
  await expect(page.locator('#app [data-do]')).toHaveCount(0);
  expect(reads.filter(u => u.startsWith('/api/hub/'))).toEqual(['/api/hub/board']);
  expect(writes).toEqual([]);
});

test('agent transitaire sans destination Hub : refus sans lecture du tableau', async ({ page }) => {
  const reads = [], writes = [];
  await mountHub(page, { role: 'agent_transitaire', seed, reads, writes });
  await expect(page.locator('#app')).toContainText('Poste non disponible');
  expect(reads.filter(u => u.startsWith('/api/hub/'))).toEqual([]);
  expect(writes).toEqual([]);
});

test('livraison groupée : un même colis reçu et son heure, sans fusion par libellé', async ({ page }) => {
  const writes = [];
  await mountHub(page, { role: 'admin', seed, writes, patch: api => {
    for (const [market, qty] of [['KM', 2], ['CM', 3]]) {
      api.dossiers[market].receipts = [{ id: 'shared-package', reference: 'LIV-42', qty,
        received_at: '2026-11-29T10:00:00Z', single_purchase_order: false }];
    }
  } });
  const receipt = page.locator('section.card').filter({ has: page.getByRole('heading', { name: 'Livraisons groupées reçues' }) });
  await expect(receipt.getByText('LIV-42', { exact: true })).toHaveCount(1);
  await expect(receipt.locator('time')).toHaveAttribute('datetime', '2026-11-29T10:00:00Z');
  await expect(receipt).toContainText('KM : 2 articles reçus');
  await expect(receipt).toContainText('CM : 3 articles reçus');
  expect(writes).toEqual([]);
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
      const slug = id.replace('/', '--');
      const raw = compare(await shoot(pm), await shoot(pa), path.join(OUT, slug + '.diff.png'));
      // Compare the entire board from its own origin in each version. The raw
      // comparison is retained and still includes the compact navigation.
      const content = [pm, pa].map(page => page.locator('#app .board'));
      const positions = await Promise.all(content.map(region => region.boundingBox()));
      expect(positions.every(Boolean)).toBe(true);
      const [reference, application] = await Promise.all(content.map(region => region.screenshot()));
      const aligned = compare(reference, application, path.join(OUT, slug + '--contenu.diff.png'));
      results.push({ id, statut: 'mesuré', verdict: 'écart à qualifier', ...raw,
        contenu: { selecteur: '#app .board', positions, ...aligned } });
    } finally { await c1.close(); await c2.close(); }
  });
}
