/* Live transport controls projected inside the frozen V44 Expéditions panel. */
(function () {
  'use strict';

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
  const stageLabel = stage => window.KomerceInternationalJourneyPanel?.STAGE_LABEL?.[stage] || stage;
  const input = (name, label, attributes = '') =>
    '<label>' + label + '<input name="' + name + '" autocomplete="off" ' + attributes + '></label>';
  const checkbox = (name, label) => '<label><input type="checkbox" name="' + name + '">' + label + '</label>';
  const option = ([value, label]) => '<option value="' + escape(value) + '">' + escape(label) + '</option>';
  const select = (name, label, options) => '<label>' + label + '<select name="' + name + '">' +
    options.map(option).join('') + '</select></label>';
  const proof = () => input('proof_ref', 'Référence de preuve', 'maxlength="240"');
  // Choix lisible d'un objet existant (jamais de saisie libre d'identifiant) : liste vide ou illisible = message + geste désactivé.
  const pick = (name, label, rows, empty, selected) => '<label>' + label + '<select name="' + name + '" data-pick>' +
    (rows.length ? rows.map(([value, text]) => '<option value="' + escape(value) + '"' + (value === selected ? ' selected' : '') + '>' + escape(text) + '</option>').join('')
      : '<option value="">' + escape(empty) + '</option>') + '</select></label>';
  const controls = (kind, title, fields, label, disabled) =>
    '<section data-wform="' + kind + '"><h3>' + title + '</h3><div class="v4-form">' + fields +
    '<button type="button" class="primary" data-w="' + kind + '"' + (disabled ? ' disabled' : '') + '>' + label + '</button>' +
    '<p role="status" data-w-out></p></div></section>';
  const stageFields = (stage, fields) => '<div data-transition-fields="' + stage + '" hidden>' + fields + '</div>';

  function manifest(detail) {
    if (!detail) return '';
    const ship = detail.shipment;
    const boxes = detail.box_journey?.boxes || [];
    const weights = new Map((detail.hub_units || []).map(unit => [unit.unit_id, unit.gross_weight_kg]));
    const value = (data, suffix = '') => data == null || data === '' ? 'Non projeté' : escape(data) + suffix;
    const counts = [
      ['Au manifeste', boxes.length],
      ['Prises en charge', boxes.filter(box => box.proofs?.some(event => event.event_type === 'CARRIER_ACCEPTED')).length],
      ['Chargées', boxes.filter(box => box.proofs?.some(event => event.event_type === 'CARRIER_LOADED')).length],
    ];
    const statuses = {
      not_started: 'En attente de remise', hub_handed_over: 'Remise par le Hub',
      carrier_accepted: 'Prise en charge confirmée', loaded_awaiting_departure: 'Chargée · départ du dossier à confirmer',
      in_transit: 'En transit', arrived_awaiting_relay: 'Arrivée · en attente du relais', relay_received: 'Reçue au relais',
    };
    return '<div class="v44-logistics-context"><h3>' + escape(ship.reference) + '</h3><p>' + value(ship.forwarder_name) +
      ' · <span data-v44-stage="' + escape(ship.stage) + '">' + escape(stageLabel(ship.stage)) + '</span></p>' + (window.KomerceV44LogisticsPresentation?.progression(ship.stage) || '') + '</div><section class="v44-logistics-manifest" aria-label="Manifeste des KomBox"><p>Suivi ' + value(ship.tracking_reference) + ' · Conteneur ' + value(ship.container_reference) +
      ' · Connaissement ' + value(ship.bill_of_lading_ref) + '</p>' +
      '<div class="v44-logistics-counts" aria-label="Progression des scans">' + counts.map(([label, count]) =>
        '<div class="panel">' + label + ' <strong class="value">' + count + '</strong></div>').join('') + '</div>' +
      (boxes.length ? '<ul class="v44-logistics-boxes">' + boxes.map(box => '<li data-carrier-box="' + escape(box.reference) + '">' +
        '<details class="v44-box-detail"><summary class="v44-box-identity"><strong>' + escape(box.reference) + '</strong> · ' + value(statuses[box.status?.key]) + '</summary>' +
        '<p>Poids brut ' + value(weights.get(box.unit_id), ' kg') + '</p>' +
        (box.proofs || []).map(event => '<div class="v44-proof-event" data-v44-event="' + escape(event.event_type) + '"><strong>' + escape(({ HUB_HANDOVER: 'Remise par le Hub', CARRIER_ACCEPTED: 'Prise en charge', CARRIER_LOADED: 'Chargement', CARRIER_DEPARTED: 'Départ de cette KomBox' })[event.event_type] || event.event_type) + '</strong><span>Preuve : ' + value(event.proof_ref) +
          ' · Acteur ' + value(event.actor_id) + ' · ' + value(event.occurred_at) +
          (event.transport ? ' · Suivi ' + value(event.transport.tracking_reference || event.transport.bill_of_lading_ref) +
            ' · Conteneur ' + value(event.transport.container_reference) : '') + '</span></div>').join('') +
        '</details></li>').join('') + '</ul>' : '<p>Aucune KomBox dans le manifeste.</p>') + '</section>';
  }

  window.KomerceV44Transport = (state, reference) => {
    if (!state.transit || !['admin', 'agent_hub', 'agent_transitaire'].includes(state.role)) {
      return '<p role="status">Lecture des expéditions indisponible.</p>';
    }
    const hub = state.role !== 'agent_transitaire';
    const carrier = state.role !== 'agent_hub';
    const rows = (state.journeys || []).filter(row => row?.reference).map(row => [row.reference, row.reference + (row.stage ? ' · ' + stageLabel(row.stage) : '')]);
    const active = state.journey?.shipment?.reference;
    const noJourney = reference ? false : !rows.length;
    const ref = () => reference ? input('reference', 'Dossier international', 'required readonly value="' + escape(reference) + '"')
      : pick('reference', 'Dossier international', rows, state.journeys === null ? 'Liste des dossiers indisponible' : 'Aucun dossier international ouvert', state.journey?.shipment.reference) +
        (state.journeys === null ? '<p role="status">Lecture des dossiers impossible : réessayer plus tard.</p>' : '');
    // Once the server has read a dossier, actions carry that exact reference.
    // The top reader remains the only control for changing the active dossier.
    const actionRef = () => reference ? ref() : active
      ? '<input type="hidden" name="reference" value="' + escape(active) + '">' : ref();
    const scans = hub ? [['HUB_HANDOVER', 'Remise par le Hub']] : [];
    if (carrier) scans.push(['CARRIER_ACCEPTED', 'Prise en charge'], ['CARRIER_LOADED', 'Chargement'], ['CARRIER_DEPARTED', 'Départ de cette KomBox']);
    const stages = hub ? [['handed_over', 'Remis au transitaire']] : [];
    if (carrier) stages.push(['forwarder_received', 'Reçu par le transitaire'], ['in_transit', 'Départ confirmé'], ['arrived', 'Arrivé']);
    if (hub) stages.push(['local_delivery', 'Acheminement local']);
    const handover = input('forwarder_name', 'Transitaire', 'maxlength="180"') +
      select('transport_mode', 'Transport', [['', 'Choisir le mode'], ['sea', 'Maritime'], ['air', 'Aérien']]);
    const seal = checkbox('container_sealed', 'J’atteste la fermeture du conteneur maritime');
    const parcels = state.transit.ready.concat(state.transit.inTransit).filter(row => row.parcel)
      .map(row => [row.parcel, row.parcel + ' · commande ' + (row.order || '—') + ' · ' + (row.units ?? 0) + ' article(s)']);
    return controls('readJourney', 'Dossier international', ref(), 'Ouvrir le dossier', noJourney) + manifest(state.journey) +
      controls('boxScan', 'Scanner une KomBox', actionRef() + select('event_type', 'Geste', scans) +
        (carrier ? stageFields('CARRIER_DEPARTED', seal) : '') + input('qr_code', 'Code du carton', 'required') + proof() +
        checkbox('confirmed', 'Je confirme le geste physique après scan'), 'Confirmer le scan', noJourney) +
      controls('transition', 'Valider une étape du dossier', actionRef() + select('to_stage', 'Nouvelle étape', stages) +
        (hub ? '<div data-transition-fields="handed_over">' + handover + '</div>' : '') +
        (carrier ? stageFields('in_transit', seal) : '') + proof(), 'Valider l’étape', noJourney) +
      (carrier ? controls('tracking', 'Renseigner le suivi', actionRef() +
        input('tracking_reference', 'Référence de suivi', 'maxlength="160"') +
        input('container_reference', 'Conteneur', 'maxlength="160"') +
        input('bill_of_lading_ref', 'Connaissement', 'maxlength="160"') + proof(), 'Enregistrer le suivi', noJourney) : '') +
      (reference ? '' : controls('confirmTransit', 'Confirmer le transit d’un colis',
        pick('reference', 'Colis', parcels, 'Aucun colis à confirmer sur ce marché') + input('notes', 'Notes'), 'Confirmer le transit', !parcels.length));
  };
})();
