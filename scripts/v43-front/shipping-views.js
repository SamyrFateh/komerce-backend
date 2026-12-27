/**
 * Rendu Expéditions & douane V43 : colle d'affichage. Le CORPS de la page vient du module extrait de la référence (shipping-reference.js, généré par
 * scripts/v43-front-build.js, provenance hachée) ; les valeurs viennent de l'adaptateur par les lecteurs purs de shipping-reader.js. Ici : refus par rôle et par
 * marché, sélecteur de marché, et « Autres actions » (ce qui sort de la maquette : montants et dossiers de douane du serveur). Aucun calcul ; les gestes de transit (lot C) passent par shipping-writer.js.
 */
(function (root) {
  'use strict';
  const R = () => root.V43ShippingReader || require('./shipping-reader.js');
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NPT = '<div class="note" data-projection="non-projete">Non disponible : la lecture des expéditions n’est pas fournie par le serveur pour ce marché.</div>';
  const v = (x, unit) => (x == null ? 'Non disponible' : esc(x) + (unit ? ' ' + unit : ''));
  function instance(s, tab) {
    const E = R().make(s, { esc }, s.scope && s.scope.name ? s.scope.name : 'Marché ' + s.market);
    E.tab = tab || '';
    return { E, ref: root.V43ShippingReference(E) };
  }
  const inp = (name, label, extra) => '<label class="field">' + label + '<input name="' + name + '" autocomplete="off"' + (extra || '') + '></label>';
  const btn = (kind, label) => '<button type="button" class="button" data-w="' + kind + '">' + label + '</button><output data-w-out aria-live="polite"></output>';
  const option = (value, label) => '<option value="' + esc(value) + '">' + esc(label) + '</option>';
  const checkbox = (name, label) => '<label class="field"><input type="checkbox" name="' + name + '"> ' + label + '</label>';
  const readOnly = role => !['admin', 'agent_hub', 'agent_transitaire'].includes(role);
  const proof = () => inp('proof_ref', 'Référence de preuve', ' maxlength="240"');
  const boxStatuses = {
    not_started: 'En attente de remise', hub_handed_over: 'Remise par le Hub',
    carrier_accepted: 'Prise en charge confirmée', loaded_awaiting_departure: 'Chargée · départ du dossier à confirmer',
    in_transit: 'En transit', arrived_awaiting_relay: 'Arrivée · en attente du relais', relay_received: 'Reçue au relais'
  };
  function journeyProofs(detail) {
    if (!detail) return '';
    const ship = detail.shipment;
    const boxes = detail.box_journey.boxes;
    const units = new Map((detail.hub_units || []).map(unit => [unit.unit_id, unit]));
    const count = event => boxes.filter(box => box.proofs.some(proof => proof.event_type === event)).length;
    return '<section class="panel" aria-label="Manifeste des KOMBOX">'
      + '<h3>' + esc(ship.reference) + '</h3><p>' + v(ship.forwarder_name) + ' · ' + esc(ship.stage) + '</p>'
      + (ship.customs_reference ? '<p>Douane ' + v(ship.customs_reference) + ' · Droits et taxes ' + v(ship.customs_paid_kmf, 'KMF') + '</p>' : '')
      + '<p>Suivi ' + v(ship.tracking_reference) + ' · Conteneur ' + v(ship.container_reference)
      + ' · Connaissement ' + v(ship.bill_of_lading_ref) + '</p>'
      + '<div class="grid" aria-label="Progression des scans"><div class="panel">Au manifeste <strong class="value">' + boxes.length + '</strong></div>'
      + '<div class="panel">Prises en charge <strong class="value">' + count('CARRIER_ACCEPTED') + '</strong></div>'
      + '<div class="panel">Chargées <strong class="value">' + count('CARRIER_LOADED') + '</strong></div></div>'
      + (boxes.length ? '<div class="grid">' + boxes.map(box => '<article class="panel" data-carrier-box="' + esc(box.reference) + '"><h4>' + esc(box.reference) + '</h4>'
        + '<p>Poids brut ' + v(units.get(box.unit_id)?.gross_weight_kg, 'kg') + '</p>'
        + '<p class="pill">' + v(boxStatuses[box.status?.key]) + '</p>'
        + (box.proofs.length ? '<ul>' + box.proofs.map(p => '<li>' + esc(p.event_type) + ' · ' + esc(p.proof_ref)
          + ' · Acteur ' + esc(p.actor_id) + ' · ' + esc(p.occurred_at)
          + (p.transport ? ' · Suivi ' + v(p.transport.tracking_reference || p.transport.bill_of_lading_ref)
            + ' · Conteneur ' + v(p.transport.container_reference) : '') + '</li>').join('') + '</ul>'
          : '<p>Aucun scan confirmé</p>') + '</article>').join('') + '</div>' : '<p>Aucune KOMBOX dans le manifeste.</p>')
      + '</section>';
  }
  function gestures(s, { reference, customs = false } = {}) {
    if (!s.transit) return '';
    if (readOnly(s.role)) return s.role === 'market_operator' && s.journey ? journeyProofs(s.journey) : '';
    const hub = s.role !== 'agent_transitaire';
    const carrier = s.role !== 'agent_hub';
    const refs = (s.journeys || []).map(d => option(d.reference, d.stage)).join('');
    const parcels = s.transit.ready.concat(s.transit.inTransit).map(p => p.parcel).filter(x => x != null);
    const ref = () => inp('reference', 'Dossier international', reference
      ? ' readonly value="' + esc(reference) + '"'
      : ' list="v43Journeys" value="' + esc(s.journey?.shipment.reference) + '"');
    return '<section class="panel" data-v43-gestures><h2>' + (hub && !carrier ? 'Remise au transitaire' : 'Poste transitaire') + '</h2>'
      + '<datalist id="v43Journeys">' + refs + '</datalist><datalist id="v43Parcels">' + parcels.map(r => option(r, '')).join('') + '</datalist>'
      + (s.journeys === null ? '<p role="status">Liste des dossiers indisponible. Saisissez une référence connue.</p>' : '')
      + '<div class="panel shipping-action-form" data-wform="readJourney">' + ref() + btn('readJourney', 'Ouvrir le dossier') + journeyProofs(s.journey) + '</div>'
      + '<div class="panel shipping-action-form" data-wform="boxScan"><h3>Scanner une KOMBOX</h3>' + ref()
      + '<label class="field">Geste<select name="event_type">' + (hub ? option('HUB_HANDOVER', 'Remise par le Hub') : '')
      + (carrier ? option('CARRIER_ACCEPTED', 'Prise en charge') + option('CARRIER_LOADED', 'Chargement') + option('CARRIER_DEPARTED', 'Départ de cette KOMBOX') : '') + '</select></label>'
      + (carrier ? '<div data-transition-fields="CARRIER_DEPARTED" hidden>' + checkbox('container_sealed', 'J’atteste la fermeture du conteneur maritime de cette KOMBOX') + '</div>' : '')
      + inp('qr_code', 'Code du carton') + proof() + checkbox('confirmed', 'Je confirme le geste physique après scan') + btn('boxScan', 'Confirmer le scan') + '</div>'
      + '<div class="panel shipping-action-form" data-wform="transition"><h3>Valider une étape du dossier</h3>' + ref()
      + '<label class="field">Nouvelle étape<select name="to_stage">' + (hub ? option('handed_over', 'Remis au transitaire') : '')
      + (carrier ? option('forwarder_received', 'Reçu par le transitaire') + option('in_transit', 'Départ confirmé') + option('arrived', 'Arrivé') : '')
      + (s.role === 'admin' ? option('customs_released', 'Dédouané') : '') + (hub ? option('local_delivery', 'Acheminement local') : '') + '</select></label>'
      + (hub ? '<div data-transition-fields="handed_over">' + inp('forwarder_name', 'Transitaire', ' maxlength="180"')
        + '<label class="field">Transport<select name="transport_mode">' + option('', 'Choisir le mode') + option('sea', 'Maritime')
        + option('air', 'Aérien') + '</select></label></div>' : '')
      + (carrier ? '<div data-transition-fields="in_transit" hidden>' + checkbox('container_sealed', 'J’atteste la fermeture du conteneur maritime et son départ') + '</div>' : '')
      + proof() + btn('transition', 'Valider l’étape') + '</div>'
      + (carrier ? '<div class="panel shipping-action-form" data-wform="tracking"><h3>Renseigner le suivi</h3>' + ref()
        + inp('tracking_reference', 'Référence de suivi', ' maxlength="160"') + inp('container_reference', 'Conteneur', ' maxlength="160"')
        + inp('bill_of_lading_ref', 'Connaissement', ' maxlength="160"') + proof() + btn('tracking', 'Enregistrer le suivi') + '</div>' : '')
      + (customs && s.role === 'admin' && !reference ? customsGestures(s) : '')
      + (reference ? '' : '<div class="panel shipping-action-form" data-wform="confirmTransit"><h3>Confirmer le transit d’un colis</h3>' + inp('reference', 'Colis', ' list="v43Parcels"') + inp('notes', 'Notes') + btn('confirmTransit', 'Confirmer le transit') + '</div>') + '</section>';
  }
  function customsGestures(s) {
    const shipment = s.journey?.shipment;
    const ref = () => inp('reference', 'Dossier international', ' readonly value="' + esc(shipment?.reference) + '"');
    const currency = ' type="number" min="0" step="any" required';
    return '<div class="panel shipping-action-form" data-wform="createCustoms"><h3>Créer un dossier de douane</h3><p>La référence du dossier est générée par le serveur.</p>'
      + inp('shipment_date', 'Date d’expédition', ' type="date" required')
      + inp('cif_value_kmf', 'Valeur CIF (KMF)', currency)
      + btn('createCustoms', 'Créer le dossier de douane') + '</div>'
      + (shipment?.stage === 'arrived' && !shipment.customs_reference
        ? '<div class="panel shipping-action-form" data-wform="linkCustoms"><h3>Lier le dossier de douane</h3>'
          + ref() + inp('customs_reference', 'Référence douane', ' list="v44CustomsReferences" required')
          + '<datalist id="v44CustomsReferences">' + (s.customs?.shipments || []).filter(row => row.active)
            .map(row => option(row.ref, row.status)).join('') + '</datalist>'
          + proof() + btn('linkCustoms', 'Lier le dossier de douane') + '</div>' : '')
      + (shipment?.stage === 'arrived' && shipment.customs_reference && shipment.customs_paid_kmf == null
        ? '<div class="panel shipping-action-form" data-wform="customsAmount"><h3>Constater les droits et taxes</h3>'
          + ref() + inp('amount_kmf', 'Droits et taxes (KMF)', currency) + proof()
          + btn('customsAmount', 'Constater les droits et taxes') + '</div>' : '');
  }
  function others(s) {
    const g = gestures(s);
    if (s.role === 'agent_transitaire') return '';
    if (!s.customs || s.fromHub) return g ? '<details class="panel" data-shipping-actions><summary>Autres actions</summary>' + g + '</details>' : '';
    const rows = s.customs.shipments.map(d => '<tr><td>' + v(d.ref) + '</td><td>' + v(d.transitaire) + '</td><td>' + v(d.mode) + '</td><td>' + v(d.cif, 'KMF') + '</td><td>' + v(d.customs, 'KMF') + '</td><td>' + v(d.freight, 'KMF') + '</td><td>' + v(d.parcels) + '</td><td>' + (d.active ? v(d.status) : 'Inactif') + '</td></tr>').join('');
    return '<details class="panel" data-shipping-actions><summary>Autres actions</summary>' + g + '<section class="panel"><h2>Dossiers de douane du marché</h2><p class="muted" data-shipping-candidates>Colis sans dossier : ' + esc(s.customs.candidates) + '</p>'
      + '<div class="sheet"><table class="table"><thead><tr><th>Dossier</th><th>Transitaire</th><th>Mode</th><th>Valeur CIF</th><th>Droits payés</th><th>Fret</th><th>Colis liés</th><th>État</th></tr></thead><tbody>'
      + (rows || '<tr><td colspan="8">Aucun dossier</td></tr>') + '</tbody></table></div></section></details>';
  }
  function render(el, s, tab) {
    const { E, ref } = instance(s, tab);
    let heading = ref.heading();
    if (s.scopes.length > 1) heading = heading.replace(/<span class="pill">[^<]*<\/span>/, '<label class="pill">Marché <select id="market">' + s.scopes.map(c => '<option value="' + esc(c) + '"' + (c === s.market ? ' selected' : '') + '>' + esc('Marché ' + c) + '</option>').join('') + '</select></label>');
    el.innerHTML = s.fromHub ? '<h1>Expédition · ' + esc(s.market) + '</h1>' : heading + (s.transit ? (s.role === 'agent_transitaire' ? gestures(s) : '') + ref.body() : '<div class="panel"><h2>Expéditions</h2>' + NPT + '</div>');
    const slot = el.ownerDocument && el.ownerDocument.getElementById('other-actions');
    if (slot) slot.innerHTML = others(s);
    return E;
  }
  const api = { render, instance, others, gestures };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43ShippingViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
