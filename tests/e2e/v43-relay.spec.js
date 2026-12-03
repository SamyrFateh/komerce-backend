/**
 * @e2e v43-relay.spec.js
 * @feature dashboard
 * @brief Comptoir Relais V43 (module embarqué de la référence gelée, /dashboards/v43/relay/) : lectures seules scopées à l'affectation relais lue sur
 * GET /api/market-delegation/session/capabilities, refus (relais non affecté, autre marché, rôle non habilité), « Non projeté » pour tri/remise et totaux
 * de caisse, aucun geste simulé, aucune écriture. Fixture dérivée du module de la référence (jamais versionnée). Parité pixel : PIXEL_V43=1.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { openMaquette, FROZEN } = require('./pixel-v43/maquette-hub');
const { mountRelay, relayRowsFromMaquette, apiFromRows, RELAY } = require('./pixel-v43/app-relay');
const { compare } = require('./pixel-v42/diff');

const OUT = path.join(__dirname, '..', '..', 'docs', 'recette', 'v43-r1', 'pixel');
const MASK = 'time,.toast,[data-pixel-mask]{visibility:hidden!important}::-webkit-scrollbar{display:none}html{scrollbar-width:none}';
test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
test.setTimeout(90000);
let rows, eyebrow;
test.beforeAll(async ({ browser }) => {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await openMaquette(p, { actor: 'relay', market: 'KM', consultation: false });
  rows = await relayRowsFromMaquette(p); eyebrow = (await p.locator('.eyebrow').first().innerText()).trim(); await p.close();
});
test('fixture dérivée du seed : le relais de la maquette est celui de la fixture (marché · nom)', () => { expect(eyebrow).toBe('POSTE RELAIS · ' + RELAY.market_code + ' · ' + RELAY.name); });
const tab = (page, label) => page.locator('#app .v43-nav button', { hasText: new RegExp('^' + label) }).click();

test('agent relais affecté : commandes du relais, tri et remise lus, aucune écriture', async ({ page }) => {
  const writes = [];
  await mountRelay(page, { api: apiFromRows(rows, { kombox: true }), writes });
  await expect(page.locator('#app')).toContainText('Accueil & information');
  await expect(page.locator('#app')).toContainText('Client KM-021');
  await expect(page.locator('#app')).toContainText('POSTE RELAIS · KM · AJ01');
  await tab(page, 'Réception & tri');
  await expect(page.locator('#app')).toContainText('KB-TEST-1');
  await expect(page.locator('#other-actions')).toContainText('Non attesté');
  await tab(page, 'Remise client');
  await expect(page.locator('#other-actions')).toContainText('Sessions de retrait');
  await expect(page.locator('#other-actions [data-projection="non-projete"]').first()).toBeAttached();
  await tab(page, 'Caisse');
  await expect(page.locator('#app .v42-head-metrics strong', { hasText: 'Non projeté' })).toHaveCount(3);
  expect(writes).toEqual([]);
});
test('encaissements : commandes cash à encaisser lues sur le serveur, montant du tableau de bord', async ({ page }) => {
  await mountRelay(page, { api: apiFromRows(rows, { kombox: true }) });
  await tab(page, 'Encaissements');
  await expect(page.locator('#app')).toContainText('K6U1N52');
  await expect(page.locator('#app')).toContainText('Paiements en espèces à la commande · jamais lors du retrait');
});
test('24 : bouton « Confirmer l\'encaissement » de la maquette -> confirm-cash, case requise, refus tel quel, un envoi, relecture', async ({ page }) => {
  const writes = [], reads = []; let refuse = true;
  const onWrite = async () => (refuse ? { status: 409, json: { code: 'CASH_REFUSED', error: 'Refus serveur' } } : { status: 201, json: { ok: true } });
  await mountRelay(page, { api: apiFromRows(rows, { kombox: true }), writes, reads, onWrite });
  await tab(page, 'Encaissements');
  await page.locator('[data-do="v43-cash-open"][data-id="K6U1N52"]').click();
  const btn = page.locator('[data-do="v43-confirm-cash"][data-id="K6U1N52"]');
  await btn.click();
  await expect(page.locator('#toast')).toHaveText('Confirmer que les espèces sont reçues et comptées.');
  expect(writes).toEqual([]);
  await page.locator('#v43CashConfirmed').check(); await btn.click();
  await expect(page.locator('#toast')).toHaveText('CASH_REFUSED · Refus serveur');
  expect(writes.length).toBe(1); expect(writes[0].method).toBe('POST'); expect(writes[0].path).toMatch(/\/orders\/K6U1N52\/confirm-cash$/); expect(writes[0].body).toEqual({});
  refuse = false; await btn.click();
  await expect(page.locator('#toast')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  expect(writes.length).toBe(2);
});
test('gestes de lecture : recherche, dossier client, commande, onglets, reçu, mini-tableau — aucun « Indisponible », aucune écriture', async ({ page }) => {
  const writes = [];
  const rr = JSON.parse(JSON.stringify(rows)); rr[0].facts.ready = 2; rr[0].facts.total = Math.max(rr[0].facts.total, 2);
  const api = apiFromRows(rr, { collected: true });
  await mountRelay(page, { api, writes });
  const noToast = async () => expect(page.locator('#toast')).not.toContainText('Indisponible');
  await page.locator('#v43Search').fill('K6U1N52'); await page.locator('[data-do="v43-search"]').click();
  await expect(page.locator('#app')).toContainText('Commande K6U1N52');
  await noToast(); await page.locator('[data-do="v43-clear"]').click();
  await expect(page.locator('#app')).toContainText('Accueil au comptoir');
  await page.locator('[data-do="v43-client"]', { hasText: 'Client KM-052' }).click();
  await expect(page.locator('#app')).toContainText('Commande K6U1N52');
  await expect(page.locator('#app')).toContainText('Suivi par unité · Non projeté');
  await page.locator('[data-do="v43-info-focus"]').first().click();
  await page.locator('[data-do="v43-cash-open"]').first().click();
  await expect(page.locator('#app')).toContainText('Montant exact à encaisser');
  await page.locator('[data-do="v43-back-client"]').first().click();
  await expect(page.locator('#app')).toContainText('Commande K6U1N52');
  await page.locator('[data-do="v43-close-client"]').click();
  await page.locator('[data-do="v43-client"]', { hasText: 'Client KM-021' }).click();
  await page.locator('[data-do="v43-order"]').nth(1).click();
  await tab(page, 'Caisse');
  await page.locator('summary', { hasText: 'Encaissements et reçus' }).click();
  await page.locator('[data-do="v43-receipt"]').first().click();
  await expect(page.locator('#v43Receipt')).toBeVisible();
  await page.locator('[data-do="v43-receipt-close"]').click();
  await tab(page, 'Accueil & information');
  await page.locator('[data-do="relay-mini-order"]').first().click();
  await noToast();
  expect(writes).toEqual([]);
});
test('garde cash du marché : habilités et destinations finales lus (finance.read) ; compte jamais affiché', async ({ page }) => {
  const custody = { market: { code: 'KM' }, limits: { max_holding_kmf: 500000, market_max_days: 7 }, recipients: [{ full_name: 'Habilité Un', role: 'market_operator', holding_limit_kmf: 100000 }],
    destinations: [{ label: 'Banque KM', kind: 'BANK', currency: 'KMF', status: 'ACTIVE', account_ref: 'SECRET-123' }], can_manage: false };
  await mountRelay(page, { role: 'admin', markets: ['KM'], relay: null, api: apiFromRows(rows, { kombox: true }), custody });
  await expect(page.locator('#app')).toContainText('Accueil & information');
  await tab(page, 'Caisse');
  await expect(page.locator('#app')).toContainText('Habilité Un');
  await expect(page.locator('#app')).toContainText('Banque KM');
  await expect(page.locator('#app')).not.toContainText('SECRET-123');
});
test('lectures V35 refusées (403) : « Non projeté » par marché, jamais zéro ; consultation d\'un scan en lecture pure', async ({ page }) => {
  const writes = [], reads = [];
  await mountRelay(page, { api: apiFromRows(rows, { kombox: true }), writes, reads, ops: { deny: true } });
  await tab(page, 'Réception & tri');
  await expect(page.locator('#app [data-projection="non-projete"]').first()).toContainText('Départs confiés : Non projeté');
  await expect(page.locator('#other-actions [data-projection="non-projete"]').first()).toContainText('Expéditions : Non projeté');
  await tab(page, 'Remise client');
  await expect(page.locator('#other-actions')).toContainText('Colis du marché KM : Non projeté');
  expect(writes).toEqual([]);
});
test('scan consulté en lecture : contenu attendu du serveur, aucune attestation ; code inconnu = Non projeté', async ({ page }) => {
  const writes = [], reads = [];
  await mountRelay(page, { api: apiFromRows(rows, { kombox: true }), writes, reads });
  await tab(page, 'Réception & tri');
  await page.locator('#v43OtherActions').evaluate(d => { d.open = true; });
  await page.locator('#v43LookupCode').fill('KB-TEST-1'); await page.locator('[data-do="v43-lookup"]').click();
  await expect(page.locator('#v43LookupOut')).toContainText('KOMBOX KB-TEST-1');
  await expect(page.locator('#v43LookupOut')).toContainText('Non attesté');
  await page.locator('#v43LookupCode').fill('INCONNU'); await page.locator('[data-do="v43-lookup"]').click();
  await expect(page.locator('#v43LookupOut')).toContainText('Non projeté');
  expect(reads.filter(r => r.includes('/relay/boxes/scan')).length).toBe(2);
  expect(writes).toEqual([]);
});
test('admin : expéditions lues, pas de consultation de scan (agent relais seul)', async ({ page }) => {
  await mountRelay(page, { role: 'admin', markets: ['KM'], relay: null, api: apiFromRows(rows, { kombox: true }) });
  await tab(page, 'Réception & tri');
  await expect(page.locator('#app')).toContainText('KB-TEST-1');
  await expect(page.locator('#v43LookupCard')).toHaveCount(0);
});
test('refus : relais non affecté — aucune lecture des commandes', async ({ page }) => {
  const reads = [];
  await mountRelay(page, { api: apiFromRows(rows), relay: null, reads });
  await expect(page.locator('#app')).toContainText('Poste non disponible');
  expect(reads.filter(r => r.startsWith('/api/relay') || r.startsWith('/api/cash') || r.startsWith('/api/admin'))).toEqual([]);
});
test('refus : rôle non habilité (agent Hub) — aucune lecture du relais', async ({ page }) => {
  const reads = [];
  await mountRelay(page, { role: 'agent_hub', api: apiFromRows(rows), reads });
  await expect(page.locator('#app')).toContainText('Poste non disponible');
  expect(reads.filter(r => r.startsWith('/api/relay') || r.startsWith('/api/cash') || r.startsWith('/api/admin'))).toEqual([]);
});
test('refus : autre relais ou autre marché — lignes hors périmètre jamais affichées', async ({ page }) => {
  const other = { id: 'ffffffff-0000-4000-8000-000000000001', reference: 'X9OTHER', status: 'available', market_code: 'CM', payment_mode: 'cash_relais', payment_status: 'pending',
    a_encaisser: { amount: 999, currency: 'XAF', available: true }, client_nom: 'Client AUTRE', client_phone: '+237000001', relais_nom: 'Relais AUTRE', relay_ready_units: 1, relay_handed_units: 0, incidents_ouverts: 0 };
  await mountRelay(page, { api: apiFromRows(rows, { extra: [other] }) });
  await expect(page.locator('#app')).toContainText('Client KM-021');
  await expect(page.locator('#app')).not.toContainText('Client AUTRE');
  await expect(page.locator('#app')).not.toContainText('X9OTHER');
  const op = await page.context().newPage();
  await mountRelay(op, { role: 'market_operator', markets: ['KM'], relay: null, api: apiFromRows(rows, { relayName: 'AJ01', extra: [other] }) });
  await expect(op.locator('#app')).toContainText('Client KM-021');
  await expect(op.locator('#app')).not.toContainText('Client AUTRE');
});

const results = [];
const shoot = p => p.evaluate(() => { const rs = [...document.querySelector('#app').children].map(c => c.getBoundingClientRect()).filter(r => r.width && r.height);
  const x = Math.min(...rs.map(r => r.left)), y = Math.min(...rs.map(r => r.top)); return { x: x + scrollX, y: y + scrollY, width: Math.max(...rs.map(r => r.right)) - x, height: Math.max(...rs.map(r => r.bottom)) - y }; })
  .then(clip => p.screenshot({ fullPage: true, clip }));
for (const [id, label] of [['relais/accueil', 'Accueil & information'], ['relais/encaissements', 'Encaissements'], ['relais/caisse', 'Caisse'], ['relais/historique', 'Historique'], ['relais/tri', 'Réception & tri'], ['relais/remise', 'Remise client']]) {
  test('parité pixel ' + id + ' (module V43)', async ({ browser }) => {
    test.skip(!process.env.PIXEL_V43, 'parité pixel V43 : PIXEL_V43=1');
    const c1 = await browser.newContext({ viewport: { width: 1440, height: 900 } }), c2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const pm = await c1.newPage(), pa = await c2.newPage();
      await openMaquette(pm, { actor: 'relay', market: 'KM', consultation: false });
      await pa.clock.setFixedTime(new Date(FROZEN));
      await mountRelay(pa, { api: apiFromRows(rows) });
      await pa.locator('#app .v43-nav').waitFor();
      for (const p of [pm, pa]) { await p.locator('#app .v43-nav button', { hasText: new RegExp('^' + label) }).click(); await p.addStyleTag({ content: MASK }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(700); }
      const r = compare(await shoot(pm), await shoot(pa), path.join(OUT, id.replace('/', '--') + '.diff.png'));
      results.push({ id, statut: 'mesuré', ...r });
    } finally { await c1.close(); await c2.close(); }
  });
}
test.afterAll(() => {
  if (!process.env.PIXEL_V43 || !results.length) return;
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, 'parite.json'); let prev = { resultats: [] };
  try { prev = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const keep = (prev.resultats || []).filter(r => !results.some(n => n.id === r.id));
  fs.writeFileSync(file, JSON.stringify({ ...prev, viewport: '1440x900@1', resultats: [...keep, ...results] }, null, 1) + '\n');
});

// ---- Lot C : gestes d'écriture du Comptoir Relais (API simulée : méthode, route, corps, anti double-clic, refus, relecture) ----
test('lot C : attestation de réception (refus puis succès), remise par code et session client : requêtes exactes et relecture', async ({ page }) => {
  const writes = [], reads = [];
  const onWrite = async (m, p, b, n) => {
    if (n === 1) return { status: 409, json: { code: 'RELAY_RECEIPT_GAP_UNDECLARED', error: 'Écart non déclaré' } };
    await new Promise(r => setTimeout(r, 300));
    if (p.endsWith('/client-session/open')) return { status: 200, json: { sessionId: 'sess-1', orders: [] } };
    return { status: 201, json: { ok: true, success: true } };
  };
  await mountRelay(page, { api: apiFromRows(rows, { kombox: true }), writes, reads, onWrite });
  await tab(page, 'Réception & tri');
  const rc = page.locator('[data-wform="receiveShipment"]');
  await expect(rc.locator('[name=target] option')).toHaveText(['KM · EXP-TEST-1']);
  await rc.locator('[name=scanned_labels]').fill('LBL-1\nLBL-2');
  await rc.locator('[name=proof_ref]').fill('PR-1');
  await rc.locator('[data-w=receiveShipment]').click();
  await expect(rc.locator('[data-w-out]')).toHaveText('RELAY_RECEIPT_GAP_UNDECLARED · Écart non déclaré');
  await expect(rc.locator('[name=scanned_labels]')).toHaveValue('LBL-1\nLBL-2');
  const before = reads.filter(u => u.endsWith('/relay-shipments')).length;
  await rc.locator('[data-w=receiveShipment]').dblclick();
  await expect(page.locator('[data-wform="receiveShipment"] [data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  expect(writes.length).toBe(2);
  expect(writes[1]).toEqual({ method: 'POST', path: '/api/admin/workspaces/operations/market/KM/relay-shipments/EXP-TEST-1/receive', body: { scanned_labels: ['LBL-1', 'LBL-2'], proof_ref: 'PR-1' } });
  expect(reads.filter(u => u.endsWith('/relay-shipments')).length).toBe(before + 1);
  await tab(page, 'Remise client');
  await expect(page.locator('[data-wform="collect"]')).toHaveCount(0);
  const se = page.locator('[data-wform="session"]');
  await se.locator('[name=credential]').fill('TOK-1');
  await se.locator('[data-w=sessionOpen]').click();
  await expect(page.locator('[data-wform="session"] [data-w=sessionOpen] + [data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  await page.locator('[data-wform="session"] [name=code]').fill('ART-1');
  await page.locator('[data-wform="session"] [data-w=sessionScan]').click();
  await expect(page.locator('[data-wform="session"] [data-w=sessionScan] + [data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  await page.locator('[data-wform="session"] [data-w=sessionConfirm]').click();
  await expect(page.locator('[data-wform="session"] [data-w=sessionConfirm] + [data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  expect(writes.slice(2).map(w => [w.path, w.body])).toEqual([['/api/pickup/client-session/open', { credential: 'TOK-1' }],
    ['/api/pickup/client-session/sess-1/scan', { code: 'ART-1' }], ['/api/pickup/client-session/sess-1/confirm', {}]]);
});
