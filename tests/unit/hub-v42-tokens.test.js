'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Jeu unique de tokens V42 : préfixe canonique, déclaré une fois sous les racines Hub/Relais/Transitaire, chargé par l'index canonique.
 */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..', 'public', 'dashboards', 'canonical');
const css = fs.readFileSync(path.join(root, 'css', 'hub-v42-tokens.css'), 'utf8');

test('un seul bloc de déclaration, sous les trois racines des postes V42', () => {
  const blocks = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+\{[^}]*\}/g) || [];
  expect(blocks).toHaveLength(1);
  const selector = blocks[0].split('{')[0];
  for (const s of ['.kmc-hub-app.is-v42-chrome', '.kmc-relay-v42', '[data-transit-v42]', '.kmc-operations-workspace:has([data-transit-v42])']) expect(selector).toContain(s);
});

test('toutes les déclarations portent le préfixe --kmc-hub-v42-', () => {
  const decls = css.match(/^\s+--[a-z0-9-]+:/gm) || [];
  expect(decls.length).toBeGreaterThan(100);
  for (const d of decls) expect(d.trim()).toMatch(/^--kmc-hub-v42-/);
  expect(new Set(decls.map(d => d.trim())).size).toBe(decls.length);
});

test('le jeu est chargé par l’index canonique avant la feuille du poste', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  expect(html.indexOf('hub-v42-tokens.css')).toBeGreaterThan(-1);
  expect(html.indexOf('hub-v42-tokens.css')).toBeLessThan(html.indexOf('hub-workstation.css'));
});
