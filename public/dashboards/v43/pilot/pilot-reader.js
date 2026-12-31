/**
 * Lecteurs purs de Pilotage V43 : environnement `E` du module extrait (pilot-reference.js). Ils PROJETTENT l'état de l'adaptateur vers les noms que le rendu de la référence
 * attend. Aucun calcul métier (la rentabilité est celle d'ECO, lue par le serveur) : seulement de l'affichage (séparateurs, mois en lettres). Une valeur absente = « Non disponible », jamais zéro.
 */
(function (root) {
  'use strict';
  const REASONS = Object.freeze({ SALES_INCOMPLETE: 'des ventes', VARIABLE_COSTS_INCOMPLETE: 'des coûts variables', REFUNDS_INCOMPLETE: 'des remboursements', STRUCTURE_INCOMPLETE: 'les charges de structure', SHIPMENT_CHARGES_PENDING_RECONCILIATION: 'des charges d’expédition à rapprocher', RISK_REVIEW: 'la revue des risques', RISK_REVIEW_INCOMPLETE: 'la revue des risques', PARTIAL_REFERENCE_EVIDENCE: 'des preuves de référence' });
  const NP = 'Non disponible';
  const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const STATUS = { PROVISIONAL: 'provisoire', NOT_RECONCILED: 'non rapproché', MARKET_RESULT_NOT_RECONCILED: 'non rapproché', UNAVAILABLE: NP };
  const { fmt, count } = typeof module !== 'undefined' && module.exports ? require('../kpi-money.js') : root.V43KpiMoney;
  const month = iso => { const m = /^(\d{4})-(\d{2})/.exec(iso || ''); return m ? { name: MONTHS[+m[2] - 1][0].toUpperCase() + MONTHS[+m[2] - 1].slice(1), year: m[1] } : null; };
  const utc = iso => { const d = new Date(iso); if (isNaN(d)) return ''; const p = n => String(n).padStart(2, '0'); return p(d.getUTCDate()) + '/' + p(d.getUTCMonth() + 1) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ' UTC'; };
  function make(S, h, label) {
    const k = S.kpis || {};
    const value = key => ({ paid: k.paid && fmt(k.paid.value, k.paid.unit), result: k.result && k.result.value != null ? fmt(k.result.value, k.result.unit) : null,
      cash: S.cash && fmt(S.cash.value, S.cash.unit), alerts: count(k.alerts?.value), delays: count(k.delays?.value) })[key];
    const st = k.result ? (STATUS[k.result.status] || k.result.status || NP) : NP;
    const all = S.market === 'ALL';
    const rows = new Map((S.comparison || []).map(row => [row.code, row]));
    const visible = all ? S.scopes : [S.market];
    const markets = Object.fromEntries(visible.map(code => {
      const row = rows.get(code);
      return [code, all ? [row?.name || 'Marché ' + code, row?.currency || NP] : [label, S.scope?.currency || NP]];
    }));
    return {
      NP, role: S.role, market: S.market, period: S.period, rights: { [S.role]: S.caps ? (S.caps.destinations || []).concat(S.caps.contextual || []) : [] },
      markets, visible, scopeLabel: () => all ? 'Tous les marchés autorisés' : h.esc(label) + (S.scope && S.scope.currency ? ' · ' + h.esc(S.scope.currency) : ''),
      compareAlerts: code => count(rows.get(code)?.alerts?.value) ?? NP,
      kpiFreshness: () => (S.generatedAt ? ' · ' + utc(S.generatedAt) : ''),
      has: key => value(key) != null,
      metric: key => (value(key) == null ? NP : String(value(key))),
      resultSub: () => { const m = k.result && month(k.result.month); return m ? m.name + ' ' + m.year + ' · ' + st : NP; },
      closureTitle: () => { const m = k.result && month(k.result.month); return m ? m.name + ' : ' + st : NP; },
      closureNote: () => (k.result && k.result.reasons && k.result.reasons.length ? 'Il manque : ' + k.result.reasons.map(r => REASONS[r] || 'un élément à vérifier').join(', ') : NP)
    };
  }
  const api = { make, NP, fmt, utc };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43PilotReader = api;
})(typeof window !== 'undefined' ? window : globalThis);
