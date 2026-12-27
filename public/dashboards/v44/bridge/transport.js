/* Live transport controls projected inside the frozen V44 Expéditions panel. */
(function () {
  'use strict';

  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
  const stageLabel = stage => window.KomerceInternationalJourneyPanel?.STAGE_LABEL?.[stage] || ({hub_ready:'En préparation au Hub',handed_over:'Remis au transitaire',forwarder_received:'Réceptionné par le transitaire',in_transit:'En transit',arrived:'Arrivé à destination',customs_released:'Mainlevée confirmée',local_delivery:'Acheminement local',relay_received:'Réception relais attestée'})[stage] || 'Étape non disponible';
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

  // V44_DIRECT_SHIPMENT_COMPACT: the fixed reference is already the active dossier.
  // Keep the native read control attached (the server writer checks its scope).
  const workspace = (reader, detail, pinned=false) =>
    '<div class="v44-post-workspace"'+(pinned?' data-v44-transport-pinned':'')+'><div class="v44-post-queue" aria-label="File de dossiers"'+(pinned?' hidden aria-hidden="true"':'')+'>' + reader +
    '</div><div class="v44-post-detail" aria-label="Dossier sélectionné">' + detail + '</div></div>';

  function manifest(detail) {
    if (!detail) return '';
    const ship = detail.shipment;
    const presentation = window.KomerceV44LogisticsPresentation;
    const projectedBoxes = detail.box_journey?.boxes;
    const boxes = Array.isArray(projectedBoxes) ? projectedBoxes : [];
    const weights = new Map((detail.hub_units || []).map(unit => [unit.unit_id, unit.gross_weight_kg]));
    const value = (data, suffix = '') => data == null || data === '' ? 'Non disponible' : escape(data) + suffix;
    const counts = presentation?.manifestCounts(projectedBoxes) || [['Au manifeste',null],['Prises en charge',null],['Chargées',null]];
    return '<section class="v44-logistics-manifest" aria-label="Manifeste des KOMBOX"><p>Suivi ' + value(ship.tracking_reference) + (ship.transport_mode !== 'air' ? ' · Conteneur ' + value(ship.container_reference) : '') +
      ' · ' + (ship.transport_mode === 'air' ? 'LTA ' : ship.transport_mode === 'sea' ? 'Connaissement maritime ' : 'Document de transport ') + value(ship.bill_of_lading_ref) + '</p>' +
      '<div class="v44-logistics-counts" aria-label="Progression des scans">' + counts.map(([label, count]) =>
        '<div class="panel v44-physical-metric"><span>' + escape(label) + '</span> <strong class="value">' + value(count) + '</strong></div>').join('') + '</div>' +
      (boxes.length ? '<ul class="v44-logistics-boxes">' + boxes.map(box => '<li data-carrier-box="' + escape(box.reference) + '">' +
        '<details class="v44-box-detail"><summary class="v44-box-identity"><strong>' + escape(box.reference) + '</strong> · ' + value(presentation?.boxStatusLabel(box.status?.key)) + '</summary>' +
        '<p>Poids brut ' + value(weights.get(box.unit_id), ' kg') + '</p>' +
        (box.proofs || []).map(event => '<div class="v44-proof-event" data-v44-event="' + escape(event.event_type) + '"><strong>' + escape(presentation?.proofLabel(event.event_type) || 'Événement non reconnu') + '</strong><span>Preuve : ' + value(event.proof_ref) +
          ' · Acteur ' + value(event.actor_id) + ' · ' + value(event.occurred_at) +
          (event.transport ? ' · Suivi ' + value(event.transport.tracking_reference || event.transport.bill_of_lading_ref) +
            ' · Conteneur ' + value(event.transport.container_reference) : '') + '</span></div>').join('') +
        '</details></li>').join('') + '</ul>' : (Array.isArray(projectedBoxes)?'<p>Aucune KOMBOX dans le manifeste.</p>':'<p>Manifeste non disponible.</p>')) + '</section>';
  }

  // The server owns authorization and state transitions. This map only projects the
  // next useful UI task, never an authorization or a physical event.
  const owner = {
    hub_ready: 'Agent Hub', handed_over: 'Agent transitaire', forwarder_received: 'Agent transitaire',
    in_transit: 'Agent transitaire', arrived: 'Administration · Douane',
    customs_released: 'Hub · Logistique locale', local_delivery: 'Agent relais', relay_received: 'Parcours terminé',
  };
  const roles = {
    hub_ready: 'agent_hub', handed_over: 'agent_transitaire', forwarder_received: 'agent_transitaire',
    in_transit: 'agent_transitaire', customs_released: 'agent_hub',
  };
  const hidden = (name, value) => '<input type="hidden" name="' + name + '" value="' + escape(value) + '">';
  const taskLabels = {
    hub_ready: ['HUB_HANDOVER', 'Remettre une KOMBOX au transitaire', 'handed_over', 'Confirmer la remise du dossier'],
    handed_over: ['CARRIER_ACCEPTED', 'Réceptionner une KOMBOX du Hub', 'forwarder_received', 'Confirmer la réception du dossier'],
    forwarder_received: ['CARRIER_LOADED', 'Charger une KOMBOX', 'in_transit', 'Confirmer le départ du dossier'],
    in_transit: [null, null, 'arrived', 'Confirmer l’arrivée à destination'],
    customs_released: [null, null, 'local_delivery', 'Confirmer l’acheminement local'],
  };
  const descriptions = {
    hub_ready: 'Remise des KOMBOX puis confirmation du dossier.',
    handed_over: 'Réception physique puis confirmation de la prise en charge.',
    forwarder_received: 'Suivi du transport, chargement, départ physique puis confirmation du dossier.',
    in_transit: 'Confirmer l’arrivée effective à destination.',
    customs_released: 'Acheminer les KOMBOX libérées vers les relais.',
  };
  const transportStages = ['handed_over','forwarder_received','in_transit'];
  const pastStages = ['forwarder_received','in_transit','arrived','customs_released','local_delivery','relay_received'];
  const transportFilters = [['handed_over','À réceptionner'],['forwarder_received','À charger / à expédier'],['in_transit','En transit']];
  function transportRows(rows, mode, filter) {
    if (!Array.isArray(rows)) return [];
    return rows.filter(row => row?.reference && (mode==='history' ? pastStages.includes(row.stage) : transportStages.includes(row.stage)) &&
      (mode!=='work'||!filter||row.stage===filter));
  }
  function carrierAction(detail) {
    const ship=detail?.shipment;
    if(!ship)return null;
    if(ship.stage==='in_transit')return 'transition';
    const boxes=detail.box_journey?.boxes;
    if(!Array.isArray(boxes)||boxes.some(box=>!Array.isArray(box.proofs)))return null;
    const complete=event=>boxes.every(box=>box.proofs.some(p=>p.event_type===event));
    if(ship.stage==='handed_over')return boxes.length&&!complete('CARRIER_ACCEPTED')?'CARRIER_ACCEPTED':'transition';
    if(ship.stage==='forwarder_received'){
      if(boxes.length&&!complete('CARRIER_LOADED'))return 'CARRIER_LOADED';
      if((!ship.tracking_reference&&!ship.bill_of_lading_ref)||(ship.transport_mode==='sea'&&!ship.container_reference))return 'tracking';
      if(boxes.length&&!complete('CARRIER_DEPARTED'))return 'CARRIER_DEPARTED';
      return 'transition';
    }
    return null;
  }
  window.KomerceV44TransportNextAction=carrierAction;
  window.KomerceV44Transport = (state, reference, presentation, options={}) => {
    if (!state.transit || !['admin', 'agent_hub', 'agent_transitaire'].includes(state.role)) {
      return '<p role="status">Lecture des expéditions indisponible.</p>';
    }
    const post = !reference && ['admin','agent_transitaire'].includes(state.role) && presentation;
    const mode = post ? presentation.mode : null;
    const filter = post ? presentation.filter : null;
    const entries = post ? transportRows(state.journeys,mode,filter) : (state.journeys || []).filter(row => row?.reference);
    const ship = state.journey?.shipment;
    const active = ship?.reference && (!post||entries.some(row=>row.reference===ship.reference)) ? ship.reference : null;
    const rows = entries.map(row => {
      const mine = mode !== 'history' && roles[row.stage] && (state.role === 'admin' || roles[row.stage] === state.role);
      return [row.reference, (post ? '' : (mine ? 'À traiter · ' : '') + row.reference) +
        (row.stage ? (post?'':' · ') + stageLabel(row.stage) + ' · ' + (owner[row.stage] || 'Responsable non disponible') : ''), Boolean(mine)];
    });
    const ref = reference ? input('reference', 'Dossier international', 'required readonly value="' + escape(reference) + '"')
      : pick('reference', 'Choisir un dossier international', rows, state.journeys === null ? 'Liste des dossiers indisponible' : 'Aucun dossier international ouvert', active) +
        (state.journeys === null ? '<p role="status">Lecture des dossiers impossible : réessayer plus tard.</p>' : '');
    const queue = !reference ? (window.KomerceV44LogisticsPresentation?.journeyQueue(rows, active) || '') : '';
    const search = post ? '<label>Rechercher une référence<input type="search" data-v44-transport-search autocomplete="off"></label><p class="muted" role="status" data-v44-journey-search-status></p>' : '';
    // The existing reader still uses its select and button as internal routing
    // controls. When the clickable queue exists they are not user-facing.
    const readerFields=post&&queue?search+queue+'<div hidden aria-hidden="true">'+ref+'</div>':search+queue+ref;
    const reader = controls('readJourney', mode==='history'?'Dossiers avec prise en charge attestée':post?'Expéditions':'Dossiers internationaux', readerFields, 'Ouvrir le dossier', !reference && !rows.length).replace('<section data-wform="readJourney">','<section data-wform="readJourney"'+(post&&queue?' data-v44-transport-queue-only':'')+'>').replace(post&&queue?'class="primary" data-w="readJourney"':'__no_match__','hidden aria-hidden="true" class="primary" data-w="readJourney"');
    const heading = post ? '<div data-v44-transport-current="'+escape(mode)+'"><div class="v44-transport-menu"'+(state.role==='agent_transitaire'?' hidden aria-hidden="true" style="display:none!important"':'')+'>'+
      [['work','Transport en cours'],['history','Historique transport']].map(([key,label])=>'<button type="button" data-v44-transport-view="'+key+'" aria-pressed="'+(mode===key)+'">'+label+'</button>').join('')+'</div>'+
      (mode==='work'?'<div class="v44-transport-metrics">'+transportFilters.map(([stage,label])=>'<button type="button" data-v44-transport-filter="'+stage+'" aria-pressed="'+(filter===stage)+'"><strong>'+ (Array.isArray(state.journeys)?transportRows(state.journeys,'work',stage).length:'Non disponible')+'</strong><span>'+label+'</span></button>').join('')+'</div><p class="muted">Chargement et départ sont distingués dans les preuves par KOMBOX du dossier, pas dans le compteur global.</p>':'')+
      '<p class="muted">'+(mode==='history'?'Consultation des prises en charge attestées, sans intervention.':'Dossiers sous responsabilité transitaire.')+' · 100 derniers dossiers au maximum.</p></div>' : '';
    const layout = (left,right) => heading + workspace(left,right,Boolean(reference&&active===reference&&state.role==='agent_hub'&&ship?.stage==='hub_ready'));
    // Historical per-parcel action is distinct from international custody.
    const parcels = (state.transit.ready || []).concat(state.transit.inTransit || []).filter(row => row.parcel)
      .map(row => [row.parcel, row.parcel + ' · commande ' + (row.order || '—') + ' · ' + (row.units ?? 0) + ' article(s)']);
    const legacy = reference || mode==='history' || (post&&!parcels.length) ? '' : '<details class="v44-logistics-secondary"><summary>Transit d’un colis hors parcours international</summary>' +
      controls('confirmTransit', 'Confirmer le transit d’un colis', pick('reference', 'Colis', parcels, 'Aucun colis à confirmer sur ce marché') +
        input('notes', 'Notes'), 'Confirmer le transit du colis', !parcels.length) + '</details>';
    if (!active || (reference && reference !== active)) {
      return layout(reader, '<p role="status">Ouvrez un dossier pour voir son responsable et les actions attendues.</p>' + legacy);
    }
    const stage = ship.stage;
    const task = taskLabels[stage];
    const canAct = mode!=='history' && task && !(options.localInCustoms&&stage==='customs_released') && (state.role === roles[stage] || state.role === 'admin');
    // Current state is sufficient here; the shell already exposes the value chain.
    const context = '<div class="v44-logistics-context"><div class="v44-dossier-identity"><h3>' + escape(active) + '</h3></div><p><strong>' + escape(owner[stage] || 'Non disponible') + '</strong> · <span data-v44-stage="' + escape(stage) + '">' + escape(stageLabel(stage)) + '</span></p></div>';
    const details = '<details class="v44-logistics-secondary"><summary>Manifeste, suivi et preuves des KOMBOX</summary>' +
      manifest(state.journey) + '</details>';
    const history = post ? '<details class="v44-logistics-secondary"'+(mode==='history'?' open':'')+'><summary>Historique et preuves</summary>'+
      (Array.isArray(state.journey.events)?(state.journey.events.length?state.journey.events.map(event=>'<p>'+escape(event.event_type)+' · '+escape(event.occurred_at||'Non disponible')+' · Preuve : '+escape(event.proof_ref||'Non disponible')+'</p>').join(''):'<p>Aucun événement projeté.</p>'):'<p>Historique non disponible.</p>')+'</details>' : '';
    if (!canAct || (!reference && state.journeys === null)) return layout(reader, context + (options.localInCustoms&&stage==='customs_released'?'<p>La confirmation de l’acheminement local se trouve dans Douane &amp; acheminement local.</p>':'') + details + history + legacy);
    const actionRef = hidden('reference', active);
    const sea = ship.transport_mode === 'sea';
    const seal = checkbox('container_sealed', 'J’atteste la fermeture du conteneur maritime');
    const [scan, scanLabel, target, transitionLabel] = task;
    // At this one stage loading and departure are different, valid per-box facts.
    // Keep an explicit choice because a dossier may contain several boxes at different scan states.
    const scans = stage === 'forwarder_received'
      ? select('event_type', 'Opération physique sur la KOMBOX', [['CARRIER_LOADED', 'Charger la KOMBOX'], ['CARRIER_DEPARTED', 'Attester le départ de la KOMBOX']])
      : hidden('event_type', scan);
    const scanForm = scan ? controls('boxScan', stage === 'forwarder_received' ? 'Chargement et départ des KOMBOX' : scanLabel,
      actionRef + scans + (stage === 'forwarder_received' && sea ? stageFields('CARRIER_DEPARTED', seal) : '') +
      input('qr_code', 'QR de la KOMBOX', 'required') + input('proof_ref', 'Justificatif du scan physique', 'maxlength="240"') +
      checkbox('confirmed', 'Je confirme le geste physique après scan'), scanLabel === 'Charger une KOMBOX' ? 'Confirmer l’opération physique' : 'Confirmer le scan', false) : '';
    const tracking = stage === 'forwarder_received' || stage === 'in_transit'
      ? controls('tracking', 'Documenter le transport', actionRef +
        input('tracking_reference', 'Référence de suivi', 'maxlength="160"') +
        (ship.transport_mode !== 'air' ? input('container_reference', 'Référence du conteneur', 'maxlength="160"') : '') +
        input('bill_of_lading_ref', ship.transport_mode === 'air' ? 'Lettre de transport aérien (LTA)' : sea ? 'Connaissement maritime' : 'Document de transport', 'maxlength="160"') +
        input('proof_ref', 'Justificatif du suivi', 'required maxlength="240"'), 'Enregistrer le suivi', false) : '';
    const handover = input('forwarder_name', 'Nom du transitaire', 'maxlength="180"') +
      select('transport_mode', 'Mode de transport', [['', 'Choisir le mode'], ['sea', 'Maritime'], ['air', 'Aérien']]);
    const transition = controls('transition', transitionLabel, actionRef + hidden('to_stage', target) +
      (target === 'handed_over' ? handover : '') + (target === 'in_transit' && sea ? seal : '') +
      input('proof_ref', 'Justificatif de cette étape du dossier', 'required maxlength="240"'), transitionLabel, false);
    if(reference&&stage==='hub_ready'){
      const boxes=state.journey?.box_journey?.boxes;
      const known=Array.isArray(boxes)&&boxes.length>0&&boxes.every(b=>Array.isArray(b.proofs));
      const handed=known?boxes.filter(b=>b.proofs.some(p=>p.event_type==='HUB_HANDOVER')).length:0;
      const next=known?(handed===boxes.length?transition:scanForm):'<p role="status">Manifeste non disponible. Actualisez le dossier.</p>';
      return layout(reader,context+(known?'<p class="v44-handover-count">'+handed+' / '+boxes.length+' KOMBOX remises</p>':'')+'<div data-v44-transport-primary>'+next+'</div>'+details+history+legacy);
    }
    if(post){
      const next=carrierAction(state.journey);
      const labels={CARRIER_ACCEPTED:'Réceptionner une KOMBOX',CARRIER_LOADED:'Charger une KOMBOX',CARRIER_DEPARTED:'Attester le départ de la KOMBOX'};
      const primary=labels[next]?controls('boxScan',labels[next],
        actionRef+hidden('event_type',next)+(next==='CARRIER_DEPARTED'&&sea?seal:'')+
        input('qr_code','QR de la KOMBOX','required')+input('proof_ref','Justificatif du scan physique','maxlength="240"')+
        checkbox('confirmed','Je confirme le geste physique après scan'),'Confirmer le scan',false)
        :next==='tracking'?tracking:next==='transition'?transition:'<p role="status">Preuves de garde non disponible. Actualisez le dossier.</p>';
      return layout(reader,context+'<div data-v44-transport-primary>'+primary+'</div>'+details+history+
        (tracking&&next!=='tracking'?'<details class="v44-logistics-secondary"><summary>Actualiser le suivi du transport</summary>'+tracking+'</details>':'')+legacy);
    }
    return layout(reader, context + (stage === 'forwarder_received' ? tracking : '') + scanForm + transition +
      (stage === 'in_transit' ? '<details class="v44-logistics-secondary"><summary>Actualiser le suivi du transport</summary>' + tracking + '</details>' : '') + details + history + legacy);
  };
})();
