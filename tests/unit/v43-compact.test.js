/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '../..', file), 'utf8');

test('la feuille générée conserve la portée Relais et Expéditions', () => {
  const css = read('public/dashboards/v43/v43-compact.css');
  expect(css).toBe(read('scripts/v43-front/compact.css'));
  expect(css).toContain('.relay-role .dispatch-grid');
  expect(css).toContain('.relay-role .relay-tab-scanner-hidden { display: none; }');
  expect(css).toContain('.shipping-action-form .field');
});
