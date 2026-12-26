/**
 * Lecteurs purs du Comptoir Relais V43 : environnement `E` du module extrait (relay-reference.js). Ils PROJETTENT les lectures V35 déjà portées par
 * INIT._relay (relay-adapter.js) vers les noms que le rendu de la référence attend (KOMBOX, article, remise). Aucun calcul métier : un indicateur
 * absent du serveur est « Non disponible ». Pas d'identifiant d'unité physique côté serveur : aucun QR n'est dessiné pour un article.
 */
(function (root) {
  'use strict';
  const NP = 'Non disponible';
  /** @param {object} R INIT._relay  @param {object} h primitives du moteur (esc, btn, stateTag, qrButton, v43Nav)  @param {string} tab 'tri' | 'pickup' */
  function make(R, h, tab) {
    const esc = h.esc, orders = R.orders || [];
    const K = R.kombox || { read: false, markets: {} };
    const boxes = [];
    for (const [code, m] of Object.entries(K.markets || {})) if (m) for (const s of m.shipments) for (const b of s.boxes) {
      const lines = b.orders.flatMap(o => o.items);
      // Une expédition peut rester en livraison locale après l'attestation de cette seule KOMBOX.
      const received = lines.length > 0 && lines.every(i => i.received != null);
      const units = [];
      for (const o of b.orders) o.items.forEach((i, k) => units.push({ key: b.ref + '|' + o.ref + '|' + k, product: i.product, order: o.ref, relaySorted: i.received != null, relayPickup: i.handed > 0, boxDone: received && i.received > 0, box: b.ref, missing: i.missing }));
      boxes.push({ id: b.ref, ship: s.reference, market: code, arrival: s.receivable === true, relayReceipt: received, relayDone: received, stage: s.stage, units });
    }
    const d = R.receiptDraft;
    const active = d && boxes.find(b => b.market === d.market && b.ship === d.ship && b.id === d.box && !b.relayDone && b.arrival);
    const draftUnits = active ? d.items.map(i => ({
      product: i.product, order: i.order, draft: true, expected: i.expected,
      scans: d.scans.filter(x => x.itemId === i.itemId).length, repere: i.repere,
      relaySorted: d.scans.filter(x => x.itemId === i.itemId).length === i.expected
    })) : [];
    const rowOf = ref => orders.find(o => o.ref === ref);
    const unitsOf = ref => boxes.flatMap(b => b.units).filter(u => u.order === ref);
    return {
      NP, esc, btn: h.btn, stateTag: h.stateTag, tab: () => tab, nav: () => h.v43Nav(), label: () => R.label || NP, active: () => active ? active.id : null,
      boxes: () => boxes, boxContents: b => b === active ? draftUnits : b.units, relayOrder: u => u.order, departed: () => true,
      available: u => !!(u.relaySorted && u.boxDone && !u.relayPickup),
      physical: () => (!boxes.length ? Array(6).fill('future') : [...Array(5).fill('done'), boxes.every(b => b.relayReceipt) ? 'done' : 'active']),
      weight: () => 'poids : ' + NP,
      qrBox: id => h.qrButton(id),
      qrUnit: () => '<span class="muted" data-projection="non-projete">' + NP + '</span>',
      unitCode: u => u?.draft ? u.scans + ' / ' + u.expected + ' scanné(s)' : NP,
      article: u => '<div class="article"><div><b>' + esc(u.product) + '</b></div></div>',
      sortHint: u => u?.draft ? '<strong class="v44-sort-letter" aria-label="Lettre de tri">'+esc(typeof u.repere==='string'&&/^[A-Z](?:[A-HJ-NP-Z2-9]{2})?$/.test(u.repere)?u.repere[0]:'—')+'</strong>' : '',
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
      gesture: label => active && R.canScan ? '<div data-receipt-draft><p class="muted">Contrôle en cours, non attesté. La confirmation enregistre l’unique réception serveur de cette KOMBOX.</p><label class="field">Référence de preuve<input id="v43ReceiptProof" autocomplete="off" value="' + esc(d.proof) + '"></label><label class="field"><input type="checkbox" id="v43ReceiptGap"' + (d.gap ? ' checked' : '') + '> Clôturer avec écart déclaré</label>' + h.btn(label,'relay-finish',active.id,'good',!d.scans.length) + ' ' + h.btn('Quitter le contrôle','relay-receipt-cancel',active.id,'ghost') + '</div>' : '<button type="button" disabled data-projection="non-projete" title="Aucune KOMBOX active à réceptionner">' + esc(label) + '</button>'
    };
  }
  const api = { make, NP };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43RelayReader = api;
})(typeof window !== 'undefined' ? window : globalThis);
