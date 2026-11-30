/**
 * @komerce-arch-lite
 * @role hub-v1-clicks-spec
 * @domain dashboard
 * @layer e2e
 * @owner backend-core
 * @purpose Rejouer par de vrais clics Chromium (roles reels, ecrans canoniques) les gestes Hub V1 deja prouves par API, sur une fixture E2E KM.
 * @impact-areas dashboard, hub, relay, shipping-customs, staging-only
 *
 * Verdicts : CLICK_PASS (requete du clic 2xx), CLICK_FAIL (geste present, requete refusee/erreur),
 * NOT_REACHABLE_IN_UI (la route marche mais l'ecran n'offre pas le geste). Une capture par etape ; aucune video.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');

const RUN8 = String(process.env.E2E_PROOF_RUN8 || '').toUpperCase();
const OUT = path.resolve('test-results/hub-v1-clicks');
const SHOTS = path.join(OUT, 'captures');
const EVID = path.join(OUT, 'evidence.json');
// Marche de la fixture (defaut KM = comportement historique). Libelles du selecteur de marche du back-office.
const MARKET_CODE = String(process.env.E2E_CLICKS_MARKET || 'KM').toUpperCase();
const MARKET_LABELS = { KM: 'KM · Comores', CM: 'CM · Cameroun', CG: 'CG · Congo-Brazzaville' };
const MARKET_LABEL = MARKET_LABELS[MARKET_CODE];
if (!MARKET_LABEL) throw new Error('E2E_CLICKS_MARKET invalide : ' + MARKET_CODE);
const evidence = { schema: 'komerce-hub-v1-clicks/1', run8: RUN8, base: null, gestures: [], tests: [] };
const save = () => { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(EVID, JSON.stringify(evidence, (k, v) => (k === 'json' ? undefined : v), 2) + '\n'); };
const REQUIRED_CHROMIUM_TESTS = 11; // 10 gestes canoniques + T8, modifier avec le plan de recette.
const shared = { bagRefs: {}, box: null, shipment: null, states: {} }; // states : une connexion par role (evite le rate-limit du login)
let counter = 0;

const ROLE_ENV = { hub: 'E2E_AGENT_HUB_', relais: 'E2E_AGENT_RELAIS_', admin: 'E2E_ADMIN_', director: 'E2E_HUB_DIRECTOR_', transitaire: 'E2E_AGENT_TRANSITAIRE_' };

async function login(browser, baseURL, role) {
  const email = process.env[ROLE_ENV[role] + 'EMAIL'], password = process.env[ROLE_ENV[role] + 'PASSWORD'];
  expect(email && password, `identifiants ${role}`).toBeTruthy();
  const ctx = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 }, ...(shared.states[role] ? { storageState: shared.states[role] } : {}) });
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept());
  if (shared.states[role]) return { ctx, page };
  await page.goto('/login.html');
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);
  const resp = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/auth/login' && r.request().method() === 'POST');
  await page.locator('#btn-submit').click();
  expect((await resp).status()).toBe(200);
  await page.waitForURL((u) => u.pathname !== '/login.html', { timeout: 20000 });
  await page.waitForLoadState('load').catch(() => {});
  await page.waitForTimeout(1500);
  shared.states[role] = await ctx.storageState();
  return { ctx, page };
}

async function openMarket(page, url) {
  // ERR_ABORTED : une redirection client (login, portail) peut couper la navigation en cours -> on la laisse finir puis on reessaie.
  for (let attempt = 0; ; attempt++) {
    try {
      // Shipping & Customs is explicitly market-scoped for ALL central roles,
      // including the transitaire: with no ?market=, the canonical shell
      // correctly stays on "Choisir un marché…" (L1 no implicit fallback).
      // This is only a UI selection, not an authorization bypass.
      const selectedUrl = url.startsWith('/admin/workspaces/shipping-customs')
        ? url + (url.includes('?') ? '&' : '?') + 'market=' + MARKET_CODE
        : url;
      await page.goto(selectedUrl, { waitUntil: 'domcontentloaded' }); break;
    }
    catch (e) { if (attempt >= 3 || !/ERR_ABORTED|interrupted/i.test(String(e.message))) throw e; await page.waitForLoadState('load').catch(() => {}); await page.waitForTimeout(1500); }
  }
  // Expéditions & Douane n'utilise pas toujours le <select> du Workspace
  // opérations : c'est le dossier international visible qui fait foi.
  // Ne jamais valider une redirection vers la vitrine ou une page vide.
  if (url.startsWith('/admin/workspaces/shipping-customs')) {
    await expect(page).toHaveURL(/\/admin\/workspaces\/shipping-customs(?:\/|\?|$)/, { timeout: 20000 });
    // Le panneau des expéditions n'est créé qu'APRÈS la sélection du marché
    // lorsqu'un sélecteur est présent. Ne jamais attendre le panneau d'abord.
    // Market already selected through the URL; do not operate an arbitrary
    // first <select> (it might belong to a customs form, not market picker).
    await expect(page).toHaveURL(new RegExp('(?:[?&])market='+MARKET_CODE+'(?:&|$)'));
    await page.locator('[data-international-journey]').first().waitFor({ timeout: 20000 });
    await page.waitForLoadState('networkidle').catch(() => {});
    return;
  }
  const sel = page.locator('select').first();
  await sel.waitFor({ timeout: 20000 });
  await sel.selectOption({ label: MARKET_LABEL }).catch(() => {});
  await page.waitForLoadState('networkidle').catch(() => {});
}

async function shot(page, key) {
  fs.mkdirSync(SHOTS, { recursive: true });
  const file = `${String(++counter).padStart(2, '0')}-${key.replace(/[^a-z0-9]+/gi, '_')}.png`;
  await page.screenshot({ path: path.join(SHOTS, file) }).catch(() => {});
  return file;
}

/**
 * Un geste = un clic. `click` est une fonction qui effectue le clic (et le remplissage prealable) ;
 * `match` identifie la requete declenchee. Renvoie { verdict, http }.
 */
async function gesture(page, { key, role, route, ui, match, method = 'POST', click, absent }) {
  const row = { key, role, route, ui, verdict: 'CLICK_FAIL', http: null };
  evidence.gestures.push(row);
  try {
    if (absent) { row.verdict = 'NOT_REACHABLE_IN_UI'; row.note = absent; row.capture = await shot(page, key); return row; }
    const wait = page.waitForResponse((r) => r.request().method() === method && match(new URL(r.url()).pathname), { timeout: 25000 });
    await click();
    const r = await wait;
    row.http = r.status();
    row.json = await r.json().catch(() => null);
    row.verdict = r.status() >= 200 && r.status() < 300 ? 'CLICK_PASS' : 'CLICK_FAIL';
    if (row.verdict === 'CLICK_FAIL') row.note = String((await r.text().catch(() => '')).slice(0, 160));
    await page.waitForTimeout(800);
  } catch (e) {
    row.note = String(e.message).split('\n')[0].slice(0, 200);
  }
  row.capture = await shot(page, key);
  const { json, ...pub } = row; Object.assign(row, { json }); // json garde pour l'usage interne, retire a la sauvegarde
  save();
  return row;
}

let db;
const q = async (sql, params) => (await db.query(sql, params)).rows;
const KM = `/api/admin/workspaces/operations/market/${MARKET_CODE}`; // nom historique : prefixe du marche de la fixture

test.describe.serial(`Hub V1 : clics reels Chromium (${MARKET_CODE}, fixture E2E)`, () => {
  test.beforeAll(async () => {
    const baseURL = process.env.E2E_CLICKS_BASE_URL || 'https://komerce-backend-production.up.railway.app';
    expect(RUN8).toMatch(/^[A-F0-9]{8}$/);
    db = require('../../db');
    // Les gestes de cette spec sont des mutations métier, même si le
    // navigateur se contente de cliquer : vérification avant le premier login.
    const origin = new URL(baseURL).origin;
    if (origin === 'https://komerce-backend-production.up.railway.app') {
      await require('../../scripts/recette/hub-v1-staging-target-authorization')
        .authorizeOfficialStaging({ db, run: RUN8 });
      // The owner expressly accepted all staging data as disposable on
      // 10 November 2026. Full visual certification may distribute this
      // staging market only in the guarded, owner-run E2E campaign.
      if(process.env.E2E_CLICKS_ALLOW_DISTRIBUTION==='1'){
        const authorized=require('../../scripts/recette/hub-v1-staging-transactional-preflight')
          .disposableStagingAuthorized(process.env);
        expect(authorized,'owner-only disposable staging required for full distribution').toBe(true);
      }
    } else {
      // La répétition locale doit utiliser une base jetable, jamais un backend
      // localhost connecté silencieusement à Railway staging.
      require('../../scripts/recette/hub-v1-certification-runner')
        .assertEphemeralTarget(process.env.DATABASE_URL, []);
    }
  });
  test.afterEach(async ({}, info) => {
    evidence.tests.push({ title: info.title, status: info.status });
    // Une exception de navigation AVANT le helper gesture() est aussi un FAIL.
    // Sans cette preuve, toutes les requêtes précédentes peuvent laisser un
    // evidence.json trompeusement vert malgré un test Playwright en erreur.
    if (info.status !== 'passed') {
      evidence.gestures.push({
        key: 'test:' + info.title.slice(0, 90), role: 'harness', route: null,
        verdict: info.status === 'skipped' ? 'NOT_RUN' : 'CLICK_FAIL',
        http: null, note: String(info.error?.message || info.status).split('\n')[0].slice(0, 250),
      });
    }
    save();
  });
  test.afterAll(async () => {
    if (process.env.E2E_CLICKS_ALLOW_DISTRIBUTION === '1') {
      const successfulTests = evidence.tests.filter(t => t.status === 'passed').length;
      if (successfulTests !== REQUIRED_CHROMIUM_TESTS) evidence.gestures.push({
        key: 'full-suite:coverage', role: 'harness', route: null, verdict: 'NOT_RUN', http: null,
        note: 'campagne physique incomplète : ' + successfulTests + '/' + REQUIRED_CHROMIUM_TESTS + ' tests Playwright réussis',
      });
    }
    const failures=evidence.gestures.filter((row)=>row.verdict!=='CLICK_PASS');
    evidence.verdict=failures.length||!evidence.gestures.length
      ? 'CHROMIUM_CLICKS_BLOCKED_NOT_PROVEN'
      : 'CHROMIUM_CLICKS_RECORDED_SQL_READBACK_PENDING';
    evidence.blockers=failures.map((row)=>({key:row.key,verdict:row.verdict,note:row.note}));
    evidence.never_claims='G2_CHROMIUM_STAGING_PASS';
    save();
    if(db && db.pool && db.pool.end)await db.pool.end();
    if(evidence.verdict==='CHROMIUM_CLICKS_BLOCKED_NOT_PROVEN')
      throw new Error('HUB_V1_CHROMIUM_GESTURES_NOT_PROVEN:'+failures.map((row)=>row.key).join(','));
  });

  test('Hub : reception fournisseur (ecran Receptions)', async ({ browser, baseURL }) => {
    evidence.base = baseURL;
    const { ctx, page } = await login(browser, baseURL, 'hub');
    await openMarket(page, '/admin/hub-live?view=execute');
    await page.getByRole('tab', { name: 'Réceptions' }).click();
    await page.waitForSelector('[data-receive-po]', { timeout: 20000 });
    const cards = page.locator('[data-receive-po]').filter({ hasText: new RegExp(`E2E-HUB-V1 produit . ${RUN8}`) });
    const n = await cards.count();
    expect(n, 'cartes de reception de la fixture').toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      const card = page.locator('[data-receive-po]').filter({ hasText: new RegExp(`E2E-HUB-V1 produit . ${RUN8}`) }).first();
      const poId = await card.getAttribute('data-receive-po');
      const [code] = await q(`SELECT c.code FROM product_sku_physical_codes c
                               WHERE c.product_sku_id = (SELECT product_sku_id FROM purchase_lines WHERE purchase_order_id=$1 AND product_sku_id IS NOT NULL LIMIT 1)
                               ORDER BY (c.trust='CONFIRMED') DESC LIMIT 1`, [poId]);
      const scan = card.locator('input.kmc-workspace-receive-scan-input');
      await scan.fill(code.code);
      const scanResp = page.waitForResponse((r) => r.url().includes('/supply/physical-code'));
      await scan.press('Enter');
      await scanResp;
      const qty = card.locator('input.kmc-workspace-receive-qty').first();
      await qty.fill(await qty.getAttribute('max'));
      // T2 : mémoriser uniquement en mémoire la requête exacte envoyée par le clic UI.
      let originalPost = null;
      const captureReceive = (request) => {
        if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/scans/hub/receive') {
          originalPost = request.postDataJSON();
        }
      };
      page.on('request', captureReceive);
      const receipt = await gesture(page, {
        key: `hub:receive:${poId.slice(0, 8)}`, role: 'agent_hub', route: 'POST /api/scans/hub/receive',
        ui: 'operations-workspace.js:createReceptionCard (Enregistrer la réception)', match: (p) => p === '/api/scans/hub/receive',
        click: () => card.locator('[data-workspace-action="receive-supplier"]').click(),
      });
      page.off('request', captureReceive);

      expect(receipt.verdict).toBe('CLICK_PASS');
      const receivedRef = receipt.json?.unit?.reference;
      expect(receivedRef, 'T2 référence du colis fournisseur créé').toMatch(/^SUPPLIER_PACKAGE-/);
      expect(originalPost?.reference, 'T2 payload original du clic').toBe(receivedRef);
      expect(originalPost?.contents?.length).toBeGreaterThan(0);
      const beforeReplay = await q("SELECT COUNT(*)::int AS n FROM hub_physical_units WHERE reference=$1", [receivedRef]);
      expect(beforeReplay[0].n).toBe(1);
      // Le client API Playwright n'injecte pas d'Origin automatiquement : sans cet en-tête,
      // la protection CSRF répond 403 (et ce refus ne doit jamais être pris pour un refus métier).
      const replay = await page.request.post('/api/scans/hub/receive', {
        headers: { Origin: new URL(page.url()).origin },
        data: originalPost,
      });
      const replayResult = await replay.json().catch(() => ({}));
      expect(replay.status(), 'T2 rejeu authentifié + Origin canonique ; code=' + (replayResult.code || 'none')).toBe(200);
      const afterReplay = await q("SELECT COUNT(*)::int AS n FROM hub_physical_units WHERE reference=$1", [receivedRef]);
      expect(afterReplay[0].n).toBe(1);
      // Controle independant de la seconde action UI apres le retour canonique.
      // Une PO totalement recue ne doit plus permettre un second enregistrement.
      const remaining = await q(
        "SELECT COALESCE(SUM(GREATEST(v.effective_quantity-v.received_quantity,0)),0)::int AS qty " +
        "FROM v_purchase_line_progress v JOIN purchase_lines pl ON pl.id=v.line_id " +
        "WHERE pl.purchase_order_id=$1 AND NOT v.cancelled", [poId]);
      const button = page.locator('[data-receive-po="' + poId + '"] [data-workspace-action="receive-supplier"]');
      const buttonVisible = await button.isVisible().catch(() => false);
      const buttonEnabled = buttonVisible && await button.isEnabled();
      // Le bouton peut legitimement rester actif si une AUTRE ligne PO attend.
      // Dans ce cas, ne pas baptiser l'etat UI comme preuve de protection T2.
      const uiGuard = remaining[0].qty === 0
        ? (buttonEnabled ? 'RETRY_STILL_ACTIONABLE' : 'RETRY_UNAVAILABLE')
        : 'PO_OTHER_LINE_PENDING';
      if (remaining[0].qty === 0) {
        expect(buttonEnabled, 'T2 PO entierement recue : aucun second clic actionnable').toBe(false);
      }
      evidence.t_cases = evidence.t_cases || [];
      evidence.t_cases.push({ id: 'T2', verdict: uiGuard === 'RETRY_UNAVAILABLE'
          ? 'CHROMIUM_UI_GUARD_API_PG_PASS_NO_SECOND_POST'
          : 'API_PG_PASS_UI_REPLAY_NOT_PROVEN',
        physical_reference: receivedRef, original_ui_http: receipt.http, replay_http: replay.status(),
        before: beforeReplay[0].n, after: afterReplay[0].n,
        po_remaining_qty: remaining[0].qty, ui_retry_guard: uiGuard,
        note: 'La preuve UI est la non-repetition de l action sur la PO soldee, pas un second POST Chromium.' });
      save();
      await page.waitForTimeout(1500);
    }
    // T1 : même cohorte, SHA et marché que les clics de réception.
    for (const suffix of ['KOM-101', 'KOM-102']) {
      const orderRef = 'E2E-HUB-V1-' + RUN8 + '-' + suffix;
      const orders = await q("SELECT id,status::text AS status FROM orders WHERE reference=$1", [orderRef]);
      expect(orders, 'commande unique T1 ' + orderRef).toHaveLength(1);
      const order = orders[0];
      const physical = await q(
        "SELECT COUNT(*)::int AS n, COALESCE(SUM(pi.quantity),0)::int AS qty " +
        "FROM parcel_items pi JOIN order_items oi ON oi.id=pi.order_item_id " +
        "JOIN parcels p ON p.id=pi.parcel_id AND p.cancelled_at IS NULL WHERE oi.order_id=$1",
        [order.id]);
      const scans = await q(
        "SELECT COUNT(*)::int AS n FROM scans WHERE order_id=$1 AND step='preparation' " +
        "AND scan_code=('AUTO-HUB-' || $1::text)", [order.id]);
      expect(order.status, 'T1 passage automatique en préparation').toBe('preparation');
      expect(physical[0].n, 'T1 colis client présent').toBeGreaterThan(0);
      expect(physical[0].qty, 'T1 quantité répartie').toBeGreaterThan(0);
      expect(scans[0].n, 'T1 SCAN 3 enregistré exactement une fois').toBe(1);
      evidence.t_cases.push({ id: 'T1', verdict: 'CHROMIUM_HTTP_PG_PASS',
        order_reference: orderRef, order_id: order.id, status: order.status,
        parcel_lines: physical[0].n, distributed_qty: physical[0].qty, scan3: scans[0].n,
        capture: await shot(page, 'T1-' + suffix) });
    }
    save();
    await ctx.close();
  });

  test('T8 : arrivée fournisseur sans manifeste, tâche Hub et directrice', async ({ browser, baseURL }) => {
    const { ctx, page } = await login(browser, baseURL, 'hub');
    await openMarket(page, '/admin/hub-live?view=execute');
    await page.getByRole('tab', { name: 'Réceptions' }).click();
    const form = page.locator('[data-hub-unmanifested-form]');
    await expect(form).toBeVisible({ timeout: 20000 });
    const reference = `E2E-HUB-V1-${RUN8}-UNMANIFESTED`;
    await form.locator('[data-hub-unmanifested-reference]').fill(reference);
    await form.locator('[data-hub-unmanifested-location]').fill('HUB-E2E-RECEPTION');
    await form.locator('[data-hub-unmanifested-tracking]').fill(`E2E-TRACK-${RUN8}`);
    // #4975 — real business write in agent session A, watched on two already-open
    // independent Director browsers B/C. No browser reload, no SQL mutation.
    const observers = [];
    const cross = { event: 'HUB_UNMANIFESTED_ARRIVAL', market: MARKET_CODE,
      verdict: 'NOT_PROVEN', participants: [], http_429: 0, JS_errors: 0 };
    for (const role of ['admin', 'director']) {
      const session = await login(browser, baseURL, role);
      const p = session.page;
      const stats = { role, reads: 0, error: 0, signals: 0 };
      p.on('pageerror', () => { stats.error++; cross.JS_errors++; });
      p.on('response', response => {
        const u = new URL(response.url());
        if (u.origin !== new URL(baseURL).origin) return;
        if (response.status() === 429) cross.http_429++;
        if (u.pathname === '/api/hub/director-todo' && response.request().method() === 'GET' && response.status() === 200) stats.reads++;
      });
      await session.ctx.addInitScript(() => {
        const Native = window.EventSource;
        window.__t8Cross = { opens: 0, connected: 0, signals: 0 };
        window.EventSource = class extends Native {
          constructor(url, options) {
            super(url, options);
            if (String(url).includes('/api/admin/dashboard/events')) {
              window.__t8Cross.opens++;
              this.addEventListener('open', () => window.__t8Cross.connected++);
              this.addEventListener('refresh', () => window.__t8Cross.signals++);
            }
          }
        };
      });
      // Witness sessions are read-only by construction. Only canonical GETs.
      await p.route('**/*', route => {
        const r = route.request(), u = new URL(r.url());
        if (u.origin === new URL(baseURL).origin && ['GET','HEAD','OPTIONS'].includes(r.method())) return route.continue();
        cross.unexpected_writes = (cross.unexpected_writes || 0) + 1;
        return route.abort('blockedbyclient');
      });
      await p.goto('/admin/hub?branch=direction', { waitUntil: 'domcontentloaded' });
      await p.locator('[data-hub-v3-pilotage]').waitFor({timeout:30000});
      await p.locator('[data-hub-v3-view="gestion"]').click();
      await expect(p.locator('[data-hub-v3-filter]')).toHaveCount(4);
      await p.waitForFunction(() => window.__t8Cross?.connected > 0, null, {timeout:15000});
      const api = await p.request.get('/api/hub/director-todo');
      expect(api.status(), 'T8 API before observer ' + role).toBe(200);
      const model = await api.json();
      expect(model.scope).toBe('ALL_MARKETS');
      expect(model.tasks.some(t => String(t.missing || '').includes(reference)),
        'T8 unique unmanifested fixture absent before click').toBe(false);
      const original = await p.evaluate(() => ({signal:window.__t8Cross.signals, y:window.scrollY}));
      observers.push({ ...session, role, stats, original, count:model.tasks.length, readsBefore:stats.reads });
    }
    const clickStarted = Date.now();
    const recorded = await gesture(page, {
      key: 'hub:T8-arrival-unmanifested', role: 'agent_hub',
      route: 'POST /api/scans/hub/receive',
      ui: 'operations-workspace.js:createUnmanifestedArrivalCard',
      match: p => p === '/api/scans/hub/receive',
      click: () => form.locator('[data-workspace-action="hub-unmanifested-arrival"]').click(),
    });
    expect(recorded.verdict, 'T8 vrai clic arrivée sans manifeste').toBe('CLICK_PASS');
    expect(recorded.http, 'T8 réponse canonique d’arrivée').toBe(201);
    expect(recorded.json?.reconciliation_mode).toBe('UNRECONCILED');
    const units = await q(
      "SELECT id, reference, unit_type, state, created_at FROM hub_physical_units WHERE reference=$1", [reference]);
    expect(units, 'T8 une unité physique unique').toHaveLength(1);
    const unit = units[0];
    expect(unit).toMatchObject({ unit_type: 'SUPPLIER_PACKAGE', state: 'RECEIVED' });
    const placement = await q(
      "SELECT COUNT(*)::int AS n FROM hub_physical_unit_placements WHERE physical_unit_id=$1", [unit.id]);
    expect(placement[0].n, 'T8 aucune allocation PO inventée').toBe(0);
    const audit = await q(
      "SELECT COUNT(*)::int AS n FROM hub_custody_events WHERE physical_unit_id=$1", [unit.id]);
    expect(audit[0].n, 'T8 événement de garde physique durable').toBeGreaterThan(0);
    const market = await q('SELECT id FROM markets WHERE code=$1', [MARKET_CODE]);
    expect(market).toHaveLength(1);
    const dossier = await require('../../services/hub-procurement-dossier')
      .getDossier({ marketId: market[0].id });
    const task = dossier.cockpit.todo.find(t => t.id === 'RECONCILE_PARCEL:' + unit.id);
    expect(task, 'T8 file Hub a une tâche de rapprochement').toBeDefined();
    expect(task.since, 'T8 tâche datée').toBeTruthy();
    const director = await require('../../services/hub-procurement-dossier').getDirectorTodo({});
    expect(director.tasks.some(t => t.id === 'RECONCILE_PARCEL:' + unit.id),
      'T8 task visible directrice').toBe(true);
    // The two pages were opened BEFORE the real POST /api/scans/hub/receive.
    // Assert both see the new persisted task via their own DOM and re-fetch.
    const taskId = 'RECONCILE_PARCEL:' + unit.id;
    for (const obs of observers) {
      await obs.page.waitForFunction(before => window.__t8Cross.signals > before, obs.original.signal, {timeout:20000});
      const dossier=obs.page.locator('[data-hub-v3-dossier]').filter({has:obs.page.locator('[data-hub-director-task="RECONCILE_PARCEL"]').filter({hasText:reference})});
      await expect(dossier).toBeVisible({timeout:20000});
      expect((await obs.page.evaluate(() => window.scrollY)),
        'T8 scroll preserved on live refresh').toBe(obs.original.y);
      if(!await dossier.evaluate(node=>node.open))await dossier.locator('summary').click();
      await expect(obs.page.locator('[data-hub-director-task="RECONCILE_PARCEL"]').filter({hasText:reference}),
        'T8 live Director task ' + obs.role).toBeVisible({timeout:20000});
      await expect.poll(() => obs.stats.reads, {timeout:15000}).toBeGreaterThan(obs.readsBefore);
      const afterApi = await obs.page.request.get('/api/hub/director-todo');
      expect(afterApi.status()).toBe(200);
      const current = await afterApi.json();
      expect(current.tasks.filter(t => t.id === taskId),
        'T8 persisted reconciliation task in canonical API').toHaveLength(1);
      const ui = await obs.page.locator('[data-hub-v3-dossier]').evaluateAll(groups =>
        Object.fromEntries(groups.map(g => [g.getAttribute('data-hub-v3-dossier'),g.querySelectorAll('[data-hub-director-task]').length])));
      expect(Object.values(ui).reduce((a, n) => a + n, 0),
        'T8 unique dossiers cover canonical active tasks').toBe(current.tasks.filter(t=>!['PREPARE_BAG','CLOSE_BAG','DEPOSIT_BAG','BOX_BAGS'].includes(t.kind)).length);

      cross.participants.push({role:obs.role,auto_refetched:true,
        task_visible_without_reload:true,kanban_total:current.tasks.length,
        before_total:obs.count,latency_from_click_ms:Date.now()-clickStarted});
    }
    cross.verdict = 'PASS_REAL_HUB_ARRIVAL_TWO_DIRECTOR_BROWSERS';
    expect(cross.http_429).toBe(0);
    expect(cross.JS_errors).toBe(0);
    expect(cross.unexpected_writes || 0).toBe(0);
    evidence.transverse_t8 = cross;
    save();
    for (const obs of observers) await obs.ctx.close();
    await page.getByRole('tab', { name: 'Dossiers' }).click();
    await page.locator('[data-hlc-todo]').waitFor({ timeout: 20000 });
    const all = page.locator('[data-hlc-action="todo-toggle"]');
    if (await all.count()) await all.click();
    const visibleTask = page.locator('[data-hlc-todo-item="RECONCILE_PARCEL"]').filter({ hasText: reference });
    await expect(visibleTask, 'T8 file visible sur le vrai cockpit Chromium').toBeVisible({ timeout: 10000 });
    evidence.t_cases = evidence.t_cases || [];
    evidence.t_cases.push({ id: 'T8', verdict: 'CHROMIUM_HTTP_PG_AUDIT_PASS',
      reference, unit_id: unit.id, http: recorded.http, physical_state: unit.state,
      allocated: placement[0].n, custody_events: audit[0].n,
      since: task.since, director_visible: true,
      capture: await shot(page, 'T8-unmanifested-todo') });
    save();
    await ctx.close();
  });

  test('Hub : sacs clients KOM-101 et KOM-102 (creer, deposer par scan, fermer)', async ({ browser, baseURL }) => {
    const { ctx, page } = await login(browser, baseURL, 'hub');
    await openMarket(page, '/admin/hub-live?view=execute');
    for (const suffix of ['KOM-101', 'KOM-102']) {
      const ref = `E2E-HUB-V1-${RUN8}-${suffix}`;
      await page.getByText(ref, { exact: true }).first().click();
      await page.waitForTimeout(1200);
      const create = page.locator('[data-hlc-action="create-bag"]').filter({ hasText: ref });
      await gesture(page, {
        key: `hub:bag-create:${suffix}`, role: 'agent_hub', route: `POST ${KM}/bags`, ui: 'hub-live-cockpit.js:673 (Préparer le sac)',
        match: (pp) => pp === `${KM}/bags`, click: () => create.click(),
        absent: (await create.count()) === 0 ? 'bouton Préparer le sac absent' : null,
      }).then((g) => { const u = g.json && (g.json.physical_unit || (g.json.result && g.json.result.physical_unit)); if (u) shared.bagRefs[suffix] = u.reference; });
      await page.waitForTimeout(2500);
      // Le panneau de preparation des sacs est dans « Détails physiques exhaustifs » (details replie) : on l'ouvre comme l'utilisateur.
      await page.locator('[data-hlc-action="open-physical-details"]').first().click().catch(() => {});
      await page.waitForTimeout(1500);
      const holder = () => page.locator('.kmc-hub-bag-open').filter({ hasText: ref });
      const reveal = async () => {
        // Chaque rechargement du dossier replie « Détails physiques exhaustifs » : on le rouvre si le panneau n'est plus visible.
        if (!(await holder().first().isVisible().catch(() => false))) {
          await page.locator('[data-hlc-action="open-physical-details"]').first().click().catch(() => {});
          await page.waitForTimeout(1200);
        }
      };
      for (let guard = 0; guard < 6; guard++) {
        await reveal();
        const h = holder();
        if (!(await h.count())) break;
        const opts = h.locator('select option');
        if (!(await opts.count())) break;
        const label = await opts.first().textContent();
        const avail = Number((label.match(/·\s*(\d+) disponible/) || [])[1] || 1);
        const progress = (await h.locator('.kmc-workspace-muted').first().textContent()).match(/(\d+) \/ (\d+)/);
        const left = progress ? Number(progress[2]) - Number(progress[1]) : 1;
        const items = await q(`SELECT p.name, (SELECT c.code FROM product_sku_physical_codes c WHERE c.product_sku_id = pl.product_sku_id ORDER BY (c.trust='CONFIRMED') DESC LIMIT 1) AS code
                                 FROM order_items oi JOIN products p ON p.id = oi.product_id JOIN purchase_lines pl ON pl.order_item_id = oi.id
                                WHERE oi.order_id = (SELECT id FROM orders WHERE reference=$1)`, [ref]);
        const item = items.find((i) => label.includes(i.name)) || items[0];
        await h.locator('[data-hub-bag-code]').fill(item.code);
        await h.locator('input[type="number"]').fill(String(Math.min(avail, left)));
        await gesture(page, {
          key: `hub:bag-deposit:${suffix}`, role: 'agent_hub', route: `POST ${KM}/bags/:id/deposit`, ui: 'operations-workspace.js:1084 (Déposer dans le sac)',
          match: (pp) => /\/bags\/[^/]+\/deposit$/.test(pp), click: () => h.locator('[data-workspace-action="scan-bag-deposit"]').click(),
        });
        await page.waitForTimeout(2500);
      }
      await reveal();
      const close = holder().locator('[data-workspace-action="close-customer-bag"]');
      await gesture(page, {
        key: `hub:bag-close:${suffix}`, role: 'agent_hub', route: `POST ${KM}/bags/:id/close`, ui: 'operations-workspace.js:1100 (Fermer le sac)',
        match: (pp) => /\/bags\/[^/]+\/close$/.test(pp), click: () => close.click(),
        absent: (await close.count()) === 0 ? 'bouton Fermer le sac absent (contenu incomplet)' : null,
      });
      await page.waitForTimeout(2500);
    }
    await ctx.close();
  });

  test('Hub : repartition, KOM-BOX, mise en caisse des sacs, avancement, ouverture du dossier d\'expedition', async ({ browser, baseURL }) => {
    const { ctx, page } = await login(browser, baseURL, 'hub');
    await openMarket(page, '/admin/hub-live?view=execute');
    const bagRef = async (suffix) => shared.bagRefs[suffix] || (await q(`SELECT u.reference FROM hub_physical_units u JOIN orders o ON o.id = u.order_id WHERE o.reference = $1 ORDER BY u.created_at DESC LIMIT 1`, [`E2E-HUB-V1-${RUN8}-${suffix}`]))[0]?.reference;
    // Repartition (ecran Actions Hub) : n'affecte que les commandes pretes du marche -> reservee au mode allow_distribution.
    await page.getByRole('tab', { name: 'Actions Hub' }).click();
    await page.waitForTimeout(1500);
    const dist = page.locator('[data-workspace-action="run-distribution"]');
    if (process.env.E2E_CLICKS_ALLOW_DISTRIBUTION === '1') {
      await gesture(page, { key: 'hub:distribution-run', role: 'agent_hub', route: `POST ${KM}/distribution/run`, ui: 'operations-workspace.js:1289 (Répartir ce marché)',
        match: (pp) => pp === `${KM}/distribution/run`, click: () => dist.click(), absent: (await dist.count()) === 0 ? 'bouton Répartir absent' : null });
    } else {
      evidence.gestures.push({ key: 'hub:distribution-run', role: 'agent_hub', route: `POST ${KM}/distribution/run`, verdict: 'NOT_RUN', note: 'E2E_CLICKS_ALLOW_DISTRIBUTION != 1 (la repartition touche toutes les commandes pretes du marche)' });
    }
    await page.getByRole('tab', { name: 'Dossiers' }).click();
    await page.waitForTimeout(1500);
    const reveal = async () => {
      if (!(await page.locator('[data-supply-boxes]').first().isVisible().catch(() => false))) {
        await page.locator('[data-hlc-action="open-physical-details"]').first().click().catch(() => {});
        await page.waitForTimeout(1200);
      }
    };
    await reveal();
    const created = await gesture(page, { key: 'hub:box-create', role: 'agent_hub', route: `POST ${KM}/boxes`, ui: 'operations-workspace.js:992 (Créer une KOM-BOX)',
      match: (pp) => pp === `${KM}/boxes`, click: () => page.locator('[data-workspace-action="create-box"]').first().click() });
    const unit = created.json && (created.json.physical_unit || (created.json.result && created.json.result.physical_unit));
    expect(unit && unit.reference, 'reference de la KOM-BOX creee').toBeTruthy();
    shared.box = unit.reference;
    await page.waitForTimeout(2500);
    for (const suffix of ['KOM-101', 'KOM-102']) {
      await reveal();
      const row = page.locator('tr').filter({ hasText: shared.box });
      const ref = await bagRef(suffix);
      await row.locator('[data-hub-box-scan]').fill(shared.box);
      await row.locator('[data-hub-bag-scan]').fill(ref);
      await row.locator('[data-hub-bag-scan]').press('Enter');
      const sel = row.locator('select').last();
      await page.waitForTimeout(500);
      // Mode manuel explicitement motivé : saisir la preuve AVANT le clic.
      // Cette campagne ne prétend pas valider un vrai scan matériel.
      if ((await sel.locator('option').count()) > 1) await sel.selectOption('MANUAL');
      const method = await row.locator('[data-hub-box-evidence-method]').inputValue();
      if (method === 'MANUAL') {
        await row.locator('[data-hub-box-manual-proof]').fill(`RECETTE-MANUELLE-${RUN8}-${suffix}`);
      }
      const put = row.locator('[data-workspace-action="put-bag-in-box"]');
      const placement = await gesture(page, { key: `hub:box-add-bag:${suffix}`, role: 'agent_hub', route: `POST ${KM}/boxes/:id/bags`, ui: 'operations-workspace.js:1160 (Placer le sac)',
        match: (pp) => /\/boxes\/[^/]+\/bags$/.test(pp), click: () => put.click(), absent: (await put.count()) === 0 ? 'geste Placer le sac absent' : null });
      placement.evidence_method = method;
      placement.scope_note = method === 'MANUAL' ? 'Preuve de saisie manuelle ; scan physique non certifié' : 'Saisie de références dans champs de scan ; aucun périphérique scanner matériel certifié';
      save();
      await page.waitForTimeout(2500);
    }
    // T7 : rattachements issus de deux vrais gestes UI, pas d'insertion de preuve par SQL.
    const lineage = await q(
      "SELECT COUNT(*)::int AS links, COUNT(DISTINCT hb.bag_unit_id)::int AS bags, " +
      "COUNT(DISTINCT hb.parcel_id)::int AS client_parcels, " +
      "COUNT(*) FILTER (WHERE hb.linked_by IS NOT NULL)::int AS actor_traced " +
      "FROM hub_box_bags hb JOIN hub_physical_units box ON box.id=hb.box_unit_id " +
      "WHERE box.reference=$1", [shared.box]);
    expect(lineage[0].links, 'T7 les deux sacs sont en KOM-BOX').toBe(2);
    expect(lineage[0].bags).toBe(2);
    expect(lineage[0].client_parcels).toBe(2);
    expect(lineage[0].actor_traced, 'T7 trace de l’auteur des rattachements').toBe(2);
    // Projection H9 limitee a la cohorte : aucun sac PACKED orphelin, aucune
    // ligne de lien dupliquee. Ne prouve PAS le seuil temporel 48h de T9.
    const orderRefs = ['KOM-101', 'KOM-102'].map(s => 'E2E-HUB-V1-' + RUN8 + '-' + s);
    const h9 = await q(
      "SELECT COUNT(*)::int AS orphan_bags FROM hub_physical_units u " +
      "JOIN orders o ON o.id=u.order_id " +
      "WHERE o.reference = ANY($1::text[]) AND u.unit_type='HANDLING_UNIT' " +
      "AND u.state='PACKED' AND u.outcome_type IS NULL " +
      "AND NOT EXISTS (SELECT 1 FROM hub_box_bags hb WHERE hb.bag_unit_id=u.id)",
      [orderRefs]);
    const duplicateLinks = await q(
      "SELECT COUNT(*)::int AS n FROM (SELECT hb.bag_unit_id FROM hub_box_bags hb " +
      "JOIN hub_physical_units box ON box.id=hb.box_unit_id WHERE box.reference=$1 " +
      "GROUP BY hb.bag_unit_id HAVING COUNT(*)>1) d", [shared.box]);
    expect(h9[0].orphan_bags, 'T7 aucun sac ferme orphelin dans la cohorte').toBe(0);
    expect(duplicateLinks[0].n, 'T7 aucun sac rattache deux fois').toBe(0);
    evidence.t_cases = evidence.t_cases || [];
    evidence.t_cases.push({ id: 'T7', verdict: 'CHROMIUM_HTTP_PG_H9_NEW_COHORT_PASS_MANUAL',
      box_reference: shared.box, ...lineage[0], h9_scope_orphan_bags: h9[0].orphan_bags,
      duplicate_links: duplicateLinks[0].n, scanner_physical: 'NOT_PROVEN',
      h9_over_48h: 'NOT_APPLICABLE_TO_NEW_COHORT',
      capture: await shot(page, 'T7-bags-in-box') });
    save();

    for (let i = 0; i < 8; i++) {
      await reveal();
      const adv = page.locator('tr').filter({ hasText: shared.box }).locator('[data-workspace-action="advance-box"]');
      if (!(await adv.count())) break;
      const label = (await adv.first().textContent()).trim();
      const g = await gesture(page, { key: `hub:box-advance:${i + 1}`, role: 'agent_hub', route: `POST ${KM}/boxes/:id/advance`, ui: 'operations-workspace.js:1170 (' + label + ')',
        match: (pp) => /\/boxes\/[^/]+\/advance$/.test(pp), click: () => adv.first().click() });
      await page.waitForTimeout(2500);
      if (g.verdict !== 'CLICK_PASS') break;
    }
    await reveal();
    shared.shipment = `HTTP-EXP-${RUN8}`;
    await page.locator('input[aria-label="Référence de la nouvelle expédition"]').fill(shared.shipment);
    const pick = page.locator('tr').filter({ hasText: shared.box }).locator('input[type="checkbox"]');
    if (await pick.count()) await pick.first().check();
    await gesture(page, { key: 'hub:shipment-open', role: 'agent_hub', route: `POST ${KM}/boxes/shipment`, ui: 'operations-workspace.js:960 (Ouvrir le dossier)',
      match: (pp) => pp === `${KM}/boxes/shipment`, click: () => page.locator('[data-workspace-action="create-shipment-from-boxes"]').click(),
      absent: (await pick.count()) === 0 ? 'carton non selectionnable (pas PACKED/DISPATCHED)' : null });
    await ctx.close();
  });

  // ---------- Expeditions & Douane : parcours international (clics, role par role) ----------
  const SC = `/api/admin/workspaces/shipping-customs/market/${MARKET_CODE}/international`;
  const SHIP = () => `HTTP-EXP-${RUN8}`;
  async function openJourney(page, tab) {
    await openMarket(page, '/admin/workspaces/shipping-customs');
    await page.locator('[data-international-journey]').first().waitFor({ timeout: 25000 });
    if (tab) { await page.locator('.kmc-journey-tab', { hasText: tab }).click(); await page.waitForTimeout(1200); }
    const row = page.locator('tr').filter({ hasText: SHIP() });
    await row.first().waitFor({ timeout: 20000 });
    const open = row.locator('button', { hasText: /Consulter|Ouvert/ });
    if ((await open.first().textContent()).trim() === 'Consulter') { await open.first().click(); await page.waitForTimeout(1500); }
  }
  // Un <details> peut déjà être ouvert par l'UI (remise transitaire, par défaut).
  // Cliquer aveuglément sur <summary> le REFERMAIT et masquait ses champs.
  async function journeyTask(page, { key, role, summary, fields = {}, tailMatch, tab, route, ui }) {
    const task = page.locator('details.kmc-journey-task').filter({ has: page.locator('summary', { hasText: summary }) });
    const count = await task.count();
    const present = count === 1;
    if (count > 1) throw Error('JOURNEY_TASK_AMBIGUOUS:' + key + ':' + count);
    if (present) {
      const details = task.first();
      await details.waitFor({ state: 'visible', timeout: 10000 });
      // Un résumé toggle le <details> : n'ouvrir que si fermé.
      if (!(await details.evaluate(el => Boolean(el.open)))) await details.locator('summary').click();
      await expect(details.locator('form'), 'JOURNEY_FORM_NOT_VISIBLE:' + key).toBeVisible({ timeout: 5000 });
      for (const [name, value] of Object.entries(fields)) {
        const ctl = details.locator(`[name="${name}"]`);
        if (await ctl.count() !== 1 || !(await ctl.isVisible())) {
          const available = await details.locator('input[name],select[name],textarea[name]')
            .evaluateAll(nodes => nodes.map(n => n.name).sort());
          const capture = await shot(page, 'journey-field-missing-' + key);
          throw Error('JOURNEY_FIELD_NOT_VISIBLE:' + key + ':' + name +
            ':available=' + available.join(',') + ':capture=' + capture);
        }
        if ((await ctl.evaluate(el => el.tagName)) === 'SELECT') await ctl.selectOption(value);
        else await ctl.fill(value);
      }
      const submit = details.locator('button[type="submit"]');
      await expect(submit, 'JOURNEY_ACTION_FORBIDDEN:' + key).toBeEnabled({ timeout: 5000 });
    }
    return gesture(page, {
      key, role, route, ui, match: (pp) => pp === `${SC}/${SHIP()}/${tailMatch}`,
      click: () => task.first().locator('button[type="submit"]').click(),
      absent: present ? null : `tache « ${summary} » absente de l'ecran pour ce role (onglet ${tab || 'courant'})`,
    });
  }
  const transitionOf = (stageLabel) => `Confirmer : ${stageLabel}`;
  const SCR = 'international-journey-panel.js (formulaire de tache)';

  test('Expeditions & Douane : Hub remet au transitaire', async ({ browser, baseURL }) => {
    const { ctx, page } = await login(browser, baseURL, 'hub');
    await openJourney(page, 'Transport & fret');
    // Une expédition ouverte par le Hub doit être un brouillon hub_ready : sinon
    // les champs forwarder_name/transport_mode peuvent légitimement être absents.
    const shipment = await q('SELECT stage,hub_draft FROM international_shipments WHERE reference=$1', [SHIP()]);
    expect(shipment, 'dossier international unique et préparé par Hub Live').toHaveLength(1);
    expect(shipment[0], 'état physique attendu avant la remise').toMatchObject({stage:'hub_ready',hub_draft:true});
    await journeyTask(page, { key: 'journey:handed_over', role: 'agent_hub', summary: transitionOf('Remis au transitaire'), tab: 'Transport & fret',
      fields: { forwarder_name: 'E2E Transitaire', transport_mode: 'sea', proof_ref: `CLK-HANDED-${RUN8}` }, tailMatch: 'transition', route: `POST ${SC}/:ref/transition`, ui: SCR });
    await ctx.close();
  });

  test('Expeditions & Douane : transitaire reel (reception, suivi, transit, arrivee)', async ({ browser, baseURL }) => {
    const { ctx, page } = await login(browser, baseURL, 'transitaire');
    await page.waitForLoadState('load').catch(() => {}); await page.goto('/admin/workspaces/shipping-customs', { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(4000);
    if (new URL(page.url()).pathname === '/') {
      // Constat, pas un contournement : le portail renvoie le transitaire a la vitrine (GET /api/admin/dashboard/context -> 403 dashboard_access_denied).
      const cap = await shot(page, 'transitaire:redirected_to_storefront');
      for (const k of ['forwarder_received', 'tracking', 'in_transit', 'arrived']) {
        evidence.gestures.push({ key: `journey:${k}`, role: 'agent_transitaire', route: `POST ${SC}/:ref/${k === 'tracking' ? 'tracking' : 'transition'}`, ui: SCR, verdict: 'NOT_REACHABLE_IN_UI', http: null, capture: cap,
          note: 'login transitaire -> / ; /admin/workspaces/shipping-customs redirige vers / (dashboard/context 403 dashboard_access_denied : aucun marche logistics.read delegue)' });
      }
      save(); await ctx.close(); return;
    }
    await openJourney(page, 'Transport & fret');
    await journeyTask(page, { key: 'journey:forwarder_received', role: 'agent_transitaire', summary: transitionOf('Réceptionné par le transitaire'), tab: 'Transport & fret',
      fields: { proof_ref: `CLK-FWD-${RUN8}` }, tailMatch: 'transition', route: `POST ${SC}/:ref/transition`, ui: SCR });
    await page.waitForTimeout(2000);
    await journeyTask(page, { key: 'journey:tracking', role: 'agent_transitaire', summary: 'Suivi conteneur', tab: 'Transport & fret',
      fields: { tracking_reference: `TRK-${RUN8}`, proof_ref: `CLK-TRK-${RUN8}` }, tailMatch: 'tracking', route: `POST ${SC}/:ref/tracking`, ui: SCR });
    await page.waitForTimeout(2000);
    await journeyTask(page, { key: 'journey:in_transit', role: 'agent_transitaire', summary: transitionOf('Expédié / en transit'), tab: 'Transport & fret',
      fields: { proof_ref: `CLK-TRANSIT-${RUN8}` }, tailMatch: 'transition', route: `POST ${SC}/:ref/transition`, ui: SCR });
    await page.waitForTimeout(2000);
    await journeyTask(page, { key: 'journey:arrived', role: 'agent_transitaire', summary: transitionOf('Arrivé'), tab: 'Transport & fret',
      fields: { proof_ref: `CLK-ARRIVED-${RUN8}` }, tailMatch: 'transition', route: `POST ${SC}/:ref/transition`, ui: SCR });
    await ctx.close();
  });

  test('Expeditions & Douane : douane (admin) puis mainlevee', async ({ browser, baseURL }) => {
    const { ctx, page } = await login(browser, baseURL, 'admin');
    await openMarket(page, '/admin/workspaces/shipping-customs');
    await openJourney(page, 'Arrivée & douane'); // la section Douane n'existe que dans cet onglet
    await page.locator('[data-workspace-action="create-customs"]').first().waitFor({ timeout: 25000 });
    const customs = `HTTP-DOU-${RUN8}`;
    // Le geste utilise 4 prompts navigateur : reference, date, CIF, colis a rattacher (vide : flux KOM-BOX, lie ensuite a l'expedition).
    const answers = [customs, new Date().toISOString().slice(0, 10), '1000', ''];
    page.removeAllListeners('dialog');
    page.on('dialog', (d) => (d.type() === 'prompt' ? d.accept(answers.shift() ?? '') : d.accept()));
    await gesture(page, { key: 'customs:create', role: 'admin', route: `POST ${KM.replace('operations', 'shipping-customs')}/customs/shipments`, ui: 'shipping-customs-workspace.js:497 (Nouvelle expédition douane)',
      match: (pp) => pp === `${KM.replace('operations', 'shipping-customs')}/customs/shipments`, click: () => page.locator('[data-workspace-action="create-customs"]').first().click() });
    await journeyTask(page, { key: 'journey:link-customs', role: 'admin', summary: 'Lier le dossier douane', tab: 'Arrivée & douane',
      fields: { customs_reference: customs, proof_ref: `CLK-LINK-${RUN8}` }, tailMatch: 'link-customs', route: `POST ${SC}/:ref/link-customs`, ui: SCR });
    await page.waitForTimeout(2000);
    await journeyTask(page, { key: 'journey:customs-amount', role: 'admin', summary: 'Constater les droits et taxes', tab: 'Arrivée & douane',
      fields: { amount_kmf: '0', proof_ref: `CLK-DROITS-${RUN8}` }, tailMatch: 'customs-amount', route: `POST ${SC}/:ref/customs-amount`, ui: SCR });
    await page.waitForTimeout(2000);
    await journeyTask(page, { key: 'journey:customs_released', role: 'admin', summary: transitionOf('Mainlevée confirmée'), tab: 'Arrivée & douane',
      fields: { proof_ref: `CLK-MAINLEVEE-${RUN8}` }, tailMatch: 'transition', route: `POST ${SC}/:ref/transition`, ui: SCR });
    await ctx.close();
  });

  test('Expeditions & Douane : Hub engage le transport local', async ({ browser, baseURL }) => {
    const { ctx, page } = await login(browser, baseURL, 'hub');
    await openJourney(page, 'Vers les relais');
    await journeyTask(page, { key: 'journey:local_delivery', role: 'agent_hub', summary: transitionOf('Transport local'), tab: 'Vers les relais',
      fields: { proof_ref: `CLK-LOCAL-${RUN8}` }, tailMatch: 'transition', route: `POST ${SC}/:ref/transition`, ui: SCR });
    await ctx.close();
  });

  // ---------- Relais : attestation (import), remise import, circuit local ----------
  const RELAY_URL = '/admin/relais-live?view=execute';
  const parcelsOfRun = () => q(`SELECT p.reference, p.status::text AS status, o.reference AS order_ref FROM parcels p JOIN orders o ON o.id = p.order_id WHERE o.reference LIKE $1 AND p.cancelled_at IS NULL ORDER BY o.reference`, [`E2E-HUB-V1-${RUN8}-%`]);
  // Seuls l'expédition et la réception sont des actions par ligne. Le retrait exige le code client complet.
  const rowButton = (page, ref, label) => page.locator('tr', { hasText: ref }).getByRole('button', { name: label });

  test('Relais : attestation de reception de l\'expedition (import)', async ({ browser, baseURL }) => {
    const { ctx, page } = await login(browser, baseURL, 'relais');
    await openMarket(page, RELAY_URL);
    const card = page.locator(`[data-relay-shipment="${SHIP()}"]`);
    await card.waitFor({ timeout: 30000 }).catch(() => {});
    const counters = card.locator('[data-relay-received]');
    const n = await counters.count();
    const submit = card.locator('[data-workspace-action="relay-shipment-receive"]');
    const absent = (await card.count()) === 0 ? `expedition ${SHIP()} absente de l'ecran Relais` : (n === 0 ? 'aucune ligne attestable (expedition non recevable)' : null);
    if (!absent) {
      // V35 : un scan par article de la KOMBOX (codes lus en lecture seule sur la fixture du run).
      const codes = await q(`SELECT l.qr_value AS code FROM hub_scan_labels l JOIN hub_scan_label_box_scans bs ON bs.label_id = l.id JOIN international_shipment_hub_units h ON h.physical_unit_id = bs.box_unit_id JOIN international_shipments s ON s.id = h.shipment_id WHERE s.reference = $1 AND l.target_type = 'ARTICLE' ORDER BY l.unit_number`, [SHIP()]);
      const scan = card.locator('input[data-relay-scan]');
      for (const row of codes) { await scan.fill(row.code); await scan.press('Enter'); }
      await card.locator('input[data-relay-proof]').fill(`CLK-RELAIS-${RUN8}`);
    }
    await gesture(page, { key: 'relay:attest', role: 'agent_relais', route: `POST ${KM}/relay-shipments/${SHIP()}/receive`, ui: 'operations-workspace.js:1571 (Attester la reception)',
      match: (pp) => pp === `${KM}/relay-shipments/${SHIP()}/receive`, click: () => submit.click(), absent });
    await ctx.close();
  });

  const canonicalPickupCode = (which) => {
    // Émission par le writer canonique, sur la seule fixture possédée par ce run.
    // Jamais de hash/last4 lu pour fabriquer un code, ni secret dans l'artefact.
    const code = String(process.env[which === 'IMPORT'
      ? 'HUB_PICKUP_CODE_IMPORT' : 'HUB_PICKUP_CODE_LOCAL'] || '');
    expect(code, 'code client canonique de la fixture ' + which)
      .toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    return code;
  };
  const parcelStatus = async (ref) => {
    const rows = await q(
      'SELECT status::text AS status FROM parcels WHERE reference=$1 AND cancelled_at IS NULL',
      [ref]);
    expect(rows, 'colis unique ' + ref).toHaveLength(1);
    return rows[0].status;
  };
  const activatePickupQueue = async (page) => {
    const ws = page.locator('[data-workspace-mode="relay-execution"]');
    await expect(ws).toBeVisible({ timeout: 25000 });
    const jump = ws.locator('[data-relay-execution-jump="collect"]');
    await expect(jump).toBeVisible({ timeout: 20000 });
    await jump.click();
    await expect(ws).toHaveAttribute('data-relay-active-operation', 'collect');
    await expect(ws.locator('#relay-execution-collect')).toBeVisible();
    return ws;
  };

  test('Relais : remise client import par code complet, faux code et seconde remise refusés', async ({ browser, baseURL }) => {
    const parcels = await parcelsOfRun();
    const imp = parcels.find((x) => x.order_ref === 'E2E-HUB-V1-' + RUN8 + '-KOM-101');
    expect(imp, 'colis de la fixture import KOM-101').toBeTruthy();
    expect(await parcelStatus(imp.reference)).toBe('available');
    const code = canonicalPickupCode('IMPORT');
    const { ctx, page } = await login(browser, baseURL, 'relais');
    await openMarket(page, RELAY_URL);
    const ws = await activatePickupQueue(page);
    await expect(ws.locator('#relay-execution-collect tr').filter({ hasText: imp.reference })).toBeVisible({ timeout: 20000 });
    const input = ws.locator('[data-pickup-code-input]');
    const confirm = ws.locator('[data-pickup-code-confirm]');
    await expect(confirm).toBeVisible();
    // Mauvais code complet = refus 4xx, aucune mutation.
    const bad = (code[0] === 'A' ? 'B' : 'A') + code.slice(1);
    await input.fill(bad);
    const badResponse = page.waitForResponse(r =>
      r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/scans/collect');
    await confirm.click();
    const rejected = await badResponse;
    expect(rejected.status(), 'faux code rejeté').toBeGreaterThanOrEqual(400);
    expect(rejected.status(), 'rejet métier, non 5xx').toBeLessThan(500);
    expect(await parcelStatus(imp.reference), 'faux code : aucun retrait').toBe('available');
    evidence.pickup_checks = evidence.pickup_checks || [];
    evidence.pickup_checks.push({ key: 'relay:bad-full-code', expected: 'HTTP 4xx, colis available',
      http: rejected.status(), verdict: 'PASS' });

    const row = await gesture(page, {
      key: 'relay:collect', role: 'agent_relais', route: 'POST /api/scans/collect',
      ui: 'operations-workspace.js:renderPickupCodeSection (Vérifier et remettre)',
      match: p => p === '/api/scans/collect',
      click: async () => { await input.fill(code); await confirm.click(); },
    });
    expect(row.verdict, 'remise par code sur le guichet canonique').toBe('CLICK_PASS');
    expect(row.json?.parcel_reference, 'colis effectivement remis').toBe(imp.reference);
    expect(await parcelStatus(imp.reference)).toBe('collected');
    const remaining = await q(
      "SELECT count(*)::int AS n FROM parcels WHERE order_id=(SELECT id FROM orders WHERE reference=$1) AND status='available' AND cancelled_at IS NULL",
      [imp.order_ref]);
    expect(remaining[0].n).toBe(0);
    // Après la remise, le guichet peut disparaître. Rejeu HTTP authentifié ;
    // ce n'est pas un deuxième clic Chromium fictif.
    const duplicate = await page.request.post('/api/scans/collect', { data: { pickup_code: code } });
    expect(duplicate.status(), 'deuxième remise impossible').toBeGreaterThanOrEqual(400);
    expect(duplicate.status()).toBeLessThan(500);
    expect(await parcelStatus(imp.reference), 'seconde remise : état inchangé').toBe('collected');
    evidence.pickup_checks.push({ key: 'relay:double-collect', expected: 'HTTP 4xx, colis reste collected',
      http: duplicate.status(), verdict: 'PASS' });
    await ctx.close();
  });

  test('Circuit LOCAL_STOCK : attestation physique au relais puis retrait par code', async ({ browser, baseURL }) => {
    const localOrderRef = 'E2E-HUB-V1-' + RUN8 + '-LOCAL';
    const orders = await q('SELECT id, status::text AS status, payment_status::text AS payment_status FROM orders WHERE reference=$1',
      [localOrderRef]);
    expect(orders, 'commande locale unique de ce RUN8').toHaveLength(1);
    const order = orders[0];
    expect(order.payment_status).toBe('paid');
    const before = await q(
      'SELECT pi.id FROM parcel_items pi JOIN order_items oi ON oi.id=pi.order_item_id WHERE oi.order_id=$1',
      [order.id]);
    expect(before, 'aucun colis Hub ne doit préempter la réception locale').toHaveLength(0);

    const { ctx, page } = await login(browser, baseURL, 'relais');
    await openMarket(page, RELAY_URL);
    const ws = page.locator('[data-workspace-mode="relay-execution"]');
    await expect(ws).toBeVisible({ timeout: 25000 });
    const jump = ws.locator('[data-relay-execution-jump="receive"]');
    await expect(jump).toBeVisible({ timeout: 20000 });
    await jump.click();
    await expect(ws).toHaveAttribute('data-relay-active-operation', 'receive');
    const lane = ws.locator('[data-relay-direct-local-receipts]');
    const card = lane.locator('[data-relay-local-order="' + localOrderRef + '"]');
    await expect(card, 'commande visible dans la file des réceptions directes').toBeVisible({ timeout: 20000 });
    await card.locator('[data-local-physical-proof]').check();
    await card.locator('[data-local-receipt-note]').fill('RECEPTION-PHYSIQUE-LOCALE-' + RUN8);

    const receipt = await gesture(page, {
      key: 'local:direct-receipt', role: 'agent_relais',
      route: 'POST /api/orders/:id/local-relay-receipt',
      ui: 'operations-workspace.js:renderDirectLocalReceiptSection (Attester la réception)',
      match: pp => pp === '/api/orders/' + order.id + '/local-relay-receipt',
      click: () => card.locator('[data-workspace-action="local-relay-receipt"]').click(),
    });
    expect(receipt.verdict, 'preuve physique locale par le bon relais').toBe('CLICK_PASS');
    expect(receipt.json?.status).toBe('available');
    expect(receipt.json?.parcel_reference).toBeTruthy();
    const ref = receipt.json.parcel_reference;
    expect(await parcelStatus(ref)).toBe('available');

    const physical = await q(
      "SELECT p.reference, p.shipped_at, p.in_transit_at, p.shipment_id, "+
      "pi.quantity, pi.qty_shipped, pi.qty_received, pi.qty_collected "+
      "FROM parcels p JOIN parcel_items pi ON pi.parcel_id=p.id "+
      "JOIN order_items oi ON oi.id=pi.order_item_id WHERE oi.order_id=$1 AND p.cancelled_at IS NULL",
      [order.id]);
    expect(physical).toHaveLength(1);
    expect(physical[0].reference).toBe(ref);
    expect(physical[0].shipped_at).toBeNull();
    expect(physical[0].in_transit_at).toBeNull();
    expect(physical[0].shipment_id).toBeNull();
    expect(Number(physical[0].qty_shipped), 'aucun expédié fictif').toBe(0);
    expect(Number(physical[0].qty_received), 'réception physique complète').toBe(Number(physical[0].quantity));
    expect(Number(physical[0].qty_collected)).toBe(0);
    const proof = await q("SELECT id FROM scans WHERE order_id=$1 AND parcel_id=(SELECT id FROM parcels WHERE reference=$2) AND step='relais_received'",
      [order.id, ref]);
    expect(proof, 'attestation de réception persistée').toHaveLength(1);
    await ctx.close();

    const { ctx: collectCtx, page: collectPage } = await login(browser, baseURL, 'relais');
    await openMarket(collectPage, RELAY_URL);
    const collectWs = await activatePickupQueue(collectPage);
    await expect(collectWs.locator('#relay-execution-collect tr').filter({ hasText: ref })).toBeVisible({ timeout: 20000 });
    const code = canonicalPickupCode('LOCAL');
    const result = await gesture(collectPage, {
      key: 'local:collect', role: 'agent_relais', route: 'POST /api/scans/collect',
      ui: 'operations-workspace.js:renderPickupCodeSection (Vérifier et remettre)',
      match: pp => pp === '/api/scans/collect',
      click: async () => {
        await collectWs.locator('[data-pickup-code-input]').fill(code);
        await collectWs.locator('[data-pickup-code-confirm]').click();
      },
    });
    expect(result.verdict, 'remise locale canonique par code complet').toBe('CLICK_PASS');
    expect(result.json?.parcel_reference).toBe(ref);
    expect(await parcelStatus(ref)).toBe('collected');
    const after = await q(
      'SELECT pi.quantity,pi.qty_collected,pi.qty_received,pi.qty_shipped FROM parcel_items pi JOIN parcels p ON p.id=pi.parcel_id WHERE p.reference=$1',
      [ref]);
    expect(after).toHaveLength(1);
    expect(Number(after[0].qty_collected)).toBe(Number(after[0].quantity));
    expect(Number(after[0].qty_received)).toBe(Number(after[0].quantity));
    expect(Number(after[0].qty_shipped)).toBe(0);
    await collectCtx.close();
  });
});
