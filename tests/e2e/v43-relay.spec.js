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
  await expect(page.locator('#app .v43-nav + .scannerbar')).toBeVisible();
  const navBox=await page.locator('#app .v43-nav').boundingBox(), scannerBox=await page.locator('#app .scannerbar').boundingBox();
  expect(scannerBox.y).toBeGreaterThanOrEqual(navBox.y+navBox.height-1);
  await expect(page.locator('#app .scannerbar')).toHaveCSS('position','static');
  await expect(page.locator('#v43OtherActions')).not.toHaveAttribute('open', '');
  await expect(page.locator('#other-actions')).toContainText('Non attesté');
  await tab(page, 'Remise client');
  await expect(page.locator('#app .v43-nav + .scannerbar')).toBeVisible();
  const sizes=await page.locator('#app .relay-order-counts strong').evaluateAll(es=>es.map(e=>parseFloat(getComputedStyle(e).fontSize)));
  expect(sizes.length).toBeGreaterThan(0);
  expect(sizes.every(n=>n<=14)).toBe(true);
  await expect(page.locator('#other-actions')).toContainText('Sessions de retrait');
  await expect(page.locator('#other-actions [data-projection="non-projete"]').first()).toBeAttached();
  await tab(page, 'Caisse');
  await expect(page.locator('#app .scannerbar')).toBeHidden();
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
  const reads = [];
  await mountRelay(page, { role: 'market_operator', markets: ['KM'], memberships: [{ market_code: 'KM', capabilities: ['operations.read', 'finance.read'] }], relay: null, api: apiFromRows(rows, { kombox: true }), custody, reads });
  await expect(page.locator('#app')).toContainText('Accueil & information');
  await tab(page, 'Caisse');
  await expect(page.locator('#app')).toContainText('Habilité Un');
  await expect(page.locator('#app')).toContainText('Banque KM');
  await expect(page.locator('#app')).not.toContainText('SECRET-123');
  expect(reads).toContain('/api/market-delegation/markets/KM/cash-custody');
  expect(reads).not.toContain('/api/cash/collections');
  expect(reads).not.toContain('/api/cash/deposits');
});
test('admin central : listes cash autorisées, garde déléguée non appelée', async ({ page }) => {
  const reads = [];
  await mountRelay(page, { role: 'admin', markets: ['KM'], relay: null, api: apiFromRows(rows, { kombox: true }), reads });
  await expect(page.locator('#app')).toContainText('Accueil & information');
  await tab(page, 'Caisse');
  expect(reads).toContain('/api/cash/collections');
  expect(reads).toContain('/api/cash/deposits');
  expect(reads).not.toContain('/api/market-delegation/markets/KM/cash-custody');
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
  const market = page.locator('#v43LookupMarket');
  const trigger = page.locator('#v43LookupCard .km-market-trigger');
  await expect(trigger.locator('img')).toHaveAttribute('src', /flags\/KM\.svg$/);
  await trigger.click();
  const options = page.getByRole('listbox', { name: 'Marché' }).getByRole('option');
  await expect(options).toHaveText(['KM']);
  await expect(options.locator('img')).toHaveAttribute('src', /flags\/KM\.svg$/);
  await market.evaluate(select => { select.disabled = true; });
  await expect(trigger).toBeDisabled();
  await expect(options).toHaveCount(0);
  await market.evaluate(select => { select.disabled = false; select.hidden = true; });
  await expect(trigger).toBeHidden();
  await market.evaluate(select => { select.hidden = false; });
  await expect(trigger).toBeEnabled();
  await expect(trigger).toBeVisible();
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
  await page.locator('#v43OtherActions > summary').click();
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
  await expect(page.locator('[data-wform="session"]')).toHaveCount(0); // remise : boutons de la maquette (test dédié)
});

test('22-23 remise V35 par les boutons de la maquette : préparer (sans écriture) -> code (open) -> scan par article -> confirmer ; refus tel quel, saisie conservée, relecture', async ({ page }) => {
  const writes = [], reads = []; let n = 0;
  const api = apiFromRows(rows, { kombox: true });
  const ship = api.shipments || Object.values(api).find(v => v && v.shipments);
  const sh0 = (ship.shipments || ship)[0]; sh0.stage = 'relay_received'; sh0.receivable = false; sh0.boxes.forEach(b => b.orders.forEach(o => o.items.forEach(i => { i.received = 1; i.received_gap = 0; i.handed = 0; })));
  const SID = '3f2b8c1e-0000-4000-8000-000000000001', ORD = [{ id: 'o1', reference: rows[0].ref, available: 1, scanned: 0 }];
  const onWrite = async (m, p) => {
    n++; await new Promise(r => setTimeout(r, 150));
    if (p.endsWith('/open')) return n === 1 ? { status: 404, json: { code: 'PICKUP_SESSION_UNKNOWN' } } : { status: 200, json: { sessionId: SID, orders: ORD } };
    if (p.endsWith('/scan')) return { status: 200, json: { refused: false, orders: [{ ...ORD[0], scanned: 1 }], scanned: 1 } };
    return { status: 200, json: { success: true, orders: [], needs_new_credential: false } };
  };
  await mountRelay(page, { api, writes, reads, onWrite });
  let scanned = 0; const sessionReads = [];
  await page.route('**/api/pickup/client-session/' + SID, r => { if (r.request().method() !== 'GET') return r.fallback(); sessionReads.push(1); return r.fulfill({ json: { sessionId: SID, status: 'OPEN', orders: [{ ...ORD[0], scanned }] } }); });
  await page.route('**/api/pickup/client-session/' + SID + '/scan', r => { scanned = 1; return r.fallback(); });
  await tab(page, 'Remise client');
  await page.locator('[data-do="pickup-open"]').first().click();
  await expect(page.locator('#pickupCode')).toBeVisible(); expect(writes).toEqual([]);
  await page.locator('#pickupCode').fill('ABCD2345');
  await page.locator('[data-do="pickup-auth"]').click();
  await expect(page.locator('#toast')).toHaveText('PICKUP_SESSION_UNKNOWN · Refusé par le serveur (404).');
  await expect(page.locator('#pickupCode')).toHaveValue('ABCD2345');
  await page.locator('[data-do="pickup-auth"]').dblclick();
  await expect(page.locator('#toast')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  expect(writes.length).toBe(2); expect(writes[1]).toEqual({ method: 'POST', path: '/api/pickup/client-session/open', body: { credential: 'ABCD2345' } });
  await expect(page.locator('#pickupActive')).toContainText('Retrait autorisé');
  await expect(page.locator('[data-do="pickup-finish"]')).toBeDisabled();
  await page.locator('[data-do="phone-toggle"]').click();
  await page.locator('#phoneScan').fill('ART-1'); await page.locator('[data-do="phone-submit"]').click();
  await expect(page.locator('#toast')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  expect(writes[2]).toEqual({ method: 'POST', path: '/api/pickup/client-session/' + SID + '/scan', body: { code: 'ART-1' } });
  await expect.poll(() => sessionReads.length).toBe(2); // relecture GET (#5406) après l'ouverture puis après le scan
  await expect(page.locator('[data-do="pickup-finish"]')).toBeEnabled();
  await page.locator('[data-do="pickup-finish"]').click();
  await expect(page.locator('#toast')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  expect(writes[3]).toEqual({ method: 'POST', path: '/api/pickup/client-session/' + SID + '/confirm', body: {} });
  expect(writes.length).toBe(4);
  await expect(page.locator('#pickupActive')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify([localStorage.length, sessionStorage.length]))).toBe('[0,0]');
});

test('C19 non-reçu déclaré : tableau de scans vide explicite, portée KOMBOX et justificatif', async ({page})=>{
  const writes=[],reads=[];
  await mountRelay(page,{api:apiFromRows(rows,{kombox:true}),writes,reads,onWrite:async()=>({status:200,json:{ok:true}})});
  await tab(page,'Réception & tri');
  await page.locator("#v43OtherActions > summary").click();
  const f=page.locator('[data-wform="receiveShipment"]');
  await f.locator('[name=box_reference]').fill('KB-TEST-1');
  await f.locator('[name=declare_unreceived]').check();
  await f.locator('[name=proof_ref]').fill('BORD-1');
  await f.locator('[data-w=receiveShipment]').click();
  await expect(f.locator('[data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  expect(writes).toEqual([{method:'POST',path:'/api/admin/workspaces/operations/market/KM/relay-shipments/EXP-TEST-1/receive',body:{scanned_labels:[],box_reference:'KB-TEST-1',declare_unreceived:true,proof_ref:'BORD-1'}}]);
});
test('C21 colis local : refus de contourner l’attestation puis réception canonique',async({page})=>{
  const writes=[],reads=[],api=apiFromRows(rows,{kombox:true});
  api.workspace.queues.relay.to_receive=[{reference:'P-LOCAL',order_ref:rows[0].ref,status:'shipped',item_count:1,relais_name:'AJ01'}];
  let refused=true;
  await mountRelay(page,{api,writes,reads,onWrite:async()=>refused?{status:409,json:{code:'RELAY_RECEIVE_REQUIRES_SHIPMENT_ATTESTATION',error:'Attestation requise'}}:{status:200,json:{ok:true}}});
  await tab(page,'Réception & tri');
  await page.locator("#v43OtherActions > summary").click();
  const f=page.locator('[data-wform="receiveParcel"]');
  await f.locator('[name=target]').selectOption('KM|P-LOCAL');
  await f.locator('[name=reason]').selectOption('label_unreadable');
  await f.locator('[name=note]').fill('Étiquette abîmée');
  await f.locator('[data-w=receiveParcel]').click();
  await expect(f.locator('[data-w-out]')).toHaveText('RELAY_RECEIVE_REQUIRES_SHIPMENT_ATTESTATION · Attestation requise');
  await expect(f.locator('[name=note]')).toHaveValue('Étiquette abîmée');
  refused=false;await f.locator('[data-w=receiveParcel]').click();
  await expect(f.locator('[data-w-out]')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  expect(writes).toHaveLength(2);expect(writes[1]).toEqual({method:'POST',path:'/api/admin/workspaces/operations/market/KM/parcels/P-LOCAL/receive',body:{reason:'label_unreadable',note:'Étiquette abîmée'}});
});

test('C22 : relecture indisponible après ouverture, reprise GET seule sans réutiliser le code', async ({page})=>{
  const writes=[],reads=[],api=apiFromRows(rows,{kombox:true});
  const ship=api.shipments || Object.values(api).find(v=>v&&v.shipments);
  const sh=(ship.shipments||ship)[0];sh.stage='relay_received';sh.receivable=false;sh.boxes.forEach(b=>b.orders.forEach(o=>o.items.forEach(i=>{i.received=1;i.received_gap=0;i.handed=0;})));
  const SID='3f2b8c1e-0000-4000-8000-000000000002', ORD=[{id:'o1',reference:rows[0].ref,available:3,scanned:0}];
  await mountRelay(page,{api,writes,reads,onWrite:async()=>({status:200,json:{sessionId:SID,orders:ORD}})});
  let n=0;
  await page.route('**/api/pickup/client-session/'+SID,r=>{
    if(r.request().method()!=='GET')return r.fallback();
    n++;return n===1?r.fulfill({status:503,json:{code:'READ_DOWN',error:'Lecture indisponible'}}):r.fulfill({json:{sessionId:SID,status:'OPEN',orders:ORD}});
  });
  await tab(page,'Remise client');await page.locator('[data-do="pickup-open"]').first().click();
  const qr='KPS1_'+'A'.repeat(32);
  await page.locator('#pickupCode').fill(qr);await expect(page.locator('#pickupCode')).toHaveValue(qr);await page.locator('[data-do="pickup-auth"]').click();
  await expect(page.locator('#toast')).toContainText('session non relue');
  await expect(page.locator('#pickupActive')).not.toContainText('Retrait autorisé');
  await expect(page.locator('#pickupCode')).toHaveValue('');
  await expect(page.locator('[data-do="pickup-finish"]')).toHaveCount(0);
  expect(writes).toHaveLength(1);
  await page.locator('[data-do="pickup-auth"]').click();
  await expect(page.locator('#toast')).toHaveText('Session relue par le serveur.');
  await expect(page.locator('#pickupActive')).toContainText('Retrait autorisé');
  await expect(page.locator('#pickupActive .pickup-metrics')).toContainText('0 / 3');
  await expect(page.locator('[data-do="pickup-finish"]')).toBeDisabled();
  expect(n).toBe(2);expect(writes).toHaveLength(1);expect(writes[0].body).toEqual({credential:qr});
  expect(await page.evaluate(()=>JSON.stringify([localStorage.length,sessionStorage.length]))).toBe('[0,0]');
});

test('C19 physique : scanner KOMBOX puis articles, conserver le refus, attester une fois et relire',async({page})=>{
  const writes=[],reads=[],api=apiFromRows(rows,{kombox:true}), sh=api.shipments.shipments[0], box=sh.boxes[0];
  const item=box.orders[0].items[0];item.expected=2;item.received=null;item.received_gap=null;box.orders=[{...box.orders[0],items:[item]}];
  sh.boxes.push({unit_id:'u-2',reference:'KB-TEST-2',state:'ARRIVED',orders:[{...box.orders[0],items:[{...item,order_item_id:'i-2',received:null}]}]});
  let first=true;
  await mountRelay(page,{api,writes,reads,onWrite:async()=>{if(first){first=false;return {status:409,json:{code:'RECEIPT_REFUSED',error:'Attestation refusée'}};}item.received=2;item.received_gap=0;return {status:201,json:{ok:true}};}});
  await page.route(/\/relay\/labels\/resolve\?/,r=>{
    const code=new URL(r.request().url()).searchParams.get('code');
    return r.fulfill({json:{ok:true,label:{target_type:'ARTICLE',label_id:code==='ALIAS1'?'L1':code,order_item_id:item.order_item_id,box_unit_id:code==='WRONG'?'u-2':'u-1'}}});
  });
  await tab(page,'Réception & tri');await page.locator('[data-do="phone-toggle"]').click();
  async function scan(code){await page.locator('#phoneScan').fill(code);await page.locator('#phoneScan').press('Enter');}
  await scan('KB-TEST-1');await expect(page.locator('#toast')).toContainText('KOMBOX reconnue');
  await expect(page.locator('#app')).toContainText('Tri physique · KB-TEST-1');
  await scan('WRONG');await expect(page.locator('#toast')).toContainText('hors de la KOMBOX');
  await scan('L1');await expect(page.locator('#app')).toContainText('1 / 2 scanné(s)');
  await scan('ALIAS1');await expect(page.locator('#toast')).toContainText('déjà scannée');
  await page.locator('#v43ReceiptProof').fill('BORD-1');await page.locator('[data-do="relay-finish"]').click();await expect(page.locator('#toast')).toContainText('Scan incomplet');expect(writes).toHaveLength(0);
  await scan('L2');await expect(page.locator('#app')).toContainText('2 / 2 scanné(s)');
  await page.locator('[data-do="relay-finish"]').click();await expect(page.locator('#toast')).toContainText('RECEIPT_REFUSED');await expect(page.locator('#v43ReceiptProof')).toHaveValue('BORD-1');
  await page.locator('[data-do="relay-finish"]').click();await expect(page.locator('#toast')).toHaveText('Enregistré par le serveur ; lecture rafraîchie.');
  expect(writes).toHaveLength(2);expect(writes[1]).toEqual({method:'POST',path:'/api/admin/workspaces/operations/market/KM/relay-shipments/EXP-TEST-1/receive',body:{scanned_labels:['L1','L2'],proof_ref:'BORD-1'}});
  await expect(page.locator('#app')).toContainText('Réception attestée');await expect(page.locator('#app')).toContainText('KB-TEST-2');await expect(page.locator('#app [data-receipt-draft]')).toHaveCount(0);
});
