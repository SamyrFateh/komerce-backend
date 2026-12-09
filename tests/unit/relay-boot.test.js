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

async function boot({ load, render = jest.fn(), lookup = jest.fn(), lookupOut = () => 'RESULT', embedded = false, tab = null, ship = null }) {
  const app = { innerHTML: '', querySelector: () => (tab ? { dataset: { id: tab }, closest: () => null } : null) }, other = { innerHTML: '' }, post = jest.fn(), out = { innerHTML: '' }, listeners = [];
  const win = { V43RelayAdapter: { load, lookup }, V43RelayViews: { lookupOut, other: () => 'OTHER' }, V43HubRender: render, parent: { postMessage: post } };
  const doc = { currentScript: { dataset: { v44Embedded: String(embedded) } }, getElementById: id => (id === 'v43LookupOut' ? out : id === 'v43LookupShip' && ship ? ship : id === 'app' ? app : id === 'other-actions' ? other : { value: 'KB' }), addEventListener: (t, f, c) => listeners.push({ t, f, c }) };
  new Function('window', 'document', 'fetch', 'console', 'location', 'MutationObserver', src)(win, doc, jest.fn(), { error() {} }, { origin: 'http://x' }, class { observe() {} });
  await new Promise(r => setImmediate(r));
  return { html: app.innerHTML, other, render, post, out, listeners, lookup };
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

test('consultation de scan : capturée avant le moteur, lecture seule, résultat affiché ; refus d\'adaptateur = message', async () => {
  const r = await boot({ load: async () => ({ actor: 'relay', _relay: {} }), lookup: jest.fn(async () => ({ kind: 'box' })) });
  const l = r.listeners.find(x => x.t === 'click'); expect(l.c).toBe(true);
  const ev = { target: { closest: () => ({}) }, stopImmediatePropagation: jest.fn(), preventDefault: jest.fn() };
  await l.f(ev);
  expect(ev.stopImmediatePropagation).toHaveBeenCalled(); expect(r.lookup).toHaveBeenCalledWith(expect.any(Function), {}, 'KB', { market: 'KB', code: 'KB', shipment: 'KB' });
  expect(r.out.innerHTML).toBe('RESULT');
  const other = { target: { closest: () => null }, stopImmediatePropagation: jest.fn(), preventDefault: jest.fn() };
  await l.f(other); expect(other.stopImmediatePropagation).not.toHaveBeenCalled();
});

test('le poste embarqué rend le comptoir sans notification de disponibilité V43', async () => {
  const r = await boot({ load: async () => ({ actor: 'relay' }), embedded: true });
  expect(r.render).toHaveBeenCalledWith({ actor: 'relay' });
  expect(r.post).not.toHaveBeenCalled();
  expect(src).toContain("link.href = '/admin#cash'");
});

test('« Autres actions » sur l\'onglet caisse : seulement avec execution.cash.confirm détenue (responsable de marché)', async () => {
  const withCash = await boot({ load: async () => ({ actor: 'relay', _relay: { exec: { receive: [], cash: ['KM'] } }, relayTab: 'cash' }), tab: 'cash', embedded: true });
  expect(withCash.other.innerHTML).toBe('OTHER');
  const without = await boot({ load: async () => ({ actor: 'relay', _relay: { exec: { receive: ['KM'], cash: [] } }, relayTab: 'cash' }), tab: 'cash', embedded: true });
  expect(without.other.innerHTML).toBe('');
  const agent = await boot({ load: async () => ({ actor: 'relay', _relay: { canScan: true }, relayTab: 'cash' }), tab: 'cash', embedded: true });
  expect(agent.other.innerHTML).toBe('');
});

test('session de retrait : le relais envoyé doit venir de la liste lue du marché (garde dans relay-boot)', () => {
  expect(src).toContain("state._relay?.relays?.[mk] && !state._relay.relays[mk].rows?.some(r => r.id === f.relais_id)");
  expect(src).toContain('Relais absent de la lecture de ce marché.');
});

test('consultation d\'un sac : expédition hors liste ou d\'un autre marché refusée avant toute lecture ; choix valide transmis', async () => {
  const ev = () => ({ target: { closest: () => ({}) }, stopImmediatePropagation: jest.fn(), preventDefault: jest.fn() });
  const bad = await boot({ load: async () => ({ actor: 'relay', _relay: {} }), ship: { value: 'EXP-X', options: [{ value: 'EXP-1', disabled: false, dataset: { market: 'KB' } }] } });
  await bad.listeners.find(x => x.t === 'click').f(ev());
  expect(bad.lookup).not.toHaveBeenCalled(); expect(bad.out.textContent).toBe('Choisissez une expédition dans la liste.');
  const other = await boot({ load: async () => ({ actor: 'relay', _relay: {} }), ship: { value: 'EXP-1', options: [{ value: 'EXP-1', disabled: false, dataset: { market: 'CM' } }] } });
  await other.listeners.find(x => x.t === 'click').f(ev());
  expect(other.lookup).not.toHaveBeenCalled();
  const ok = await boot({ load: async () => ({ actor: 'relay', _relay: {} }), lookup: jest.fn(async () => ({ kind: 'bag' })), ship: { value: 'EXP-1', options: [{ value: 'EXP-1', disabled: false, dataset: { market: 'KB' } }] } });
  await ok.listeners.find(x => x.t === 'click').f(ev());
  expect(ok.lookup).toHaveBeenCalledWith(expect.any(Function), {}, 'KB', { market: 'KB', code: 'KB', shipment: 'EXP-1' });
});
