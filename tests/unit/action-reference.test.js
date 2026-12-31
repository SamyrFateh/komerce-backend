/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const fs = require('node:fs');
const vm = require('node:vm');
const code = fs.readFileSync(require.resolve('../../public/dashboards/v43/action/action-reference'), 'utf8');

test('les onglets suivent le tri du lecteur, jamais la priorité seule', () => {
  const window = {};
  vm.runInNewContext(code, { window });
  const rows = [{ id:'KSG-1', priority:'Critique', status:'Ouvert' }, { id:'KSG-2', priority:'Information', status:'Ouvert' }];
  const view = window.V43ActionReference({ role:'admin', tab:'En retard', rows:() => rows, owner:o => o, post:() => '', count:(_, n) => n,
    inTab:(tab, row) => row.id === 'KSG-2' });
  expect(view.body()).toContain('KSG-2');
  expect(view.body()).not.toContain('KSG-1');
  expect(view.body()).not.toContain('Déléguées');
});
