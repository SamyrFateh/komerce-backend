/**
 * @e2e v44-r4-relay.spec.js
 * @feature dashboard
 * @brief Verifies receipt and V35 pickup in the V44 relay workstation with isolated HTTP fixtures.
 */
'use strict';

const { test, expect } = require('@playwright/test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { v44CashAction } = require('../../scripts/recette/canonical/actors/v44-relay-cash');
const { mountRelay, apiFromRows, RELAY } = require('./pixel-v43/app-relay');

test('la V44 reçoit la KomBox et remet la commande payée via V35', async ({ page }) => {
  // HTTPS is required by the actual custody recovery controller (Web Locks + UUID).
  const origin = 'https://komerce.test';
  const actor = '00000000-0000-4000-8000-000000000101';
  const recipient = '00000000-0000-4000-8000-000000000102';
  const custodyBase = '/api/admin/workspaces/accounting/market/KM';
  const custodyWrites = [];
  let custodyReads = 0, proofReads = 0, proof;
  const ref = 'KTEST01';
  const sid = '3f2b8c1e-0000-4000-8000-000000000001';
  const api = apiFromRows([{
    ref, client: 'C1', name: 'Client Relais', rail: 'cash', paid: false, amount: 500,
    facts: { ready: 0, handed: 0, total: 1 }, items: [{ name: 'Article test', qty: 1 }],
  }], { kombox: true, relayName: 'Relais B', market: 'KM' });
  // Régression : une commande réellement à encaisser est pending avant tout colis.
  api.orders.orders[0].status = 'pending';
  const item = api.shipments.shipments[0].boxes[0].orders[0].items[0];
  const orders = [{ id: api.orders.orders[0].id, reference: ref, available: 1, scanned: 0 }];
  const writes = [], reads = [];
  let sessionReads = 0;
  let received = false;
  await mountRelay(page, {
    api, relay: { ...RELAY, name: 'Relais B', market_code: 'KM' }, writes, reads, v44: true, origin, actorId: actor,
    onWrite: async (_, path) => {
      if (path.endsWith('/confirm-cash')) {
        api.orders.orders[0].payment_status = 'paid';
        api.orders.orders[0].status = 'confirmed';
        return { json: {} };
      }
      if (path.endsWith('/receive')) {
        item.received = 1;
        item.received_gap = 0;
        api.orders.orders[0].relay_ready_units = 1;
        received = true;
        return { status: 201, json: {} };
      }
      if (path.endsWith('/open')) return { json: { sessionId: sid, orders } };
      if (path.endsWith('/scan')) {
        orders[0].scanned = 1;
        return { json: { refused: false, orders } };
      }
      if (path.endsWith('/confirm')) {
        item.handed = 1;
        api.orders.orders[0].relay_handed_units = 1;
        api.orders.orders[0].relay_ready_units = 0;
        api.orders.orders[0].status = 'collected';
        return { json: { success: true, orders: [], needs_new_credential: false } };
      }
      return { status: 405, json: { error: 'Écriture inattendue' } };
    },
  });
  // Serve the production controller, not a stub; only HTTP responses are fixtures.
  await page.route(origin + '/dashboards/canonical/js/finance-accounting-workspace.js', route => route.fulfill({
    contentType: 'text/javascript',
    body: readFileSync(join(__dirname, '../../public/dashboards/canonical/js/finance-accounting-workspace.js')),
  }));
  await page.route(origin + custodyBase + '**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname;
    if (req.method() === 'GET' && path === custodyBase) {
      custodyReads++;
      const transfers = [{ deposit_ref: 'KDP-000099', remitter_id: recipient,
        recipient_user_id: actor, state: 'DECLARED', declared_amount: 10, declared_currency: 'KMF' }];
      if (proof) transfers.push({ deposit_ref: proof.deposit_ref, remitter_id: actor, recipient_user_id: recipient,
        recipient_name: 'Collecteur habilité', state: 'DECLARED', declared_amount: 500, declared_currency: 'KMF' });
      return route.fulfill({ json: { scope: { code: 'KM', currency: 'KMF', relay_scoped: true },
        summary: { held_kmf: 500 }, deposits: [],
        custody: { transfers, holders: [{ holder_id: actor, balance_kmf: 500 }],
          recipients: [{ user_id: recipient, full_name: 'Collecteur habilité' }], destinations: [] } } });
    }
    if (req.method() === 'GET' && path === custodyBase + '/custody/actions') {
      return route.fulfill({ json: { market: 'KM', actor: { id: actor, role: 'agent_relais' },
        actions: { declare: true, receive: false, review: false, loss: false } } });
    }
    if (req.method() !== 'GET') {
      custodyWrites.push({ path, method: req.method(), body: req.postDataJSON(),
        key: req.headers()['idempotency-key'], actor: req.headers()['x-custody-actor'] });
      if (req.method() === 'POST' && path === custodyBase + '/deposits') {
        const result = { deposit_ref: 'KDP-000077', kind: 'TRANSFER', amount_kmf: 500 };
        proof = { ...result, request: req.postDataJSON() };
        return route.fulfill({ json: { ok: true, action: 'create_cash_deposit', result } });
      }
    }
    if (req.method() === 'GET' && proof && path === custodyBase + '/deposits/operation/' + custodyWrites[0]?.key) {
      proofReads++;
      return route.fulfill({ json: { actor_id: actor, market: 'KM', proof } });
    }
    return route.fulfill({ status: 405, json: { error: 'Unexpected custody operation' } });
  });
  await page.route(/\/relay\/labels\/resolve\?/, route => route.fulfill({
    json: { label: { target_type: 'ARTICLE', label_id: 'L1', order_item_id: item.order_item_id, box_unit_id: 'u-1' } },
  }));
  await page.route('**/api/pickup/client-session/' + sid, route => {
    sessionReads++;
    return route.fulfill({ json: { sessionId: sid, status: 'OPEN', orders } });
  });
  await page.route(/\/relay\/boxes\/scan\?/, route => route.fulfill({
    json: { shipment_reference: 'EXP-TEST-1', stage: 'local_delivery', box_reference: 'KB-TEST-1',
      items: [{ order_item_id: item.order_item_id, product: 'Article test', expected_in_box: 1, attested: received }] },
  }));

  const frame = page.frameLocator('#integrated-host iframe');
  const app = frame.locator('#app');
  const toast = frame.locator('#toast');
  const button = name => frame.locator('[data-do="' + name + '"]');
  const tab = name => app.locator('.v43-nav').getByRole('button', { name: new RegExp('^' + name) }).click();
  async function scan(code) {
    await frame.locator('#phoneScan').fill(code);
    await frame.locator('#phoneScan').press('Enter');
  }
  await expect(app).toContainText('KM · Relais B');
  await expect(frame.locator('script[src$="hub-render.js"], script[src$="relay-reference.js"], script[src$="relay-views.js"]')).toHaveCount(0);
  const cash = await v44CashAction(page, {
    base: new URL(page.url()).origin,
    order: { id: api.orders.orders[0].id, reference: ref, relais_id: RELAY.relais_id },
    resume: true,
    actor: { id: actor },
  });
  await cash.click();
  await expect(toast).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  await tab('Réception & tri');
  await button('phone-toggle').click();
  await scan('KB-TEST-1');
  await expect(toast).toContainText('KOMBOX reconnue');
  await scan('L1');
  await expect(app).toContainText('1 / 1 scanné(s)');
  await frame.locator('#v43ReceiptProof').fill('BORD-1');
  await button('relay-finish').click();
  await expect(app).toContainText('Réception attestée');
  await expect(toast).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');

  await tab('Remise client');
  await button('pickup-open').first().click();
  await frame.locator('#pickupCode').fill('ABCD2345');
  await button('pickup-auth').click();
  await expect(frame.locator('#pickupActive')).toContainText('Retrait autorisé');
  if (!await frame.locator('#phoneScan').isVisible()) await button('phone-toggle').click();
  await scan('L1');
  await expect(button('pickup-finish')).toBeEnabled();
  await button('pickup-finish').click();
  await expect(toast).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  await expect(frame.locator('#pickupActive')).toHaveCount(0);
  await expect(app).toContainText('Remis au client');

  await tab('Caisse');
  const maCaisse = frame.locator('[data-v44-relay-cash]');
  const declare = maCaisse.locator('[data-workspace-action="create-cash-deposit"]');
  await expect(maCaisse).toBeVisible();
  await expect(declare).toBeEnabled();
  await expect(maCaisse.locator('[data-workspace-action]')).toHaveCount(1);
  await expect(frame.getByRole('link', { name: 'Ouvrir la garde cash' })).toHaveCount(0);
  await expect(maCaisse.getByText('KDP-000099')).toHaveCount(0);
  expect(await page.evaluate(() => isSecureContext && Boolean(navigator.locks))).toBe(true);
  const holding = maCaisse.getByText(/^Espèces détenues :/);
  const before = await holding.textContent();
  expect(before).toMatch(/500/);
  const answers = ['1', 'KMF', '500', 'BORD-CAISSE-1', ''];
  const defaults = [];
  page.on('dialog', async dialog => {
    if (dialog.type() === 'prompt') {
      defaults.push(dialog.defaultValue());
      await dialog.accept(answers.shift());
    } else await dialog.accept();
  });
  await declare.click();
  await expect(maCaisse.locator('[data-workspace-feedback]')).toContainText('Remise annoncée');
  await expect(maCaisse.getByText('KDP-000077')).toBeVisible();
  await expect(maCaisse.getByText('Annoncée — en attente du destinataire')).toBeVisible();
  await expect(holding).toHaveText(before);
  await expect(maCaisse.getByText('KDP-000099')).toHaveCount(0);
  await expect(maCaisse.locator('[data-workspace-action]')).toHaveCount(1);
  expect(answers).toHaveLength(0);
  expect(defaults[1]).toBe('KMF');
  expect(custodyWrites).toEqual([{ path: custodyBase + '/deposits', method: 'POST',
    actor, key: expect.stringMatching(/^[0-9a-f-]{36}$/),
    body: { recipient_user_id: recipient, declared_amount: 500, declared_currency: 'KMF', reference: 'BORD-CAISSE-1' } }]);
  expect(proofReads).toBe(1);
  expect(custodyReads).toBeGreaterThan(1);
  expect(sessionReads).toBe(2);
  expect(reads.filter(read => read.includes('/market/')).every(read => read.includes('/market/KM'))).toBe(true);
  expect(writes.map(write => write.path)).toEqual([
    '/api/admin/workspaces/operations/market/KM/orders/' + ref + '/confirm-cash',
    '/api/admin/workspaces/operations/market/KM/relay-shipments/EXP-TEST-1/receive',
    '/api/pickup/client-session/open',
    '/api/pickup/client-session/' + sid + '/scan',
    '/api/pickup/client-session/' + sid + '/confirm',
  ]);
});
