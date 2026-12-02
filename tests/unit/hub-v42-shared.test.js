'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Composants partagés V42 (scanner, en-tête de phases) : aucune valeur de style littérale, tokens déclarés, portée limitée aux postes V42.
 */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..', 'public', 'dashboards', 'canonical', 'css');
const css = fs.readFileSync(path.join(root, 'hub-v42-shared.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = fs.readFileSync(path.join(root, 'hub-v42-tokens.css'), 'utf8');

test('aucune couleur littérale, tokens consommés déclarés', () => {
  expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(/);
  const used = new Set(css.match(/--kmc-hub-v42-[a-z0-9-]+/g) || []);
  const declared = new Set(tokens.match(/--kmc-hub-v42-[a-z0-9-]+(?=:)/g) || []);
  expect([...used].filter(t => !declared.has(t) && t !== '--kmc-hub-v42-app-gutter')).toEqual([]);
});

test('chaque règle est limitée aux racines des postes V42', () => {
  const rules = css.match(/[^{}]+\{/g).map(s => s.trim());
  for (const r of rules) expect(r).toMatch(/is-v42-chrome|kmc-relay-v42|data-transit-v42/);
});
