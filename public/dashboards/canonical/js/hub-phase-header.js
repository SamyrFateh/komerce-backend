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

  /** Une phase active est marquée ; les précédentes sont terminées (gris), les suivantes à venir. Lecture seule, aucun clic. */
  function render(doc, { active = null, compact = false, previousDone = true } = {}) {
    const index = PHASES.findIndex((phase) => phase.key === active);
    const host = doc.createElement('nav');
    host.className = 'kmc-hub-journey kmc-hub-phase-header' + (compact ? ' is-compact' : '');
    host.setAttribute('aria-label', 'Parcours de la commande au relais');
    host.setAttribute('data-hub-phase-header', '');
    const list = doc.createElement('div');
    list.className = 'kmc-hub-journey-steps';
    PHASES.forEach((phase, i) => {
      const step = doc.createElement('div');
      const state = index < 0 ? 'upcoming' : i < index ? (previousDone ? 'done' : 'unknown') : i === index ? 'current' : 'upcoming';
      step.className = 'kmc-hub-journey-step' + (state === 'done' ? ' is-done' : state === 'current' ? ' is-current' : '');
      step.setAttribute('data-hub-phase', phase.key);
      step.setAttribute('data-state', state);
      if (state === 'unknown') step.setAttribute('aria-label', phase.label + ' · Non projeté');
      if (state === 'current') step.setAttribute('aria-current', 'step');
      if (compact) {
        const dot = doc.createElement('span');
        dot.className = 'kmc-hub-journey-dot';
        dot.setAttribute('aria-hidden', 'true');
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
  function markup(options) {
    const index = PHASES.findIndex((phase) => phase.key === (options && options.active));
    const compact = Boolean(options && options.compact);
    const previousDone = !options || options.previousDone !== false;
    const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const steps = PHASES.map((phase, i) => {
      const state = index < 0 ? 'upcoming' : i < index ? (previousDone ? 'done' : 'unknown') : i === index ? 'current' : 'upcoming';
      const cls = 'kmc-hub-journey-step' + (state === 'done' ? ' is-done' : state === 'current' ? ' is-current' : '');
      return `<div class="${cls}" data-hub-phase="${phase.key}" data-state="${state}"${state === 'current' ? ' aria-current="step"' : state === 'unknown' ? ` aria-label="${esc(phase.label)} · Non projeté"` : ''}>${compact ? '<span class="kmc-hub-journey-dot" aria-hidden="true"></span>' : ''}<strong>${esc(phase.label)}</strong></div>`;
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

  return Object.freeze({ PHASES, render, markup, mount });
});
