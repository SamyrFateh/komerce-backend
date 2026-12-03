/**
 * @e2e v43-hub-write.spec.js
 * @feature dashboard
 * @brief Hub V43, lot C groupe 2 : gestes d'écriture par V43HubWriter sur l'API simulée : requête exacte (route, corps), garde et refus du serveur affichés tels quels, saisie conservée,
 * anti double-clic, relecture après 2xx (aucune mise à jour locale), impression = GET, consultation sans geste, gestes fermés listés.
 */
'use strict';
const { test, expect } = require('@playwright/test');
const { openMaquette, extractSeed } = require('./pixel-v43/maquette-hub');
const { mountHub } = require('./pixel-v43/app-hub');

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(90000);
let seed;
test.beforeAll(async ({ browser }) => {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await openMaquette(p, { actor: 'direction', market: 'ALL', consultation: true });
  seed = await extractSeed(p); await p.close();
});
const patch = api => { for (const d of Object.values(api.dossiers)) { (d.boxes || []).forEach((b, i) => { b.unit_id = 'box-' + b.reference; }); (d.fillable || []).forEach(f => { f.from_unit_id = f.from_unit_id || 'src-' + f.allocation_id; f.product_sku_id = 'sku-1'; }); } };
const OPS = '/api/admin/workspaces/operations/market/';

test('agent Hub : requête exacte, refus tel quel, saisie conservée, anti double-clic, relecture après 2xx', async ({ page }) => {
  const writes = [], reads = []; let refuse = true;
  await mountHub(page, { role: 'agent_hub', seed, writes, reads, patch, onWrite: async () => (refuse ? { status: 409, json: { code: 'PURCHASE_ORDER_HAS_NO_LINES', error: 'PO vide' } } : { status: 201, json: { ok: true } }) });
  await expect(page.locator('#app .lane').first()).toBeVisible();
  const f = page.locator('[data-wform="authorize"]');
  const po = await f.locator('[name=po] option').first().getAttribute('value');
  await f.locator('[name=kind]').selectOption('payment');
  await f.locator('[name=proof_ref]').fill('PR-9'); await f.locator('[name=amount]').fill('120,5'); await f.locator('[name=currency]').fill('EUR');
  await f.locator('[data-w=authorize]').click();
  await expect(f.locator('[data-w-out]')).toHaveText('PURCHASE_ORDER_HAS_NO_LINES · PO vide');
  await expect(f.locator('[name=proof_ref]')).toHaveValue('PR-9');
  expect(writes).toEqual([{ method: 'POST', path: '/api/purchasing/po/' + po + '/authorize-payment', body: { proof_ref: 'PR-9', amount: 120.5, currency: 'EUR' } }]);
  refuse = false;
  const before = reads.filter(u => u === '/api/hub/board').length;
  await f.locator('[data-w=authorize]').dblclick();
  await expect(page.locator('[data-wform="authorize"] [data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  expect(writes.length).toBe(2);
  expect(reads.filter(u => u === '/api/hub/board').length).toBe(before + 1);
});
test('agent Hub : KOMBOX (remplir) et impression GET', async ({ page }) => {
  const writes = [];
  await mountHub(page, { role: 'agent_hub', seed, writes, patch, onWrite: async () => ({ status: 200, json: { ok: true } }) });
  await expect(page.locator('[data-wform="boxMove"]')).toBeVisible();
  const f = page.locator('[data-wform="boxMove"]');
  test.skip(!(await f.locator('[name=box] option').count()) || !(await f.locator('[name=source] option').first().getAttribute('value')), 'seed sans KOMBOX ni article');
  const box = await f.locator('[name=box] option').first().getAttribute('value'), src = await f.locator('[name=source] option').first().getAttribute('value');
  await f.locator('[name=box_reference_scan]').fill('KB-1'); await f.locator('[name=evidence_code]').fill('ART-1'); await f.locator('[name=quantity]').fill('2');
  await f.locator('[data-w=boxFill]').click();
  await expect(f.locator('[data-w=boxFill] + [data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  const [m, unit] = box.split('|'), [, alloc, from] = src.split('|');
  expect(writes[0]).toEqual({ method: 'POST', path: OPS + m + '/boxes/' + unit + '/fill', body: { allocation_id: alloc, box_reference_scan: 'KB-1', evidence_method: 'SCAN', quantity: 2, from_unit_id: from, evidence_code: 'ART-1' } });
  await page.evaluate(() => { window.__opened = []; window.open = u => { window.__opened.push(u); return null; }; });
  await page.locator('[data-wform="issueBoxLabel"] [data-print=boxes]').click();
  expect(await page.evaluate(() => window.__opened)).toEqual([OPS + m + '/labels/boxes/' + unit + '/print']);
  expect(writes.length).toBe(1);
});
test('admin (consultation) : aucun geste d\'écriture, gestes fermés listés', async ({ page }) => {
  const writes = [];
  await mountHub(page, { role: 'admin', seed, writes });
  await expect(page.locator('#app .lane').first()).toBeVisible();
  await expect(page.locator('[data-v43-gestures]')).toHaveCount(0);
  await expect(page.locator('[data-v43-closed]')).toContainText('DECLARATIVE_RECEIVE_CLOSED');
  expect(writes).toEqual([]);
});
