/**
 * @e2e v44-r4-shipping.spec.js
 * @feature dashboard
 * @brief Exercises the frozen V44 shipping panel with isolated HTTP fixtures.
 */
'use strict';

const { test, expect } = require('@playwright/test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { injectV44Bridge, v44Policy } = require('../../bootstrap/v44-front');

for (const role of ['agent_transitaire', 'agent_hub', 'admin']) {
  const fromHub = role === 'agent_hub';
  const admin = role === 'admin';
  test(admin ? 'la douane distingue création, lien, droits à zéro et mainlevée'
    : fromHub ? 'la remise Hub est bornée à son dossier' : 'le poste Expéditions relit le dossier après un scan', async ({ page }) => {
    const root = join(__dirname, '../..');
    const mockup = readFileSync(join(root, 'docs/recette/v44/Komerce_V44_maquette.html'));
    const workspace = '/api/admin/workspaces/shipping-customs/market/KM';
    const journey = workspace + '/international/INT-77';
    let reads = 0;
    const writes = [];
    const customsWrites = [];
    let customsReference;
    let paid;
    let stage = admin ? 'arrived' : 'forwarder_received';

    await page.route('**/*', async route => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/' || path === '/admin') {
        return route.fulfill({
          contentType: 'text/html',
          headers: { 'Content-Security-Policy': v44Policy(mockup) },
          body: injectV44Bridge(mockup),
        });
      }
      if (/^\/dashboards\/(v44\/bridge\/r0|v43\/shipping\/shipping-(adapter|views|writer|boot))\.js$/.test(path)) {
        return route.fulfill({ contentType: 'text/javascript', body: readFileSync(join(root, 'public', path)) });
      }
      if (path === '/api/market-delegation/session/capabilities') {
        return route.fulfill({ json: { role, destinations: [fromHub ? 'hub' : 'shipping'], markets: [{ market_code: 'KM' }] } });
      }
      if (path === workspace) {
        reads++;
        return route.fulfill({ json: { transit: { ready: [], in_transit: [] } } });
      }
      if (path === workspace + '/international') return route.fulfill({ json: { shipments: [{ reference: 'INT-77' }] } });
      if (path === journey) {
        return route.fulfill({ json: { shipment: { reference: 'INT-77', stage, customs_reference: customsReference, customs_paid_kmf: paid }, box_journey: { boxes: [] } } });
      }
      if (admin && [workspace + '/customs/shipments', journey + '/link-customs', journey + '/customs-amount', journey + '/transition'].includes(path)) {
        const body = route.request().postDataJSON();
        customsWrites.push(body);
        if (path.endsWith('/link-customs')) customsReference = body.customs_reference;
        if (path.endsWith('/customs-amount')) paid = Number(body.amount_kmf);
        if (path.endsWith('/transition')) stage = body.to_stage;
        return route.fulfill({ json: {} });
      }
      if (path === journey + '/box-scan') {
        writes.push(route.request().postDataJSON());
        if (writes.length === 1) return route.fulfill({ status: 409, json: { code: 'REFUS', error: 'Étape précédente requise' } });
        return route.fulfill({ status: 201, json: {} });
      }
      return route.abort();
    });

    await page.goto('http://v44-r4.test' + (fromHub ? '/admin#shippingMarket=KM&shipment=INT-77' : ''));
    await expect(page.locator('#main .tabs')).toHaveCount(1);
    await expect(page.locator('#main iframe, #main .footer, #main .notice, #main .integrated-launch')).toHaveCount(0);

    await page.getByRole('button', { name: 'Manifestes & preuves' }).click();
    await expect(page.getByRole('heading', { name: 'Manifestes & preuves' })).toBeVisible();

    if (admin) {
      const submit = async (kind, fields) => {
        const form = page.locator('[data-wform=' + kind + ']');
        for (const [field, value] of Object.entries(fields)) await form.locator('[name=' + field + ']').fill(value);
        await form.locator('[data-w=' + kind + ']').click();
      };
      const success = kind => expect(page.locator('[data-wform=' + kind + '] [data-w-out]'))
        .toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
      await submit('createCustoms', { customs_reference: 'D-77', shipment_date: '2026-12-05', cif_value_kmf: '500' });
      await success('createCustoms');
      await submit('readJourney', { reference: 'INT-77' });
      await submit('linkCustoms', { customs_reference: 'D-77', proof_ref: 'P-LIEN' });
      await expect(page.getByText('Douane D-77 · Droits et taxes Non projeté')).toBeVisible();
      await submit('customsAmount', { amount_kmf: '0', proof_ref: 'P-DROITS' });
      await expect(page.getByText('Douane D-77 · Droits et taxes 0 KMF')).toBeVisible();
      await page.locator('[data-wform=transition] [name=to_stage]').selectOption('customs_released');
      await submit('transition', { proof_ref: 'P-MAINLEVEE' });
      await success('transition');
      expect(customsWrites).toEqual([
        { reference: 'D-77', shipment_date: '2026-12-05', cif_value_kmf: 500, parcel_refs: [] },
        { customs_reference: 'D-77', proof_ref: 'P-LIEN' },
        { amount_kmf: '0', proof_ref: 'P-DROITS' },
        { to_stage: 'customs_released', proof_ref: 'P-MAINLEVEE' },
      ]);
      expect(reads).toBe(5);
      return;
    }
    await expect(page.locator('[data-wform=createCustoms]')).toHaveCount(0);
    const form = page.locator('[data-wform=boxScan]');
    const scan = form.locator('[data-w=boxScan]');
    if (fromHub) {
      await expect(form.locator('[name=reference]')).toHaveValue('INT-77');
      await expect(form.locator('[name=reference]')).toHaveAttribute('readonly', '');
      await expect(page.locator('[data-wform=confirmTransit]')).toHaveCount(0);
    } else {
      await form.locator('[name=reference]').fill('INT-77');
    }
    await form.locator('[name=qr_code]').fill('KB-1');
    await form.locator('[name=confirmed]').check();
    await scan.click();
    await expect(form.locator('[data-w-out]')).toHaveText('REFUS · Étape précédente requise');
    await expect(form.locator('[name=qr_code]')).toHaveValue('KB-1');

    await scan.dblclick();
    await expect(form.locator('[data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
    expect(writes).toEqual(Array(2).fill({ event_type: fromHub ? 'HUB_HANDOVER' : 'CARRIER_ACCEPTED', qr_code: 'KB-1', confirmed: true }));
    expect(reads).toBe(2);
  });
}
