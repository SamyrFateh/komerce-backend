/**
 * Adaptateur Finance & comptabilité V43 : lectures serveur -> état d'affichage. Fonction pure `build*`, lectures GET seules dans `load*`.
 * Lectures : /api/admin/workspaces/accounting/market/:code (flux, garde, dépôts, rapprochement, factures) et /journal/{summary,movements,documents,reconciliation} ;
 * /api/admin/market-settlements/markets/:code/{settlements,hub-invoices} ; /api/admin/finance/stripe-proofs (PSP, admin). Les lectures de caisse /api/cash/collections|deposits
 * sont les mêmes services que le workspace accounting (déjà projetés par marché) : non rappelées ici.
 * ECO reste l'autorité des coûts : Finance les lit (liens, catégories du journal), ne les recalcule pas. Aucun calcul : somme, FX et écart viennent du serveur.
 * Une donnée indisponible ou un refus = null (« Non disponible »), jamais zéro ni conforme. Contrat de champs : tests/unit/v43-finance-adapter-contract.test.js.
 */
(function (root) {
  'use strict';
  const WS = '/api/admin/workspaces/accounting/market/';
  const SETTLE = '/api/admin/market-settlements/markets/';
  const nz = v => (v === undefined || v === '' ? null : v);
  /** Périmètres lisibles : admin = marchés affectés ; responsable marché = finance.read ; agent relais = le marché de son relais (cash seul). */
  function scopesFor($caps) {
    if (!$caps || !($caps.destinations || []).includes('cash')) return [];
    if ($caps.role === 'admin') return ($caps.markets || []).map($mk => $mk.market_code);
    if ($caps.role === 'market_operator') return ($caps.markets || []).filter($mk => ($mk.capabilities || []).includes('finance.read')).map($mk => $mk.market_code);
    if ($caps.role === 'finance') return Array.isArray($caps.financeMarkets) ? [...new Set($caps.financeMarkets)] : [];
    if ($caps.role === 'agent_relais') return $caps.relay && $caps.relay.market_code ? [$caps.relay.market_code] : [];
    return [];
  }
  /** « Groupe » : lecture serveur globale, réservée à l'administration centrale. */
  const viewScopes = $caps => { const scopes = scopesFor($caps); return scopes.length && $caps.role === 'admin' && $caps.central === true ? ['ALL', ...scopes] : scopes; };
  /** Lectures permises par rôle (miroir des gardes serveur) : le journal est refusé à l'agent relais, règlements et PSP à la finance centrale (admin). */
  const rightsOf = role => ({ journal: role !== 'agent_relais', central: role === 'admin' });
  const canPost = caps => caps?.role === 'finance' && caps.financePosting === true && caps.destinations?.includes('cash');
  const money = ($v, cur) => ($v == null ? null : { amount: String($v), currency: cur || null });
  function workspace($w) {
    if (!$w) return null;
    const $s = $w.summary || {}, $r = $w.reconciliation || {}, $cu = $w.custody || {};
    // Devise du marché fournie par le serveur (`*_local`) ; sinon le grand livre KMF, annoncé comme tel.
    const loc = $w.local_currency && $w.local_currency !== 'KMF' ? $w.local_currency : null;
    const cash = (row, field) => { const local = loc ? row[field.replace(/_kmf$/, '_local')] : null; return local == null ? money(row[field], 'KMF') : money(local, loc); };
    return {
      market: $w.scope ? nz($w.scope.code) : null, marketName: $w.scope ? nz($w.scope.name) : null, relayScoped: $w.scope?.relay_scoped===true, period: $w.filters ? { from: nz($w.filters.from), to: nz($w.filters.to) } : null,
      summary: { expected: cash($s, 'expected_kmf'), collected: cash($s, 'collected_kmf'), held: cash($s, 'held_kmf'), closed: cash($s, 'closed_kmf'), uncollected: cash($s, 'uncollected_kmf'),
        transfersToAct: nz($s.transfers_to_act), overCeiling: nz($s.holders_over_ceiling), overdue: nz($s.holders_overdue), legacy: nz($s.legacy_to_regularize), pending: nz($s.pending_deposits), disputed: nz($s.disputed_deposits), uncollectedOrders: nz($s.uncollected_orders), invoices: nz($s.invoices) },
      reconciliation: { expected: cash($r, 'expected_kmf'), collected: cash($r, 'collected_kmf'), gap: cash($r, 'gap_collection_kmf'), held: cash($r, 'held_kmf'), closed: cash($r, 'closed_kmf'), lost: cash($r, 'lost_kmf'), awaiting: cash($r, 'awaiting_reply_kmf') },
      holders: ($cu.holders || []).map($h => ({ name: nz($h.full_name), role: nz($h.role), balance: cash($h, 'balance_kmf'), since: nz($h.since), overCeiling: $h.over_ceiling === true, overdue: $h.overdue === true })),
      transfers: ($cu.transfers || []).map($t => ({ ref: nz($t.deposit_ref), kind: nz($t.movement_kind), status: nz($t.state), amount: cash($t, 'amount_kmf'), received: cash($t, 'received_net_kmf'), controlled: cash($t, 'controlled_net_kmf'), discrepancy: cash($t, 'discrepancy_kmf'), at: nz($t.deposited_at), from: nz($t.remitter_name), to: nz($t.recipient_name), destination: nz($t.destination_label), proof: nz($t.proof_ref), refusal: nz($t.refusal_reason) })),
      deposits: ($w.deposits || []).map($d => ({ ref: nz($d.deposit_ref), amount: cash($d, 'amount_kmf'), method: nz($d.deposit_method), status: nz($d.status), at: nz($d.deposited_at), relay: nz($d.relais_name), agent: nz($d.agent_name) })),
      collections: ($w.collections || []).map($c => ({ order: nz($c.order_ref), amount: cash($c, 'amount_kmf'), at: nz($c.confirmed_at), relay: nz($c.relais_name) })),
      uncollected: ($w.uncollected || []).map($u => ({ order: nz($u.order_ref), amount: cash($u, 'total_kmf'), status: nz($u.status), at: nz($u.created_at), relay: nz($u.relais_name) })),
      invoices: ($w.invoices || []).map($i => ({ number: nz($i.invoice_number), order: nz($i.order_ref), kmf: cash($i, 'total_kmf'), eur: money($i.total_eur, 'EUR'), mode: nz($i.payment_mode), status: nz($i.payment_status), at: nz($i.created_at) })),
    };
  }
  const native = $l => ($l.native || []).map($n => ({ currency: nz($n.currency), total: nz($n.total) }));
  function journal({ summary, movements, documents, reconciliation }) {
    return {
      summary: summary ? { complete: summary.eur_complete === true, unavailable: nz(summary.eur_unavailable_movements), empty: summary.journal_empty === true, lastProjectedAt: nz(summary.last_projected_at),
        lines: (summary.lines || []).map($l => ({ direction: nz($l.direction), label: nz($l.label), state: nz($l.state_label), movements: nz($l.movements), eur: nz($l.eur_total), unavailable: nz($l.eur_unavailable), native: native($l) })),
        levels: (summary.cost_levels || []).map($c => ({ level: nz($c.level), label: nz($c.label), sourceMissing: $c.source_missing === true, states: $c.states || [] })),
        supplierRemaining: (summary.supplier_remaining_native || []).map($n => ({ currency: nz($n.currency), amount: nz($n.remaining_native) })) } : null,
      movements: movements ? { total: nz(movements.total), rows: (movements.rows || []).map($m => ({ id: $m.id, label: nz($m.label), state: nz($m.state_label), direction: nz($m.direction), native: money($m.amount_native, $m.currency), eur: nz($m.amount_eur), fx: nz($m.fx_status), at: nz($m.occurred_at), reference: nz($m.reference), documents: nz($m.documents) })) } : null,
      documents: documents ? { documents: (documents.documents || []).map($d => ({ kind: nz($d.doc_kind), ref: nz($d.doc_ref), label: nz($d.label), native: money($d.amount_native, $d.currency), at: nz($d.occurred_at), movement: $d.movement_id })),
        missing: (documents.missing_documents || []).map($d => ({ label: nz($d.label), native: money($d.amount_native, $d.currency), at: nz($d.occurred_at), reference: nz($d.reference), movement: $d.movement_id })) } : null,
      reconciliation: reconciliation ? { ok: reconciliation.ok === true, checks: (reconciliation.checks || []).map($c => ({ name: nz($c.label), ok: $c.ok === true, journal: nz($c.journal), source: nz($c.source) })) } : null,
    };
  }
  function settlements($r) {
    if (!$r) return null;
    return { currency: $r.market ? nz($r.market.currency) : null, rows: ($r.settlements || []).map($x => ({ id: $x.id, amount: money($x.amount, $x.currency), status: nz($x.status), source: nz($x.source), reference: nz($x.source_reference), requestedAt: nz($x.requested_at), paidAt: nz($x.paid_at), paymentReference: nz($x.payment_reference), receivedAt: nz($x.received_at) })) };
  }
  function hubInvoice($b) {
    if (!$b) return null;
    const $v = $b.invoice || null, $t = $b.statement || null, $l = $b.local_currency_projection || null;
    // Hors Comores : montants dans la monnaie du marché, projetés par le serveur.
    const shown = v => (v == null ? null : $l ? nz($l.amounts?.[String(v)]) : v);
    return { currency: $l ? $l.currency : 'KMF', invoice: $v ? { status: nz($v.status), amountKmf: nz(shown($v.amount_kmf)), paidAt: nz($v.paid_at), reference: nz($v.payment_reference), outstanding: $v.balance ? nz(shown($v.balance.hub_receivable_kmf)) : null } : null,
      statement: $t ? { totalKmf: nz(shown($t.total_kmf)), coverage: $t.coverage ? nz($t.coverage.status) : null, truncated: $t.truncated === true } : null, canIssue: $b.can_issue === true };
  }
  /** Preuves PSP : on ne conserve que la référence, les montants et l'état déclaré par le PSP ; noms, e-mails et derniers chiffres de carte ne sont pas projetés. */
  function psp($p, market) {
    if (!$p || $p.market!==market || $p.period_basis!=='order_created_at_utc' || $p.amount_basis!=='stored_order_amounts') return null;
    return { month: nz($p.month), year: nz($p.year), count: nz($p.count), page: nz($p.page), limit: nz($p.limit), totalCount: nz($p.total_count), totalPages: nz($p.total_pages), totalEur: nz($p.total_eur), totalKmf: nz($p.total_kmf), rows: ($p.transactions || []).map($tx => ({ reference: nz($tx.komerce_reference), eur: nz($tx.amount_eur), kmf: nz($tx.amount_kmf), at: nz($tx.created_at), status: nz($tx.stripe_status), pspEur: nz($tx.stripe_amount_eur), error: $tx.stripe_error ? true : false })) };
  }
  // Journal propriétaire : sous-total documenté, jamais assimilé au cash gardé.
  function customerCash($fin) {
    const $net = $fin && $fin.customer_cash;
    // Journal lu, aucun encaissement dedans : ce n'est ni une lecture absente, ni un zéro attesté.
    if ($net && $net.available === false && $net.reason === 'no_documented_customer_cash') return { native: [], eur: null, partial: false, coverage: null, empty: true };
    if (!$net || $net.available !== true) return null;
    return { native: ($net.native_net || []).map($nn => money($nn.total, $nn.currency)), eur: nz($net.eur_net), partial: $net.eur_partial === true, coverage: nz($net.coverage) };
  }
  // Les remboursements finalisés ne sont ni des demandes ni des obligations
  // réservées. Les montants KMF sont la base diagnostique du serveur, pas la
  // devise native du paiement. Ne jamais convertir ni totaliser dans le front.
  function refundRead(fin, market) {
    if (fin?.scope?.mode !== 'market' || fin.scope.market?.code !== market || fin.data_quality?.scope_enforced !== true) return null;
    const r = fin.refunds, p = fin.period_definition;
    const validMoney = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
    if (!r || !p || p.days !== 30 || typeof p.from !== 'string' || typeof p.to !== 'string' ||
      !Number.isInteger(r.count) || r.count < 0 || !validMoney(r.total_kmf) ||
      !Array.isArray(r.recent) || r.recent.length > 20 || r.recent.length > r.count ||
      r.recent.some(x => !x || typeof x.order_reference !== 'string' || !validMoney(x.amount_kmf) ||
        typeof x.refund_method !== 'string' || typeof x.completed_at !== 'string')) return null;
    // Monnaie du marché telle que projetée par le serveur (`display_amounts`) ; à défaut la base, annoncée comme telle.
    const currency = fin.scope.market.currency, shown = (node, key) => node.display_amounts?.currency === currency ? node.display_amounts.values?.[key] : null;
    const local = !!currency && currency !== 'KMF' && shown(r, 'total_kmf') != null && r.recent.every(x => shown(x, 'amount_kmf') != null);
    const amount = (node, key) => local ? money(shown(node, key), currency) : money(node[key], 'KMF');
    return { count: r.count, currency: local ? currency : 'KMF', total: amount(r, 'total_kmf'), from: p.from, to: p.to, timezone: p.timezone || null,
      rows: r.recent.map(x => ({ order: x.order_reference, amount: amount(x, 'amount_kmf'), method: x.refund_method, at: x.completed_at })) };
  }
  function economicClosing(fin, market) {
    if (fin?.scope?.mode !== 'market' || fin.scope.market?.code !== market || fin.data_quality?.scope_enforced !== true) return null;
    const q = fin.economic_period_result?.data_quality;
    if (q?.metric_id !== 'eco.period_result' || typeof q.status !== 'string' || typeof q.period_start !== 'string' || !/^\d{4}-\d{2}-01$/.test(q.period_start)) return null;
    return { status: q.status, periodStart: q.period_start };
  }
  function build({ caps, market, data }) {
    const $caps = caps || {}, scopes = viewScopes($caps);
    const queueOnly = scopes.length === 0 && market === 'ALL' && canPost($caps);
    if (!scopes.length && !queueOnly) return { denied: true };
    if (!queueOnly && !scopes.includes(market)) return { denied: true, reason: 'scope', scopes };
    const d = data || {};
    if(d.workspace&&(d.workspace.scope?.code!==market||
      ($caps.role==='agent_relais' ? d.workspace.scope.relay_scoped!==true : d.workspace.scope.relay_scoped===true)))
      return {denied:true,reason:'workspace_scope',scopes};
    return { denied: false, role: $caps.role, scopes, market, rights: queueOnly ? { journal: false, central: false } : rightsOf($caps.role), workspace: workspace(d.workspace), customerCash: customerCash(d.finance), byMarket: market === 'ALL' && d.byMarket ? d.byMarket.map(x => ({ code: x.code, cash: customerCash(x.finance), refunds: refundRead(x.finance, x.code) })) : null, refunds: !queueOnly && rightsOf($caps.role).journal ? refundRead(d.finance, market) : null, economicClosing: !queueOnly && rightsOf($caps.role).journal ? economicClosing(d.finance, market) : null, journal: journal(d), settlements: settlements(d.settlements), hubInvoice: hubInvoice(d.hubInvoice), psp: $caps.role==='admin'?psp(d.psp,market):null, loaded: Object.keys(d).filter(k => d[k]) };
  }
  async function optional(fetchJson, u) { try { return await fetchJson(u); } catch (e) { if (e && [400, 401, 403, 404, 409].includes(e.status)) return null; throw e; } }
  const monthBounds = now => { const y = now.getUTCFullYear(), m = now.getUTCMonth(); const f = d => d.toISOString().slice(0, 10); return { from: f(new Date(Date.UTC(y, m, 1))), to: f(new Date(Date.UTC(y, m + 1, 1))), month: m + 1, year: y }; };
  /** Chargement initial : capacités puis workspace du marché choisi (un seul appel) ; un marché hors périmètre n'appelle rien. */
  async function load(fetchJson, { market } = {}) {
    const caps = await fetchJson('/api/market-delegation/session/capabilities');
    const scopes = viewScopes(caps);
    if (!scopes.length) {
      if (!market && canPost(caps)) return { ...build({ caps, market: 'ALL', data: {} }), caps, data: {} };
      return { denied: true, caps, data: {} };
    }
    const code = market || scopesFor(caps)[0];
    if (!scopes.includes(code)) return { ...build({ caps, market: code }), caps, data: {} };
    if (code === 'ALL') {
      const url = c => '/api/admin/dashboard/finance' + (c ? '/market/' + encodeURIComponent(c) : '') + '?period=30';
      const [finance, ...markets] = await Promise.all([optional(fetchJson, url(null)), ...scopesFor(caps).map(c => optional(fetchJson, url(c)))]);
      const data = { workspace: null, finance, byMarket: scopesFor(caps).map((c, i) => ({ code: c, finance: markets[i] })) };
      return { ...build({ caps, market: code, data }), caps, data };
    }
    const encoded = encodeURIComponent(code);
    const data = { workspace: await optional(fetchJson, WS + encoded) };
    // Le relais n'a pas accès au journal. Ne pas appeler la projection Finance pour ce rôle.
    if (rightsOf(caps.role).journal) {
      data.finance = await optional(fetchJson, '/api/admin/dashboard/finance/market/' + encoded + '?period=30');
    }
    return { ...build({ caps, market: code, data }), caps, data };
  }
  /** Lecture d'un onglet à la demande (GET), uniquement ce que le rôle peut lire ; le résultat complète `data`. */
  async function loadTab(fetchJson, rs, tabName, now, { page = 1 } = {}) {
    if (!rs || rs.denied || rs.market === 'ALL') return rs;
    const tab = { 'Détail PSP': 'PSP', 'Détail des rapprochements': 'Rapprochements', 'Détail de la refacturation': 'Factures internes Hub' }[tabName] || tabName;
    const code = encodeURIComponent(rs.market), data = { ...rs.data }, r = rs.rights;
    const j = v => optional(fetchJson, WS + code + '/journal/' + v);
    if (tab === 'Journal & pièces' && r.journal) { [data.summary, data.movements, data.documents] = await Promise.all([j('summary'), j('movements?limit=50'), j('documents')]); }
    if (['Rapprochements', 'Clôtures & exports'].includes(tab) && r.journal) {
      data.reconciliation = null;
      data.reconciliation = await j('reconciliation');
    }
    if (tab === 'À valider' && r.central) data.settlements = await optional(fetchJson, SETTLE + code + '/settlements');
    if (tab === 'Factures internes Hub' && r.central) { const b = monthBounds(now || new Date()); data.hubInvoice = await optional(fetchJson, SETTLE + code + '/hub-invoices?from=' + b.from + '&to=' + b.to); }
    if (tab === 'PSP' && r.central) { const b = monthBounds(now || new Date()); data.psp = null; const p = await optional(fetchJson, '/api/admin/finance/stripe-proofs?month=' + b.month + '&year=' + b.year + '&page=' + page + '&limit=25&market='+code); if(p?.month===b.month&&p.year===b.year&&p.page===page)data.psp=p; }
    return { ...build({ caps: rs.caps, market: rs.market, data }), caps: rs.caps, data };
  }
  const api = { build, load, loadTab, scopesFor, rightsOf, refundRead, economicClosing };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43FinanceAdapter = api;
})(typeof window !== 'undefined' ? window : globalThis);
