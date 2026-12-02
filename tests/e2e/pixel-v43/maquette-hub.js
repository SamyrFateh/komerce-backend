/**
 * @brief Pilote du module Hub EMBARQUÉ de la référence V43 gelée (rendu local, lecture seule) pour la parité pixel et l'extraction du jeu de données
 * de départ. Aucun fichier versionné : le module est décodé de la référence à chaque exécution (fixture dérivée du mock, réservée aux tests).
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const REF = path.join(__dirname, '..', '..', '..', 'docs', 'recette', 'v43-r1', 'Komerce_V43_R1_centre_documents_notifications.html');
const FROZEN = '2026-11-30T09:00:00.000Z';

/** Écrit le module décodé + feuille de tokens partagée (comme `decoded()` du shell de la référence) dans un fichier temporaire. */
function materialize() {
  const html = fs.readFileSync(REF, 'utf8');
  const tokens = /<style id="komerce-design-tokens">([\s\S]*?)<\/style>/.exec(html)[1];
  const b64 = /const integratedHubHtml="([^"]+)"/.exec(html)[1];
  const mod = Buffer.from(b64, 'base64').toString('utf8').replace(/<head(?:\s[^>]*)?>/i, m => m + '<style id="komerce-shared-tokens">' + tokens + '</style>');
  const file = path.join(os.tmpdir(), 'km-v43-hub-maquette-' + process.pid + '.html');
  fs.writeFileSync(file, mod);
  return file;
}
/** Ouvre le module avec le contexte du shell V43 : { actor, market, consultation }. */
async function openMaquette(page, ctx) {
  await page.clock.setFixedTime(new Date(FROZEN));
  await page.addInitScript(() => { try { localStorage.clear(); } catch {} });
  await page.goto('file://' + materialize());
  await page.evaluate(c => window.postMessage({ type: 'komerce-mock-context', ...c }, '*'), ctx);
  await page.waitForFunction(a => document.querySelector('#app')?.children.length > 0 && S.actor === a, ctx.actor);
  await page.addStyleTag({ content: 'header,#scanDock{display:none!important}' });
}
/** Jeu de données de départ (état S) + produits + commandes clients du tableau, comme tests/e2e/pixel-v42/extract-seed.js. */
async function extractSeed(page) {
  const { S, orders, products } = await page.evaluate(() => {
    const s = JSON.parse(JSON.stringify(S)); delete s._workstation; delete s.v43;
    const prod = JSON.parse(JSON.stringify(product));
    const lane = [...document.querySelectorAll('section.lane')].find(x => x.querySelector('h3')?.textContent.startsWith('Commandes clients'));
    const orders = lane ? [...lane.querySelectorAll('button.ticket')].map(b => ({ order_ref: b.querySelector('strong,b')?.textContent.trim(), text: b.innerText })) : [];
    return { S: s, orders, products: prod };
  });
  S._derived = { products: Object.fromEntries(Object.entries(products).map(([k, v]) => [k, v[0] + ' · ' + v[1]])),
    customer_orders_pending: orders.map(o => { const m = o.text.match(/(\d+) article/); const mk = o.text.match(/\b(KM|CM|CG)\b/); return { order_ref: o.order_ref, market: mk && mk[1], articles: m ? +m[1] : 0 }; }) };
  return S;
}
/** Module ECO V13 embarqué, décodé AVEC la feuille de tokens partagée (comme `decoded()` du shell de la référence : sans elle, les variables --km-* sont indéfinies). */
function ecoHtml() {
  const html = fs.readFileSync(REF, 'utf8');
  const tokens = /<style id="komerce-design-tokens">([\s\S]*?)<\/style>/.exec(html)[1];
  return Buffer.from(/const integratedEcoHtml="([^"]+)"/.exec(html)[1], 'base64').toString('utf8').replace(/<head(?:\s[^>]*)?>/i, m => m + '<style id="komerce-shared-tokens">' + tokens + '</style>');
}
module.exports = { REF, FROZEN, materialize, openMaquette, extractSeed, ecoHtml };
