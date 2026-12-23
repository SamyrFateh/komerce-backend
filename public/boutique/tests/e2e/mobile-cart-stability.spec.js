/**
 * @test-kind e2e
 * @test-runner playwright
 * @test-requires webapp
 */
'use strict';
const { test, expect } = require('@playwright/test');
const { buildSimpleFixture, buildEnrichedFixture } = require('./helpers/geometry-fixtures');

test.use({ serviceWorkers: 'block' });
test.beforeEach(async ({ context, baseURL }, info) => {
  if (!['Mobile Chrome', 'Mobile Safari'].includes(info.project.name)) throw Error('Mobile only');
  if (new URL(baseURL).origin !== 'http://localhost:3000') throw Error('Local only');
  await context.route('**/*', route => {
    const u = new URL(route.request().url());
    return u.origin === 'http://localhost:3000' ? route.continue() : route.abort();
  });
});
async function boot(page, { rail = false, variants = false, failure = false, delay = 0 } = {}) {
  const detail = variants ? buildEnrichedFixture() : buildSimpleFixture();
  const p = { id: detail.product.id, name: detail.product.name, price_kmf: detail.pricing.price_kmf,
    description: detail.product.description || '', images: (detail.media || []).map(m => m.url),
    image_url: detail.media?.[0]?.url || '', category: detail.product.category || 'sport',
    is_available: true, purchasable: true, stock: 100, inventory_model: detail.inventory_model,
    has_variants: variants };
  await page.route('http://localhost:3000/api/**', async route => {
    const u = new URL(route.request().url());
    let body = [];
    if (u.pathname === '/api/products') body = [p];
    else if (u.pathname === '/api/products/' + encodeURIComponent(p.id) + '/detail') {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      if (failure) return route.fulfill({ status: 503, json: {} });
      body = detail;
    } else if (u.pathname === '/api/boutique/suggestions') {
      body = { suggestions: [], cards: rail ? [{ kind: 'product', title: p.name,
        cta_action_ref: String(p.id), price: p.price_kmf, image_ref: p.image_url }] : [] };
    }
    await route.fulfill({ status: 200, json: body });
  });
  page.on('pageerror', e => console.log('[JS ERROR]', e.message));
  page.on('console', m => { if (['error','warning'].includes(m.type())) console.log('[CONSOLE]', m.text()); });
  page.on('requestfailed', r => console.log('[HTTP FAILED]', r.url(), r.failure()));
  page.on('response', r => { if (r.status() >= 400 || r.url().includes('/api/')) console.log('[HTTP]', r.status(), r.url()); });
  await page.route('**/boutique/js/market-registry.js', route => route.fulfill({status:200,contentType:'application/javascript',body:'window.KomerceMarketRegistry = '+JSON.stringify([{code:'KM',name:'Comores',currency:'KMF',minor_unit:0,storefront_texts:{}},{code:'CM',name:'Cameroun',currency:'XAF',minor_unit:0,storefront_texts:{}}])+';'}));
  await page.goto('/boutique/index.html');
  await page.waitForFunction(async id => { const {state}=await import('/boutique/js/b-store.js'); return state.products.some(p => String(p.id) === id); }, String(p.id));
  const card = rail ? page.locator('.k-discovery-canonical-card[data-discovery-kind="product"]').first()
    : page.locator('#k-grid .k-card:not(.k-discovery-canonical-card)').first();
  await expect(card).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    window.__mobileModalEvents = 0;
    window._kbus.on('modal:open', () => window.__mobileModalEvents++);
  });
  return card;
}
async function tap(page, locator) {
  await expect(locator).toBeVisible();
  const b = await locator.boundingBox();
  if (!b) throw Error('Missing touch target');
  const x = b.x + b.width / 2, y = b.y + b.height / 2;
  expect(await locator.evaluate((el, pt) => el.contains(document.elementFromPoint(pt.x, pt.y)), { x, y })).toBe(true);
  await page.touchscreen.tap(x, y);
}
async function noModal(page) {
  expect(await page.evaluate(() => ({ open: !!window._kstate.modalOpen, events: window.__mobileModalEvents }))).toEqual({ open: false, events: 0 });
}
for (const rail of [false, true]) {
  test(`${rail ? 'Discovery' : 'Catalogue'} - 20 tactile additions and stable stepper`, async ({ page }) => {
    const card = await boot(page, { rail });
    await tap(page, card.locator('.k-card-add-trigger'));
    const qty = card.locator('output.k-add-qty');
    await expect(qty).toHaveText('1');
    const plus = card.locator('.k-add-plus-ic');
    await plus.evaluate(el => { window.__originalPlus = el; window.__originalCard = el.closest('.k-card'); });
    const scroll = () => page.evaluate(() => [window.scrollY, document.querySelector('#k-page-scroll')?.scrollTop || 0]);
    const initial = await scroll();
    for (let i = 2; i <= 20; i++) {
      await tap(page, plus);
      await expect(qty).toHaveText(String(i));
      expect(await plus.evaluate(el => el === window.__originalPlus && el.closest('.k-card') === window.__originalCard)).toBe(true);
      await noModal(page);
      expect(await scroll()).toEqual(initial);
    }
    expect(await page.evaluate(() => window._kstate.cart.reduce((n, l) => n + l.qty, 0))).toBe(20);
    await tap(page, card.locator('.k-add-minus'));
    await expect(qty).toHaveText('19');
    await noModal(page);
    await tap(page, card.locator('.k-card-img-wrap'));
    await expect.poll(() => page.evaluate(() => window._kstate.modalOpen)).toBe(true);
  });
}
test('Detail 503 never opens a product modal', async ({ page }) => {
  const card = await boot(page, { failure: true });
  const response = page.waitForResponse(r => r.url().includes('/detail') && r.status() === 503);
  await tap(page, card.locator('.k-card-add-trigger'));
  await response;
  await page.waitForTimeout(500);
  await noModal(page);
  expect(await page.evaluate(() => window._kstate.cart.length)).toBe(0);
});
test('Multiple variants still require a choice', async ({ page }) => {
  const card = await boot(page, { variants: true });
  await tap(page, card.locator('.k-card-add-trigger'));
  await expect.poll(() => page.evaluate(() => window._kstate.modalOpen)).toBe(true);
  expect(await page.evaluate(() => window._kstate.cart.length)).toBe(0);
});
test('Rapid initial taps during detail latency - no lost intent', async ({ page }) => {
  const card = await boot(page, { delay: 1200 });
  const trigger = card.locator('.k-card-add-trigger');
  for (let i = 0; i < 3; i++) await tap(page, trigger);
  await expect(card.locator('output.k-add-qty')).toHaveText('3');
  await noModal(page);
});