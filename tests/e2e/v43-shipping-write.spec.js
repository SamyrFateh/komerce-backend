/**
 * @e2e v43-shipping-write.spec.js
 * @feature dashboard
 * @brief Expéditions & douane V43, lot C : gestes de transit (scan carton, étape du dossier, transit d'un colis) sur API SIMULÉE. Vérifie la requête (méthode, route, corps exact),
 * l'anti double-clic, la saisie conservée et le message serveur tel quel en cas de refus, et la RELECTURE (nouveau GET du workspace) après 2xx. Aucune mise à jour locale.
 */
'use strict';
const { test, expect } = require('@playwright/test');
const { mountShipping } = require('./pixel-v43/app-shipping');
const models = { KM: { name: 'Marché KM', currency: 'KMF', rows: [{ ref: 'COL-1', stage: 'FORWARDER', units: 2, health: 'GREEN', cause: null }, { ref: 'EXP-1', stage: 'CUSTOMS', units: 1, health: 'GREEN', cause: null }] } };
const WS = '/api/admin/workspaces/shipping-customs/market/KM';
const wsReads = reads => reads.filter(u => u === WS).length;

test('scan carton : refus serveur affiché tel quel, saisie conservée ; puis succès, un seul envoi malgré le double clic, relecture', async ({ page }) => {
  const reads = [], writes = [];
  const onWrite = async (m, p, b, n) => {
    if (n === 1) return { status: 409, json: { error: 'Étape précédente non scannée', code: 'CUSTODY_PREREQUISITE_MISSING' } };
    await new Promise(r => setTimeout(r, 400));
    return { status: 201, json: { ok: true, result: {} } };
  };
  await mountShipping(page, { role: 'admin', markets: ['KM'], models, reads, writes, onWrite });
  const box = page.locator('[data-wform="boxScan"]');
  await expect(box).toBeVisible();
  await box.locator('[name=reference]').fill('INT-77');
  await box.locator('[name=event_type]').selectOption('CARRIER_LOADED');
  await box.locator('[name=qr_code]').fill('KB-1');
  await box.locator('[name=proof_ref]').fill('PREUVE-9');
  await box.locator('[name=confirmed]').check();
  await box.locator('[data-w=boxScan]').click();
  await expect(box.locator('[data-w-out]')).toHaveText('CUSTODY_PREREQUISITE_MISSING · Étape précédente non scannée');
  await expect(box.locator('[name=qr_code]')).toHaveValue('KB-1');
  await expect(box.locator('[data-w=boxScan]')).toBeEnabled();
  expect(writes[0]).toEqual({ method: 'POST', path: WS + '/international/INT-77/box-scan', body: { event_type: 'CARRIER_LOADED', qr_code: 'KB-1', confirmed: true, proof_ref: 'PREUVE-9' } });
  const before = wsReads(reads);
  await box.locator('[data-w=boxScan]').dblclick();
  await expect(box.locator('[data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  expect(writes.length).toBe(2);
  expect(wsReads(reads)).toBe(before + 1);
});

test('étape du dossier et transit d\'un colis : routes et corps exacts, relecture après 2xx', async ({ page }) => {
  const reads = [], writes = [];
  await mountShipping(page, { role: 'agent_transitaire', markets: ['KM'], models, reads, writes, onWrite: async () => ({ status: 200, json: { ok: true, result: {} } }) });
  const tr = page.locator('[data-wform="transition"]');
  await tr.locator('[name=reference]').fill('INT-77');
  await tr.locator('[name=to_stage]').selectOption('in_transit');
  await tr.locator('[data-w=transition]').click();
  await expect(tr.locator('[data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  const ct = page.locator('[data-wform="confirmTransit"]');
  await ct.locator('[name=reference]').fill('P-COL-1');
  await ct.locator('[name=notes]').fill('RAS');
  await ct.locator('[data-w=confirmTransit]').click();
  await expect(ct.locator('[data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  expect(writes).toEqual([
    { method: 'POST', path: WS + '/international/INT-77/transition', body: { to_stage: 'in_transit' } },
    { method: 'POST', path: WS + '/parcels/P-COL-1/confirm-transit', body: { notes: 'RAS' } }]);
  expect(wsReads(reads)).toBe(3);
});
