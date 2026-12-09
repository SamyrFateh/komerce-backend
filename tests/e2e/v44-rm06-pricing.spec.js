/**
 * @e2e v44-rm06-pricing.spec.js
 * @feature dashboard
 * @brief RM06 V44 : gestes Prix & économie du responsable de marché sur /dashboards/v43/eco/ ; visibles seulement avec la capability, écriture relue (composant), aucun bloc sans droit.
 */
'use strict';
const path = require('path');
const { test, expect } = require('@playwright/test');
const { costCenters } = require('./pixel-v43/app-eco-finance');
const { capsResponse } = require('./v43-capabilities-fixture');
const V43 = path.join(__dirname, '..', '..', 'public', 'dashboards', 'v43');
const ORIGIN = 'http://komerce.test';
test.use({ viewport: { width: 1440, height: 900 } });
async function open(page, capabilities, writes) {
  let value = 100;
  await page.route(ORIGIN + '/**', async r => {
    const q = r.request(), p = new URL(q.url()).pathname;
    if (p.startsWith('/dashboards/v43/')) return r.fulfill({ path: path.join(V43, p.slice('/dashboards/v43/'.length)) });
    if (p === '/api/market-delegation/session/capabilities') { const c = capsResponse('market_operator', { memberships: [{ market_code: 'KM', capabilities }] }); return r.fulfill({ status: c.status, json: c.json }); }
    if (p.endsWith('/cost-centers')) return r.fulfill({ json: costCenters('KM') });
    if (p === '/api/admin/workspaces/pricing/market/KM') return r.fulfill({ json: { scope: { market_code: 'KM', market_currency: 'KMF' }, simulation_products: [{ product_ref: 'KPR-1', name: 'Sac' }], cost_components: [{ key: 'transport', label: 'Transport', default_value: value, unit: 'KMF', inherited: value === 100 }] } });
    if (q.method() === 'POST') { writes.push(p + ' ' + q.postData()); if (p.endsWith('/transport/update')) value = JSON.parse(q.postData()).default_value; return r.fulfill({ json: { ok: true, result: {} } }); }
    return r.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN + '/dashboards/v43/eco/index.html', { waitUntil: 'domcontentloaded' });
}
test('capabilities RM06 détenues : blocs visibles, mise à jour relue', async ({ page }) => {
  const writes = [];
  await open(page, ['pricing.read', 'pricing.simulate', 'pricing.cost_component.update', 'pricing.cost_component.reset', 'market.observation.record'], writes);
  const host = page.locator('#rm-pricing-actions');
  await expect(host.locator('[data-rm-block]')).toHaveCount(4);
  await host.locator('[data-rm-form="update"] select[name="key"]').selectOption('transport');
  await host.locator('[data-rm-form="update"] input[name="value"]').fill('150');
  await host.locator('[data-rm-form="update"] button[type="submit"]').click();
  await expect(host.locator('[data-rm-msg="update"]')).toContainText('relu');
  expect(writes[0]).toContain('/api/admin/workspaces/pricing/market/KM/cost-components/transport/update');
});
test('sans capability RM06 : aucun bloc', async ({ page }) => {
  await open(page, ['pricing.read'], []);
  await expect(page.locator('#root')).not.toBeEmpty();
  await expect(page.locator('#rm-pricing-actions [data-rm-block]')).toHaveCount(0);
});
