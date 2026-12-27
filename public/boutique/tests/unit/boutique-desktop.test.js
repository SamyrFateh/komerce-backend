/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const fs = require('fs');
const path = require('path');

const desktop = fs.readFileSync(path.resolve(__dirname, '../../css/boutique-desktop.css'), 'utf8');

test('le halo tactile des cartes appartient à products.css, pas au seul desktop', () => {
  expect(desktop).not.toMatch(/\.k-card, \.k-card \* \{/);
  expect(desktop).toContain('tap-highlight des cartes → products.css');
});
