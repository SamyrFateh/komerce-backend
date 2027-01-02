/**
 * @e2e v44-r4-cash.spec.js
 * @feature dashboard
 * @brief Covers the V44 cash custody controller and authority/proof rereads with isolated HTTP fixtures.
 */
'use strict';

const { test, expect } = require('@playwright/test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { injectV44Bridge, v44Policy } = require('../../bootstrap/v44-front');

for (const role of ['agent_relais', 'finance', 'market_operator', 'admin']) {
  test('garde V44 : autorité ' + role, async ({ page }) => {
    const root = join(__dirname, '../..');
    const frozen = readFileSync(join(root, 'docs/recette/v44/Komerce_V44_maquette.html'));
    const base = '/api/admin/workspaces/accounting/market/KM';
    const actor = '00000000-0000-4000-8000-000000000001';
    const marketId = '00000000-0000-4000-8000-000000000002';
    const actionId = '00000000-0000-4000-8000-000000000003';
    const agent = role === 'agent_relais';
    const receiving = role === 'finance' || role === 'market_operator';
    const deposit = { deposit_ref: 'KDP-000077', state: agent || receiving ? 'DECLARED' : 'TO_CONTROL',
      movement_kind: 'FINAL', recipient_user_id: actor, remitter_id: marketId, received_by: marketId,
      declared_amount: 500, declared_currency: 'KMF', amount_kmf: 500, received_net_kmf: 500 };
    let proof;
    const writes = [];
    let proofReads = 0;
    let reads = 0;
    const routeType = receiving ? 'receipt' : 'control';

    await page.route('https://cash-r4.test/**', async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === '/admin') return route.fulfill({
        contentType: 'text/html', headers: { 'Content-Security-Policy': v44Policy(frozen) }, body: injectV44Bridge(frozen),
      });
      if (['/dashboards/v44/bridge/r0.js', '/dashboards/canonical/js/finance-accounting-workspace.js'].includes(path)) {
        return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(root, 'public', path)) });
      }
      if (path === '/api/market-delegation/session/capabilities') return route.fulfill({
        json: { role, destinations: ['cash'], markets: [{ market_code: 'KM' }], relay: agent ? { market_code: 'KM' } : null },
      });
      if (path === base) {
        reads++;
        return route.fulfill({ json: { scope: { code: 'KM', relay_scoped: agent }, deposits: [],
          custody: { transfers: agent && !proof ? [] : [deposit], holders: agent ? [{ holder_id: actor, full_name: 'Agent', balance_kmf: 500 }] : [],
            recipients: agent ? [{ user_id: actionId, full_name: 'Collecteur habilité' }] : [], destinations: [] } } });
      }
      if (path === base + '/custody/actions') return route.fulfill({ json: {
        market: 'KM', actor: { id: actor, role }, actions: { declare: agent, receive: receiving, review: role === 'admin', loss: false },
      } });
      if (agent && path === base + '/deposits' && req.method() === 'POST') {
        const body = req.postDataJSON();
        writes.push({ body, key: req.headers()['idempotency-key'], actor: req.headers()['x-custody-actor'] });
        const result = { deposit_ref: deposit.deposit_ref, kind: 'TRANSFER', amount_kmf: 500 };
        proof = { ...result, request: body };
        return route.fulfill({ json: { ok: true, action: 'create_cash_deposit', result } });
      }
      if (agent && path === base + '/deposits/operation/' + writes[0]?.key) {
        proofReads++;
        return route.fulfill({ json: { actor_id: actor, market: 'KM', proof } });
      }
      if (path === base + '/custody/' + deposit.deposit_ref + '/' + routeType && req.method() === 'POST') {
        const body = req.postDataJSON();
        const key = req.headers()['idempotency-key'];
        writes.push({ body, key, actor: req.headers()['x-custody-actor'] });
        const result = receiving
          ? { deposit_ref: deposit.deposit_ref, receipt_id: actionId, state: 'TO_CONTROL', received_kmf: 500, received_currency: 'KMF', discrepancy_kmf: 0 }
          : { deposit_ref: deposit.deposit_ref, control_id: actionId, state: 'CLOSED', controlled_kmf: 500 };
        const request = receiving
          ? { ...body, proof_url: null, reason: null }
          : { ...body, reason: null };
        proof = { request: { ...request, actor, market: marketId, type: routeType, deposit_ref: deposit.deposit_ref }, result };
        Object.assign(deposit, result);
        return route.fulfill({ json: { ok: true, action: receiving ? 'record_custody_receipt' : 'control_final_reception', result } });
      }
      if (path === base + '/custody/' + routeType + '/operation/' + writes[0]?.key) {
        proofReads++;
        return route.fulfill({ json: { actor_id: actor, market: 'KM', market_id: marketId, proof } });
      }
      return route.abort();
    });

    // Aucun geste d'argent ne passe par une fenêtre du navigateur.
    const dialogs = []; page.on('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.dismiss(); });
    await page.goto('https://cash-r4.test/admin#cash');
    const cash = page.locator('[data-v44-custody]');
    await expect(cash).toBeVisible();
    await expect(page.locator('#main [data-v44="A5"], #integrated-host iframe')).toHaveCount(0);
    const action = name => cash.locator('[data-workspace-action="' + name + '"]');
    if (agent) {
      await expect(action('create-cash-deposit')).toBeVisible();
      await expect(action('record-custody-receipt')).toHaveCount(0);
      await expect(action('control-final-reception')).toHaveCount(0);
      const card = cash.locator('.kmc-cash-gesture');
      await card.getByLabel('Somme remise (KMF)').fill('500'); await card.getByLabel('N° du reçu ou du bordereau (facultatif)').fill('BORD-1');
      await action('create-cash-deposit').click();
      await expect(cash.locator('[data-workspace-feedback]')).toContainText('Remise annoncée');
      expect(writes).toHaveLength(1);
      expect(writes[0]).toEqual({
        actor, key: expect.stringMatching(/^[0-9a-f-]{36}$/),
        body: { recipient_user_id: actionId, declared_amount: 500, declared_currency: 'KMF', reference: 'BORD-1' },
      });
      expect(proofReads).toBe(1);
      expect(reads).toBeGreaterThan(1);
      return;
    }
    await expect(action('create-cash-deposit')).toHaveCount(0);
    await expect(action(receiving ? 'control-final-reception' : 'record-custody-receipt')).toHaveCount(0);
    if (receiving) await cash.getByLabel('N° du bordereau ou de la transaction').fill('PREUVE-1');
    await action(receiving ? 'record-custody-receipt' : 'control-final-reception').click();
    await expect(cash.locator('[data-workspace-feedback]')).toContainText(
      receiving ? 'Réception enregistrée.' : 'Réception finale contrôlée');
    expect(writes).toHaveLength(1);
    expect(writes[0]).toEqual({
      actor, key: expect.stringMatching(/^[0-9a-f-]{36}$/),
      body: receiving ? { outcome: 'received', received_amount: 500, proof_ref: 'PREUVE-1' } : { controlled_kmf: 500 },
    });
    expect(proofReads).toBe(1);
    expect(reads).toBeGreaterThan(1); expect(dialogs).toEqual([]);
  });
}
