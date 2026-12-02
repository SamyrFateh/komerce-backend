/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Démarrage de Prix & économie (eco-boot.js) et de Finance (finance-boot.js) V43 : refus = message neutre sans donnée ni écouteur, échec de lecture = « Lecture impossible »,
 * succès = rendu depuis l'adaptateur ; seuls des GET same-origin sont émis.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/', f), 'utf8');
const el = () => ({ innerHTML: '', addEventListener: jest.fn(), setAttribute() {} });

async function boot(file, { adapterKey, adapter, viewsKey, views, ids }) {
  const nodes = Object.fromEntries(ids.map(i => [i, el()]));
  const main = el();
  const document = { querySelector: () => main, getElementById: id => nodes[id] || main, addEventListener: jest.fn() };
  const parent = { postMessage: jest.fn() };
  const window = { [adapterKey]: adapter, [viewsKey]: views, parent };
  const fetch = jest.fn(async () => ({ ok: true, json: async () => ({}) }));
  new Function('window', 'document', 'fetch', 'console', 'location', read(file))(window, document, fetch, { error() {} }, { origin: 'http://x' });
  await new Promise(r => setImmediate(r));
  return { main, nodes, parent, document, fetch, views };
}
const ecoCfg = (load, views = { render: jest.fn() }) => ({ adapterKey: 'V43EcoAdapter', adapter: { load, loadBilling: async () => ({}) }, viewsKey: 'V43EcoViews', views, ids: ['scope', 'period'] });
const finCfg = (load, views = { render: jest.fn() }) => ({ adapterKey: 'V43FinanceAdapter', adapter: { load, loadTab: async s => s }, viewsKey: 'V43FinanceViews', views, ids: [] });

describe.each([['eco/eco-boot.js', ecoCfg, 'Prix & économie non disponible'], ['finance/finance-boot.js', finCfg, 'Finance non disponible']])('%s', (file, cfg, deniedText) => {
  test('accès refusé : message neutre, aucun rendu ni écouteur', async () => {
    const views = { render: jest.fn() };
    const r = await boot(file, cfg(async () => ({ denied: true, periods: [] }), views));
    expect(r.main.innerHTML).toContain('data-v43-denied'); expect(r.main.innerHTML).toContain(deniedText);
    expect(views.render).not.toHaveBeenCalled(); expect(r.document.addEventListener).not.toHaveBeenCalled(); expect(r.parent.postMessage).not.toHaveBeenCalled();
  });
  test('403 du serveur : même refus ; autre échec : « Lecture impossible », aucune valeur', async () => {
    const forbidden = await boot(file, cfg(async () => { const e = new Error('403'); e.status = 403; throw e; }));
    expect(forbidden.main.innerHTML).toContain('data-v43-denied');
    const down = await boot(file, cfg(async () => { throw new Error('503'); }));
    expect(down.main.innerHTML).toContain('Lecture impossible'); expect(down.main.innerHTML).not.toContain('data-v43-denied');
  });
  test('succès : rendu depuis l\'état de l\'adaptateur, prêt signalé au shell same-origin', async () => {
    const views = { render: jest.fn() };
    const r = await boot(file, cfg(async () => ({ denied: false, scope: 'GROUP', market: 'KM', period: '2026-11-01', periods: ['2026-11-01'] }), views));
    expect(views.render).toHaveBeenCalled(); expect(r.parent.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: expect.stringMatching(/^km-v43-/) }), 'http://x');
  });
  test('GET same-origin uniquement, aucun stockage navigateur', () => {
    const t = read(file);
    expect(t).toMatch(/credentials: 'same-origin'/); expect(t).not.toMatch(/method:|localStorage|sessionStorage|indexedDB/);
  });
});
