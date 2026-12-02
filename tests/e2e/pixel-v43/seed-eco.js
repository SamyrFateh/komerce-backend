/**
 * @brief Transformation du seed ECO de la maquette (fixtures/eco-seed.json, extrait par extract-eco-seed.js) au format des réponses serveur
 * GET /api/admin/workspaces/pricing[/market/:code]/cost-centers et GET /api/admin/market-settlements/markets/:code/hub-invoices (tests uniquement).
 * Aucune clé que le sérialiseur serveur ne produit (tests/unit/v43-eco-adapter-contract.test.js) ; aucune valeur saisie : tout vient du seed.
 * Les montants du seed sont ceux de la maquette (EUR de démonstration) ; l'affichage d'un marché est le montant x taux du seed (comme money() de la maquette).
 */
'use strict';
const seed = require('./fixtures/eco-seed.json');
const f2 = n => (Math.round(n * 100) / 100).toFixed(2);
const bs = (rec, tot, c, t) => ({ recordedEur: rec, totalEur: tot, coveredPosts: c, totalPosts: t });
const RAIL = { Maritime: 'SEA_STANDARD', Aérien: 'AIR_STANDARD' };
const KMF_RATE = seed.markets.find(m => m.code === 'KM').rate;
const sum = (a, g) => a.reduce((n, x) => n + g(x), 0);

function summaries(posts) {
  const budget = sum(posts, p => p.budget), commit = sum(posts, p => p.commit), actual = sum(posts, p => p.actual), n = posts.length, k = posts.filter(p => p.commit > 0).length, avail = budget - commit - actual;
  return { budgetSummary: bs(f2(budget), f2(budget), n, n), commitmentSummary: { recordedEur: f2(commit), totalEur: f2(commit), coveredCommitments: k, totalCommitments: k, valuation: 'FROZEN_OPENING_EUR' },
    structureEvidence: { amountKmf: null, included: 0, unmapped: 0, crossPeriod: 0, invalid: 0, coverage: 'STRUCTURE_EVIDENCE_ONLY' },
    recordedBalance: { recordedActualEur: f2(actual), recordedAvailableEur: f2(avail), partialAvailableEur: null, coveredPosts: n, totalPosts: n, status: avail < 0 ? 'RECORDED_OVER_BUDGET' : 'RECORDED_BALANCE' } };
}

function costCenters(scope) {
  const group = scope === 'GROUP', sc = seed.scopes[scope], mk = seed.markets.find(m => m.code === scope), rate = group ? 1 : mk.rate, cur = group ? 'EUR' : mk.currency;
  const disp = v => f2(v * rate);
  const centers = seed.centers.map((c, i) => { const ps = sc.posts.filter(p => p.center === c.code), s = summaries(ps);
    return { id: 'c-' + c.code, code: c.code, label: c.label, responsible_user_id: null, is_active: true, responsible_label: null, budgetSummary: s.budgetSummary, commitmentSummary: s.commitmentSummary, structureEvidence: s.structureEvidence, recordedBalance: s.recordedBalance }; });
  const posts = sc.posts.map(p => { const avail = p.budget - p.commit - p.actual; return { id: 'p-' + p.id, center_id: 'c-' + p.center, family_id: 'f-' + p.family, code: p.name, label: p.name, economic_nature: p.nature === 'fixe' ? 'fixed' : 'variable',
    allocation_perimeter: 'DIRECT', allocation_basis: (seed.rules.find(r => r.post === p.name) || {}).basis || null, acceptsStructureActual: p.mode === 'manual', referenceSourceStatus: 'REFERENCE', budget: { revision: 1, currency: 'EUR', native: f2(p.budget), eur: f2(p.budget) },
    commitments: p.commit > 0 ? [{ id: 'k-' + p.id, currency: 'EUR', remaining_eur: f2(p.commit), requires_reconciliation: false }] : [],
    recordedBalance: { recordedActualEur: f2(p.actual), recordedAvailableEur: f2(avail), status: avail < 0 ? 'RECORDED_OVER_BUDGET' : 'RECORDED_BALANCE', decisional: false } }; });
  const all = summaries(sc.posts), pr = sc.profit, ships = sc.shipments;
  const kmf = eur => f2(eur * KMF_RATE), amounts = {};
  const conv = eur => { const k = kmf(eur); amounts[k] = disp(eur); return k; };
  const transport = sum(ships, s => s.freight + s.customs), purchase = sum(ships, s => s.purchase);
  const activity = { cohort: 'RELAY_RECEIPT_MONTH_UTC', coverage: 'TRANSPORT_DOCUMENTED', physicalClosedCount: ships.length, financialClosedCount: ships.length, boxCount: String(sum(ships, s => s.boxes)), expectedArticles: String(sum(ships, s => s.n)), receivedArticles: String(sum(ships, s => s.n)),
    weightKg: sum(ships, s => s.kg).toFixed(3), costPerKgCoverage: 'COMPLETE', documentedTransportTotalKmf: conv(transport), documentedTransportSubtotalKmf: kmf(transport), purchaseKmf: conv(purchase),
    purchaseTransportObservation: { coefficient: pr.coef == null ? null : pr.coef.toFixed(4), observations: ships.length, coverage: 'COMPLETE_FOR_PURCHASE_TRANSPORT_ONLY' },
    shipments: ships.map(s => ({ reference: s.ref, rail: RAIL[s.rail] || s.rail, physicalClosedAt: '2026-11-20T08:00:00Z', financialStatus: 'DOCUMENTED_CLOSED', boxCount: s.boxes, expectedArticles: s.n, receivedArticles: s.n, weightKg: s.kg.toFixed(3), documentedTransportKmf: conv(s.freight + s.customs), purchaseKmf: conv(s.purchase) })) };
  const display = { currency: cur, fxStatus: group ? 'GOVERNED_FIXED_PARITY_PROJECTION' : 'GOVERNED_KMF_PROJECTION', fxLegs: group ? [] : [{ side: 'from', rate: String(rate), from: 'EUR', to: cur }], result: disp(pr.result), contribution: disp(pr.contribution), netSales: disp(pr.sales), variableCost: disp(pr.variable), actualRisk: '0.00', structure: disp(pr.fixed) };
  const result = { status: 'PROVISIONAL', reasons: [], resultKmf: kmf(pr.result), fixedCoveragePercent: pr.fixed ? f2(pr.contribution / pr.fixed * 100) : null, display };
  const model = { scope: group ? 'GROUP' : 'MARKET', marketCode: group ? null : scope, periodStart: seed.period + '-01', readOnly: true, actualCoverage: 'NOT_RECONCILED', referenceScope: group ? 'CENTRAL_ONLY' : 'MARKET',
    analyticalCenters: seed.centers.map(c => ({ code: c.code, label: c.label })), allocationReference: { version: 'V13 · 2026-11-30', status: 'REFERENCE_ONLY', rules: seed.rules.map(r => ({ centerCode: r.center, family: r.family, post: r.post, mode: r.mode, target: r.target, basis: r.basis, source: r.source })) },
    centers, posts, budgetSummary: all.budgetSummary, commitmentSummary: all.commitmentSummary, recordedBalance: all.recordedBalance, structureEvidence: all.structureEvidence,
    activity, profitability: group ? { groupPeriodResult: result } : { marketPeriodResult: result }, activityCurrencyProjection: { currency: cur, sourceCurrency: 'KMF', fxStatus: display.fxStatus, fxLegs: [], amounts } };
  if (group) {
    const hubPosts = sc.posts.filter(p => p.family === 'Hub'), hs = summaries(hubPosts);
    model.hubActivity = { status: 'PARTIAL_REFERENCE_EVIDENCE', budgetSummary: hs.budgetSummary, commitmentSummary: hs.commitmentSummary, structureEvidence: hs.structureEvidence, recordedBalance: hs.recordedBalance,
      posts: hubPosts.map(p => ({ id: 'p-' + p.id, label: p.name, centerCode: p.center, recordedBalance: { recordedActualEur: f2(p.actual), status: 'RECORDED_BALANCE' } })) };
    model.consolidatedReferences = { status: 'PARTIAL_REFERENCE_EVIDENCE', centers: seed.centers.map(c => { const s = summaries(sc.posts.filter(p => p.center === c.code)); return { code: c.code, label: c.label, budgetSummary: s.budgetSummary, commitmentSummary: s.commitmentSummary, recordedBalance: s.recordedBalance, sourceScopes: seed.markets.map(m => m.code), postCount: sc.posts.filter(p => p.center === c.code).length }; }),
      unclassified: { budgetSummary: bs(null, null, 0, 0), postCount: 0 }, totals: { budgetSummary: all.budgetSummary, postCount: sc.posts.length } };
  }
  return model;
}

/** Relevé de refacturation Hub d'un marché : base EUR du seed (hubBillingBase), équivalent XAF au taux du seed ; KMF = EUR x taux KMF. */
function hubInvoices(code) {
  const base = seed.scopes[code].hubBase, xaf = seed.markets.find(m => m.code === 'CM').rate;
  return { statement: { market_code: code, scope: 'HUB_CENTRAL', status: 'INTERNAL_STATEMENT', period: { from: seed.period + '-01', to: '2026-12-01' }, currency_basis: 'KMF', total_kmf: f2(base * KMF_RATE),
    informational_totals: { status: 'AVAILABLE', EUR: { amount: f2(base), legs: [], rounding: 'HALF_EVEN' }, XAF: { amount: String(Math.round(base * xaf)), legs: [], rounding: 'HALF_EVEN' } }, truncated: false,
    coverage: { cross_period_attribution_count: 0, status: 'NO_CROSS_PERIOD_ATTRIBUTIONS' }, lines: [] }, evidence_hash: 'x', can_issue: true, invoice: null };
}
module.exports = { seed, costCenters, hubInvoices };
