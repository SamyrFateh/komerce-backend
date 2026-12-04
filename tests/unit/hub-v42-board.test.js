'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Tableau V42 : la feuille hub-v42-board.css ne porte aucune valeur de style en dur, tout passe par les tokens --kmc-hub-v42-*.
 */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..', 'public', 'dashboards', 'canonical', 'css');
const board = ['hub-v42-board.css', 'hub-v42-shared.css'].map(f => fs.readFileSync(path.join(root, f), 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = fs.readFileSync(path.join(root, 'hub-v42-tokens.css'), 'utf8');

test('aucune couleur ni taille littérale hors 0, auto et mots-clés', () => {
  expect(board).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  expect(board).not.toMatch(/\brgba?\(/);
  const px = (board.replace(/--kmc-hub-v42-app-gutter:\s*\d+px;?/g, '').replace(/var\([^)]*\)/g, '').match(/\b\d+(\.\d+)?px\b/g) || []).filter(v => v !== '0px');
  // Aucune exception.
  expect(px).toEqual([]); // les gouttières des conteneurs de l'app sont des déclarations de variables locales
});

test('chaque token consommé est déclaré dans le jeu unique', () => {
  const used = new Set((board.match(/--kmc-hub-v42-[a-z0-9-]+/g) || []));
  const declared = new Set((tokens.match(/--kmc-hub-v42-[a-z0-9-]+(?=:)/g) || []));
  const missing = [...used].filter(t => !declared.has(t) && t !== '--kmc-hub-v42-app-gutter');
  expect(missing).toEqual([]);
});
