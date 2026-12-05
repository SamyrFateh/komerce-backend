/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const { others } = require('../../scripts/v43-front/shipping-views');

test('aucun panneau secondaire vide en l’absence de dossier ou de gestes', () => {
  expect(others({role:'market_operator', transit:null, customs:null})).toBe('');
});

test('la consultation douane reste dans un panneau fermé et échappe ses données', () => {
  const html = others({role:'market_operator', customs:{candidates:0, shipments:[{ref:'<D1>'}]}});
  expect(html).toMatch(/^<details class="panel" data-shipping-actions>/);
  expect(html).toContain('&lt;D1&gt;');
});
