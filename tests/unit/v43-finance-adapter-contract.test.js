/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Contrat de Finance & comptabilité V43 (lectures) : chaque champ serveur lu par l'adaptateur (variables `$`) existe dans le sérialiseur réel
 * (finance-accounting-workspace, cash-custody-service, financial-journal-reporting, market-settlement-service, hub-internal-invoice-service, routes/finance.js) ;
 * fixture sans clé inconnue ; refus (rôle, marché hors délégation, journal refusé à l'agent relais) ; « Non disponible » ; aucune écriture ni calcul.
 * @komerce-arch hub-v42-pixel
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parse } = require('@babel/parser');
const { serverKeys, extra } = require('../e2e/pixel-v42/contract');
const adapter = require('../../scripts/v43-front/finance-adapter.js');
require('../../public/dashboards/v43/finance/finance-reference.js'); // généré par le build ; le rendu des corps de page en provient
const views = require('../../scripts/v43-front/finance-views.js');
const fx = require('../e2e/pixel-v43/app-eco-finance');

const ROOT = path.join(__dirname, '..', '..');
const src = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
function readsByVariable(file) {
  const ast = parse(src(file), { sourceType: 'script', errorRecovery: true });
  const reads = {};
  const walk = n => {
    if (!n || typeof n.type !== 'string') return;
    if ((n.type === 'MemberExpression' || n.type === 'OptionalMemberExpression') && !n.computed && n.object.type === 'Identifier' && n.object.name.startsWith('$')) (reads[n.object.name] = reads[n.object.name] || new Set()).add(n.property.name);
    // cash($x, 'champ_kmf') lit le champ et son équivalent en devise du marché : les deux sont dans le contrat.
    if (n.type === 'CallExpression' && n.callee.name === 'cash') for (const field of [n.arguments[1].value, n.arguments[1].value.replace(/_kmf$/, '_local')]) (reads[n.arguments[0].name] = reads[n.arguments[0].name] || new Set()).add(field);
    for (const k of Object.keys(n)) { const v = n[k]; if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v.type === 'string') walk(v); }
  };
  walk(ast.program);
  return reads;
}
function allKeys(file) {
  const text = src(file), names = [...text.matchAll(/(?:async )?function (\w+)/g)].map(m => m[1]);
  const sql = [...text.matchAll(/\bAS\s+"?(\w+)"?/gi)].map(m => m[1]).concat([...text.matchAll(/\b[a-z]{1,3}\.(\w+)/g)].map(m => m[1]));
  return new Set([...serverKeys(file, names), ...sql]);
}
const union = (...sets) => new Set(sets.flatMap(s => [...s]));
const TABLE = table => {
  const schema = src('db/schema.sql'); const i = schema.indexOf('CREATE TABLE public.' + table + ' ('); const cols = new Set([...schema.slice(i, schema.indexOf(');', i)).matchAll(/^\s+(\w+)\s+/gm)].map(m => m[1]));
  for (const f of fs.readdirSync(path.join(ROOT, 'migrations')).filter(n => n.endsWith('.sql'))) for (const m of src('migrations/' + f).matchAll(new RegExp('ALTER TABLE (?:IF EXISTS )?' + table + '([\\s\\S]*?);', 'g'))) for (const c of m[1].matchAll(/ADD COLUMN IF NOT EXISTS (\w+)/g)) cols.add(c[1]);
  return cols;
};
const WSK = union(allKeys('services/finance-accounting-workspace.js'), allKeys('services/cash-custody-service.js'), TABLE('cash_deposits'), TABLE('cash_collections'));
const JK = allKeys('services/financial-journal-reporting.js');
const SK = union(allKeys('services/market-settlement-service.js'), allKeys('routes/admin-market-settlement.js'), TABLE('market_settlements'), new Set(['settlements', 'market', 'assignment_id']));
const STATEMENT = union(allKeys('services/hub-internal-invoice-service.js'), allKeys('services/market-delegation-cost-statement-service.js'), TABLE('hub_internal_invoices'), new Set(['payment_reference']));
const proofs = src('routes/finance.js'); const proofsSegment = proofs.slice(proofs.indexOf("router.get('/stripe-proofs'"), proofs.indexOf("router.get('/report'"));
const paginationKeys = new Set((/const pagination = \{([^}]+)\}/.exec(proofsSegment)?.[1] || '').split(',').map(p => p.trim().split(':')[0].trim()).filter(Boolean));
const PSPK = union(paginationKeys, allKeys('routes/finance.js'), new Set([...proofsSegment.matchAll(/\b(\w+):/g)].map(m => m[1]).concat([...proofsSegment.matchAll(/\btx\.(\w+)/g)].map(m => m[1]))), new Set(['month', 'year', 'count', 'transactions']));
const FIN = union(WSK, JK, SK);
// Montants natifs : champs posés par withLocalAmounts (affectations et clés).
for (const [, field] of src('services/finance-accounting-workspace.js').matchAll(/\b(\w+_local|local_currency)\b/g)) FIN.add(field);
const CASH = allKeys('services/financial-journal-reporting.js');
const VARS = { $fin: serverKeys('services/dashboard-finance-canonical.js', ['buildFinance']), $net: CASH, $nn: CASH, $caps: serverKeys('services/session-capabilities-service.js', ['getSessionCapabilities']), $mk: new Set(['market_code', 'capabilities']), $b: STATEMENT, $v: STATEMENT, $t: union(FIN, STATEMENT), $p: PSPK, $tx: PSPK };
// Projection en monnaie du marché posée par les routes (fx-authority).
for (const field of ['local_currency_projection', 'currency', 'amounts', 'kmf_per_unit']) { FIN.add(field); STATEMENT.add(field); }
for (const v of ['$w', '$s', '$r', '$cu', '$h', '$d', '$c', '$u', '$i', '$l', '$n', '$m', '$x']) VARS[v] = FIN;

describe('contrat de l\'adaptateur Finance V43', () => {
  const reads = readsByVariable('scripts/v43-front/finance-adapter.js');
  test('toutes les variables `$` sont classées', () => { expect(Object.keys(reads).filter(v => !(v in VARS))).toEqual([]); });
  test('champs lus : présents dans le sérialiseur serveur correspondant', () => {
    expect(Object.entries(reads).flatMap(([v, ks]) => [...ks].filter(k => !VARS[v].has(k)).map(k => v + '.' + k))).toEqual([]);
  });
  test('la fixture des tests navigateur ne contient aucune clé inconnue du serveur', () => {
    expect(extra(fx.workspace('KM'), union(WSK, new Set(['scope', 'code', 'name', 'filters', 'summary', 'hours'])))).toEqual([]);
    expect(extra(fx.journalSummary(), JK)).toEqual([]);
    expect(extra(fx.journalMovements(), JK)).toEqual([]);
    expect(extra(fx.journalDocuments(), JK)).toEqual([]);
    expect(extra(fx.journalReconciliation(), JK)).toEqual([]);
    expect(extra(fx.settlements('KM'), union(SK, new Set(['market', 'code', 'name', 'currency', 'assignment_id', 'settlements'])))).toEqual([]);
    expect(extra(fx.stripeProofs(), PSPK)).toEqual([]);
  });
});

const caps = (role, over = {}) => ({ role, central: role === 'admin', relay: null, markets: [{ market_code: 'CM', capabilities: ['finance.read'] }, { market_code: 'KM', capabilities: [] }], destinations: ['cash'], ...over });
const NOW = new Date('2026-11-30T09:00:00Z');
const route = (c, calls) => async u => {
  calls.push(u);
  if (u.includes('capabilities')) return c;
  const m = /accounting\/market\/(\w+)(?:\/journal\/(\w+))?/.exec(u);
  if (m && !m[2]) return fx.workspace(m[1], c.role==='agent_relais');
  if (m) return { summary: fx.journalSummary(), movements: fx.journalMovements(), documents: fx.journalDocuments(), reconciliation: fx.journalReconciliation() }[m[2]];
  if (u.includes('/dashboard/finance/market/')) return { customer_cash: { available: false, reason: 'no_documented_customer_cash' } };
  if (u.includes('hub-invoices')) return fx.hubInvoices('CM');
  if (u.includes('/settlements')) return fx.settlements('CM');
  if (u.includes('stripe-proofs')) return fx.stripeProofs();
  return {};
};
describe('Finance V43 : garde cash selon le contrat canonique', () => {
  test('état métier, réception partielle et écart proviennent du serveur ; aucune attribution inventée', () => {
    const w = fx.workspace('KM');
    w.custody.transfers[0] = { ...w.custody.transfers[0], status: 'pending', state: 'ACCEPTED_PARTIAL', received_net_kmf: 42000, discrepancy_kmf: 8000, proof_ref: 'REC-42' };
    const s = adapter.build({ caps: caps('admin'), market: 'KM', data: { workspace: w } });
    expect(s.workspace.reconciliation.awaiting).toEqual({ amount: '50000', currency: 'KMF' });
    expect(s.workspace.transfers[0]).toMatchObject({ status: 'ACCEPTED_PARTIAL', received: { amount: '42000', currency: 'KMF' }, controlled: null, discrepancy: { amount: '8000', currency: 'KMF' }, proof: 'REC-42' });
    const out = { innerHTML: '' }; views.render(out, s, 'Garde cash');
    expect(out.innerHTML).toContain('Transfert partiel accepté');
    expect(out.innerHTML).toContain('REC-42');
    expect(out.innerHTML).toContain('ventilation par commande et détenteur');
    expect(out.innerHTML).not.toContain('En attente de réception');
  });
});
describe('Finance V43 : périmètre, refus, Non disponible', () => {
  test('périmètres : admin = marchés affectés ; responsable = finance.read ; agent relais = marché de son relais ; autres : refusés', () => {
    expect(adapter.scopesFor(caps('admin'))).toEqual(['CM', 'KM']);
    expect(adapter.scopesFor(caps('market_operator'))).toEqual(['CM']);
    expect(adapter.scopesFor(caps('agent_relais', { relay: { relais_id: 'r', name: 'A', market_code: 'KM' } }))).toEqual(['KM']);
    expect(adapter.scopesFor(caps('agent_relais', { relay: { relais_id: 'r', name: 'A', market_code: null } }))).toEqual([]);
    expect(adapter.scopesFor(caps('agent_hub', { destinations: ['hub'] }))).toEqual([]);
  });
  test('marché hors délégation : aucun appel autre que les capacités', async () => {
    const calls = [];
    const s = await adapter.load(route(caps('market_operator'), calls), { market: 'KM' });
    expect(s.denied).toBe(true); expect(calls).toEqual(['/api/market-delegation/session/capabilities']);
    const t = await adapter.loadTab(route(caps('market_operator'), calls), s, 'Journal & pièces');
    expect(t.denied).toBe(true); expect(calls).toHaveLength(1);
  });
  test('agent relais : workspace de son marché seul ; journal, règlements, PSP et refacturation jamais appelés', async () => {
    const calls = [], c = caps('agent_relais', { relay: { relais_id: 'r', name: 'A', market_code: 'KM' } });
    let s = await adapter.load(route(c, calls), {});
    for (const tab of ['Journal & pièces', 'Rapprochements', 'À valider', 'PSP', 'Factures internes Hub']) s = await adapter.loadTab(route(c, calls), s, tab, NOW);
    expect(calls.filter(u => !u.includes('capabilities'))).toEqual(['/api/admin/workspaces/accounting/market/KM']);
    expect(s.rights).toEqual({ journal: false, central: false });
  });
  test('responsable marché : journal oui, règlements/PSP/refacturation non (admin seul)', async () => {
    const calls = [], c = caps('market_operator');
    let s = await adapter.load(route(c, calls), {});
    for (const tab of ['Journal & pièces', 'Rapprochements', 'À valider', 'PSP', 'Factures internes Hub']) s = await adapter.loadTab(route(c, calls), s, tab, NOW);
    expect(calls.filter(u => !u.includes('capabilities'))).toEqual(['/api/admin/workspaces/accounting/market/CM', '/api/admin/dashboard/finance/market/CM?period=30', '/api/admin/workspaces/accounting/market/CM/journal/summary', '/api/admin/workspaces/accounting/market/CM/journal/movements?limit=50',
      '/api/admin/workspaces/accounting/market/CM/journal/documents', '/api/admin/workspaces/accounting/market/CM/journal/reconciliation']);
  });
  test('admin : toutes les lectures par onglet, GET seules, périodes du mois courant', async () => {
    const calls = [], c = caps('admin');
    let s = await adapter.load(route(c, calls), { market: 'CM' });
    for (const tab of ['À valider', 'PSP', 'Factures internes Hub']) s = await adapter.loadTab(route(c, calls), s, tab, NOW);
    expect(calls.filter(u => !u.includes('capabilities') && !u.includes('accounting') && !u.includes('/dashboard/finance/market/'))).toEqual(['/api/admin/market-settlements/markets/CM/settlements', '/api/admin/finance/stripe-proofs?month=11&year=2026&page=1&limit=25&market=CM', '/api/admin/market-settlements/markets/CM/hub-invoices?from=2026-11-01&to=2026-12-01']);
    expect(s.settlements.rows[0]).toMatchObject({ status: 'PAID', amount: { amount: '100000', currency: 'XAF' } });
    expect(s.hubInvoice.statement.totalKmf).toBe('19678.71');
  });
  test('encaissements nets : projection du journal, devises natives distinctes, aucun substitut cash', () => {
    const s = adapter.build({ caps: caps('admin'), market: 'CM', data: { workspace: fx.workspace('CM'), finance: { customer_cash: { available: true, native_net: [{ currency: 'XAF', total: '2016872' }, { currency: 'EUR', total: '50' }], eur_net: null, eur_partial: true, coverage: 'DOCUMENTED_SUBTOTAL' } } } });
    expect(s.customerCash.native).toEqual([{ amount: '2016872', currency: 'XAF' }, { amount: '50', currency: 'EUR' }]);
    const nodes = { innerHTML: '' }; views.render(nodes, s, 'Synthèse');
    expect(nodes.innerHTML).toContain('Encaissements nets attestés'); expect(nodes.innerHTML).toContain('50 EUR');
    const denied = adapter.build({ caps: caps('admin'), market: 'CM', data: { workspace: fx.workspace('CM') } });
    expect(denied.customerCash).toBeNull();
  });
  test('PSP : une seule page, totaux mensuels du serveur et page hors accueil', async () => {
    const calls = [], c = caps('admin');
    const fetchJson = async u => {
      if (!u.includes('stripe-proofs')) return route(c, calls)(u);
      calls.push(u);
      return { ...fx.stripeProofs(), page: 2, total_count: 26, total_pages: 2, total_eur: 123, total_kmf: 60516 };
    };
    let s = await adapter.load(fetchJson, { market: 'CM' });
    expect(calls.filter(u => u.includes('stripe-proofs'))).toEqual([]);
    s = await adapter.loadTab(fetchJson, s, 'PSP', NOW, { page: 2 });
    expect(calls.filter(u => u.includes('stripe-proofs'))).toEqual(['/api/admin/finance/stripe-proofs?month=11&year=2026&page=2&limit=25&market=CM']);
    expect(s.psp).toMatchObject({ page: 2, totalCount: 26, totalPages: 2, totalEur: 123, totalKmf: 60516 });
    const nodes = { innerHTML: '' }; views.render(nodes, s, 'PSP', '2026-11');
    expect(nodes.innerHTML).toContain('data-psp-page="1"');
    expect(nodes.innerHTML).toContain('data-psp-page="3" disabled');
    expect(nodes.innerHTML).toContain('123 EUR');
  });
  test('PSP : ni nom, ni e-mail, ni identifiant PSP projetés ; aucun écart calculé', async () => {
    const s = adapter.build({ caps: caps('admin'), market: 'CM', data: { psp: fx.stripeProofs() } });
    expect(JSON.stringify(s.psp)).not.toMatch(/example\.test|client_|pi_1|stripe_payment_id/);
    expect(s.psp.rows[0]).toMatchObject({ reference: 'K-80', eur: 61, pspEur: 61, status: 'succeeded' });
  });
  test('lecture refusée = Non disponible, jamais zéro ni conforme', async () => {
    const f = async u => { if (u.includes('capabilities')) return caps('admin'); const e = new Error('x'); e.status = 403; throw e; };
    const s = await adapter.load(f, {});
    expect(s.workspace).toBeNull();
    const nodes = { innerHTML: '' }; views.render(nodes, s, 'Synthèse');
    expect(nodes.innerHTML).toContain('data-projection="non-projete"'); expect(nodes.innerHTML).not.toMatch(/Concordant|>0</);
    const t = await adapter.loadTab(f, s, 'Rapprochements', NOW); nodes.innerHTML = ''; views.render(nodes, t, 'Rapprochements');
    expect(nodes.innerHTML).toContain('data-projection="non-projete"'); expect(nodes.innerHTML).not.toContain('Concordant');
  });
  test('valeurs serveur reprises telles quelles : garde, dépôts, écart de collecte, journal, pièces, concordance fournie par le serveur', async () => {
    const c = caps('admin'), calls = [];
    let s = await adapter.load(route(c, calls), { market: 'CM' });
    expect(s.workspace.holders[0]).toMatchObject({ name: 'Agent 1', overdue: true, balance: { amount: '150000', currency: 'KMF' } });
    expect(s.workspace.reconciliation.gap).toEqual({ amount: '100000', currency: 'KMF' });
    s = await adapter.loadTab(route(c, calls), s, 'Journal & pièces'); s = await adapter.loadTab(route(c, calls), s, 'Rapprochements');
    expect(s.journal.summary.lines[0].eur).toBe(120); expect(s.journal.documents.documents[0].ref).toBe('REC-1'); expect(s.journal.reconciliation.checks[0]).toMatchObject({ ok: true, journal: 78000, source: 78000 });
    const nodes = { innerHTML: '' }; views.render(nodes, s, 'Rapprochements'); expect(nodes.innerHTML).toContain('Concordant');
    const bad = JSON.parse(JSON.stringify(s)); bad.journal.reconciliation.checks[0].ok = false; bad.journal.reconciliation.ok = false; views.render(nodes, bad, 'Rapprochements'); expect(nodes.innerHTML).toContain('Écart à traiter'); views.render(nodes, bad, 'Détail des rapprochements'); expect(nodes.innerHTML).toContain('Écart à traiter');
  });
  test('les adaptateurs et vues de lecture restent sans écriture ni stockage ; boot délègue aux composants de reprise', () => {
    for (const f of ['finance-adapter.js', 'finance-views.js']) {
      expect(src('scripts/v43-front/' + f)).not.toMatch(/method:\s*['"](POST|PUT|PATCH|DELETE)|localStorage|sessionStorage|indexedDB|reduce\(|Math\.(round|floor|ceil)/);
    }
  });
});

test('factures hors Comores : montant en monnaie locale, projeté côté serveur', () => {
  const service = src('services/finance-accounting-workspace.js');
  expect(service).toContain("local(row, 'total_local', same(row.native_currency, row.native_amount), row.total_kmf)");
  expect(service).toContain('invoices, custody:');
  expect(src('scripts/v43-front/finance-adapter.js')).toContain("kmf: cash($i, 'total_kmf')");
  expect(src('public/dashboards/canonical/js/finance-accounting-workspace.js')).toContain(": cash(row, 'total_kmf');");
});
