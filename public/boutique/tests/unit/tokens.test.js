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

test('le hero est blanc et son liseré neutre, dans tous les marchés', () => {
  expect(tokens).toContain('--hero-band: var(--page-bg);');
  expect(tokens).toContain('--hero-stripe: var(--border);');
});

test('boutique blanche, une seule couleur d’achat : la mangue lumineuse', () => {
  expect(tokens).toMatch(/--sand:\s*#FFFFFF;/);
  expect(tokens).toMatch(/--page-bg:\s*var\(--sand\);/);
  expect(tokens).toMatch(/--commerce-yellow:\s*#FFC91F;/);
  expect(tokens).not.toMatch(/253,\s*250,\s*245|200,\s*92,\s*45|#FDFAF5|#C85C2D/i);
});
