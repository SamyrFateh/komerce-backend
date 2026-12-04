/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V43 R1 : v43-tokens.css est exactement le bloc « komerce-design-tokens » de la référence gelée, seul porteur des variables --km-*,
 * chargé avant la feuille v43.css (ordre de cascade).
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const V43 = path.join(__dirname, '..', '..', 'public', 'dashboards', 'v43');
const read = f => fs.readFileSync(path.join(V43, f), 'utf8');

describe('v43-tokens.css', () => {
  test('feuille de tokens séparée : :root avec variables --km-*, aucune règle de composant', () => {
    const css = read('v43-tokens.css');
    expect(css).toMatch(/^:root\{/); expect(css).toContain('--km-color-brand');
    expect(css).not.toMatch(/(^|\})\s*(body|header|#nav|\.panel)\s*\{/);
  });
  test('ordre de cascade dans la page : tokens, puis v43.css', () => {
    const html = read('index.html');
    expect(html.indexOf('v43-tokens.css')).toBeGreaterThan(-1);
    expect(html.indexOf('v43-tokens.css')).toBeLessThan(html.indexOf('v43.css'));
  });
  test('v43.css consomme les tokens sans les redéfinir', () => {
    expect(read('v43.css')).toContain('var(--km-color-');
    expect(read('v43.css')).not.toMatch(/:root\{\s*--km-color-accent:/);
  });
});
