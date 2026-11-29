'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '../../public/dashboards/canonical/css/komerce-visual-canon-v1.css'), 'utf8');

test('tokens de marque : plus de or/ivoire/champagne, bordures neutres visibles', () => {
  expect(css).toContain('--kmc-brand-gold: #3B82F6;');
  expect(css).toContain('--kmc-brand-ivory: #F8FAFC;');
  expect(css).toContain('--kmc-brand-line: #D5DCE6;');
  expect(css).not.toMatch(/#C9A227|#E7D7A3|#FFF9F0|#E8DFD1/i);
});

test('hero : dégradé blanc/bleu pâle, sans crème', () => {
  expect(css).not.toContain('rgba(255,249,240');
  expect(css).not.toContain('rgba(231,215,163');
});

test('komerce-visual-canon-v1.css : plancher typographique (aucun texte sous 10 px)', () => {
  expect(require('../helpers/fontFloor').tinyFonts('komerce-visual-canon-v1.css')).toEqual([]);
});

test('shared text and choice controls use base tokens, without styling native selection or file controls', () => {
  const rule=css.match(/\/\* Controls: common field material[\s\S]*?\n\}/)[0];
  expect(rule).toContain('body.kmc-shell-v4 textarea');
  expect(rule).toContain('input:where([type=text]');
  expect(rule).not.toMatch(/body\.kmc-shell-v4 input,/);
  expect(rule).not.toMatch(/\[type=(checkbox|radio|file|range)\]/);
  expect(rule).toContain('border-radius: var(--kmc-radius-sm);');
  expect(rule).toContain('border-color: var(--kmc-line-strong);');
});

test('hero visual delegates minimum height to layout and keeps compact padding', () => {
  expect(css).toContain('min-height: var(--kmc-layout-hero-h, 112px);');
  expect(css).toContain('padding: 12px 34% 12px 18px;');
});
