/**
 * @e2e relay-spaces.spec.js
 * @feature logistics + dashboard
 * @brief V35 R2 : scan KOMBOX en lecture (contenu attendu et repère avant tout scan article), En attente et Historique en lecture seule, recherche limitée aux lignes du relais.
 */
'use strict';
const path = require('path');
const { test, expect } = require('@playwright/test');

const MODULE = path.join(__dirname, '../../public/dashboards/canonical/js/relay-spaces.js');
const SHIPMENTS = {
  shipments: [
    { reference: 'INT-KM-1', stage: 'hub_ready', receivable: true, boxes: [{ reference: 'G6-KOMBOX-1', orders: [
      { reference: 'KM-AB12-C01', items: [{ product: 'Chaise', expected: 2, missing: 1, received: null }] }] }] },
    { reference: 'INT-KM-0', stage: 'relay_received', receivable: false, boxes: [{ reference: 'G6-KOMBOX-0', orders: [] }] },
  ],
};

test('KOMBOX scannée : contenu attendu et repère affichés en lecture seule, erreur rouge si inconnue', async ({ page }) => {
  await page.setContent('<main><div id="host"></div></main>');
  await page.addScriptTag({ path: MODULE });
  await page.evaluate(() => {
    window.calls = [];
    const jsonRequest = async (_f, url, options) => {
      window.calls.push({ url, method: (options && options.method) || 'GET' });
      if (url.includes('code=UNKNOWN')) { const e = new Error('x'); e.code = 'RELAY_BOX_NOT_FOUND'; throw e; }
      return { ok: true, shipment_reference: 'INT-KM-1', box_reference: 'G6-KOMBOX-1',
        items: [{ order_item_id: 'i1', product: 'Chaise', expected_in_box: 2, repere: 'K', attested: false }] };
    };
    KomerceRelaySpaces.mountBoxReader(document.getElementById('host'), { document, fetch: () => {}, jsonRequest, endpoint: s => '/api/x/' + s });
  });
  const scan = page.getByLabel('Scanner la KOMBOX à réceptionner');
  await scan.fill('KQ1_BOX'); await scan.press('Enter');
  await expect(page.locator('[data-relay-box-result]')).toContainText('G6-KOMBOX-1');
  await expect(page.locator('[data-relay-repere]')).toHaveText('K');
  await expect(page.locator('[data-relay-box-item]')).toContainText('Chaise');
  await expect(page.locator('[data-relay-box-item]')).toContainText('À contrôler');
  await scan.fill('UNKNOWN'); await scan.press('Enter');
  await expect(page.locator('[data-relay-box-result]')).toContainText('KOMBOX introuvable pour ce relais');
  // Lecture seule : uniquement des GET, aucun champ d'écriture.
  const methods = await page.evaluate(() => window.calls.map(c => c.method));
  expect(methods.every(m => m === 'GET')).toBe(true);
});

test('En attente et Historique en lecture seule ; la recherche ne filtre que les lignes chargées', async ({ page }) => {
  await page.setContent('<main id="root"><input id="q" type="search"><section id="p"></section><section id="h"></section></main>');
  await page.addScriptTag({ path: MODULE });
  await page.evaluate(shipments => {
    const s = KomerceRelaySpaces;
    s.renderPending(document.getElementById('p'), document, shipments, null);
    s.renderHistory(document.getElementById('h'), document, shipments, 'KM');
    s.bindSearch(document.getElementById('root'), document.getElementById('q'));
  }, SHIPMENTS);
  await expect(page.locator('[data-relay-pending-row]')).toHaveCount(1);
  await expect(page.locator('[data-relay-pending-row]')).toContainText('KM-AB12-C01');
  await expect(page.locator('#p button, #p input, #h button, #h input')).toHaveCount(0);
  await expect(page.locator('[data-relay-history-row]')).toHaveCount(1);
  await expect(page.locator('[data-relay-history-row]')).toContainText('INT-KM-0');
  await page.locator('#q').fill('zzz');
  await expect(page.locator('[data-relay-pending-row]')).toBeHidden();
  await page.locator('#q').fill('ab12');
  await expect(page.locator('[data-relay-pending-row]')).toBeVisible();
});
