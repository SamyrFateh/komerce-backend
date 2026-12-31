'use strict';

/**
 * @test-kind e2e
 * @test-runner playwright
 * @test-requires postgres
 */

/**
 * Vérité des chiffres du nouveau back-office : fait PostgreSQL → écran réel, sur les Comores.
 * dashboard-truth.spec.js couvre les anciens écrans ; ici les écrans V43, repris tels quels par V44.
 * L'oracle SQL suit la définition métier et tolère des données déjà présentes : il recompte tout le pays.
 * Les pertes et paiements en retard sont créés en base puis passent par les vrais travaux planifiés.
 */
const { test, expect, request: pwRequest } = require('@playwright/test');
const db = require('../../db');
const signals = require('../../services/signal-service');
const escalation = require('../../services/incident-escalation');
const { PREFIX, rnd, target, login } = require('./support');

const MARKET = 'KM';
const q = async (sql, p) => (await db.query(sql, p)).rows;
const n = async (sql, p) => Number((await q(sql, p))[0].n);
const digits = text => Number(String(text).replace(/[^\d]/g, ''));
let page; let context; let market; let tag; let lost;

async function screen(path) {
  await page.goto(path);
  const select = page.locator('select#market');
  // Un seul pays confié sur une base neuve : l'écran affiche son nom au lieu du sélecteur. Ce doit être les Comores.
  const fixed = page.locator('main').getByText(/^\s*Comores\b/).first();
  await expect(select.or(fixed).first()).toBeVisible({ timeout: 20000 });
  if (!await select.count()) return;
  if (await select.inputValue({ timeout: 5000 }) !== MARKET) await select.selectOption(MARKET);
}
const body = () => page.locator('body').innerText();
// Le chiffre affiché juste sous un libellé ; relu jusqu'à ce que l'écran corresponde ou que le délai tombe.
async function shows(label, expected) {
  await expect.poll(async () => {
    const m = (await body()).match(new RegExp(`${label}\\s*\\n+\\s*(\\d[\\d\\s\u00a0\u202f]*)`));
    return m ? digits(m[1]) : null;
  }, { timeout: 20000, message: `${label} : écran ≠ base` }).toBe(expected);
}

test.describe.serial('Vérité du nouveau back-office — Comores', () => {
  test.beforeAll(async ({ browser }) => {
    const { base } = target();
    tag = rnd();
    [market] = await q('SELECT id FROM markets WHERE code = $1', [MARKET]);
    // Une base neuve n'a pas encore confié le pays : sans affectation active, la direction ne le voit pas dans ses sélecteurs.
    await q(`INSERT INTO market_operating_assignments(market_id,status) SELECT $1,'ACTIVE'
             WHERE NOT EXISTS (SELECT 1 FROM market_operating_assignments WHERE market_id = $1 AND status = 'ACTIVE')`, [market.id]);
    const [relais] = await q(`INSERT INTO relais(name,phone,address,market_id) VALUES ($1,'+2690000000','Adresse recette',$2) RETURNING id`, [`${PREFIX} Relais vérité ${tag}`, market.id]);
    const order = async (ref, total, status, pay, mode, age = '0 hours') => (await q(
      `INSERT INTO orders(reference,relais_id,total_kmf,payment_mode,market_id,status,payment_status,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,NOW()-$8::interval) RETURNING id`,
      [`${PREFIX}-${tag}-${ref}`, relais.id, total, mode, market.id, status, pay, age]))[0].id;
    await order('V1', 41000, 'confirmed', 'paid', 'stripe_eur');
    await order('V2', 27000, 'cancelled', 'paid', 'stripe_eur');
    await order('V3', 13000, 'pending', 'pending', 'cash_relais', '20 hours');
    lost = await order('V4', 19000, 'shipped', 'paid', 'stripe_eur');
    await q(`INSERT INTO incidents(order_id,incident_type,severity,client_impact,title,status,origin_domain,resolver_domain,resolution_class,due_at)
             VALUES ($1,'missing_item','high','partial_delivery',$2,'open','LOGISTICS','LOGISTICS','PHYSICAL_PROOF',NOW()-INTERVAL '1 hour')`, [lost, `${PREFIX} perte ${tag}`]);
    await signals.generateSignals(['customer_payment_attention']);
    await escalation.scanOverdueIncidents();
    context = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 1000 } });
    await login(context.request, 'admin@komerce.km', process.env.E2E_ADMIN_PASSWORD);
    page = await context.newPage();
  });
  test.afterAll(async () => { await context?.close(); await db.end?.(); });

  test('Commerce : ventes payées et commandes créées', async () => {
    const recent = `FROM orders WHERE market_id = $1 AND simulation_scope IS NULL AND created_at >= NOW() - INTERVAL '29 days'`;
    const paid = await n(`SELECT COALESCE(SUM(total_kmf),0) n ${recent} AND payment_status = 'paid' AND status NOT IN ('cancelled','refunded')`, [market.id]);
    const created = await n(`SELECT COUNT(*) n ${recent}`, [market.id]);
    expect(paid).toBeGreaterThanOrEqual(60000);
    await screen('/dashboards/v43/commerce/index.html');
    await shows('Ventes payées', paid);
    await shows('Commandes créées', created);
  });

  test('Alertes : paiement en retard et perte non réglée visibles dans le pays, avec leur âge', async () => {
    await screen('/dashboards/v43/action/index.html');
    const open = await n(`SELECT COUNT(*) n FROM signals WHERE market_id = $1 AND status IN ('open','acknowledged')`, [market.id]);
    await expect(page.locator('body')).toContainText(open === 0 ? 'Aucune alerte' : open === 1 ? '1 alerte' : `${open} alertes`, { timeout: 20000 });
    const late = page.locator('tr', { hasText: `${PREFIX}-${tag}-V3` });
    await expect(late).toContainText('Finance');
    await expect(late).toContainText('moins d’une heure');
    await expect(page.locator('tr', { hasText: `${PREFIX} perte ${tag}` })).toHaveCount(1);
    expect(await n(`SELECT COUNT(*) n FROM signals WHERE entity_type IN ('order','incident') AND market_id IS NULL AND status = 'open'`)).toBe(0);
  });

  test('Relais : les pertes du pays, et elles seules', async () => {
    const losses = await n(`SELECT COUNT(*) n FROM incidents i JOIN orders o ON o.id = i.order_id WHERE o.market_id = $1 AND o.simulation_scope IS NULL
      AND i.status IN ('open','investigating') AND o.status::text NOT IN ('cancelled','refunded','collected')
      -- Même règle que la file du relais : un incident sans impact client, ou sans relais, n'y figure pas.
      AND i.client_impact <> 'none' AND o.relais_id IS NOT NULL`, [market.id]);
    const answer = await (await context.request.get('/api/relay/incidents')).json();
    expect(answer.incidents.filter(i => i.market_code === MARKET)).toHaveLength(losses);
    expect(answer.incidents.some(i => i.order_id === lost)).toBe(true);
  });
});
