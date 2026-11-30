'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const { paleYellowFills } = require('../helpers/noYellowFill');

test('base.css : aucun fond jaune/crème pâle (fond blanc)', () => {
  expect(paleYellowFills('base.css')).toEqual([]);
});

test('base.css : plancher typographique (aucun texte sous 10 px)', () => {
  expect(require('../helpers/fontFloor').tinyFonts('base.css')).toEqual([]);
});

const fs = require('fs');
const path = require('path');
test('shared filter toolbar fields stay compact without limiting business grid fields', () => {
  const css=fs.readFileSync(path.join(__dirname,'../../public/dashboards/canonical/css/base.css'),'utf8');
  expect(css).toMatch(/\.kmc-filter-bar > \.kmc-filter-field\s*\{[^}]*max-width: 320px;[^}]*flex: 0 1 220px;/);
  expect(css).toMatch(/\.kmc-filter-field\s*\{[^}]*min-width: 0;/);
  expect(css).toMatch(/\.kmc-filter-control\s*\{[^}]*min-height: 34px;[^}]*padding: 7px 9px;/);
  expect(css).not.toMatch(/\.kmc-filter-field\s*\{[^}]*flex: 1 1 170px;/);
});
