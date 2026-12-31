'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const fs = require('fs');
const path = require('path');

test.each(['products.css', 'critical-home.css'])('%s : sur mobile le rayon n’est pas répété sous le rail', (file) => {
  const css = fs.readFileSync(path.join(__dirname, '../../css', file), 'utf8');
  expect(css).toMatch(/@media \(max-width: 899px\) \{\s*\.k-grid-cat-pager > \.k-cat-section > \.k-sec-header \{ display: none; \}/);
  expect(css).toMatch(/orientation: portrait\)[\s\S]*max-height: max\(92px, calc\(\(100svh - 377px/);
});
