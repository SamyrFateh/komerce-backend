/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Démarrage V43 (v43-boot.js) : session refusée = « Accès refusé », lecture en échec = « Lecture impossible » sans donnée, succès = rendu.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/v43-boot.js'), 'utf8');

async function boot({ load, renderSpy }) {
  const main = { innerHTML: '' };
  global.document = { getElementById: () => main };
  global.window = { KomerceV43Data: { load }, V43Render: renderSpy };
  global.fetch = jest.fn();
  new Function('window', 'document', 'fetch', 'console', src)(global.window, global.document, global.fetch, { error() {} });
  await new Promise(r => setImmediate(r));
  return main.innerHTML;
}
afterEach(() => { delete global.document; delete global.window; delete global.fetch; });

test('accès refusé : message, aucun rendu', async () => {
  const render = jest.fn();
  expect(await boot({ load: async () => ({ denied: true }), renderSpy: render })).toContain('data-v43-denied');
  expect(render).not.toHaveBeenCalled();
});
test('lecture impossible : aucune donnée affichée', async () => {
  expect(await boot({ load: async () => { throw new Error('503'); }, renderSpy: jest.fn() })).toContain('data-v43-error');
});
test('session valide : rendu de la maquette avec l\'état serveur', async () => {
  const render = jest.fn();
  await boot({ load: async () => ({ denied: false, role: 'admin' }), renderSpy: render });
  expect(render).toHaveBeenCalledWith({ denied: false, role: 'admin' });
});
test('le jeton d\'erreur HTTP porte le statut (401/403 = refus côté données)', () => {
  expect(src).toMatch(/e\.status = r\.status/);
});
