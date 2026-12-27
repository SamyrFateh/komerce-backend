/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const fs = require('fs');
const path = require('path');

const tokens = fs.readFileSync(path.resolve(__dirname, '../../css/tokens.css'), 'utf8');

test('la charte du hero est définie une seule fois, pour tous les marchés', () => {
  for (const name of ['--hero-band', '--hero-accent', '--hero-stripe']) {
    expect(tokens.split(`${name}:`)).toHaveLength(2);
  }
  expect(tokens).not.toContain('data-market-code');
});

test('le liseré du hero est aux couleurs Komerce, pas d’un drapeau', () => {
  expect(tokens).toContain('--hero-stripe: linear-gradient(90deg, #15945b 0 66.67%, var(--orange) 66.67%);');
});
