/**
 * @e2e shipment-steps.spec.js
 * @feature dashboard
 * @brief Carte du geste transitaire / douane : caméra du téléphone, plusieurs KomBox, reprise d'un dossier déjà commencé, retenue.
 */
'use strict';
const { test, expect } = require('@playwright/test');
const { join } = require('node:path');
const root = join(__dirname, '../..');
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function open(page, post, ship, { boxes = [], customs = [], refuse = null, camera = null } = {}) {
  await page.route('**/*', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await page.route('https://steps.test/', route => route.fulfill({ contentType: 'text/html', body: '<main><div data-v44-shipment-steps></div></main>' }));
  await page.goto('https://steps.test/');
  if (camera) await page.evaluate(code => {
    window.BarcodeDetector = class { async detect() { return [{ rawValue: code }]; } };
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => document.createElement('canvas').captureStream() } });
  }, camera);
  await page.addStyleTag({ path: join(root, 'public/dashboards/v44/bridge/transaction-forms.css') });
  for (const file of ['v43/shipping/shipping-writer.js', 'v44/bridge/shipment-steps.js']) await page.addScriptTag({ path: join(root, 'public/dashboards', file) });
  await page.evaluate(({ post, ship, boxes, customs, refuse }) => {
    window.calls = []; window.done = [];
    window.KomerceV44ShipmentSteps.mount(document.querySelector('[data-v44-shipment-steps]'), { post,
      state: { market: 'CM', scope: { currency: 'XAF' }, customs: { shipments: customs }, journey: { shipment: { reference: 'EXP-1', ...ship }, box_journey: { boxes: boxes.map(proofs => ({ proofs: proofs.map(event_type => ({ event_type })) })) } } },
      fetch: async (url, init) => { const body = JSON.parse(init.body), verb = url.split('/').at(-1); window.calls.push([verb, body, Boolean(init.headers['X-Hub-Task-Session'])]);
        return refuse === verb ? new Response(JSON.stringify({ error: 'Refus du serveur' }), { status: 409 }) : new Response(JSON.stringify({ ok: true, result: { shipment: { reference: 'CUS-9' } } }), { status: 200 }); },
      onDone: async (text, bad = false) => { window.done.push([text, bad]); } });
  }, { post, ship, boxes, customs, refuse });
  return { card: page.locator('.v44-step'), calls: async () => (await page.evaluate(() => window.calls)).map(([verb, body, session]) => { expect(session).toBe(true); return verb === 'task-lease' ? body.operation : [verb, body]; }), done: () => page.evaluate(() => window.done) };
}

test('téléphone : la caméra vaut scan ; une KomBox sur deux ne fait pas avancer l’expédition', async ({ page }) => {
  const s = await open(page, 'transport', { stage: 'handed_over' }, { boxes: [[], []], camera: 'KMR-BOX-1' });
  await expect(s.card).toContainText('0 sur 2 KomBox reçues');
  await s.card.getByRole('button', { name: 'Scanner avec la caméra' }).click();
  await expect.poll(s.done).toEqual([['KomBox reçue. Encore 1 KomBox.', false]]);
  expect(await s.calls()).toEqual(['claim', ['box-scan', { event_type: 'CARRIER_ACCEPTED', qr_code: 'KMR-BOX-1', confirmed: true, proof_ref: 'SCAN A LA RECEPTION' }], 'release']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test('douane : dossier déjà ouvert repris, droits seuls, puis bon à enlever plus tard', async ({ page }) => {
  const s = await open(page, 'customs', { stage: 'arrived' }, { customs: [{ ref: 'CUS-1', active: true }, { ref: 'CUS-2', active: true, held: true }, { ref: 'CUS-3', active: true, journey: 'EXP-7' }] });
  await expect(s.card.locator('[name=customs_reference] option')).toHaveText(['Nouveau dossier', 'CUS-1 (déjà ouvert)']);
  await s.card.locator('[name=customs_reference]').selectOption('CUS-1'); await expect(s.card.locator('[name=declared_value]')).toBeHidden();
  await s.card.locator('[name=duties]').fill('12 500'); await s.card.locator('[name=receipt]').fill('Q-5');
  await s.card.getByRole('button', { name: 'Enregistrer les droits, bon à enlever plus tard' }).click();
  await expect.poll(s.done).toEqual([['Droits et taxes enregistrés. Il reste le bon à enlever.', false]]);
  expect(await s.calls()).toEqual(['claim', ['link-customs', { customs_reference: 'CUS-1', proof_ref: 'DOSSIER DE DOUANE CUS-1' }], ['customs-amount', { amount: '12500', currency: 'XAF', proof_ref: 'QUITTANCE Q-5' }], 'release']);
});

test('douane : reprise au bon à enlever, retenue bloquante, refus en cours de route relu', async ({ page }) => {
  let s = await open(page, 'customs', { stage: 'arrived', customs_reference: 'CUS-1', customs_paid_kmf: 0 }, { customs: [{ ref: 'CUS-1', active: true }] });
  await expect(s.card.locator('input')).toHaveCount(1); await s.card.locator('[name=release_note]').fill('B-1'); await s.card.getByRole('button', { name: 'C’est dédouané' }).click();
  await expect.poll(s.calls).toEqual(['claim', ['transition', { to_stage: 'customs_released', proof_ref: 'BON A ENLEVER B-1' }], 'release']);
  for (const stage of ['arrived', 'customs_released']) { s = await open(page, 'customs', { stage, customs_reference: 'CUS-1' }, { customs: [{ ref: 'CUS-1', active: true, held: true, holdReason: 'Pièce manquante' }] }); await expect(s.card).toContainText('La douane retient cette expédition'); await expect(s.card.getByRole('button')).toHaveCount(0); }
  s = await open(page, 'customs', { stage: 'arrived' }, { refuse: 'customs-amount' });
  for (const [name, value] of [['declared_value', '1000'], ['duties', '0'], ['receipt', 'Q'], ['release_note', 'B']]) await s.card.locator('[name=' + name + ']').fill(value);
  await s.card.getByRole('button', { name: 'C’est dédouané' }).click();
  await expect.poll(s.done).toEqual([['Refus du serveur', true]]);
  expect((await s.calls()).map(call => Array.isArray(call) ? call[0] : call)).toEqual(['claim', 'shipments', 'link-customs', 'customs-amount', 'release']);
});
