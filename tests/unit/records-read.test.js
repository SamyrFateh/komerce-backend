/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const code = fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/records/records-read.js'), 'utf8');

test.each([
  ['orders', 'dashboard.market.read', '/api/admin/dashboard/orders/market/KM', 'priority_orders'],
  ['clients', 'client.read', '/api/admin/entities/clients/market/KM?page=1&search=', 'clients'],
])('la destination %s du délégué charge une liste de marché et respecte le refus inter-marchés', async (id, capability, endpoint, rowsKey) => {
  const origin = 'https://komerce.test';
  const parent = { postMessage: jest.fn() };
  const listeners = {};
  const main = { addEventListener: jest.fn(), querySelector: () => null };
  const caps = { role: 'market_operator', destinations: [id], markets: [
    { market_code: 'CG', capabilities: ['team.read'] },
    { market_code: 'KM', capabilities: [capability] },
  ] };
  const fetch = jest.fn(async url => ({ ok: true, json: async () => url.includes('/session/')
    ? caps : { scope: { mode: 'market', market: { code: 'KM' } }, [rowsKey]: [] } }));
  const document = { getElementById: () => main, body: { dataset: { destination: id } } };
  const V43RecordsView = () => ({ clientConfig: { tabs: [], cols: [] },
    panel: () => 'Liste', heading: () => '', searchToolbar: () => '', tabs: () => '' });
  const window = { parent, V43RecordsView, addEventListener: (name, fn) => { listeners[name] = fn; } };
  await vm.runInNewContext(code, { window, document, fetch, location: { origin }, AbortController, URLSearchParams, clearTimeout });
  const select = market => listeners.message({ origin, source: parent, data: { type: 'km-v43-records-market', market } });
  select('CG');
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/market-delegation/session/capabilities']);
  expect(main.innerHTML).toContain('Lecture indisponible');
  select('ALL');
  await new Promise(setImmediate);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/market-delegation/session/capabilities', endpoint]);
  expect(main.innerHTML).toContain('Liste');
});
