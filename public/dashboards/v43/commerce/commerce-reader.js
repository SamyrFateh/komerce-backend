/**
 * Lecteurs purs de Commerce V43 : environnement `E` du module extrait (commerce-reference.js). Ils PROJETTENT l'état de l'adaptateur vers les noms que le rendu de la référence
 * attend. Aucun calcul : seulement de l'affichage (séparateurs, devise). Une valeur absente = « Non disponible » (ou « Non certifié » pour un indicateur sans lecture), jamais zéro.
 */
(function (root) {
  'use strict';
  const NP = 'Non disponible';
  const { fmt, count } = typeof module !== 'undefined' && module.exports ? require('../kpi-money.js') : root.V43KpiMoney;
  const utc = iso => { const d = new Date(iso); if (isNaN(d)) return ''; const p = n => String(n).padStart(2, '0'); return p(d.getDate()) + '/' + p(d.getMonth() + 1) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()); };
  const NOTE = { complete: 'Clients avec un compte', partial: 'Clients identifiés seulement, achats sans compte exclus' };
  function make(S, h, label) {
    const k = S.kpis || {}, b = S.buyers;
    const value = key => ({ paid: k.paid && fmt(k.paid.value, k.paid.unit), orders: count(k.orders), buyers: count(b?.paid), pendingPay: count(S.pendingPayments) })[key];
    return {
      NP, role: S.role, market: S.market, period: S.period, rights: { [S.role]: S.caps ? (S.caps.destinations || []).concat(S.caps.contextual || []) : [] },
      markets: { [S.market]: [label, ''] }, visible: [S.market], scopeLabel: () => h.esc(label) + (S.scope && S.scope.currency ? ' · ' + h.esc(S.scope.currency) : ''),
      kpiFreshness: () => (S.generatedAt ? ' · ' + utc(S.generatedAt) : ''),
      has: key => value(key) != null,
      metric: key => (value(key) == null ? NP : String(value(key))),
      buyersNote: () => (b && count(b.paid) != null && NOTE[b.completeness]) || 'Nombre de clients pas encore vérifié',
      assortment: () => (S.products ? S.products.map(p => [p.name == null ? NP : p.name, count(p.quantity) ?? NP, p.revenue ? (fmt(p.revenue.value, p.revenue.unit) ?? NP) : NP]) : [[NP, NP, NP]])
    };
  }
  const api = { make, NP, fmt, utc };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43CommerceReader = api;
})(typeof window !== 'undefined' ? window : globalThis);
