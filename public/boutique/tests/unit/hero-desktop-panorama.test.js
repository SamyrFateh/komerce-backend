'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @feature catalog
 *
 * H1 — verifie la composition en calques du hero.
 * Remplace les assertions sur les noms de fichiers webp par des assertions
 * sur la structure de composition : calque present, hero canonique unique,
 * aucun symbole lunaire ni <img> porteur de texte.
 */
const fs = require('fs');
const path = require('path');

const hero = fs.readFileSync(path.resolve(__dirname, '../../css/hero.css'), 'utf8');
const layout = fs.readFileSync(path.resolve(__dirname, '../../css/layout.css'), 'utf8');
const categories = fs.readFileSync(path.resolve(__dirname, '../../css/categories.css'), 'utf8');
const index = fs.readFileSync(path.resolve(__dirname, '../../index.html'), 'utf8');
const desktopArtPath = path.resolve(__dirname, '../../../images/komerce-hero-trajet-mobile.webp');

describe('hero composition en calques (H1)', () => {
  test('le calque personnages est un div avec background-image, pas un <img>', () => {
    expect(index).toMatch(/class="k-hero-figures"/);
    expect(index).not.toMatch(/<img[^>]+class="k-hero-img"/);
  });

  test('un visuel par type d’écran, chacun préchargé seulement là où il sert', () => {
    const preloads = index.match(/<link rel="preload" as="image"[^>]*>/g) || [];
    expect(preloads.map(tag => [tag.match(/href="([^"]+)/)[1], tag.match(/media="([^"]+)/)[1]])).toEqual([
      ['/images/komerce-hero-trajet-mobile.webp', '(max-width: 899px)'],
      ['/images/komerce-hero-duo.webp', '(min-width: 900px)'],
    ]);
  });

  test('aucune variante de hero par marché : ni couleur, ni texte, ni image', () => {
    const tokens = fs.readFileSync(path.resolve(__dirname, '../../css/tokens.css'), 'utf8');
    const ultra = fs.readFileSync(path.resolve(__dirname, '../../css/hero-ultra-mobile.css'), 'utf8');
    const hydration = fs.readFileSync(path.resolve(__dirname, '../../js/market-hydration.js'), 'utf8');
    for (const css of [tokens, hero, ultra]) expect(css).not.toMatch(/data-market-code|hero-market/);
    expect(index + hydration).not.toMatch(/k-hero-(badge|sub)/);
    const images = (hero + ultra).match(/\/images\/[^')]+/g);
    // Personnages sur ordinateur, mains sur mobile : le choix dépend de l'écran, jamais du pays.
    expect(images).toEqual(['/images/komerce-hero-trajet-mobile.webp', '/images/komerce-hero-duo.webp']);
  });

  test('aucun symbole lunaire ne concurrence le K du téléphone', () => {
    expect(index).not.toMatch(/class="k-hero-moon"/);
    expect(hero).not.toContain('.k-hero-moon');
  });

  test('aligne le hero desktop sur la promesse et la scène mobile sans supprimer les CTA', () => {
    // Bandeau de 112 px, filet de 4 px compris (décision propriétaire du 26/12/2026).
    expect(hero).toMatch(/html\.k-home-premium-v1 \.k-hero \{\s*height: 112px;/);
    expect(hero).toContain('height: 108px;');
    expect(hero).not.toContain('min-height: 168px;');
    // Le logo du carton suit la même boîte que les personnages.
    expect(hero).toMatch(/\.k-hero-figures \{[^}]*aspect-ratio: 520 \/ 150;/s);
    expect(index).toContain('class="k-hero-duo-logo" viewBox="0 0 520 150"');
    expect(index).toMatch(/<svg class="k-hero-trail"[^>]*preserveAspectRatio="xMidYMid slice"/);
    // Logo du carton : même dessin que l'en-tête, sans copie.
    expect(index).toContain('<use href="#k-logo-mark"/>');
    expect(index).toContain('<g id="k-logo-mark">');
    expect(hero).toContain('font-style: normal;');
    expect(index).toContain('<span class="k-hero-copy-desktop">Commandez en ligne.</span>');
    expect(index).toContain('<span class="k-hero-copy-desktop">Retirez près de chez vous.</span>');
    expect(index).not.toContain('Vos envies,');
    expect(index).not.toContain('à portée de main.');
    expect(index).not.toContain('La lune,');
    expect(index).toContain('Découvrir le catalogue →');
    expect(index).toContain('Suivre ma commande');
  });

  test('le visuel unique est un WebP complet', () => {
    const art = fs.readFileSync(desktopArtPath);
    expect(art.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(art.subarray(8, 12).toString('ascii')).toBe('WEBP');
    expect(art.length).toBe(art.readUInt32LE(4) + 8);
  });

  test('aucune <picture> ni <source> dans le hero', () => {
    // Le hero ne doit plus contenir de blocs picture/source
    const heroSection = index.match(/<section class="k-hero"[^]*?<\/section>/s);
    expect(heroSection).not.toBeNull();
    expect(heroSection[0]).not.toMatch(/<picture/);
    expect(heroSection[0]).not.toMatch(/<source/);
  });

  test('superpose le texte sur un panorama ouvert sans recreer un split 50/50', () => {
    // Les 5 propriétés du panorama ouvert sont réparties entre la règle
    // principale et des règles d'une ligne (état réel du CSS) : on vérifie
    // l'invariant, pas l'ordre d'écriture.
    expect(hero).toMatch(
      /html\.k-home-premium-v1 \.k-hero-media\s*\{[^}]*grid-template-columns:\s*1fr[^}]*border:\s*0[^}]*background:\s*transparent/s
    );
    expect(hero).toContain('.k-hero-media { box-shadow: none; }');
    expect(hero).toContain('.k-hero-media { border-radius: 0; }');
    expect(hero).toMatch(/html\.k-home-premium-v1 \.k-hero\s*\{\s*background: var\(--hero-band\);/);
    expect(hero).not.toMatch(/grid-template-columns:\s*1fr 1fr/);
  });

  test('900–1199 px : CTA et ligne de confiance sur une ligne, CTA jamais cachés', () => {
    expect(hero).toMatch(/@media \(min-width: 900px\) and \(max-width: 1199px\) \{[^@]*\.k-hero-cta-row,[^{]*\.k-hero-trust \{\s*flex-wrap: nowrap;/s);
    expect(hero).not.toMatch(/\.k-hero-cta-row,\s*html\.k-home-premium-v1 \.k-hero-trust \{\s*flex-wrap: wrap;/);
    expect(hero).not.toMatch(/\.k-hero-cta-ghost \{[^}]*display:\s*none/);
  });

  test('ne double pas la reserve du header sticky sur desktop', () => {
    expect(layout).toContain(
      '#k-header-spacer {\n  height: calc(var(--header-h, 56px) + env(safe-area-inset-top, 0px));\n  flex-shrink: 0;\n}',
    );
    expect(layout).toContain('#k-header-spacer { height: 0; }');
    expect(hero).not.toContain('#k-header-spacer');
    expect(hero).not.toMatch(/height:\s*0\s*!important/);
  });

  test('garde le rail categories compact immediatement sous le hero', () => {
    expect(categories).toMatch(
      /html\.k-home-premium-v1 \.k-cats::before\s*\{[^}]*content:\s*none/s
    );
  });

  test('ne contient plus d\'override du spike Phase 2 (shell vertical)', () => {
    expect(hero).not.toMatch(/\.spike-shell-vertical/);
  });
});
