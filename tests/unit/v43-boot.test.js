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

async function boot({ load, renderSpy, pathname = '/admin/v43', fetchMock = jest.fn(), replace = jest.fn() }) {
  const main = { innerHTML: '' };
  global.document = { getElementById: () => main };
  global.window = { KomerceV43Data: { load }, V43Render: renderSpy, location: { pathname, replace } };
  global.fetch = fetchMock;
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

test('porte /admin : 401 avant login redirige une seule fois vers la connexion', async () => {
  const replace = jest.fn(), load = jest.fn(), renderSpy = jest.fn();
  await boot({ pathname: '/admin', replace, load, renderSpy, fetchMock: jest.fn(async () => ({ ok: false, status: 401 })) });
  expect(replace).toHaveBeenCalledTimes(1);
  expect(replace).toHaveBeenCalledWith('/login.html?next=%2Fadmin');
  expect(load).not.toHaveBeenCalled();
  expect(renderSpy).not.toHaveBeenCalled();
});
test.each([
  ['admin', 'pilot'], ['market_operator', 'hub'], ['agent_hub', 'hub'],
  ['agent_relais', 'relay'], ['agent_transitaire', 'shipping'],
])('porte /admin : %s utilise les seules destinations serveur', async (role, destination) => {
  const user = { role }, projected = { denied: false, role, destinations: [destination] };
  const fetchMock = jest.fn(async () => ({ ok: true, json: async () => user }));
  const load = jest.fn(async read => { expect(await read('/api/auth/me')).toBe(user); return projected; });
  const renderSpy = jest.fn(), replace = jest.fn();
  await boot({ pathname: '/admin', load, renderSpy, replace, fetchMock });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(renderSpy).toHaveBeenCalledWith(projected);
  expect(replace).not.toHaveBeenCalled();
});
test.each([
  ['finance', '/admin/workspaces/accounting'],
  ['sourcing', '/admin/import-runtime'],
  ['support', '/admin/pilotage'],
])('compatibilité provisoire : %s conserve son poste historique', async (role, url) => {
  const load = jest.fn(), renderSpy = jest.fn(), replace = jest.fn();
  await boot({ pathname: '/admin', load, renderSpy, replace, fetchMock: jest.fn(async () => ({ ok: true, json: async () => ({ role }) })) });
  expect(replace).toHaveBeenCalledWith(url);
  expect(load).not.toHaveBeenCalled();
  expect(renderSpy).not.toHaveBeenCalled();
});
test('porte /admin : absence de destination V43 refusée sans redirection en boucle', async () => {
  const replace = jest.fn(), renderSpy = jest.fn();
  expect(await boot({ pathname: '/admin', replace, renderSpy, load: async () => ({ denied: true }), fetchMock: jest.fn(async () => ({ ok: true, json: async () => ({ role: 'client' }) })) })).toContain('data-v43-denied');
  expect(replace).not.toHaveBeenCalled();
  expect(renderSpy).not.toHaveBeenCalled();
});
test('porte /admin : panne de lecture ne donne ni accès ni repli automatique', async () => {
  const replace = jest.fn(), renderSpy = jest.fn(), load = jest.fn();
  expect(await boot({ pathname: '/admin', replace, renderSpy, load, fetchMock: jest.fn(async () => ({ ok: false, status: 503 })) })).toContain('data-v43-error');
  expect(replace).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();
});
