#!/usr/bin/env node
/**
 * @komerce-arch-lite
 * @role          hub-scan-first-staging-chromium
 * @domain        logistics
 * @layer         script
 * @owner         backend-core
 * @purpose       Recette Hub Scan First sur le staging réel : vrai Chromium, vrais comptes, vraies routes, lots fictifs RUN8 isolés (relais, acheteur, produits et commandes dédiés). PostgreSQL ne sert qu'aux relectures. Mode « guide » : prépare un lot intact pour la recette manuelle.
 * @db-read       orders, order_items, purchase_lines, purchase_orders, purchase_order_authorizations, hub_scan_labels, hub_piece_results, hub_physical_unit_placements, hub_station_scans, relais, product_sku_physical_codes
 * @db-write      none (écritures par les routes de l'interface ; deux services canoniques sans route : ouverture des lignes d'achat, code court du relais fictif)
 * @db-txn        services canoniques
 * @impact-areas  hub, staging-only, test-only
 */
'use strict';
const fs = require('fs');
const { avecOnglets } = require('./hub-entrepot-onglets');
const path = require('path');
const assert = require('node:assert/strict');
const { Actor, assertTarget } = require('./hub-v1-http-action-runner');

const { base: BASE, local: LOCAL } = assertTarget(process.env);
const OUT = path.resolve(process.env.HUB_RECETTE_OUT || 'test-results/hub-scan-first-staging');
const PLAN = String(process.env.HUB_SCAN_PLAN || '').split(',').filter(Boolean).map((p) => { const [market, run] = p.split(':'); if (!/^[A-Z]{2}$/.test(market) || !/^[A-F0-9]{8}$/.test(run)) throw Error('PLAN_INVALID'); return { market, run }; });
const GUIDE = process.env.HUB_SCAN_MODE === 'guide';
const { chromium } = require('playwright');
const db = require('../../db');
const sql = async (text, params) => (await db.query(text, params)).rows;
const results = []; const consoleErrors = []; const network = [];

async function check(id, scenario, expected, work) {
  const row = { id, scenario, expected };
  try { row.observed = String(await work() || 'conforme'); row.verdict = 'PASS'; } catch (e) { row.observed = String(e.message || e).replace(/\s+/g, ' ').slice(0, 400); row.verdict = e.blocked ? 'BLOCKED' : 'FAIL'; }
  results.push(row); console.log(`${row.verdict} ${id} · ${scenario}${row.verdict === 'PASS' ? '' : ` :: ${row.observed}`}`);
  return row.verdict === 'PASS';
}
const must = (r, what, codes = [200, 201]) => { if (!codes.includes(r.http)) throw Error(`${what}:${r.http}:${r.code || r.json?.error || ''}`); return r.json; };

// Lot fictif : lignes d'achat, PO par fournisseur, engagement, soumission, paiement autorisé et confirmation, par les routes de l'interface.
async function preparePurchase({ market, run }, director, admin) {
  const like = `E2E-HUB-V1-${run}-%`;
  const orders = await sql('SELECT id, reference, relais_id, simulation_scope FROM orders WHERE reference LIKE $1', [like]);
  if (orders.length !== 4 || orders.some((o) => o.simulation_scope !== 'E2E-HUB-V1')) throw Error('ISOLATION_NON_GARANTIE');
  const [relay] = await sql('SELECT id, name, market_id FROM relais WHERE id = $1', [orders[0].relais_id]);
  if (relay.name !== `E2E-HUB-V1-${run}-RELAIS`) throw Error('RELAIS_NON_FICTIF');
  const code = await db.withTransaction((c) => require('../../services/relais-mutation-service').ensureRelaisShortCode(c, { marketId: relay.market_id, relaisId: relay.id }));
  process.env.ADMIN_PHONE = '';
  const targets = orders.filter((o) => /KOM-10[12]$/.test(o.reference)).map((o) => o.id);
  for (const id of targets) await require('../../services/purchasing-trigger-service').triggerPurchasing(id);
  const lines = await sql('SELECT pl.id, pl.supplier_id, pl.quantity FROM purchase_lines pl JOIN order_items oi ON oi.id = pl.order_item_id WHERE oi.order_id = ANY($1::uuid[]) AND pl.cancelled_at IS NULL', [targets]);
  const pos = [];
  for (const supplier of [...new Set(lines.map((l) => l.supplier_id))]) {
    const own = lines.filter((l) => l.supplier_id === supplier); const ref = `${run}-${pos.length + 1}`;
    const id = must(await director.call('POST', '/api/purchasing/po/prepare', { supplier_id: supplier, procurement_hub_ref: 'DXB', line_ids: own.map((l) => l.id), execution_mode: 'manual' }), 'prepare').purchase_order.id;
    const act = async (path_, body) => must(await director.call('POST', `/api/purchasing/po/${id}/${path_}`, body), path_);
    await act('authorize-commitment', { proof_ref: `SIM-ENGAGEMENT-${ref}` });
    await act('submit', {}); await act('sent', { channel: 'phone', note: `ENVOI SIMULE ${ref}` });
    const [c] = await sql("SELECT amount::float AS amount, currency FROM purchase_order_authorizations WHERE purchase_order_id = $1 AND authorization_type = 'purchase_commitment'", [id]);
    await act('authorize-payment', { proof_ref: `SIM-PAIEMENT-${ref}`, amount: c.amount, currency: c.currency });
    await act('confirm', { purchase_proof_ref: `SIM-RECU-${ref}`, supplier_order_id: `SIM-SO-${ref}`, seller_supplier_id: supplier, seller_label: `VENDEUR-RECETTE-${ref}`, channel: 'in_person', lines: own.map((l) => ({ purchase_line_id: l.id, confirmed_quantity: l.quantity })) });
    pos.push({ id, tag: `KOM-IN-${id.replace(/-/g, '').toUpperCase()}`, pieces: own.reduce((n, l) => n + Number(l.quantity), 0) });
  }
  pos.sort((a, b) => b.pieces - a.pieces);
  const [{ rail }] = await sql("SELECT COALESCE(MIN(requested_transport_rail::text), 'SEA_STANDARD') AS rail FROM order_items WHERE order_id = ANY($1::uuid[])", [targets]);
  for (const po of pos) {
    po.labels = await sql(`SELECT l.id, l.qr_value, l.short_alias, pl.product_sku_id FROM hub_scan_labels l JOIN purchase_lines pl ON pl.id = l.purchase_line_id JOIN order_items oi ON oi.id = pl.order_item_id JOIN orders o ON o.id = oi.order_id
      WHERE pl.purchase_order_id = $1 ORDER BY o.created_at, pl.id, l.unit_number`, [po.id]);
    po.ean = (await sql('SELECT code FROM product_sku_physical_codes WHERE product_sku_id = $1 LIMIT 1', [po.labels[0]?.product_sku_id]))[0]?.code;
  }
  const lot = { market, run, relay: { id: relay.id, code }, rail, pos };
  lot.box = async () => {
    const b = must(await director.call('POST', `/api/admin/workspaces/operations/market/${market}/boxes`, { workshop: { relay: code, rail } }), 'box');
    const [l] = await sql('SELECT qr_value FROM hub_scan_labels WHERE physical_unit_id = $1', [b.physical_unit.id]);
    return { id: b.physical_unit.id, alias: b.qr_alias, qr: l.qr_value, code: `KOMBOX ${b.qr_alias}` };
  };
  return lot;
}

async function main() {
  if (!PLAN.length) throw Error('PLAN_REQUIS');
  fs.mkdirSync(OUT, { recursive: true });
  if (LOCAL) require('./hub-v1-certification-runner').assertEphemeralTarget(process.env.DATABASE_URL, []);
  else {
    await require('./hub-v1-staging-target-authorization').authorizeOfficialStaging({ db, run: process.env.HUB_V1_CERTIFICATION_RUN });
    if (!(await require('./target-guard').confirmTarget({ db })).confirmed) throw Error('CIBLE_NON_CONFIRMEE');
  }
  const version = async () => (await (await fetch(`${BASE}/health/version`)).json()).commit;
  const sha = await version();
  const E = process.env; const actor = (label, key) => new Actor(label, BASE, E[`E2E_${key}_EMAIL`], E[`E2E_${key}_PASSWORD`]);
  const director = actor('directrice', 'HUB_DIRECTOR'); const admin = actor('admin', 'ADMIN'); await director.login(); await admin.login();
  const lots = []; for (const p of PLAN) lots.push(await preparePurchase(p, director, admin));
  if (GUIDE) {
    const guide = [];
    for (const lot of lots) guide.push({ market: lot.market, run: lot.run, relay: lot.relay.code, rail: lot.rail, pos: lot.pos.map((p) => ({ tag: p.tag, ean: p.ean, id: p.id, labels: p.labels.map((l) => ({ alias: l.short_alias, qr: l.qr_value })) })), boxes: [await lot.box(), await lot.box()] });
    // Un poste libre par activité ; une expédition par marché ; le badge d'un compte transitaire de recette.
    const board = async () => must(await admin.call('GET', '/api/hub-station/supervision'), 'supervision');
    const stations = {};
    for (const activity of ['SORT', 'PACK', 'SHIP']) {
      const idle = (await board()).stations.find((s) => s.activity === activity && !s.parcel && !s.pending && !s.shipment);
      stations[activity] = idle ? idle.code : must(await admin.call('POST', '/api/hub-station/stations', { activity }), 'poste').code;
    }
    for (const g of guide) g.shipment = must(await admin.call('POST', '/api/hub-station/shipments', { market: g.market }), 'expedition').reference;
    const holders = (await board()).forwarders; const badge = (holders.find((f) => guide.some((g) => f.name.includes(g.run))) || holders[0])?.badge;
    const out = { sha, stations, badge, lots: guide }; fs.writeFileSync(path.join(OUT, 'guide.json'), JSON.stringify(out, null, 2)); console.log('GUIDE_JSON ' + JSON.stringify(out)); return;
  }

  const browser = await chromium.launch({ executablePath: E.HUB_CHROMIUM || undefined, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  // Une seule connexion par compte (le serveur limite les tentatives) : l'agent se connecte à l'écran, les autres reprennent leur session déjà ouverte.
  const contexts = {}; const sessions = { ADMIN: admin.cookie, HUB_DIRECTOR: director.cookie };
  const login = async (key, url, viewport) => {
    let context = contexts[key]; const first = !context;
    if (first) {
      context = contexts[key] = await browser.newContext({ permissions: ['camera'] });
      await context.addInitScript(() => { window.__prints = 0; window.print = () => { window.__prints += 1; }; });
      if (sessions[key]) await context.addCookies(sessions[key].split('; ').map((c) => ({ name: c.slice(0, c.indexOf('=')), value: c.slice(c.indexOf('=') + 1), url: BASE, ...(c.startsWith('__Host-') || c.startsWith('__Secure-') ? { secure: true } : {}) })));
    }
    const page = await context.newPage(); await page.setViewportSize(viewport);
    page.on('pageerror', (e) => consoleErrors.push(`${key} · ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d|ERR_CONNECTION_RESET/.test(m.text())) consoleErrors.push(`${key} · ${m.text().slice(0, 200)}`); });
    page.on('response', (r) => { if (r.status() >= 500 || (r.status() >= 400 && !/\/scan$|\/resolve$|auth/.test(r.url()))) network.push(`${key} · ${r.status()} ${new URL(r.url()).pathname}`); });
    if (first && !sessions[key]) {
      await page.goto(`${BASE}/login.html?next=${encodeURIComponent(url)}`); await page.fill('#email', E[`E2E_${key}_EMAIL`]); await page.fill('#password', E[`E2E_${key}_PASSWORD`]); await page.click('#btn-submit');
      await page.waitForURL((u) => u.pathname !== '/login.html', { timeout: 30000 });
    }
    if (page.url() !== BASE + url) await page.goto(BASE + url);
    return page;
  };
  const say = (page) => page.evaluate(() => ({ instruction: instruction.textContent, detail: detail.textContent, feedback: feedback.textContent, signal: feedback.className, ok: +statok.textContent, ex: +statex.textContent, left: +statleft.textContent }));
  const scan = async (page, code) => {
    await page.evaluate(() => { feedback.textContent = '…'; }); await page.keyboard.type(code); await page.keyboard.press('Enter');
    await page.waitForFunction(() => feedback.textContent !== '…', null, { timeout: 20000 }); return say(page);
  };
  const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
  const pieces = async (id) => (await sql('SELECT COALESCE(SUM(quantity),0)::int AS n FROM hub_physical_unit_placements WHERE physical_unit_id = $1 AND removed_at IS NULL', [id]))[0].n;
  const received = async (po) => (await sql('SELECT COALESCE(SUM(purchase_line_received_quantity(id)),0)::int AS n FROM purchase_lines WHERE purchase_order_id = $1', [po.id]))[0].n;
  const expectScan = async (page, code, want) => { const s = await scan(page, code); for (const [k, v] of Object.entries(want)) (v instanceof RegExp ? assert.match : assert.equal)(s[k], v, `${code.slice(0, 22)} → ${k} = « ${s[k]} »`); return s; };

  const boss = avecOnglets(await login('ADMIN', '/admin/hub-entrepot', { width: 1366, height: 900 })); boss.on('dialog', (d) => d.accept());
  await boss.waitForFunction(() => document.querySelector('#parcels .row')).catch(async (e) => { throw Error(`supervision vide : ${boss.url()} · ${(await boss.locator('body').innerText()).slice(0, 300)} · ${consoleErrors} · ${network}`); });
  const initial = await boss.evaluate(() => ({ direct: direct.checked, ways: ways.checked, printer: printer.checked }));
  const setting = async (id, value) => {
    if (await boss.evaluate((i) => document.getElementById(i).checked, id) === value) return;
    await boss.evaluate(() => { bossmsg.textContent = ''; }); await boss.click(`#${id}`); await boss.waitForFunction(() => bossmsg.textContent !== '');
    assert.equal(await boss.locator('#bossmsg').getAttribute('class'), 'good', `${id}=${value} : ${await boss.locator('#bossmsg').innerText()}`);
  };
  const stationCodes = [];
  // Geste réel du responsable : motif puis « Libérer le poste ». Un passage interrompu laisse un colis ouvert, qui verrouille les réglages du Hub.
  const releaseStations = async (codes) => {
    for (const { id } of await sql('SELECT id FROM hub_scan_stations WHERE code = ANY($1::text[]) AND (parcel_unit_id IS NOT NULL OR pending IS NOT NULL)', [codes])) {
      await boss.evaluate(() => { bossmsg.textContent = ''; }); await boss.fill(`[data-reason="s-${id}"]`, 'Fin de recette'); await boss.click(`[data-release="${id}"]`); await boss.waitForFunction(() => bossmsg.textContent !== '');
      assert.equal(await boss.locator('#bossmsg').getAttribute('class'), 'good', `libération : ${await boss.locator('#bossmsg').innerText()}`);
    }
  };
  try {
    // Restes d'un passage précédent : seulement des postes inactifs depuis 15 min dont le colis vient d'un lot fictif de recette.
    const left = (await sql(`SELECT s.code FROM hub_scan_stations s JOIN hub_station_parcels p ON p.unit_id = s.parcel_unit_id WHERE s.last_scan_at < now() - interval '15 minutes'
      AND EXISTS (SELECT 1 FROM purchase_lines pl WHERE pl.purchase_order_id = p.purchase_order_id)
      AND NOT EXISTS (SELECT 1 FROM purchase_lines pl JOIN order_items oi ON oi.id = pl.order_item_id JOIN orders o ON o.id = oi.order_id WHERE pl.purchase_order_id = p.purchase_order_id AND o.simulation_scope IS DISTINCT FROM 'E2E-HUB-V1')`)).map((r) => r.code);
    if (left.length) { console.log(`Postes de recette restés occupés : ${left.join(', ')}`); await releaseStations(left); }
    await check('SUP-01', 'Responsable : ouvrir deux postes à l’écran', 'Deux postes créés', async () => {
      for (let i = 0; i < 2; i++) { await boss.evaluate(() => { bossmsg.textContent = ''; }); await boss.click('[data-do=station]'); await boss.waitForFunction(() => /ouvert$/.test(bossmsg.textContent)); stationCodes.push((await boss.locator('#bossmsg').innerText()).match(/POSTE \d+/)[0]); }
      return stationCodes.join(', ');
    });
    const wall = await login('AGENT_HUB', '/admin/hub-mural', { width: 1920, height: 1080 });
    const post = await login('AGENT_HUB', `/admin/hub-poste?poste=${encodeURIComponent(stationCodes[0])}`, { width: 1280, height: 800 });
    const post2 = await login('HUB_DIRECTOR', `/admin/hub-poste?poste=${encodeURIComponent(stationCodes[1])}`, { width: 1280, height: 800 });
    for (const p of [post, post2]) await p.waitForFunction(() => /Scanner/.test(instruction.textContent));

    await check('NAV-01', 'Agent : connexion réelle puis poste direct', 'Écran « Scanner le colis », aucun menu Responsable', async () => { assert.equal(await post.locator('[data-tab=boss]').isVisible(), false); return (await say(post)).instruction; });
    await check('NAV-02', 'RBAC : agent refusé en supervision, visiteur et relais refusés partout', '403, 401, 403', async () => {
      const agent = actor('agent', 'AGENT_HUB'); agent.cookie = (await contexts.AGENT_HUB.cookies()).map((c) => `${c.name}=${c.value}`).join('; '); const relay = actor('relais', 'AGENT_RELAIS'); await relay.login(); const got = [];
      for (const [m, u] of [['GET', 'supervision'], ['PUT', 'settings'], ['POST', 'stations'], ['POST', 'lanes']]) got.push((await agent.call(m, `/api/hub-station/${u}`, m === 'GET' ? undefined : {})).http);
      got.push((await fetch(`${BASE}/api/hub-station/wall`)).status, (await relay.call('GET', '/api/hub-station/wall')).http); assert.deepEqual(got, [403, 403, 403, 403, 401, 403]); return got.join(' ');
    });
    await check('NAV-03', 'Accès depuis le menu V44 « Kanban Hub » en vue Direction', 'Ouvre le nouveau Kanban', async () => {
      const page = await login('ADMIN', '/admin', { width: 1440, height: 900 }); await page.waitForTimeout(4000);
      await page.getByText('Postes métier', { exact: true }).first().click().catch(() => {}); await page.getByText('Kanban Hub', { exact: true }).first().click({ timeout: 8000 }); await page.waitForURL(/hub-mural/, { timeout: 8000 }).catch(() => {}); await shot(page, '00-menu-v44'); const url = page.url(); await page.close(); assert.match(url, /hub-mural/, 'ancien Kanban affiché'); return 'nouveau Kanban';
    });

    const closing = {}; // KomBox produites par le tri, reprises aux postes Fermeture puis Départ
    // ── Lot 1 : KomBox directe, incidents, reprise ──
    const L1 = lots[0]; const [A, B] = L1.pos; const M1 = `${L1.market} direct`;
    let box = await L1.box(); const other = lots[3] || lots[2] ? await (lots[3] || lots[2]).box() : null;
    await check('TRI-01', `${M1} · colis inconnu`, 'Refus rouge', () => expectScan(post, 'KOM-IN-00000000000000000000000000000000', { signal: 'bad', feedback: /inconnu/ }).then((s) => s.feedback));
    await check('TRI-02', `${M1} · article avant colis`, 'Refus « Scanner le colis »', () => expectScan(post, A.labels[0].qr_value, { signal: 'bad', feedback: /colis/ }).then((s) => s.feedback));
    await check('TRI-03', `${M1} · ouvrir le colis`, 'Colis ouvert, restants exacts', async () => { const s = await expectScan(post, A.tag, { feedback: 'Colis ouvert' }); assert.equal(s.left, A.pieces); return `${s.left} restants`; });
    await check('TRI-04', `${M1} · scan article`, 'Instruction = KomBox attendue, contrôle requis', async () => { const s = await expectScan(post, A.labels[0].qr_value, { signal: 'warn', instruction: box.code }); await shot(post, '01-controle'); return s.instruction; });
    await check('ERR-01', `${M1} · mauvaise KomBox (autre relais)`, 'Refus, instruction conservée, rien en base', async () => { await expectScan(post, other ? other.qr : 'KOMBOX ZZZZZZZZ', { signal: 'bad', instruction: box.code }); assert.equal(await pieces(box.id), 0); await shot(post, '02-refus'); return 'refus rouge'; });
    await check('ERR-02', `${M1} · autre article, puis TERMINE, pièce en main`, 'Deux refus', async () => { await expectScan(post, A.labels[1].qr_value, { signal: 'bad', instruction: box.code }); return (await expectScan(post, 'TERMINE', { signal: 'bad' })).feedback; });
    await check('TRI-05', `${M1} · bonne KomBox`, 'Vert, 1 pièce placée en base', async () => { await expectScan(post, box.qr, { signal: 'good', ok: 1 }); assert.equal(await pieces(box.id), 1); return 'KomBox : 1 pièce'; });
    await check('INC-01', `${M1} · même étiquette scannée deux fois`, 'Déjà compté, BAC JAUNE, aucune 2e réception', async () => { await expectScan(post, A.labels[0].qr_value, { signal: 'warn', feedback: /Déjà compté/, instruction: 'BAC JAUNE' }); await scan(post, 'BAC JAUNE'); assert.equal(await pieces(box.id), 1); return 'isolé'; });
    await check('INC-02', `${M1} · variante absente de la PO`, 'Refus avec consigne INCONNU', async () => (await expectScan(post, B.ean, { signal: 'bad', feedback: /absent|inconnu/i })).feedback);
    await check('INC-03', `${M1} · pièce inconnue`, 'BAC JAUNE', async () => { await expectScan(post, 'INCONNU', { instruction: 'BAC JAUNE' }); return (await expectScan(post, 'BAC JAUNE', { signal: 'good' })).feedback; });
    await check('INC-04', `${M1} · défaut avec photo`, 'Caméra, photo enregistrée et lisible, BAC ROUGE', async () => {
      await scan(post, A.labels[1].qr_value); await expectScan(post, 'DEFAUT TACHE', { instruction: 'BAC ROUGE' }); await post.waitForFunction(() => !camera.hidden && camera.videoWidth > 0); await shot(post, '03-defaut');
      await scan(post, 'PHOTO'); await post.waitForFunction(() => /Photo associée|non enregistrée|absente/.test(feedback.textContent), null, { timeout: 20000 }); assert.match((await say(post)).feedback, /Photo associée/); await expectScan(post, 'BAC ROUGE', { signal: 'good' });
      const [d] = await sql("SELECT photo_url FROM hub_piece_results WHERE purchase_order_id = $1 AND kind = 'DEFECT'", [A.id]); const r = await fetch(new URL(d.photo_url, BASE)); assert.equal(r.status, 200); return `photo ${r.headers.get('content-type')}`;
    });
    await check('REP-01', `${M1} · interruption : page rechargée pièce en main`, 'Même instruction retrouvée', async () => { await scan(post, A.labels[2].qr_value); await post.reload(); await post.waitForFunction((c) => instruction.textContent === c, box.code, { timeout: 15000 }); return box.code; });
    await check('BOX-01', `${M1} · KomBox PLEINE pièce en main, nouvelle KomBox ouverte`, 'Attente signalée au mural, puis nouvelle destination automatique', async () => {
      await scan(post, 'PLEIN'); await expectScan(post, box.qr, { instruction: 'Attendre une destination' });
      await wall.waitForFunction((r) => /en attente : ouvrir une KomBox/i.test(alerts.textContent) && alerts.textContent.includes(r), L1.relay.code, { timeout: 15000 }); await shot(wall, '04-mural-blocage');
      const old = box; box = await L1.box(); await post.waitForFunction((c) => instruction.textContent === c, box.code, { timeout: 15000 }); await expectScan(post, old.qr, { signal: 'bad' }); return box.code;
    });
    await check('REP-02', `${M1} · réponse réseau perdue pendant le dépôt`, 'Même clé renvoyée, un seul effet', async () => {
      let cut = 0; await post.route('**/scan', async (route) => { cut += 1; if (cut === 1) { await route.fetch(); return route.abort('connectionreset'); } return route.continue(); });
      await post.keyboard.type(box.qr); await post.keyboard.press('Enter'); await post.waitForFunction(() => /Réseau coupé/.test(feedback.textContent)); await post.waitForFunction(() => feedback.className === 'good', null, { timeout: 20000 }); await post.unroute('**/scan'); assert.equal(await pieces(box.id), 1); return `${cut} envois, 1 pièce`;
    });
    await check('TRI-06', `${M1} · TERMINE`, 'Compteurs écran = base : 2 conformes', async () => { const s = await say(post); assert.deepEqual([s.ok, s.ex, s.left], [2, 3, 0]); await expectScan(post, 'TERMINE', { instruction: 'Colis terminé' }); assert.equal(await received(A), 2); return '2 conformes, 3 exceptions, 0 restant'; });
    await check('TRI-07', `${M1} · colis déjà terminé rescanné`, 'Refus', async () => (await expectScan(post, A.tag, { signal: 'bad', feedback: /déjà terminé/ })).feedback);
    await check('TRI-08', `${M1} · pièce sans étiquette : EAN, impression, pose, dépôt`, 'Une étiquette imprimée, pièce déposée', async () => {
      await setting('printer', true); await scan(post, B.tag); await expectScan(post, B.ean, { instruction: /^Poser une étiquette/ }); const n = await post.evaluate(() => window.__prints); await scan(post, 'IMPRIMER'); await post.waitForFunction((x) => window.__prints === x + 1, n);
      const alias = await post.locator('#ticket code').textContent(); await scan(post, alias); await expectScan(post, box.alias, { signal: 'good' }); assert.equal(await pieces(box.id), 2); return alias;
    });
    await check('REP-03', `${M1} · ANNULER deux fois après dépôt, puis dépôt refait`, 'Pièce retirée puis replacée, une seule réception', async () => { await scan(post, 'ANNULER'); await expectScan(post, 'ANNULER', { signal: 'warn', feedback: /annulé/ }); assert.equal(await pieces(box.id), 1); await scan(post, B.labels[0].qr_value); await expectScan(post, box.qr, { signal: 'good' }); await expectScan(post, 'TERMINE', { instruction: 'Colis terminé' }); assert.equal(await received(B), 1); return '1 reçue'; });

    // Sans effet durable : si le changement est accepté, il est aussitôt annulé.
    const modes = await check('SUP-04', 'Responsable : changer de mode entre deux colis, postes libres', 'Réglage accepté', async () => { await setting('ways', !initial.ways); await setting('ways', initial.ways); return 'accepté puis rétabli'; });
    if (!modes) { results.push({ id: 'MODE-01', scenario: 'Mode « voies seules » (KomBox directe interdite)', expected: 'Voie choisie même si une KomBox existe', observed: 'Réglage verrouillé, voir SUP-04', verdict: 'BLOCKED' }); assert.ok(initial.direct && initial.ways, 'réglages initiaux hybrides requis'); }

    // ── Lot 2 : voies, puis transfert unitaire ──
    if (lots[1]) {
      const L = lots[1]; const [P] = L.pos; const T = `${L.market} voies`; let lane;
      const laneFor = async (lot) => { await boss.reload(); await boss.waitForSelector('#lane-relay'); await boss.selectOption('#lane-relay', lot.relay.id); await boss.selectOption('#lane-rail', lot.rail); await boss.click('[data-do=lane]'); await boss.waitForFunction(() => bossmsg.textContent !== ''); return (await sql('SELECT code FROM hub_sort_lanes WHERE relais_id = $1 AND is_active', [lot.relay.id]))[0].code; };
      let target = null; if (modes) { await setting('ways', true); await setting('direct', false); target = await L.box(); }
      await check('VOIE-01', `${T} · créer une voie à l’écran`, 'Voie active', async () => { lane = await laneFor(L); return lane; });
      await check('VOIE-02', `${T} · trier en voie`, 'Instruction = voie, pièces localisées', async () => { await scan(post, P.tag); for (const l of P.labels.slice(0, 2)) { await expectScan(post, l.qr_value, { instruction: lane }); if (target) await expectScan(post, target.qr, { signal: 'bad' }); await expectScan(post, lane, { signal: 'good' }); } await shot(post, '05-voie'); return lane; });
      await check('VOIE-03', `${T} · défaut sans photo`, 'Mural : photo à compléter', async () => { await scan(post, P.labels[2].qr_value); await scan(post, 'DEFAUT CASSE'); await expectScan(post, 'BAC ROUGE', { signal: 'good' }); await scan(post, 'TERMINE'); await wall.waitForFunction(() => /photo\(s\) manquante/.test(alerts.textContent), null, { timeout: 15000 }); return 'signalé'; });
      await check('VOIE-04', `${T} · transfert voie → KomBox pièce par pièce`, 'Deux pièces en KomBox, doublon refusé', async () => { target = target || await L.box(); await scan(post, 'TRANSFERT'); await scan(post, target.qr); for (const l of P.labels.slice(0, 2)) await expectScan(post, l.qr_value, { signal: 'good' }); await expectScan(post, P.labels[0].qr_value, { signal: 'bad' }); await scan(post, 'FIN TRANSFERT'); assert.equal(await pieces(target.id), 2); return '2 pièces'; });
      await check('SUP-02', `${T} · responsable : motif obligatoire puis décision sur un défaut photographié`, 'Refus sans motif, puis remplacement réservé', async () => {
        await boss.reload(); const [d] = await sql("SELECT id FROM hub_piece_results WHERE purchase_order_id = $1 AND kind = 'DEFECT'", [A.id]); const b = boss.locator(`[data-resolve="${d.id}"][data-choice=REPLACEMENT_EXPECTED]`); await b.waitFor({ state: 'attached' }); await shot(boss, '06-responsable'); await b.click(); await boss.waitForFunction(() => /Motif/.test(bossmsg.textContent));
        await boss.fill(`[data-reason="${d.id}"]`, 'Recette : remplacement fournisseur'); await b.click(); await boss.waitForFunction(() => /nouvelle identité/.test(bossmsg.textContent), null, { timeout: 15000 }); return boss.locator('#bossmsg').innerText();
      });
    }
    // ── Lot 3 : hybride ──
    if (lots[2]) {
      const L = lots[2]; const [P] = L.pos; const T = `${L.market} hybride`; let lane; let b;
      closing.foreign = () => b;
      if (modes) { await setting('direct', true); await setting('ways', true); }
      await check('HYB-01', `${T} · KomBox prioritaire, puis voie quand elle est pleine`, 'KomBox, puis voie sans décision de l’agent', async () => {
        await boss.reload(); await boss.waitForSelector('#lane-relay'); await boss.selectOption('#lane-relay', L.relay.id); await boss.selectOption('#lane-rail', L.rail); await boss.click('[data-do=lane]'); await boss.waitForFunction(() => bossmsg.textContent !== ''); lane = (await sql('SELECT code FROM hub_sort_lanes WHERE relais_id = $1 AND is_active', [L.relay.id]))[0].code; b = await L.box();
        await scan(post, P.tag); await expectScan(post, P.labels[0].qr_value, { instruction: b.code }); await expectScan(post, b.qr, { signal: 'good' }); await scan(post, 'PLEIN'); await scan(post, b.qr); await expectScan(post, P.labels[1].qr_value, { instruction: lane }); await expectScan(post, lane, { signal: 'good' }); return `${b.code} puis ${lane}`;
      });
      await check('SUP-03', `${T} · colis incomplet terminé`, 'Mural : attendus non reçus', async () => { await scan(post, 'TERMINE'); await wall.waitForFunction(() => /attendus non reçus/.test(alerts.textContent), null, { timeout: 15000 }); return 'signalé'; });
    }
    // ── Lot 4 : deux agents en même temps ──
    if (lots[3]) {
      const L = lots[3]; const [P, Q] = L.pos; const T = `${L.market} concurrence`; const b = other; closing.main = b; closing.early = box; closing.lot = L;
      await check('CONC-01', `${T} · deux agents, même PO, deux colis`, 'Second colis confirmé par un 2e scan', async () => { await scan(post, P.tag); await expectScan(post2, P.tag, { feedback: /autre colis/ }); return (await expectScan(post2, P.tag, { feedback: 'Colis ouvert' })).feedback; });
      await check('CONC-02', `${T} · même étiquette déposée au même instant`, 'Un accepté, un isolé, une seule réception', async () => { await scan(post, P.labels[0].qr_value); await scan(post2, P.labels[0].qr_value); const r = await Promise.all([scan(post, b.qr), scan(post2, b.qr)]); assert.deepEqual(r.map((x) => x.signal).sort(), ['good', 'warn']); const loser = r[0].signal === 'warn' ? post : post2; await expectScan(loser, 'BAC JAUNE', { signal: 'good' }); assert.equal(await received(P), 1); return '1 pièce reçue'; });
      await check('CONC-03', `${T} · deux pièces différentes en parallèle`, 'Deux acceptées', async () => { await Promise.all([scan(post, P.labels[1].qr_value), scan(post2, P.labels[2].qr_value)]); const r = await Promise.all([scan(post, b.qr), scan(post2, b.qr)]); assert.deepEqual(r.map((x) => x.signal), ['good', 'good']); await scan(post, 'TERMINE'); await scan(post2, 'TERMINE'); assert.equal(await received(P), 3); assert.equal(await pieces(b.id), 3); return '3 sur 3'; });
      await check('AGT-01', `${T} · polyvalence : l’agent change de poste`, 'Poste choisi rouvert, travail attribué au bon agent', async () => { await post.goto(`${BASE}/admin/hub-poste?poste=${encodeURIComponent(stationCodes[1])}`); await post.waitForFunction((c) => stationname.textContent.includes(c), stationCodes[1]); await scan(post, Q.tag); await scan(post, Q.labels[0].qr_value); await expectScan(post, b.qr, { signal: 'good' }); await scan(post, 'TERMINE'); const [r] = await sql('SELECT u.email FROM hub_piece_results h JOIN users u ON u.id = h.accepted_by WHERE h.purchase_order_id = $1', [Q.id]); assert.equal(r.email.toLowerCase(), E.E2E_AGENT_HUB_EMAIL.toLowerCase()); return stationCodes[1]; });
    }
    // ── Fermeture puis Départ ──
    if (closing.main && closing.foreign) {
      const jobs = [];
      await check('SUP-05', 'Responsable : ouvrir un poste Fermeture et un poste Départ', 'Activité portée par le poste', async () => {
        await boss.reload(); await boss.waitForSelector('[data-do=station]');
        for (const activity of ['PACK', 'SHIP']) {
          await boss.evaluate(() => { bossmsg.textContent = ''; }); await boss.click('[data-do=station]'); await boss.waitForFunction(() => /ouvert$/.test(bossmsg.textContent)); const code = (await boss.locator('#bossmsg').innerText()).match(/POSTE \d+/)[0];
          await boss.evaluate(() => { bossmsg.textContent = ''; }); await boss.selectOption(`select[aria-label="Activité du ${code}"]`, activity); await boss.waitForFunction(() => /modifiée/.test(bossmsg.textContent)); jobs.push(code);
        }
        return jobs.join(', ');
      });
      stationCodes.push(...jobs);
      const pack = await login('AGENT_HUB', `/admin/hub-poste?poste=${encodeURIComponent(jobs[0])}`, { width: 1280, height: 800 }); const ship = await login('AGENT_HUB', `/admin/hub-poste?poste=${encodeURIComponent(jobs[1])}`, { width: 1280, height: 800 });
      const unit = async (id) => (await sql('SELECT state, gross_weight_kg::float AS kg FROM hub_physical_units WHERE id = $1', [id]))[0];
      const { main, early } = closing; const foreign = closing.foreign();
      await check('FER-01', 'Fermeture · KomBox dont une pièce est encore attendue', 'Refus, puis accepté après décision motivée du responsable', async () => {
        await pack.waitForFunction(() => /Scanner une KomBox/.test(instruction.textContent)); await expectScan(pack, early.qr, { signal: 'bad', feedback: /encore attendue/ }); await boss.reload(); const b = boss.locator(`[data-approve="${early.id}"]`); await b.waitFor({ state: 'attached' });
        await b.click(); await boss.waitForFunction(() => /Motif/.test(bossmsg.textContent)); await boss.fill(`[data-reason="b-${early.id}"]`, 'Recette : départ anticipé'); await b.click(); await boss.waitForFunction(() => /autorisée/.test(bossmsg.textContent)); return (await expectScan(pack, early.qr, { signal: 'good' })).feedback;
      });
      await check('FER-02', 'Fermeture · maritime sans poids, mauvaise étiquette, bonne étiquette', 'Ticket imprimé, refus, puis KomBox fermée sans poids', async () => {
        await pack.waitForFunction(() => window.__prints >= 1); await shot(pack, '08-fermeture'); await expectScan(pack, main.qr, { signal: 'bad', feedback: /Mauvaise étiquette/ }); await expectScan(pack, early.qr, { signal: 'good', instruction: 'Porter au départ' }); const u = await unit(early.id); assert.deepEqual([u.state, u.kg], ['PACKED', null]); return 'PACKED, sans poids';
      });
      await check('FER-03', 'Fermeture · balance, puis saisie de secours au pavé', 'Dernier poids retenu, origine tracée', async () => {
        await scan(pack, main.qr); await expectScan(pack, '11.8 kg', { signal: 'good', feedback: /11,8 kg/ }); await pack.click('#weigh-open'); await pack.evaluate(() => { feedback.textContent = '…'; }); for (const k of ['1', '2', ',', '4', 'Valider']) await pack.click(`[data-key="${k}"]`);
        await pack.waitForFunction(() => /12,4 kg/.test(feedback.textContent)); await shot(pack, '09-fermeture-poids'); await expectScan(pack, main.qr, { signal: 'good' }); const u = await unit(main.id); assert.deepEqual([u.state, u.kg], ['PACKED', 12.4]);
        const [e] = await sql("SELECT details->>'weight_source' AS source FROM hub_custody_events WHERE physical_unit_id = $1 AND to_state = 'PACKED'", [main.id]); assert.equal(e.source, 'SAISIE'); await scan(pack, foreign.qr); await expectScan(pack, foreign.qr, { signal: 'good' }); return '12,4 kg, saisie tracée';
      });
      await check('FER-04', 'Fermeture · KomBox déjà fermée ou abandon', 'Message clair, aucun second effet', async () => { await expectScan(pack, main.qr, { signal: 'warn', feedback: /Déjà fermée/ }); return (await expectScan(pack, 'TERMINE', { signal: 'bad' })).feedback; });
      let ref; const market = closing.lot.market;
      await check('DEP-01', 'Départ · expédition ouverte par le responsable, chargement au scan', 'Autre marché refusé, doublon signalé, bonne KomBox chargée', async () => {
        await boss.reload(); await boss.waitForSelector('#ship-market'); await boss.selectOption('#ship-market', market); await boss.click('[data-do=shipment]'); await boss.waitForFunction(() => /ouverte/.test(bossmsg.textContent)); ref = (await boss.locator('#bossmsg').innerText()).split(' ')[0];
        await expectScan(ship, main.qr, { signal: 'bad', feedback: /Scanner une expédition/ }); await expectScan(ship, ref, { signal: 'good' }); await shot(ship, '10-depart'); await expectScan(ship, foreign.qr, { signal: 'bad', feedback: /ne pas charger/ }); await expectScan(ship, main.qr, { signal: 'good', ok: 1 }); await expectScan(ship, main.qr, { signal: 'warn', feedback: 'Déjà chargée' }); return ref;
      });
      await check('DEP-02', 'Départ · décharger puis recharger, reprise après rechargement de page', 'Chargement exact', async () => { await scan(ship, 'RETIRER'); await expectScan(ship, main.qr, { signal: 'warn', ok: 0 }); await ship.reload(); await ship.waitForFunction((x) => document.getElementById('context').textContent.includes(x), ref); return `${(await expectScan(ship, main.qr, { signal: 'good', ok: 1 })).ok} chargée`; });
      await check('DEP-03', 'Départ · TERMINE alors qu’une KomBox reste à quai', 'Averti, puis départ partiel confirmé par un second scan', async () => { await expectScan(ship, 'TERMINE', { signal: 'warn', feedback: /reste\(nt\) à quai/ }); return (await expectScan(ship, 'TERMINE', { instruction: 'Badge du transitaire' })).feedback; });
      await check('DEP-04', 'Départ · faux badge, badge seul, puis PRISE EN CHARGE', 'Remise enregistrée une seule fois', async () => {
        await expectScan(ship, `KT1_${'A'.repeat(44)}`, { signal: 'bad' }); const { forwarders } = must(await admin.call('GET', '/api/hub-station/supervision'), 'supervision'); assert.ok(forwarders.length, 'aucun compte transitaire'); await expectScan(ship, forwarders[0].badge, { instruction: 'Prise en charge' }); await shot(ship, '11-prise-en-charge');
        assert.equal((await sql('SELECT stage FROM international_shipments WHERE reference = $1', [ref]))[0].stage, 'hub_ready'); await expectScan(ship, 'TERMINE', { signal: 'bad' }); await expectScan(ship, 'PRISE EN CHARGE', { signal: 'good', instruction: 'Départ remis' });
        const [x] = await sql("SELECT s.stage, s.transport_mode, (SELECT COUNT(*)::int FROM hub_box_custody_scans c WHERE c.shipment_id = s.id AND c.event_type = 'HUB_HANDOVER') AS scans FROM international_shipments s WHERE s.reference = $1", [ref]); assert.deepEqual([x.stage, x.transport_mode, x.scans, (await unit(main.id)).state, (await unit(early.id)).state], ['handed_over', 'sea', 1, 'DISPATCHED', 'PACKED']); return `${ref} remise`;
      });
      await check('DEP-05', 'Départ · expédition déjà partie', 'Refus', async () => (await expectScan(ship, ref, { signal: 'bad', feedback: /déjà partie/ })).feedback);
    }
    await check('MUR-01', 'Mural : tient sur un écran 1920 × 1080, aucun bouton', 'Sans défilement ni action', async () => { await wall.waitForTimeout(3500); await shot(wall, '07-mural'); const m = await wall.evaluate(() => ({ h: document.documentElement.scrollHeight, i: innerHeight, z: document.getElementById('wall').style.zoom, t: document.querySelectorAll('#tiles .tile').length })); assert.equal(await wall.locator('#wall button, #wall a').count(), 0); assert.ok(m.h <= m.i + 2, `déborde : ${m.h} px, ${m.t} contenants`); assert.ok(+m.z >= .6, `illisible à distance : réduit à ${Math.round(m.z * 100)} % pour ${m.t} contenants`); return `${m.t} contenants, échelle ${m.z}`; });
    await check('PER-01', 'Persistance : chaque scan journalisé avec son agent', 'Aucun scan sans auteur', async () => { const [r] = await sql('SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE s.actor_id IS NULL)::int AS anonymes FROM hub_station_scans s JOIN hub_scan_stations t ON t.id = s.station_id WHERE t.code = ANY($1::text[])', [stationCodes]); assert.equal(r.anonymes, 0); return `${r.n} scans`; });
    await check('TEC-01', 'Console JavaScript et erreurs réseau 5xx', 'Aucune', async () => { assert.deepEqual([...consoleErrors, ...network.filter((n) => / 5\d\d /.test(n))], []); return 'aucune'; });
  } finally {
    // Restitution des réglages partagés, même après un échec.
    for (const page of browser.contexts().flatMap((c) => c.pages()).filter((p) => p.url().includes('hub-poste'))) await page.evaluate(() => 0).catch(() => {});
    await boss.reload().then(() => boss.waitForSelector('[data-do=station]')).then(() => releaseStations(stationCodes)).catch((e) => console.log(`Postes non libérés : ${e.message.slice(0, 200)}`));
    await check('FIN-01', 'Réglages du Hub rendus à leur état initial', JSON.stringify(initial), async () => {
      await boss.reload(); await boss.waitForSelector('[data-do=station]'); const now = await boss.evaluate(() => ({ direct: direct.checked, ways: ways.checked, printer: printer.checked })); if (JSON.stringify(now) === JSON.stringify(initial)) return 'inchangés';
      if (initial.direct) await setting('direct', true); if (initial.ways) await setting('ways', true); await setting('direct', initial.direct); await setting('ways', initial.ways); await setting('printer', initial.printer); return 'restitués';
    });
  }
  const shaEnd = await version(); const count = (v) => results.filter((r) => r.verdict === v).length;
  const report = { at: new Date().toISOString(), base: BASE, sha, sha_stable: sha === shaEnd, lots: lots.map((l) => ({ market: l.market, run: l.run, relay: l.relay.code, rail: l.rail, pos: l.pos.map((p) => p.id) })), counts: Object.fromEntries(['PASS', 'FAIL', 'BLOCKED', 'NOT_IMPLEMENTED'].map((v) => [v, count(v)])), results, consoleErrors, network: [...new Set(network)] };
  fs.writeFileSync(path.join(OUT, 'resultat.json'), JSON.stringify(report, null, 2)); console.log('BILAN', JSON.stringify(report.counts), 'sha', sha, 'réseau', JSON.stringify(report.network));
  await browser.close(); if (count('FAIL') + count('BLOCKED') || !report.sha_stable) process.exitCode = 1;
}
main().catch((e) => { console.error('ARRET', e.stack); process.exitCode = 2; }).finally(async () => { await db.pool.end().catch(() => {}); setTimeout(() => process.exit(), 500); });
