'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

/**
 * @komerce-arch-lite
 * @role          checkout-intrinsic-responsive-css-test
 * @domain        checkout
 * @layer         test
 * @status        production
 * @owner         public/boutique/tests/unit/checkout-responsive-css.test.js
 * @purpose       Verrouille la suppression du breakpoint local 380px au profit d une géométrie intrinsèque.
 * @impact-areas  checkout, responsive-layout, payment-ui
 * @version       2026-08
 */
const fs = require('fs');
const path = require('path');

const cssPath = path.resolve(__dirname, '../../css/checkout-vertical-rail.css');
const css = fs.readFileSync(cssPath, 'utf8');

function compact(value) {
  return String(value).replace(/\s+/g, ' ').trim();
}

describe('checkout — responsive intrinsèque sans seuil local', () => {
  it('ne contient plus de breakpoint 380px', () => {
    expect(css).not.toMatch(/@media\s*\(max-width:\s*380px\)/);
    expect(css).not.toMatch(/380px/);
  });

  it('la grille destinataire replie ses cartes selon leur largeur utile', () => {
    const normalized = compact(css);
    expect(normalized).toMatch(
      /\.ck-recipient-grid \{[^}]*grid-template-columns: repeat\(auto-fit, minmax\(min\(100%, 11\.5rem\), 1fr\)\);/
    );
  });

  it('propose une interface mobile compacte sans nouveau breakpoint ni faux parcours', () => {
    const normalized = compact(css);
    expect(css).toContain('@media (max-width: 899px)');
    expect(normalized).toMatch(/\.k-order-overlay\.open \.ck-mobile-relay-heading \{[^}]*display: flex/);
    expect(normalized).toMatch(/\.k-order-overlay\.open \.ck-checkout-aside \.ck-checkout-heading \{ display: none/);
    expect(normalized).toMatch(/\.k-order-overlay\.open \.ck-recap-toggle \{[^}]*min-height: 46px/);
    // Accents mangue : le trait du sous-total et l'étape qui attend le client.
    expect(normalized).toMatch(/\.ck-recap-subtotal::before \{[^}]*--commerce-yellow/);
    expect(normalized).toMatch(/\.ck-relais-summary--todo \{[^}]*--commerce-yellow/);
    // Un seul bouton d'achat, mangue à texte sombre : jamais de texte blanc dessus.
    expect(normalized).toMatch(/\.k-order-overlay\.open \.ck-confirm-btn:not\(:disabled\) \{[^}]*--action-commerce-text/);
    expect(normalized).not.toMatch(/\.ck-confirm-(?:btn:not\(:disabled\)|subtext) \{[^}]*[^-]color: var\(--white\)/);
  });

  it('livre le checkout mobile dans le bundle réel et invalide son cache CSS', () => {
    const served = fs.readFileSync(path.join(__dirname, '../../css/dist/components.css'), 'utf8');
    const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
    expect(served).toContain('Checkout mobile compact V2');
    expect(served).toContain('.k-order-overlay.open .ck-mobile-relay-heading {');
    expect(served).toContain('display: flex;');
    // Valider la version du bundle effectivement générée, sans figer un
    // numéro de cache-buster qui change à chaque évolution du CSS.
    const cacheState = JSON.parse(fs.readFileSync(
      path.join(__dirname, '../../.cache-buster-state.json'), 'utf8'
    ));
    const version = cacheState.versions['components.css'];
    expect(Number.isInteger(version)).toBe(true);
    expect(html).toContain(`components.css?v=${version}`);
  });

  it('le corps du checkout réduit son padding horizontal de façon fluide', () => {
    const normalized = compact(css);
    expect(normalized).toMatch(
      /\.k-order-overlay\.open \.k-order-body--checkout \{[^}]*padding: 16px clamp\(12px, 4vw, 18px\) 18px;/
    );
  });
});
