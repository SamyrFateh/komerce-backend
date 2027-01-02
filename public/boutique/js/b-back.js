/**
 * @komerce-arch-lite
 * @role          boutique-back-owner
 * @domain        boutique
 * @layer         ui-infrastructure
 * @status        production
 * @owner         public/boutique/js/b-back.js
 * @purpose       Retour du téléphone : un appui referme le dernier écran ouvert, et ne quitte la
 *                boutique que depuis l'accueil. Chaque écran listé ici reçoit une étape d'historique.
 *                La fiche et la photo agrandie (b-modal-*) et les onglets (b-nav) posent la leur :
 *                ils ne sont observés ici que pour connaître l'ordre d'ouverture.
 * @impact-areas  boutique-navigation, history, android-back
 * @version       2026-12
 */
'use strict';
import { state, dom } from './b-store.js';
import { bus } from './b-bus.js';
import { setActiveCat } from './b-catalog.js';

const $ = (selector) => document.querySelector(selector);
const press = (...selectors) => selectors.map($).find(Boolean)?.click();

const LAYERS = [
  { id: 'category', isOpen: () => Boolean(state.activeCat) && state.activeCat !== 'all', close: () => {
    // La pastille déplace aussi les rayons sur mobile ; sans elle, l'état seul suffit.
    const all = $('#k-cats [data-cat="all"]');
    if (all) all.click(); else setActiveCat('all');
  } },
  { id: 'search', isOpen: () => Boolean(dom.searchInput?.value.trim()), close: () => {
    dom.searchInput.value = '';
    dom.searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    dom.searchInput.blur();
  } },
  { id: 'tab', external: true, isOpen: () => /\bk-view-(?!shop\b)/.test(document.body.className) },
  // Mon Komerce sur téléphone : « Mon compte » ramène d'abord à « Mes demandes ».
  { id: 'account-space', isOpen: () => Boolean($('.k-komerce-view.show[data-space="account"]')) && document.body.classList.contains('k-kmc-account'), close: () => press('[data-kmc-space="requests"]') },
  { id: 'product', external: true, isOpen: () => Boolean(dom.modalOverlay?.classList.contains('open')) },
  { id: 'size-guide', isOpen: () => Boolean($('.k-sg-overlay.is-open')), close: () => press('.k-sg-close') },
  { id: 'cart', isOpen: () => Boolean(dom.cartDrawer?.classList.contains('open')), close: () => press('#k-cart-close') },
  { id: 'quote', isOpen: () => Boolean($('#k-quote-dialog')), close: () => press('.k-quote-close') },
  // « Retour » de la commande rouvre le panier ; après confirmation il n'existe plus, on ferme.
  { id: 'order', isOpen: () => Boolean(dom.orderModal?.classList.contains('open')), close: () => press('.ck-modal-back-btn--header', '#k-order-close') },
  { id: 'relay', isOpen: () => Boolean($('.ck-relais-overlay.is-open')), close: () => press('.ck-relais-overlay.is-open .ck-relais-sheet-x') },
  { id: 'help', isOpen: () => Boolean($('dialog.k-help[open]')), close: () => $('dialog.k-help[open]').close() },
  { id: 'kit', isOpen: () => Boolean($('dialog.k-kit-dialog[open]')), close: () => $('dialog.k-kit-dialog[open]').close() },
  { id: 'advisor', isOpen: () => Boolean($('dialog.k-on-demand[open]')), close: () => $('dialog.k-on-demand[open]').close() },
  { id: 'identity', isOpen: () => Boolean($('.k-id-overlay:not(.k-id-overlay--out)')), close: () => press('.k-id-overlay:not(.k-id-overlay--out) .k-id-close') },
];
const OBSERVED = '.k-sg-overlay, .ck-relais-overlay, .k-id-overlay, dialog';
const layerOf = (id) => LAYERS.find((layer) => layer.id === id);

let opened = [];       // écrans ouverts, dans l'ordre
let leaving = false;   // un retour demandé par nous est en route
let timer = null;

function refreshOpened() {
  const now = LAYERS.filter((layer) => layer.isOpen()).map((layer) => layer.id);
  const added = now.filter((id) => !opened.includes(id));
  opened = opened.filter((id) => now.includes(id)).concat(added);
  return added.filter((id) => !layerOf(id).external);
}

/** L'étape courante ne correspond plus à aucun écran ouvert. */
function isStale(entry) {
  return Boolean(entry?.kFree || (entry?.kLayer && !opened.includes(entry.kLayer)));
}

function leave() {
  leaving = true;
  history.back();
}

/** Aligne l'historique sur ce qui est affiché. */
function sync() {
  timer = null;
  if (leaving) return;
  for (const id of refreshOpened()) {
    const { kFree, ...current } = history.state || {};
    if (kFree || isStale(current)) history.replaceState({ ...current, kLayer: id }, ''); // un écran en remplace un autre
    else history.pushState({ ...current, kLayer: id, ...(current.kUp ? { kUp: current.kUp + 1 } : {}) }, '');
  }
  // `kFree` seul : la fiche vient de céder sa place au panier, qui s'ouvre juste après.
  if (history.state?.kLayer && isStale(history.state)) leave();
}

function schedule() {
  if (timer === null) timer = setTimeout(sync, 0);
}

function onPopstate(event) {
  const asked = leaving;
  leaving = false;
  const top = layerOf(opened.at(-1));
  if (!asked && top && !top.external && event.state?.kLayer !== top.id && top.isOpen()) top.close();
  refreshOpened();
  if (isStale(event.state)) leave();
  else schedule();
}

export function setupBack() {
  const observer = new MutationObserver((records) => {
    for (const record of records) for (const node of record.addedNodes) {
      if (node.nodeType === 1 && node.matches(OBSERVED)) observer.observe(node, { attributes: true, attributeFilter: ['class', 'open'] });
    }
    schedule();
  });
  observer.observe(document.body, { childList: true, attributes: true, attributeFilter: ['class'] });
  [dom.modalOverlay, dom.cartDrawer, dom.orderModal, ...document.querySelectorAll(OBSERVED)].filter(Boolean)
    .forEach((node) => observer.observe(node, { attributes: true, attributeFilter: ['class', 'open'] }));
  dom.searchInput?.addEventListener('input', schedule);
  bus.on('catalog:cat-changed', schedule);
  window.addEventListener('popstate', onPopstate);
  schedule();
}
