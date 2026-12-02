/**
 * @brief Extrait les styles calculés de la maquette V42 (Playwright) et génère le jeu de tokens canoniques --kmc-hub-v42-*.
 * @usage node tests/e2e/pixel-v42/extract-tokens.js   (écrit tokens-extracted.json et hub-v42-tokens.css)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');
const { openMaquette } = require('./maquette');

const OUT_JSON = path.join(__dirname, '..', '..', '..', 'docs', 'recette', 'responsable-hub-v35', 'pixel-v42', 'tokens-extracted.json');
const OUT_CSS = path.join(__dirname, '..', '..', '..', 'public', 'dashboards', 'canonical', 'css', 'hub-v42-tokens.css');
const ROOTS = '.kmc-hub-app.is-v42-chrome,\n.kmc-relay-v42,\n[data-transit-v42],\n.kmc-operations-workspace:has([data-transit-v42])';

// rôle sémantique -> sélecteur dans le DOM de la MAQUETTE (premier élément trouvé dans l'un des écrans échantillonnés).
const ROLES = [
  ['page', 'body'], ['title', 'h1.title'], ['tab', '.tabs .tab button'], ['tab-active', '.tabs .tab.active button'],
  ['toolbar-select', '.toolbar select'], ['toolbar-input', '.toolbar input'], ['button', '.toolbar button'], ['button-primary', 'button.primary'], ['button-ghost', 'button.ghost'],
  ['lane', 'section.lane'], ['lane-title', 'section.lane h3'], ['lane-count', 'section.lane .count'], ['lane-owner', '.v14lane-owner'], ['lane-empty', 'section.lane .empty'],
  ['ticket', 'button.ticket'], ['ticket-title', 'button.ticket strong'], ['ticket-meta', 'button.ticket .meta'], ['ticket-warn', 'button.ticket:has(.dot.amber)'],
  ['footer', '.footer'], ['shell', 'main.shell'], ['nav', '.v22nav'], ['nav-top', '.v22nav .top'], ['tabs', 'nav.tabs'], ['tab-item', '.tabs .tab'], ['tab-item-active', '.tabs .tab.active'], ['toolbar', '.toolbar'], ['board', '.board'],
  ['ticket-amber', 'button.ticket.v32-amber'], ['ticket-red', 'button.ticket.v32-red'], ['ticket-row', 'button.ticket .row'], ['ticket-facts', '.v14cardfacts'], ['ticket-fact', '.v14cardfacts span'], ['ticket-fact-last', '.v14cardfacts span:last-child'], ['manage', 'button.v20manage'], ['lane-count-free', 'section.lane.v36-lane .v36-count'], ['ticket-muted', 'button.ticket .muted'], ['board-note', '.footer'],
  ['dossier-head', '.v41-head'], ['dossier-identity', '.v41-identity'], ['dossier-meta', '.v41-meta'], ['dossier-eyebrow', '.eyebrow'], ['dossier-actions', '.v41-actions'],
  ['flow', '.v34-dossier-flow'], ['step', '.v34-step'], ['step-done', '.v34-step.done'], ['step-warn', '.v34-step.warn'], ['step-future', '.v34-step.future'],
  ['banner-attention', '.v32-banner'], ['banner-attention-reason', '.v32-reason'],
  ['card', 'section.card'], ['card-title', 'section.card h2'], ['stat', '.stat'], ['stat-label', '.stat span'], ['stat-value', '.stat b'],
  ['notice', '.notice'], ['tag', '.tag'], ['tag-green', '.tag.green'], ['field', '.field'], ['hint', '.hint'],
  ['table-wrap', '.table-wrap'], ['table-head', 'table th'], ['table-cell', 'table td'], ['article-thumb', '.thumb'], ['article-name', '.article b'], ['article-meta', '.article small'],
  ['qr-label', '.qr-label'], ['code', '.code'], ['comments', '.comments'], ['message', '.message'], ['avatar', '.avatar'],
  ['workspace-box', '.workspace-box'], ['workspace-article', '.workspace-article'], ['box-current', '.box-current'], ['pack-head', '.pack-head'],
  ['exception-lane', '.exception-board .lane'], ['exception-count', '.exception-board .count'],
  ['scanner', '.scannerbar'], ['flow-step-label', '.v34-step span'], ['shell-carrier', 'main.shell.carrier-shell'], ['relay-head', '.v41-head'], ['scanner-title', '.scannerbar b'], ['scanner-state', '.scanner-state'], ['scanner-button', '.scannerbar button.primary'], ['scanner-caption', '.scanner-caption'], ['scanner-last', '.scan-last'], ['scanner-count', '.scan-count'], ['relay-title', 'h2'], ['relay-tab', '.relay-tabs button, .tabs button'],
];
const PROPS = {
  'font-family': 'fontFamily', 'font-size': 'fontSize', 'font-weight': 'fontWeight', 'line-height': 'lineHeight', 'letter-spacing': 'letterSpacing',
  color: 'color', bg: 'backgroundColor', 'border-width': 'borderTopWidth', 'border-style': 'borderTopStyle', 'border-color': 'borderTopColor',
  radius: 'borderTopLeftRadius', 'mar-top': 'marginTop', 'mar-bottom': 'marginBottom', 'col-gap': 'columnGap', 'pad-b': 'paddingBottom', 'pad-r': 'paddingRight', 'text-transform': 'textTransform', 'border-bottom-width': 'borderBottomWidth', 'border-left-width': 'borderLeftWidth', 'border-left-color': 'borderLeftColor', 'grid-cols': 'gridTemplateColumns', 'max-width': 'maxWidth', 'width': 'width', 'display': 'display', 'row-gap': 'rowGap', 'flex-dir': 'flexDirection', 'mar-left': 'marginLeft', 'pad-t': 'paddingTop', 'pad-l': 'paddingLeft', 'border-top-color': 'borderTopColor', 'border-bottom-color': 'borderBottomColor', shadow: 'boxShadow', 'pad-y': 'paddingTop', 'pad-x': 'paddingLeft', gap: 'rowGap',
};

const VIEWS = [
  ['direction', async p => {}], ['direction', p => p.evaluate(() => open('CM-PO-0143'))], ['direction', p => p.evaluate(() => open('KM-PO-0142'))],
  ['direction', p => p.evaluate(() => open('KM-PO-0090'))], ['direction', p => p.evaluate(() => open('pack:all'))], ['direction', p => p.evaluate(() => setView('exceptions'))],
  ['relay', async p => {}], ['transit', async p => {}],
];
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const found = {};
  for (const [actor, go] of VIEWS) {
    await openMaquette(page, actor); await go(page);
    const rows = await page.evaluate(([roles, props]) => roles.map(([role, sel]) => {
      let el = null; try { el = document.querySelector(sel); } catch {}
      if (!el) return [role, null];
      const cs = getComputedStyle(el), out = {};
      for (const [k, p] of Object.entries(props)) out[k] = cs[p];
      return [role, out];
    }), [ROLES, PROPS]);
    for (const [role, v] of rows) if (v && !found[role]) found[role] = v;
  }
  await browser.close();
  const missing = ROLES.map(r => r[0]).filter(r => !found[r]);
  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
  fs.writeFileSync(OUT_JSON, JSON.stringify({ source: 'komerce-hub-kanban-unique-v42.html', roles: found, missing }, null, 1) + '\n');
  const decl = [];
  for (const [role, v] of Object.entries(found)) for (const [k, val] of Object.entries(v)) {
    if (/^(normal|none|0px|rgba\(0, 0, 0, 0\))$/.test(val) && k !== 'shadow') continue;
    decl.push(`  --kmc-hub-v42-${role}-${k}: ${val};`);
  }
  fs.writeFileSync(OUT_CSS, `/**\n * @file hub-v42-tokens.css\n * @brief Jeu unique de tokens V42 (généré par tests/e2e/pixel-v42/extract-tokens.js depuis la maquette).\n * Déclarés une seule fois, sous la racine des postes Hub, Relais et Transitaire ; les composants V42 les consomment.\n */\n${ROOTS} {\n${decl.join('\n')}\n}\n`);
  console.log(Object.keys(found).length + ' rôles, ' + decl.length + ' tokens, manquants: ' + missing.join(','));
})();
