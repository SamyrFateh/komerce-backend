'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const fs = require('fs');
const path = require('path');

const css = fs.readFileSync(path.join(__dirname, '../../css/modal-shell.css'), 'utf8');

describe('modal-shell.css — en-tête de fiche', () => {
  const outsideMedia = css.slice(0, css.indexOf('@media'));
  const mobile = css.slice(css.indexOf('2b. MOBILE EXPLICIT WIDTH FIX'), css.indexOf('DESKTOP ≥900px'));

  test('le passage entre produits est réservé au bureau', () => {
    expect(outsideMedia).not.toMatch(/k-modal-nav-btn\s*\{\s*display:\s*none/);
    expect(mobile).toMatch(/#k-modal-nav\s*\{\s*display:\s*none/);
  });

  test('sur mobile, une seule sortie : la croix à gauche, le panier à droite', () => {
    expect(mobile).toMatch(/#k-modal \.k-modal-back\.k-modal-back--exit\s*\{\s*display:\s*none/);
    expect(mobile).toMatch(/#k-modal \.k-modal-close\s*\{\s*order:\s*-1/);
    expect(mobile).toMatch(/#k-modal \.k-modal-cart-btn\s*\{[^}]*margin-left:\s*auto/);
    expect(outsideMedia).not.toMatch(/order:\s*-1/);
  });
});
