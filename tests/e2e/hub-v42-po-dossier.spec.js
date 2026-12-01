/**
 * @e2e hub-v42-po-dossier.spec.js
 * @feature dashboard + logistics
 * @brief Forme V42 du dossier PO (réception, étiquetage, bilan, récapitulatif) : aucun identifiant technique à l'écran, lecture seule Direction, gestes Agent Hub conservés.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');

const CANONICAL = path.join(__dirname, '..', '..', 'public', 'dashboards', 'canonical');
const ORIGIN = 'http://komerce.test';
const SHOTS = path.join(__dirname, '..', '..', 'docs', 'recette', 'responsable-hub-v35', 'fidelite-v42');
const PO_ID = '10e10000-0000-4000-8000-0000000000e1';
const PKG = 'SUPPLIER_PACKAGE-69bae6b7-1111-4222-8333-24f66a5282f6';
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const po = (extra = {}) => ({
  id: PO_ID, reference: 'PO-10E1', market: 'CG', supplier: 'Atlas Distribution', order_references: ['K8F2A91', 'K6B3F72'], order_count: 2,
  order_lines: [
    { order_ref: 'K8F2A91', product: 'Robe mi-longue', product_sku_id: 's1', ordered: 1, expected: 1, received: 0, missing: 1, fifo_next: true },
    { order_ref: 'K6B3F72', product: 'Coffret tournevis', product_sku_id: 's2', ordered: 3, expected: 3, received: 1, missing: 2 },
  ],
  ordered: 4, expected: 4, received: 1, missing: 3, anomalies: 0, purchase_stage: 'confirmed', purchase_step: 'received',
  trigger_mode: 'manual', sent_at: '2026-11-28T10:00:00Z', sent_channel: 'EMAIL', confirmed_at: '2026-11-29T09:00:00Z', amount: { value: 28, currency: 'EUR' },
  exceptions: [], cancelled: false, reception_complete: false,
  receipt_evidence: [{ reference: PKG, state: 'SUPERSEDED', received_at: '2026-11-29T23:42:00Z' }, { reference: 'REC-2', state: 'QUALITY_CHECKED', received_at: '2026-11-30T08:00:00Z' }], ...extra,
});
const board = (p) => ({ scope: 'HUB_GLOBAL', markets: ['CG'], orders: [], purchase_orders: [p], customer_orders_pending: [], relay_reception: [], logistics_work: [] });

test.use({ viewport: { width: 1440, height: 900 } });

async function open(page, role, p = po(), { dossier = null, receivable = null, archive = false } = {}) {
  const supply = dossier || {
    purchase_orders: [{ id: PO_ID }], cockpit: { viewer: { role } }, supplier_quality_v3_enabled: true,
    receipts: [{ id: 'r1', reference: PKG, state: 'SUPERSEDED', po_ids: [PO_ID], qty: 1, single_purchase_order: true },
      { id: 'r2', reference: 'REC-2', state: 'RECEIVED', po_ids: [PO_ID], qty: 1, single_purchase_order: true }],
    fillable: [{ allocation_id: 'a1', purchase_order_id: PO_ID, quantity: 1, product: 'Coffret tournevis', relais_code: 'AJ01', source_state: 'QUALITY_CHECKED' }],
  };
  const recv = receivable || { purchase_orders: [{ purchase_order_id: PO_ID, po_status: 'confirmed', supplier: { name: 'Atlas Distribution' }, lines: [
    { product_name: 'Robe mi-longue', product_sku_id: 's1', expected_quantity: 1, received_quantity: 0, remaining_quantity: 1 },
    { product_name: 'Coffret tournevis', product_sku_id: 's2', expected_quantity: 3, received_quantity: 1, remaining_quantity: 2 }] }] };
  await page.route(ORIGIN + '/**', async route => {
    const url = new URL(route.request().url());
    if (route.request().method() !== 'GET') return route.fulfill({ status: 405, body: 'readonly' });
    if (url.pathname === '/admin/hub') return route.fulfill({ contentType: 'text/html', path: path.join(CANONICAL, 'index.html') });
    if (url.pathname.startsWith('/dashboards/canonical/')) {
      const file = path.join(CANONICAL, url.pathname.replace('/dashboards/canonical/', ''));
      return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: '' });
    }
    if (url.pathname === '/api/auth/me') return route.fulfill({ json: { role, id: 'f761a3ed-0000-4000-8000-000000000001' } });
    if (url.pathname === '/api/hub/board') return route.fulfill({ json: board(p) });
    if (url.pathname.endsWith('/supply')) return route.fulfill({ json: supply });
    if (url.pathname.endsWith('/supply/receipt-checks')) return route.fulfill({ json: { eligible: true, checks: [] } });
    if (url.pathname === '/api/scans/hub/receivable') return route.fulfill({ json: recv });
    if (url.pathname.includes('/stage-notes/')) return route.fulfill({ json: { notes: [] } });
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN + '/admin/hub');
  if (archive) await page.getByRole('button', { name: 'Historique PO' }).click();
  await page.locator('[data-hub-po-v8-card="' + PO_ID + '"]').click();
  await expect(page.locator('.kmc-hub-po-v8-dossier-head h2')).toHaveText('CG-PO-10E1');
}

test('Dossier PO · Agent Hub : réception & contrôle, tuiles, étiquetage, aucun identifiant technique', async ({ page }) => {
  await open(page, 'agent_hub');
  const panel = page.locator('.kmc-hub-po-v8-panel:not([hidden])');
  await expect(panel.locator('[data-hub-phase-header] [data-state="current"]')).toHaveText('Réception Hub');
  await expect(panel.locator('.kmc-hub-po-step')).toHaveCount(0);
  await expect(panel.locator('[data-hub-po-tiles] .kmc-hub-po-v8-metric small')).toHaveText(['Commandés', 'Conformes', 'Encore attendus', 'À étiqueter']);
  await expect(panel.getByRole('heading', { name: 'Réception & contrôle des articles' })).toBeVisible();
  await expect(panel.getByText('Arrivage partiel accepté')).toBeVisible();
  await expect(panel.getByRole('columnheader', { name: 'En défaut' })).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Étiquetage & vérification' })).toBeVisible();
  await expect(panel.getByText('Aucune quantité à recevoir')).toHaveCount(0);
  await expect(panel.locator('.kmc-hub-po-v8-actions').getByText('Réception & QR')).toHaveCount(0);
  await expect(panel.getByText('Colis fournisseur')).toHaveCount(1);
  const text = await page.locator('[data-hub-po-v8]').innerText();
  expect(text).not.toMatch(UUID);
  expect(text).not.toMatch(/SUPPLIER_PACKAGE|SUPERSEDED|QUALITY_CHECKED|RECEIVED/);
  await panel.locator('[data-hub-po-recap]').click();
  const drawer = page.locator('.kmc-hub-po-drawer:not([hidden])');
  await expect(drawer.getByRole('heading', { name: 'Décisions et preuves' })).toBeVisible();
  await expect(drawer).toContainText('Mode d’achat');
  await expect(drawer).toContainText('Envoi fournisseur');
  await expect(drawer).toContainText('E-mail');
  await expect(drawer).toContainText('Confirmation fournisseur');
  expect(await drawer.innerText()).not.toMatch(UUID);
  expect(await drawer.innerText()).not.toMatch(/SUPPLIER_PACKAGE|SUPERSEDED/);
  if (process.env.HUB_V42_SHOTS) {
    await page.keyboard.press('Escape');
    await expect(page.locator('.kmc-hub-po-drawer:not([hidden])')).toHaveCount(0);
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, 'dossier-po-agent-app.png'), fullPage: true });
  }
});

test('Dossier PO · Direction : lecture seule en réception, banc d’écart, bilan soldé', async ({ page }) => {
  const writes = [];
  page.on('request', r => { if (new URL(r.url()).hostname === 'komerce.test' && r.method() !== 'GET') writes.push(r.method()); });
  await open(page, 'admin', po({ anomalies: 1, exceptions: [{ kind: 'defect', reason: 'Article cassé' }] }));
  const panel = page.locator('.kmc-hub-po-v8-panel:not([hidden])');
  await expect(panel.locator('[data-hub-po-attention]')).toContainText('Article cassé');
  await expect(panel.getByRole('heading', { name: 'Réception & contrôle des articles' })).toBeVisible();
  await expect(panel.getByText('Lecture seule')).toHaveCount(2);
  await expect(panel.getByText('Commande K6B3F72')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Valider la réception' })).toHaveCount(0);
  await expect(panel.getByRole('heading', { name: 'Étiquetage & vérification' })).toBeVisible();
  expect(await page.locator('[data-hub-po-v8]').innerText()).not.toMatch(UUID);
  expect(writes).toEqual([]);
  if (process.env.HUB_V42_SHOTS) {
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, 'dossier-po-direction-app.png'), fullPage: true });
  }
});

test('Dossier PO · Bilan soldé : notice et étiquetage, sans identifiant technique', async ({ page }) => {
  await open(page, 'admin', po({ physical_settled: true, received: 4, missing: 0, reception_complete: true, order_lines: [{ order_ref: 'K8F2A91', product: 'Robe mi-longue', ordered: 1, expected: 1, received: 1, missing: 0 }] }), { archive: true });
  const panel = page.locator('.kmc-hub-po-v8-panel:not([hidden])');
  await expect(panel.getByText('Bilan physique soldé. Les articles restent traçables')).toBeVisible();
  await expect(panel.getByText('Quantités soldées')).toBeVisible();
  expect(await page.locator('[data-hub-po-v8]').innerText()).not.toMatch(UUID);
});
