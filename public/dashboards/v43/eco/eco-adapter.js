/**
 * Adaptateur Prix & économie V43 (ECO V13) : lectures serveur -> état d'affichage. Fonction pure `build`, lectures GET seules dans `load`.
 * Autorité : le moteur ECO V13 (GET /api/admin/workspaces/pricing/cost-centers et /market/:code/cost-centers). AUCUN calcul de coût, de marge,
 * de FX ou de consolidation ici : renommage, regroupement et lecture des montants déjà projetés par le serveur (champs `display`, `amounts`).
 * Une donnée indisponible vaut null (« Non disponible »), jamais zéro ni conforme. Le périmètre vient de GET /api/market-delegation/session/capabilities.
 * Refacturation Hub : GET /api/admin/market-settlements/markets/:code/hub-invoices (relevé KMF + équivalents EUR/XAF fournis par le serveur ; admin seul).
 * Toute lecture d'un champ serveur passe par une variable préfixée `$` (contrat : tests/unit/v43-eco-adapter-contract.test.js).
 */
(function (root) {
  'use strict';
  const PRICING = '/api/admin/workspaces/pricing/';
  const STATEMENT = '/api/admin/market-settlements/markets/';
  const nz = v => (v === undefined || v === '' ? null : v);
  const monthStart = d => d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-01';
  /** Les 12 derniers mois (sélecteur de période, aucune donnée métier). */
  function periods(now) { const out = []; for (let i = 0; i < 12; i++) out.push(monthStart(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)))); return out; }
  /** Périmètres autorisés par la projection serveur : admin = groupe + marchés affectés ; responsable marché = marchés portant pricing.read. */
  function scopesFor($caps) {
    if (!$caps || !($caps.destinations || []).includes('eco')) return [];
    if ($caps.role === 'admin') return ['GROUP'].concat(($caps.markets || []).map($mk => $mk.market_code));
    return ($caps.markets || []).filter($mk => ($mk.capabilities || []).includes('pricing.read')).map($mk => $mk.market_code);
  }
  const url = (scope, period) => (scope === 'GROUP' ? PRICING + 'cost-centers?periodStart=' : PRICING + 'market/' + encodeURIComponent(scope) + '/cost-centers?periodStart=') + encodeURIComponent(period);
  const nextMonth = p => monthStart(new Date(Date.UTC(+p.slice(0, 4), +p.slice(5, 7), 1)));

  const summary = $s => $s ? { recordedEur: nz($s.recordedEur), totalEur: nz($s.totalEur), covered: nz($s.coveredPosts), total: nz($s.totalPosts), coveredCommitments: nz($s.coveredCommitments), totalCommitments: nz($s.totalCommitments),
    actualEur: nz($s.recordedActualEur), availableEur: nz($s.recordedAvailableEur), partialAvailableEur: nz($s.partialAvailableEur), status: nz($s.status), amountKmf: nz($s.amountKmf), unmapped: nz($s.unmapped), crossPeriod: nz($s.crossPeriod) } : null;
  const post = $p => ({ id: $p.id, code: $p.code, label: $p.label, nature: nz($p.economic_nature), perimeter: nz($p.allocation_perimeter), basis: nz($p.allocation_basis), sourceStatus: nz($p.referenceSourceStatus),
    budget: $p.budget ? { eur: nz($p.budget.eur), native: nz($p.budget.native), currency: nz($p.budget.currency), revision: nz($p.budget.revision) } : null,
    balance: $p.recordedBalance ? { actualEur: nz($p.recordedBalance.recordedActualEur), availableEur: nz($p.recordedBalance.recordedAvailableEur), status: nz($p.recordedBalance.status) } : null,
    commitments: ($p.commitments || []).map($k => ({ id: $k.id, currency: nz($k.currency), remainingEur: nz($k.remaining_eur), reconcile: $k.requires_reconciliation === true })) });
  const centerOf = ($def, $m) => {
    const $c = ($m.centers || []).find($x => $x.code === $def.code) || null;
    if (!$c) return { code: $def.code, label: $def.label, provisioned: false };
    const posts = ($m.posts || []).filter($p => $p.center_id === $c.id).map(post);
    return { code: $def.code, label: $def.label, provisioned: true, responsible: nz($c.responsible_label), active: $c.is_active !== false, budget: summary($c.budgetSummary), commitments: summary($c.commitmentSummary),
      evidence: summary($c.structureEvidence), balance: summary($c.recordedBalance), posts };
  };
  /** Un montant KMF de l'activité, converti par le serveur (activityCurrencyProjection.amounts) ; absent = null, jamais zéro. */
  const conv = ($cur, kmf) => (kmf == null ? null : { kmf, shown: $cur && $cur.amounts && Object.hasOwn($cur.amounts, kmf) ? $cur.amounts[kmf] : null });
  function activity($m) {
    const $a = $m.activity, $cur = $m.activityCurrencyProjection;
    if (!$a) return null;
    return { coverage: nz($a.coverage), closed: nz($a.physicalClosedCount), financialClosed: nz($a.financialClosedCount), boxes: nz($a.boxCount), expected: nz($a.expectedArticles), received: nz($a.receivedArticles),
      weightKg: nz($a.weightKg), costPerKgCoverage: nz($a.costPerKgCoverage),
      transport: conv($cur, $a.documentedTransportTotalKmf), transportSubtotal: conv($cur, $a.documentedTransportSubtotalKmf), purchase: conv($cur, $a.purchaseKmf),
      coefficient: $a.purchaseTransportObservation ? { value: nz($a.purchaseTransportObservation.coefficient), observations: nz($a.purchaseTransportObservation.observations), coverage: nz($a.purchaseTransportObservation.coverage) } : null,
      shipments: ($a.shipments || []).map($sh => ({ reference: $sh.reference, rail: nz($sh.rail), status: nz($sh.financialStatus), closedAt: nz($sh.physicalClosedAt), boxes: nz($sh.boxCount), expected: nz($sh.expectedArticles), received: nz($sh.receivedArticles),
        weightKg: nz($sh.weightKg), transport: conv($cur, $sh.documentedTransportKmf), purchase: conv($cur, $sh.purchaseKmf) })) };
  }
  function result($m) {
    const $pf = $m.profitability; if (!$pf) return null;
    const $r = $m.scope === 'GROUP' ? $pf.groupPeriodResult : $pf.marketPeriodResult; if (!$r) return null;
    const $d = $r.display || {};
    return { status: nz($r.status), reasons: $r.reasons || [], coveragePercent: nz($r.fixedCoveragePercent), currency: nz($d.currency), fxStatus: nz($d.fxStatus),
      result: nz($d.result), contribution: nz($d.contribution), netSales: nz($d.netSales), variableCost: nz($d.variableCost), actualRisk: nz($d.actualRisk), structure: nz($d.structure),
      legs: ($d.fxLegs || []).map($l => ({ side: nz($l.side), rate: nz($l.rate), from: nz($l.from), to: nz($l.to) })), structureCoverage: nz($pf.structureCoverage) };
  }
  function hub($m) {
    const $h = $m.hubActivity; if (!$h) return null;
    return { status: nz($h.status), budget: summary($h.budgetSummary), commitments: summary($h.commitmentSummary), evidence: summary($h.structureEvidence), balance: summary($h.recordedBalance),
      posts: ($h.posts || []).map($p => ({ id: $p.id, label: $p.label, center: nz($p.centerCode), balance: $p.recordedBalance ? { actualEur: nz($p.recordedBalance.recordedActualEur), status: nz($p.recordedBalance.status) } : null })) };
  }
  function consolidation($m) {
    const $cr = $m.consolidatedReferences; if (!$cr) return null;
    return { status: nz($cr.status), totals: summary($cr.totals), unclassified: summary($cr.unclassified),
      centers: ($cr.centers || []).map($c => ({ code: $c.code, label: $c.label, scopes: $c.sourceScopes || [], budget: summary($c.budgetSummary), commitments: summary($c.commitmentSummary), balance: summary($c.recordedBalance), posts: nz($c.postCount) })) };
  }
  function rules($m) {
    const $ar = $m.allocationReference; if (!$ar) return null;
    return { version: nz($ar.version), status: nz($ar.status), rules: ($ar.rules || []).map($r => ({ center: $r.centerCode, family: $r.family, post: $r.post, mode: $r.mode, target: $r.target, basis: $r.basis, source: $r.source })) };
  }
  /** Relevé de refacturation Hub d'un marché : montants KMF et équivalents EUR/XAF tels que fournis par le serveur. */
  function statement($b) {
    if (!$b) return null;
    const $t = $b.statement || null, $v = $b.invoice || null, $i = $t && $t.informational_totals;
    return { market: $t ? nz($t.market_code) : null, status: $t ? nz($t.status) : null, totalKmf: $t ? nz($t.total_kmf) : null, truncated: !!$t && $t.truncated === true, canIssue: $b.can_issue === true,
      coverage: $t && $t.coverage ? nz($t.coverage.status) : null, fxStatus: $i ? nz($i.status) : null,
      eur: $i && $i.status === 'AVAILABLE' && $i.EUR ? nz($i.EUR.amount) : null, xaf: $i && $i.status === 'AVAILABLE' && $i.XAF ? nz($i.XAF.amount) : null,
      lines: $t ? ($t.lines || []).map($ln => ({ family: nz($ln.charge_family), name: nz($ln.charge_name), amountKmf: nz($ln.amount_kmf), key: nz($ln.allocation_key) })) : [],
      invoice: $v ? { status: nz($v.status), amountKmf: nz($v.amount_kmf), paidAt: nz($v.paid_at), outstanding: $v.balance ? nz($v.balance.hub_receivable_kmf) : null } : null };
  }
  function build({ caps, scope, period, model, billing }) {
    const $caps = caps || {};
    const scopes = scopesFor($caps);
    if (!scopes.length) return { denied: true };
    if (!scopes.includes(scope)) return { denied: true, reason: 'scope', scopes };
    const base = { denied: false, role: $caps.role, scopes, scope, period, canBilling: $caps.role === 'admin' };
    if (!model) return { ...base, unavailable: true };
    const $m = model;
    const definitions = $m.analyticalCenters || [];
    return { ...base, unavailable: false, readOnly: $m.readOnly !== false, coverage: nz($m.actualCoverage), referenceScope: nz($m.referenceScope),
      result: result($m), centers: definitions.map($def => centerOf($def, $m)), totals: { budget: summary($m.budgetSummary), commitments: summary($m.commitmentSummary), balance: summary($m.recordedBalance), evidence: summary($m.structureEvidence) },
      activity: activity($m), hub: hub($m), consolidation: consolidation($m), rules: rules($m), billing: billing || {} };
  }
  async function optional(fetchJson, u) { try { return await fetchJson(u); } catch (e) { if (e && [400, 401, 403, 404, 409].includes(e.status)) return null; throw e; } }
  /** Lectures GET seules ; un refus du serveur sur le périmètre = Non disponible (modèle null), jamais une valeur par défaut. */
  async function load(fetchJson, { scope, period, now } = {}) {
    const caps = await fetchJson('/api/market-delegation/session/capabilities');
    const scopes = scopesFor(caps);
    const list = periods(now || new Date());
    if (!scopes.length) return { denied: true, caps, periods: list };
    const sc = scope || scopes[0], pe = period || list[0];
    if (!scopes.includes(sc)) return { ...build({ caps, scope: sc, period: pe }), caps, periods: list };
    const model = await optional(fetchJson, url(sc, pe));
    return { ...build({ caps, scope: sc, period: pe, model }), caps, periods: list };
  }
  /** Refacturation Hub (admin central) : un relevé par marché affecté, lu à la demande de l'onglet. */
  async function loadBilling(fetchJson, state) {
    if (!state || state.denied || !state.canBilling) return {};
    const codes = state.scope === 'GROUP' ? state.scopes.filter(c => c !== 'GROUP') : [state.scope], out = {};
    for (const code of codes) out[code] = statement(await optional(fetchJson, STATEMENT + encodeURIComponent(code) + '/hub-invoices?from=' + state.period + '&to=' + nextMonth(state.period)));
    return out;
  }
  const api = { build, load, loadBilling, scopesFor, periods, url, statement };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43EcoAdapter = api;
})(typeof window !== 'undefined' ? window : globalThis);
