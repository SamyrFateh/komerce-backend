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
      return '<tr data-customs-ref="' + escape(row.ref) + '"><td data-label="Dossier">'+escape(row.ref)+'</td><td data-label="Expédition">'+escape(row.journey||'Non disponible')+'</td><td data-label="Retenue"><strong>'+(row.held?'Retenu':'Non retenu')+'</strong></td><td data-label="Motif">'+escape(row.holdReason||'—')+'</td><td data-label="Action autorisée">'+(supervise ? '<details name="v44-customs-supervision"><summary>'+(row.held?'Lever la retenue':'Retenir le dossier')+'</summary>'+form+'</details>' : 'Consultation')+'</td></tr>';
    });
    return '<section class="v44-customs-supervision" aria-label="Dossiers douaniers actifs"><p class="muted">La levée de retenue ne constitue pas une mainlevée douanière.</p>' + (rows.length ? '<div class="v44-history-table-wrap"><table class="v44-business-table" data-v44-list-layout="cards"><thead><tr><th scope="col">Dossier</th><th scope="col">Expédition</th><th scope="col">Retenue</th><th scope="col">Motif</th><th scope="col">Action autorisée</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div>' : '<p>Aucun dossier de douane actif.</p>') + '</section>';
  };
  const owner = {
    hub_ready: 'Agent Hub', handed_over: 'Agent transitaire', forwarder_received: 'Agent transitaire',
    in_transit: 'Agent transitaire', arrived: 'Responsable de marché · Douane',
    customs_released: 'Responsable de marché · Livraison locale', local_delivery: 'Agent relais', relay_received: 'Parcours terminé',
  };
  const customsStatus = value => ({open:'Ouvert',pending:'En attente',declared:'Déclaré',confirmed:'Confirmé',closed:'Clos'})[value] || 'État non disponible';
  const eventLabel = value => ({HUB_HANDOVER:'Remise par le Hub',CARRIER_ACCEPTED:'Prise en charge',CARRIER_LOADED:'Chargement',CARRIER_DEPARTED:'Départ attesté'})[value] || 'Événement non disponible';
  const boxStatus = value => ({not_started:'En attente de remise',hub_handed_over:'Remise par le Hub',carrier_accepted:'Prise en charge confirmée',loaded_awaiting_departure:'Chargée',in_transit:'En transit',arrived_awaiting_relay:'Arrivée · en attente du relais',relay_received:'Reçue au relais'})[value] || 'État non disponible';
  const workspace = (reader, detail) =>
    '<div class="v44-post-workspace"><div class="v44-post-queue" aria-label="File de dossiers">' + reader +
    '</div><div class="v44-post-detail" aria-label="Dossier sélectionné">' + detail + '</div></div>';
  window.KomerceV44Customs = (state,presentation) => {
    if (state.role === 'market_operator') {
      const clears = (state.caps?.markets || []).some(entry => entry.market_code === state.market && entry.capabilities?.includes('customs.clear'));
      if (!clears || !presentation) return supervision(state);
      return clearance(state, presentation) + '<details class="v44-logistics-secondary"><summary>Retenues en douane</summary>' + supervision(state) + '</details>';
    }
    return clearance(state, presentation);
  };
  function clearance(state, presentation) {
    if (!state.transit || !['admin', 'market_operator'].includes(state.role)) return '<p>Consultation · les opérations de douane relèvent de l’administration.</p>';
    const grouped=!!presentation;
    const shipment = state.journey?.shipment;
    const amount = 'type="number" min="0" step="any" required';
    const reference = hidden('reference', shipment?.reference);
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
    const overview = grouped?'<div class="v44-transport-metrics" aria-label="Filtres Douane et acheminement local">'+[['before','Avant arrivée'],['arrived','À dédouaner'],['retained','Retenues'],['local','À acheminer'],['history','Historique']].map(([key,label])=>'<button type="button" data-v44-customs-filter="'+key+'" aria-pressed="'+(filter===key)+'"><strong>'+(Array.isArray(state.journeys)&&(key!=='retained'||Array.isArray(state.customs?.shipments))?allRows.filter(row=>matches(row,key)).length:'Non disponible')+'</strong><span>'+label+'</span></button>').join('')+'</div><p class="muted">Comptage des dossiers projetés par le serveur. Les retenues peuvent recouper les autres files.</p>':'<div class="v44-post-stage-strip" aria-label="Situation des expéditions pour la douane">' +
      groups.map(([label, stages]) => '<div class="v44-post-stage-card"><strong>' +
        (Array.isArray(state.journeys) ? state.journeys.filter(row => row?.reference && stages.includes(row.stage)).length : 'Non disponible') +
        '</strong><span>' + label + '</span></div>').join('') +
      '</div><p class="muted">Les actions de douane concernent uniquement les dossiers arrivés. Comptage limité aux dossiers projetés par le serveur.</p>';
    const queue=window.KomerceV44LogisticsPresentation?.journeyQueue(journeys,shipment?.reference)||'';
    const selector=pick('reference','Choisir un dossier international',journeys,state.journeys===null?'Liste des dossiers indisponible':'Aucun dossier international ouvert',shipment?.reference);
    const search=grouped&&queue?'<label>Rechercher une référence<input type="search" data-v44-transport-search autocomplete="off"></label><p class="muted" role="status" data-v44-journey-search-status></p>':'';
    const reader = overview + box('readJourney', grouped?'Expéditions':'Dossiers internationaux · Douane',
      search+queue+(grouped&&queue?'<div hidden aria-hidden="true">'+selector+'</div>':selector)+
      (state.journeys===null?'<p role="status">Lecture des dossiers impossible : réessayer plus tard.</p>':''),'Ouvrir le dossier',!journeys.length)
      .replace(grouped&&queue?'class="primary" data-w="readJourney"':'__no_match__','hidden aria-hidden="true" style="display:none!important" class="primary" data-w="readJourney"');
    if (!shipment?.reference || grouped&&!journeys.some(row=>row[0]===shipment.reference)) return workspace(reader, '<p role="status">Sélectionnez une expédition pour consulter son dossier.</p>');
    const paid = shipment.customs_paid_kmf == null ? 'Non disponible' : escape(shipment.customs_paid_kmf) + ' KMF';
    const controls = '<div class="v44-logistics-context"><div class="v44-dossier-identity"><span class="muted">Expédition sélectionnée</span><h3>' + escape(shipment.reference) + '</h3></div><p><strong>Responsable actuel : ' +
      escape(owner[shipment.stage] || 'Non disponible') + '</strong></p><p>État : <span data-v44-stage="' + escape(shipment.stage) + '">' + escape(stageLabel(shipment.stage)) + '</span></p>' +
      (shipment.customs_reference ? '<p>Douane ' + escape(shipment.customs_reference) + ' · Droits et taxes ' + paid + '</p>' : '') +
      (grouped?'<details class="v44-logistics-secondary"><summary>Parcours du dossier</summary>'+(window.KomerceV44LogisticsPresentation?.progression(shipment.stage)||'')+'</details>':(window.KomerceV44LogisticsPresentation?.progression(shipment.stage)||'')) + '</div>';
    const projectedBoxes = state.journey.box_journey?.boxes; const boxes = Array.isArray(projectedBoxes) ? projectedBoxes : [];
    const manifest = boxes.length ? '<details class="v44-logistics-secondary"><summary>Manifeste et preuves des KOMBOX</summary><ul class="v44-logistics-boxes" aria-label="Manifeste des KOMBOX">' + boxes.map(box =>
      '<li data-carrier-box="' + escape(box.reference) + '"><details class="v44-box-detail"><summary class="v44-box-identity">' + escape(box.reference) + '</summary><p>État : ' + escape(window.KomerceV44LogisticsPresentation?.boxStatusLabel(box.status?.key) || boxStatus(box.status?.key)) + '</p>' + (box.proofs || []).map(event=>'<p class="v44-proof-event">'+escape(window.KomerceV44LogisticsPresentation?.proofLabel(event.event_type) || eventLabel(event.event_type))+' · '+escape(event.proof_ref || 'Non disponible')+'</p>').join('') + '</details></li>').join('') + '</ul></details>' : Array.isArray(projectedBoxes) ? '<p>Aucune KOMBOX dans le manifeste.</p>' : '<p>Manifeste non disponible.</p>';
    if (state.journeys === null) return workspace(reader, controls + '<p role="status">Aucune action tant que la liste des dossiers est indisponible.</p>' + manifest);
    if(grouped&&shipment.stage==='customs_released'){
      const linked=state.customs?.shipments?.find(row=>row.ref===shipment.customs_reference);
      if(!linked||!linked.active||linked.held)return workspace(reader,controls+'<p role="status">Dossier douanier indisponible, inactif ou retenu. Aucun acheminement à confirmer.</p>'+manifest);
      return workspace(reader,controls+box('transition','Confirmer l’acheminement vers les relais',reference+hidden('to_stage','local_delivery')+input('proof_ref','Justificatif de l’acheminement local','required maxlength="240"'),'Confirmer l’acheminement local')+manifest);
    }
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
      return workspace(reader, controls + (open.length ? link + '<details class="v44-logistics-secondary"><summary>Créer un autre dossier douanier</summary>' + create + '</details>' : create) + manifest);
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
  }
})();
