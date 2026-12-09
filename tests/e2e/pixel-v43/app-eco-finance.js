/**
 * Fixtures API (tests uniquement ; ECO dérivée du seed de la maquette) et montage de Prix & économie et de Finance & comptabilité V43 (/dashboards/v43/eco|finance/) sur une API simulée en lecture seule.
 * Toute clé de ces fixtures doit exister dans le sérialiseur serveur (tests/unit/v43-eco-adapter-contract.test.js, v43-finance-adapter-contract.test.js).
 */
'use strict';
const path = require('path');
const { capsResponse } = require('../v43-capabilities-fixture');
const V43 = path.join(__dirname, '..', '..', '..', 'public', 'dashboards', 'v43');
const ORIGIN = 'http://komerce.test';
// Prix & économie : la fixture est dérivée du seed de la maquette ECO V13 (fixtures/eco-seed.json -> seed-eco.js), au format des réponses serveur.
const { costCenters, hubInvoices } = require('./seed-eco');

const workspace = (code, relayScoped=false) => ({ scope: { code, name: 'Marché ' + code, ...(relayScoped?{relay_scoped:true}:{}) }, filters: { from: '2026-11-01', to: '2026-11-30', hours: 48 },
  summary: { expected_kmf: 500000, collected_kmf: 400000, held_kmf: 150000, closed_kmf: 100000, transfers_to_act: 1, holders_over_ceiling: 0, holders_overdue: 1, legacy_to_regularize: 0, legacy_to_regularize_kmf: 0, pending_deposits: 1, disputed_deposits: 0, uncollected_orders: 1, uncollected_kmf: 20000, invoices: 1 },
  reconciliation: { period: { from: '2026-11-01', to: '2026-11-30' }, expected_kmf: 500000, expected_count: 10, collected_kmf: 400000, collection_count: 8, gap_collection_kmf: 100000, held_kmf: 150000, closed_kmf: 100000, lost_kmf: 0, awaiting_reply_kmf: 50000 },
  deposits: [{ deposit_ref: 'DEP-1', amount_kmf: 50000, deposit_method: 'bank', reference: 'R', status: 'pending', deposited_at: '2026-11-20T10:00:00Z', agent_name: 'Agent 1', relais_name: 'Relais AJ01' }],
  uncollected: [{ order_ref: 'K-77', total_kmf: 20000, status: 'available', created_at: '2026-11-01T10:00:00Z', relais_name: 'Relais AJ01' }],
  collections: [{ order_ref: 'K-70', amount_kmf: 30000, confirmed_at: '2026-11-18T10:00:00Z', agent_name: 'Agent 1', relais_name: 'Relais AJ01' }],
  invoices: [{ invoice_number: 'FAC-1', order_ref: 'K-70', total_kmf: 30000, total_eur: '61.00', payment_mode: 'cash_relais', payment_status: 'paid', created_at: '2026-11-18T10:00:00Z' }],
  custody: { holders: [{ holder_id: 'h1', full_name: 'Agent 1', role: 'agent_relais', balance_kmf: '150000', since: '2026-11-10T10:00:00Z', over_ceiling: false, overdue: true }],
    transfers: [{ deposit_ref: 'DEP-1', movement_kind: 'TRANSFER', status: 'pending', state: 'DECLARED', received_net_kmf: null, controlled_net_kmf: null, discrepancy_kmf: null, refusal_reason: null, amount_kmf: '50000', deposited_at: '2026-11-20T10:00:00Z', remitter_name: 'Agent 1', recipient_name: 'Responsable', destination_label: 'Banque', proof_ref: null }], legacy_to_regularize: [] } });
const journalSummary = () => ({ basis: 'financial_movements', period_basis: 'occurred_at', lines: [{ direction: 'inflow', category: 'order_payment', label: 'Encaissement client', state: 'settled', state_label: 'Réglé', movements: 3, eur_total: 120, eur_unavailable: 0, native: [{ currency: 'KMF', total: '78000' }] }],
  supplier_remaining_native: [{ currency: 'CNY', remaining_native: '1000' }], cost_levels: [{ level: 'N1', label: 'Achat', source_missing: false, states: [], remaining_native: [] }], eur_unavailable_movements: 0, eur_complete: true, last_projected_at: '2026-11-30T09:00:00Z', journal_empty: false });
const journalMovements = () => ({ total: 1, limit: 50, offset: 0, rows: [{ id: 'm1', source_kind: 'order_payment', facet: 'main', direction: 'inflow', category: 'order_payment', state: 'settled', amount_native: '30000', currency: 'KMF', amount_eur: '61.00', fx_status: 'ok', occurred_at: '2026-11-18T10:00:00Z', reference: 'K-70', documents: 1, label: 'Encaissement client', state_label: 'Réglé' }] });
const journalDocuments = () => ({ documents: [{ doc_kind: 'receipt', doc_ref: 'REC-1', doc_url: null, movement_id: 'm1', category: 'order_payment', state: 'settled', amount_native: '30000', currency: 'KMF', occurred_at: '2026-11-18T10:00:00Z', label: 'Encaissement client' }], missing_documents: [] });
const journalReconciliation = () => ({ ok: true, checks: [{ name: 'order_payments', label: 'Paiements de commandes', journal: 78000, source: 78000, ok: true }] });
const settlements = code => ({ market: { code, name: 'Marché ' + code, currency: 'XAF' }, assignment_id: 'a1', settlements: [{ id: 's1', amount: '100000', currency: 'XAF', source: 'HUB', source_reference: 'REF', status: 'PAID', requested_at: '2026-11-05T10:00:00Z', paid_at: '2026-11-06T10:00:00Z', payment_reference: 'PAY-1', received_at: null }] });
const stripeProofs = (market='CM') => ({ market, period_basis:'order_created_at_utc', amount_basis:'stored_order_amounts', month: 11, year: 2026, count: 1, page: 1, limit: 25, total_count: 1, total_pages: 1, total_eur: 61, total_kmf: 30000, transactions: [{ komerce_reference: 'K-80', stripe_payment_id: 'pi_1', amount_eur: 61, amount_kmf: 30000, created_at: '2026-11-12T10:00:00Z', client_name: 'X', client_email: 'x@example.test', stripe_status: 'succeeded', stripe_amount_eur: 61 }] });

async function mount(page, kind, { role = 'admin', markets = ['CM', 'KM'], memberships = null, relay = null, reads = [], writes = [], deny = {}, models = {}, financeModels = {}, workspaces = {}, proofs = null, caps = {}, entry = null, supplierPayments = [] } = {}) {
  const origin = entry ? ORIGIN.replace(/^http:/, 'https:') : ORIGIN;
  const ms = memberships || (role === 'market_operator' ? markets.map(m => ({ market_code: m, capabilities: ['pricing.read', 'finance.read'] })) : null);
  await page.route(origin + '/**', async r => {
    const u = new URL(r.request().url()), p = u.pathname;
    if (r.request().method() !== 'GET') { writes.push(r.request().method() + ' ' + p); return r.fulfill({ status: 405, body: 'readonly' }); }
    if (p === '/admin') return r.fulfill({ contentType: 'text/html', path: path.join(V43, 'index.html') });
    if (p.startsWith('/dashboards/canonical/')) {
      return r.fulfill({ path: path.join(V43, '../canonical', p.slice('/dashboards/canonical/'.length)) });
    }
    if (p.startsWith('/dashboards/v43/')) return r.fulfill({ path: path.join(V43, p.slice('/dashboards/v43/'.length)) });
    if (p.startsWith('/api/')) reads.push(p + u.search);
    if (p === '/api/auth/me') {
      return r.fulfill({ json: { id: 'f761a3ed-0000-4000-8000-000000000001', role, full_name: 'Session Finance' } });
    }
    if (p === '/api/purchasing/supplier-payments/finance-queue') {
      return role === 'finance' && caps.financePosting === true
        ? r.fulfill({ json: { payments: supplierPayments } })
        : r.fulfill({ status: 403, json: { code: 'forbidden' } });
    }
    if (p === '/api/market-delegation/session/capabilities') { const c = capsResponse(role, { markets, relay, memberships: ms, ...caps }); return r.fulfill({ status: c.status, json: c.json }); }
    if (deny.all || (deny.prefix && p.startsWith(deny.prefix))) return r.fulfill({ status: 403, json: { code: 'forbidden' } });
    const cash = /^\/api\/admin\/dashboard\/finance\/market\/([A-Z]{2})$/.exec(p);
    if (cash) return role === 'agent_relais' ? r.fulfill({ status: 403, json: { code: 'forbidden' } }) : r.fulfill({ json: financeModels[cash[1]] || { customer_cash: { available: false, reason: 'no_documented_customer_cash' } } });
    let m = /^\/api\/admin\/workspaces\/pricing\/(?:market\/([A-Z]{2})\/)?cost-centers$/.exec(p);
    if (m) { const sc = m[1] || 'GROUP'; if (role === 'market_operator' && !m[1]) return r.fulfill({ status: 403, json: { code: 'forbidden' } }); return r.fulfill({ json: models[sc] || costCenters(sc) }); }
    m = /^\/api\/admin\/market-settlements\/markets\/([A-Z]{2})\/(settlements|hub-invoices)$/.exec(p);
    if (m) return role === 'admin' ? r.fulfill({ json: m[2] === 'settlements' ? settlements(m[1]) : hubInvoices(m[1]) }) : r.fulfill({ status: 403, json: { code: 'forbidden' } });
    m = /^\/api\/admin\/workspaces\/accounting\/market\/([A-Z]{2})(?:\/journal\/(\w+))?$/.exec(p);
    if (m) {
      if (role === 'finance' && !caps.financeMarkets?.includes(m[1])) return r.fulfill({ status: 403, json: { code: 'forbidden' } });
      if (!ms && role !== 'admin' && role !== 'agent_relais' && role !== 'finance') return r.fulfill({ status: 403, json: { code: 'forbidden' } });
      if (!m[2]) return r.fulfill({ json: workspaces[m[1]] || workspace(m[1], role==='agent_relais') });
      if (role === 'agent_relais') return r.fulfill({ status: 403, json: { error: 'Le journal financier n’est pas accessible à ce rôle.' } });
      return r.fulfill({ json: { summary: journalSummary, movements: journalMovements, documents: journalDocuments, reconciliation: journalReconciliation }[m[2]]() });
    }
    if (p === '/api/admin/finance/stripe-proofs') return role === 'admin' ? r.fulfill({ json: {...(proofs || stripeProofs(u.searchParams.get('market'))),market:u.searchParams.get('market'),month:Number(u.searchParams.get('month')),year:Number(u.searchParams.get('year'))} }) : r.fulfill({ status: 403, json: { code: 'forbidden' } });
    return r.fulfill({ status: 404, body: '' });
  });
  await page.goto(origin + (entry || '/dashboards/v43/' + kind + '/index.html'), { waitUntil: 'domcontentloaded' });
}
/** Marché à l'état initial du seed de la maquette (scénario de garde sans remise, aucun dépôt ni encaissement) : mêmes clés que le sérialiseur serveur. */
const seedWorkspace = (code, name) => { const w = workspace(code); const z = o => Object.fromEntries(Object.keys(o).map(k => [k, typeof o[k] === 'number' ? 0 : o[k]]));
  return { ...w, scope: { ...w.scope, name }, summary: z(w.summary), reconciliation: { ...z(w.reconciliation), period: w.reconciliation.period }, deposits: [], uncollected: [], collections: [], invoices: [], custody: { holders: [], transfers: [] } }; };
module.exports = { seedWorkspace, mount, costCenters, hubInvoices, workspace, journalSummary, journalMovements, journalDocuments, journalReconciliation, settlements, stripeProofs, ORIGIN };
