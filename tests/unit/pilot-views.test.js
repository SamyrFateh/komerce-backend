/** @test-kind unit  @test-runner jest  @test-requires none */
const fs = require('fs');
const path = require('path');

test('vue pilotage : total des commandes payées bloquées par marché, jamais remplacé par zéro', () => {
  const view = fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/pilot/pilot-views.js'), 'utf8');
  expect(view).toContain("esc(s.blocked??'Non disponible')");
  expect(view).toContain("'Payées bloquées'");
});
