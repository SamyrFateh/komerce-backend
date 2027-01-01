/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Mettre en vente : une étape refusée garde ce qui est fait et dit où reprendre.
 */
'use strict';
const { run, summary } = require('../../public/dashboards/v44/bridge/sell-now.js');
const money = (n, c) => n + ' ' + c;
const input = { ref: 'K1', productId: 'p1', name: 'Kazaka', category: 'mode', subcategory: 'robe', relais: 'r1', prices: [{ market: 'CG', name: 'Congo', currency: 'XAF', amount: 9000 }] };
function world(answers = {}) {
  const calls = [], answer = async (url, body) => { calls.push([url, body]); const key = Object.keys(answers).find(k => url.endsWith(k)), v = answers[key]; if (v instanceof Error) throw v; return v || {}; };
  return { calls, tools: { call: answer, send: answer, key: 'k', reviewUrl: '/r', localBase: '/l', priceBase: '/p/', verdict: () => ({ text: 'À perte.' }) } };
}
test('achat local : valider, compter les seules pièces présentes, fixer puis activer le prix', async () => {
  const { calls, tools } = world({ '/p1': { offers: [{ id: 'a', quantity_available: 2 }, { id: 'b', quantity_available: 0 }] }, 'price-preview': { can_proceed: true } });
  const out = await run(tools, input);
  expect(calls.map(c => c[0])).toEqual(['/r/K1', '/r/K1/validate', '/l/p1', '/l/p1/receive', '/p/CG/products/K1/local-price/price-preview', '/p/CG/products/K1/local-price', '/p/CG/products/K1/local-price/activate']);
  expect(calls[3][1]).toEqual({ relais_id: 'r1', pieces: [{ offer_id: 'a', quantity: 2 }] });
  expect(summary('Kazaka', out, money)).toBe('Kazaka est en vente : Congo (9000 XAF).');
});
test('validation refusée : aucun stock, aucun prix', async () => {
  const { calls, tools } = world({ '/validate': Error('Nom refusé.') }), out = await run(tools, input);
  expect([calls.length, out.stage, out.sold]).toEqual([2, 'validate', []]);
  expect(summary('Kazaka', out, money)).toContain('pas encore en vente : Nom refusé.');
});
test('prix à perte : jamais activé', async () => {
  const { calls, tools } = world({ 'price-preview': { can_proceed: false } }), out = await run({ ...tools, localBase: null }, input);
  expect(calls.some(c => c[0].endsWith('/activate'))).toBe(false);
  expect(summary('Kazaka', out, money)).toBe('Kazaka est validé, mais pas encore en vente. Reste à fixer le prix. Congo : À perte.');
});
