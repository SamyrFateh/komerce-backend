/**
 * Lecteurs purs du Comptoir Relais V43 : environnement `E` du module extrait (relay-reference.js). Ils PROJETTENT les lectures V35 déjà portées par
 * INIT._relay (relay-adapter.js) vers les noms que le rendu de la référence attend (KOMBOX, article, remise). Aucun calcul métier : un indicateur
 * absent du serveur est « Non projeté ». Pas d'identifiant d'unité physique côté serveur : aucun QR n'est dessiné pour un article.
 */
(function (root) {
  'use strict';
  const NP = 'Non projeté';
  /** @param {object} R INIT._relay  @param {object} h primitives du moteur (esc, btn, stateTag, qrButton, v43Nav)  @param {string} tab 'tri' | 'pickup' */
  function make(R, h, tab) {
    const esc = h.esc, orders = R.orders || [];
    const K = R.kombox || { read: false, markets: {} };
    const boxes = [];
    for (const [code, m] of Object.entries(K.markets || {})) if (m) for (const s of m.shipments) for (const b of s.boxes) {
      const received = s.stage === 'relay_received';
      const units = [];
      for (const o of b.orders) o.items.forEach((i, k) => units.push({ key: b.ref + '|' + o.ref + '|' + k, product: i.product, order: o.ref, relaySorted: i.received != null, relayPickup: i.handed > 0, boxDone: received, box: b.ref, missing: i.missing }));
      boxes.push({ id: b.ref, ship: s.reference, market: code, arrival: s.receivable === true, relayReceipt: received, relayDone: received, stage: s.stage, units });
    }
    const rowOf = ref => orders.find(o => o.ref === ref);
    const unitsOf = ref => boxes.flatMap(b => b.units).filter(u => u.order === ref);
    return {
      NP, esc, btn: h.btn, stateTag: h.stateTag, tab: () => tab, nav: () => h.v43Nav(), label: () => R.label || NP, active: () => null,
      boxes: () => boxes, boxContents: b => b.units, relayOrder: u => u.order, departed: () => true,
      available: u => !!(u.relaySorted && u.boxDone && !u.relayPickup),
      physical: () => (!boxes.length ? Array(6).fill('future') : [...Array(5).fill('done'), boxes.every(b => b.relayReceipt) ? 'done' : 'active']),
      weight: () => 'poids : ' + NP,
      qrBox: id => h.qrButton(id),
      qrUnit: () => '<span class="muted" data-projection="non-projete">' + NP + '</span>',
      unitCode: () => NP,
      article: u => '<div class="article"><div><b>' + esc(u.product) + '</b></div></div>',
      sortHint: () => '',
      expected: ref => { const r = rowOf(ref); return r && r.facts && r.facts.total != null ? r.facts.total : NP; },
      arrival: ref => { const us = unitsOf(ref); return !us.length ? h.stateTag(NP, '') : us.some(u => u.missing > 0) ? h.stateTag('Arrivée partielle', 'orange') : h.stateTag('Arrivée complète', 'green'); },
      missingLabel: () => NP,
      blocked: ref => { const r = rowOf(ref); return !!r && r.paid === false; },
      noBoxes: () => (K.read && Object.values(K.markets || {}).every(Boolean) ? '<p>Aucun départ confié.</p>' : '<p data-projection="non-projete">Départs confiés : ' + NP + '.</p>'),
      session: () => (root.V43RelaySession ? root.V43RelaySession.view() : null),
      scanned: () => (root.V43RelaySession ? root.V43RelaySession.scanned() : 0),
      sessionTotal: () => (root.V43RelaySession ? root.V43RelaySession.total() : 0),
      sessionRefs: () => (root.V43RelaySession ? root.V43RelaySession.refs() : []),
      sessionRemaining: () => { const s = root.V43RelaySession; return s ? Math.max(0, s.total() - s.scanned()) : 0; },
      sessionProgress: () => { const s = root.V43RelaySession; return s && s.total() > 0 ? Math.max(0, Math.min(100, s.scanned() / s.total() * 100)) : 0; },
      sessionUnits: () => (root.V43RelaySession ? root.V43RelaySession.refs() : []).flatMap(unitsOf).filter(u => u.relaySorted && u.boxDone && !u.relayPickup),
      gesture: label => '<button type="button" disabled data-projection="non-projete" title="Indisponible : geste d’écriture (lot C)">' + esc(label) + '</button>'
    };
  }
  const api = { make, NP };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43RelayReader = api;
})(typeof window !== 'undefined' ? window : globalThis);
