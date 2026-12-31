/** @test-kind unit @test-runner jest @test-requires none */
'use strict';

const fs = require('fs');
const path = require('path');
const css = (file) => fs.readFileSync(path.join(__dirname, '../../css', file), 'utf8');
const mobile = css('reset.css').split('@media (max-width: 899px) {').pop();

describe('Onglets mobiles — défilement', () => {
  test('body coupe la largeur sans devenir une zone qui absorbe le geste', () => {
    expect(mobile).toMatch(/body \{[^}]*overflow-x: clip;[^}]*overscroll-behavior-y: auto;/);
  });

  test('le catalogue garde sa cage, posée seulement quand son pager est actif', () => {
    expect(css('layout.css')).toMatch(/body:has\(#k-page-scroll\.k-pager-active\) \{\s*overflow: hidden;/);
  });

  test('la page reste immobile derrière la fiche, le panier et le devis', () => {
    for (const name of ['modal-open', 'cart-open', 'k-quote-open']) expect(mobile).toContain(`html:has(body.${name})`);
    expect(mobile).toMatch(/k-quote-open\) \{\s*overflow-y: hidden;/);
  });

  test('l’en-tête est opaque hors Boutique : le contenu ne passe pas à travers le logo', () => {
    expect(css('mobile-shell-convergence.css')).toMatch(/^ {2}\.k-header \{\s*background: var\(--page-bg\);/m);
  });
});
