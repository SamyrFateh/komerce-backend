/**
 * @brief Extrait de la maquette V42 son jeu de données de départ (état S après premier rendu) vers fixtures/maquette-seed.json.
 * @usage node tests/e2e/pixel-v42/extract-seed.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');
const { openMaquette, SEED } = require('./maquette');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await openMaquette(page, 'direction');
  const { S, orders, products } = await page.evaluate(() => {
    const s = JSON.parse(JSON.stringify(S)); delete s._workstation;
    const products = JSON.parse(JSON.stringify(product));
    const lane = [...document.querySelectorAll('section.lane')].find(x => x.querySelector('h3')?.textContent.startsWith('Commandes clients'));
    const orders = lane ? [...lane.querySelectorAll('button.ticket')].map(b => ({ order_ref: b.querySelector('strong,b')?.textContent.trim(), text: b.innerText })) : [];
    return { S: s, orders, products };
  });
  S._derived = { products: Object.fromEntries(Object.entries(products).map(([k, v]) => [k, v[0] + ' · ' + v[1]])), customer_orders_pending: orders.map(o => { const m = o.text.match(/(\d+) article/); const mk = o.text.match(/\b(KM|CM|CG)\b/); return { order_ref: o.order_ref, market: mk && mk[1], articles: m ? +m[1] : 0 }; }) };
  fs.mkdirSync(path.dirname(SEED), { recursive: true });
  fs.writeFileSync(SEED, JSON.stringify(S, null, 1) + '\n');
  await browser.close();
  console.log(S.pos.length + ' PO, ' + S._derived.customer_orders_pending.length + ' commandes clients');
})();
