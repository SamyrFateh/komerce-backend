/* V44 En douane: form controls inside the frozen shell's native panel. */
(function () {
  'use strict';

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
  const stageLabel = stage => window.KomerceInternationalJourneyPanel?.STAGE_LABEL?.[stage] || ({hub_ready:'En préparation au Hub',handed_over:'Remis au transitaire',forwarder_received:'Réceptionné par le transitaire',in_transit:'En transit',arrived:'Arrivé à destination',customs_released:'Mainlevée confirmée',local_delivery:'Acheminement local',relay_received:'Réception relais attestée'})[stage] || 'Étape non disponible';
  const input = (name, label, attributes = '') =>
    '<label>' + label + '<input name="' + name + '" ' + attributes + '></label>';
  // Choix lisible d'un objet existant (jamais de saisie libre d'identifiant) : liste vide ou illisible = message + geste désactivé.
  const pick = (name, label, rows, empty, selected) => '<label>' + label + '<select name="' + name + '" data-pick>' +
    (rows.length ? rows.map(([value, text]) => '<option value="' + escape(value) + '"' + (value === selected ? ' selected' : '') + '>' + escape(text) + '</option>').join('')
      : '<option value="">' + escape(empty) + '</option>') + '</select></label>';
  const hidden = (name, value) =>
    '<input type="hidden" name="' + name + '" value="' + escape(value) + '">';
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
      return '<tr data-customs-ref="' + escape(row.ref) + '"><td data-label="Dossier">'+escape(row.ref)+'</td><td data-label="Expédition">'+escape(row.journey||'Non disponible')+'</td><td data-label="Retenue"><strong>'+(row.held?'Retenu':'Non retenu')+'</strong></td><td data-label="Motif">'+escape(row.holdReason||'—')+'</td><td data-label="Action autorisée">'+(supervise ? '<details name="v44-customs-supervision"><summary>'+(row.held?'Lever la retenue':'Retenir le dossier')+'</summary>'+form+'</details>' : 'Consultation')+'</td></tr>';
    });
    return '<section class="v44-customs-supervision" aria-label="Dossiers douaniers actifs"><p class="muted">La levée de retenue ne constitue pas une mainlevée douanière.</p>' + (rows.length ? '<div class="v44-history-table-wrap"><table class="v44-business-table" data-v44-list-layout="cards"><thead><tr><th scope="col">Dossier</th><th scope="col">Expédition</th><th scope="col">Retenue</th><th scope="col">Motif</th><th scope="col">Action autorisée</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div>' : '<p>Aucun dossier de douane actif.</p>') + '</section>';
  };
  const owner = {
    hub_ready: 'Agent Hub', handed_over: 'Agent transitaire', forwarder_received: 'Agent transitaire',
    in_transit: 'Agent transitaire', arrived: 'Responsable de marché · Douane',
    customs_released: 'Responsable de marché · Livraison locale', local_delivery: 'Agent relais', relay_received: 'Parcours terminé',
  };
  const eventLabel = value => ({HUB_HANDOVER:'Remise par le Hub',CARRIER_ACCEPTED:'Prise en charge',CARRIER_LOADED:'Chargement',CARRIER_DEPARTED:'Départ attesté'})[value] || 'Événement non disponible';
  const boxStatus = value => ({not_started:'En attente de remise',hub_handed_over:'Remise par le Hub',carrier_accepted:'Prise en charge confirmée',loaded_awaiting_departure:'Chargée',in_transit:'En transit',arrived_awaiting_relay:'Arrivée · en attente du relais',relay_received:'Reçue au relais'})[value] || 'État non disponible';
  const workspace = (reader, detail) =>
    '<div class="v44-post-workspace"><div class="v44-post-queue" aria-label="File de dossiers">' + reader +
    '</div><div class="v44-post-detail" aria-label="Dossier sélectionné">' + detail + '</div></div>';
  window.KomerceV44Customs = (state,presentation) => {
    if (state.role === 'market_operator') {
      const clears = (state.caps?.markets || []).some(entry => entry.market_code === state.market && entry.capabilities?.includes('customs.clear'));
      if (!clears || !presentation) return supervision(state);
      return clearance(state, presentation) + '<section class="v44-logistics-secondary"><h3>Retenues en douane</h3>' + supervision(state) + '</section>';
    }
    return clearance(state, presentation);
  };
  function clearance(state, presentation) {
    if (!state.transit || !['admin', 'market_operator'].includes(state.role)) return '<p>Consultation · les opérations de douane relèvent de l’administration.</p>';
    const grouped=!!presentation;
    const shipment = state.journey?.shipment;
    const allRows=(state.journeys || []).filter(row => row?.reference);
    const heldRefs=new Set((state.customs?.shipments || []).filter(row=>row.active&&row.held&&row.journey).map(row=>row.journey));
    const matches=(row,key)=>key==='retained'?heldRefs.has(row.reference):key==='before'?['hub_ready','handed_over','forwarder_received','in_transit'].includes(row.stage):key==='arrived'?row.stage==='arrived':key==='local'?row.stage==='customs_released':key==='history'?['local_delivery','relay_received'].includes(row.stage):true;
    const filter=grouped?(presentation.filter||'arrived'):null;
    const journeys = allRows.filter(row=>!grouped||matches(row,filter)).map(row => [row.reference,
      (grouped?'':(row.stage === 'arrived' ? 'À traiter · ' : '') + row.reference) + (row.stage ? (grouped?'':' · ') + stageLabel(row.stage) : '')+(heldRefs.has(row.reference)?' · Retenu':''), (row.stage === 'arrived'||grouped&&row.stage==='customs_released')&&!heldRefs.has(row.reference)]);
    // The same server journey list supplies the overview and the selectable dossiers.
    // These are current stage groups, not a reconstruction of past events.
    const groups = [
      ['Avant arrivée', ['hub_ready','handed_over','forwarder_received','in_transit']],
      ['Arrivés · douane', ['arrived']],
      ['Après mainlevée', ['customs_released','local_delivery','relay_received']],
    ];
    const overview = grouped?'<div class="v44-transport-metrics" aria-label="Filtres Douane et acheminement local">'+[['before','Avant arrivée'],['arrived','À dédouaner'],['retained','Retenues'],['local','À acheminer'],['history','Historique']].map(([key,label])=>'<button type="button" data-v44-customs-filter="'+key+'" aria-pressed="'+(filter===key)+'"><strong>'+(Array.isArray(state.journeys)&&(key!=='retained'||Array.isArray(state.customs?.shipments))?allRows.filter(row=>matches(row,key)).length:'Non disponible')+'</strong><span>'+label+'</span></button>').join('')+'</div>':'<div class="v44-post-stage-strip" aria-label="Situation des expéditions pour la douane">' +
      groups.map(([label, stages]) => '<div class="v44-post-stage-card"><strong>' +
        (Array.isArray(state.journeys) ? state.journeys.filter(row => row?.reference && stages.includes(row.stage)).length : 'Non disponible') +
        '</strong><span>' + label + '</span></div>').join('') +
      '</div><p class="muted">Les actions de douane concernent uniquement les dossiers arrivés. Comptage limité aux dossiers projetés par le serveur.</p>';
    const queue=window.KomerceV44LogisticsPresentation?.journeyQueue(journeys,shipment?.reference)||'';
    const selector=pick('reference','Choisir un dossier international',journeys,state.journeys===null?'Liste des dossiers indisponible':'Aucun dossier international ouvert',shipment?.reference);
    const search=grouped&&queue?'<label>Rechercher une référence<input type="search" data-v44-transport-search autocomplete="off"></label><p class="muted" role="status" data-v44-journey-search-status></p>':'';
    const empty = grouped && Array.isArray(state.journeys) && !journeys.length;
    const reader = overview + (empty ? '<section data-wform="readJourney"><p role="status" data-w-out>Aucune expédition dans cette liste.</p></section>' : box('readJourney', grouped?'Expéditions':'Dossiers internationaux · Douane',
      search+queue+(grouped&&queue?'<div hidden aria-hidden="true">'+selector+'</div>':selector)+
      (state.journeys===null?'<p role="status">Lecture des dossiers impossible : réessayer plus tard.</p>':''),'Ouvrir le dossier',!journeys.length)
      .replace(grouped&&queue?'class="primary" data-w="readJourney"':'__no_match__','hidden aria-hidden="true" style="display:none!important" class="primary" data-w="readJourney"'));
    if (empty) return workspace(reader, '');
    if (!shipment?.reference || grouped&&!journeys.some(row=>row[0]===shipment.reference)) return workspace(reader, '<p role="status">Sélectionnez une expédition pour consulter son dossier.</p>');
    const paid = shipment.customs_paid_kmf == null ? 'Non disponible' : escape(shipment.customs_paid_kmf) + ' KMF';
    const controls = '<div class="v44-logistics-context"><div class="v44-dossier-identity"><span class="muted">Expédition sélectionnée</span><h3>' + escape(shipment.reference) + '</h3></div><p><strong>Responsable actuel : ' +
      escape(owner[shipment.stage] || 'Non disponible') + '</strong></p><p>État : <span data-v44-stage="' + escape(shipment.stage) + '">' + escape(stageLabel(shipment.stage)) + '</span></p>' +
      (shipment.customs_reference ? '<p>Douane ' + escape(shipment.customs_reference) + ' · Droits et taxes ' + paid + '</p>' : '') +
      (window.KomerceV44LogisticsPresentation?.progression(shipment.stage)||'') + '</div>';
    const projectedBoxes = state.journey.box_journey?.boxes; const boxes = Array.isArray(projectedBoxes) ? projectedBoxes : [];
    const manifest = boxes.length ? '<section class="v44-logistics-secondary"><h4>KOMBOX du dossier</h4><ul class="v44-logistics-boxes" aria-label="Manifeste des KOMBOX">' + boxes.map(box =>
      '<li data-carrier-box="' + escape(box.reference) + '"><details class="v44-box-detail"><summary class="v44-box-identity">' + escape(box.reference) + '</summary><p>État : ' + escape(window.KomerceV44LogisticsPresentation?.boxStatusLabel(box.status?.key) || boxStatus(box.status?.key)) + '</p>' + (box.proofs || []).map(event=>'<p class="v44-proof-event">'+escape(window.KomerceV44LogisticsPresentation?.proofLabel(event.event_type) || eventLabel(event.event_type))+' · '+escape(event.proof_ref || 'Non disponible')+'</p>').join('') + '</details></li>').join('') + '</ul></section>' : Array.isArray(projectedBoxes) ? '<p>Aucune KOMBOX dans le manifeste.</p>' : '<p>Manifeste non disponible.</p>';
    if (state.journeys === null) return workspace(reader, controls + '<p role="status">Aucune action tant que la liste des dossiers est indisponible.</p>' + manifest);
    if (['arrived','customs_released'].includes(shipment.stage)) return workspace(reader, controls + '<div data-v44-shipment-steps="customs"></div>' + manifest);
    return workspace(reader, controls + '<p role="status">' + (['local_delivery','relay_received'].includes(shipment.stage)
      ? 'Dédouané. La suite se passe au relais.' : 'En attente de l’arrivée confirmée par le transitaire.') + '</p>' + manifest);
  }
})();
