/**
 * Palette Komerce du back-office : traduit une couleur froide (bleu, ardoise, turquoise) vers la palette de la boutique.
 * Source : public/boutique/css/tokens.css (sable, vert, corail). Choix du propriétaire (30/12/2026) : fond blanc et cadres crème, l'inverse de la boutique. Rouge, orange, jaune, violet et vert d'état ne bougent pas :
 * ils portent un sens métier.
 */
'use strict';
const PALETTE = Object.freeze({ page: '#ffffff', card: '#fdfaf5', soft: '#f7f4ee', soft2: '#f1eee8', line: '#e6ded3', lineStrong: '#cfc7bc', faint: '#98a098', muted: '#5f6b63', ink: '#1f2924', green: '#2a7a3e', greenDeep: '#1d5b2a', greenSoft: '#edf7ef', greenLine: '#a8c4aa', coral: '#c85c2d', coralSoft: '#fff2ec' });
function hsl(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255), max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: d ? d / (1 - Math.abs(2 * l - 1)) : 0, l, d };
}
function warm(input) {
  const hex = String(input).toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(hex)) return input;
  const { h, l, d } = hsl(hex), P = PALETTE;
  if (['#d97706', '#fb7a24', '#ea580c'].includes(hex)) return P.coral;
  // Seules les teintes froides changent : du vert d'eau (155°) au bleu (245°).
  if (d < 0.004 || h < 155 || h > 245) return input;
  const vivid = d > 0.2;
  if (l > 0.955) return d > 0.05 ? P.greenSoft : P.soft;
  if (l > 0.925) return d > 0.05 ? P.greenSoft : P.soft;
  if (l > 0.9) return d > 0.085 ? P.greenSoft : d > 0.04 ? P.line : P.soft2;
  if (l > 0.84) return d > 0.12 ? P.greenLine : P.line;
  if (l > 0.7) return vivid ? P.greenLine : P.lineStrong;
  if (l > 0.58) return vivid ? P.green : P.faint;
  if (l < 0.3 && h > 195) return P.ink;
  if (l > 0.3 || vivid) return vivid ? (l < 0.24 ? P.greenDeep : P.green) : P.muted;
  return P.ink;
}
/** Remplace dans un texte (feuille de style ou script) chaque couleur froide écrite en dur. */
const warmText = text => String(text).replace(/#[0-9a-fA-F]{6}\b/g, warm);
/** Police de la boutique, hébergée ici : aucun appel extérieur, même rendu sur tous les postes. */
const FONT = `@font-face { font-family: "Plus Jakarta Sans"; font-weight: 200 800; font-display: swap; src: url("/dashboards/v43/fonts/plus-jakarta-sans-latin.woff2") format("woff2"); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
@font-face { font-family: "Plus Jakarta Sans"; font-weight: 200 800; font-display: swap; src: url("/dashboards/v43/fonts/plus-jakarta-sans-latin-ext.woff2") format("woff2"); unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0; }
:root { --kmc-police: "Plus Jakarta Sans", system-ui, sans-serif; }
html body, html body :is(button, input, select, textarea, h1, h2, h3) { font-family: var(--kmc-police); word-spacing: .04em; }
.km-flag { width: 18px; height: 12px; margin-inline-end: 6px; border-radius: 2px; object-fit: cover; vertical-align: -1px; box-shadow: 0 0 0 1px #1f292418; flex: none; }
.flag > .km-flag { width: 24px; height: 16px; margin: 0; }
/* Accents : titres gras, trait corail devant le titre de l'écran, chiffres marqués, ombre douce sous les cadres. */
html body :is(.heading, .cg-root, .mk43, .kmc-cockpit-page-header, .hd-head, .tv-bar) h1, html body .kmc-cockpit-page-title { font-weight: 800; }
html body :is(main, #app) h1:not(.k-hidden) { padding-inline-start: 12px; box-shadow: inset 4px 0 0 #c85c2d; border-radius: 0; }
html body :is(main, #app, #other-actions) :is(h2, h3) { font-weight: 800; }
html body :is(main, #app) th { font-weight: 800; }
html body :is(main, #app) :is(.panel, .card, .cg-panel, .hd-card, .km-accesses, .sheet-card, .tv-compact, .kmc-cockpit-card) { box-shadow: 0 1px 2px #1f29240f, 0 8px 20px -8px #1f29241f; }
html body :is(main, #app) .panel :is(.panel, .card) { box-shadow: none; }
html body :is(main, #app) :is(.card .value, .km-access > strong, .kpi strong) { font-weight: 800; }
`;
/** Oui / non : un interrupteur, jamais la case native du navigateur (décision propriétaire). */
const SWITCH = `html:root body input[type="checkbox"] { appearance: none; -webkit-appearance: none; box-sizing: border-box; flex: 0 0 38px; width: 38px; min-width: 38px; max-width: 38px; height: 22px; min-height: 22px; margin: 0; padding: 0; border: 1px solid #cfc7bc; border-radius: 999px; background: #e6ded3 radial-gradient(circle at 10px 50%, #fff 0 7px, transparent 7.5px) no-repeat; vertical-align: middle; cursor: pointer; }
html:root body input[type="checkbox"]:checked { border-color: #2a7a3e; background: #2a7a3e radial-gradient(circle at 26px 50%, #fff 0 7px, transparent 7.5px) no-repeat; }
html:root body input[type="checkbox"]:disabled { opacity: .5; cursor: not-allowed; }
html:root body input[type="checkbox"]:focus-visible { outline: 2px solid #2a7a3e; outline-offset: 2px; }
`;

/** Feuille servie après les jetons extraits de la maquette : mêmes noms, valeurs Komerce. */
function paletteCss(tokens) {
  const out = new Map();
  for (const [, name, value] of String(tokens).matchAll(/(--km-[\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)) if (warm(value) !== value) out.set(name, warm(value));
  const P = PALETTE;
  const named = { '--km-color-canvas': P.page, '--km-color-surface': P.card, '--km-color-ink': P.ink, '--km-color-muted': P.muted, '--km-color-line': P.line, '--km-color-surface-muted': P.soft2,
    '--km-color-brand': P.green, '--km-color-primary': P.green, '--km-color-accent': P.green, '--km-color-success': P.green, '--km-color-nav': P.ink, '--km-color-nav-active': P.greenDeep,
    '--kmc-canon-bg': P.page, '--kmc-canon-card': P.card, '--kmc-canon-ink': P.ink, '--kmc-canon-text': P.ink, '--kmc-canon-muted': P.muted, '--kmc-canon-line': P.line, '--kmc-canon-line-strong': P.lineStrong, '--kmc-canon-orange': P.coral, '--kmc-canon-orange-soft': P.coralSoft, '--kmc-canon-green': P.green, '--kmc-canon-green-soft': P.greenSoft,
    '--kmc-brand-navy': P.ink, '--kmc-brand-navy-2': P.greenDeep, '--kmc-brand-gold': P.green, '--kmc-brand-gold-strong': P.greenDeep, '--kmc-brand-champagne': P.greenSoft, '--kmc-brand-ivory': P.soft, '--kmc-brand-sand': P.soft, '--kmc-brand-ink': P.ink, '--kmc-brand-muted': P.muted, '--kmc-brand-line': P.line, '--kmc-line': P.line,
    '--kmc-legacy-bg': P.page, '--kmc-legacy-card': P.card, '--kmc-legacy-soft': P.soft, '--kmc-legacy-soft-strong': P.soft2, '--kmc-legacy-line': P.line, '--kmc-legacy-line-strong': P.lineStrong, '--kmc-legacy-ink': P.ink, '--kmc-legacy-ink-2': P.ink, '--kmc-legacy-muted': P.muted, '--kmc-legacy-faint': P.faint,
    '--kmc-legacy-orange': P.coral, '--kmc-legacy-orange-strong': P.coral, '--kmc-legacy-orange-soft': P.coralSoft, '--kmc-legacy-green': P.green, '--kmc-legacy-green-soft': P.greenSoft, '--kmc-legacy-blue': P.green, '--kmc-legacy-blue-soft': P.greenSoft };
  for (const [name, value] of Object.entries(named)) out.set(name, value);
  return '/* Généré par scripts/v43-front-build.js depuis scripts/lib/komerce-palette.js. Ne pas éditer à la main. */\nhtml:root {\n' + [...out].map(([name, value]) => '  ' + name + ': ' + value + ';').join('\n') + '\n}\n' + FONT + SWITCH;
}
module.exports = { PALETTE, warm, warmText, paletteCss };
