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
const ROOTS = '.kmc-hub-app.is-v42-chrome,\n.kmc-relay-v42,\n[data-transit-v42]';

// rôle -> sélecteur dans la maquette ; l'état d'écran où il existe est indiqué par `at`.
const ROLES = [
  ['page', 'body', 'any'], ['title', 'h1.title', 'board'], ['tab', '.tabs .tab button', 'board'], ['tab-active', '.tabs .tab.active button', 'board'],
  ['toolbar-select', '.toolbar select', 'board'], ['toolbar-input', '.toolbar input', 'board'],
  ['button', '.toolbar button', 'board'], ['button-primary', 'button.primary', 'dossier'],
  ['lane', 'section.lane', 'board'], ['lane-title', 'section.lane h3', 'board'], ['lane-count', 'section.lane .count', 'board'], ['lane-owner', '.v14lane-owner', 'board'],
  ['ticket', 'button.ticket', 'board'], ['ticket-title', 'button.ticket strong', 'board'], ['ticket-meta', 'button.ticket .meta', 'board'],
  ['card', 'section.card', 'dossier'], ['card-title', 'section.card h2', 'dossier'], ['tag', '.tag', 'dossier'], ['notice', '.notice', 'dossier'],
  ['stat', '.stat', 'dossier'], ['stat-value', '.stat b', 'dossier'], ['table-head', 'table th', 'dossier'], ['table-cell', 'table td', 'dossier'],
  ['footer', '.footer', 'board'], ['empty', '.empty', 'board'], ['step', '.steps .step', 'dossier'], ['step-current', '.steps .step.current', 'dossier'],
  ['relay-title', 'h2', 'relay'], ['carrier-card', '.card', 'transit'],
];
const PROPS = {
  'font-family': 'fontFamily', 'font-size': 'fontSize', 'font-weight': 'fontWeight', 'line-height': 'lineHeight', 'letter-spacing': 'letterSpacing',
  color: 'color', bg: 'backgroundColor', 'border-width': 'borderTopWidth', 'border-style': 'borderTopStyle', 'border-color': 'borderTopColor',
  radius: 'borderTopLeftRadius', shadow: 'boxShadow', 'pad-y': 'paddingTop', 'pad-x': 'paddingLeft', gap: 'rowGap',
};

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const found = {}, missing = [];
  const sample = async (screen) => {
    const rows = await page.evaluate(([roles, props, screen]) => roles.filter(r => r[2] === screen || r[2] === 'any').map(([role, sel]) => {
      const el = document.querySelector(sel); if (!el) return [role, null];
      const cs = getComputedStyle(el), out = {};
      for (const [k, p] of Object.entries(props)) out[k] = cs[p];
      return [role, out];
    }), [ROLES, PROPS, screen]);
    for (const [role, v] of rows) v ? (found[role] = v) : missing.push(role + '@' + screen);
  };
  await openMaquette(page, 'direction'); await sample('board');
  await page.evaluate(() => open('KM-PO-0142')); await sample('dossier');
  await page.evaluate(() => open('CM-PO-0143')); await sample('dossier');
  await openMaquette(page, 'relay'); await sample('relay');
  await openMaquette(page, 'transit'); await sample('transit');
  await browser.close();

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
