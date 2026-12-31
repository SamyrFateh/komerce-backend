/**
 * @e2e v44-rm-case-structure.spec.js
 * @feature dashboard
 * @brief RM09 (litiges clients, page Clients) et RM10 (événements de structure, page Prix & économie) V44 : visibles seulement avec la capability, écriture relue ; aucun bloc sans droit.
 */
'use strict';
const path = require('path');
const { test, expect } = require('@playwright/test');
const { costCenters } = require('./pixel-v43/app-eco-finance');
const { capsResponse } = require('./v43-capabilities-fixture');
const V43 = path.join(__dirname, '..', '..', 'public', 'dashboards', 'v43');
const ORIGIN = 'http://komerce.test';
test.use({ viewport: { width: 1440, height: 900 } });
async function open(page, page_, capabilities, writes) {
  let status = 'open'; const events = [];
  await page.route(ORIGIN + '/**', async r => {
    const q = r.request(), p = new URL(q.url()).pathname;
    if (p.startsWith('/dashboards/v43/')) return r.fulfill({ path: path.join(V43, p.slice('/dashboards/v43/'.length)) });
    if (p === '/api/market-delegation/session/capabilities') { const c = capsResponse('market_operator', { memberships: [{ market_code: 'KM', capabilities }] }); return r.fulfill({ status: c.status, json: c.json }); }
    if (p.endsWith('/client-cases/disputes/d1')) { writes.push('PUT ' + p + ' ' + q.postData()); status = JSON.parse(q.postData()).status; return r.fulfill({ json: { success: true } }); }
    if (p.endsWith('/client-cases/disputes')) return r.fulfill({ json: { market: { code: 'KM' }, actor_capabilities: capabilities, disputes: [{ id: 'd1', order_reference: 'KM-1', type: 'product_return', level: 1, status, description: 'Colis abîmé' }] } });
    if (p.endsWith('/cost-centers')) return r.fulfill({ json: costCenters('KM') });
    if (p === '/api/admin/workspaces/pricing/market/KM') return r.fulfill({ json: { scope: { market_code: 'KM', market_currency: 'KMF' } } });
    if (p.endsWith('/KM/charges')) return r.fulfill({ json: { charges: [{ id: 'c1', name: 'Loyer entrepôt', family: 'structure' }] } });
    if (p.endsWith('/structure-events') && q.method() === 'POST') { const b = JSON.parse(q.postData()); writes.push('POST ' + p + ' ' + q.postData()); events.push({ id: 'e1', charge_name_snapshot: 'Loyer entrepôt', ...b }); return r.fulfill({ status: 201, json: { ok: true } }); }
    if (p.endsWith('/structure-events')) return r.fulfill({ json: { events } });
    return r.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN + '/dashboards/v43/' + page_ + '/index.html', { waitUntil: 'domcontentloaded' });
}
test('RM09 : litige passé en traitement et relu avec client.case.handle', async ({ page }) => {
  const writes = []; await open(page, 'clients', ['client.read', 'client.case.handle'], writes);
  const host = page.locator('#rm-client-case'); await expect(host).toContainText('Colis abîmé');
  await host.getByRole('button', { name: 'Traiter' }).click(); await host.locator('select[name="status"]').selectOption('processing'); await host.locator('button[type="submit"]').click();
  await expect(host.locator('[data-rm-msg]')).toContainText('relu'); expect(writes[0]).toContain('/KM/client-cases/disputes/d1');
});
test('RM09 : sans client.case.handle, aucun poste litiges', async ({ page }) => {
  await open(page, 'clients', ['client.read'], []); await page.waitForTimeout(300); await expect(page.locator('#rm-client-case')).toHaveCount(0);
});
test('RM10 : constat de charge relu avec structure.event.record', async ({ page }) => {
  const writes = []; await open(page, 'eco', ['pricing.read', 'structure.event.record'], writes);
  const host = page.locator('#rm-structure-actions'); await expect(host.locator('[data-rm-empty]')).toBeVisible();
  const f = host.locator('[data-rm-structure-form="accrual"]');
  await f.locator('select[name="charge_id"]').selectOption('c1'); await f.locator('input[name="from"]').fill('2026-11-01'); await f.locator('input[name="to"]').fill('2026-12-01');
  await f.locator('input[name="amount"]').fill('50000'); await f.locator('input[name="fx_source"]').fill('Taux fixe'); await f.locator('input[name="evidence_ref"]').fill('FAC-12'); await f.locator('button[type="submit"]').click();
  await expect(host.locator('[data-rm-msg]')).toContainText('relu'); expect(writes[0]).toContain('"currency":"KMF"');
});
test('RM10 : sans structure.event.record, aucun formulaire', async ({ page }) => {
  await open(page, 'eco', ['pricing.read'], []); await page.waitForTimeout(300); await expect(page.locator('#rm-structure-actions')).toHaveCount(0);
});
