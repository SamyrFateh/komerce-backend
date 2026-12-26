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
const artPath = path.resolve(__dirname, '../../../images/komerce-hero-trajet-mobile.webp');
const indexPath = path.resolve(__dirname, '../../index.html');
const css = fs.readFileSync(cssPath, 'utf8');
const shellCss = fs.readFileSync(shellCssPath, 'utf8');
const heroCss = fs.readFileSync(heroCssPath, 'utf8');
const layoutCss = fs.readFileSync(layoutCssPath, 'utf8');
const heroBootstrap = fs.readFileSync(heroBootstrapPath, 'utf8');
const indexHtml = fs.readFileSync(indexPath, 'utf8');

describe('hero ultra mobile contract', () => {
  test('reste strictement mobile : frise de 44 px en haut', () => {
    expect(css).toContain('@media (max-width: 899px)');
    expect(css).toContain('--k-frieze-h: 44px;');
    expect(css).not.toContain('@media (min-width: 900px)');
  });

  test('frise entière : ni zoom ni fondu', () => {
    // Image déclarée une seule fois, dans hero.css, pour mobile et desktop.
    expect(heroCss).toContain("url('/images/komerce-hero-trajet-mobile.webp') center / auto 100% no-repeat;");
    expect(css).not.toContain('url(');
    expect(css).not.toContain('background-size: cover;');
    expect(css).not.toContain('mask-image');
    // Les zones à toucher de 40 px restent dans la frise : loupe et panier ne débordent pas.
    expect(Number(/--k-frieze-h: (\d+)px/.exec(css)[1])).toBeGreaterThanOrEqual(44);
  });

  test('en-tête superposé hors des autres onglets, recherche au focus préservée', () => {
    for (const view of ['track', 'shares', 'fav', 'komerce', 'group']) {
      expect(shellCss).toContain(`:not(.k-view-${view})`);
    }
    expect(shellCss).toContain('.k-search:not(:focus-within)');
  });

  test('pastille du panier : reste dans l’écran quel que soit le nombre d’articles', () => {
    const margin = Number(/\.k-cart-btn\.k-header-action \{[^}]*margin: 2px (\d+)px 0 0;/.exec(shellCss)[1]);
    const badge = /\.k-header-action \.k-cart-badge \{\s*left: auto;\s*right: -(\d+)px;/.exec(shellCss);
    expect(badge).not.toBeNull();
    expect(Number(badge[1])).toBeLessThan(margin);
  });

  test('nom à gauche dans l’axe de la loupe, logo animé sur le carton', () => {
    expect(shellCss).toMatch(/\.k-logo-wordmark \{[^}]*left: 10px;[^}]*top: 20px;[^}]*translateY\(-50%\);[^}]*font-size: clamp\(18px, 5\.8vw, 23px\);/);
    // Même écriture dans tous les onglets mobiles.
    expect(layoutCss).toMatch(/\.k-logo-wordmark \{[^}]*font-family: 'Komerce Wordmark', var\(--font\);/);
    expect(layoutCss).not.toMatch(/\.k-logo-wordmark \{[^}]*uppercase/);
    // Police réduite aux lettres du mot : embarquée, donc à garder minuscule.
    expect(indexHtml).toContain('<span class="k-logo-wordmark">Komerce</span>');
    expect(/data:font\/woff2;base64,([^)]+)\)/.exec(layoutCss)[1].length).toBeLessThan(4096);
    expect(shellCss).toMatch(/\.k-logo-mini \{[^}]*left: calc\(50% \+ var\(--k-frieze-h\) \* \.8003\);[^}]*top: 42\.6%;/);
  });

  test('logo net : aucun halo sur le carton, battement et signal conservés', () => {
    expect(shellCss).toMatch(/\.klm-green \{[^}]*animation: none; filter: none;/);
    expect(shellCss).toMatch(/\.klm-heart circle \{ animation-name: k-logo-battement-net; filter: none;/);
    expect(shellCss).toMatch(/\.klm-signal circle \{[^}]*filter: none;/);
    // Même spécificité que les règles animées, sinon la préférence « animations réduites » est ignorée.
    expect(shellCss).toMatch(/prefers-reduced-motion: reduce\) \{\s*body:not\(\.k-view-track\)[^{]*\.klm-heart circle \{ animation: none; \}/);
  });

  test('trajet : décoratif, commun mobile et desktop, joué une fois, fixe si animations réduites', () => {
    expect(indexHtml).toMatch(/<svg class="k-hero-trail"[^>]*aria-hidden="true"/);
    expect(css).toMatch(/\n\.k-hero-trail \{\s*position: absolute;/);
    // Un seul logo sur le carton : celui de l'en-tête sur mobile, la copie SVG sur desktop.
    expect(css).toMatch(/@media \(max-width: 899px\) \{\s*\.k-hero-box-logo \{ display: none; \}/);
    expect(css).toMatch(/animation: k-hero-trajet 1\.1s \.5s [^;]* both;/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.k-hero-trail-reveal \{ animation: none; \}/);
  });

  test('slogan sur une ligne sous la scène, sans recouvrir la frise ni le liseré', () => {
    const slogan = css.slice(css.indexOf('html .k-hero-media .k-hero-mini-slogan--premium {'));
    expect(css).toContain('--k-slogan-h: 20px;');
    expect(css).toContain('height: calc(var(--k-frieze-h) + var(--k-slogan-h));');
    expect(slogan).toMatch(/^[^{]*\{[^}]*inset: var\(--k-frieze-h\) 0 auto;[^}]*flex-direction: row;[^}]*height: calc\(var\(--k-slogan-h\) - 5px\);/);
    expect(slogan).toMatch(/\.k-line-2 \{[^}]*font-size: 11\.5px;[^}]*white-space: nowrap;/);
    // Badge, sous-titre et boutons desktop restent absents du mobile.
    expect(slogan).toContain('> :not(.k-line-1):not(.k-line-2) { display: none; }');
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

  test('P-04 : sur mobile, une seule image préchargée, celle des mains', () => {
    const imgPreloads = indexHtml.match(/<link rel="preload" as="image"[^>]*>/g) || [];
    expect(imgPreloads.filter(tag => !tag.includes('(min-width: 900px)'))).toHaveLength(1);
    expect(imgPreloads[0]).toContain('/images/komerce-hero-trajet-mobile.webp');
  });
});
