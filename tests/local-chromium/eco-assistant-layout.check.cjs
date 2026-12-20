'use strict';
// Controle local : disposition du mode assistant ECO (1440/390, on/off, zero debordement horizontal) sur page statique.
// Usage : node tests/local-chromium/eco-assistant-layout.check.cjs   (aucun serveur, aucune ecriture metier)
const path = require('path');
const { chromium } = require('playwright');
const C = path.resolve(__dirname, '../../public/dashboards/canonical');
const STEPS = Array.from({ length: 12 }, (_, i) => ({ id: 'ECO.' + String(i + 1).padStart(2, '0'), label: 'Etape ' + (i + 1), status: i < 2 ? 'DONE' : i === 2 ? 'TODO' : 'LATER', detail: 'detail', tab: i === 2 ? 'centers' : 'overview' }));
const MODEL = { scope: 'MARKET', marketCode: 'KM', periodStart: '2026-12-01', central: true, centers: [{ id: 'c1', code: 'PUR', label: 'Achats', is_active: true, budgetSummary: {}, commitmentSummary: {} }],
  families: [{ id: 'f1', center_id: 'c1', label: 'Marchandises' }], resources: [], posts: [{ id: 'p1', center_id: 'c1', family_id: 'f1', label: 'Poste', budget: null, commitments: [], acceptsStructureActual: true }] };
async function main() {
  const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const out = [];
  for (const w of [1440, 390]) for (const mode of ['on', 'off']) {
    const page = await b.newPage({ viewport: { width: w, height: 900 } });
    await page.addInitScript(m => { try { localStorage.setItem('kmc.eco.assistant', m); } catch (e) {} }, mode);
    await page.route('http://eco.local/', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id=r></div>' }));
    await page.goto('http://eco.local/');
    for (const f of ['tokens.css', 'pricing-economic-cockpit.css']) await page.addStyleTag({ path: path.join(C, 'css', f) });
    await page.addScriptTag({ path: path.join(C, 'js/pricing-economic-cockpit.js') });
    await page.evaluate(({ steps, model }) => {
      const K = window.KomercePricingEconomicCockpit;
      const calls = (window.__calls = []);
      const actions = { assist: true, assistState: { selected: null, paused: false, focusForm: false }, centerState: { centerId: null, familyId: null, postId: null },
        loadEcoJourney: async () => ({ steps, progress: { done: 2, total: 12 }, availability: {}, evidence: { posts: 1, budgeted_posts: 0 } }),
        recordEcoValidation: async b => { calls.push(b); }, configureReference: async () => {}, createPost: async () => {}, reviseBudget: async () => {} };
      document.getElementById('r').append(K.createV7V6Tabs(document, { ...model, costCapabilities: { reference: true, budget: true, commitment: true, actual: true } }, 'overview', null, actions));
    }, { steps: STEPS, model: MODEL });
    await page.waitForSelector('[data-eco-assist]');
    if (mode === 'on') await page.waitForSelector('[data-eco-step]', { state: 'attached', timeout: 5000 });
    else await page.waitForSelector('[data-eco-journey] .kmc-eco-pilot', { timeout: 5000 });
    const q = await page.locator('[data-eco-queue]').isVisible();
    const f = await page.locator('[data-eco-validation]').isVisible();
    const steps = await page.locator('[data-eco-step]').count();
    await page.locator('nav.kmc-v13-nav button', { hasText: 'Centres de coûts' }).click();
    await page.locator('[data-eco-action=center]').waitFor();
    await page.locator('[data-eco-action=budget]').isDisabled();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    out.push({ w, mode, queue: q, validation: f, steps, overflow });
    if ((mode === 'on') !== q || (mode === 'on') !== f || (mode === 'on' && steps !== 12) || overflow > 0) { console.error('ECHEC', JSON.stringify(out[out.length - 1])); process.exitCode = 1; }
    if (w === 1440 && mode === 'on') await page.screenshot({ path: '/tmp/eco-assist-1440.png' });
    if (w === 390 && mode === 'on') await page.screenshot({ path: '/tmp/eco-assist-390.png' });
    await page.close();
  }
  await b.close();
  console.log(JSON.stringify(out));
}
main().catch(e => { console.error(e); process.exit(1); });
