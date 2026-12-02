/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * Preuve automatique de provenance et de consommation des corps de page extraits de la référence V43 R1 gelée (remplace la garde
 * temporaire qui interdisait de déclarer les hybrides extraits) :
 *  1. provenance : chaque statement repris a le hash du statement de la référence gelée ; le manifeste et le module sont ceux que le builder régénère ;
 *  2. consommation : chacun des sept onglets est rendu par le corps extrait (le module de vues n'écrit aucun corps lui-même) ;
 *  3. exclusivité : aucun titre de panneau du corps de la référence n'est recopié à la main dans les vues.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parse } = require('@babel/parser');
const { extractFinanceReference, STATEMENTS } = require('../../scripts/lib/v43-finance-reference');
const eco = require('../../scripts/lib/v43-eco-reference');

const ROOT = path.join(__dirname, '..', '..');
const REF = path.join(ROOT, 'docs', 'recette', 'v43-r1', 'Komerce_V43_R1_centre_documents_notifications.html');
const FIN = path.join(ROOT, 'public', 'dashboards', 'v43', 'finance');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const html = fs.readFileSync(REF, 'utf8');
const start = html.indexOf('</style><script>') + '</style><script>'.length;
const js = html.slice(start, html.lastIndexOf('</script>'));
const ast = parse(js, { sourceType: 'script' });
const prov = JSON.parse(fs.readFileSync(path.join(FIN, 'provenance.json'), 'utf8'));
const TABS = ['Synthèse', 'À valider', 'Garde cash', 'PSP', 'Rapprochements', 'Factures internes Hub', 'Clôtures & exports'];

describe('Finance V43 : provenance et consommation des corps de page', () => {
  test('la référence est gelée et chaque statement repris porte le hash du statement de la référence', () => {
    expect(sha(html)).toBe(prov.referenceSha256);
    const regen = extractFinanceReference(js, ast);
    expect(regen.manifest.statements).toEqual(prov.statements);
    expect(prov.statements.map(s => s.selector)).toEqual(STATEMENTS);
    expect(regen.manifest.transforms).toEqual(prov.transforms);
    expect(Object.values(prov.transforms).every(n => n >= 1)).toBe(true);
  });
  test('le module servi est celui du manifeste (aucune édition manuelle)', () => {
    expect(sha(fs.readFileSync(path.join(FIN, 'finance-reference.js'), 'utf8'))).toBe(prov.generatedSha256);
    expect(prov.bodies).toEqual(TABS);
  });
  test('chaque onglet est rendu par le corps extrait ; les vues n’ajoutent aucun corps de page', () => {
    require(path.join(FIN, 'finance-reference.js'));
    const real = globalThis.V43FinanceReference, bodies = [];
    globalThis.V43FinanceReference = E => { const r = real(E); return { ...r, body: () => { const b = '<!--corps:' + E.tab + '-->' + r.body(); bodies.push(E.tab); return b; } }; };
    const views = require('../../scripts/v43-front/finance-views.js');
    const adapter = require('../../scripts/v43-front/finance-adapter.js');
    const s = adapter.build({ caps: { role: 'admin', destinations: ['cash'], markets: [{ market_code: 'KM' }] }, market: 'KM', data: {} });
    for (const t of TABS) { const out = { innerHTML: '' }; views.render(out, s, t, '2026-11'); expect(out.innerHTML).toContain('<!--corps:' + t + '-->'); }
    expect(bodies).toEqual(TABS);
    globalThis.V43FinanceReference = real;
  });
  test('aucun titre de panneau du corps de la référence n’est recopié dans les vues ; aucun gestionnaire de la maquette ne subsiste', () => {
    const views = fs.readFileSync(path.join(ROOT, 'scripts', 'v43-front', 'finance-views.js'), 'utf8');
    const gen = fs.readFileSync(path.join(FIN, 'finance-reference.js'), 'utf8');
    for (const title of ['Demandes de remboursement', 'Transactions PSP', 'Mouvements de garde', 'Flux financiers', 'Refacturation Hub', 'Garde par relais et agent']) {
      expect(gen.includes(title) || title === 'Transactions PSP' || title === 'Garde par relais et agent').toBe(true);
      expect(views).not.toContain("panel('" + title);
    }
    expect(gen).not.toMatch(/\son\w+="|PSP-00\d|\(mock\)|AJ01/);
  });
});

describe('Relais V43 : provenance du moteur et périmètre écrit à la main', () => {
  const rel = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'dashboards', 'v43', 'relay', 'provenance.json'), 'utf8'));
  const V43 = path.join(ROOT, 'public', 'dashboards', 'v43');
  test('le moteur servi est le module Hub embarqué de la référence gelée, consommé par la page Relais', () => {
    expect(rel.referenceSha256).toBe(sha(html));
    const m = /const integratedHubHtml="([^"]+)"/.exec(html);
    expect(rel.engine.embeddedHubSha256).toBe(sha(Buffer.from(m[1], 'base64').toString('utf8')));
    expect(rel.engine.hubRenderSha256).toBe(sha(fs.readFileSync(path.join(V43, 'hub', 'hub-render.js'), 'utf8')));
    const page = fs.readFileSync(path.join(V43, 'relay', 'index.html'), 'utf8');
    for (const s of rel.consumption.scripts) expect(page).toContain(s);
    expect(fs.readFileSync(path.join(V43, 'relay', 'relay-boot.js'), 'utf8')).toContain(rel.consumption.rendersWith);
  });
  test('statut honnête : hybride tant que des vues sont écrites à la main', () => {
    const cov = require('../../scripts/v43-front/reference-coverage.json');
    expect(rel.handWritten.length).toBeGreaterThan(0);
    expect(cov.relay.render).toBe('hybrid');
  });
});

describe('ECO V43 : rendu extrait du moteur embarqué, calcul remplacé par l’adaptateur V13', () => {
  const V43 = path.join(ROOT, 'public', 'dashboards', 'v43', 'eco');
  const prov = JSON.parse(fs.readFileSync(path.join(V43, 'provenance.json'), 'utf8'));
  const served = fs.readFileSync(path.join(V43, 'eco-reference.js'), 'utf8');
  const embedded = Buffer.from(/const integratedEcoHtml="([A-Za-z0-9+/=]+)"/.exec(html)[1], 'base64').toString('utf8');
  const ecoJs = embedded.slice(embedded.indexOf('<script>', embedded.indexOf('<main>')) + 8, embedded.lastIndexOf('</script>'));
  const TABS = ['Vue d’ensemble', 'Centres de coûts', 'Activité', 'Rentabilité', 'Refacturation marchés', 'Activité du Hub', 'Règles d’imputation'];
  test('provenance : référence gelée, hash de chaque statement du moteur embarqué, transformations bornées, module servi = module du manifeste', () => {
    expect(prov.referenceSha256).toBe(sha(html));
    expect(prov.embeddedEcoSha256).toBe(sha(embedded));
    const regen = eco.extractEcoReference(ecoJs, parse(ecoJs, { sourceType: 'script' }));
    expect(regen.manifest.statements).toEqual(prov.statements);
    expect(prov.statements.map(x => x.selector)).toEqual(eco.STATEMENTS);
    expect(regen.manifest.transforms).toEqual(prov.transforms);
    expect(Object.values(prov.transforms).every(n => n >= 1)).toBe(true);
    expect(sha(served)).toBe(prov.generatedSha256);
    expect(prov.bodies).toEqual(TABS);
    expect(require('../../scripts/v43-front/reference-coverage.json').eco).toMatchObject({ render: 'extracted', provenance: 'eco/provenance.json' });
  });
  test('AUCUNE fonction de calcul de la référence n’est appelée, ni même déclarée, dans le module servi', () => {
    for (const f of eco.CALC_FUNCTIONS) {
      expect(new RegExp('(?<![.\\w$])' + f + '\\(').test(served)).toBe(false);
      expect(served).not.toMatch(new RegExp('function ' + f + '\\b|(const|let) ' + f + '\\s*='));
    }
    expect(served).not.toMatch(/data\.rows|data\.ships|655\.957|491\.96|localStorage|Math\.random|\son\w+="/);
    expect(served).toContain('const state=E.state,profile=E.profile,money=E.money,eur=E.eur');
    // les fonctions de calcul de la référence existent bien (le test n’est pas vide) et chacune est absente du module
    const names = parse(ecoJs, { sourceType: 'script' }).program.body.filter(n => n.type === 'FunctionDeclaration').map(n => n.id.name);
    for (const f of ['profit', 'allocationLedger', 'totals', 'splitCents', 'ratio', 'shipStats', 'shipmentRows', 'scopeRows', 'hubBillingBase', 'rangePeriods']) { expect(names).toContain(f); expect(eco.CALC_FUNCTIONS).toContain(f); }
  });
  test('chaque onglet est rendu par le module extrait, qui lit l’adaptateur par les lecteurs E (aucun corps écrit à la main)', () => {
    require(path.join(V43, 'eco-reference.js'));
    const real = globalThis.V43EcoReference, used = new Set(), bodies = [];
    globalThis.V43EcoReference = E => { const p = new Proxy(E, { get: (t, k) => { used.add(String(k)); return t[k]; } }); const r = real(p); return { ...r, root: () => { bodies.push(E.state.tab); return '<!--corps:' + E.state.tab + '-->' + r.root(); } }; };
    const views = require('../../scripts/v43-front/eco-views.js'), adapter = require('../../scripts/v43-front/eco-adapter.js'), fx = require('../e2e/pixel-v43/seed-eco');
    const caps = { role: 'admin', destinations: ['eco'], markets: ['KM', 'CM', 'CG', 'DJ', 'YT'].map(m => ({ market_code: m })) };
    const s = adapter.build({ caps, scope: 'GROUP', period: '2026-11-01', model: fx.costCenters('GROUP'), billing: { KM: adapter.statement(fx.hubInvoices('KM')) } });
    const el = { querySelector: () => ({ innerHTML: '', value: '' }) };
    const seen = {}; const out = {};
    const el2 = { querySelector: id => (out[id] = out[id] || { innerHTML: '', value: '' }) };
    for (const t of TABS) { views.render(el2, s, t, { ruleCenter: 'LOG' }); expect(out['#root'].innerHTML).toContain('<!--corps:' + t + '-->'); seen[t] = out['#root'].innerHTML.length; }
    expect(bodies).toEqual(TABS);
    for (const k of ['profit', 'totals', 'shipStats', 'shipments', 'rangeProfit', 'hubRows', 'allocation', 'barWidths']) expect(used.has(k)).toBe(true);
    globalThis.V43EcoReference = real; void el;
  });
  test('un champ sans lecteur serveur s’affiche « Non projeté » ; aucun zéro ni « conforme » fabriqué', () => {
    const reader = require('../../scripts/v43-front/eco-reader.js'), adapter = require('../../scripts/v43-front/eco-adapter.js'), fx = require('../e2e/pixel-v43/seed-eco');
    const s = adapter.build({ caps: { role: 'admin', destinations: ['eco'], markets: [{ market_code: 'KM' }] }, scope: 'GROUP', period: '2026-11-01', model: fx.costCenters('GROUP') });
    const E = reader.make(s, 'Vue d’ensemble', {});
    for (const k of ['otherCharges', 'documentedEffort', 'centralShare', 'pending', 'hubAttributed', 'hubUnallocated']) expect(E[k]()).toBeNull();
    expect(E.allocation()).toEqual({ imputed: null, pending: null, period: null });
    expect(E.shipAllocation({ ref: 'x' })).toEqual({ allocated: null, lines: [], ledger: [] });
    expect(E.totals()).toEqual({ budget: null, commit: null, actual: null, available: null });
    expect(E.money(null)).toContain('Non projeté');
  });
});
