#!/usr/bin/env node
/**
 * @brief Extraction du seed du module ECO V13 embarqué dans la référence gelée V43 R1 (période 2026-11, groupe et marchés) -> fixtures/eco-seed.json.
 * Le seed est lu par les fonctions de la maquette elle-même (profit, totals, shipmentRows, allocationLedger, hubBillingBase) : aucune valeur saisie ici.
 * Fixture de test uniquement (jamais servie) ; la transformation au format des réponses serveur est dans seed-eco.js, vérifiée par tests/unit/v43-eco-adapter-contract.test.js.
 * Usage : NODE_PATH=... node tests/e2e/pixel-v43/extract-eco-seed.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('@playwright/test');
const REF = path.join(__dirname, '..', '..', '..', 'docs', 'recette', 'v43-r1', 'Komerce_V43_R1_centre_documents_notifications.html');
const OUT = path.join(__dirname, 'fixtures', 'eco-seed.json');

async function main() {
  const html = fs.readFileSync(REF, 'utf8');
  const b64 = /const integratedEcoHtml="([A-Za-z0-9+/=]+)"/.exec(html)[1];
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.clock.setFixedTime(new Date('2026-11-30T09:00:00.000Z'));
  await page.setContent(Buffer.from(b64, 'base64').toString('utf8'));
  await page.waitForSelector('#tabs button');
  const seed = await page.evaluate(() => {
    const period = '2026-11';
    const out = { period, markets: markets.map(([code, name, currency, rate]) => ({ code, name, currency, rate })), version: RULE_VERSION, centers: defs.map(([code, label, fams]) => ({ code, label, families: fams.map(([f]) => f) })),
      rules: Object.entries(ruleDefs).map(([post, [mode, target, basis, source]]) => { const p = postDefs.find(x => x.name === post); return { center: p.c, family: p.f, post, mode, target, basis, source }; }), scopes: {} };
    for (const scope of ['GROUP', ...markets.map(m => m[0])]) {
      state.period = period; state.scope = scope;
      const pr = profit(period, scope), ss = pr.ss; delete pr.ss;
      const byPost = {};
      for (const r of scopeRows(period, scope)) { const k = r.post, x = byPost[k] || (byPost[k] = { post: k, budget: 0, commit: 0, actual: 0 }); x.budget += r.budget; x.commit += r.commit; x.actual += r.actual; }
      const posts = Object.values(byPost).map(x => { const d = postDefs.find(p => p.id === x.post); return { id: x.post, center: d.c, family: d.f, name: d.name, nature: d.nature, mode: d.mode, budget: cents(x.budget), commit: cents(x.commit), actual: cents(x.actual) }; });
      const pending = cents(sum(allocationLedger(period).filter(x => scope === 'GROUP' || x.row.scope === scope).filter(x => x.disposition === 'À rapprocher'), x => x.remaining));
      out.scopes[scope] = { profit: pr, posts, pending, totals: totals(costRows(scopeRows(period, scope))), shipments: ss.map(s => ({ ref: s.ref, scope: s.scope, rail: s.rail, n: s.n, kg: s.kg, boxes: s.boxes, sold: s.sold, sales: s.sales, purchase: s.purchase, freight: s.freight, customs: s.customs })),
        hubBase: scope === 'GROUP' ? null : hubBillingBase(period, scope) };
    }
    return out;
  });
  await browser.close();
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(seed, null, 1) + '\n');
  console.log('seed ECO :', Object.keys(seed.scopes).join(','), seed.rules.length + ' règles', fs.statSync(OUT).size + ' octets');
}
main().catch(e => { console.error(e); process.exit(1); });
