/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

/**
 * @komerce-arch-lite
 * @role          boutique-nav-history-tests
 * @domain        boutique
 * @layer         test
 * @status        production
 * @owner         public/boutique/tests/unit/b-nav-history.test.js
 * @purpose       G-03/G-04 — un clic d'onglet pose une entrée d'historique
 *                (une par onglet traversé) ; le
 *                retour Android (popstate) restaure l'onglet précédent au
 *                lieu de quitter le site ; le popstate de la fiche produit
 *                (kModal) et une fiche ouverte restent prioritaires et ne
 *                déclenchent aucun changement d'onglet.
 * @impact-areas  boutique-navigation, history, android-back
 * @version       2026-09
 */
'use strict';

jest.mock('../../js/b-cart-core.js', () => ({ showToast: jest.fn() }));
jest.mock('../../js/b-cart.js', () => ({
  openCart: jest.fn(),
  closeCart: jest.fn(),
  renderCart: jest.fn(),
  clearCart: jest.fn(),
  loadSharedCart: jest.fn(),
}));
jest.mock('../../js/b-checkout.js', () => ({
  checkoutCart: jest.fn(),
  closeOrderModal: jest.fn(),
}));
jest.mock('../../js/b-catalog.js', () => ({
  renderGrid: jest.fn(),
  appendNextPage: jest.fn(),
}));
jest.mock('../../js/b-favs.js', () => ({ renderFavView: jest.fn() }));
jest.mock('../../js/b-tracking.js', () => ({ renderTrackView: jest.fn(), renderListsView: jest.fn() }));
jest.mock('../../js/b-komerce.js', () => ({ openMonKomerce: jest.fn() }));
jest.mock('../../js/group/group-side-cart.js', () => ({
  detectParticipantToken: jest.fn(),
  activateFromParticipantUrl: jest.fn(),
}));
jest.mock('../../js/b-pager.js', () => ({ destroyMobilePager: jest.fn() }));
jest.mock('../../js/b-scroll-owner.js', () => ({ scrollPageToTop: jest.fn() }));

const { state, dom } = require('../../js/b-store.js');
const { bus } = require('../../js/b-bus.js');
const { openCart } = require('../../js/b-cart.js');
const { renderFavView } = require('../../js/b-favs.js');
const { renderTrackView, renderListsView } = require('../../js/b-tracking.js');
const { openMonKomerce } = require('../../js/b-komerce.js');
const { detectParticipantToken } = require('../../js/group/group-side-cart.js');

const { mockWindowK, resetState, resetDom, mountFixture } = require('./helpers/boutiqueTestKit');

const { setupBnav, handleParticipantUrl } = require('../../js/b-nav.js');

function mountNavButtons() {
  mountFixture(
    '<button class="k-bnav-item" data-tab="cart"></button>' +
    '<button class="k-bnav-item" data-tab="fav"></button>' +
    '<button class="k-bnav-item" data-tab="track"></button>' +
    '<button class="k-bnav-item" data-tab="shares"></button>' +
    '<button class="k-bnav-item" data-tab="komerce"></button>' +
    '<button class="k-bnav-item" data-tab="shop"></button>'
  );
}

beforeEach(() => {
  resetState(state);
  resetDom(dom, { modalOverlay: 'div' });
  mountNavButtons();
  mockWindowK();
  detectParticipantToken.mockReturnValue(null);
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  // Chaque test part d'un historique propre : aucune entrée d'onglet posée.
  window.history.replaceState(null, '');
});

describe('setupBnav — historique des onglets (G-03/G-04)', () => {
  test.each([null, 'fav'])('navigation vers une commande ciblée depuis %s', (previous) => {
    setupBnav();
    if (previous) document.querySelector('[data-tab="' + previous + '"]').click();
    const pushSpy = jest.spyOn(window.history, 'pushState');
    const replaceSpy = jest.spyOn(window.history, 'replaceState');
    pushSpy.mockClear();
    replaceSpy.mockClear();
    const options = { orderId: 'order-fixture' };
    bus.emit('nav:goto-track', options);
    expect(renderTrackView).toHaveBeenCalledWith(options);
    expect(document.body.classList.contains('k-view-track')).toBe(true);
    expect(window.history.state.kTab).toBe('track');
    expect(pushSpy).toHaveBeenCalledWith(expect.objectContaining({ kTab: 'track', kUp: previous ? 2 : 1 }), '');
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  test("Boutique -> clic Favoris : pushState({kTab:'fav'})", () => {
    setupBnav();
    const pushSpy = jest.spyOn(window.history, 'pushState');

    document.querySelector('[data-tab="fav"]').click();

    expect(pushSpy).toHaveBeenCalledWith(expect.objectContaining({ kTab: 'fav', kUp: 1 }), '');
    expect(renderFavView).toHaveBeenCalled();
  });

  test('Favoris -> Commandes : le retour revient à Favoris, puis à la Boutique', () => {
    setupBnav();
    document.querySelector('[data-tab="fav"]').click();
    const favorites = window.history.state;
    document.querySelector('[data-tab="track"]').click();
    expect(window.history.state).toMatchObject({ kTab: 'track', kUp: 2 });
    window.dispatchEvent(new PopStateEvent('popstate', { state: favorites }));
    expect(document.body.classList.contains('k-view-fav')).toBe(true);
  });

  test('un onglet déjà traversé remonte à son étape, la Boutique consomme tout', () => {
    setupBnav();
    const back = jest.spyOn(window.history, 'back').mockImplementation(() => {});
    const go = jest.spyOn(window.history, 'go').mockImplementation(() => {});
    document.querySelector('[data-tab="fav"]').click();
    document.querySelector('[data-tab="track"]').click();
    document.querySelector('[data-tab="fav"]').click();
    expect(back).toHaveBeenCalledTimes(1);
    document.querySelector('[data-tab="shop"]').click();
    expect(go).toHaveBeenCalledWith(-2);
  });

  test("popstate avec state=null depuis Favoris -> revient à la Boutique", () => {
    setupBnav();
    document.querySelector('[data-tab="fav"]').click();
    expect(document.body.classList.contains('k-view-fav')).toBe(true);

    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));

    expect(document.body.classList.contains('k-view-shop')).toBe(true);
  });

  test('popstate avec {kModal:true} -> aucun changement d’onglet', () => {
    setupBnav();
    document.querySelector('[data-tab="fav"]').click();
    expect(document.body.classList.contains('k-view-fav')).toBe(true);

    window.dispatchEvent(new PopStateEvent('popstate', { state: { kModal: true } }));

    // La fiche produit (b-modal-core.js) gère cette entrée : l'onglet actif
    // (Favoris) ne doit pas bouger.
    expect(document.body.classList.contains('k-view-fav')).toBe(true);
  });

  test('popstate pendant qu’une fiche produit est ouverte -> aucun changement d’onglet', () => {
    setupBnav();
    document.querySelector('[data-tab="fav"]').click();
    dom.modalOverlay.classList.add('open');

    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));

    expect(document.body.classList.contains('k-view-fav')).toBe(true);
  });

  test("clic Boutique depuis un onglet (entrée d'historique présente) -> history.back()", () => {
    setupBnav();
    document.querySelector('[data-tab="fav"]').click();
    const backSpy = jest.spyOn(window.history, 'back').mockImplementation(() => {});

    document.querySelector('[data-tab="shop"]').click();

    expect(backSpy).toHaveBeenCalled();
    expect(document.body.classList.contains('k-view-shop')).toBe(true);
  });

  test('clic Panier -> ni push ni replace', () => {
    setupBnav();
    const pushSpy = jest.spyOn(window.history, 'pushState');
    const replaceSpy = jest.spyOn(window.history, 'replaceState');

    document.querySelector('[data-tab="cart"]').click();

    expect(openCart).toHaveBeenCalled();
    expect(pushSpy).not.toHaveBeenCalled();
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  test("clic Mon Komerce : pushState({kTab:'komerce'}) sans focus wallet", () => {
    setupBnav();
    const pushSpy = jest.spyOn(window.history, 'pushState');

    document.querySelector('[data-tab="komerce"]').click();

    expect(pushSpy).toHaveBeenCalledWith(expect.objectContaining({ kTab: 'komerce', kUp: 1 }), '');
    expect(openMonKomerce).toHaveBeenCalledWith(undefined);
  });
});

describe("G-04 — rechargement sans ?tab= : restauration depuis l'entrée d'historique", () => {
  afterEach(() => {
    window.history.replaceState(null, '', window.location.pathname);
  });

  test("history.state.kTab='fav' et pas de ?tab= dans l'URL -> ouvre Favoris", () => {
    window.history.replaceState({ kTab: 'fav' }, '', window.location.pathname);

    handleParticipantUrl();

    expect(renderFavView).toHaveBeenCalled();
    expect(document.body.classList.contains('k-view-fav')).toBe(true);
  });

  test("aucune entrée d'historique ni ?tab= -> reste sur la Boutique, aucune vue déclenchée", () => {
    handleParticipantUrl();

    expect(renderFavView).not.toHaveBeenCalled();
    expect(renderTrackView).not.toHaveBeenCalled();
    expect(openMonKomerce).not.toHaveBeenCalled();
  });
});


describe('logo Komerce — accueil explicite', () => {
  afterEach(() => window.history.replaceState(null, '', window.location.pathname));
  test.each(['track', 'fav', 'shares', 'komerce'])('depuis %s, le logo revient au catalogue sans restaurer l’onglet', (tab) => {
    const logo = document.createElement('a');
    logo.href = '/';
    logo.className = 'k-logo';
    document.getElementById('boutique-test-root').appendChild(logo);
    setupBnav();
    window.history.replaceState(null, '', window.location.pathname + '?market=KM');
    document.querySelector('[data-tab="' + tab + '"]').click();
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    logo.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(document.body.classList.contains('k-view-shop')).toBe(true);
    expect(window.history.state.kTab).toBeUndefined();
    expect(new URLSearchParams(window.location.search).get('market')).toBe('KM');
    handleParticipantUrl();
    expect(document.body.classList.contains('k-view-shop')).toBe(true);
  });

  test.each([
    { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true },
    { button: 1 }, { button: 2 }, { prevented: true },
  ])('préserve les gestes natifs du lien logo (%j)', (modifiers) => {
    const logo = document.createElement('a');
    logo.href = '#home';
    logo.className = 'k-logo';
    document.getElementById('boutique-test-root').appendChild(logo);
    setupBnav();
    document.querySelector('[data-tab="fav"]').click();
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...modifiers });
    if (modifiers.prevented) event.preventDefault();
    let defaultBeforeCleanup;
    logo.addEventListener('click', e => {
      defaultBeforeCleanup = e.defaultPrevented;
      e.preventDefault(); // Évite la navigation native jsdom après la mesure.
    }, { once: true });
    logo.dispatchEvent(event);
    expect(defaultBeforeCleanup).toBe(Boolean(modifiers.prevented));
    expect(document.body.classList.contains('k-view-fav')).toBe(true);
    expect(window.history.state.kTab).toBe('fav');
  });

  test('un lien explicite ?tab=shop prime sur un historique Mes commandes', () => {
    window.history.replaceState({ kTab: 'track' }, '', window.location.pathname + '?market=KM&tab=shop');
    handleParticipantUrl();
    expect(document.body.classList.contains('k-view-shop')).toBe(true);
    expect(window.history.state.kTab).toBeUndefined();
    expect(window.location.search).toBe('?market=KM');
  });
});


test('retour à la boutique explicite visible sur les vues secondaires', () => {
  const shell = document.createElement('div');
  shell.id = 'k-secondary-home';
  shell.hidden = true;
  shell.innerHTML = '<button id="k-secondary-home-btn">Retour à la boutique</button><h2 id="k-secondary-title"></h2>';
  document.getElementById('boutique-test-root').appendChild(shell);
  setupBnav();
  for (const tab of ['track', 'fav', 'shares']) {
    document.querySelector('[data-tab="' + tab + '"]').click();
    expect(shell.hidden).toBe(false);
    expect(shell.querySelector('h2').textContent).toBe({ track: 'Mes commandes', fav: 'Mes favoris', shares: 'Mes partages' }[tab]);
    shell.querySelector('button').click();
    expect(shell.hidden).toBe(true);
    expect(document.body.classList.contains('k-view-shop')).toBe(true);
    expect(window.history.state.kTab).toBeUndefined();
  }
});
