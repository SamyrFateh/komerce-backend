/**
 * Lecteurs purs de Commerce V43 : environnement `E` du module extrait (commerce-reference.js). Ils PROJETTENT l'état de l'adaptateur vers les noms que le rendu de la référence
 * attend. Aucun calcul : seulement de l'affichage (séparateurs, devise). Une valeur absente = « Non projeté » (ou « Non certifié » pour un indicateur sans lecture), jamais zéro.
 */
(function (root) {
  'use strict';
  const NP = 'Non projeté';
  const fmt = (v, unit) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: unit === 'EUR' ? 2 : 0, minimumFractionDigits: unit === 'EUR' ? 2 : 0 }).format(Number(v)) + (unit ? ' ' + unit : '');
  const utc = iso => { const d = new Date(iso); if (isNaN(d)) return ''; const p = n => String(n).padStart(2, '0'); return p(d.getUTCDate()) + '/' + p(d.getUTCMonth() + 1) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ' UTC'; };
  const NOTE = { complete: 'Cohorte création · comptes identifiés', partial: 'Cohorte création · comptes identifiés, achats anonymes exclus' };
  function make(S, h, label) {
    const k = S.kpis || {}, b = S.buyers;
    const value = key => ({ paid: k.paid && fmt(k.paid.value, k.paid.unit), orders: k.orders, buyers: b && b.paid, pendingPay: null })[key];
    return {
      NP, role: S.role, market: S.market, period: S.period, rights: { [S.role]: S.caps ? (S.caps.destinations || []).concat(S.caps.contextual || []) : [] },
      markets: { [S.market]: [label, ''] }, visible: [S.market], scopeLabel: () => h.esc(label) + (S.scope && S.scope.currency ? ' · ' + h.esc(S.scope.currency) : ''),
      kpiFreshness: () => (S.generatedAt ? ' · ' + utc(S.generatedAt) : ''),
      has: key => value(key) != null,
      metric: key => (value(key) == null ? NP : String(value(key))),
      buyersNote: () => (b && b.paid != null && NOTE[b.completeness]) || 'Cohorte et déduplication non certifiées',
      assortment: () => (S.products ? S.products.map(p => [p.name == null ? NP : p.name, p.quantity == null ? NP : p.quantity, p.revenue ? fmt(p.revenue.value, p.revenue.unit) : NP]) : [[NP, NP, NP]])
    };
  }
  const api = { make, NP, fmt, utc };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43CommerceReader = api;
})(typeof window !== 'undefined' ? window : globalThis);
