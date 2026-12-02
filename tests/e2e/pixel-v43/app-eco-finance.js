/**
 * Fixtures API (tests uniquement) et montage de Prix & économie et de Finance & comptabilité V43 (/dashboards/v43/eco|finance/) sur une API simulée en lecture seule.
 * Toute clé de ces fixtures doit exister dans le sérialiseur serveur (tests/unit/v43-eco-adapter-contract.test.js, v43-finance-adapter-contract.test.js).
 */
'use strict';
const path = require('path');
const { capsResponse } = require('../v43-capabilities-fixture');
const V43 = path.join(__dirname, '..', '..', '..', 'public', 'dashboards', 'v43');
const ORIGIN = 'http://komerce.test';
const CENTERS = [['PUR', 'Achats de marchandises'], ['LOG', 'Logistique'], ['MKT', 'Marketing et acquisition'], ['OPS', 'Opérations commerciales'], ['SAV', 'Service client et risques'], ['STR', 'Structure et administration']];
const bs = (recordedEur, totalEur, coveredPosts, totalPosts) => ({ recordedEur, totalEur, coveredPosts, totalPosts });

function costCenters(scope) {
  const group = scope === 'GROUP', cur = group ? 'EUR' : scope === 'KM' ? 'KMF' : 'XAF';
  const centers = CENTERS.map(([code, label], i) => ({ id: 'c' + i, code, label, responsible_user_id: null, is_active: true, responsible_label: i === 1 ? 'Responsable Hub' : null,
    budgetSummary: bs('1000.00', '1000.00', 2, 2), commitmentSummary: { recordedEur: '200.00', totalEur: '200.00', coveredCommitments: 1, totalCommitments: 1, valuation: 'FROZEN_OPENING_EUR' },
    structureEvidence: { amountKmf: null, included: 0, unmapped: 0, crossPeriod: 0, invalid: 0, coverage: 'STRUCTURE_EVIDENCE_ONLY' },
    recordedBalance: { recordedActualEur: '300.00', recordedAvailableEur: i === 0 ? '500.00' : null, partialAvailableEur: null, coveredPosts: 1, totalPosts: 2, status: 'NOT_RECONCILED' } }));
  const posts = centers.map((c, i) => ({ id: 'p' + i, center_id: c.id, family_id: 'f' + i, code: 'POST' + i, label: 'Poste ' + c.code, economic_nature: 'variable', allocation_perimeter: 'DIRECT', allocation_basis: 'Quantité', acceptsStructureActual: true, referenceSourceStatus: 'REFERENCE',
    budget: { revision: 1, currency: 'EUR', native: '500.00', eur: '500.00' }, commitments: [{ id: 'k' + i, currency: 'EUR', remaining_eur: '100.00', requires_reconciliation: false }], recordedBalance: { recordedActualEur: '150.00', recordedAvailableEur: i === 0 ? '250.00' : null, status: i === 0 ? 'RECORDED_BALANCE' : 'NOT_RECONCILED', decisional: false } }));
  const display = { currency: cur, fxStatus: group ? 'GOVERNED_FIXED_PARITY_PROJECTION' : 'GOVERNED_KMF_PROJECTION', fxLegs: [{ side: 'from', rate: '1', from: 'KMF', to: 'EUR' }], result: '1200.00', contribution: '2400.00', netSales: '9000.00', variableCost: '6600.00', actualRisk: '0.00', structure: '1200.00' };
  const result = { status: 'PROVISIONAL', reasons: [], resultKmf: '590400.00', fixedCoveragePercent: '200.00', display };
  const activity = { cohort: 'RELAY_RECEIPT_MONTH_UTC', coverage: 'TRANSPORT_DOCUMENTED', physicalClosedCount: 1, financialClosedCount: 1, boxCount: '4', expectedArticles: '40', receivedArticles: '40', weightKg: '120.000', costPerKgCoverage: 'COMPLETE',
    documentedTransportTotalKmf: '30000.00', documentedTransportSubtotalKmf: '30000.00', purchaseKmf: '90000.00', purchaseTransportObservation: { coefficient: '1.3333', observations: 1, coverage: 'COMPLETE_FOR_PURCHASE_TRANSPORT_ONLY' },
    shipments: [{ reference: 'EXP-1', rail: 'SEA_STANDARD', physicalClosedAt: '2026-11-10T08:00:00Z', financialStatus: 'DOCUMENTED_CLOSED', boxCount: 4, expectedArticles: 40, receivedArticles: 40, weightKg: '120.000', documentedTransportKmf: '30000.00', purchaseKmf: '90000.00' }] };
  const model = { scope: group ? 'GROUP' : 'MARKET', marketCode: group ? null : scope, periodStart: '2026-11-01', readOnly: true, actualCoverage: 'NOT_RECONCILED', referenceScope: group ? 'CENTRAL_ONLY' : 'MARKET',
    analyticalCenters: CENTERS.map(([code, label]) => ({ code, label })), allocationReference: { version: 'V13 · 2026-11-30', status: 'REFERENCE_ONLY', rules: [{ centerCode: 'PUR', family: 'Achats fournisseurs', post: 'Marchandises', mode: 'DIRECT', target: 'Article', basis: 'Quantité', source: 'Lignes PO' }] },
    centers, posts, budgetSummary: bs('6000.00', '6000.00', 6, 6), commitmentSummary: { recordedEur: '1200.00', totalEur: '1200.00', coveredCommitments: 6, totalCommitments: 6, valuation: 'FROZEN_OPENING_EUR' },
    recordedBalance: { recordedActualEur: '1800.00', recordedAvailableEur: null, partialAvailableEur: '500.00', coveredPosts: 1, totalPosts: 6, status: 'NOT_RECONCILED' }, structureEvidence: { amountKmf: null, included: 0, unmapped: 0, crossPeriod: 0, invalid: 0, coverage: 'STRUCTURE_EVIDENCE_ONLY' },
    activity, profitability: group ? { groupPeriodResult: result } : { marketPeriodResult: result }, activityCurrencyProjection: { currency: cur, sourceCurrency: 'KMF', fxStatus: 'GOVERNED_KMF_PROJECTION', fxLegs: [], amounts: { '30000.00': '45.73', '90000.00': '137.19' } } };
  if (group) {
    model.hubActivity = { status: 'PARTIAL_REFERENCE_EVIDENCE', budgetSummary: bs('300.00', '300.00', 1, 1), commitmentSummary: { recordedEur: '0.00', totalEur: '0.00', coveredCommitments: 0, totalCommitments: 0, valuation: 'FROZEN_OPENING_EUR' }, structureEvidence: { amountKmf: null, included: 0, unmapped: 0, crossPeriod: 0, invalid: 0, coverage: 'STRUCTURE_EVIDENCE_ONLY' },
      recordedBalance: { recordedActualEur: '120.00', recordedAvailableEur: null, partialAvailableEur: null, coveredPosts: 0, totalPosts: 1, status: 'NOT_RECONCILED' }, posts: [{ id: 'p1', label: 'Personnel Hub', centerCode: 'LOG', recordedBalance: { recordedActualEur: '120.00', status: 'NOT_RECONCILED' } }] };
    model.consolidatedReferences = { status: 'PARTIAL_REFERENCE_EVIDENCE', centers: CENTERS.map(([code, label]) => ({ code, label, budgetSummary: bs('1000.00', '1000.00', 2, 2), commitmentSummary: { recordedEur: '200.00', totalEur: '200.00', coveredCommitments: 1, totalCommitments: 1 }, recordedBalance: { recordedActualEur: '300.00', recordedAvailableEur: null, coveredPosts: 1, totalPosts: 2, status: 'NOT_RECONCILED' }, sourceScopes: ['CENTRAL', 'KM'], postCount: 2 })),
      unclassified: { budgetSummary: bs(null, null, 0, 0), postCount: 0 }, totals: { budgetSummary: bs('6000.00', '6000.00', 6, 6), postCount: 6 } };
  }
  return model;
}
const hubInvoices = code => ({ statement: { market_code: code, scope: 'HUB_CENTRAL', status: 'INTERNAL_STATEMENT', period: { from: '2026-11-01', to: '2026-12-01' }, currency_basis: 'KMF', total_kmf: '150000.00',
  informational_totals: { status: 'AVAILABLE', EUR: { amount: '304.90', legs: [], rounding: 'HALF_EVEN' }, XAF: { amount: '200000', legs: [], rounding: 'HALF_EVEN' } }, truncated: false, coverage: { cross_period_attribution_count: 0, status: 'NO_CROSS_PERIOD_ATTRIBUTIONS' },
  lines: [{ attribution_id: 'a1', event_id: 'e1', charge_family: 'HUB', charge_name: 'Personnel Hub', economic_from: '2026-11-01', economic_to: '2026-12-01', amount_kmf: '150000.00', allocation_key: 'ORDERS', policy_version: 'v1' }] }, evidence_hash: 'x', can_issue: true, invoice: null });

const workspace = code => ({ scope: { code, name: 'Marché ' + code }, filters: { from: '2026-11-01', to: '2026-11-30', hours: 48 },
  summary: { expected_kmf: 500000, collected_kmf: 400000, held_kmf: 150000, closed_kmf: 100000, transfers_to_act: 1, holders_over_ceiling: 0, holders_overdue: 1, legacy_to_regularize: 0, legacy_to_regularize_kmf: 0, pending_deposits: 1, disputed_deposits: 0, uncollected_orders: 1, uncollected_kmf: 20000, invoices: 1 },
  reconciliation: { period: { from: '2026-11-01', to: '2026-11-30' }, expected_kmf: 500000, expected_count: 10, collected_kmf: 400000, collection_count: 8, gap_collection_kmf: 100000, held_kmf: 150000, closed_kmf: 100000, lost_kmf: 0, awaiting_kmf: 50000 },
  deposits: [{ deposit_ref: 'DEP-1', amount_kmf: 50000, deposit_method: 'bank', reference: 'R', status: 'pending', deposited_at: '2026-11-20T10:00:00Z', agent_name: 'Agent 1', relais_name: 'Relais AJ01' }],
  uncollected: [{ order_ref: 'K-77', total_kmf: 20000, status: 'available', created_at: '2026-11-01T10:00:00Z', relais_name: 'Relais AJ01' }],
  collections: [{ order_ref: 'K-70', amount_kmf: 30000, confirmed_at: '2026-11-18T10:00:00Z', agent_name: 'Agent 1', relais_name: 'Relais AJ01' }],
  invoices: [{ invoice_number: 'FAC-1', order_ref: 'K-70', total_kmf: 30000, total_eur: '61.00', payment_mode: 'cash_relais', payment_status: 'paid', created_at: '2026-11-18T10:00:00Z' }],
  custody: { holders: [{ holder_id: 'h1', full_name: 'Agent 1', role: 'agent_relais', balance_kmf: '150000', since: '2026-11-10T10:00:00Z', over_ceiling: false, overdue: true }],
    transfers: [{ deposit_ref: 'DEP-1', movement_kind: 'TRANSFER', status: 'DECLARED', amount_kmf: '50000', deposited_at: '2026-11-20T10:00:00Z', remitter_name: 'Agent 1', recipient_name: 'Responsable', destination_label: 'Banque', proof_ref: null }], legacy_to_regularize: [] } });
const journalSummary = () => ({ basis: 'financial_movements', period_basis: 'occurred_at', lines: [{ direction: 'inflow', category: 'order_payment', label: 'Encaissement client', state: 'settled', state_label: 'Réglé', movements: 3, eur_total: 120, eur_unavailable: 0, native: [{ currency: 'KMF', total: '78000' }] }],
  supplier_remaining_native: [{ currency: 'CNY', remaining_native: '1000' }], cost_levels: [{ level: 'N1', label: 'Achat', source_missing: false, states: [], remaining_native: [] }], eur_unavailable_movements: 0, eur_complete: true, last_projected_at: '2026-11-30T09:00:00Z', journal_empty: false });
const journalMovements = () => ({ total: 1, limit: 50, offset: 0, rows: [{ id: 'm1', source_kind: 'order_payment', facet: 'main', direction: 'inflow', category: 'order_payment', state: 'settled', amount_native: '30000', currency: 'KMF', amount_eur: '61.00', fx_status: 'ok', occurred_at: '2026-11-18T10:00:00Z', reference: 'K-70', documents: 1, label: 'Encaissement client', state_label: 'Réglé' }] });
const journalDocuments = () => ({ documents: [{ doc_kind: 'receipt', doc_ref: 'REC-1', doc_url: null, movement_id: 'm1', category: 'order_payment', state: 'settled', amount_native: '30000', currency: 'KMF', occurred_at: '2026-11-18T10:00:00Z', label: 'Encaissement client' }], missing_documents: [] });
const journalReconciliation = () => ({ ok: true, checks: [{ name: 'order_payments', label: 'Paiements de commandes', journal: 78000, source: 78000, ok: true }] });
const settlements = code => ({ market: { code, name: 'Marché ' + code, currency: 'XAF' }, assignment_id: 'a1', settlements: [{ id: 's1', amount: '100000', currency: 'XAF', source: 'HUB', source_reference: 'REF', status: 'PAID', requested_at: '2026-11-05T10:00:00Z', paid_at: '2026-11-06T10:00:00Z', payment_reference: 'PAY-1', received_at: null }] });
const stripeProofs = () => ({ month: 11, year: 2026, count: 1, transactions: [{ komerce_reference: 'K-80', stripe_payment_id: 'pi_1', amount_eur: 61, amount_kmf: 30000, created_at: '2026-11-12T10:00:00Z', client_name: 'X', client_email: 'x@example.test', stripe_status: 'succeeded', stripe_amount_eur: 61 }] });

async function mount(page, kind, { role = 'admin', markets = ['CM', 'KM'], memberships = null, relay = null, reads = [], writes = [], deny = {}, models = {} } = {}) {
  const ms = memberships || (role === 'market_operator' ? markets.map(m => ({ market_code: m, capabilities: ['pricing.read', 'finance.read'] })) : null);
  await page.route(ORIGIN + '/**', async r => {
    const u = new URL(r.request().url()), p = u.pathname;
    if (r.request().method() !== 'GET') { writes.push(r.request().method() + ' ' + p); return r.fulfill({ status: 405, body: 'readonly' }); }
    if (p.startsWith('/dashboards/v43/')) return r.fulfill({ path: path.join(V43, p.slice('/dashboards/v43/'.length)) });
    if (p.startsWith('/api/')) reads.push(p + u.search);
    if (p === '/api/market-delegation/session/capabilities') { const c = capsResponse(role, { markets, relay, memberships: ms }); return r.fulfill({ status: c.status, json: c.json }); }
    if (deny.all || (deny.prefix && p.startsWith(deny.prefix))) return r.fulfill({ status: 403, json: { code: 'forbidden' } });
    let m = /^\/api\/admin\/workspaces\/pricing\/(?:market\/([A-Z]{2})\/)?cost-centers$/.exec(p);
    if (m) { const sc = m[1] || 'GROUP'; if (role === 'market_operator' && !m[1]) return r.fulfill({ status: 403, json: { code: 'forbidden' } }); return r.fulfill({ json: models[sc] || costCenters(sc) }); }
    m = /^\/api\/admin\/market-settlements\/markets\/([A-Z]{2})\/(settlements|hub-invoices)$/.exec(p);
    if (m) return role === 'admin' ? r.fulfill({ json: m[2] === 'settlements' ? settlements(m[1]) : hubInvoices(m[1]) }) : r.fulfill({ status: 403, json: { code: 'forbidden' } });
    m = /^\/api\/admin\/workspaces\/accounting\/market\/([A-Z]{2})(?:\/journal\/(\w+))?$/.exec(p);
    if (m) {
      if (!ms && role !== 'admin' && role !== 'agent_relais') return r.fulfill({ status: 403, json: { code: 'forbidden' } });
      if (!m[2]) return r.fulfill({ json: workspace(m[1]) });
      if (role === 'agent_relais') return r.fulfill({ status: 403, json: { error: 'Le journal financier n’est pas accessible à ce rôle.' } });
      return r.fulfill({ json: { summary: journalSummary, movements: journalMovements, documents: journalDocuments, reconciliation: journalReconciliation }[m[2]]() });
    }
    if (p === '/api/admin/finance/stripe-proofs') return role === 'admin' ? r.fulfill({ json: stripeProofs() }) : r.fulfill({ status: 403, json: { code: 'forbidden' } });
    return r.fulfill({ status: 404, body: '' });
  });
  await page.goto(ORIGIN + '/dashboards/v43/' + kind + '/index.html', { waitUntil: 'domcontentloaded' });
}
module.exports = { mount, costCenters, hubInvoices, workspace, journalSummary, journalMovements, journalDocuments, journalReconciliation, settlements, stripeProofs, ORIGIN };
