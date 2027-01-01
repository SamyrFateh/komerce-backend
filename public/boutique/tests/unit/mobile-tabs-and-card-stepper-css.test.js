'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs = require('fs');
const path = require('path');
const cartPath = path.resolve(__dirname, '../../css/cart.css');
const cart = fs.readFileSync(cartPath, 'utf8');
const productsPath = path.resolve(__dirname, '../../css/products.css');
const products = fs.readFileSync(productsPath, 'utf8');

test('téléphone : retour et titre sur une ligne, le titre de la page ne se répète pas', () => {
  expect(cart).toContain('#k-secondary-home');
  const mobile = cart.slice(cart.indexOf('#k-secondary-home:not([hidden])') - 60);
  expect(mobile).toMatch(/max-width: 899px/);
  expect(mobile).toMatch(/#k-secondary-home:not\(\[hidden\]\) \{ display: flex/);
  expect(mobile).toMatch(/\.k-secondary-back \{ width: 44px/);
  expect(mobile).toMatch(/\.k-secondary-page-head h2, \.k-secondary-page-eyebrow, \.k-kmc-header \{ display: none/);
});

test('compteur sur carte : 28 px pour dégager le prix, 44 px pour le doigt', () => {
  expect(products).toContain('.k-card-add.in-cart');
  const block = products.match(/\.k-card-add\.in-cart\s*\{([^}]+)\}/)[1];
  const height = Number(block.match(/[^-]height:\s*(\d+)px/)[1]);
  const reach = Number(products.match(/\.k-add-plus-ic::after\s*\{[^}]*inset:\s*-(\d+)px -5px/)[1]);
  expect(height).toBe(28);
  expect(height + 2 * reach).toBeGreaterThanOrEqual(44);
});
