/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const fs = require('node:fs');
const vm = require('node:vm');
const code = fs.readFileSync(require.resolve('../../public/dashboards/v43/records/records-reference'), 'utf8');

test('les quatre onglets Commandes proviennent de la référence et restent navigables', () => {
  const window = {};
  vm.runInNewContext(code, { window });
  const view = window.V43RecordsView({id:'orders',tab:'Historique',esc:x=>x});
  expect(Array.from(view.orderTabs)).toEqual(['Toutes','Bloquées','Paiement en attente','Historique']);
  expect(view.tabs(view.orderTabs)).toContain('class="on" data-record-tab="Historique"');
});
