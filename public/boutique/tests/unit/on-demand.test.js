/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.resolve(__dirname, '../../css/on-demand.css'), 'utf8');

test('le conseiller garde la même couleur dans tous les marchés', () => {
  expect(css).not.toContain('hero-market');
  expect(css).toMatch(/\.k-od-fab\{background:var\(--white\);color:var\(--text\)/);
  expect(css).toMatch(/\.k-od-primary\{background:var\(--cta-green\)/);
});
