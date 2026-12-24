/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const fs = require('fs');
const path = require('path');

const cssPath = path.resolve(__dirname, '../../css/hero-ultra-mobile.css');
const shellCssPath = path.resolve(__dirname, '../../css/mobile-shell-convergence.css');
const heroCssPath = path.resolve(__dirname, '../../css/hero.css');
const layoutCssPath = path.resolve(__dirname, '../../css/layout.css');
const heroBootstrapPath = path.resolve(__dirname, '../../js/hero-bootstrap.js');
const artPath = path.resolve(__dirname, '../../../images/komerce-hero-duo-mobile.webp');
const indexPath = path.resolve(__dirname, '../../index.html');
const css = fs.readFileSync(cssPath, 'utf8');
const shellCss = fs.readFileSync(shellCssPath, 'utf8');
const heroCss = fs.readFileSync(heroCssPath, 'utf8');
const layoutCss = fs.readFileSync(layoutCssPath, 'utf8');
const heroBootstrap = fs.readFileSync(heroBootstrapPath, 'utf8');
const indexHtml = fs.readFileSync(indexPath, 'utf8');

describe('hero ultra mobile contract', () => {
  test('reste strictement mobile : frise de 50 px en haut', () => {
    expect(css).toContain('@media (max-width: 899px)');
    expect(css).toContain('--k-frieze-h: min(50px, 12.8205vw);');
    expect(css).not.toContain('@media (min-width: 900px)');
  });

  test('frise entière : ni zoom ni fondu', () => {
    expect(css).toContain("background-image: url('/images/komerce-hero-duo-mobile.webp');");
    expect(css).toContain('background-size: contain;');
    expect(css).not.toContain('background-size: cover;');
    expect(css).not.toContain('mask-image');
  });

  test('en-tête superposé hors des autres onglets, recherche au focus préservée', () => {
    for (const view of ['track', 'shares', 'fav', 'komerce', 'group']) {
      expect(shellCss).toContain(`:not(.k-view-${view})`);
    }
    expect(shellCss).toContain('.k-search:not(:focus-within)');
  });

  test('nom en haut à gauche, logo animé sur le carton', () => {
    expect(shellCss).toMatch(/\.k-logo-wordmark \{[^}]*left: 6px;[^}]*top: 6px;/);
    expect(shellCss).toMatch(/\.k-logo-mini \{[^}]*left: 48\.68%;[^}]*top: 82\.3%;/);
  });

  test('slogan masqué sur mobile, conservé dans le document', () => {
    expect(css).toContain('.k-hero-media .k-hero-mini-slogan--premium { display: none; }');
    expect(indexHtml).toContain('Commandez en ligne.');
    expect(indexHtml).toContain('Retirez près de chez vous.');
  });

  test('charge un WebP complet de moins de 40 Ko', () => {
    const art = fs.readFileSync(artPath);
    expect(art.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(art.subarray(8, 12).toString('ascii')).toBe('WEBP');
    expect(art.length).toBe(art.readUInt32LE(4) + 8);
    expect(art.length).toBeLessThan(40 * 1024);
  });

  test('préserve le panier réel et son avatar mobile réduit', () => {
    expect(layoutCss).toContain('width: 21px;');
    expect(css).not.toContain('.k-header .k-cart-btn.k-header-action .k-cart-avatar');
    expect(css).not.toContain('inset: 18px auto auto 54%;');
    expect(css).not.toContain('width: 238px;');
    expect(css).not.toContain('.k-cart-btn { width:');
    expect(heroCss).toContain('.k-hero-copy-mobile { display: none; }');
  });

  test('ne réintroduit aucun symbole lunaire', () => {
    expect(css).not.toContain('k-hero-moon');
  });

  test('le hero mobile reste stable : aucun collapse au scroll catégorie', () => {
    expect(heroBootstrap).toContain('Hero mobile stable sous le header');
    expect(heroBootstrap).toContain('clearMobileHeroInlineState');
    expect(heroBootstrap).not.toContain('HERO_COLLAPSE_THRESHOLD');
    expect(heroBootstrap).not.toContain('HERO_EXPAND_THRESHOLD');
    expect(heroBootstrap).not.toContain('onMobileCategoryScroll');
    expect(heroBootstrap).not.toContain("document.addEventListener('scroll'");
    expect(heroBootstrap).not.toContain('translate3d(0, -${collapseDistance}px, 0)');
    expect(heroBootstrap).not.toContain("style.setProperty('--pager-top', nextTop + 'px')");
  });

  test('n’introduit ni priorité forcée ni couleur hexadécimale', () => {
    expect(css).not.toContain('!important');
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  test('G-06 : en paysage bas, la scène cède la place au catalogue', () => {
    expect(css).toContain('@media (max-width: 899px) and (orientation: landscape) and (max-height: 500px)');
    expect(css).toMatch(/orientation: landscape\) and \(max-height: 500px\) \{\s*\.k-hero \{ display: none; \}/);
  });

  test('P-04 : l\'image mobile de la scène est préchargée, uniquement sous 900 px', () => {
    expect(indexHtml).toMatch(/<link rel="preload" as="image" href="\/images\/komerce-hero-duo-mobile\.webp" type="image\/webp" media="\(max-width: 899px\)" fetchpriority="high">/);
    // aucun préchargement d'image sans media (ce serait téléchargé sur tous les écrans)
    const imgPreloads = indexHtml.match(/<link rel="preload" as="image"[^>]*>/g) || [];
    imgPreloads.forEach((tag) => expect(tag).toMatch(/media="/));
  });
});

