'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
/** b-back.js — le retour du téléphone referme le dernier écran ouvert, jamais la boutique. */
jest.mock('../../js/b-catalog.js', () => {
  const { state } = require('../../js/b-store.js');
  const { bus } = require('../../js/b-bus.js');
  return { setActiveCat: jest.fn((cat) => { state.activeCat = cat; bus.emit('catalog:cat-changed', cat); }) };
});
const { state, dom } = require('../../js/b-store.js');
const { setActiveCat } = require('../../js/b-catalog.js');
const { setupBack } = require('../../js/b-back.js');

const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));
const phoneBack = async () => { window.history.back(); await wait(); };
const layer = () => window.history.state?.kLayer;

document.body.className = 'k-view-shop';
document.body.innerHTML = '<div id="k-modal-overlay"></div><input id="k-search-input">'
  + '<div id="k-cart-drawer"><button id="k-cart-close"></button></div><div id="k-order-modal"><button id="k-order-close"></button></div>';
const el = (id) => document.getElementById(id);
Object.assign(dom, { modalOverlay: el('k-modal-overlay'), searchInput: el('k-search-input'), cartDrawer: el('k-cart-drawer'), orderModal: el('k-order-modal') });
el('k-cart-close').onclick = () => el('k-cart-drawer').classList.remove('open');
el('k-order-close').onclick = () => el('k-order-modal').classList.remove('open');
state.activeCat = 'all';
window.history.replaceState({ base: true }, '');
setupBack();

test('panier : le retour le referme et ramène à l’accueil', async () => {
  el('k-cart-drawer').classList.add('open'); await wait();
  expect(layer()).toBe('cart');
  await phoneBack();
  expect(el('k-cart-drawer').classList.contains('open')).toBe(false);
  expect(window.history.state).toEqual({ base: true });
});

test('fermer à la croix rend aussi l’étape : le retour suivant part bien de l’accueil', async () => {
  el('k-cart-drawer').classList.add('open'); await wait();
  el('k-cart-close').click(); await wait();
  expect(window.history.state).toEqual({ base: true });
});

test('la commande remplace le panier : un seul retour suffit', async () => {
  el('k-cart-drawer').classList.add('open'); await wait();
  el('k-cart-drawer').classList.remove('open'); el('k-order-modal').classList.add('open'); await wait();
  expect(layer()).toBe('order');
  await phoneBack();
  expect(el('k-order-modal').classList.contains('open')).toBe(false);
  expect(window.history.state).toEqual({ base: true });
});

test('rayon puis recherche : chaque retour défait un seul geste', async () => {
  setActiveCat('Mode'); await wait();
  dom.searchInput.value = 'robe'; dom.searchInput.dispatchEvent(new Event('input')); await wait();
  await phoneBack();
  expect(dom.searchInput.value).toBe(''); expect(state.activeCat).toBe('Mode');
  await phoneBack();
  expect(state.activeCat).toBe('all'); expect(window.history.state).toEqual({ base: true });
});

test('fiche ouverte sur un rayon : la fermer par le retour garde le rayon', async () => {
  setActiveCat('Mode'); await wait();
  dom.modalOverlay.classList.add('open'); window.history.pushState({ kModal: true }, ''); await wait();
  window.addEventListener('popstate', () => dom.modalOverlay.classList.remove('open'), { once: true });
  await phoneBack();
  expect(state.activeCat).toBe('Mode'); expect(layer()).toBe('category');
  await phoneBack();
  expect(state.activeCat).toBe('all');
});

test('fiche qui cède sa place au panier : pas d’étape morte', async () => {
  window.history.pushState({ kFree: true }, ''); await wait();
  el('k-cart-drawer').classList.add('open'); await wait();
  await phoneBack();
  expect(window.history.state).toEqual({ base: true });
});

test('Mon Komerce sur téléphone : « Mon compte » ramène à « Mes demandes », puis à l’écran d’avant', async () => {
  const base = window.history.state;
  document.body.insertAdjacentHTML('beforeend', '<div class="k-komerce-view show" data-space="account"><button data-kmc-space="requests"></button></div>');
  const view = document.querySelector('.k-komerce-view');
  view.querySelector('button').onclick = () => { view.dataset.space = 'requests'; document.body.classList.remove('k-kmc-account'); };
  document.body.classList.add('k-kmc-account'); await wait();
  expect(layer()).toBe('account-space');
  await phoneBack();
  expect(view.dataset.space).toBe('requests');
  expect(window.history.state).toEqual(base);
  view.remove();
});
