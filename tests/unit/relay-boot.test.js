/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Démarrage du Comptoir Relais V43 (relay-boot.js) : refus (rôle, relais non affecté, 401/403) = « Poste non disponible » sans donnée ; lecture en échec = « Lecture impossible » ; succès = rendu.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/relay/relay-boot.js'), 'utf8');

async function boot({ load, render = jest.fn() }) {
  const app = { innerHTML: '' }, post = jest.fn();
  const win = { V43RelayAdapter: { load }, V43HubRender: render, parent: { postMessage: post } };
  new Function('window', 'document', 'fetch', 'console', 'location', src)(win, { getElementById: () => app }, jest.fn(), { error() {} }, { origin: 'http://x' });
  await new Promise(r => setImmediate(r));
  return { html: app.innerHTML, render, post };
}
test('refus : message neutre, aucun rendu', async () => {
  const r = await boot({ load: async () => ({ denied: true }) });
  expect(r.html).toContain('Poste non disponible'); expect(r.render).not.toHaveBeenCalled();
});
test('401/403 serveur : refus, aucun rendu', async () => {
  const r = await boot({ load: async () => { const e = new Error('403'); e.status = 403; throw e; } });
  expect(r.html).toContain('Poste non disponible'); expect(r.render).not.toHaveBeenCalled();
});
test('lecture impossible : aucune donnée affichée', async () => {
  const r = await boot({ load: async () => { throw new Error('503'); } });
  expect(r.html).toContain('Lecture impossible'); expect(r.render).not.toHaveBeenCalled();
});
test('succès : rendu avec l\'état serveur, lecture seule (GET uniquement)', async () => {
  const r = await boot({ load: async () => ({ actor: 'relay' }) });
  expect(r.render).toHaveBeenCalledWith({ actor: 'relay' });
  expect(src).not.toMatch(/method:\s*['"](POST|PUT|PATCH|DELETE)/);
});
