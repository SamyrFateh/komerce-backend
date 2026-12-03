/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const adapter = require('../../scripts/v43-front/catalog/catalog-adapter');

test('un délégué ne peut lire le catalogue que sur un marché avec catalog.read', async () => {
  const caps = { role: 'market_operator', destinations: ['catalog'], markets: [
    { market_code: 'KM', capabilities: ['catalog.read'] },
    { market_code: 'CG', capabilities: ['operations.read'] },
  ] };
  const fetchJson = jest.fn().mockResolvedValue(caps);
  expect(adapter.scopes(caps)).toEqual(['KM']);
  await expect(adapter.loadMarket(fetchJson, 'CG')).resolves.toEqual({ denied: true });
  expect(fetchJson.mock.calls).toEqual([['/api/market-delegation/session/capabilities']]);
});
