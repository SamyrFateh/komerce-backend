/**
 * Session de remise client V35 (lot C) : état d'AFFICHAGE gardé en MÉMOIRE DE LA PAGE seulement. Le GET reprend une session dont l'identifiant est encore connu ; aucun mécanisme de découverte après rechargement.
 * L'identifiant de session et les compteurs par commande viennent UNIQUEMENT des réponses serveur (client-session/open puis scan) ; « préparer » ne garde que la commande choisie.
 * Le code client n'est jamais conservé ici (lu dans le champ de la maquette au moment de l'envoi, puis vidé).
 */
(function (root) {
  'use strict';
  let S = null;
  const sum = k => (S ? S.orders.reduce((n, o) => n + (Number(o[k]) || 0), 0) : 0);
  const api = {
    prepare: ref => { S = { ref, authorized: false, id: null, orders: [] }; },
    opened: (id, orders) => { if (S) { S.id = id; S.authorized = true; S.orders = Array.isArray(orders) ? orders : []; } },
    update: orders => { if (S && Array.isArray(orders)) S.orders = orders; },
    suspend: () => { if (S) { S.authorized = false; S.orders = []; } },
    restore: orders => { if (S && S.id && Array.isArray(orders)) { S.orders = orders; S.authorized = true; } },
    clear: () => { S = null; },
    id: () => (S && S.id) || null,
    active: () => !!S,
    authorized: () => !!(S && S.authorized),
    view: () => (S ? { ref: S.ref, authorized: S.authorized } : null),
    scanned: () => sum('scanned'),
    total: () => sum('available'),
    refs: () => (S ? (S.authorized ? S.orders.map(o => o.reference) : [S.ref]) : []),
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43RelaySession = api;
})(typeof window !== 'undefined' ? window : globalThis);
