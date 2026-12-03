/** @e2e v43-c24-cash.spec.js
 * @feature dashboard
 * C24 — projection réelle du paiement et du reçu après relecture (fixture technique uniquement).
 * Complète le test existant du refus et de la confirmation explicite ; ne certifie pas staging.
 */
'use strict';
const { test, expect } = require('@playwright/test');
const { openMaquette } = require('./pixel-v43/maquette-hub');
const { mountRelay, relayRowsFromMaquette, apiFromRows } = require('./pixel-v43/app-relay');
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
test.setTimeout(30000);
const tab = (page, label) => page.locator('#app .v43-nav button', { hasText: new RegExp('^' + label) }).click();

test('C24 : paiement confirmé relu, retrait de la file cash et reçu canonique, aucune seconde perception', async ({ browser, page }) => {
  const mock = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  let rows;
  try {
    await openMaquette(mock, { actor: 'relay', market: 'KM', consultation: false });
    rows = await relayRowsFromMaquette(mock);
  } finally { await mock.close(); }
  const api = apiFromRows(rows, { kombox: true });
  const ref = 'K6U1N52', path = '/api/admin/workspaces/operations/market/KM/orders/' + ref + '/confirm-cash';
  const order = api.orders.orders.find(o => o.reference === ref);
  expect(order?.payment_mode).toBe('cash_relais');
  expect(order?.payment_status).toBe('pending');
  const writes = [], reads = [];
  let paymentCommitted = false;
  await mountRelay(page, { api, writes, reads, onWrite: async (method, url, body) => {
    if (method !== 'POST' || url !== path || Object.keys(body).length) return { status: 400, json: { code: 'UNEXPECTED_WRITE' } };
    if (paymentCommitted) return { status: 409, json: { code: 'ALREADY_PAID' } };
    paymentCommitted = true;
    order.payment_status = 'paid';
    const pending = api.orders.orders.filter(o => o.payment_mode === 'cash_relais' && o.payment_status !== 'paid');
    api.dashboard.kpi.cash_a_encaisser = pending.length;
    api.dashboard.kpi.montant_cash_par_devise = pending.length ? [{ currency: 'KMF', amount: pending.reduce((s, o) => s + o.total_kmf, 0) }] : [];
    api.collections.collections.push({ id: 'c2400001-0000-4000-8000-000000000001', order_reference: ref, amount_kmf: order.total_kmf, confirmed_at: '2026-11-29T10:00:00Z', agent_name: 'Agent relais' });
    return { status: 201, json: { ok: true } };
  } });
  await tab(page, 'Encaissements');
  const entry = page.locator('#app [data-do="v43-cash-open"][data-id="' + ref + '"]');
  await expect(entry).toBeVisible();
  await entry.click();
  const confirm = page.locator('#app [data-do="v43-confirm-cash"][data-id="' + ref + '"]');
  await page.locator('#v43CashConfirmed').check();
  const beforeOrders = reads.filter(r => r === '/api/relay/orders').length;
  const beforeCash = reads.filter(r => r === '/api/cash/collections').length;
  await confirm.click();
  await expect(page.locator('#toast')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  await expect(entry).toHaveCount(0);
  await expect(confirm).toHaveCount(0);
  expect(reads.filter(r => r === '/api/relay/orders').length).toBeGreaterThan(beforeOrders);
  expect(reads.filter(r => r === '/api/cash/collections').length).toBeGreaterThan(beforeCash);
  expect(writes).toEqual([{ method: 'POST', path, body: {} }]);
  await tab(page, 'Caisse');
  await page.locator('#app summary').filter({ hasText: 'Encaissements et reçus' }).click();
  const receipt = page.locator('#app [data-do="v43-receipt"][data-id="REC-C2400001"]');
  await expect(receipt).toBeVisible();
  await receipt.click();
  await expect(page.locator('#v43Receipt')).toContainText(ref);
  await expect(page.locator('#v43Receipt')).toContainText('REC-C2400001');
  await expect(page.locator('#v43Receipt')).toContainText('Encaissement confirmé');
  await tab(page, 'Remise client');
  await expect(page.locator('#app [data-do="v43-confirm-cash"]')).toHaveCount(0);
  await tab(page, 'Encaissements');
  await expect(entry).toHaveCount(0);
  expect(writes).toHaveLength(1);
});

test('C24 : réponse perdue après encaissement, actualisation seule avant reprise', async ({ browser, page }) => {
  const mock = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  let rows;
  try {
    await openMaquette(mock, { actor: 'relay', market: 'KM', consultation: false });
    rows = await relayRowsFromMaquette(mock);
  } finally { await mock.close(); }
  const api = apiFromRows(rows, { kombox: true });
  const ref = 'K6U1N52', order = api.orders.orders.find(o => o.reference === ref);
  const writes = [], reads = [];
  await mountRelay(page, { api, writes, reads, onWrite: async () => {
    order.payment_status = 'paid';
    return null;
  } });
  await tab(page, 'Encaissements');
  const entry = page.locator('#app [data-do="v43-cash-open"][data-id="' + ref + '"]');
  await entry.click();
  await page.locator('#v43CashConfirmed').check();
  await page.locator('#app [data-do="v43-confirm-cash"][data-id="' + ref + '"]').click();
  await expect(page.locator('#app [role=status]')).toContainText('Résultat non confirmé');
  await expect(entry).toHaveCount(0);
  await expect(page.locator('#other-actions [data-w]')).toHaveCount(0);
  const before = reads.filter(r => r === '/api/relay/orders').length;
  await page.reload();
  await tab(page, 'Encaissements');
  await expect(entry).toHaveCount(0);
  expect(reads.filter(r => r === '/api/relay/orders').length).toBeGreaterThan(before);
  expect(writes).toEqual([{ method: 'POST', path: '/api/admin/workspaces/operations/market/KM/orders/' + ref + '/confirm-cash', body: {} }]);
});
