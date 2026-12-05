/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V44 R0 displays only destinations granted by the session.
 */
'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../../public/dashboards/v44/bridge/r0.js'), 'utf8');

function node() {
  return {
    children: [],
    append(child) { this.children.push(child); },
    replaceChildren(...children) { this.children = children; },
    setAttribute: jest.fn(),
    addEventListener(type, handler) { this[type] = handler; },
  };
}

async function start(status, caps) {
  const dom = { main: node(), nav: node() };
  const removed = { remove: jest.fn() };
  const heading = node();
  const header = { querySelector: selector => selector === '.tag' ? heading : removed };
  let boot;
  const fetch = jest.fn().mockResolvedValue({ status, ok: status === 200, json: async () => caps });
  const location = { replace: jest.fn() };
  vm.runInNewContext(source, {
    document: {
      querySelector: () => header,
      getElementById: id => dom[id],
      createElement: node,
      addEventListener: (_type, handler) => { boot = handler; },
    },
    fetch,
    window: { location },
  });
  await boot();
  return { dom, removed, fetch, location };
}

test('removes simulated controls and keeps only server-authorized navigation', async () => {
  const { dom, removed, fetch } = await start(200, {
    role: 'support',
    destinations: ['orders', 'clients', 'docs'],
    contextual: ['purchase'],
  });
  expect(removed.remove).toHaveBeenCalledTimes(5);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][0]).toBe('/api/market-delegation/session/capabilities');
  expect(dom.nav.children[0].children.map(n => n.textContent)).toEqual(['Dossiers', 'Aide']);
  expect(dom.nav.children[1].children.map(n => n.textContent)).toEqual(['Commandes', 'Clients']);
  dom.nav.children[1].children[1].click();
  expect(dom.main.children[0].children[0].textContent).toBe('Clients');
  expect(dom.main.children[1].textContent).toBe('En cours de raccordement');
});

test('rejects unauthorized and unrecognized sessions without projecting destinations', async () => {
  const unauthenticated = await start(401);
  expect(unauthenticated.location.replace).toHaveBeenCalledWith('/login.html');
  for (const [status, caps] of [[403], [200, { destinations: ['unknown'] }]]) {
    const { dom } = await start(status, caps);
    expect(dom.nav.children).toEqual([]);
    expect(dom.main.children[1].textContent).toBe('Accès refusé.');
  }
});
