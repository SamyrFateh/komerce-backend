/**
 * @e2e   market-context-explicit.spec.js
 * @feature dashboard (MarketScope : lecture globale autorisée distincte des writers marché)
 * @brief Depuis Global : lecture consolidée si endpoint sûr, sans writer marché implicite ;
 *        ?market=XX non autorisé -> invite ; le choix explicite survit au rechargement ; shell = surface ;
 *        délégation mono-marché sélectionnée automatiquement. API simulée : aucun serveur, aucune base.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');

const CANONICAL = path.join(__dirname, '..', '..', 'public', 'dashboards', 'canonical');
const ORIGIN = 'http://komerce.test';
const MARKET_API = /\/api\/(?:admin\/workspaces\/[a-z-]+\/market\/|market-delegation\/markets\/|admin\/dashboard\/[a-z-]+\/market\/)([A-Z]{2})/;

const GLOBAL_CTX = { actor: { id: 'hq', role: 'admin' }, access: { mode: 'global', allowedMarkets: ['CG', 'CM', 'KM'], marketCurrencies: { CG: 'XAF', CM: 'XAF', KM: 'KMF' }, defaultMarket: null, capabilities: ['dashboard.global.read'] } };
const MONO_CTX = { actor: { id: 'op', role: 'market_operator' }, access: { mode: 'market', allowedMarkets: ['CM'], marketCurrencies: { CM: 'XAF' }, defaultMarket: 'CM', capabilities: [], delegatedCapabilities: {CM:['dashboard.market.read','operations.read','pricing.read','finance.read','logistics.read','catalog.read']} } };

// Charge utile minimale du Workspace Operations (même forme que hub-live-execution.spec.js) :
// permet de prouver la synchronisation de l'URL après un choix sur les surfaces Hub.
const OPS_WORKSPACE = {
  scope: { code: 'KM', name: 'Comores' },
  summary: { hub_to_order: 0, hub_unassigned: 0, hub_to_ship: 0, relay_cash_pending: 0, relay_to_receive: 0, relay_to_collect: 0, inventory_to_assign: 0 },
  queues: { hub: { to_order: [], to_ship: [] }, relay: { cash_pending: [], to_receive: [], to_collect: [] } },
  distribution: { unassigned: [] },
  inventory: { items: [], open_parcels: [] },
};
const OPS_SURFACES = new Set(['Hub live · Exécution']);
const GLOBAL_OVERVIEWS = new Set(['Expéditions & Douane', 'Comptabilité', 'Hub live · Exécution']);

const SHELL_SURFACES = [
  ['Prix & économie', '/admin/workspaces/pricing'],
  ['Expéditions & Douane', '/admin/workspaces/shipping-customs'],
  ['Comptabilité', '/admin/workspaces/accounting'],
  ['Hub live · Exécution', '/admin/hub-live?view=execute'],
];
const STANDALONE_SURFACES = [
  ['Autonomie marché', '/dashboards/canonical/market-autonomy.html'],
  ['Catalogue pays', '/dashboards/canonical/market-catalog.html'],
];

async function mount(page, ctx) {
  const marketCalls = [];
  Object.defineProperties(marketCalls,{economicReads:{value:[]},writes:{value:[]}});
  await page.route(`${ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (url.pathname.startsWith('/dashboards/canonical/')) {
      const file = path.join(CANONICAL, url.pathname.replace('/dashboards/canonical/', ''));
      return fs.existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: '' });
    }
    if (url.pathname.startsWith('/admin/')) return route.fulfill({ contentType: 'text/html', path: path.join(CANONICAL, 'index.html') });
    if (url.pathname === '/api/auth/me') return json({ id: ctx.actor.id, role: ctx.actor.role, email: 'x@komerce.test' });
    if (url.pathname === '/api/admin/dashboard/context') return json(ctx);
    if (url.pathname === '/api/admin/dashboard/operations' ||
        url.pathname === '/api/admin/dashboard/finance') return json({});
    if (url.pathname === '/api/hub/board') return json({
      scope: 'HUB_GLOBAL', markets: ['KM', 'CM', 'CG'], orders: [],
    });
    if (!['GET','HEAD','OPTIONS'].includes(route.request().method())) {
      marketCalls.writes.push(url.pathname);
      return json({error:'unexpected write'},403);
    }
    const eco = url.pathname.match(/^\/api\/admin\/workspaces\/pricing(?:\/market\/([A-Z]{2}))?\/cost-centers$/);
    if (eco) {
      marketCalls.economicReads.push(eco[1] || 'GROUP');
      if (eco[1]) marketCalls.push(url.pathname);
      return json({scope:eco[1]?'MARKET':'GROUP',marketCode:eco[1]||null,periodStart:url.searchParams.get('periodStart'),centers:[],families:[],posts:[],costCapabilities:{reference:false}});
    }
    if (MARKET_API.test(url.pathname)) {
      marketCalls.push(url.pathname);
      if (/\/api\/admin\/workspaces\/operations\/market\/[A-Z]{2}$/.test(url.pathname)) return json(OPS_WORKSPACE);
    }
    return route.fulfill({ status: 404, body: '{}', contentType: 'application/json' });
  });
  return marketCalls;
}

const go = (page, target, query = '') => {
  const [p, q] = target.split('?');
  const params = [q, query].filter(Boolean).join('&');
  return page.goto(`${ORIGIN}${p}${params ? `?${params}` : ''}`);
};

test.describe('L1 — surfaces à shell marché (5)', () => {
  for (const [label, target] of SHELL_SURFACES) {
    test(`${label} : Global -> vue autorisée si elle existe, jamais de writer implicite`, async ({ page }) => {
      const calls = await mount(page, GLOBAL_CTX);
      await go(page, target);
      await expect(page.locator('.kmc-admin-market-select')).toHaveValue('');
      if (label === 'Prix & économie') {
        await expect(page.getByRole('heading',{name:'Situation économique'})).toBeVisible();
        await expect(page.locator('[data-market-prompt]')).toHaveCount(0);
        await expect(page.locator('.kmc-admin-market-select option').first()).toContainText('EUR');
        expect(calls.economicReads).toContain('GROUP');
        expect(calls.writes).toEqual([]);
      } else if (GLOBAL_OVERVIEWS.has(label)) {
        await expect(page.locator('[data-market-global-overview]')).toBeVisible();
        await expect(page.locator('[data-market-prompt]')).toHaveCount(0);
        await expect(page.locator('.kmc-admin-market-select option').first())
          .toContainText('EUR');
      } else {
        await expect(page.locator('[data-market-prompt="prompt"]')).toBeVisible();
        await expect(page.locator('.kmc-admin-market-select option').first())
          .toHaveText('Choisir un marché…');
      }
      await page.waitForTimeout(400);
      expect([...calls]).toEqual([]);
    });

    test(`${label} : ?market=XX -> « non autorisé », aucun appel marché`, async ({ page }) => {
      const calls = await mount(page, GLOBAL_CTX);
      await go(page, target, 'market=XX');
      await expect(page.locator('[data-market-prompt="unauthorized"]')).toContainText('XX');
      await page.waitForTimeout(400);
      expect(calls).toEqual([]);
    });

    test(`${label} : choix explicite KM -> chargement KM uniquement, shell = surface`, async ({ page }) => {
      const calls = await mount(page, GLOBAL_CTX);
      await go(page, target);
      await page.locator('.kmc-admin-market-select').selectOption('KM');
      await expect(page.locator('.kmc-admin-market-select option:checked')).toContainText('KMF');
      await expect.poll(() => calls.length).toBeGreaterThan(0);
      expect(calls.every((c) => /\/KM(\/|$)/.test(c))).toBe(true);
      if (OPS_SURFACES.has(label)) {
        await expect.poll(() => new URL(page.url()).searchParams.get('market')).toBe('KM');
        await expect(page.locator('[data-market-prompt]')).toHaveCount(0);
        await expect(page.locator('.kmc-admin-market-select')).toHaveValue('KM');
        await page.reload();
        await expect(page.locator('.kmc-admin-market-select')).toHaveValue('KM');
      }
    });

    test(`${label} : ?market=KM explicite -> KM affiché, survit au rechargement`, async ({ page }) => {
      const calls = await mount(page, GLOBAL_CTX);
      await go(page, target, 'market=KM');
      await expect(page.locator('[data-market-prompt]')).toHaveCount(0);
      await expect(page.locator('[data-market-global-overview]')).toHaveCount(0);
      await expect(page.locator('.kmc-admin-market-select')).toHaveValue('KM');
      await page.reload();
      await expect(page.locator('.kmc-admin-market-select')).toHaveValue('KM');
      await expect.poll(() => calls.length).toBeGreaterThan(0);
      expect(calls.every((c) => /\/KM(\/|$)/.test(c))).toBe(true);
    });

    test(`${label} : délégation mono-marché -> sélection automatique CM`, async ({ page }) => {
      const calls = await mount(page, MONO_CTX);
      await go(page, target);
      await expect(page.locator('[data-market-prompt]')).toHaveCount(0);
      const fixed = page.locator('.kmc-admin-topbar .kmc-admin-market-fixed');
      await expect(fixed).toBeVisible();
      await expect(fixed).toHaveAttribute('data-fixed-market', 'CM');
      await expect(fixed).toContainText('XAF');
      await expect(page.locator('.kmc-admin-market-select')).toHaveCount(0);
      await expect(page.locator('.kmc-market-context-select')).toHaveCount(0);
      await expect(page.locator('#canonical-admin-topbar')).toHaveCount(1);
      await expect.poll(() => calls.length).toBeGreaterThan(0);
      expect(calls.every((c) => /\/CM(\/|$)/.test(c))).toBe(true);
    });
  }
});

test('Pricing : groupe → KM → groupe utilise le même V13, sans écriture ni repli implicite', async ({page}) => {
  const calls=await mount(page,GLOBAL_CTX);
  await go(page,'/admin/workspaces/pricing');
  await expect(page.getByRole('heading',{name:'Situation économique'})).toBeVisible();
  await expect.poll(()=>calls.economicReads.at(-1)).toBe('GROUP');
  const select=page.locator('.kmc-admin-market-select');
  await select.selectOption('KM');
  await expect.poll(()=>calls.economicReads.at(-1)).toBe('KM');
  await expect(page.getByRole('heading',{name:'Situation économique'})).toBeVisible();
  await select.selectOption('');
  await expect.poll(()=>calls.economicReads.at(-1)).toBe('GROUP');
  await expect(page.getByRole('heading',{name:'Situation économique'})).toBeVisible();
  expect(calls.writes).toEqual([]);
});
test('Pricing : opérateur mono-marché ne charge jamais le groupe',async ({page})=>{
  const calls=await mount(page,MONO_CTX);
  await go(page,'/admin/workspaces/pricing');
  await expect(page.getByRole('heading',{name:'Situation économique'})).toBeVisible();
  expect(calls.economicReads).toEqual(['CM']);
  expect(calls.writes).toEqual([]);
});

test('Autonomie marché : seul le sélecteur avec drapeau de la topbar reste visible après chargement', async ({ page }) => {
  await mount(page, GLOBAL_CTX);
  await page.route(`${ORIGIN}/api/admin/workspaces/pricing/market/KM**`, route => {
    const url = new URL(route.request().url());
    const payload = url.pathname.endsWith('/commercial-prices')
      ? { market: { currency: 'KMF' }, products: [] }
      : {
          scope: { market_code: 'KM', market_name: 'Comores', market_currency: 'KMF' },
          access: { role: 'global_admin', read_only: false },
          capabilities: { local_price_drafts: true, local_price_buyer_activation: true },
        };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) });
  });
  await go(page, '/dashboards/canonical/market-autonomy.html', 'market=KM');
  await expect(page.locator('.kmc-admin-topbar .kmc-admin-market-select')).toBeVisible();
  await expect(page.locator('.kmc-admin-topbar .kmc-admin-market-select')).toHaveValue('KM');
  await expect(page.locator('.kmc-admin-topbar .kmc-admin-market-flag')).toBeVisible();
  await expect(page.locator('#markets-decision-country-overview [data-dashboard-role="hero"]')).toBeVisible();
  await expect(page.locator('#market-autonomy-root .kmc-workspace-header')).toHaveCount(0);
  await expect(page.locator('#market-autonomy-root .kmc-autonomy-selector')).toHaveCount(0);
  await expect(page.locator('#market-autonomy-root .kmc-autonomy-hero-controls .kmc-workspace-nav')).toBeVisible();
});

test.describe('L1 — pages autonomes (Autonomie marché, Catalogue pays)', () => {
  for (const [label, target] of STANDALONE_SURFACES) {
    test(`${label} : Global -> invite + sélecteur du shell vide, aucun appel marché`, async ({ page }) => {
      const calls = await mount(page, GLOBAL_CTX);
      await go(page, target);
      await expect(page.locator('[data-market-prompt="prompt"]')).toBeVisible();
      await expect(page.locator('.kmc-admin-market-select')).toHaveValue('');
      await page.waitForTimeout(400);
      expect(calls).toEqual([]);
    });

    test(`${label} : ?market=XX -> « non autorisé », aucun appel marché`, async ({ page }) => {
      const calls = await mount(page, GLOBAL_CTX);
      await go(page, target, 'market=XX');
      await expect(page.locator('[data-market-prompt="unauthorized"]')).toContainText('XX');
      await page.waitForTimeout(400);
      expect(calls).toEqual([]);
    });

    test(`${label} : choix KM -> URL ?market=KM, appels KM uniquement, survit au rechargement`, async ({ page }) => {
      const calls = await mount(page, GLOBAL_CTX);
      await go(page, target);
      await page.locator('.kmc-admin-market-select').selectOption('KM');
      await expect.poll(() => new URL(page.url()).searchParams.get('market')).toBe('KM');
      await expect.poll(() => calls.length).toBeGreaterThan(0);
      await page.reload();
      await expect(page.locator('[data-market-prompt]')).toHaveCount(0);
      expect(calls.every((c) => /\/KM(\/|$)/.test(c))).toBe(true);
    });

    test(`${label} : délégation mono-marché -> CM automatique`, async ({ page }) => {
      const calls = await mount(page, MONO_CTX);
      await go(page, target);
      await expect(page.locator('[data-market-prompt]')).toHaveCount(0);
      const fixed = page.locator('.kmc-admin-topbar .kmc-admin-market-fixed');
      await expect(fixed).toBeVisible();
      await expect(fixed).toHaveAttribute('data-fixed-market', 'CM');
      await expect(fixed).toContainText('XAF');
      await expect(page.locator('.kmc-admin-market-select')).toHaveCount(0);
      await expect.poll(() => calls.length).toBeGreaterThan(0);
      expect(calls.every((c) => /\/CM(\/|$)/.test(c))).toBe(true);
    });
  }
});
