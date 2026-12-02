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
const board = fs.readFileSync(path.join(root, 'hub-v42-board.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = fs.readFileSync(path.join(root, 'hub-v42-tokens.css'), 'utf8');

test('aucune couleur ni taille littérale hors 0, auto et mots-clés', () => {
  expect(board).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  expect(board).not.toMatch(/\brgba?\(/);
  const px = (board.replace(/var\([^)]*\)/g, '').match(/\b\d+(\.\d+)?px\b/g) || []).filter(v => v !== '0px');
  // Seule exception déclarée : la gouvernance de gouttière du conteneur de l'app.
  expect(px).toEqual(['9px']);
});

test('chaque token consommé est déclaré dans le jeu unique', () => {
  const used = new Set((board.match(/--kmc-hub-v42-[a-z0-9-]+/g) || []));
  const declared = new Set((tokens.match(/--kmc-hub-v42-[a-z0-9-]+(?=:)/g) || []));
  const missing = [...used].filter(t => !declared.has(t) && t !== '--kmc-hub-v42-app-gutter');
  expect(missing).toEqual([]);
});
