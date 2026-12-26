/**
 * Lecteurs purs de Supervision des opérations V43 : environnement `E` du module extrait (ops-reference.js). Ils PROJETTENT l'état de l'adaptateur vers les noms
 * que le rendu de la référence attend. Aucun calcul métier : les compteurs sont ceux du recensement serveur (regroupés par la table de phases de la référence,
 * sans autre opération) ; un indicateur absent = « Non disponible », jamais zéro.
 */
(function (root) {
  'use strict';
  const NP = 'Non disponible';
  /** @param {object} S état de l'adaptateur  @param {object} h { esc }  @param {string} label libellé du périmètre */
  function make(S, h, label) {
    const cells = (S.chain && S.chain.census && S.chain.census.cells) || null;
    const value = k => ({ active: S.chain && S.chain.total, transit: S.kpis && S.kpis.transit, available: S.kpis && S.kpis.available, pendingCash: S.pendingCash })[k];
    const env = {
      NP, role: S.role, market: S.market, period: '30 jours', rights: { [S.role]: S.caps ? (S.caps.destinations || []).concat(S.caps.contextual || []) : [] },
      markets: { [S.market]: [label, ''] }, visible: [S.market], scopeLabel: () => h.esc(label) + (S.scope && S.scope.currency ? ' · ' + h.esc(S.scope.currency) : ''), kpiFreshness: () => '',
      phases: () => [],
      /** Nombre de commandes d'une phase / d'un état : lecture du recensement serveur (cellules étape x état) ; recensement indisponible = « Non disponible ». */
      count: (ph, hl) => {
        // Marché sans commande active : le serveur affirme total = 0 sans joindre de recensement. C'est un vrai zéro.
        if (!cells && S.chain && S.chain.total === 0) return 0;
        if (!cells) return NP;
        const steps = ph ? (env.phases().find(p => p[0] === ph) || [0, 0, []])[2].map(a => a[0]) : env.phases().flatMap(p => p[2]).map(a => a[0]);
        let n = 0;
        for (const k of steps) for (const [state, c] of Object.entries(cells[k] || {})) if (!hl || state === hl) n += c;
        return n;
      },
      total: () => (S.chain && S.chain.total != null ? S.chain.total : NP),
      rows: (ph, hl) => (S.drill && (S.drill.phase || null) === (ph || null) && (S.drill.health || null) === (hl || null) ? S.drill.rows.map(r => ({ ...r, market: S.market, age: NP, cause: r.cause || (r.health === 'GREEN' ? 'Aucun signal ouvert' : NP) })) : []),
      has: k => value(k) != null,
      metric: k => (value(k) == null ? NP : String(value(k)))
    };
    return env;
  }
  const api = { make, NP };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43OpsReader = api;
})(typeof window !== 'undefined' ? window : globalThis);
