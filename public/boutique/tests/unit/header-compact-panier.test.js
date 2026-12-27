/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const fs = require('fs');
const path = require('path');

test('panier latéral ouvert : l’en-tête passe en icônes selon SA largeur, la recherche garde sa place', () => {
  const css = fs.readFileSync(path.join(__dirname, '../../css/layout.css'), 'utf8');
  expect(css).toMatch(/@media \(min-width: 1200px\) \{\s*\.k-header-inner \{ container: k-header \/ inline-size; \}/);
  const compact = css.slice(css.indexOf('@container k-header (max-width: 1140px)'));
  expect(compact).toMatch(/^@container[^{]+\{\s*\.k-header-actions \.k-header-nav-btn \{\s*flex: 0 0 40px;/);
  // Les libellés disparaissent, le nom reste annoncé.
  const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
  for (const name of ['Mon Komerce', 'Mes Favoris', 'Mes Commandes', 'Mes Partages']) expect(html).toContain(`aria-label="${name}"`);
});
