/**
 * @komerce-arch
 * @role          hub-phone-scanner-ui
 * @domain        logistics
 * @layer         ui-workspace
 * @criticality   low
 * @inputs        scanned_code
 * @outputs       phone_scanner_panel_and_floating_dock
 * @depends       none
 * @used-by       public/dashboards/canonical/js/hub-workstation.js, public/dashboards/canonical/js/relay-live.js, public/dashboards/canonical/js/shipping-customs-workspace.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      V42 : un seul panneau « Scanner téléphone » (lecteur clavier) et un seul bouton flottant pour tous les postes ; l'identification est déléguée au poste, ce composant ne fait aucune mutation
 * @impact-areas  logistics, hub
 * @version       2026-11
 */
'use strict';

(function initHubPhoneScanner(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.KomerceHubPhoneScanner = api;
})(typeof globalThis !== 'undefined' ? globalThis : null, function createHubPhoneScanner() {
  const esc = (value) => String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /** Balisage statique : le panneau (au-dessus du poste) et le bouton flottant partagent l'état par attach(). */
  function html({ caption = '', enabled = false, last = null, accepted = 0 } = {}) {
    const status = last ? (last.ok ? '✓ ' : '✕ ') + last.message : (enabled ? 'Prêt — aucun scan reçu.' : 'Scanner désactivé — aucun scan reçu.');
    const state = enabled ? 'Prêt à recevoir un scan' : 'Scanner désactivé';
    const w = (when) => `data-when="${when}"${(when === 'on') === enabled ? '' : ' hidden'}`;
    const toggles = `<button type="button" class="kmc-hub-scanner-btn is-primary" data-hub-scanner-toggle ${w('off')}>Activer le scanner</button>`
      + `<button type="button" class="kmc-hub-scanner-btn" data-hub-scanner-toggle ${w('on')}>Désactiver</button>`;
    return `<section class="kmc-hub-scanner${enabled ? ' is-on' : ''}" data-hub-scanner aria-label="Lecteur de QR Barcode to PC">`
      + `<div class="kmc-hub-scanner-top"><div class="kmc-hub-scanner-head"><strong>Scanner téléphone</strong><span class="kmc-hub-scanner-state" data-hub-scanner-state>${state}</span></div>`
      + `<div class="kmc-hub-scanner-controls"><input class="kmc-hub-scanner-input" ${w('on')} aria-label="Réception des scans du téléphone" placeholder="Scanner un QR…" autocomplete="off" inputmode="none">`
      + `<button type="button" class="kmc-hub-scanner-btn" data-hub-scanner-submit ${w('on')}>Valider</button>${toggles}</div>`
      + `<p class="kmc-hub-scanner-caption">${esc(caption)}</p></div>`
      + `<div class="kmc-hub-scanner-last${last ? (last.ok ? ' is-ok' : ' is-error') : ''}" role="status" aria-live="polite"><strong data-hub-scanner-status>${esc(status)}</strong><span data-hub-scanner-count>${accepted} scan(s) accepté(s)</span></div></section>`
      + `<div class="kmc-hub-scanner-dock${enabled ? ' is-on' : ''}" data-hub-scanner-dock><span class="kmc-hub-scanner-dock-state" data-hub-scanner-state>${state}</span>`
      + `<button type="button" class="kmc-hub-scanner-btn is-primary" data-hub-scanner-toggle ${w('off')}>Activer le scanner</button>`
      + `<button type="button" class="kmc-hub-scanner-btn" data-hub-scanner-toggle ${w('on')}>Désactiver</button></div>`;
  }

  /**
   * Branche le panneau et le bouton flottant contenus dans `host`.
   * onScan(code) renvoie {ok,message} (code reconnu ou refusé) ; null si le code est vide.
   */
  function attach(host, { onScan, enabled = false, onToggle = null } = {}) {
    let on = enabled, accepted = 0;
    const all = (selector) => [...host.querySelectorAll(selector)];
    const paint = () => {
      all('[data-hub-scanner],[data-hub-scanner-dock]').forEach((el) => el.classList.toggle('is-on', on));
      all('[data-when]').forEach((el) => { el.hidden = (el.getAttribute('data-when') === 'on') !== on; });
      all('[data-hub-scanner-state]').forEach((el) => { el.textContent = on ? 'Prêt à recevoir un scan' : 'Scanner désactivé'; });
    };
    const submit = (input) => {
      const result = onScan ? onScan(input.value) : null;
      input.value = '';
      const last = result || { ok: false, message: 'Aucun code reçu — scannez le QR ou vérifiez la transmission clavier.' };
      if (last.ok) accepted += 1;
      const box = host.querySelector('.kmc-hub-scanner-last');
      if (box) {
        box.classList.toggle('is-ok', last.ok); box.classList.toggle('is-error', !last.ok);
        box.querySelector('[data-hub-scanner-status]').textContent = (last.ok ? '✓ ' : '✕ ') + last.message;
        box.querySelector('[data-hub-scanner-count]').textContent = accepted + ' scan(s) accepté(s)';
      }
      input.focus && input.focus();
    };
    host.addEventListener('click', (event) => {
      const target = event.target && event.target.closest ? event.target : null;
      if (!target) return;
      if (target.closest('[data-hub-scanner-toggle]')) {
        on = !on; paint(); if (onToggle) onToggle(on);
        const input = host.querySelector('.kmc-hub-scanner-input'); if (on && input && input.focus) input.focus();
      } else if (target.closest('[data-hub-scanner-submit]')) submit(host.querySelector('.kmc-hub-scanner-input'));
    });
    host.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.target && event.target.matches && event.target.matches('.kmc-hub-scanner-input')) { event.preventDefault(); submit(event.target); }
    });
    paint();
    return Object.freeze({ isOn: () => on, accepted: () => accepted });
  }

  return Object.freeze({ html, attach });
});
