'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs = require('fs');
const path = require('path');
const cartPath = path.resolve(__dirname, '../../css/cart.css');
const cart = fs.readFileSync(cartPath, 'utf8');
const layoutPath = path.resolve(__dirname, '../../css/layout.css');
const layout = fs.readFileSync(layoutPath, 'utf8');
const komercePath = path.resolve(__dirname, '../../css/komerce.css');
const komerce = fs.readFileSync(komercePath, 'utf8');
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

test('téléphone : une seule barre hors boutique, le logo et la loupe laissent la place au titre', () => {
  expect(cart).toMatch(/#k-secondary-home:not\(\[hidden\]\) \{[^}]*position: fixed; top: 0;[^}]*right: 64px; height: 44px/);
  expect(komerce).toContain('.k-komerce-view { padding-top: 10px; }');
  expect(layout).toContain('body[class*="k-view-"]:not(.k-view-shop) .k-logo');
  expect(layout).toMatch(/:not\(\.k-view-shop\) \.k-search \{ visibility: hidden/);
});

test('téléphone : la flèche de retour est dessinée et bien visible', () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8');
  expect(html).toMatch(/id="k-secondary-home-btn" aria-label="Retour à la boutique"><span aria-hidden="true"><svg/);
  expect(cart).toMatch(/\.k-secondary-back span \{ width: 36px; height: 36px;[^}]*background: var\(--sand-dark\)/);
});

test('téléphone, Favoris : photo carrée qui remplit la carte, grille alignée sur le texte', () => {
  expect(cart).toMatch(/\.k-fav-content #k-fav-grid \{ padding-inline: 0; \}/);
  expect(cart).toMatch(/#k-fav-grid \.k-card-img-wrap \{ aspect-ratio: 1; max-height: none;/);
});
