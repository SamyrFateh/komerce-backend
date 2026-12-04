/**
 * @e2e v43-shell.spec.js
 * @feature dashboard
 * @brief Candidat V43 R1 (/admin/v43, API simulée) : shell horizontal unique (6 domaines), navigation entre destinations avec retour de
 * contexte (marché, période, destination), Hub hébergé (iframe same-origin alimenté par l'adaptateur V42), rôle non habilité refusé,
 * destinations sans lecture raccordée = « Non projeté ». Lecture seule : toute écriture reçoit 405.
 */
'use strict';
const path = require('path');
const { test, expect } = require('@playwright/test');
const { seedToApi } = require('./pixel-v42/api-fixture');
const { workspace } = require('./pixel-v43/app-action');
const { operations } = require('./pixel-v43/app-ops');
const { capsResponse } = require('./v43-capabilities-fixture');
const baseSeed = require('./pixel-v42/fixtures/maquette-seed.json');

const V43 = path.join(__dirname, '..', '..', 'public', 'dashboards', 'v43');
const ORIGIN = 'http://komerce.test';
test.use({ viewport: { width: 1440, height: 900 } });

async function mount(page, { me, markets, relay, writes = [], assets = V43, pilotRead, entry = '/admin/v43', caps, reads = [] }) {
  const api = seedToApi(baseSeed);
  await page.route(ORIGIN + '/**', async route => {
    const u = new URL(route.request().url());
    if (route.request().method() !== 'GET') { writes.push(route.request().method() + ' ' + u.pathname); return route.fulfill({ status: 405, body: 'readonly' }); }
    if (u.pathname.startsWith('/api/')) reads.push(u.pathname);
    if (['/admin/workspaces/accounting', '/admin/import-runtime', '/admin/pilotage'].includes(u.pathname)) {
      return route.fulfill({ contentType: 'text/html', body: '<h1>Poste historique</h1>' });
    }
    if (u.pathname === '/admin' || u.pathname === '/admin/v43' || u.pathname.startsWith('/admin/v43/')) return route.fulfill({ contentType: 'text/html', path: path.join(assets, 'index.html') });
    if (u.pathname === '/images/Logo_Komerce_white.png' || u.pathname.startsWith('/dashboards/canonical/assets/flags/')) {
      return route.fulfill({ path: path.join(V43, '../..', u.pathname) });
    }
    if (u.pathname.startsWith('/dashboards/v43/')) return route.fulfill({ path: path.join(assets, u.pathname.slice('/dashboards/v43/'.length)) });
    if (u.pathname === '/api/auth/me') return route.fulfill({ json: { id: 'f761a3ed-0000-4000-8000-000000000001', role: me, full_name: 'Test Session' } });
    if (u.pathname === '/api/market-delegation/session/capabilities') { const c = capsResponse(me, { markets, relay, ...caps }); return route.fulfill({ status: c.status, json: c.json }); }
    if (pilotRead && u.pathname.startsWith('/api/admin/dashboard/unified/market/')) {
      return route.fulfill(pilotRead(u.searchParams.get('period')));
    }
    const action = /^\/api\/admin\/action-center\/market\/(CM|KM)$/.exec(u.pathname);
    if (action) return route.fulfill({ json: workspace(action[1], { name: action[1], rows: [] }, u.searchParams.get('status')) });
    const ops = /^\/api\/admin\/dashboard\/operations\/market\/(CM|KM)$/.exec(u.pathname);
    if (ops) return route.fulfill({ json: operations(ops[1], { rows: [] }) });
    if (u.pathname === '/api/admin/markets') return route.fulfill({ json: { markets: [{code:'KM',name:'Comores',currency:'KMF',lifecycle_status:'ACTIVE',assignment_status:'ACTIVE'},{code:'CM',name:'Cameroun',currency:'XAF',lifecycle_status:'ACTIVE',assignment_status:'ACTIVE'}] } });
    if (u.pathname.endsWith('/central/team-matrix')) return route.fulfill({json:{authority:'dashboard_global_access_grants',markets:[]}});
    if (u.pathname.endsWith('/control-plane')) return route.fulfill({json:{market:{code:'KM',business_timezone:'Indian/Comoro'},assignment:{status:'ACTIVE'},readiness:{ready_for_activation:true}}});
    if (u.pathname.endsWith('/team')) return route.fulfill({json:{market:{code:'KM'},members:[]}});
    if (u.pathname.endsWith('/network/relais')) return route.fulfill({json:{market:{code:'KM'},relais:[]}});
    if (u.pathname.endsWith('/network/relais-agents')) return route.fulfill({json:{agents:[]}});
    if (u.pathname === '/api/hub/board') return route.fulfill({ json: api.board });
    if (u.pathname === '/api/hub/dossier') return route.fulfill({ json: api.dossiers[u.searchParams.get('market')] });
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN + entry, { waitUntil: 'domcontentloaded' });
}
const domains = page => page.locator('#km-global-navigation .km-domains button');
const dests = page => page.locator('#nav .km-destinations button');

test('admin : shell horizontal unique, 6 domaines, session lue sur le serveur', async ({ page }) => {
  const writes = [];
  await mount(page, { me: 'admin', writes });
  await expect(domains(page)).toHaveText(['Pilotage', 'Opérations', 'Offre', 'Dossiers', 'Gestion', 'Administration']);
  await expect(page.locator('#session-label')).toContainText('Test Session');
  await expect(page.locator('#nav')).toHaveCount(1);
  await expect(page.locator('select#role, #actor, #resetPanel')).toHaveCount(0);
  await expect(page.locator('#market option')).toHaveText(['Tous les marchés autorisés', 'Marché CM', 'Marché KM']);
  // Pilotage (destination d'arrivée) est un module extrait : lectures absentes de l'API simulée -> « Non projeté » dans le cadre, jamais un zéro.
  await expect(page.frameLocator('iframe[title="Pilotage"]').locator('[data-projection="non-projete"]')).toBeVisible();
  expect(writes).toEqual([]);
});

const profileEntries = [
  { role: 'finance', fallback: '/admin/workspaces/accounting', title: 'Finance & comptabilité',
    caps: { financePosting: true, financeMarkets: ['KM'] }, domains: ['Opérations', 'Gestion', 'Aide'] },
  { role: 'sourcing', fallback: '/admin/import-runtime', title: 'Sourcing & import',
    caps: { sourcingWrite: true }, domains: ['Opérations', 'Offre', 'Aide'] },
];
for (const profile of profileEntries) {
  test(profile.role + ' : entrée historique et destinations V43 vérifiées séparément', async ({ page }) => {
    const reads = [], writes = [];
    await mount(page, { me: profile.role, entry: '/admin', markets: ['KM'], caps: profile.caps, reads, writes });
    await expect(page).toHaveURL(ORIGIN + profile.fallback);
    expect(reads).toEqual(['/api/auth/me']);

    await page.goto(ORIGIN + '/admin/v43', { waitUntil: 'domcontentloaded' });
    await expect(domains(page)).toHaveText(profile.domains);
    await expect(page.locator('iframe.integrated-frame[title=' + JSON.stringify(profile.title) + ']')).toBeVisible();
    expect(reads).toContain('/api/market-delegation/session/capabilities');
    expect(writes).toEqual([]);
  });
}

test('support : /admin ouvre le Hub en lecture seule et propose la documentation', async ({ page }) => {
  const reads = [], writes = [];
  await mount(page, { me: 'support', entry: '/admin', markets: ['KM'], reads, writes });
  await expect(page).toHaveURL(ORIGIN + '/admin');
  await expect(domains(page)).toHaveText(['Opérations', 'Aide']);
  const hub = page.frameLocator('iframe[title="Hub"]');
  await expect(hub.getByRole('heading', { name: 'Suivi des commandes au Hub' })).toBeVisible();
  expect(reads.filter(url => url.startsWith('/api/hub/'))).toEqual(['/api/hub/board']);
  await domains(page).filter({ hasText: 'Aide' }).click();
  await expect(dests(page)).toHaveText(['Documentation']);
  await expect(page.locator('iframe[title="Documentation"]')).toBeVisible();
  expect(writes).toEqual([]);
});

for (const [role, caps] of [
  ['finance', { financePosting: false, financeMarkets: [] }],
  ['sourcing', { sourcingWrite: false }],
]) {
  test(role + ' : aucun poste spécialisé sans autorité serveur', async ({ page }) => {
    await mount(page, { me: role, markets: ['KM'], caps });
    await expect(domains(page)).toHaveText(['Opérations', 'Aide']);
    await expect(page.locator('iframe.integrated-frame[title="Hub"]')).toBeVisible();
    await expect(page.locator('iframe[src$="/finance/index.html"], iframe[src$="/sourcing/index.html"]')).toHaveCount(0);
  });
}

test('navigation entre 3 destinations puis retour avec contexte conservé (marché, période, destination)', async ({ page }) => {
  await mount(page, { me: 'admin' });
  await page.selectOption('#market', 'KM');
  await page.frameLocator('iframe[title="Pilotage"]').locator('[data-compact="period"]').selectOption('90 jours');
  await domains(page).filter({ hasText: 'Gestion' }).click();
  await expect(dests(page)).toHaveText(['Prix & économie', 'Finance & comptabilité', 'Marchés & responsables']);
  await dests(page).filter({ hasText: 'Marchés & responsables' }).click();
  const marketFrame = page.frameLocator('iframe[title="Marchés & responsables"]');
  await expect(page.locator('#main')).toBeHidden();
  await expect(marketFrame.getByRole('heading',{name:'Gestion des marchés'})).toBeVisible();
  await expect(page.locator('#market')).toHaveValue('KM');
  await domains(page).filter({ hasText: 'Dossiers' }).click();
  await expect(page.locator('iframe[title="Commandes"]')).toBeVisible();
  const orders = page.frameLocator('iframe[title="Commandes"]');
  await orders.getByRole('button', { name: 'Retour à Marchés & responsables' }).click();
  await expect(page.locator('iframe[title="Marchés & responsables"]')).toBeVisible();
  await expect(marketFrame.getByRole('heading',{name:'Gestion des marchés'})).toBeVisible();
  await expect(page.locator('#main')).toBeHidden();
  await expect(page.locator('#market')).toHaveValue('KM');
  await expect(page.locator('#period')).toHaveValue('90 jours');
  await expect(dests(page).filter({ hasText: 'Marchés & responsables' })).toHaveAttribute('aria-current', 'page');
});

test('Prix & économie et Finance : modules hébergés en iframe same-origin, le shell masque sa zone principale', async ({ page }) => {
  await mount(page, { me: 'admin' });
  await domains(page).filter({ hasText: 'Gestion' }).click();
  await dests(page).filter({ hasText: 'Prix & économie' }).click();
  await expect(page.locator('iframe.integrated-frame[title="Prix & économie"]')).toHaveAttribute('src', '/dashboards/v43/eco/index.html');
  await expect(page.locator('#main')).toBeHidden();
  await domains(page).filter({ hasText: 'Gestion' }).click();
  await dests(page).filter({ hasText: 'Finance & comptabilité' }).click();
  await expect(page.locator('iframe.integrated-frame[title="Finance & comptabilité"]')).toHaveAttribute('src', '/dashboards/v43/finance/index.html');
  await expect(page.locator('iframe.integrated-frame[title="Prix & économie"]')).toBeHidden();
});

test('Hub : iframe same-origin, tableau PO rendu par l\'adaptateur V42 depuis l\'API simulée', async ({ page }) => {
  await mount(page, { me: 'admin' });
  await domains(page).filter({ hasText: 'Opérations' }).click();
  await dests(page).filter({ hasText: /^Hub$/ }).click();
  const frame = page.frameLocator('iframe[title="Hub"]');
  await expect(frame.locator('#app [data-do="open"]').first()).toBeVisible({ timeout: 10000 });
  await expect(page.locator('#main')).toBeHidden();
});

test('rôle non habilité (client) : accès refusé, aucune navigation', async ({ page }) => {
  await mount(page, { me: 'client' });
  await expect(page.locator('[data-v43-denied]')).toBeVisible();
  await expect(domains(page)).toHaveCount(0);
});

test('agent Hub : seulement les destinations autorisées par le serveur, sans marché affecté = « Aucun marché affecté »', async ({ page }) => {
  await mount(page, { me: 'agent_hub', markets: [] });
  await expect(domains(page)).toHaveText(['Opérations', 'Aide']);
  await expect(page.locator('#market-label')).toHaveText('Aucun marché affecté');
  await domains(page).filter({ hasText: /^Aide$/ }).click();
  await expect(dests(page)).toHaveText(['Documentation']);
});

test('bandeau compact, contrôle marché clavier et mesures des deux pilotes', async ({ page }, testInfo) => {
  const writes = [];
  await mount(page, { me: 'admin', writes });
  const logo = page.getByRole('img', { name: 'Komerce' });
  await expect(logo).toBeVisible();
  expect(await logo.evaluate(img => img.naturalWidth)).toBeGreaterThan(0);

  const previousAssets = process.env.V43_COMPACT_BASELINE;
  const previous = previousAssets ? await page.context().newPage() : null;
  if (previous) await mount(previous, { me: 'admin', assets: previousAssets });
  for (const [view, title] of [['Alertes & exceptions', 'Alertes & exceptions'], ['Supervision', 'Supervision des opérations']]) {
    await domains(page).filter({ hasText: 'Opérations' }).click();
    await dests(page).filter({ hasText: view }).first().click();
    const frame = page.frameLocator('iframe[title="' + title + '"]');
    if (previous) {
      await previous.locator('#nav .km-domains').getByRole('button', { name: 'Opérations' }).click();
      await dests(previous).filter({ hasText: view }).first().click();
    }
    const hero = frame.locator('.km-compact-hero');
    await expect(hero).toHaveCount(1);
    const trigger = hero.locator('.km-market-trigger').first();
    await expect(trigger.locator('img')).toHaveAttribute('src', /flags\/(CM|KM)\.svg$/);
    await trigger.focus();
    await trigger.press('ArrowDown');
    const options = frame.getByRole('listbox').getByRole('option');
    await expect(options).toHaveCount(2);
    await expect(options.locator('img')).toHaveCount(2);
    await frame.locator(':focus').press('ArrowDown');
    await expect(frame.locator(':focus')).toHaveAttribute('role', 'option');
    await frame.locator(':focus').press('Escape');
    await expect(trigger).toBeFocused();
    await trigger.press('Space');
    await options.filter({ hasText: 'Marché KM' }).press('Enter');
    await expect(hero.locator('select#market')).toHaveValue('KM');

    // 1024 × 576 is the CSS viewport at 125% zoom on a 1280 × 720 display.
    for (const [width, height] of [[1440, 900], [1920, 1080], [1280, 800], [1280, 720], [1024, 576]]) {
      await page.setViewportSize({ width, height });
      await expect(hero).toBeVisible();
      let rect;
      await expect.poll(async () => {
        rect = await frame.locator('main').evaluate(main => {
          const header = main.querySelector('.km-compact-hero');
          const content = header?.nextElementSibling;
          if (!content) return null;
          const offset = main.ownerDocument.defaultView.frameElement.getBoundingClientRect().top;
          return { y: offset + header.getBoundingClientRect().top,
            content: offset + content.getBoundingClientRect().top };
        });
        return rect;
      }).not.toBeNull();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      expect(await hero.evaluate(el => el.ownerDocument.documentElement.scrollWidth <= el.ownerDocument.documentElement.clientWidth)).toBe(true);
      const measured = { title, viewport: [width, height], hero: rect.y, firstContent: rect.content };
      if (width >= 1440) {
        expect(rect.y).toBe(92);
        expect(rect.content).toBeLessThanOrEqual(168);

      }
      if (process.env.V43_COMPACT_CAPTURES && height >= 800) {
        const name = title.replaceAll(' ', '-') + '-' + width;
        await page.screenshot({ path: testInfo.outputPath(name + '-apres.png') });
        if (previous) {
          await previous.setViewportSize({ width, height });
          const baseline = previous.frameLocator('iframe[title="' + title + '"]').locator('.heading + *').first();
          await expect(baseline).toBeVisible();
          measured.before = (await baseline.boundingBox()).y;
          await previous.screenshot({ path: testInfo.outputPath(name + '-avant.png') });
        }
      }
      console.log(JSON.stringify(measured));
    }
  }
  await previous?.close();
  expect(writes).toEqual([]);
});

test('Pilotage initial : une erreur de relecture restitue la période au shell', async ({ page }) => {
  await mount(page, { me: 'admin', pilotRead: period => period === '90'
    ? { status: 500 }
    : { json: { kpis_global: [{ key: 'alertes_critiques', value: 1 }] } } });
  const pilot = page.frameLocator('iframe[title="Pilotage"]');
  const filter = pilot.locator('[data-compact="period"]');
  await expect(page.locator('#period')).toBeHidden();
  await expect(pilot.getByText('Priorités immédiates')).toBeVisible();
  await expect(pilot.getByRole('button', { name: /^Retour à / })).toHaveCount(0);
  await filter.selectOption('90 jours');
  await expect(pilot.locator('[data-v43-denied]')).toBeVisible();
  await expect(filter).toHaveCount(0);
  await expect(page.locator('#period')).toBeVisible();
  await expect(page.locator('#period')).toHaveValue('90 jours');
});
