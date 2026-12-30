/**
 * @e2e v44-rm-partners-cash.spec.js
 * @feature dashboard
 * @brief RM04 (partenaires, page prestataires) et RM07 (politique de caisse, page Finance) V44 : visibles seulement avec la capability, écriture relue ; aucun bloc sans droit.
 */
'use strict';
const path = require('path');
const { test, expect } = require('@playwright/test');
const { workspace } = require('./pixel-v43/app-eco-finance');
const { capsResponse } = require('./v43-capabilities-fixture');
const V43 = path.join(__dirname, '..', '..', 'public', 'dashboards', 'v43');
const ORIGIN = 'http://komerce.test';
test.use({ viewport: { width: 1440, height: 900 } });
async function open(page, page_, capabilities, writes) {
  const partners = []; let policy = { cash_enabled: true, confirmation_mode: 'SINGLE', custody_max_days: null };
  await page.route(ORIGIN + '/**', async r => {
    const q = r.request(), p = new URL(q.url()).pathname;
    if (p.startsWith('/dashboards/v43/')) return r.fulfill({ path: path.join(V43, p.slice('/dashboards/v43/'.length)) });
    if (p === '/api/market-delegation/session/capabilities') { const c = capsResponse('market_operator', { memberships: [{ market_code: 'KM', capabilities }] }); return r.fulfill({ status: c.status, json: c.json }); }
    if (p === '/api/admin/partners' && q.method() === 'GET') return r.fulfill({ json: partners });
    if (p === '/api/admin/partners' && q.method() === 'POST') { writes.push('POST ' + p + ' ' + q.postData()); partners.push({ id: 'p1', ...JSON.parse(q.postData()) }); return r.fulfill({ status: 201, json: { id: 'p1' } }); }
    if (p.endsWith('/cash-control-policy')) { if (q.method() === 'PUT') { writes.push('PUT ' + p + ' ' + q.postData()); policy = { ...policy, ...JSON.parse(q.postData()) }; return r.fulfill({ json: { success: true } }); } return r.fulfill({ json: { policy, can_manage: true } }); }
    if (p === '/api/admin/workspaces/accounting/market/KM') return r.fulfill({ json: workspace('KM') });
    return r.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN + '/dashboards/v43/' + page_ + '/index.html', { waitUntil: 'domcontentloaded' });
}
test('RM04 : partenaires listés et créés avec les capabilities, relecture confirmée', async ({ page }) => {
  const writes = []; await open(page, 'providers', ['network.read', 'partners.read', 'partners.manage'], writes);
  const host = page.locator('#rm-partners-actions');
  await expect(host.locator('[data-rm-empty]')).toBeVisible();
  await host.locator('[data-rm-partner-entry] > summary').click();
  await host.locator('input[name="name"]').fill('Relais Itsandra'); await host.locator('select[name="partner_type"]').selectOption('relais_simple');
  await host.locator('button[type="submit"]').click();
  await expect(host.locator('[data-rm-msg]')).toContainText('relu'); await expect(host.locator('table')).toContainText('Relais Itsandra');
  expect(writes[0]).toContain('"country_code":"KM"');
});
test('RM04 : sans partners.*, aucun registre', async ({ page }) => {
  await open(page, 'providers', ['network.read'], []); await expect(page.locator('main')).not.toBeEmpty(); await expect(page.locator('#rm-partners-actions [data-rm-partners]')).toHaveCount(0);
});
test('RM07 : politique de caisse modifiée et relue sur le marché courant', async ({ page }) => {
  const writes = []; await open(page, 'finance', ['finance.read', 'cash_control.policy.manage'], writes);
  await page.locator('#other-actions summary').click(); await page.locator('#other-actions [data-tab="Politique de caisse"]').click();
  const host = page.locator('#rm-cash-policy');
  await host.locator('select[name="confirmation_mode"]').selectOption('DUAL_ALWAYS'); await host.locator('button[type="submit"]').click();
  await expect(host.locator('[data-rm-msg]')).toContainText('relue');
  expect(writes[0]).toContain('/api/market-delegation/markets/KM/cash-control-policy');
});
test('RM07 : sans cash_control.policy.manage, aucune politique', async ({ page }) => {
  await open(page, 'finance', ['finance.read'], []); await expect(page.locator('main')).not.toBeEmpty(); await expect(page.locator('#rm-cash-policy, [data-tab="Politique de caisse"]')).toHaveCount(0);
});
