/* V44 En douane: form controls inside the frozen shell's native panel. */
(function () {
  'use strict';

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
  const stageLabel = stage => window.KomerceInternationalJourneyPanel?.STAGE_LABEL?.[stage] || stage;
  const input = (name, label, attributes = '') =>
    '<label>' + label + '<input name="' + name + '" ' + attributes + '></label>';
  const hidden = (name, value) =>
    '<input type="hidden" name="' + name + '" value="' + escape(value) + '">';
  const proof = () => input('proof_ref', 'Référence du justificatif', 'required maxlength="240"');
  const box = (kind, title, fields, label) =>
    '<section data-wform="' + kind + '"><h3>' + title + '</h3><div class="v4-form">' + fields +
    '<button type="button" class="primary" data-w="' + kind + '">' + label + '</button>' +
    '<p role="status" data-w-out></p></div></section>';

  window.KomerceV44Customs = state => {
    if (!state.transit || state.role !== 'admin') return '<p>Consultation du dossier de douane.</p>';
    const shipment = state.journey?.shipment;
    const dossier = input('customs_reference', 'Référence douane', 'required');
    const amount = 'type="number" min="0" step="any" required';
    const reference = hidden('reference', shipment?.reference);
    let controls = box('readJourney', 'Dossier international',
      input('reference', 'Référence du dossier', 'required value="' + escape(shipment?.reference) + '"'), 'Ouvrir le dossier');
    if (shipment) {
      const paid = shipment.customs_paid_kmf == null ? 'Non projeté' : escape(shipment.customs_paid_kmf) + ' KMF';
      controls += '<p>Dossier ' + escape(shipment.reference) + ' · <span data-v44-stage="' + escape(shipment.stage) + '">' + escape(stageLabel(shipment.stage)) + '</span></p>';
      const boxes = state.journey.box_journey?.boxes || [];
      if (boxes.length) controls += '<ul aria-label="Manifeste des KomBox">' + boxes.map(box =>
        '<li data-carrier-box="' + escape(box.reference) + '">' + escape(box.reference) + '</li>').join('') + '</ul>';
      if (shipment.customs_reference) controls += '<p>Douane ' + escape(shipment.customs_reference) + ' · Droits et taxes ' + paid + '</p>';
    }
    controls += box('createCustoms', 'Créer un dossier de douane', dossier +
      input('shipment_date', 'Date d’expédition', 'type="date" required') +
      input('cif_value_kmf', 'Valeur CIF (KMF)', amount), 'Créer le dossier');
    if (shipment?.stage !== 'arrived') return controls;
    if (!shipment.customs_reference) {
      return controls + box('linkCustoms', 'Lier le dossier de douane', reference + dossier + proof(), 'Lier le dossier');
    }
    if (shipment.customs_paid_kmf == null) {
      return controls + box('customsAmount', 'Constater les droits et taxes', reference +
        input('amount_kmf', 'Droits et taxes (KMF)', amount) + proof(), 'Constater les droits et taxes');
    }
    return controls + box('transition', 'Enregistrer la mainlevée', reference +
      hidden('to_stage', 'customs_released') + proof(), 'Enregistrer la mainlevée');
  };
})();
