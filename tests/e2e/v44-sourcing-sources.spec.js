/**
 * @e2e v44-sourcing-sources.spec.js
 * @feature dashboard
 * @brief V44 Sources : interrupteurs, confirmation avant passage réel, refus non certifiée, recettes masquées. Fournisseur externe simulé.
 */
'use strict';
const { test, expect } = require('@playwright/test');
const { join } = require('node:path');
const base = join(__dirname, '../../public/dashboards');

async function open(page, options = {}) {
  await page.setContent('<main><div id="sources"></div></main>');
  await page.addStyleTag({ path: join(base, 'v43/v43.css') });
  await page.addStyleTag({ path: join(base, 'v44/bridge/transaction-forms.css') });
  await page.addScriptTag({ path: join(base, 'v44/bridge/sourcing-sources.js') });
  await page.evaluate(async options => {
    const row = (ref, label, more) => ({ source_ref: ref, label, recipe: false, archived: false, connector_ready: true, credential_status: 'valid', autopilot_enabled: false, autopilot_ready: true, production_runtime_certified: true, state: 'ready', connection: { verified: true }, auth: { mode: 'api_key', fields: [{ key: 'api_key', label: 'Clé API', secret: true }] }, last_capture_at: null, ...more });
    const db = [row('api:cj', 'CJ'), row('api:aliexpress', 'AliExpress', { autopilot_ready: false, production_runtime_certified: false, state: 'to_certify' }), row('api:noon:E2E-HUB-V1-1', 'noon', { recipe: true, autopilot_ready: false, state: 'to_configure', connector_ready: false })];
    window.writes = [];
    const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => structuredClone(body) });
    await window.V44SourcingSources.mount(document.getElementById('sources'), { canWrite: true, isAdmin: true, ...options, request: async (url, o = {}) => {
      if (!o.method) return json(url.endsWith('/catalog') ? { connectors: [{ label: 'Allegro', adapter: 'allegro', can_create: true }] } : { source_controls: db });
      window.writes.push(o.method + ' ' + decodeURIComponent(url.split('/sourcing')[1]));
      const s = db.find(x => url.includes(encodeURIComponent(x.source_ref)));
      if (url.endsWith('/activate')) { s.autopilot_enabled = true; s.state = 'active'; }
      if (url.endsWith('/deactivate')) { s.autopilot_enabled = false; s.state = 'ready'; }
      if (url.endsWith('/prepare')) { s.autopilot_ready = s.production_runtime_certified = true; s.state = 'ready'; }
      return json({ ok: true, result: { ok: true } });
    } });
  }, options);
}
const card = (page, ref) => page.locator(`[data-source-ref="${ref}"]`);

test('ON demande confirmation, puis OFF ; une annulation n’écrit rien', async ({ page }) => {
  await open(page);
  const toggle = card(page, 'api:cj').getByRole('switch');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  page.once('dialog', d => d.dismiss());
  await toggle.click();
  expect(await page.evaluate(() => window.writes)).toEqual([]);
  let message = '';
  page.on('dialog', d => { message = d.message(); return d.accept(); });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  expect(message).toBeTruthy();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  expect(await page.evaluate(() => window.writes)).toEqual(['POST /sources/api:cj/activate', 'POST /sources/api:cj/deactivate']);
});

test('une source non certifiée ne peut pas passer sur ON ; certifier la laisse sur OFF', async ({ page }) => {
  await open(page);
  const ali = card(page, 'api:aliexpress');
  await expect(ali.getByRole('switch')).toBeDisabled();
  await expect(ali).toContainText('Certifiez d’abord la source');
  page.on('dialog', d => d.accept());
  await ali.getByRole('button', { name: 'Préparer et certifier' }).click();
  await expect(ali.getByRole('switch')).toBeEnabled();
  await expect(ali.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
});

test('recettes masquées par défaut ; consultation seule sans autorité ; aucun débordement', async ({ page }) => {
  await open(page);
  await expect(card(page, 'api:noon:E2E-HUB-V1-1')).toHaveCount(0);
  await expect(page.getByText('1 de recette masquée(s)')).toBeVisible();
  await page.getByLabel('Afficher les données de recette').check();
  await expect(card(page, 'api:noon:E2E-HUB-V1-1')).toBeVisible();
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  }
  await open(page, { canWrite: false, isAdmin: false });
  await expect(page.getByLabel('Afficher les données de recette')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Importer|Ajouter|Certifier/ })).toHaveCount(0);
  await expect(card(page, 'api:cj').getByRole('switch')).toBeDisabled();
});
