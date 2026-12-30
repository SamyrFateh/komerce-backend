/**
 * Vues du Comptoir Relais V43 pour Réception & tri et Remise client : lectures depuis INIT._relay (relay-adapter.js) ; gestes d'écriture (lot C) dans « Autres actions » via relay-writer.js.
 * Aucun calcul métier : quantités, écarts et reliquats sont ceux du serveur ; une donnée absente s'affiche « Non disponible », jamais 0.
 */
(function (root) {
  'use strict';
  const STAGES = { hub_ready: 'En préparation au Hub', handed_over: 'Remise au transitaire', forwarder_received: 'Chez le transitaire', in_transit: 'En transit', arrived: 'Arrivée', customs_released: 'Dédouanée', local_delivery: 'En livraison locale', relay_received: 'Reçue au relais' };
  const BOXES = { OPEN: 'Ouverte', SEALED: 'Scellée', DISPATCHED: 'Expédiée', RECEIVED: 'Reçue' };
  const NP = 'Non disponible';
  const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const v = n => (n == null ? NP : E(n));
  const note = t => '<section class="card" data-projection="non-projete"><h2>' + NP + '</h2><p class="muted">' + E(t) + '</p></section>';
  const SESSION = 'Sessions de retrait client : aucune lecture d’état de session n’existe (client-session/* = écritures, lot C). ' + NP + '.';

  const inp = (n, l, x) => '<label class="field">' + l + '<input name="' + n + '" autocomplete="off"' + (x || '') + '></label>';
  const chk = (n, l) => '<label class="field v43-check"><input type="checkbox" name="' + n + '"> ' + l + '</label>';
  const go = (k, l) => '<button type="button" class="btn" data-w="' + k + '">' + l + '</button><output data-w-out aria-live="polite"></output>';
  const opt = (v, l) => '<option value="' + E(v) + '">' + E(l) + '</option>';
  /** Relais de la session de retrait : liste lue sur le marché (réf. + nom) ; saisie conservée seulement si la lecture n'est pas déléguée ; lecture en échec ou liste vide = message, pas de saisie. */
  function relayField(R, markets) {
    const lists = R.relays || {};
    if (markets.some(c => lists[c] === null || lists[c] === undefined)) return inp('relais_id', 'Relais (identifiant)');
    const rows = markets.flatMap(c => lists[c] && lists[c].rows ? lists[c].rows.map(r => opt(r.id, c + ' · ' + (r.name || 'Relais sans nom'))) : []);
    const failed = markets.some(c => lists[c] && lists[c].error);
    const empty = failed ? 'Lecture des relais impossible' : 'Aucun relais actif sur ce marché';
    return '<label class="field">Relais<select name="relais_id" data-relays>' + (rows.join('') || opt('', empty)) + '</select></label>'
      + (failed ? '<p role="alert">Lecture des relais impossible : réessayer plus tard.</p>' : '');
  }

  const parcelForm = pk => '<div data-wform="receiveParcel"><h3>Réceptionner un colis</h3><label class="field">Colis<select name="target">' + (pk.join('') || opt('', 'Aucun colis attendu')) + '</select></label>'
      + '<label class="field">Motif de confirmation manuelle<select name="reason">' + opt('manual_entry', 'Saisie manuelle volontaire') + opt('scanner_unavailable', 'Scanner indisponible') + opt('label_unreadable', 'Étiquette illisible') + opt('offline', 'Hors ligne') + opt('other', 'Autre (précisez)') + '</select></label>'
      + inp('note', 'Précision') +go('receiveParcel', 'Réceptionner le colis') + '</div>';

  /** Unités locales de la session serveur : sans étiquette Hub, elles s'attestent une par une. */
  function localUnits(R) {
    const units = R.opSession.units || [];
    return units.length ? '<h3>Articles du stock local</h3>' + units.map(u => '<div class="list-row"><div class="grow"><b>' + E(u.ref) + '</b></div>'
      + (u.selected ? '<strong>Attesté</strong>' : '<div data-wform="sessionScan"><input type="hidden" name="code" value="' + E('ARTICLE:' + u.ref) + '">' + go('sessionScan', 'Attester') + '</div>') + '</div>').join('') : '';
  }

  /** Gestes d'écriture (lot C) : blocs dont les envois passent par V43RelayWriter (W.*) ; garde, refus et relecture = serveur (voir relay-boot.js). Aucune balise form (CSP). */
  function gestures(tab, R) {
    const ex = R.exec || null;
    if (!R.canScan && !(ex && (ex.receive.length || ex.cash.length || ex.collect.length))) return '';
    const inM = (cap, code) => R.canScan || (ex && ex[cap].includes(code));
    if (tab === 'cash') {
      if (R.canScan) return '';
      const due = (R.orders || []).filter(o => o.cashPending === true && o.market && inM('cash', o.market)).map(o => opt(o.market + '|' + o.ref, o.market + ' · ' + o.ref + (o.amount ? ' · ' + new Intl.NumberFormat('fr-FR').format(o.amount.amount) + ' ' + o.amount.currency : '')));
      return '<section class="card" data-v43-gestures><h2>Encaissement</h2><div data-wform="confirmCash"><label class="field">Commande à encaisser<select name="target">' + (due.join('') || opt('', 'Aucun encaissement attendu')) + '</select></label>'
        + chk('cash_received', 'Espèces reçues et comptées') + go('confirmCash', 'Confirmer l’encaissement') + '</div></section>';
    }
    if (tab === 'pickup' && !R.canScan) {
      // Responsable de marché : session de retrait normale (open, scan par article, confirm), le code de retrait du client reste obligatoire.
      if (!ex.collect.length) return '';
      return '<section class="card" data-v43-gestures><h2>Session de retrait client</h2>'
        + (R.opSession ? localUnits(R) : '')
        + '<div data-wform="sessionOpen"' + (R.opSession ? ' hidden' : '') + '><h3>Ouvrir la session (code ou QR du client)</h3><label class="field">Marché<select name="target">' + ex.collect.map(c => opt(c + '|', c)).join('') + '</select></label>'
        + relayField(R, ex.collect) + inp('credential', 'Code de retrait du client') + go('sessionOpen', 'Ouvrir la session') + '</div>'
        + '<div data-wform="sessionScan"><h3>Scanner un article</h3>' + inp('code', 'Code de l’article') + go('sessionScan', 'Valider le scan') + '</div>'
        + '<div data-wform="sessionConfirm"><h3>Terminer</h3>' + go('sessionConfirm', 'Confirmer la remise') + go('sessionCancel', 'Quitter la session') + '</div></section>';
    }
    if (!R.canScan) {
      // Responsable de marché : stock local seulement. La KOMBOX exige un agent rattaché au relais (réservation et étiquettes).
      if (tab !== 'tri' || !ex.receive.length) return '';
      const local = ex.receive.flatMap(code => (R.workspace?.markets?.[code]?.localReceiptPending || []).map(o => opt(code + '|' + o.ref, code + ' · ' + o.ref + ' · ' + (o.items == null ? NP : o.items + ' article(s)') + (o.relay ? ' · ' + o.relay : ''))));
      return '<section class="card" data-v43-gestures><h2>Réception du stock local</h2><div data-wform="receiveLocal"><label class="field">Commande à préparer<select name="target">' + (local.join('') || opt('', 'Aucune commande à préparer')) + '</select></label>'
        + chk('local_received', 'Articles présents au relais et contrôlés') + inp('note', 'Référence ou observation') + go('receiveLocal', 'Attester la réception') + '</div>'
        + parcelForm(ex.receive.flatMap(code => (R.workspace?.markets?.[code]?.incoming || []).map(p => opt(code + '|' + p.ref, code + ' · ' + p.ref)))) + '</section>';
    }
    const sh = [], pk = [], bx = [];
    for (const [code, m] of Object.entries((R.kombox && R.kombox.markets) || {})) if (m && inM('receive', code)) for (const s of m.shipments) if (s.receivable) {
      sh.push(opt(code + '|' + s.reference, code + ' · ' + s.reference));
      for (const b of (s.boxes || [])) if (b.ref) bx.push('<option value="' + E(b.ref) + '" data-scope="' + E(code + '|' + s.reference) + '">' + E(b.ref + (b.state ? ' · ' + (BOXES[b.state] || b.state) : '')) + '</option>');
    }
    for (const [code, w] of Object.entries((R.workspace && R.workspace.markets) || {})) if (w && inM('receive', code)) for (const p of (w.incoming || [])) pk.push(opt(code + '|' + p.ref, code + ' · ' + p.ref));
    if (tab === 'tri') return '<section class="card" data-v43-gestures><h2>Gestes de réception</h2>'
      + '<div data-wform="receiveShipment"><h3>Attester la réception d’une expédition</h3><label class="field">Expédition<select name="target">' + (sh.join('') || opt('', 'Aucune expédition à réceptionner')) + '</select></label>'
      + '<label class="field">Étiquettes scannées (une par ligne)<textarea name="scanned_labels" rows="3"></textarea></label>' + '<label class="field">KOMBOX (facultatif)<select name="box_reference" data-pick data-optional>' + opt('', 'Aucune KOMBOX précisée') + bx.join('') + '</select></label>' + chk('confirm_whole_shipment', 'Confirmer toute l’expédition')
      + chk('declare_unreceived', 'Déclarer non reçue') + chk('close_with_gap', 'Clôturer avec écart') + inp('proof_ref', 'Référence de preuve') + go('receiveShipment', 'Attester la réception') + '</div>'
      + parcelForm(pk) + '</section>';
    return ''; // remise client : gestes portés par les boutons de la maquette (relay-boot.js) ; aucun formulaire manuel
  }

  /** Expéditions lues par marché pour la consultation d'un sac : choix lisible, jamais de saisie libre. */
  function lookupShipments(R) {
    return Object.entries((R.kombox && R.kombox.markets) || {}).flatMap(([code, m]) => (m ? m.shipments : []).filter(x => x.reference)
      .map(x => '<option value="' + E(x.reference) + '" data-market="' + E(code) + '">' + E(code + ' · ' + x.reference + (x.stage ? ' · ' + x.stage : '')) + '</option>')).join('');
  }
  /** Filtre les listes de choix selon l'expédition cible (data-scope) ou le marché (data-market) ; une valeur hors liste est ramenée à la valeur vide. */
  function syncPicks(root) {
    root.querySelectorAll('[data-wform]').forEach(form => {
      const target = form.querySelector('select[name="target"]');
      form.querySelectorAll('select[data-pick]').forEach(pick => {
        [...pick.options].filter(o => o.dataset.scope !== undefined).forEach(o => { o.hidden = o.disabled = !target || o.dataset.scope !== target.value; });
        if (pick.options[pick.selectedIndex]?.disabled) pick.value = '';
      });
    });
    const market = root.querySelector('#v43LookupMarket'), ship = root.querySelector('#v43LookupShip');
    if (market && ship) {
      [...ship.options].filter(o => o.dataset.market !== undefined).forEach(o => { o.hidden = o.disabled = o.dataset.market !== market.value; });
      if (ship.options[ship.selectedIndex]?.disabled) ship.value = '';
    }
  }
  const picksValid = form => [...form.querySelectorAll('select[data-pick]')].every(pick => !pick.value || [...pick.options].some(o => o.value === pick.value && !o.disabled));
  function lookupForm(R) {
    if (!R.canScan) return '';
    return '<section class="card" id="v43LookupCard"><h2>Consulter un scan (lecture)</h2><p class="muted">Aucun état n’est modifié : le serveur indique le contenu attendu, sans attester la réception.</p>'
      + '<div class="row"><select id="v43LookupKind" aria-label="Type de scan"><option value="box">KOMBOX</option><option value="label">Étiquette article</option><option value="bag">Sac d’une expédition</option></select>'
      + '<input id="v43LookupCode" placeholder="Code scanné" autocomplete="off"><select id="v43LookupShip" aria-label="Expédition (sac)" data-pick data-optional><option value="">Aucune expédition (sac)</option>' + lookupShipments(R) + '</select>'
      + '<select id="v43LookupMarket" data-market-selector aria-label="Marché">' + (R.marketCodes || []).map(c => '<option>' + E(c) + '</option>').join('') + '</select>'
      + '<button class="btn" data-do="v43-lookup">Consulter</button></div><div id="v43LookupOut" aria-live="polite"></div></section>';
  }
  function lookupOut(r) {
    if (!r || r.denied) return '<div class="notice" data-projection="non-projete">Consultation refusée pour ce rôle, cette affectation ou ce marché.</div>';
    if (r.unavailable) return '<div class="notice" data-projection="non-projete">Code inconnu ou hors de ce relais : ' + NP + '.</div>';
    if (r.kind === 'box') return '<h3>KOMBOX ' + v(r.box) + ' · expédition ' + v(r.shipment) + '</h3>' + (r.items.map(i => '<div class="list-row"><div class="grow"><b>' + v(i.product) + '</b><div class="muted">Repère : ' + (i.repere == null ? NP : E(i.repere)) + '</div></div><strong>Attendu ' + v(i.expected) + ' · ' + (i.attested ? 'Reçu ' + v(i.received) : 'Non attesté') + '</strong></div>').join('') || '<div class="empty">Aucun article attendu dans cette KOMBOX pour ce relais.</div>');
    if (r.kind === 'label') return '<div class="list-row"><div class="grow"><b>Étiquette ' + v(r.type) + '</b><div class="muted">Repère ' + v(r.alias) + ' · unité ' + v(r.unit) + '</div></div><strong>' + (r.inBox ? 'Dans la KOMBOX ' + v(r.box) : 'Non rangée') + '</strong></div>';
    if (r.kind === 'bag') return '<h3>Sac ' + v(r.bag) + ' · KOMBOX ' + v(r.box) + '</h3><p class="muted">Commande ' + v(r.order) + ' · colis ' + v(r.parcel) + ' · expédition ' + v(r.shipment) + ' (' + v(r.stage) + ')</p>' + (r.contents.map(c => '<div class="list-row"><div class="grow"><b>' + v(c.product) + '</b></div><strong>' + v(c.quantity) + '</strong></div>').join('') || '');
    return '';
  }

  function tri(R, h) {
    const head = '<h3>Détail des expéditions (lecture V35)</h3>';
    const K = R.kombox;
    if (!K || !K.read) return head + note('Lectures V35 des expéditions du relais non disponibles : aucune valeur affichée plutôt qu’un zéro.') + lookupForm(R);
    const parts = Object.entries(K.markets).map(([code, m]) => {
      if (!m) return '<section class="card" data-projection="non-projete"><h2>Marché ' + E(code) + '</h2><p class="muted">Expéditions : ' + NP + ' (lecture refusée ou indisponible pour ce rôle ou cette affectation).</p></section>';
      const boxes = m.shipments.flatMap(s => s.boxes), orders = new Set(boxes.flatMap(b => b.orders.map(o => o.ref)));
      const sum = '<section class="card"><div class="eyebrow">POSTE RELAIS · ' + E(R.label || NP) + ' · ' + E(code) + '</div><h1 class="title">Réception et tri</h1><div class="dispatch-summary"><div><small>Expéditions</small><strong>' + m.shipments.length + '</strong></div><div><small>KOMBOX confiées</small><strong>' + boxes.length + '</strong></div><div><small>Commandes alimentées</small><strong>' + orders.size + '</strong></div></div></section>';
      const ships = m.shipments.map(s => '<section class="card"><div class="row"><h2>Expédition ' + E(s.reference) + '</h2><span class="grow"></span>' + h.stateTag(s.receivable ? 'À réceptionner' : STAGES[s.stage] || String(s.stage), s.receivable ? 'amber' : '') + '</div><p class="muted">' + E(s.forwarder || NP) + ' · ' + E(s.mode || NP) + '</p>'
        + (s.boxes.map(b => '<h3>KOMBOX ' + E(b.ref) + ' <small class="muted">' + E(BOXES[b.state] || b.state) + '</small></h3>' + b.orders.map(o => '<div class="muted">Commande ' + E(o.ref) + '</div>' + o.items.map(i => '<div class="list-row"><div class="grow"><b>' + v(i.product) + '</b><div class="muted">Commandé ' + v(i.ordered) + ' · expédié ' + v(i.shipped) + ' · reliquat ' + v(i.missing) + ' · remis ' + v(i.handed) + (i.incident ? ' · incident ouvert' : '') + '</div></div><strong>Attendu ' + v(i.expected) + ' · ' + (i.received == null ? 'Non attesté' : 'Reçu ' + E(i.received) + ' · écart ' + v(i.gap)) + '</strong></div>').join('')).join('')).join('') || '<div class="empty">Aucune KOMBOX confiée à ce relais dans cette expédition.</div>') + '</section>').join('');
      return sum + (ships || '<section class="card"><div class="empty">Aucune expédition à afficher pour ce relais.</div></section>');
    });
    return head + (parts.join('') || note('Aucun marché lisible pour ce rôle.')) + '<section class="card" data-projection="non-projete"><h2>Tri par unité</h2><p class="muted">Le contrôle est lu par article (attestation de réception). Le tri par unité physique : ' + NP + '.</p></section>' + lookupForm(R);
  }

  function pickup(R, h) {
    const head = '<h3>Détail des remises (lecture V35)</h3>';
    const rows = (R.orders || []);
    const byRef = {};
    for (const m of Object.values((R.kombox && R.kombox.markets) || {})) if (m) for (const s of m.shipments) for (const b of s.boxes) for (const o of b.orders) (byRef[o.ref] = byRef[o.ref] || []).push(...o.items);
    const list = rows.map(o => '<div class="list-row"><div class="grow"><b>' + E(o.ref) + '</b><div class="muted">' + E((R.names && R.names[o.client]) || 'Client') + (byRef[o.ref] ? ' · ' + byRef[o.ref].map(i => E(i.product) + ' remis ' + v(i.handed) + (i.received == null ? ' (réception non attestée)' : ' / reçu ' + E(i.received))).join(' ; ') : '') + '</div></div><strong>Prêtes ' + v(o.facts.ready) + ' · remises ' + v(o.facts.handed) + '</strong></div>').join('');
    const parts = Object.entries((R.workspace && R.workspace.markets) || {}).map(([code, w]) => !w ? '<div class="notice" data-projection="non-projete">Colis du marché ' + E(code) + ' : ' + NP + '.</div>'
      : '<div class="muted">Marché ' + E(code) + ' · colis à remettre ' + v(w.toCollect) + ' · à réceptionner ' + v(w.toReceive) + '</div>' + (w.parcels.map(p => '<div class="list-row"><div class="grow"><b>' + E(p.ref) + '</b><div class="muted">Commande ' + E(p.order) + '</div></div><strong>' + v(p.items) + ' article(s)</strong></div>').join('') || '<div class="empty">Aucun colis disponible à remettre.</div>')).join('');
    return head + '<section class="card"><h2>Commandes du relais</h2>' + (list || '<div class="empty">Aucune commande.</div>') + '</section><section class="card"><h2>Colis disponibles</h2>' + (parts || '<div class="notice" data-projection="non-projete">' + NP + '.</div>') + '</section><section class="card" data-projection="non-projete"><h2>Sessions de retrait</h2><p class="muted">' + E(SESSION) + '</p></section>';
  }

  /** Corps de page : rendu EXTRAIT de la référence (relay-reference.js) sur l'environnement de lecteurs ; ce module n'écrit aucun corps de page. */
  let H = null;
  function page(tab, R, h) { H = h; const ref = root.V43RelayReference(root.V43RelayReader.make(R, h, tab)); return ref.page(); }
  /** « Autres actions » (hors #main) : fonctions réelles sans équivalent dans la maquette (consultation d'un scan, détail V35 des expéditions et des colis). */
  function other(tab, R, h) { h = h || H; const g = gestures(tab, R); const lead = !R.canScan && !!g; return '<details class="card" id="v43OtherActions"' + (lead ? ' open' : '') + '><summary><b>' + (lead ? 'Gestes délégués' : 'Autres actions') + '</b></summary>' + (lead ? g : '') + (tab === 'cash' ? '' : tab === 'tri' ? tri(R, h) : pickup(R, h)) + (lead ? '' : g) + '</details>'; }
  const api = { page, other, tri, pickup, lookupOut, gestures, syncPicks, picksValid, relayField };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43RelayViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
