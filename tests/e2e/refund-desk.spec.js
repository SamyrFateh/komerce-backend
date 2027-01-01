'use strict';
/** @test-kind e2e @test-runner playwright @test-requires none
 * @brief Remboursements : un article, un bouton, l'argent rendu ; oubli signalé, réponse perdue jamais rejouée, téléphone sans débordement. */
const { test, expect } = require('@playwright/test');
const fs = require('node:fs'), path = require('node:path');
const ORIGIN = 'https://refund.test', pub = file => fs.readFileSync(path.join(__dirname, '../../public', file), 'utf8'), ID = '11111111-1111-4111-8111-111111111111';
const order = { order: { id: ID, reference: 'CM-CM01-AAA100', status: 'available', paid: true, payment_mode: 'cash_relais', paid_at: '2026-12-28', client_name: 'Awa M.', relay_name: 'Relais Akwa', total: { amount: 12000, currency: 'XAF' } }, message: null, can_cancel_order: true,
  items: [{ id: 'a', name: 'Parapluie', quantity: 1, why: 'Déclaré manquant par le relais', max: 1, incident_id: 'i', amounts: [{ amount: 5000, currency: 'XAF' }], price: { amount: 5000, currency: 'XAF' } }, { id: 'b', name: 'Tapis', quantity: 1, why: 'Remis au client', max: 0, amounts: [], price: { amount: 7000, currency: 'XAF' } }] };
const row = more => ({ id: ID, reference: 'CM-CM01-AAA100', relay_name: 'Relais Akwa', client_name: 'Awa M.', product_name: 'Parapluie', quantity: 1, amount: 5000, currency: 'XAF', payment_mode: 'cash_relais', created_at: '2027-01-01', state: 'cash_give', ...more });
async function open(page, answer, { role = 'admin', width = 390 } = {}) {
  const sent = []; await page.setViewportSize({ width, height: 800 }); page.on('dialog', d => d.accept());
  await page.route(ORIGIN + '/**', async route => {
    const req = route.request(), url = new URL(req.url()).pathname, method = req.method();
    if (url.startsWith('/api/')) { const body = req.postDataJSON?.(); if (method === 'POST') sent.push([url, body]); const out = url === '/api/auth/me' ? { user: { id: 'u', role } } : answer(method, url, body); return out === 'perdue' ? route.abort() : route.fulfill({ status: out?.status >= 400 ? out.status : 200, contentType: 'application/json', body: JSON.stringify(out) }); }
    const file = url === '/' ? 'g8-remboursements.html' : url.slice(1); if (!fs.existsSync(path.join(__dirname, '../../public', file))) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'text/javascript' : 'text/html', body: pub(file) });
  });
  await page.goto(ORIGIN + '/'); await expect(page.locator('#g8-refresh')).toBeEnabled(); return sent;
}
test('de la référence au reçu signé, seul, sur téléphone', async ({ page }) => {
  let state = null; const sent = await open(page, (method, url) => {
    if (url.startsWith('/api/refund-desk/order/')) return order; if (url.endsWith('/give')) { state = 'done'; return { state }; } if (url.endsWith('/assign')) { state = 'cash_give'; return row({ state }); }
    if (method === 'POST') { state = 'cash_choose'; return { id: ID, state: 'due' }; } if (url.endsWith(ID)) return row({ state, cash_in_hand: 48500, holders: [{ id: 'u', name: 'Moi', me: true, cash: 48500, enough: true }, { id: 'z', name: 'Agent', relay_name: 'Relais Akwa', cash: 0, enough: false }] });
    return { refunds: state ? [row({ state })] : [], rails: {}, role: 'admin' };
  });
  const d = page.locator('.rd-dialog'); await page.getByRole('button', { name: 'Rembourser un client' }).click(); await d.getByRole('button', { name: 'Rechercher' }).click(); await expect(d.locator('.rd-note')).toHaveText('Indiquez la référence de la commande.');
  await d.locator('[name=order_reference]').fill('CM-CM01-AAA100'); await d.getByRole('button', { name: 'Rechercher' }).click(); await expect(d.getByText('Remis au client')).toBeVisible(); await expect(d.locator('.rd-items input').nth(1)).toBeDisabled();
  await d.getByRole('button', { name: /^Rembourser 5.000 XAF$/ }).click(); await expect(d.getByText('Qui rend l’argent ?')).toBeVisible(); await expect(d.locator('[name=holder]').nth(1)).toBeDisabled(); await d.getByRole('button', { name: 'Continuer' }).click();
  await expect(d.getByText(/Votre caisse : 48.500 XAF/)).toBeVisible(); const pay = d.getByRole('button', { name: /^J’ai rendu 5.000 XAF$/ }); await pay.click(); await expect(d.locator('.rd-note')).toHaveText('Choisissez la pièce d’identité vérifiée.');
  await d.locator('[name=piece][value=passport]').check(); await expect(d.locator('.rd-note')).toBeHidden(); await pay.click(); await expect(d.locator('.rd-note')).toHaveText('Indiquez le numéro du reçu signé.'); await d.locator('[name=receipt]').fill('118');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.rd-dialog button,.rd-dialog input[type=text]')].every(n => n.hidden || n.getBoundingClientRect().height >= 40))).toBe(true);
  await pay.click(); await expect(page.locator('#g8-status')).toContainText('rendus au client'); await expect(page.locator('.rd-chip')).toHaveText('Remboursé');
  expect(sent.map(([url, body]) => [url.replace(ID, '#'), Object.keys(body).sort().join()])).toEqual([['/api/refund-desk', 'incident_id,operation_key,order_id,order_item_id,quantity'], ['/api/refund-desk/#/assign', 'holder_id'], ['/api/refund-desk/#/give', 'piece,receipt']]);
});
test('réponse perdue : rien n’est rejoué ; l’agent relais ne voit que ce qui lui est confié', async ({ page }) => {
  const sent = await open(page, (method, url) => method === 'POST' ? 'perdue' : url.endsWith(ID) ? row({ cash_in_hand: 9000, client_name: null }) : { refunds: [row({ client_name: null })], rails: {}, role: 'agent_relais' }, { role: 'agent_relais' });
  await expect(page.getByRole('button', { name: 'Rembourser un client' })).toHaveCount(0); await page.getByRole('button', { name: 'Rendre l’argent' }).click(); const d = page.locator('.rd-dialog'); await d.locator('[name=piece][value=id_card]').check(); await d.locator('[name=receipt]').fill('118');
  const pay = d.getByRole('button', { name: /^J’ai rendu/ }); await pay.click(); await expect(d.locator('.rd-note')).toContainText('rouvrez ce remboursement avant de recommencer'); await expect(pay).toBeDisabled(); expect(sent).toHaveLength(1);
});
test('Mobile Money : l’envoi se réserve avant de partir, puis se confirme', async ({ page }) => {
  let state = 'mobile_send'; const sent = await open(page, (method, url) => { if (url.endsWith('/prepare-send')) state = 'mobile_confirm'; if (url.endsWith('/confirm-send')) { state = 'done'; return { state, receipt_issued: true }; } return url === '/api/refund-desk' ? { refunds: [row({ state, payment_mode: 'mobile_money' })], rails: {}, role: 'admin' } : row({ state, payment_mode: 'mobile_money' }); }, { width: 1280 });
  await page.getByRole('button', { name: 'Continuer' }).click(); const d = page.locator('.rd-dialog'); await d.locator('[name=number]').fill('+237 699 00 11 22'); await d.getByRole('button', { name: /^Je vais envoyer/ }).click(); await expect(d.getByText('L’argent est parti ?')).toBeVisible();
  await d.locator('[name=number]').fill('+237 699 00 11 22'); await d.locator('[name=transfer]').fill('OM2701011200'); await d.getByRole('button', { name: 'C’est envoyé' }).click(); await expect(page.locator('#g8-status')).toContainText('envoyés au client. Le reçu est prêt.'); expect(sent).toHaveLength(2);
});
