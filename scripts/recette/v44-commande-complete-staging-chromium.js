/** @komerce-arch-lite
 * @role v44-full-order-staging-chromium
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Plays one complete V44 order on staging in real Chromium (shop, relay cash, Hub purchase, scanner stations, forwarder, customs, relay receipt, client pickup) with the marked guided-acceptance client, one account per role; PostgreSQL is only re-read, never written, and an unplayed step is never PASS.
 * @db-read orders, order_items, products, product_skus, purchase_lines, purchase_order_authorizations, manual_purchase_executions, cash_collections, hub_physical_units, international_shipments, order_reference_unit_labels, order_reference_unit_receipts, hub_scan_label_box_scans, pickup_client_session_items, disputes, users, e2e_test_accounts, relais, markets
 * @db-write none
 * @impact-areas recette, safety
 */
'use strict';
process.env.PGOPTIONS = [process.env.PGOPTIONS, '-c default_transaction_read_only=on'].filter(Boolean).join(' ');
const fs = require('node:fs'), path = require('node:path');
const BASE = 'https://komerce-backend-production.up.railway.app';
const MARKET = String(process.env.RECETTE_MARKET || 'KM').toUpperCase();
const REFS = String(process.env.RECETTE_PRODUCTS || 'KPR-000165').split(/[\s,]+/).filter(Boolean);
const OUT = path.resolve('test-results/v44-commande-complete');
const DIAL = { KM: '+269', CM: '+237', CG: '+242' };
const ROLES = { relais: 'agent_relais', direction_hub: 'agent_hub', hub: 'agent_hub', transitaire: 'agent_transitaire', responsable: 'market_operator', client: 'client' };
const STEPS = ['BUYER', 'RELAY_CASH', 'PO_PREPARE', 'COMMITMENT', 'CJ_NATIVE_PAYMENT_SIMULATION', 'SUPPLIER_PAYMENT_AUTHORIZATION', 'RECEIVING', 'DIRECT_COMBOX', 'SHIPMENT_HANDOVER', 'FORWARDER', 'CUSTOMS', 'RELAY_RECEIPT', 'CLIENT_PICKUP', 'SAV_ORACLE'];
const check = (v, code) => { if (!v) throw Object.assign(Error(code), { code }); };

/** État attendu après chaque étape, relu dans PostgreSQL. Rend la liste de ce qui manque. */
function missing(step, s) {
  const at = STEPS.indexOf(step), want = [[0, s.scope === 'G6-BUYER' && s.mode === 'cash_relais' && s.items === s.expected_items && s.relay_ok, 'COMMANDE'], [1, s.payment === 'paid' && s.cash === 1, 'ENCAISSEMENT'],
    [2, s.lines > 0 && s.po === s.lines, 'BON_FOURNISSEUR'], [3, s.commitments === s.pos, 'ENGAGEMENT'], [4, s.executions === s.pos, 'ACHAT_SIMULE'], [5, s.payments === s.pos, 'REGLEMENT_AUTORISE'], [6, s.received === s.ordered, 'RECEPTION'],
    [7, s.labels === s.ordered && s.boxed === s.labels && s.boxes === 1 && ['PACKED', 'DISPATCHED'].includes(s.box_state), 'KOMBOX_FERMEE'], [8, s.stage >= 1, 'REMISE_TRANSITAIRE'], [9, s.stage >= 4, 'ARRIVEE'], [10, s.stage >= 6 && s.customs, 'DOUANE'],
    [11, s.relay_units === s.ordered && ['available', 'collected'].includes(s.status), 'RECEPTION_RELAIS'], [12, s.status === 'collected' && s.collected === s.ordered, 'REMISE_CLIENT'], [13, s.disputes === 0, 'LITIGE']];
  return want.filter(([n, ok]) => n <= at && !ok).map(x => x[2]);
}
const STAGES = ['hub_ready', 'handed_over', 'forwarder_received', 'in_transit', 'arrived', 'customs_released', 'local_delivery', 'relay_received'];
async function snapshot(db, orderId, scope) {
  const [o] = (await db.query(`SELECT o.reference,o.status::text,o.payment_status::text payment,o.payment_mode::text mode,o.simulation_scope scope,o.relais_id=$2 relay_ok,
    (SELECT COALESCE(sum(quantity),0)::int FROM order_items i WHERE i.order_id=o.id) items,(SELECT count(*)::int FROM cash_collections c WHERE c.order_id=o.id) cash,(SELECT count(*)::int FROM disputes d WHERE d.order_id=o.id) disputes FROM orders o WHERE o.id=$1`, [orderId, scope.relayId])).rows;
  const [p] = (await db.query(`SELECT count(*)::int lines,count(pl.purchase_order_id)::int po,count(DISTINCT pl.purchase_order_id)::int pos,COALESCE(sum(pl.quantity),0)::int ordered,COALESCE(sum(purchase_line_received_quantity(pl.id)),0)::int received
    FROM purchase_lines pl JOIN order_items i ON i.id=pl.order_item_id WHERE i.order_id=$1 AND pl.cancelled_at IS NULL`, [orderId])).rows;
  const pos = (await db.query('SELECT DISTINCT pl.purchase_order_id id FROM purchase_lines pl JOIN order_items i ON i.id=pl.order_item_id WHERE i.order_id=$1 AND pl.cancelled_at IS NULL AND pl.purchase_order_id IS NOT NULL', [orderId])).rows.map(x => x.id);
  const [v] = (await db.query(`SELECT (SELECT count(DISTINCT purchase_order_id)::int FROM purchase_order_authorizations WHERE purchase_order_id=ANY($1::uuid[]) AND authorization_type='purchase_commitment') commitments,
    (SELECT count(DISTINCT purchase_order_id)::int FROM purchase_order_authorizations WHERE purchase_order_id=ANY($1::uuid[]) AND authorization_type='supplier_payment') payments,
    (SELECT count(DISTINCT purchase_order_id)::int FROM manual_purchase_executions WHERE purchase_order_id=ANY($1::uuid[])) executions`, [pos])).rows;
  const l = (await db.query(`SELECT x.box_unit_id box,b.state::text FROM order_reference_unit_labels u LEFT JOIN hub_scan_label_box_scans x ON x.label_id=u.label_id AND x.removed_at IS NULL LEFT JOIN hub_physical_units b ON b.id=x.box_unit_id WHERE u.order_id=$1`, [orderId])).rows;
  const boxes = [...new Set(l.map(x => x.box).filter(Boolean))];
  const [sh] = (await db.query('SELECT s.reference,s.stage,s.customs_shipment_id FROM international_shipments s JOIN international_shipment_hub_units h ON h.shipment_id=s.id WHERE h.physical_unit_id=ANY($1::uuid[]) LIMIT 1', [boxes])).rows;
  const [r] = (await db.query(`SELECT (SELECT count(*)::int FROM order_reference_unit_receipts WHERE order_id=$1 AND shipment_receipt_id IS NOT NULL) relay_units,(SELECT count(DISTINCT reference_ordinal)::int FROM pickup_client_session_items WHERE order_id=$1 AND collection_scan_id IS NOT NULL) collected`, [orderId])).rows;
  return { ...o, ...p, ...v, labels: l.length, boxed: l.filter(x => x.box).length, boxes: boxes.length, box_state: l[0]?.state || null, shipment: sh?.reference || null, stage: STAGES.indexOf(sh?.stage), customs: !!sh?.customs_shipment_id, ...r, expected_items: scope.items };
}

async function main(env = process.env) {
  check(env.KOMERCE_ENV === 'staging' && env.GITHUB_ACTOR && env.GITHUB_ACTOR === env.GITHUB_REPOSITORY_OWNER && Object.hasOwn(DIAL, MARKET), 'RECETTE_STAGING_PROPRIETAIRE_SEULEMENT');
  fs.mkdirSync(OUT, { recursive: true });
  const db = require('../../db'), { chromium } = require('playwright'), report = { schema: 'v44-commande-complete/1', market: MARKET, products: REFS, run_id: env.GITHUB_RUN_ID || null, verdict: 'BLOCKED', steps: [], http: [], js_errors: [] };
  const save = () => fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  const one = async (q, p) => (await db.query(q, p)).rows[0] || null, version = async () => (await (await fetch(BASE + '/health/version')).json()).commit;
  let browser = null; const ctxs = new Map();
  try {
    check((await require('./target-guard').confirmTarget({ db })).confirmed, 'CIBLE_NON_CONFIRMEE');
    check((await one("SELECT current_setting('transaction_read_only') ro")).ro === 'on', 'PG_NON_LECTURE_SEULE');
    report.sha = await version();
    const secret = { relais: 'AGENT_RELAIS_' + MARKET, direction_hub: 'HUB_DIRECTOR', hub: 'AGENT_HUB', transitaire: 'AGENT_TRANSITAIRE', responsable: 'MARKET_OPERATOR_' + MARKET }, A = {};
    const account = async (role, key) => {
      const email = env['E2E_' + key + '_EMAIL'], password = env['E2E_' + key + '_PASSWORD']; if (!email || !password) return null;
      const a = await one('SELECT u.id,u.role::text,u.relais_id,r.name relais,k.code market FROM users u LEFT JOIN relais r ON r.id=u.relais_id AND r.is_active LEFT JOIN markets k ON k.id=r.market_id WHERE lower(u.email)=lower($1)', [email]);
      check(a?.role === ROLES[role], 'ROLE_INATTENDU_' + role.toUpperCase()); return { ...a, email, password };
    };
    for (const [role, key] of Object.entries(secret)) { A[role] = await account(role, key); check(A[role], 'COMPTE_ABSENT_' + role.toUpperCase()); }
    // La boutique propose un relais par île, le premier de la liste publique : l'agent retenu est celui de ce relais.
    const list = await (await fetch(BASE + '/api/relais?market=' + MARKET)).json(), offered = new Map(); for (const r of Array.isArray(list) ? list : list.relais || list.data || []) { const ile = r.island || r.zone || ''; if (!offered.has(ile)) offered.set(ile, r); }
    const agents = [A.relais, await account('relais', 'AGENT_RELAIS').catch(() => null)].filter(a => a?.market === MARKET);
    report.relays = { offered: [...offered.values()].map(r => r.name), agents: agents.map(a => a.relais) };
    A.relais = agents.find(a => [...offered.values()].some(r => r.id === a.relais_id)); check(A.relais, 'AUCUN_AGENT_AU_RELAIS_PROPOSE');
    A.client = await one("SELECT u.id,u.role::text,u.phone,u.email FROM users u JOIN e2e_test_accounts e ON e.user_id=u.id WHERE lower(u.email)=$1 AND u.role='client'", ['recette-client-' + MARKET.toLowerCase() + '@komerce.co']); check(A.client?.phone?.startsWith(DIAL[MARKET]), 'CLIENT_RECETTE_ABSENT');
    const products = [];
    for (const ref of REFS) {
      const x = await one("SELECT p.id product_id,p.product_ref,p.name FROM products p WHERE p.product_ref=$1 AND p.is_active AND p.is_available", [ref]); check(x, 'PRODUIT_INDISPONIBLE_' + ref);
      products.push({ ...x, source: 'IMPORT' });
    }
    browser = await chromium.launch({ args: ['--no-sandbox'] });
    const observe = (role, page) => page.on('dialog', d => d.accept().catch(() => {})).on('pageerror', e => report.js_errors.push(role + ' · ' + e.message.slice(0, 200))).on('response', r => { try { const u = new URL(r.url()), m = r.request().method(); if (u.origin === BASE && u.pathname.startsWith('/api/') && (m !== 'GET' || r.status() >= 500)) report.http.push([role, m, u.pathname, r.status()].join(' ')); } catch { /* réponse close */ } });
    const identify = async page => { // connexion du client par téléphone et code, comme à la boutique
      await page.goto(BASE + '/boutique/?market=' + MARKET, { waitUntil: 'domcontentloaded' }); await page.locator('.k-header-nav-btn[data-tab="komerce"]').first().click(); await page.locator('#k-kmc-identify').click(); await page.locator('#k-id-step-phone').waitFor();
      await page.fill('#k-id-name', 'Client'); await page.fill('#k-id-lastname', 'Recette'); await page.selectOption('#k-id-phone-country', DIAL[MARKET]); await page.fill('#k-id-phone', A.client.phone.slice(DIAL[MARKET].length)); await page.click('#k-id-phone-cta');
      await page.locator('#k-id-step-otp').waitFor({ timeout: 20000 }); const verify = page.waitForResponse(r => r.url().endsWith('/api/auth/otp/verify'), { timeout: 20000 }); const code = String(env.RECETTE_OTP || ''); check(/^\d{6}$/.test(code), 'CODE_DE_TEST_ABSENT');
      for (let i = 0; i < 6; i++) await page.locator('.k-id-otp-box').nth(i).fill(code[i]); check((await verify).status() === 200, 'CLIENT_NON_IDENTIFIE');
    };
    const open = async (market, role, url, reload = false) => {
      const a = A[role]; check(market === MARKET && a, 'COMPTE_ABSENT_' + role); let x = ctxs.get(role);
      if (!x || x.page.isClosed()) {
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' }); const page = await ctx.newPage(); observe(role, page); x = { ctx, page };
        if (role === 'client') { await identify(page); await page.goto(BASE + url, { waitUntil: 'domcontentloaded' }); } else {
          await page.goto(BASE + '/login.html?next=' + encodeURIComponent(url), { waitUntil: 'domcontentloaded' }); await page.fill('#email', a.email); await page.fill('#password', a.password); await page.click('#btn-submit'); await page.waitForURL(u => u.pathname !== '/login.html', { timeout: 30000 });
        }
        const me = await page.evaluate(() => fetch('/api/auth/me').then(r => r.json())); check((me.user || me).id === a.id, 'IDENTITE_ACTEUR_' + role); ctxs.set(role, x);
      } else if (reload) await x.page.goto(BASE + url, { waitUntil: 'domcontentloaded' });
      await x.page.bringToFront(); return x;
    };
    const G = require('./local/c04-guided/gestes.cjs')({ open, fresh: async () => {}, db, gate: null });
    const relay = String(A.relais.relais).trim().replace(/\s+\d{10,}(?:-[a-z0-9-]+)?$/i, '').trim();
    const c = { market: MARKET, products, relay, relayId: A.relais.relais_id, forwarderId: A.transitaire.id }; let orderId = env.RECETTE_ORDER_ID || null;
    const last = async () => one('SELECT id,reference FROM orders WHERE user_id=$1 ORDER BY created_at DESC LIMIT 1', [A.client.id]); const before = await last();
    if (orderId) check((await one('SELECT user_id FROM orders WHERE id=$1', [orderId]))?.user_id === A.client.id, 'COMMANDE_AUTRE_CLIENT');
    for (const step of STEPS) {
      const t = Date.now(), row = { step, verdict: 'NOT_PROVEN' }; report.steps.push(row);
      const bind = async () => { const o = await one('SELECT reference FROM orders WHERE id=$1', [orderId]); c.orderId = orderId; c.ref = report.reference = o.reference; for (const k of c.products) { k.tag = o.reference; const l = await one(`SELECT s.name,pl.purchase_order_id po,(SELECT a.amount::float FROM purchase_order_authorizations a WHERE a.purchase_order_id=pl.purchase_order_id AND a.authorization_type='purchase_commitment' LIMIT 1) cost FROM purchase_lines pl JOIN suppliers s ON s.id=pl.supplier_id JOIN order_items i ON i.id=pl.order_item_id WHERE i.order_id=$1 AND i.product_id=$2 AND pl.cancelled_at IS NULL LIMIT 1`, [orderId, k.product_id]); k.supplier = l?.name; k.cost = l?.cost; k.po = l?.po ? 'PO-' + String(l.po).slice(0, 4).toUpperCase() : null; } };
      const read = async () => orderId ? snapshot(db, orderId, { relayId: c.relayId, items: products.length }) : null;
      try {
        if (orderId) await bind(); let s = await read(), lack = s ? missing(step, s) : ['COMMANDE'];
        if (!lack.length && step !== 'SAV_ORACLE') { row.verdict = 'PASS'; row.note = 'acquis, relu'; console.log('PASS', step, '(acquis)'); continue; }
        await G.play(step, c).catch(e => { row.gesture_error = String(e.detail || e.message || '').slice(0, 900); row.code = e.code || 'GESTE_ECRAN'; });
        for (let i = 0; i < 6; i++) { if (step === 'BUYER' && !orderId) { const n = await last(); if (n && n.id !== before?.id) orderId = report.order_id = n.id; } s = await read(); lack = s ? missing(step, s) : ['COMMANDE']; if (!lack.length) break; await new Promise(r => setTimeout(r, 1500)); }
        row.state = s; row.missing = lack; row.verdict = lack.length || row.gesture_error && step === 'SAV_ORACLE' ? 'FAIL' : 'PASS';
      } catch (e) { row.code = e.code || e.name; row.gesture_error = String(e.message).slice(0, 600); row.verdict = 'FAIL'; }
      row.ms = Date.now() - t; for (const [role, x] of ctxs) if (!x.page.isClosed() && (row.verdict !== 'PASS' || role === { BUYER: 'client', RELAY_CASH: 'relais', RECEIVING: 'hub', SHIPMENT_HANDOVER: 'hub', CLIENT_PICKUP: 'relais' }[step])) await x.page.screenshot({ path: path.join(OUT, String(STEPS.indexOf(step) + 1).padStart(2, '0') + '-' + step + '-' + role + '.png') }).catch(() => {});
      for (const x of ctxs.values()) if (!x.page.isClosed() && x.page.url().endsWith('/admin')) await G.release(x.page).catch(() => {});
      console.log(row.verdict, step, Math.round(row.ms / 1000) + ' s', (row.missing || []).join(','), row.gesture_error || ''); save(); if (row.verdict !== 'PASS') break;
    }
    report.sha_stable = await version() === report.sha; const server = report.http.filter(x => / 5\d\d$/.test(x));
    report.verdict = report.steps.length === STEPS.length && report.steps.every(s => s.verdict === 'PASS') && report.sha_stable && !server.length ? 'PASS' : 'FAIL';
    if (server.length) report.server_errors = server;
  } catch (e) { report.error = e.code || String(e.message).slice(0, 300); } finally {
    save(); await browser?.close().catch(() => {}); await db.pool?.end?.().catch(() => {});
    console.log('BILAN', report.verdict, MARKET, report.reference || '-', report.steps.filter(s => s.verdict === 'PASS').length + '/' + STEPS.length, report.error || ''); if (report.verdict !== 'PASS') process.exitCode = 1;
  }
}
if (require.main === module) main();
module.exports = { STEPS, missing };
