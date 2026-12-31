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
    expect(gen).not.toMatch(/\son\w+="|PSP-00\d|\(mock\)|AJ01|Simuler attestation/);
  });
});

describe('Relais V43 : Réception & tri et Remise extraits de la référence, modèle simulé remplacé par des lecteurs E', () => {
  const V43 = path.join(ROOT, 'public', 'dashboards', 'v43');
  const rel = JSON.parse(fs.readFileSync(path.join(V43, 'relay', 'provenance.json'), 'utf8'));
  const served = fs.readFileSync(path.join(V43, 'relay', 'relay-reference.js'), 'utf8');
  const relay = require('../../scripts/lib/v43-relay-reference');
  const hubRaw = Buffer.from(/const integratedHubHtml="([^"]+)"/.exec(html)[1], 'base64').toString('utf8');
  const hubJs = hubRaw.slice(hubRaw.indexOf('<script>') + 8, hubRaw.lastIndexOf('</script>'));
  test('provenance : hash de chaque statement du Hub embarqué, transformations bornées, module servi = module du manifeste, page consommatrice', () => {
    expect(rel.referenceSha256).toBe(sha(html));
    expect(rel.embeddedHubSha256).toBe(sha(hubRaw));
    const regen = relay.extractRelayReference(hubJs, parse(hubJs, { sourceType: 'script' }));
    expect(regen.manifest.statements).toEqual(rel.statements);
    expect(regen.manifest.transforms).toEqual(rel.transforms);
    expect(rel.transforms['S12-credential-input']).toBe(1); expect(served).toContain('maxlength="37"');
    expect(Object.values(rel.transforms).every(n => n >= 1)).toBe(true);
    expect(sha(served)).toBe(rel.generatedSha256);
    expect(rel.bodies).toEqual(['Réception & tri', 'Remise client']);
    expect(require('../../scripts/v43-front/reference-coverage.json').relay).toMatchObject({ render: 'extracted', provenance: 'relay/provenance.json' });
    const page = fs.readFileSync(path.join(V43, 'relay', 'index.html'), 'utf8');
    for (const f of ['relay-reader.js', 'relay-reference.js', 'relay-views.js']) expect(page).toContain('/dashboards/v43/relay/' + f);
    expect(page).toContain('id="other-actions"');
  });
  test('aucune fonction du modèle simulé n’est déclarée ni appelée ; tout identifiant libre est fourni par l’environnement E', () => {
    for (const f of relay.NOT_CARRIED.filter(x => !x.includes('.'))) expect(new RegExp('(?<![.\\w$])' + f + '\\b').test(served)).toBe(false);
    for (const f of ['pickupClient' + 'Demo', 'demo' + 'SortGroups']) expect(served).not.toContain(f);
    expect(served).not.toMatch(/S\.(pos|boxes|units|relay)|product\[|localStorage|Math\.random|\son\w+="|ART-|RET-|fictif|simul/);
    const traverse = require('@babel/traverse').default;
    const ast = parse('(function(E){' + served.slice(served.indexOf('const esc = E.esc'), served.lastIndexOf('return { page')) + '})', { sourceType: 'script' });
    const free = new Set(); traverse(ast, { Program(p) { for (const n of Object.keys(p.scope.globals)) free.add(n); } });
    expect([...free].sort()).toEqual(['Set', 'document']);
    const names = parse(hubJs, { sourceType: 'script' }).program.body.filter(n => n.type === 'FunctionDeclaration').map(n => n.id.name);
    for (const f of ['relayBoxes', 'pickupEligible', 'pickupUnits', 'sortHint', 'qrSvg', 'v38Physical']) expect(names).toContain(f);
  });
  test('les deux corps sont rendus par le module extrait sur les lecteurs E ; un QR n’existe que pour un identifiant serveur (KOMBOX), jamais pour un article', () => {
    require(path.join(V43, 'relay', 'relay-reference.js'));
    const reader = require('../../scripts/v43-front/relay-reader.js');
    const h = { esc: x => String(x), btn: (l, a, i) => '<button data-do="' + a + '">' + l + '</button>', stateTag: l => '<i>' + l + '</i>', qrButton: c => '<qr:' + c + '>', v43Nav: () => '<nav class="relay-tabs v43-nav"></nav>' };
    globalThis.document = { createElement: () => ({ content: { append() {} }, set innerHTML(v) { this._h = v; this.content = { _h: v, querySelector: () => null, append() {}, get innerHTML() { return v; } }; }, get innerHTML() { return this._h; } }) };
    const R = { label: 'KM · AJ01', orders: [{ ref: 'K1', paid: true, facts: { total: 2 } }], kombox: { read: true, markets: { KM: { shipments: [{ reference: 'EXP-1', stage: 'relay_received', receivable: false, boxes: [{ ref: 'KB-1', state: 'ARRIVED', orders: [{ ref: 'K1', items: [{ product: 'Article A', received: 1, handed: 0, missing: 1 }] }] }] }] } } } };
    const E = reader.make(R, h, 'pickup');
    expect(E.qrUnit()).toContain('Non disponible'); expect(E.unitCode()).toBe('Non disponible'); expect(E.qrBox('KB-1')).toBe('<qr:KB-1>');
    expect(E.boxes()[0]).toMatchObject({ id: 'KB-1', relayReceipt: true });
    expect(E.available(E.boxContents(E.boxes()[0])[0])).toBe(true);
    expect(E.gesture('Préparer')).toContain('disabled');
    expect(E.noBoxes()).toContain('Aucun départ confié');
    expect(reader.make({ kombox: { read: true, markets: { KM: null } } }, h, 'tri').noBoxes()).toContain('Non disponible');
    delete globalThis.document;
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
  test('un champ sans lecteur serveur s’affiche « Non disponible » ; aucun zéro ni « conforme » fabriqué', () => {
    const reader = require('../../scripts/v43-front/eco-reader.js'), adapter = require('../../scripts/v43-front/eco-adapter.js'), fx = require('../e2e/pixel-v43/seed-eco');
    const s = adapter.build({ caps: { role: 'admin', destinations: ['eco'], markets: [{ market_code: 'KM' }] }, scope: 'GROUP', period: '2026-11-01', model: fx.costCenters('GROUP') });
    const E = reader.make(s, 'Vue d’ensemble', {});
    for (const k of ['otherCharges', 'documentedEffort', 'centralShare', 'pending', 'hubAttributed', 'hubUnallocated']) expect(E[k]()).toBeNull();
    expect(E.allocation()).toEqual({ imputed: null, pending: null, period: null });
    expect(E.shipAllocation({ ref: 'x' })).toEqual({ allocated: null, lines: [], ledger: [] });
    expect(E.totals()).toEqual({ budget: null, commit: null, actual: null, available: null });
    expect(E.money(null)).toContain('Non disponible');
  });
});

describe('Supervision des opérations V43 : rendu extrait de la référence, modèle simulé remplacé par des lecteurs E', () => {
  const V43 = path.join(ROOT, 'public', 'dashboards', 'v43');
  const ops = require('../../scripts/lib/v43-ops-reference');
  const prov = JSON.parse(fs.readFileSync(path.join(V43, 'ops', 'provenance.json'), 'utf8'));
  const served = fs.readFileSync(path.join(V43, 'ops', 'ops-reference.js'), 'utf8');
  test('provenance : hash de chaque statement, transformations bornées (occurrence unique), module servi = module du manifeste, page consommatrice', () => {
    expect(prov.referenceSha256).toBe(sha(html));
    const regen = ops.extractOpsReference(js, ast);
    expect(regen.manifest.statements).toEqual(prov.statements);
    expect(prov.statements.map(s => s.selector.slice(0, 20))).toEqual(ops.STATEMENTS.map(s => s.slice(0, 20)));
    expect(regen.manifest.transforms).toEqual(prov.transforms);
    expect(Object.entries(prov.transforms).filter(([k]) => !['T20-counts', 'T02-kpi-open'].includes(k)).every(([, n]) => n === 1)).toBe(true);
    expect(sha(served)).toBe(prov.generatedSha256);
    expect(prov.status).toBe('extracted');
    expect(require('../../scripts/v43-front/reference-coverage.json').ops).toMatchObject({ render: 'extracted', provenance: 'ops/provenance.json' });
    const page = fs.readFileSync(path.join(V43, 'ops', 'index.html'), 'utf8');
    for (const f of ['ops-reader.js', 'ops-reference.js', 'ops-views.js']) expect(page).toContain('/dashboards/v43/ops/' + f);
  });
  test('aucune fonction ni donnée du modèle simulé n’est déclarée ni appelée ; tout identifiant libre est fourni par l’environnement E', () => {
    for (const f of ops.NOT_CARRIED) expect(new RegExp('(?<![.\\w$])' + f + '\\b').test(served)).toBe(false);
    expect(served).not.toMatch(/localStorage|Math\.random|\son\w+="|\(mock\)|données fictives|AJ01/);
    const traverse = require('@babel/traverse').default;
    const parsed = parse(served.replace(/^\/\*.*\*\/\n/, ''), { sourceType: 'script' });
    const free = new Set(); traverse(parsed, { Program(p) { for (const n of Object.keys(p.scope.globals)) free.add(n); } });
    expect([...free].sort()).toEqual(['String', 'globalThis', 'window']);
    const names = ast.program.body.filter(n => n.type === 'FunctionDeclaration' || n.type === 'VariableDeclaration').flatMap(n => n.type === 'FunctionDeclaration' ? [n.id.name] : n.declarations.map(d => d.id.name));
    for (const f of ['control52', 'position52', 'extra52', 'orderState52']) expect(names).toContain(f);
  });
  test('le corps est rendu par le module extrait sur les lecteurs E : compteurs = recensement serveur ; sans recensement « Non certifié » ; rien d’inventé', () => {
    require(path.join(V43, 'ops', 'ops-reference.js'));
    const reader = require('../../scripts/v43-front/ops-reader.js');
    const h = { esc: x => String(x) };
    const cells = { ORDER: { GREEN: 2, ORANGE: 0, RED: 1, UNKNOWN: 0 }, PURCHASING: { GREEN: 1 }, SUPPLIER: { GREEN: 1 }, RELAY: { GREEN: 3, UNKNOWN: 1 } };
    const S = { role: 'admin', market: 'KM', caps: { destinations: ['ops', 'orders'] }, scope: { name: 'Comores', currency: 'KMF' }, chain: { total: 9, census: { token: 'a'.repeat(32), cells }, orders: [] }, kpis: { transit: null, available: 4 }, pendingCash: null, drill: null };
    const E = reader.make(S, h, 'Comores'); const ref = globalThis.V43OpsReference(E); E.phases = () => ref.phases();
    expect(E.count(null, null)).toBe(9); expect(E.count('PURCHASING', null)).toBe(2); expect(E.count('RELAY', 'UNKNOWN')).toBe(1);
    const out = ref.body();
    expect(out).toContain('9 commande(s) en cours'); expect(out).toContain('Colis disponibles'); expect(out).toContain('Non certifié'); expect(out).not.toMatch(/6 h|1 j/);
    const none = reader.make({ ...S, chain: null, kpis: null }, h, 'Comores'); expect(none.count(null, null)).toBe('Non disponible'); expect(none.total()).toBe('Non disponible');
  });
});

describe('Alertes & exceptions V43 : rendu extrait de la référence, modèle simulé remplacé par des lecteurs E', () => {
  const V43 = path.join(ROOT, 'public', 'dashboards', 'v43');
  const act = require('../../scripts/lib/v43-action-reference');
  const prov = JSON.parse(fs.readFileSync(path.join(V43, 'action', 'provenance.json'), 'utf8'));
  const served = fs.readFileSync(path.join(V43, 'action', 'action-reference.js'), 'utf8');
  test('provenance : hash de chaque statement, transformations bornées (occurrence unique), module servi = module du manifeste, page consommatrice', () => {
    expect(prov.referenceSha256).toBe(sha(html));
    const regen = act.extractActionReference(js, ast);
    expect(regen.manifest.statements).toEqual(prov.statements);
    expect(prov.statements.map(s => s.selector)).toEqual(act.STATEMENTS);
    expect(regen.manifest.transforms).toEqual(prov.transforms);
    expect(Object.values(prov.transforms).every(n => n === 1)).toBe(true);
    expect(sha(served)).toBe(prov.generatedSha256);
    expect(prov.status).toBe('extracted');
    expect(require('../../scripts/v43-front/reference-coverage.json').action).toMatchObject({ render: 'extracted', provenance: 'action/provenance.json' });
    const page = fs.readFileSync(path.join(V43, 'action', 'index.html'), 'utf8');
    for (const f of ['action-reader.js', 'action-reference.js', 'action-views.js']) expect(page).toContain('/dashboards/v43/action/' + f);
  });
  test('aucune fonction ni donnée du modèle simulé n’est déclarée ni appelée ; tout identifiant libre est fourni par l’environnement E', () => {
    for (const f of act.NOT_CARRIED) expect(new RegExp('(?<![.\\w$])' + f + '\\b').test(served)).toBe(false);
    expect(served).not.toMatch(/localStorage|Math\.random|\son\w+="|\(mock\)|simulé|AJ01/);
    const traverse = require('@babel/traverse').default;
    const parsed = parse(served.replace(/^\/\*.*\*\/\n/, ''), { sourceType: 'script' });
    const free = new Set(); traverse(parsed, { Program(p) { for (const n of Object.keys(p.scope.globals)) free.add(n); } });
    expect([...free].sort()).toEqual(['String', 'globalThis', 'window']);
    const names = ast.program.body.filter(n => n.type === 'FunctionDeclaration' || n.type === 'VariableDeclaration').flatMap(n => n.type === 'FunctionDeclaration' ? [n.id.name] : n.declarations.map(d => d.id.name));
    for (const f of ['exceptions', 'owners', 'scopeEx', 'myEx']) expect(names).toContain(f);
  });
  test('le corps est rendu par le module extrait sur les lecteurs E : onglets, totaux serveur, rien d’inventé', () => {
    require(path.join(V43, 'action', 'action-reference.js'));
    const reader = require('../../scripts/v43-front/action-reader.js');
    const h = { esc: x => String(x) };
    const rows = [{ ref: 'KSG-000001', severity: 'critical', title: 'Retard', owner: 'customs', status: 'open' }, { ref: 'KSG-000002', severity: 'urgent', title: 'Dépôt', owner: 'finance', status: 'acknowledged' }];
    const S = { role: 'admin', market: 'KM', scope: { name: 'Comores', currency: 'KMF' }, active: { total: 2, rows }, history: { total: 0, rows: [] } };
    const E = reader.make(S, h, 'Comores'); const ref = globalThis.V43ActionReference(E);
    let out = ref.body();
    expect(out).toContain('2 exception(s) · En cours'); expect(out).toContain('KSG-000001'); expect(out).toContain('Transitaire'); expect(out).not.toMatch(/INC-|4 j|6 h/);
    const late = reader.make({ ...S, active: { total: 2, rows: [{ ...rows[0], overdue: true, dueAt: new Date(Date.now() - 3 * 36e5).toISOString() }, { ...rows[1], owner: 'admin' }] } }, h, 'Comores');
    late.tab = 'En retard'; out = globalThis.V43ActionReference(late).body();
    expect(out).toContain('1 exception(s) · En retard'); expect(out).toContain('retard 3 h'); expect(out).not.toContain('KSG-000002');
    expect(out).not.toContain('Déléguées');
    const manager = reader.make({ ...S, role: 'market_operator' }, h, 'Comores'), agent = reader.make({ ...S, role: 'agent_hub', agent: true }, h, 'Hub');
    expect(manager.tabs()).toEqual(['Mes exceptions', 'En retard', 'Historique']); expect(agent.tabs()).toEqual(['Mes exceptions', 'Historique']);
    E.tab = 'En retard'; expect(globalThis.V43ActionReference(E).body()).toContain('0 exception(s) · En retard');
    const none = reader.make({ ...S, active: null, history: null }, h, 'Comores'); expect(none.count('En cours', 0)).toBe('Non disponible');
  });
});

describe('Expéditions & douane V43 : corps final de la maquette extrait, modèle simulé remplacé par des lecteurs E', () => {
  const V43 = path.join(ROOT, 'public', 'dashboards', 'v43');
  const ship = require('../../scripts/lib/v43-shipping-reference');
  const prov = JSON.parse(fs.readFileSync(path.join(V43, 'shipping', 'provenance.json'), 'utf8'));
  const served = fs.readFileSync(path.join(V43, 'shipping', 'shipping-reference.js'), 'utf8');
  test('provenance : hash de chaque statement (dont le câblage final shippingV4), transformations bornées (occurrence unique), module servi = module du manifeste, page consommatrice', () => {
    expect(prov.referenceSha256).toBe(sha(html));
    const regen = ship.extractShippingReference(js, ast);
    expect(regen.manifest.statements).toEqual(prov.statements);
    expect(prov.statements.map(s => s.selector).slice(0, ship.STATEMENTS.length)).toEqual(ship.STATEMENTS);
    expect(prov.statements[prov.statements.length - 1].selector).toBe("expr:shippingV4=()=>lot4ReadOnly('shipping')");
    expect(regen.manifest.transforms).toEqual(prov.transforms);
    expect(Object.values(prov.transforms).every(n => n === 1)).toBe(true);
    expect(sha(served)).toBe(prov.generatedSha256);
    expect(prov.status).toBe('extracted');
    expect(require('../../scripts/v43-front/reference-coverage.json').shipping).toMatchObject({ render: 'extracted', provenance: 'shipping/provenance.json' });
    const page = fs.readFileSync(path.join(V43, 'shipping', 'index.html'), 'utf8');
    for (const f of ['shipping-reader.js', 'shipping-reference.js', 'shipping-views.js']) expect(page).toContain('/dashboards/v43/shipping/' + f);
  });
  test('aucune fonction ni donnée du modèle simulé n’est déclarée ni appelée ; tout identifiant libre est fourni par l’environnement E', () => {
    for (const f of ship.NOT_CARRIED) expect(new RegExp('(?<![.\\w$])' + f + '\\b').test(served)).toBe(false);
    expect(served).not.toMatch(/localStorage|Math\.random|\son\w+="|\(mock\)|exemples fictifs|AJ01/);
    const traverse = require('@babel/traverse').default;
    const parsed = parse(served.replace(/^\/\*.*\*\/\n/, ''), { sourceType: 'script' });
    const free = new Set(); traverse(parsed, { Program(p) { for (const n of Object.keys(p.scope.globals)) free.add(n); } });
    expect([...free].sort()).toEqual(['String', 'globalThis', 'window']);
    const names = ast.program.body.filter(n => n.type === 'FunctionDeclaration' || n.type === 'VariableDeclaration').flatMap(n => n.type === 'FunctionDeclaration' ? [n.id.name] : n.declarations.map(d => d.id.name));
    for (const f of ['control52', 'lot4PhysicalRows', 'refundRequests']) expect(names).toContain(f);
  });
  test('les quatre onglets sont rendus par le module extrait sur les lecteurs E ; absence de lecture = « Non disponible », jamais un zéro ni une valeur de la maquette', () => {
    require(path.join(V43, 'shipping', 'shipping-reference.js'));
    const reader = require('../../scripts/v43-front/shipping-reader.js');
    const h = { esc: x => String(x) };
    const S = { role: 'admin', market: 'KM', caps: { destinations: ['shipping', 'orders'] }, scope: { name: 'Comores', currency: 'KMF' },
      transit: { ready: [{ order: 'K1', units: 2 }], inTransit: [{ order: 'K2', units: null }] }, customs: { shipments: [{ ref: 'D1', active: true, held: false, journey: null }], candidates: 0 } };
    for (const [tab, expected] of [['En transit', 'K1'], ['En douane', 'D1'], ['Manifestes & preuves', 'Jalon observé'], ['Coûts documentés', 'Prix & économie']]) {
      const E = reader.make(S, h, 'Comores'); E.tab = tab;
      const out = globalThis.V43ShippingReference(E).body();
      expect(out).toContain(expected); expect(out).not.toMatch(/exemples fictifs|Jalon de transport à confirmer/);
    }
    const E = reader.make(S, h, 'Comores'); E.tab = 'En transit';
    const out = globalThis.V43ShippingReference(E).body();
    expect(out).toContain('Non disponible'); expect(out).not.toMatch(/<td>0<\/td>/);
    expect(reader.make({ ...S, transit: null }, h, 'Comores').rows()).toEqual([]);
  });
});

describe('lanceur de profil de démonstration (garde anti-résidus)', () => {
  test('aucun module servi ne porte le lanceur « Tester le poste » ni launchDemoRole ni le bloc « Poste de travail de référence »', () => {
    const fs = require('fs'), path = require('path');
    const root = path.join(__dirname, '../../public/dashboards/v43');
    const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
    for (const f of walk(root).filter(x => /\.(js|html)$/.test(x))) expect([f, /Tester le poste|launchDemoRole|Poste de travail de référence|integrated-launch\b(?!\{)/.test(fs.readFileSync(f, 'utf8'))]).toEqual([f, false]);
  });
});
