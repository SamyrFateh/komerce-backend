/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('un responsable délégué lit les invendus par le registre borné par le serveur', async () => {
  const calls = [];
  const main = { addEventListener: jest.fn() };
  const window = { addEventListener: jest.fn(), V43StockView: jest.fn(() => ({ list: () => 'Invendus' })) };
  window.parent = window;
  const fetch = async url => {
    calls.push(url);
    return { ok: true, json: async () => url === '/api/unsold' ? [
      { product_name: 'Produit', status: 'available', channel: null },
    ] : {
      role: 'market_operator', destinations: ['stock'],
      markets: [{ market_code: 'KM', capabilities: ['operations.read'] }],
    } };
  };
  const code = fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/stock/stock-read.js'), 'utf8');
  await vm.runInNewContext(code, { window, document: { getElementById: () => main }, fetch, AbortController });
  expect(calls).toEqual(['/api/market-delegation/session/capabilities', '/api/unsold']);
  expect(window.V43StockView).toHaveBeenCalledWith(expect.objectContaining({ tab:'Invendus', rows:[['Produit','available',null]] }));
  expect(main.innerHTML).toBe('Invendus');
});
