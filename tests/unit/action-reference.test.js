/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const fs = require('node:fs');
const vm = require('node:vm');
const code = fs.readFileSync(require.resolve('../../public/dashboards/v43/action/action-reference'), 'utf8');

test.each(['Déléguées', 'En retard'])('%s ne réutilise pas la file active', tab => {
  const window = {};
  vm.runInNewContext(code, { window });
  const rows = jest.fn();
  const view = window.V43ActionReference({ role:'admin', tab, rows });
  expect(view.body()).toContain('Non disponible');
  expect(rows).not.toHaveBeenCalled();
});
