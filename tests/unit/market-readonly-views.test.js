'use strict';

/** @test-kind unit @test-runner jest @test-requires none */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const js = read('public/dashboards/canonical/js/market-readonly-views.js');
const code = js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('Mon Market — projections en lecture seule (S-3)', () => {
  test('la page Autonomie charge le script externe (CSP-safe) après le module Règlements', () => {
    const html = read('public/dashboards/canonical/market-autonomy.html');
    expect(html).toMatch(/market-settlement\.js\?v=261126-canon-market-4"><\/script>\s*<script src="\/dashboards\/canonical\/js\/market-readonly-views\.js\?v=[a-z0-9-]+"><\/script>/);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/i);
  });

  test('consomme les projections existantes et réserve les commandes Hub à la finance centrale', () => {
    for (const p of ['performance', 'cost-statement', 'customs-shipments', 'payment-accounts', 'config']) {
      expect(code).toContain(`path: '${p}'`);
    }
    expect(code).toContain('/api/market-delegation/markets/${encodeURIComponent(marketCode)}/${view.path}');
    expect(code).toContain("method: payload ? 'POST' : 'GET'");
    expect(code).toContain('if (!centralFinance) return');
    expect(code).toContain('/api/admin/market-settlements/markets/');
    expect(code).not.toMatch(/innerHTML/);
    expect(code).not.toMatch(/market_id|marketId/);
    expect(code).toContain('contract.resolveExplicitMarket(context, search).marketCode');
  });

  test('aucun secret ni calcul métier : pas de credentials_ref, pas d’opération arithmétique sur les montants', () => {
    expect(code).not.toMatch(/credentials_ref|verified_by|vault/);
    expect(code).not.toMatch(/\.reduce\(|parseFloat|Math\.(round|floor|ceil)|\*\s*100|\/\s*100/);
  });

  test('capacité absente = section absente ; l’échec reste visible', () => {
    expect(code).toContain('error.status === 403');
    expect(code).toContain("el('div', 'kmc-team-empty', `${error.message}");
  });
});

test('Gestion Hub explicitly disables both invoice mutations even for central finance',()=>{
 const guard=code.indexOf('if (readOnly) return;');
 expect(guard).toBeGreaterThan(code.indexOf('if (!centralFinance) return;'));
 expect(guard).toBeLessThan(code.indexOf('if (reply.can_issue)'));
 expect(guard).toBeLessThan(code.indexOf("if (invoice?.status === 'ISSUED')"));
 expect(code).toContain('selectedMarket: marketCode, viewKeys, periodStart, readOnly');
});
test('monthly embedded reader uses a locked interval, including year rollover',async()=>{
 const {el,createModule}=require('../helpers/canon-market-domain-modules');
 const {global,api}=createModule('market-readonly-views','KomerceMarketReadonlyViews');
 await api.mount({root:el('div'),marketCode:'CM',viewKeys:['cost-statement'],periodStart:'2026-12-01',readOnly:true});
 expect(global.fetch.mock.calls.some(([url])=>url.includes('/CM/cost-statement?from=2026-12-01&to=2027-01-01'))).toBe(true);
 expect(global.fetch.mock.calls.every(([,opts])=>opts.method==='GET')).toBe(true);
});
