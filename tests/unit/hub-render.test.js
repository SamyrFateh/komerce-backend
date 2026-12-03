/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Rendu du Hub V43 (hub-render.js, hub.css, index.html) : V43HubRender exposé, aucun mécanisme de prototype, ordre de chargement.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const HUB = path.join(ROOT, 'public', 'dashboards', 'v43', 'hub');
describe('rendu du Hub V43', () => {
  afterEach(() => { delete global.window; });
  test('rendu : V43HubRender exposé, aucun mécanisme de prototype (stockage local, acteur, reset, seed)', () => {
    global.window = {};
    require('../../public/dashboards/v43/hub/hub-render.js');
    expect(typeof global.window.V43HubRender).toBe('function');
    const bad = /localStorage|sessionStorage|resetPanel|#actor|roleContext|seed\(|simAction|Profil simulé|launchDemoRole|komerce-hub-[a-z0-9-]*-local|komerce-mock-context|komerce-mock-ready/;
    for (const f of ['hub-render.js', 'hub.css', 'index.html']) expect(fs.readFileSync(path.join(HUB, f), 'utf8')).not.toMatch(bad);
  });
  test('la page Hub charge les jetons partagés puis la feuille du module, et l\'adaptateur V42 avant celui de V43', () => {
    const html = fs.readFileSync(path.join(HUB, 'index.html'), 'utf8');
    expect(html.indexOf('v43-tokens.css')).toBeLessThan(html.indexOf('hub/hub.css'));
    expect(html.indexOf('hub/v42-adapter.js')).toBeLessThan(html.indexOf('hub/hub-adapter.js'));
    expect(html).not.toContain('/dashboards/v42/');
  });
});

test('le rendu généré reprend les décisions serveur jusque dans le suivi d’une PO confirmée', () => {
  const served = fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/hub/hub-render.js'), 'utf8');
  expect(served).toContain('return window.V43HubViews.purchaseActions(INIT._hub,p.id)');
  expect(served).toContain("v14PurchaseFocus=a==='v14-purchase'?id:null");
  expect(served).toContain("window.V43HubGestures.run(a,id,b");
});
