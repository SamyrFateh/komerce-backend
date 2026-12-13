/* V44 En douane: form controls inside the frozen shell's native panel. */
(function () {
  'use strict';

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
  const stageLabel = stage => window.KomerceInternationalJourneyPanel?.STAGE_LABEL?.[stage] || ({hub_ready:'En préparation au Hub',handed_over:'Remis au transitaire',forwarder_received:'Réceptionné par le transitaire',in_transit:'En transit',arrived:'Arrivé à destination',customs_released:'Mainlevée confirmée',local_delivery:'Acheminement local',relay_received:'Réception relais attestée'})[stage] || 'Étape non projetée';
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
        ? box('releaseCustoms', 'Lever la retenue de ' + escape(row.ref), hidden('reference', row.ref) + input('note', 'Note (facultative)', 'maxlength="500"'), 'Libérer la retenue')
        : box('holdCustoms', 'Retenir ' + escape(row.ref), hidden('reference', row.ref) + input('reason', 'Motif de retenue', 'required minlength="3" maxlength="500"'), 'Placer en retenue');
      return '<li data-customs-ref="' + escape(row.ref) + '">' + escape(row.ref) + ' · ' + (row.held ? 'Retenu' + (row.holdReason ? ' (' + escape(row.holdReason) + ')' : '') : 'Non retenu') + (supervise ? form : '') + '</li>';
    });
    return '<section><h3>Retenue en douane · Responsable marché</h3><p>La levée de retenue ne constitue pas une mainlevée douanière.</p>' + (rows.length ? '<ul>' + rows.join('') + '</ul>' : '<p>Aucun dossier de douane actif.</p>') + '</section>';
  };
  const owner = {
    hub_ready: 'Agent Hub', handed_over: 'Agent transitaire', forwarder_received: 'Agent transitaire',
    in_transit: 'Agent transitaire', arrived: 'Administration · Douane',
    customs_released: 'Hub · Logistique locale', local_delivery: 'Agent relais', relay_received: 'Parcours terminé',
  };
  const customsStatus = value => ({open:'Ouvert',pending:'En attente',declared:'Déclaré',confirmed:'Confirmé',closed:'Clos'})[value] || 'État non projeté';
  const eventLabel = value => ({HUB_HANDOVER:'Remise par le Hub',CARRIER_ACCEPTED:'Prise en charge',CARRIER_LOADED:'Chargement',CARRIER_DEPARTED:'Départ attesté'})[value] || 'Événement non projeté';
  const boxStatus = value => ({not_started:'En attente de remise',hub_handed_over:'Remise par le Hub',carrier_accepted:'Prise en charge confirmée',loaded_awaiting_departure:'Chargée',in_transit:'En transit',arrived_awaiting_relay:'Arrivée · en attente du relais',relay_received:'Reçue au relais'})[value] || 'État non projeté';
  const workspace = (reader, detail) =>
    '<div class="v44-post-workspace"><div class="v44-post-queue" aria-label="File de dossiers">' + reader +
    '</div><div class="v44-post-detail" aria-label="Dossier sélectionné">' + detail + '</div></div>';
  window.KomerceV44Customs = state => {
    if (state.role === 'market_operator') return supervision(state);
    if (!state.transit || state.role !== 'admin') return '<p>Consultation · les opérations de douane relèvent de l’administration.</p>';
    const shipment = state.journey?.shipment;
    const amount = 'type="number" min="0" step="any" required';
    const reference = hidden('reference', shipment?.reference);
    const journeys = (state.journeys || []).filter(row => row?.reference).map(row => [row.reference,
      (row.stage === 'arrived' ? 'À traiter · ' : '') + row.reference + (row.stage ? ' · ' + stageLabel(row.stage) : ''), row.stage === 'arrived']);
    // The same server journey list supplies the overview and the selectable dossiers.
    // These are current stage groups, not a reconstruction of past events.
    const groups = [
      ['Avant arrivée', ['hub_ready','handed_over','forwarder_received','in_transit']],
      ['Arrivés · douane', ['arrived']],
      ['Après mainlevée', ['customs_released','local_delivery','relay_received']],
    ];
    const overview = '<div class="v44-post-stage-strip" aria-label="Situation des expéditions pour la douane">' +
      groups.map(([label, stages]) => '<div class="v44-post-stage-card"><strong>' +
        (Array.isArray(state.journeys) ? state.journeys.filter(row => row?.reference && stages.includes(row.stage)).length : 'Non projeté') +
        '</strong><span>' + label + '</span></div>').join('') +
      '</div><p class="muted">Les actions de douane concernent uniquement les dossiers arrivés. Comptage limité aux dossiers projetés par le serveur.</p>';
    const reader = overview + box('readJourney', 'Dossiers internationaux · Douane',
      (window.KomerceV44LogisticsPresentation?.journeyQueue(journeys, shipment?.reference) || '') +
      pick('reference', 'Choisir un dossier international', journeys, state.journeys === null ? 'Liste des dossiers indisponible' : 'Aucun dossier international ouvert', shipment?.reference) +
        (state.journeys === null ? '<p role="status">Lecture des dossiers impossible : réessayer plus tard.</p>' : ''), 'Ouvrir le dossier', !journeys.length);
    if (!shipment?.reference) return workspace(reader, '<p role="status">Ouvrez un dossier pour voir les opérations de douane attendues.</p>');
    const paid = shipment.customs_paid_kmf == null ? 'Non projeté' : escape(shipment.customs_paid_kmf) + ' KMF';
    const controls = '<div class="v44-logistics-context"><h3>Dossier actif : ' + escape(shipment.reference) + '</h3><p><strong>Responsable actuel : ' +
      escape(owner[shipment.stage] || 'Non projeté') + '</strong></p><p>État : <span data-v44-stage="' + escape(shipment.stage) + '">' + escape(stageLabel(shipment.stage)) + '</span></p>' +
      (shipment.customs_reference ? '<p>Douane ' + escape(shipment.customs_reference) + ' · Droits et taxes ' + paid + '</p>' : '') +
      (window.KomerceV44LogisticsPresentation?.progression(shipment.stage) || '') + '</div>';
    const boxes = state.journey.box_journey?.boxes || [];
    const manifest = boxes.length ? '<details class="v44-logistics-secondary"><summary>Manifeste et preuves des KomBox</summary><ul class="v44-logistics-boxes" aria-label="Manifeste des KomBox">' + boxes.map(box =>
      '<li data-carrier-box="' + escape(box.reference) + '"><details class="v44-box-detail"><summary class="v44-box-identity">' + escape(box.reference) + '</summary><p>État : ' + escape(boxStatus(box.status?.key)) + '</p>' + (box.proofs || []).map(event=>'<p class="v44-proof-event">'+escape(eventLabel(event.event_type))+' · '+escape(event.proof_ref || 'Non projeté')+'</p>').join('') + '</details></li>').join('') + '</ul></details>' : '';
    if (state.journeys === null) return workspace(reader, controls + '<p role="status">Aucune action tant que la liste des dossiers est indisponible.</p>' + manifest);
    if (shipment.stage !== 'arrived') return workspace(reader, controls + '<p role="status">' +
      (['customs_released','local_delivery','relay_received'].includes(shipment.stage) ? 'Mainlevée enregistrée · la suite relève de la logistique locale ou du relais.' : 'En attente de l’arrivée confirmée par le transitaire.') + '</p>' + manifest);
    const customsRows = state.customs?.shipments;
    if (!Array.isArray(customsRows)) return workspace(reader, controls + '<p role="status">Lecture des dossiers douaniers indisponible. Réessayez avant toute opération.</p>' + manifest);
    // The writer accepts canonical KMF fields. Never relabel the amount in the market currency.
    const currencyNote = state.scope?.currency && state.scope.currency !== 'KMF'
      ? '<p>Les montants de ce dossier sont enregistrés en KMF dans le système ; devise du marché : ' + escape(state.scope.currency) + '. Aucune conversion automatique.</p>' : '';
    if (!shipment.customs_reference) {
      const open = customsRows.filter(row => row.active && row.ref && !row.held && !row.journey).map(row => [row.ref, row.ref + ' · ' + customsStatus(row.status)]);
      const create = box('createCustoms', 'Créer le dossier douanier de cette expédition',
        reference + '<p>La référence du dossier douanier est générée par le serveur. Il faudra ensuite le lier à cette expédition.</p>' + currencyNote +
        input('shipment_date', 'Date d’expédition', 'type="date" required') + input('cif_value_kmf', 'Valeur CIF (KMF)', amount), 'Créer le dossier douanier');
      const link = box('linkCustoms', 'Associer le dossier douanier existant', reference +
        pick('customs_reference', 'Dossier de douane', open, 'Aucun dossier de douane actif à lier') + proof(), 'Associer le dossier', !open.length);
      return workspace(reader, controls + (open.length ? link + '<details class="v44-logistics-secondary"><summary>Créer un autre dossier douanier</summary>' + create + '</details>' : create + link) + manifest);
    }
    const linked = customsRows.find(row => row.ref === shipment.customs_reference);
    if (!linked || !linked.active) return workspace(reader, controls + '<p role="status">Dossier douanier lié indisponible ou inactif. Vérifiez le dossier avant toute opération.</p>' + manifest);
    if (linked.held) return workspace(reader, controls + '<p role="status">Dossier retenu en douane. Attendre la levée de retenue par le responsable habilité ; ce n’est pas une mainlevée.</p>' + manifest);
    if (shipment.customs_paid_kmf == null) {
      return workspace(reader, controls + box('customsAmount', 'Constater les droits et taxes', reference + currencyNote +
        input('amount_kmf', 'Droits et taxes constatés (KMF)', amount) + input('proof_ref', 'Justificatif des droits et taxes', 'required maxlength="240"'), 'Constater les droits et taxes') + manifest);
    }
    return workspace(reader, controls + box('transition', 'Enregistrer la mainlevée douanière', reference +
      hidden('to_stage', 'customs_released') + input('proof_ref', 'Justificatif de mainlevée douanière', 'required maxlength="240"'), 'Enregistrer la mainlevée') + manifest);
  };
})();
