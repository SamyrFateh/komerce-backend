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

  test('les flèches latérales n’existent pas par défaut : le bureau garde les siennes en haut', () => {
    expect(outsideMedia).toMatch(/\.k-modal-side-nav\s*\{\s*display:\s*none/);
    expect(outsideMedia).not.toMatch(/k-modal-nav-btn\s*\{\s*display:\s*none/);
  });

  test('sur mobile, le compteur centré ne capte aucun appui', () => {
    const nav = mobile.match(/#k-modal-nav\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(nav).toMatch(/translateX\(-50%\)/);
    expect(nav).toMatch(/pointer-events:\s*none/);
  });

  test('sur mobile, une seule sortie : la croix à gauche, le panier à droite', () => {
    expect(mobile).toMatch(/#k-modal \.k-modal-back\s*\{\s*display:\s*none/);
    expect(mobile).toMatch(/#k-modal \.k-modal-close\s*\{\s*order:\s*-1/);
    expect(mobile).toMatch(/#k-modal \.k-modal-cart-btn\s*\{[^}]*margin-left:\s*auto/);
    expect(outsideMedia).not.toMatch(/order:\s*-1/);
  });
});
