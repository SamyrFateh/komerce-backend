#!/usr/bin/env node
/**
 * @brief Découpe la maquette V42 en front (public/dashboards/v42/) : v42.css, v42-render.js, index.html.
 * Retire uniquement le prototype (bandeau, acteur, réinitialisation, sauvegarde locale, seed) ; le rendu reste celui de la maquette.
 * Idempotent : `node scripts/v42-front-build.js` régénère les trois fichiers ; chaque remplacement échoue s'il ne trouve plus sa cible.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const SRC = path.join(__dirname, '..', 'docs', 'recette', 'responsable-hub-v35', 'komerce-hub-kanban-unique-v42.html');
const OUT = process.env.V42_OUT || path.join(__dirname, '..', 'public', 'dashboards', 'v42');
const html = fs.readFileSync(SRC, 'utf8');

const { stripHubPrototype } = require('./lib/maquette-hub-strip');
const { css, js: jsBody, body: bodyRaw } = stripHubPrototype(html);
let body = bodyRaw;
const js = "'use strict';\n/* Généré par scripts/v42-front-build.js depuis la maquette V42. Ne pas éditer à la main. */\nwindow.V42Render=function(INIT){\n" + jsBody + '\n};\n';

// Page : sans bandeau prototype ni panneau de réinitialisation.
body = body.replace(/<header>[\s\S]*?<\/header>/, '').replace(/<section id="resetPanel"[\s\S]*?<\/section>/, '');
if (/<header|resetPanel|id="actor"/.test(body)) throw new Error('prototype résiduel dans le corps');
const page = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Komerce — Hub V42</title><link rel="stylesheet" href="/dashboards/v42/v42.css"></head><body>${body}<script src="/dashboards/v42/v42-adapter.js"></script><script src="/dashboards/v42/v42-render.js"></script><script src="/dashboards/v42/v42-boot.js"></script></body></html>\n`;
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'v42.css'), css);
fs.writeFileSync(path.join(OUT, 'v42-render.js'), js);
fs.writeFileSync(path.join(OUT, 'index.html'), page);
console.log('v42 front :', css.length, js.length, page.length);
