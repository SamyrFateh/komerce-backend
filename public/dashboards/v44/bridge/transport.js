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
  const controls = (kind, title, fields, label) =>
    '<section data-wform="' + kind + '"><h3>' + title + '</h3><div class="v4-form">' + fields +
    '<button type="button" class="primary" data-w="' + kind + '">' + label + '</button>' +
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
    return '<section aria-label="Manifeste des KomBox"><h3>' + escape(ship.reference) + '</h3><p>' + value(ship.forwarder_name) +
      ' · <span data-v44-stage="' + escape(ship.stage) + '">' + escape(stageLabel(ship.stage)) + '</span></p><p>Suivi ' + value(ship.tracking_reference) + ' · Conteneur ' + value(ship.container_reference) +
      ' · Connaissement ' + value(ship.bill_of_lading_ref) + '</p>' +
      '<div class="grid" aria-label="Progression des scans">' + counts.map(([label, count]) =>
        '<div class="panel">' + label + ' <strong class="value">' + count + '</strong></div>').join('') + '</div>' +
      (boxes.length ? '<ul>' + boxes.map(box => '<li data-carrier-box="' + escape(box.reference) + '">' +
        '<strong>' + escape(box.reference) + '</strong> · ' + value(statuses[box.status?.key]) +
        '<p>Poids brut ' + value(weights.get(box.unit_id), ' kg') + '</p>' +
        (box.proofs || []).map(event => '<div class="v44-proof-event" data-v44-event="' + escape(event.event_type) + '"><strong>' + escape(({ HUB_HANDOVER: 'Remise par le Hub', CARRIER_ACCEPTED: 'Prise en charge', CARRIER_LOADED: 'Chargement', CARRIER_DEPARTED: 'Départ de cette KomBox' })[event.event_type] || event.event_type) + '</strong><span>Preuve : ' + value(event.proof_ref) +
          ' · Acteur ' + value(event.actor_id) + ' · ' + value(event.occurred_at) +
          (event.transport ? ' · Suivi ' + value(event.transport.tracking_reference || event.transport.bill_of_lading_ref) +
            ' · Conteneur ' + value(event.transport.container_reference) : '') + '</span></div>').join('') +
        '</li>').join('') + '</ul>' : '<p>Aucune KomBox dans le manifeste.</p>') + '</section>';
  }

  window.KomerceV44Transport = (state, reference) => {
    if (!state.transit || !['admin', 'agent_hub', 'agent_transitaire'].includes(state.role)) {
      return '<p role="status">Lecture des expéditions indisponible.</p>';
    }
    const hub = state.role !== 'agent_transitaire';
    const carrier = state.role !== 'agent_hub';
    const ref = () => input('reference', 'Dossier international', 'required value="' +
      escape(reference || state.journey?.shipment.reference) + '"' + (reference ? ' readonly' : ' list="v44Journeys"'));
    const scans = hub ? [['HUB_HANDOVER', 'Remise par le Hub']] : [];
    if (carrier) scans.push(['CARRIER_ACCEPTED', 'Prise en charge'], ['CARRIER_LOADED', 'Chargement'], ['CARRIER_DEPARTED', 'Départ de cette KomBox']);
    const stages = hub ? [['handed_over', 'Remis au transitaire']] : [];
    if (carrier) stages.push(['forwarder_received', 'Reçu par le transitaire'], ['in_transit', 'Départ confirmé'], ['arrived', 'Arrivé']);
    if (hub) stages.push(['local_delivery', 'Acheminement local']);
    const handover = input('forwarder_name', 'Transitaire', 'maxlength="180"') +
      select('transport_mode', 'Transport', [['', 'Choisir le mode'], ['sea', 'Maritime'], ['air', 'Aérien']]);
    const seal = checkbox('container_sealed', 'J’atteste la fermeture du conteneur maritime');
    const journeys = '<datalist id="v44Journeys">' + (state.journeys || []).map(row => option([row.reference, stageLabel(row.stage)])).join('') + '</datalist>';
    const parcels = '<datalist id="v44TransitParcels">' + state.transit.ready.concat(state.transit.inTransit)
      .filter(row => row.parcel).map(row => option([row.parcel, ''])).join('') + '</datalist>';
    return journeys + parcels + controls('readJourney', 'Dossier international', ref(), 'Ouvrir le dossier') + manifest(state.journey) +
      controls('boxScan', 'Scanner une KomBox', ref() + select('event_type', 'Geste', scans) +
        (carrier ? stageFields('CARRIER_DEPARTED', seal) : '') + input('qr_code', 'Code du carton', 'required') + proof() +
        checkbox('confirmed', 'Je confirme le geste physique après scan'), 'Confirmer le scan') +
      controls('transition', 'Valider une étape du dossier', ref() + select('to_stage', 'Nouvelle étape', stages) +
        (hub ? '<div data-transition-fields="handed_over">' + handover + '</div>' : '') +
        (carrier ? stageFields('in_transit', seal) : '') + proof(), 'Valider l’étape') +
      (carrier ? controls('tracking', 'Renseigner le suivi', ref() +
        input('tracking_reference', 'Référence de suivi', 'maxlength="160"') +
        input('container_reference', 'Conteneur', 'maxlength="160"') +
        input('bill_of_lading_ref', 'Connaissement', 'maxlength="160"') + proof(), 'Enregistrer le suivi') : '') +
      (reference ? '' : controls('confirmTransit', 'Confirmer le transit d’un colis',
        input('reference', 'Colis', 'required list="v44TransitParcels"') + input('notes', 'Notes'), 'Confirmer le transit'));
  };
})();
