/**
 * @komerce-arch
 * @role          hub-phase-header-ui
 * @domain        logistics
 * @layer         ui-workspace
 * @criticality   low
 * @inputs        active_phase
 * @outputs       compact_six_step_journey_header
 * @depends       none
 * @used-by       public/dashboards/canonical/js/operations-workspace.js, public/dashboards/canonical/js/shipping-customs-workspace.js, public/dashboards/canonical/js/hub-workstation.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      V42 : un seul en-tête canonique de parcours, six étapes, réutilisé par toutes les phases ; styles kmc-hub-journey existants, aucun CSS parallèle
 * @impact-areas  logistics, hub
 * @version       2026-11
 */
'use strict';

(function initHubPhaseHeader(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.KomerceHubPhaseHeader = api;
})(typeof globalThis !== 'undefined' ? globalThis : null, function createHubPhaseHeader() {
  const PHASES = Object.freeze([
    Object.freeze({ key: 'orders', label: 'Commandes clients' }),
    Object.freeze({ key: 'purchasing', label: 'Achats' }),
    Object.freeze({ key: 'hub_receipt', label: 'Réception Hub' }),
    Object.freeze({ key: 'packing', label: 'Emballage' }),
    Object.freeze({ key: 'shipping', label: 'Expédition' }),
    Object.freeze({ key: 'relay_receipt', label: 'Réception relais' }),
  ]);

  // Projection stricte : une réception fournisseur soldée n'est pas un emballage,
  // et une expédition n'est jamais une attestation de réception au relais.
  const quantity = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
  const STATES = new Set(['done','current','upcoming','unknown','warning','critical']);
  const activeState = state => ['current','warning','critical'].includes(state);
  function projectPurchaseOrder(po = {}) {
    const linked = quantity(po.order_count);
    const received = quantity(po.received);
    const boxed = quantity(po.boxed_quantity);
    const dispatched = quantity(po.dispatched_quantity);
    const closed = quantity(po.closed_box_quantity);
    const handed = quantity(po.handed_quantity);
    const confirmed = Boolean(po.confirmed_at) || ['confirmed','partially_received','hub_received','received'].includes(po.purchase_stage) || po.purchase_step === 'received';
    const settled = po.physical_settled === true;
    const receptionStarted = settled || confirmed || received > 0;
    const allDispatched = settled && received > 0 && dispatched === received;
    const allClosed = settled && received > 0 && closed === received;
    const allHanded = settled && received > 0 && handed === received;
    const states = {
      orders: linked > 0 ? 'done' : 'unknown',
      purchasing: confirmed ? 'done' : po.purchase_step || po.purchase_stage ? 'current' : 'unknown',
      hub_receipt: settled ? 'done' : receptionStarted ? 'current' : 'upcoming',
      packing: allClosed || allDispatched ? 'done' : boxed > 0 || dispatched > 0 || po.packing_source_ready === true ? 'current' : received > 0 ? 'unknown' : 'upcoming',
      shipping: allHanded ? 'done' : closed > 0 || dispatched > 0 || handed > 0 ? 'current' : boxed > 0 ? 'unknown' : 'upcoming',
      relay_receipt: handed > 0 ? 'current' : 'upcoming',
    };
    // Le board PO actuel ne projette ni fermeture par unité ni attestation relais
    // par article : ne pas inventer ces clôtures. Le reliquat reste indépendant.
    if (po.cancelled) return Object.fromEntries(PHASES.map(phase => [phase.key,'unknown']));
    if (quantity(po.anomalies) > 0 || (Array.isArray(po.exceptions) && po.exceptions.length)) {
      const first = PHASES.find(phase => states[phase.key] === 'current');
      if (first) states[first.key] = 'warning';
    }
    return states;
  }
  const uniformStates = state => Object.fromEntries(PHASES.map(phase => [phase.key,state]));
  const shipmentStages = ['hub_ready','handed_over','forwarder_received','in_transit','arrived','customs_released','local_delivery','relay_received'];
  const departed = stage => shipmentStages.indexOf(stage) >= 1;
  function projectShipmentList(shipments) {
    if (!Array.isArray(shipments)) return uniformStates('unknown');
    if (!shipments.length) return uniformStates('upcoming');
    const allDeparted=shipments.every(s=>departed(s.stage));
    const anyDeparted=shipments.some(s=>departed(s.stage));
    const anyPrepared=shipments.some(s=>s.stage==='hub_ready');
    return {...uniformStates('unknown'),packing:allDeparted?'done':'unknown',
      shipping:allDeparted?'done':anyPrepared||anyDeparted?'current':'unknown',
      // Le statut global ne remplace jamais l'attestation individuelle du relais.
      relay_receipt:anyDeparted?'current':anyPrepared?'upcoming':'unknown'};
  }
  function projectRelayBoxes(rows) {
    if (!Array.isArray(rows)) return uniformStates('unknown');
    if (!rows.length) return uniformStates('upcoming');
    const items = row => (row.box?.orders || []).flatMap(order=>order.items||[]);
    const attested = item => quantity(item.expected)>0 && quantity(item.received)!==null && quantity(item.received_gap)!==null;
    const complete = item => attested(item) && item.received_gap===0 && item.received===item.expected;
    const allManifest = rows.every(row=>items(row).length>0 && items(row).every(i=>quantity(i.expected)>0));
    const allReceived = allManifest && rows.every(row=>items(row).every(complete));
    const gap = rows.some(row=>items(row).some(i=>attested(i)&&i.received_gap>0));
    const someReceived = rows.some(row=>items(row).some(attested));
    const allDeparted = rows.every(row=>departed(row.stage)||row.receivable===true||(items(row).length>0&&items(row).every(attested)));
    const someDeparted = rows.some(row=>departed(row.stage)||row.receivable===true||items(row).some(attested));
    return {orders:allManifest?'done':'unknown',purchasing:allManifest?'done':'unknown',
      hub_receipt:allManifest?'done':'unknown',packing:allManifest?'done':'unknown',
      shipping:allDeparted?'done':someDeparted?'current':'unknown',
      relay_receipt:allReceived?'done':gap?'warning':someReceived||someDeparted?'current':'upcoming'};
  }
  function phaseStates(options = {}) {
    const index = PHASES.findIndex(phase => phase.key === options.active);
    return PHASES.map((phase,i) => {
      if (options.states) {
        const value = options.states[phase.key];
        return STATES.has(value) ? value : 'unknown';
      }
      return index < 0 ? 'upcoming' : i < index ? (options.previousDone === false ? 'unknown' : 'done') : i === index ? 'current' : 'upcoming';
    });
  }
  const stateLabel = state => ({done:'Terminée',current:'En cours',upcoming:'À venir',unknown:'Non disponible',warning:'Attention',critical:'Anomalie'})[state];
  const marker = (state,i) => state === 'done' ? '✓' : activeState(state) ? String(i+1) : '·';
  /** Lecture seule : états indépendants, plusieurs phases peuvent avancer en parallèle. */
  function render(doc, options = {}) {
    const compact = Boolean(options.compact);
    const states = phaseStates(options);
    const currentIndex = states.findIndex(activeState);
    const host = doc.createElement('nav');
    host.className = 'kmc-hub-journey kmc-hub-phase-header' + (compact ? ' is-compact' : '');
    host.setAttribute('aria-label', 'Parcours de la commande au relais');
    host.setAttribute('data-hub-phase-header', '');
    const list = doc.createElement('div');
    list.className = 'kmc-hub-journey-steps';
    PHASES.forEach((phase, i) => {
      const step = doc.createElement('div');
      const state = states[i];
      step.className = 'kmc-hub-journey-step' + (state === 'done' ? ' is-done' : activeState(state) ? ' is-current' : '');
      step.setAttribute('data-hub-phase', phase.key);
      step.setAttribute('data-state', state);
      step.setAttribute('aria-label', phase.label + ' · ' + stateLabel(state));
      if (i === currentIndex) step.setAttribute('aria-current', 'step');
      if (compact) {
        const dot = doc.createElement('span');
        dot.className = 'kmc-hub-journey-dot';
        dot.setAttribute('aria-hidden', 'true');
        dot.textContent = marker(state,i);
        step.appendChild(dot);
      }
      const label = doc.createElement('strong');
      label.textContent = phase.label;
      step.appendChild(label);
      list.appendChild(step);
    });
    host.appendChild(list);
    return host;
  }

  /** Même en-tête en balisage, pour les postes qui assemblent leur page en HTML (Relais). */
  function markup(options = {}) {
    const states = phaseStates(options);
    const currentIndex = states.findIndex(activeState);
    const compact = Boolean(options.compact);
    const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const steps = PHASES.map((phase, i) => {
      const state = states[i];
      const cls = 'kmc-hub-journey-step' + (state === 'done' ? ' is-done' : activeState(state) ? ' is-current' : '');
      return `<div class="${cls}" data-hub-phase="${phase.key}" data-state="${state}"${i === currentIndex ? ' aria-current="step"' : ''} aria-label="${esc(phase.label + ' · ' + stateLabel(state))}">${compact ? '<span class="kmc-hub-journey-dot" aria-hidden="true">'+marker(state,i)+'</span>' : ''}<strong>${esc(phase.label)}</strong></div>`;
    }).join('');
    return `<nav class="kmc-hub-journey kmc-hub-phase-header${compact ? ' is-compact' : ''}" aria-label="Parcours de la commande au relais" data-hub-phase-header><div class="kmc-hub-journey-steps">${steps}</div></nav>`;
  }

  /** Insère l'en-tête unique en tête d'un conteneur, sans doublon (remplace l'existant). */
  function mount(container, doc, options) {
    if (!container || !doc) return null;
    const previous = container.querySelector ? container.querySelector('[data-hub-phase-header]') : null;
    if (previous && previous.parentNode) previous.parentNode.removeChild(previous);
    const header = render(doc, options);
    if (container.firstChild && container.insertBefore) container.insertBefore(header, container.firstChild);
    else container.appendChild(header);
    return header;
  }

  return Object.freeze({ PHASES, projectPurchaseOrder, projectShipmentList, projectRelayBoxes, render, markup, mount });
});
