/* V44 En douane: form controls inside the frozen shell's native panel. */
(function () {
  'use strict';

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
  const stageLabel = stage => window.KomerceInternationalJourneyPanel?.STAGE_LABEL?.[stage] || stage;
  const input = (name, label, attributes = '') =>
    '<label>' + label + '<input name="' + name + '" ' + attributes + '></label>';
  // Choix lisible d'un objet existant (jamais de saisie libre d'identifiant) : liste vide ou illisible = message + geste désactivé.
  const pick = (name, label, rows, empty, selected) => '<label>' + label + '<select name="' + name + '" data-pick>' +
    (rows.length ? rows.map(([value, text]) => '<option value="' + escape(value) + '"' + (value === selected ? ' selected' : '') + '>' + escape(text) + '</option>').join('')
      : '<option value="">' + escape(empty) + '</option>') + '</select></label>';
  const hidden = (name, value) =>
    '<input type="hidden" name="' + name + '" value="' + escape(value) + '">';
  const proof = () => input('proof_ref', 'Référence du justificatif', 'required maxlength="240"');
  const box = (kind, title, fields, label, disabled) =>
    '<section data-wform="' + kind + '"><h3>' + title + '</h3><div class="v4-form">' + fields +
    '<button type="button" class="primary" data-w="' + kind + '"' + (disabled ? ' disabled' : '') + '>' + label + '</button>' +
    '<p role="status" data-w-out></p></div></section>';

  // Responsable de marché : dossiers lus du serveur, Retenir / Libérer seulement avec hub.supervise détenue sur le marché (le serveur re-prouve).
  const supervision = state => {
    const shipments = state.customs?.shipments;
    if (!shipments) return '<p>Dossiers de douane non disponibles.</p>';
    const supervise = state.caps?.markets?.some(entry => entry.market_code === state.market && entry.capabilities?.includes('hub.supervise'));
    const rows = shipments.filter(row => row.active).map(row => {
      const form = row.held
        ? box('releaseCustoms', 'Libérer ' + escape(row.ref), hidden('reference', row.ref) + input('note', 'Note (facultative)', 'maxlength="500"'), 'Libérer la retenue')
        : box('holdCustoms', 'Retenir ' + escape(row.ref), hidden('reference', row.ref) + input('reason', 'Motif de retenue', 'required minlength="3" maxlength="500"'), 'Retenir en douane');
      return '<li data-customs-ref="' + escape(row.ref) + '">' + escape(row.ref) + ' · ' + (row.held ? 'Retenu' + (row.holdReason ? ' (' + escape(row.holdReason) + ')' : '') : 'Non retenu') + (supervise ? form : '') + '</li>';
    });
    return '<section><h3>Retenue en douane</h3>' + (rows.length ? '<ul>' + rows.join('') + '</ul>' : '<p>Aucun dossier de douane actif.</p>') + '</section>';
  };
  window.KomerceV44Customs = state => {
    if (state.role === 'market_operator') return supervision(state);
    if (!state.transit || state.role !== 'admin') return '<p>Consultation du dossier de douane.</p>';
    const shipment = state.journey?.shipment;
    const amount = 'type="number" min="0" step="any" required';
    const reference = hidden('reference', shipment?.reference);
    const journeys = (state.journeys || []).filter(row => row?.reference).map(row => [row.reference, row.reference + (row.stage ? ' · ' + stageLabel(row.stage) : '')]);
    let controls = box('readJourney', 'Dossier international',
      pick('reference', 'Dossier international', journeys, state.journeys === null ? 'Liste des dossiers indisponible' : 'Aucun dossier international ouvert', shipment?.reference) +
        (state.journeys === null ? '<p role="status">Lecture des dossiers impossible : réessayer plus tard.</p>' : ''), 'Ouvrir le dossier', !journeys.length);
    if (shipment) {
      const paid = shipment.customs_paid_kmf == null ? 'Non projeté' : escape(shipment.customs_paid_kmf) + ' KMF';
      controls += '<div class="v44-logistics-context"><p>Dossier ' + escape(shipment.reference) + ' · <span data-v44-stage="' + escape(shipment.stage) + '">' + escape(stageLabel(shipment.stage)) + '</span></p>' + (window.KomerceV44LogisticsPresentation?.progression(shipment.stage) || '') + '</div>';
      const presentation = window.KomerceV44LogisticsPresentation;
      const projectedBoxes = state.journey.box_journey?.boxes;
      const boxes = Array.isArray(projectedBoxes) ? projectedBoxes : [];
      if (boxes.length) controls += '<ul class="v44-logistics-boxes" aria-label="Manifeste des KomBox">' + boxes.map(box =>
        '<li data-carrier-box="' + escape(box.reference) + '"><details class="v44-box-detail"><summary class="v44-box-identity">' + escape(box.reference) + '</summary><p>État : ' + escape(presentation?.boxStatusLabel(box.status?.key) || 'Non projeté') + '</p>' + (box.proofs || []).map(event=>'<p class="v44-proof-event">'+escape(presentation?.proofLabel(event.event_type) || 'Événement non reconnu')+' · '+escape(event.proof_ref || 'Non projeté')+'</p>').join('') + '</details></li>').join('') + '</ul>';
      else controls += Array.isArray(projectedBoxes) ? '<p>Aucune KomBox dans le manifeste.</p>' : '<p>Manifeste non projeté.</p>';
      if (shipment.customs_reference) controls += '<p class="v44-logistics-context">Douane ' + escape(shipment.customs_reference) + ' · Droits et taxes ' + paid + '</p>';
    }
    controls += box('createCustoms', 'Créer un dossier de douane',
      '<p>La référence du dossier est générée par le serveur.</p>' + input('shipment_date', 'Date d’expédition', 'type="date" required') +
      input('cif_value_kmf', 'Valeur CIF (KMF)', amount), 'Créer le dossier');
    if (shipment?.stage !== 'arrived') return controls;
    if (!shipment.customs_reference) {
      const open = (state.customs?.shipments || []).filter(row => row.active && row.ref).map(row => [row.ref, row.ref + (row.status ? ' · ' + row.status : '')]);
      return controls + box('linkCustoms', 'Lier le dossier de douane', reference +
        pick('customs_reference', 'Dossier de douane', open, 'Aucun dossier de douane actif à lier') + proof(), 'Lier le dossier', !open.length);
    }
    if (shipment.customs_paid_kmf == null) {
      return controls + box('customsAmount', 'Constater les droits et taxes', reference +
        input('amount_kmf', 'Droits et taxes (KMF)', amount) + proof(), 'Constater les droits et taxes');
    }
    return controls + box('transition', 'Enregistrer la mainlevée', reference +
      hidden('to_stage', 'customs_released') + proof(), 'Enregistrer la mainlevée');
  };
})();
