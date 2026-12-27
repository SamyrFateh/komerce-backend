/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const fs = require('fs');
const path = require('path');

const products = fs.readFileSync(path.resolve(__dirname, '../../css/products.css'), 'utf8');

test('aucun halo tactile sur la carte entière, y compris sur téléphone', () => {
  const rule = /\n\.k-card,\n\.k-card \* \{\n\s*-webkit-tap-highlight-color: transparent;\n\}/;
  expect(products).toMatch(rule);
  // Règle hors de tout @media : c'est sa limitation au desktop qui causait le flash.
  expect(products.slice(0, products.search(rule))).not.toContain('@media');
});

test('appuyer sur « + », « − » ou le cœur ne réduit pas la carte', () => {
  expect(products).toContain('.k-card:active:not(:has(.k-card-add:active, .k-card-fav:active)) {');
  expect(products).not.toMatch(/\n\.k-card:active \{/);
});
