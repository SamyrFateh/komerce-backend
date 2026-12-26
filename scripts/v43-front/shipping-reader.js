/**
 * Lecteurs purs d'Expéditions & douane V43 : environnement `E` du module extrait (shipping-reference.js). Ils PROJETTENT l'état de l'adaptateur vers les noms que le rendu
 * de la référence attend (commande, marché, unités, jalon, signal, preuve). Aucun calcul métier ; une donnée absente = « Non disponible », jamais zéro.
 * Jalon : colis « shipped » = Transitaire, « in_transit » = Transport, dossier de douane actif = Douane (libellés de la table de phases de la référence).
 */
(function (root) {
  'use strict';
  const NP = 'Non disponible';
  const TRANSITAIRE_HIDDEN = ['Manifestes & preuves', 'Coûts documentés'];
  function make(S, h, label) {
    const rows = () => {
      if (!S.transit) return [];
      const p = (x, stage) => ({ ref: x.order == null ? NP : x.order, market: S.market, units: x.units == null ? NP : x.units, stage, cause: NP, proof: NP });
      const d = S.customs ? S.customs.shipments.filter(x => x.active).map(x => ({ ref: x.ref == null ? NP : x.ref, market: S.market, units: NP, stage: 'CUSTOMS',
        cause: x.held ? (x.holdReason || 'Retenu') : NP, proof: x.journey == null ? NP : x.journey })) : [];
      return S.transit.ready.map(x => p(x, 'FORWARDER')).concat(S.transit.inTransit.map(x => p(x, 'TRANSPORT')), d);
    };
    return {
      NP, role: S.role, market: S.market, tab: '', period: '30 jours', rights: { [S.role]: S.caps ? (S.caps.destinations || []).concat(S.caps.contextual || []) : [] },
      markets: { [S.market]: [label, ''] }, visible: [S.market], scopeLabel: () => h.esc(label) + (S.scope && S.scope.currency ? ' · ' + h.esc(S.scope.currency) : ''),
      hiddenTabs: S.role === 'agent_transitaire' ? TRANSITAIRE_HIDDEN : [], rows
    };
  }
  const api = { make, NP, TRANSITAIRE_HIDDEN };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43ShippingReader = api;
})(typeof window !== 'undefined' ? window : globalThis);
