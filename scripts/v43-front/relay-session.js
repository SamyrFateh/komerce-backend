/**
 * Session de remise client V35 (lot C) : état d'AFFICHAGE gardé en MÉMOIRE DE LA PAGE seulement. Le GET reprend une session dont l'identifiant est encore connu ; aucun mécanisme de découverte après rechargement.
 * L'identifiant de session et les compteurs par commande viennent UNIQUEMENT des réponses serveur (client-session/open puis scan) ; « préparer » ne garde que la commande choisie.
 * Le code client n'est jamais conservé ici (lu dans le champ de la maquette au moment de l'envoi, puis vidé).
 */
(function (root) {
  'use strict';
  let S = null;
  const sum = k => (S ? S.orders.reduce((n, o) => n + (Number(o[k]) || 0), 0) : 0);
  /** Lettre de zone d'une commande ou d'un article (référence V2) ; une ancienne référence n'en a pas, on n'en invente pas. */
  const letterOf = ref => /^[A-Z]{2}-[A-Z]{2}(?:0[1-9]|[1-9][0-9])-([A-Z])[A-HJ-NP-Z2-9]{4}[0-9]{2}$/.exec(ref || '')?.[1] || null;
  const api = {
    letterOf,
    prepare: ref => { S = { ref, authorized: false, id: null, orders: [] }; },
    opened: (id, orders) => { if (S) {
      S.id = id; S.authorized = true; S.waiting = false; S.note = ''; S.orders = Array.isArray(orders) ? orders : [];
      // Le code désigne le client : si l'agent avait ouvert un autre dossier, l'écran suit la commande reconnue par le serveur.
      const refs = S.orders.map(o => o.reference).filter(Boolean); if (refs.length && !refs.includes(S.ref)) S.ref = refs[0];
    } },
    update: orders => { if (S && Array.isArray(orders)) S.orders = orders; },
    suspend: () => { if (S) { S.authorized = false; S.waiting = false; S.orders = []; } },
    // Serveur momentanément occupé : la remise reste affichée, aucun geste n'est permis avant la relecture.
    hold: () => { if (S && S.id && S.authorized) S.waiting = true; },
    waiting: () => !!(S && S.waiting),
    // Message utile à l'agent, gardé à l'écran tant que la situation dure (le bandeau passager disparaît en 4 secondes).
    note: text => { if (S) S.note = text || ''; },
    restore: orders => { if (S && S.id && Array.isArray(orders)) { S.orders = orders; S.authorized = true; S.waiting = false; S.note = ''; } },
    clear: () => { S = null; },
    id: () => (S && S.id) || null,
    active: () => !!S,
    authorized: () => !!(S && S.authorized && !S.waiting),
    view: () => (S ? { ref: S.ref, authorized: S.authorized, ...(S.waiting ? { waiting: true } : {}), ...(S.note ? { note: S.note } : {}), ...(S.id && !S.authorized ? { resume: true } : {}) } : null),
    scanned: () => sum('scanned'),
    total: () => sum('available'),
    refs: () => (S ? (S.authorized ? S.orders.map(o => o.reference) : [S.ref]) : []),
    // Presentation only: expose existing authorized article references, never derive ordinals from quantities.
    pickupDisplay: () => S?.authorized ? S.orders.flatMap(order => {
      const ref=order.reference;
      if(typeof ref!=='string')return [];
      const valid=order.reference_version===2&&/^[A-Z]{2}-[A-Z]{2}(?:0[1-9]|[1-9][0-9])-[A-Z][A-HJ-NP-Z2-9]{4}00$/.test(ref);
      const letter=valid?ref.split('-')[2][0]:null;
      const rows=valid&&Array.isArray(order.article_references)?order.article_references.filter(u=>typeof u.article_reference==='string'&&/^(?:0[1-9]|[1-9][0-9])$/.test(u.article_reference.slice(-2))&&u.article_reference.slice(0,-2)+'00'===ref).map(u=>({ref:u.article_reference,letter,projected:true,selected:typeof u.selected==='boolean'?u.selected:null})):[];
      return rows.length?rows:[{ref,letter,projected:false,selected:null}];
    }).sort((a,b)=>(a.letter||'~').localeCompare(b.letter||'~')||a.ref.localeCompare(b.ref)) : [],
    // Exact local article attestations are only projected from the authorized
    // server session. No ordinal guessed from counts or from the scanner.
    localUnits: () => S?.authorized ? api.localUnitsOf(S.orders) : [],
    localUnitsOf: orders => (Array.isArray(orders) ? orders : []).flatMap(order => {
      if (order.reference_version !== 2 || !Array.isArray(order.article_references)) return [];
      return order.article_references.filter(unit => unit.local_unit === true
        && typeof unit.article_reference === 'string'
        && /^[A-Z]{2}-[A-Z]{2}(?:0[1-9]|[1-9][0-9])-[A-Z][A-HJ-NP-Z2-9]{4}(?:0[1-9]|[1-9][0-9])$/.test(unit.article_reference)
        && order.reference === unit.article_reference.slice(0,-2)+'00'
        && typeof unit.selected === 'boolean')
        .map(unit => ({ref:unit.article_reference,selected:unit.selected}));
    }),
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43RelaySession = api;
})(typeof window !== 'undefined' ? window : globalThis);
