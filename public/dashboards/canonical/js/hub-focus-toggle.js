/**
 * @komerce-arch
 * @role          hub-focus-toggle-ui
 * @domain        logistics
 * @layer         ui-workspace
 * @criticality   low
 * @inputs        document_body_class
 * @outputs       full_width_workstation_toggle
 * @depends       none
 * @used-by       public/dashboards/canonical/js/relay-live.js, public/dashboards/canonical/js/shipping-customs-workspace.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      V42 : plein poste par défaut pour Relais et Transitaire, navigation récupérable par un seul bouton ; même classe de corps que le poste Hub (kmc-hub-agent-focus), aucun second mécanisme
 * @impact-areas  logistics, hub
 * @version       2026-11
 */
'use strict';

(function initHubFocusToggle(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.KomerceHubFocusToggle = api;
})(typeof globalThis !== 'undefined' ? globalThis : null, function createHubFocusToggle() {
  const CLASS = 'kmc-hub-agent-focus';
  const label = (on) => (on ? '↙ Réafficher la navigation' : '⤢ Plein poste');
  const isOn = (doc) => Boolean(doc && doc.body && doc.body.classList.contains(CLASS));

  /** Balisage du bouton (à placer en tête du poste). */
  function html(doc) {
    const on = isOn(doc);
    return `<div class="kmc-hub-focus-bar"><button type="button" class="kmc-hub-focus-toggle kmc-hub-focus-toggle-v42" data-hub-focus-toggle aria-pressed="${on}">${label(on)}</button></div>`;
  }

  /** Plein poste actif au premier montage, puis bascule par clic délégué sur `host`. */
  function attach(host, doc) {
    if (!host || !doc || !doc.body) return;
    if (!doc.body.__kmcFocusInit) { doc.body.__kmcFocusInit = true; doc.body.classList.add(CLASS); }
    if (host.__kmcFocusToggle) return;
    host.__kmcFocusToggle = true;
    host.addEventListener('click', (event) => {
      const button = event.target && event.target.closest ? event.target.closest('[data-hub-focus-toggle]') : null;
      if (!button) return;
      const on = !isOn(doc);
      doc.body.classList.toggle(CLASS, on);
      host.querySelectorAll('[data-hub-focus-toggle]').forEach((b) => { b.setAttribute('aria-pressed', String(on)); b.textContent = label(on); });
    });
  }

  return Object.freeze({ CLASS, html, attach });
});
