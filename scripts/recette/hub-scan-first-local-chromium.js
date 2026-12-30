#!/usr/bin/env node
/**
 * @komerce-arch-lite
 * @role          hub-scan-first-local-chromium
 * @domain        logistics
 * @layer         script
 * @owner         backend-core
 * @purpose       Recette Hub Scan First dans un vrai Chromium et un vrai PostgreSQL local jetable : douchette (clavier HID), trois écrans simultanés, deux postes, marchés KM, CM et CG. Preuve technique locale, jamais une certification staging.
 * @db-read       hub_scan_labels, hub_physical_unit_placements, hub_piece_results, purchase_orders
 * @db-write      jeu de données créé par les services canoniques, base jetable uniquement
 * @db-txn        services canoniques
 * @impact-areas  hub, test-only
 */
'use strict';
const fs = require('fs');
const { avecOnglets } = require('./hub-entrepot-onglets');
const path = require('path');
const assert = require('node:assert/strict');

const target = new URL(process.env.DATABASE_URL || 'postgres://absent/x');
if (!['127.0.0.1', 'localhost'].includes(target.hostname) || !/hub/.test(target.pathname) || process.env.RAILWAY_ENVIRONMENT_NAME) {
  console.error('BLOQUÉ : base locale jetable dont le nom contient « hub » exigée'); process.exit(30);
}
const PORT = Number(process.env.HUB_RECETTE_PORT || 3931);
if ([3917, 3918, 3919].includes(PORT)) { console.error('BLOQUÉ : port réservé aux instances existantes'); process.exit(31); }
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = path.resolve(process.env.HUB_RECETTE_OUT || 'test-results/hub-scan-first');
Object.assign(process.env, { PORT: String(PORT), FRONTEND_URL: BASE, NODE_ENV: 'test', KOMERCE_ENV: 'test', JWT_SECRET: process.env.JWT_SECRET || 'ci-test-secret-not-for-prod' });

// Prestataires jamais appelés ici : valeurs locales sans pouvoir, et le laboratoire refuse tout hôte externe.
for (const key of ['ADMIN_PASSWORD', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'QR_SECRET', 'AUTHKEY_API_KEY', 'PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'PAYPAL_WEBHOOK_ID', 'META_WA_APP_SECRET']) process.env[key] = process.env[key] || `recette-locale-${key.toLowerCase()}`;
require('../lab/external-mocks');

const { chromium } = require('playwright');
const db = require('../../db');
const { createUser } = require('../../tests/integration/test-harness/seed-helpers');
const { seedPurchaseOrder, openBox, labelsOf } = require('../../tests/helpers/hubScanFirstFixture');
const { getAuthCookieName } = require('../../utils/auth-cookie');

const steps = [];
const sql = async (text, params) => (await db.query(text, params)).rows;

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  require('../../bootstrap/crons').startOperationalCrons = () => {};
  const app = require('../../server');
  let up = false;
  for (let i = 0; i < 40 && !up; i++) { up = await fetch(`${BASE}/login.html`).then((r) => r.ok).catch(() => false); if (!up) await new Promise((r) => setTimeout(r, 250)); }
  if (!up) { await new Promise((r) => app.listen(PORT, '127.0.0.1', r)); }

  const admin = await createUser({ role: 'admin' }); const agents = [await createUser({ role: 'agent_hub' }), await createUser({ role: 'agent_hub' })];
  const browser = await chromium.launch({ executablePath: process.env.HUB_CHROMIUM || undefined, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const open = async (user, url, viewport) => {
    const context = await browser.newContext({ viewport, permissions: ['camera'] });
    await context.addCookies([{ name: getAuthCookieName(), value: user.token, url: BASE }]);
    await context.addInitScript(() => { window.__prints = 0; window.print = () => { window.__prints += 1; }; });
    const page = await context.newPage(); page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d|ERR_CONNECTION_RESET/.test(m.text())) errors.push(m.text()); });
    await page.goto(BASE + url); return page;
  };
  const say = (page) => page.evaluate(() => ({ instruction: instruction.textContent, detail: detail.textContent, feedback: feedback.textContent, signal: feedback.className, ok: statok.textContent, ex: statex.textContent, left: statleft.textContent }));
  // Douchette USB HID : des touches puis Entrée, sans jamais toucher la souris.
  const scan = async (page, code) => {
    const before = await page.evaluate(() => { feedback.textContent = '…'; return true; }); assert.ok(before);
    await page.keyboard.type(code); await page.keyboard.press('Enter');
    await page.waitForFunction(() => feedback.textContent !== '…'); return say(page);
  };
  const step = async (name, work) => { const t = Date.now(); await work(); steps.push({ name, ms: Date.now() - t, verdict: 'PASS' }); console.log('PASS', name); };
  const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });

  try {
    const boss = avecOnglets(await open(agents[1], '/admin/hub-entrepot', { width: 1280, height: 900 }));
    const wall = await open(agents[0], '/admin/hub-mural', { width: 1920, height: 1080 });
    const clients = (n) => [{ relay: 0, paidAt: '2026-12-01T08:00:00Z', items: [[0, n], [1, 1]] }, { relay: 1, rail: 'SEA_STANDARD', paidAt: '2026-12-02T08:00:00Z', items: [[0, 1], [1, 1]] }];
    const images = ['/images/placeholder-product.svg', '/images/placeholder-product.svg'];

    // Règle du 30/12 : l'écran Entrepôt est joué par un agent simple, sans délégation.
    await step('Agent : ouvrir deux postes depuis Entrepôt', async () => {
      const wanted = (await sql('SELECT COUNT(*)::int AS n FROM hub_scan_stations'))[0].n + 2;
      while ((await sql('SELECT COUNT(*)::int AS n FROM hub_scan_stations'))[0].n < wanted) { await boss.click('[data-do=station]'); await boss.waitForFunction(() => /ouvert$/.test(bossmsg.textContent)); await boss.evaluate(() => { bossmsg.textContent = ''; }); }
    });
    const codes = (await sql('SELECT code FROM hub_scan_stations ORDER BY code DESC LIMIT 2')).map((r) => r.code).reverse();
    const post = await open(agents[0], `/admin/hub-poste?poste=${encodeURIComponent(codes[0])}`, { width: 1280, height: 800 });
    const post2 = await open(agents[1], `/admin/hub-poste?poste=${encodeURIComponent(codes[1])}`, { width: 1280, height: 800 });
    await post.waitForFunction(() => instruction.textContent !== '');

    for (const marketCode of ['KM', 'CM', 'CG']) {
      const po = await seedPurchaseOrder({ marketCode, clients: clients(2), actor: admin, images });
      const air = await openBox({ po, actor: admin }); const sea = await openBox({ po, relay: 1, rail: 'SEA_STANDARD', actor: admin });
      // Client 1 : T-shirt, T-shirt, Polo ; client 2 : T-shirt, Polo.
      const rank = (l) => po.orders.findIndex((o) => o.id === l.order_id) * 10 + po.skus.findIndex((s) => s.id === l.product_sku_id);
      const all = (await labelsOf(po.poId)).sort((a, b) => rank(a) - rank(b));
      const boxFor = (l) => (l.order_id === po.orders[0].id ? air : sea);
      const count = async (id) => (await sql('SELECT COALESCE(SUM(quantity),0)::int AS n FROM hub_physical_unit_placements WHERE physical_unit_id=$1 AND removed_at IS NULL', [id]))[0].n;

      await step(`${marketCode} · colis ouvert, photo et variante affichées, destination neutre avant contrôle`, async () => {
        assert.equal((await scan(post, po.tag)).feedback, 'Colis ouvert');
        const s = await scan(post, all[0].qr_value);
        assert.equal(s.instruction, air.code); assert.equal(s.signal, 'warn');
        assert.ok(await post.locator('#product img').isVisible()); assert.match(await post.locator('#product').innerText(), /L · Bleu/);
        assert.notEqual(await post.locator('#instruction').evaluate((e) => getComputedStyle(e).color), 'rgb(22, 101, 52)');
        if (marketCode === 'KM') await shot(post, '1-poste-agent-controle');
      });
      await step(`${marketCode} · mauvaise destination et scan parasite : refus rouge, instruction conservée`, async () => {
        for (const bad of [sea.qr, all[1].qr_value, 'TERMINE']) { const s = await scan(post, bad); assert.equal(s.signal, 'bad'); assert.equal(s.instruction, air.code); }
        if (marketCode === 'KM') await shot(post, '2-poste-agent-refus');
      });
      await step(`${marketCode} · bonne destination : confirmation verte, placement réel en base`, async () => {
        const s = await scan(post, air.qr); assert.equal(s.signal, 'good'); assert.match(s.feedback, /^✓/); assert.equal(s.ok, '1'); assert.equal(await count(air.id), 1);
      });
      await step(`${marketCode} · scanné deux fois : signal orange distinct, bac jaune, aucune seconde réception`, async () => {
        const s = await scan(post, all[0].qr_value); assert.equal(s.feedback, 'Déjà compté · isoler'); assert.equal(s.signal, 'warn'); assert.equal(s.instruction, 'BAC JAUNE');
        await scan(post, 'BAC JAUNE'); assert.equal(await count(air.id), 1);
      });
      await step(`${marketCode} · défaut : caméra, PHOTO, bac rouge, fichier enregistré`, async () => {
        await scan(post, all[1].qr_value); const s = await scan(post, 'DEFAUT TACHE'); assert.equal(s.instruction, 'BAC ROUGE');
        await post.waitForFunction(() => !camera.hidden && camera.videoWidth > 0);
        if (marketCode === 'KM') await shot(post, '3-poste-agent-defaut-photo');
        await scan(post, 'PHOTO'); await post.waitForFunction(() => /Photo associée/.test(feedback.textContent));
        assert.equal((await scan(post, 'BAC ROUGE')).signal, 'good');
        const [d] = await sql("SELECT photo_url FROM hub_piece_results WHERE purchase_order_id=$1 AND kind='DEFECT'", [po.poId]);
        assert.equal((await fetch(BASE + d.photo_url)).status, 200);
      });
      await step(`${marketCode} · pièce sans étiquette : EAN, impression d’une seule étiquette, QR posé, dépôt`, async () => {
        const s = await scan(post, po.skus[1].ean); assert.match(s.instruction, /^Poser une étiquette Polo/);
        const prints = await post.evaluate(() => window.__prints); await scan(post, 'IMPRIMER'); await post.waitForFunction((n) => window.__prints === n + 1, prints);
        const alias = await post.locator('#ticket code').textContent(); if (marketCode === 'KM') await shot(post, '4-poste-agent-etiquette');
        const label = all.find((l) => l.short_alias === alias); assert.equal(label.order_id, po.orders[0].id);
        await scan(post, alias); assert.equal((await scan(post, boxFor(label).alias)).signal, 'good');
      });
      await step(`${marketCode} · coupure réseau pendant un dépôt : même clé renvoyée, un seul effet`, async () => {
        const label = all.find((l) => l.order_id === po.orders[1].id && l.product_sku_id === po.skus[0].id); await scan(post, label.qr_value);
        let cut = 0;
        await post.route('**/scan', async (route) => { cut += 1; if (cut === 1) { await route.fetch(); return route.abort('connectionreset'); } return route.continue(); }); // effet produit, réponse perdue
        await post.evaluate(() => { feedback.textContent = '…'; }); await post.keyboard.type(sea.qr); await post.keyboard.press('Enter');
        await post.waitForFunction(() => /Réseau coupé/.test(feedback.textContent)); await post.waitForFunction(() => feedback.className === 'good', null, { timeout: 8000 });
        await post.unroute('**/scan'); assert.equal(await count(sea.id), 1);
      });
      await step(`${marketCode} · interruption : page rechargée, pièce en main et instruction retrouvées`, async () => {
        const label = all.find((l) => l.order_id === po.orders[1].id && l.product_sku_id === po.skus[1].id);
        await scan(post, label.qr_value); await post.reload(); await post.waitForFunction((c) => instruction.textContent === c, sea.code);
        await scan(post, 'PLEIN'); const s = await scan(post, sea.qr); assert.equal(s.instruction, 'Prendre un carton vide');
        if (marketCode === 'KM') { await wall.waitForFunction(() => /en attente : ouvrir une KomBox KM/i.test(alerts.textContent)); await shot(wall, '5-mural-blocage'); }
        // Règle : scanner l'étiquette d'un carton vide l'ouvre et y dépose la pièce (KM, CM). Sans étiquette sous la main, le bouton en imprime une (CG).
        if (marketCode !== 'CG') {
          const blank = require('../../services/hub-opaque-labels').newBlankBoxLabel(); if (marketCode === 'KM') await shot(post, '5b-poste-carton-vide');
          const done = await scan(post, blank.qr_value); assert.equal(done.signal, 'good'); assert.match(done.feedback, new RegExp(blank.short_alias)); return;
        }
        const prints = await post.evaluate(() => window.__prints); assert.match(await post.locator('#open-box').innerText(), /^Aucun carton étiqueté \? Imprimer une étiquette · .*Maritime/);
        await post.click('#open-box');
        await post.waitForFunction((n) => window.__prints === n + 1, prints);
        const alias = await post.locator('#ticket code').textContent(); assert.equal((await say(post)).instruction, `KOMBOX ${alias}`); assert.equal(await post.locator('#open-box').isVisible(), false);
        assert.equal((await scan(post, alias)).signal, 'good');
      });
      await step(`${marketCode} · fin de colis : exceptions et reste exacts au poste, au mural et en base`, async () => {
        await scan(post, 'INCONNU'); await scan(post, 'BAC JAUNE'); const s = await say(post); assert.deepEqual([s.ok, s.ex, s.left], ['4', '3', '0']);
        assert.equal((await scan(post, 'TERMINE')).instruction, 'Colis terminé');
        const [r] = await sql('SELECT SUM(purchase_line_received_quantity(id))::int AS n FROM purchase_lines WHERE purchase_order_id=$1', [po.poId]); assert.equal(r.n, 4);
      });
    }

    await step('Concurrence : deux postes, deux écrans, la même étiquette au même instant', async () => {
      const po = await seedPurchaseOrder({ marketCode: 'KM', clients: [{ relay: 0, paidAt: '2026-12-01T08:00:00Z', items: [[0, 3]] }], actor: admin, images }); const box = await openBox({ po, actor: admin });
      const [l] = await labelsOf(po.poId); await scan(post, po.tag); assert.match((await scan(post2, po.tag)).feedback, /autre colis/); assert.equal((await scan(post2, po.tag)).feedback, 'Colis ouvert'); await scan(post, l.qr_value); await scan(post2, l.qr_value);
      const race = await Promise.all([scan(post, box.qr), scan(post2, box.qr)]); assert.deepEqual(race.map((r) => r.signal).sort(), ['good', 'warn']);
      const loser = race[0].signal === 'warn' ? post : post2; assert.equal((await say(loser)).instruction, 'BAC JAUNE'); await scan(loser, 'BAC JAUNE');
      await scan(post, 'TERMINE'); await scan(post2, 'TERMINE');
      assert.equal((await sql('SELECT SUM(purchase_line_received_quantity(id))::int AS n FROM purchase_lines WHERE purchase_order_id=$1', [po.poId]))[0].n, 1);
    });
    await step('Kanban géant : états réels sans clic, aucune référence de commande', async () => {
      await wall.waitForTimeout(3500); const text = await wall.locator('#wall').innerText(); assert.match(text, /BAC ROUGE/); assert.doesNotMatch(text, /[A-Z]{2}-[A-Z]{2}\d{2}-[A-Z][A-Z0-9]{4}00/);
      assert.equal(await wall.locator('#wall button, #wall a, #wall input').count(), 0);
      assert.ok(await wall.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 2), 'le mural tient sur un écran'); await shot(wall, '6-mural');
    });
    await step('Agent : exception décidée dans Entrepôt, remplacement réservé', async () => {
      await boss.reload(); await boss.waitForSelector('[data-choice=REPLACEMENT_EXPECTED]:not([disabled])'); await shot(boss, '7-responsable');
      const button = boss.locator('[data-choice=REPLACEMENT_EXPECTED]:not([disabled])').first(); const pieceId = await button.getAttribute('data-resolve');
      await button.click(); await boss.waitForFunction(() => /Motif/.test(bossmsg.textContent)); // motif obligatoire
      await boss.fill(`[data-reason="${pieceId}"]`, 'Fournisseur renvoie une pièce'); await boss.locator(`[data-resolve="${pieceId}"][data-choice=REPLACEMENT_EXPECTED]`).click();
      await boss.waitForFunction(() => /nouvelle identité/.test(bossmsg.textContent));
      await boss.locator('#boss').evaluate((e) => e.scrollIntoView()); await boss.screenshot({ path: path.join(OUT, '8-responsable-complet.png'), fullPage: true });
    });
    await step('Accès : un agent sans délégation ne change pas les réglages et n’achète pas', async () => {
      for (const [m, u] of [['PUT', 'settings'], ['GET', 'product-sheet/form']]) {
        const r = await fetch(`${BASE}/api/hub-station/${u}`, { method: m, headers: { Cookie: `${getAuthCookieName()}=${agents[0].token}`, Origin: BASE, 'Content-Type': 'application/json' }, body: m === 'GET' ? undefined : '{}' }); assert.equal(r.status, 403);
      }
      assert.equal((await fetch(`${BASE}/api/hub-station/wall`)).status, 401);
    });
    assert.deepEqual(errors, []);
  } catch (error) {
    steps.push({ name: 'ARRÊT', verdict: 'FAIL', error: String(error.stack || error).slice(0, 1500), errors }); process.exitCode = 1; console.error(error);
  }
  fs.writeFileSync(path.join(OUT, 'resultat.json'), JSON.stringify({ at: new Date().toISOString(), base: target.pathname.slice(1), steps }, null, 2));
  await browser.close();
  process.exit(process.exitCode || 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
