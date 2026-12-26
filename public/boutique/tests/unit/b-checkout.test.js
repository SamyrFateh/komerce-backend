/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */

/**
 * @komerce-arch-lite
 * @role          checkout-submit-order-tests
 * @domain        checkout
 * @layer         test
 * @status        production
 * @owner         public/boutique/tests/unit/b-checkout.test.js
 * @purpose       Tests unitaires du flux de commande (submitOrder, PayPal,
 *                cash_relais). Vérifie le payload POST /api/orders incluant
 *                requested_transport_rail par item (code canonique, cf.
 *                migration DB 117 — plus de champ legacy delivery_mode).
 * @impact-areas  checkout, orders, cart, delivery-mode
 * @version       2026-07
 */

'use strict';

/**
 * tests/unit/b-checkout.test.js
 *
 * Module #2 (suite) du plan d'attaque frontend — js/b-checkout.js (1299L), 0%.
 *
 * Périmètre couvert (logique métier + argent, dans l'esprit "priorité au
 * revenu" déjà appliqué à b-paypal.js/b-cart.js) :
 *   - digitsOnly / normalizeLocal / prettifyLocal / buildE164 (délégation b-phone.js)
 *   - closeOrderModal
 *   - updateWalletDisplay
 *   - checkoutCart (garde panier vide — le chemin succès appelle renderCheckout()
 *     en interne, cf. note de dette ci-dessous)
 *   - submitOrder (LE cœur argent de ce fichier) : toutes les validations
 *     (relais requis, annulation OTP, garde anti double-clic — Lot 3 : plus
 *     de bénéficiaire de retrait distinct à valider), le chemin succès
 *     cash_relais bout-en-bout jusqu'à renderOrderSuccess, et le chemin
 *     erreur Stripe (carte non chargée).
 *   - renderOrderSuccess (construction DOM déléguée à buildOrderSuccessDOM,
 *     on vérifie le câblage des listeners métier : copier, fermer, suivre)
 *   - makeInput / makePhoneInput / makeIntlPhoneInput (délégation render/phone)
 *
 * Dette assumée, hors périmètre de ce lot (même logique que flyToCart/
 * renderSideCart pour b-cart.js) : `renderCheckout()` (550L, orchestration
 * DOM complète du formulaire : identité, relais, fulfillment, PayPal, Stripe
 * card element) et le chemin succès complet de `checkoutCart()` qui l'appelle
 * en interne (binding local ES→CJS, non interceptable par mock). À reprendre
 * en sous-lot dédié avec une fixture DOM plus lourde si on veut pousser plus loin.
 *
 * state/dom viennent du vrai b-store.js (pattern déjà en place). Tous les
 * modules périphériques (identité, rendu checkout, téléphone, PayPal, panier,
 * réseau, scroll) sont mockés.
 */

jest.mock('../../js/b-paypal.js', () => ({
  renderPayPalButton: jest.fn(() => Promise.resolve()),
  isPayPalEnabled: jest.fn(() => Promise.resolve(false)),
  ensurePayPalSDK: jest.fn(() => Promise.resolve({})),
}));

jest.mock('../../js/b-cart.js', () => ({
  openCart: jest.fn(),
  closeCart: jest.fn(),
  renderCart: jest.fn(),
  clearCart: jest.fn(),
  addToCart: jest.fn(),
}));

jest.mock('../../js/b-scroll-owner.js', () => ({
  getScrollY: jest.fn(() => 0),
  scrollToPosition: jest.fn(),
  scrollPageToTop: jest.fn(),
}));

jest.mock('../../js/b-identity.js', () => ({
  requireIdentity: jest.fn(),
  getCurrentIdentity: jest.fn(() => null),
  restoreIdentity: jest.fn(() => Promise.resolve(null)),
  bindChangeIdentity: jest.fn(),
  openIdentityModal: jest.fn(() => Promise.resolve(null)),
}));

jest.mock('../../js/b-checkout-render.js', () => ({
  renderFulfillmentSelector: jest.fn(),
  setCheckoutConfirmButton: jest.fn(),
  buildRelayMapUrl: jest.fn((relay = {}) => {
    const query = [relay.name || relay.nom, relay.address || relay.adresse || relay.location]
      .filter(Boolean)
      .join(', ');
    return query
      ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(query)
      : null;
  }),
  buildOrderSuccessDOM: jest.fn(() => ({ copyBtn: null, closeBtn: null, trackBtn: null })),
  buildIdentityRecapDOM: jest.fn(() => {
    let el = global.document.createElement('div');
    el.id = 'ck-identity-recap';
    el.innerHTML = '<button class="k-ck-id-change"></button><button class="k-ck-id-notyou"></button>';
    return el;
  }),
  applyIdentityToCard: jest.fn(),
  renderStepHeader: jest.fn(({ state: stepState, label, sublabel, onChange }) => {
    const el = global.document.createElement('div');
    el.className = 'ck-step-header ck-step-header--' + stepState;
    const text = global.document.createElement('span');
    text.className = 'ck-step-header-text';
    const title = global.document.createElement('span');
    title.className = 'ck-step-header-label';
    title.textContent = label;
    text.appendChild(title);
    if (sublabel) {
      const subtitle = global.document.createElement('span');
      subtitle.className = 'ck-step-header-sublabel';
      subtitle.textContent = sublabel;
      text.appendChild(subtitle);
    }
    el.appendChild(text);
    if (onChange) el.addEventListener('click', onChange);
    return el;
  }),
  renderCheckoutRecentProducts: jest.fn(),
  makeInput: jest.fn(() => global.document.createElement('div')),
  makePhoneInput: jest.fn(() => global.document.createElement('div')),
}));

jest.mock('../../js/b-phone.js', () => ({
  PHONE_COUNTRIES: [{ code: '+269', name: 'Comores', digits: 7 }],
  digitsOnly: jest.fn((v) => (v || '').replace(/\D/g, '')),
  normalizeLocal: jest.fn((code, digits) => digits),
  prettifyLocal: jest.fn((raw) => raw),
  buildE164: jest.fn((code, digits) => code + digits),
  isValidLocalLength: jest.fn(() => true),
  makeIntlPhoneInput: jest.fn(() => global.document.createElement('div')),
}));

jest.mock('../../js/b-utils.js', () => ({
  fmt: jest.fn((n) => String(n) + ' KMF'),
  sanitize: jest.fn((s) => s),
  genIdempotencyKey: jest.fn(() => 'idem-key-1'),
  optimizeImgUrl: jest.fn((u) => u),
  apiGet: jest.fn(),
  apiPost: jest.fn(),
}));

jest.mock('../../js/b-cart-core.js', () => ({
  showToast: jest.fn(),
  saveCart: jest.fn(),
}));

const { bus } = require('../../js/b-bus.js');
const { state, dom, scroll } = require('../../js/b-store.js');
const { showToast } = require('../../js/b-cart-core.js');
const { apiPost, apiGet } = require('../../js/b-utils.js');
const { clearCart, openCart, closeCart, addToCart } = require('../../js/b-cart.js');
const { requireIdentity, getCurrentIdentity, restoreIdentity, bindChangeIdentity, openIdentityModal } = require('../../js/b-identity.js');
const { digitsOnly: _digitsOnly, normalizeLocal: _normalizeLocal, prettifyLocal: _prettifyLocal, buildE164: _buildE164 } =
  require('../../js/b-phone.js');
const { buildOrderSuccessDOM, buildIdentityRecapDOM, applyIdentityToCard, renderStepHeader, renderCheckoutRecentProducts, setCheckoutConfirmButton, makeInput: _makeInputRender, makePhoneInput: _makePhoneInputRender } =
  require('../../js/b-checkout-render.js');
const { scrollToPosition } = require('../../js/b-scroll-owner.js');
const { renderPayPalButton, isPayPalEnabled, ensurePayPalSDK } = require('../../js/b-paypal.js');

const {
  digitsOnly, normalizeLocal, prettifyLocal, buildE164,
  checkoutCart, closeOrderModal, updateWalletDisplay, checkWalletBalance,
  submitOrder, renderOrderSuccess, renderCheckout,
  buildCheckoutRecentChoices, buildCheckoutSelection,
  buildCheckoutFulfillmentPreviewPath, summarizeCheckoutFulfillment,
  checkoutQuoteKey, resolveCheckoutPayable,
  makeInput, makePhoneInput, makeIntlPhoneInput,
  getDefaultPhoneCodeForZone,
} = require('../../js/b-checkout.js');

function setCheckoutTotal(total) {
  state.orderData.checkoutSelection = {
    source: 'personal-cart',
    sourceId: null,
    items: [{
      product: {
        id: 'test-checkout-total',
        name: 'Produit test',
        price_kmf: total,
      },
      qty: 1,
    }],
    total,
  };
}

// Fixture explicite du nouveau contrat serveur, sans changer le garde produit.
function authorizedPaymentProjection() {
  return {available:false,checkout_modes:{cash_relais:true,stripe_eur:true,paypal_eur:true,mobile_money:false}};
}
function paymentAvailabilityForTest(path){
  return path.startsWith('/api/payments/mobile-money/availability?')?authorizedPaymentProjection():{};
}
// Les tests de paiement simulent un devis serveur accepté, non un total local.
function setConfirmedCheckoutQuote(total = 20000) {
  const od = state.orderData;
  const items = od.checkoutSelection?.items || buildCheckoutSelection().items;
  od.serverQuote = { key: checkoutQuoteKey(od.selectedRelaisId, items), total_kmf: total, error: null };
  od.payment_mode ||= 'cash_relais';
  od.mobileMoneyAvailability = authorizedPaymentProjection();
}

function resetDom() {
  document.body.innerHTML = '';
  dom.orderModal = document.createElement('div');
  dom.orderModal.id = 'k-order-modal';
  dom.orderModal.className = 'k-order-overlay';
  const wrapper = document.createElement('div');
  wrapper.className = 'k-order-modal';
  dom.orderBody = document.createElement('div');
  dom.orderBody.id = 'k-order-body';
  dom.orderTitle = document.createElement('div');
  dom.orderTitle.id = 'k-order-title';
  const header = document.createElement('div');
  header.className = 'k-order-header';
  header.appendChild(dom.orderTitle);
  wrapper.append(header, dom.orderBody);
  dom.orderModal.appendChild(wrapper);
  dom.modalOverlay = document.createElement('div');
  document.body.appendChild(dom.orderModal);
  document.body.appendChild(dom.modalOverlay);
}

describe('b-checkout', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetDom();
    state.cart = [];
    state.orderData = {};
    state.walletBalance = 0;
    state.checkoutAttemptKey = null;
    state.pendingStripeOrderRef = null;
    state.shareToken = null;
    state.checkoutDisplayContext = null;
    state.products = [];
    state.viewedHistory = [];
    scroll.savedY = 0;
    getCurrentIdentity.mockReturnValue(null);
  });

  test.each(['cash_relais','mobile_money'])('la recette G01 prépare une clé exacte sans créer de commande (%s)', async mode => {
    const buyer='11111111-1111-4111-8111-111111111111';
    window.history.replaceState({},'', '?recette_checkout=1');
    try {
      renderCheckout();
      await new Promise(resolve=>setTimeout(resolve,0));
      const button=[...document.querySelectorAll('button')].find(item=>item.textContent==='Préparer la référence de recette G01');
      expect(button).toBeDefined();
      button.click();
      const output=document.getElementById('ck-observation-reference');
      expect(output.hidden).toBe(true);
      state.cart=[{product:{id:'g01-test',price_kmf:1000},qty:1}];
      Object.assign(state.orderData,{payment_mode:mode,relayStatus:'ready',selectedRelaisId:'relay-g01'});
      setConfirmedCheckoutQuote();
      getCurrentIdentity.mockReturnValue({id:buyer});
      apiGet.mockResolvedValueOnce({id:'22222222-2222-4222-8222-222222222222',role:'client'});
      button.click();
      await new Promise(resolve=>setTimeout(resolve,0));
      expect(output.hidden).toBe(true);
      apiGet.mockResolvedValueOnce({id:buyer,role:'client'});
      button.click();
      await new Promise(resolve=>setTimeout(resolve,0));
      const key=mode==='mobile_money'?state.mobileMoneyAttemptKey:state.checkoutAttemptKey;
      expect(key).toBeTruthy();
      expect(output.value).toBe(buyer+'|'+key+'|'+mode);
      expect(output.hidden).toBe(false);
      expect(apiPost).not.toHaveBeenCalled();
    } finally { window.history.replaceState({},'', '/'); }
  });

  test('P0 — Acheter maintenant isole le checkout et conserve le panier personnel', () => {
    const existing = { product: { id: 'robe', sku_id: 'sku-xl', price_kmf: 7990 },
      sku_id: 'sku-xl', qty: 2, variant_combo: { Taille: 'XL' } };
    state.cart = [existing];
    const immediate = { product: { id: 'robe', sku_id: 'sku-m', price_kmf: 7990 },
      sku_id: 'sku-m', qty: 1, variant_combo: { Taille: 'M' } };

    const selection = buildCheckoutSelection([immediate], { origin: 'BUY_NOW' });
    expect(selection.source).toBe('buy-now');
    expect(selection.items).toHaveLength(1);
    expect(selection.items[0].sku_id).toBe('sku-m');
    state.orderData = { payment_mode: 'cash_relais', checkoutSelection: selection };
    renderCheckout();
    expect(dom.orderBody.querySelector('.ck-recap-origin-title').textContent).toBe('Achat immédiat');
    expect(state.cart).toEqual([existing]);
  });

  describe('total présenté = devis serveur (livraison comprise)', () => {
    const items = [{ product: { id: 'p1', price_kmf: 7990 }, qty: 1 }, { product: { id: 'p2', price_kmf: 5000 }, qty: 1, checkout_included: false }];
    it('sans devis valide : non prêt, jamais de montant serveur inventé', () => {
      expect(resolveCheckoutPayable(items, 'relay-1', null)).toMatchObject({ ready: false, transport: 0 });
      expect(resolveCheckoutPayable(items, 'relay-1', { key: 'autre', total_kmf: 1 }).ready).toBe(false);
    });
    it('avec devis de la sélection courante : le total est exactement celui du serveur (7 990 + 26 = 8 016)', () => {
      const quote = { key: checkoutQuoteKey('relay-1', items), items_total_kmf: 7990, transport_price_kmf: 26, discount_kmf: 0, total_kmf: 8016 };
      expect(resolveCheckoutPayable(items, 'relay-1', quote)).toEqual({ ready: true, total: 8016, transport: 26, discount: 0 });
      // changer de relais ou de quantité invalide le devis
      expect(resolveCheckoutPayable(items, 'relay-2', quote).ready).toBe(false);
      expect(resolveCheckoutPayable([{ ...items[0], qty: 2 }], 'relay-1', quote).ready).toBe(false);
    });
  });

  describe('projection fulfillment mixte', () => {
    it('construit une preview relay-scoped en agrégeant les quantités par produit', () => {
      const path = buildCheckoutFulfillmentPreviewPath('relay-1', [
        { product: { id: 'p-local' }, qty: 1 },
        { product: { id: 'p-local' }, qty: 2 },
        { product: { id: 'p-import' }, qty: 1 },
        { product: { id: 'p-ignore' }, qty: 9, checkout_included: false },
      ]);
      const url = new URL(path, 'https://komerce.test');

      expect(url.pathname).toBe('/api/local-stock/checkout-preview');
      expect(url.searchParams.get('relais_id')).toBe('relay-1');
      expect(url.searchParams.getAll('product_id')).toEqual(['p-local', 'p-import']);
      expect(url.searchParams.getAll('quantity')).toEqual(['3', '1']);
    });

    it('ne projette rien sans relais ou sans ligne incluse', () => {
      expect(buildCheckoutFulfillmentPreviewPath(null, [
        { product: { id: 'p1' }, qty: 1 },
      ])).toBeNull();
      expect(buildCheckoutFulfillmentPreviewPath('relay-1', [
        { product: { id: 'p1' }, qty: 1, checkout_included: false },
      ])).toBeNull();
    });

    it('résume uniquement les états fournis par le serveur', () => {
      expect(summarizeCheckoutFulfillment([
        { product: { id: 'p1' }, qty: 2, fulfillment_preview_state: 'LOCAL_STOCK' },
        { product: { id: 'p2' }, qty: 1, fulfillment_preview_state: 'IMPORT' },
        { product: { id: 'p3' }, qty: 3, fulfillment_preview_state: 'REVIEW_REQUIRED' },
        { product: { id: 'p4' }, qty: 4 },
        { product: { id: 'p5' }, qty: 7, checkout_included: false, fulfillment_preview_state: 'IMPORT' },
      ])).toEqual({
        projected: true,
        localQty: 2,
        importQty: 1,
        reviewQty: 3,
        unresolvedQty: 4,
      });
    });

    it('regroupe visuellement le récapitulatif sans modifier le total', () => {
      apiGet.mockResolvedValue({ relais: [] });
      state.orderData = {
        payment_mode: 'cash_relais',
        checkoutSelection: {
          source: 'personal-cart',
          sourceId: null,
          total: 9000,
          items: [
            { product: { id: 'p1', name: 'Veste locale', price_kmf: 4000 }, qty: 1, fulfillment_preview_state: 'LOCAL_STOCK' },
            { product: { id: 'p2', name: 'Téléphone import', price_kmf: 5000 }, qty: 1, fulfillment_preview_state: 'IMPORT' },
          ],
        },
      };

      renderCheckout();

      const titles = Array.from(
        dom.orderBody.querySelectorAll('.ck-recap-fulfillment-title')
      ).map(node => node.textContent);
      expect(titles).toEqual(['Disponible maintenant', 'À venir']);
      expect(dom.orderBody.querySelector('.ck-recap-toggle-sub').textContent)
        .toBe('1 article disponible · 1 article à importer');
    });
  });

  describe('délégation téléphone (b-phone.js)', () => {
    it('digitsOnly délègue à b-phone.js', () => {
      digitsOnly('06 12 34');
      expect(_digitsOnly).toHaveBeenCalledWith('06 12 34');
    });
    it('normalizeLocal délègue à b-phone.js', () => {
      normalizeLocal('+269', '123456');
      expect(_normalizeLocal).toHaveBeenCalledWith('+269', '123456');
    });
    it('prettifyLocal délègue à b-phone.js', () => {
      prettifyLocal('123456', '+269');
      expect(_prettifyLocal).toHaveBeenCalledWith('123456', '+269');
    });
    it('buildE164 délègue à b-phone.js', () => {
      buildE164('+269', '123456');
      expect(_buildE164).toHaveBeenCalledWith('+269', '123456');
    });
  });

  describe('getDefaultPhoneCodeForZone (fonction pure interne)', () => {
    it('retourne +33 pour la zone france', () => {
      expect(getDefaultPhoneCodeForZone('france')).toBe('+33');
    });
    it('retourne +269 pour la zone comoros', () => {
      expect(getDefaultPhoneCodeForZone('comoros')).toBe('+269');
    });
    it('retourne +269 par défaut pour toute autre zone/valeur absente', () => {
      expect(getDefaultPhoneCodeForZone('mayotte')).toBe('+269');
      expect(getDefaultPhoneCodeForZone(undefined)).toBe('+269');
      expect(getDefaultPhoneCodeForZone('')).toBe('+269');
    });
  });

  describe('makeInput / makePhoneInput / makeIntlPhoneInput (délégation rendu)', () => {
    it('makeInput délègue à b-checkout-render.js', () => {
      makeInput('id1', 'Label', 'text', 'placeholder', {}, 'key');
      expect(_makeInputRender).toHaveBeenCalledWith('id1', 'Label', 'text', 'placeholder', {}, 'key');
    });
    it('makePhoneInput délègue à b-checkout-render.js', () => {
      makePhoneInput('id2', 'Tel', {}, 'phone');
      expect(_makePhoneInputRender).toHaveBeenCalledWith('id2', 'Tel', {}, 'phone');
    });
    it('makeIntlPhoneInput ne throw pas (délègue à b-phone.js)', () => {
      expect(() => makeIntlPhoneInput('id3', 'Tel intl', {}, 'phone')).not.toThrow();
    });
  });

  describe('closeOrderModal', () => {
    it('ferme la modale et restaure le scroll sauvegardé', () => {
      dom.orderModal.classList.add('open');
      document.body.classList.add('cart-open');
      scroll.savedY = 789;

      closeOrderModal();

      expect(dom.orderModal.classList.contains('open')).toBe(false);
      expect(document.body.classList.contains('cart-open')).toBe(false);
      expect(scrollToPosition).toHaveBeenCalledWith(789);
      expect(scroll.savedY).toBe(0);
    });

    it('restaure la bnav masquée (u-hidden retiré)', () => {
      const bnav = document.createElement('div');
      bnav.id = 'k-bnav';
      bnav.classList.add('u-hidden');
      document.body.appendChild(bnav);

      closeOrderModal();

      expect(bnav.classList.contains('u-hidden')).toBe(false);
    });

    it('sans scroll sauvegardé, ne rappelle pas scrollToPosition', () => {
      scroll.savedY = 0;
      closeOrderModal();
      expect(scrollToPosition).not.toHaveBeenCalled();
    });
  });

  describe('hiérarchie checkout responsive', () => {
    it('garde une identité connue sous le titre Finaliser ma commande', () => {
      state.cart = [{
        product: { id: 'p-known', name: 'Produit connu', price_kmf: 5000 },
        qty: 1,
      }];

      getCurrentIdentity.mockReturnValue({
        full_name: 'Admin Komerce',
        phone: '+2693211234',
      });

      checkoutCart();

      const aside = dom.orderBody.querySelector('.ck-checkout-aside');
      const heading = aside.querySelector('.ck-checkout-heading');
      const identity = aside.querySelector('#ck-identity-recap');

      expect(heading).not.toBeNull();
      expect(identity).not.toBeNull();
      expect(heading.nextElementSibling).toBe(identity);
    });
  });

  describe('récap checkout — sélection transactionnelle type SHEIN', () => {
    it('shared-list : décocher garde la ligne visible et retire toute la ligne atomique du paiement', () => {
      state.checkoutDisplayContext = {
        origin: 'SHARED_LIST',
        sharedCartId: 'sc-1',
        isCreator: false,
        creatorFirstName: 'Awa',
        title: 'Achat pour la liste de Awa',
      };

      const line1 = {
        product: { id: 'p1', name: 'T-shirt', price_kmf: 5000 },
        qty: 5,
        shared_cart_item_id: 'i1',
      };
      const line2 = {
        product: { id: 'p2', name: 'Chaussures', price_kmf: 18000 },
        qty: 1,
        shared_cart_item_id: 'i2',
      };

      state.orderData = {
        payment_mode: 'cash_relais',
        checkoutSelection: {
          source: 'shared-list',
          sourceId: 'sc-1',
          items: [line1, line2],
          total: 43000,
        },
      };

      state.cart = [{ product: { id: 'personal' }, qty: 9 }];

      renderCheckout();

      expect(
        dom.orderBody.querySelector('.ck-recap-origin-title').textContent
      ).toBe('Liste de Awa');
      expect(
        dom.orderBody.querySelector('.ck-recap-origin-badge').textContent
      ).toBe('Liste figée');
      expect(
        dom.orderBody.querySelector('.ck-recap-toggle').classList
          .contains('ck-recap-toggle--shared')
      ).toBe(true);
      expect(
        dom.orderBody.querySelector('.ck-shared-list-context-banner')
      ).toBeNull();

      const rows = dom.orderBody.querySelectorAll('.ck-recap-item');
      const checks = dom.orderBody.querySelectorAll('.ck-recap-item-select');

      expect(rows).toHaveLength(2);
      expect(checks).toHaveLength(2);
      expect(checks[0].checked).toBe(true);
      expect(checks[1].checked).toBe(true);
      expect(dom.orderBody.querySelector('.ck-recap-item-remove')).toBeNull();
      expect(dom.orderBody.querySelector('.ck-recap-stepper')).toBeNull();
      expect(rows[0].querySelector('.ck-recap-item-qty').textContent).toBe('5 × 5000 KMF');

      checks[0].checked = false;
      checks[0].dispatchEvent(new Event('change', { bubbles: true }));

      expect(state.orderData.checkoutSelection.items).toHaveLength(2);
      expect(state.orderData.checkoutSelection.items[0].shared_cart_item_id).toBe('i1');
      expect(state.orderData.checkoutSelection.items[0].qty).toBe(5);
      expect(state.orderData.checkoutSelection.items[0].checkout_included).toBe(false);
      expect(state.orderData.checkoutSelection.items[1].shared_cart_item_id).toBe('i2');
      expect(state.orderData.checkoutSelection.total).toBe(18000);
      expect(rows[0].classList.contains('is-excluded')).toBe(true);
      expect(rows).toHaveLength(2);
      expect(state.cart).toHaveLength(1);
      expect(state.cart[0].product.id).toBe('personal');

      checks[0].checked = true;
      checks[0].dispatchEvent(new Event('change', { bubbles: true }));

      expect(state.orderData.checkoutSelection.items).toHaveLength(2);
      expect(state.orderData.checkoutSelection.items[0].checkout_included).toBe(true);
      expect(state.orderData.checkoutSelection.total).toBe(43000);
      expect(rows[0].classList.contains('is-excluded')).toBe(false);
    });

    it('P0 — checkout : deux tailles du même produit restent lisibles et indépendantes', () => {
      const robe = { id: 'robe-7', name: 'Robe Navy Blue', price_kmf: 7990 };
      state.orderData = {
        payment_mode: 'cash_relais',
        checkoutSelection: {
          source: 'personal-cart',
          sourceId: null,
          items: [
            { product: { ...robe, sku_id: 'sku-xl' }, sku_id: 'sku-xl', qty: 1,
              variant_combo: { Couleur: 'Navy Blue', Taille: 'XL' } },
            { product: { ...robe, sku_id: 'sku-m' }, sku_id: 'sku-m', qty: 2,
              variant_combo: { Couleur: 'Navy Blue', Taille: 'M' } },
          ],
          total: 23970,
        },
      };
      renderCheckout();
      const rows = dom.orderBody.querySelectorAll('.ck-recap-item');
      expect(rows).toHaveLength(2);
      expect(rows[0].querySelector('.ck-recap-item-variant').textContent).toContain('Taille : XL');
      expect(rows[1].querySelector('.ck-recap-item-variant').textContent).toContain('Taille : M');
      expect(rows[0].querySelector('.ck-recap-item-price').textContent).toContain('7990');
      expect(rows[1].querySelector('.ck-recap-item-price').textContent).toContain('15980');
      const before = checkoutQuoteKey('relay-1', state.orderData.checkoutSelection.items);
      const changed = state.orderData.checkoutSelection.items.map((item) => ({ ...item }));
      changed[1].variant_combo = { Couleur: 'Navy Blue', Taille: 'L' };
      expect(checkoutQuoteKey('relay-1', changed)).not.toBe(before);
    });

    it('panier personnel : la même checkbox pilote l’inclusion sans supprimer la ligne', () => {
      state.orderData = {
        payment_mode: 'cash_relais',
        checkoutSelection: {
          source: 'personal-cart',
          sourceId: null,
          items: [{
            product: { id: 'p1', name: 'Produit perso', price_kmf: 5000 },
            qty: 1,
          }],
          total: 5000,
        },
      };

      renderCheckout();

      expect(
        dom.orderBody.querySelector('.ck-recap-origin-title').textContent
      ).toBe('Panier personnel');
      expect(
        dom.orderBody.querySelector('.ck-recap-origin-badge')
      ).toBeNull();
      expect(
        dom.orderBody.querySelector('.ck-recap-toggle').classList
          .contains('ck-recap-toggle--personal')
      ).toBe(true);

      const row = dom.orderBody.querySelector('.ck-recap-item');
      const checkbox = row.querySelector('.ck-recap-item-select');

      expect(checkbox).not.toBeNull();
      expect(checkbox.checked).toBe(true);
      expect(dom.orderBody.querySelector('.ck-recap-item-remove')).toBeNull();

      checkbox.checked = false;
      checkbox.dispatchEvent(new Event('change', { bubbles: true }));

      expect(state.orderData.checkoutSelection.items).toHaveLength(1);
      expect(state.orderData.checkoutSelection.items[0].checkout_included).toBe(false);
      expect(state.orderData.checkoutSelection.total).toBe(0);
      expect(row.classList.contains('is-excluded')).toBe(true);
    });

    it('décocher la dernière ligne conserve le récap mais rend le checkout non payable', () => {
      state.checkoutDisplayContext = {
        origin: 'SHARED_LIST',
        sharedCartId: 'sc-1',
        title: 'Achat pour Ma liste',
      };

      state.orderData = {
        payment_mode: 'cash_relais',
        checkoutSelection: {
          source: 'shared-list',
          sourceId: 'sc-1',
          items: [{
            product: { id: 'p1', name: 'T-shirt', price_kmf: 5000 },
            qty: 5,
            shared_cart_item_id: 'i1',
          }],
          total: 25000,
        },
      };

      renderCheckout();

      const checkbox = dom.orderBody.querySelector('.ck-recap-item-select');
      const confirm = dom.orderBody.querySelector('#btn-confirm-order');

      checkbox.checked = false;
      checkbox.dispatchEvent(new Event('change', { bubbles: true }));

      expect(state.orderData.checkoutSelection.items).toHaveLength(1);
      expect(state.orderData.checkoutSelection.items[0].qty).toBe(5);
      expect(state.orderData.checkoutSelection.items[0].checkout_included).toBe(false);
      expect(state.orderData.checkoutSelection.total).toBe(0);
      expect(dom.orderBody.querySelectorAll('.ck-recap-item')).toHaveLength(1);
      expect(checkbox.checked).toBe(false);
      expect(confirm).not.toBeNull();
      expect(confirm.disabled).toBe(true);
    });

    it('submitOrder refuse une sélection transactionnelle vide', async () => {
      state.orderData = {
        payment_mode: 'cash_relais',
        relayStatus: 'ready',
        selectedRelaisId: 'relay-1',
        checkoutSelection: {
          source: 'shared-list',
          sourceId: 'sc-1',
          items: [{
            product: { id: 'p1', name: 'T-shirt', price_kmf: 5000 },
            qty: 5,
            shared_cart_item_id: 'i1',
            checkout_included: false,
          }],
          total: 0,
        },
      };

      const btn = document.createElement('button');

      setConfirmedCheckoutQuote();
      await submitOrder(btn);

      expect(showToast).toHaveBeenCalledWith(
        'Sélectionnez au moins un article à commander.',
        'error'
      );
      expect(requireIdentity).not.toHaveBeenCalled();
      expect(apiPost).not.toHaveBeenCalled();
    });
  });

  describe('updateWalletDisplay', () => {
    it("aucun élément #wallet-deduction dans le DOM → ne fait rien, ne throw pas", () => {
      expect(() => updateWalletDisplay()).not.toThrow();
    });

    it('case wallet cochée + solde couvrant tout → message "entièrement couvert"', () => {
      const ded = document.createElement('div');
      ded.id = 'wallet-deduction';
      document.body.appendChild(ded);
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.id = 'cb-use-wallet';
      cb.checked = true;
      document.body.appendChild(cb);

      state.walletBalance = 5000;
      setCheckoutTotal(3000);

      updateWalletDisplay();

      expect(ded.classList.contains('is-visible')).toBe(true);
      expect(ded.innerHTML).toContain('Entièrement couvert');
    });

    it('case wallet cochée + solde partiel → affiche le montant restant dû (« À payer », jamais « reste à régler »)', () => {
      const ded = document.createElement('div');
      ded.id = 'wallet-deduction';
      document.body.appendChild(ded);
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.id = 'cb-use-wallet';
      cb.checked = true;
      document.body.appendChild(cb);

      state.walletBalance = 1000;
      setCheckoutTotal(3000);

      updateWalletDisplay();

      expect(ded.innerHTML).toContain('À payer');
      expect(ded.innerHTML).not.toContain('régler');
    });

    it('case wallet décochée → masque le bloc (is-visible retiré)', () => {
      const ded = document.createElement('div');
      ded.id = 'wallet-deduction';
      ded.classList.add('is-visible');
      document.body.appendChild(ded);

      updateWalletDisplay();

      expect(ded.classList.contains('is-visible')).toBe(false);
    });
  });

  describe('checkoutCart (garde panier vide)', () => {
    it('panier vide → toast erreur, ne touche pas à la modale', () => {
      state.cart = [];
      checkoutCart();
      expect(showToast).toHaveBeenCalledWith('Votre panier est vide.', 'error');
      expect(dom.orderModal.classList.contains('open')).toBe(false);
    });

    it('panier non vide → le CTA final suit le total dans la colonne de finalisation', () => {
      state.cart = [{
        product: { id: 'p1', name: 'Produit test', price_kmf: 4500 },
        qty: 1,
      }];

      checkoutCart();

      const confirmBtn = document.getElementById('btn-confirm-order');

      expect(confirmBtn).not.toBeNull();
      expect(dom.orderBody.contains(confirmBtn)).toBe(true);
      expect(dom.orderBody.classList.contains('k-order-body--checkout')).toBe(true);

      const layout = dom.orderBody.querySelector('.ck-checkout-layout');
      const primary = dom.orderBody.querySelector('.ck-checkout-primary');
      const aside = dom.orderBody.querySelector('.ck-checkout-aside');

      expect(confirmBtn.parentElement).toBe(aside);

      expect(layout).not.toBeNull();
      expect(primary).not.toBeNull();
      expect(aside).not.toBeNull();

      const recap = primary.querySelector('#ck-order-summary');
      const recapToggle = recap?.querySelector('.ck-recap-toggle');
      const checkoutHeading = aside.querySelector('.ck-checkout-heading');

      expect(recap).not.toBeNull();
      expect(recapToggle).not.toBeNull();
      expect(recapToggle.getAttribute('aria-expanded')).toBe('false');
      expect(recap.classList.contains('is-expanded')).toBe(false);

      recapToggle.click();

      expect(recapToggle.getAttribute('aria-expanded')).toBe('true');
      expect(recap.classList.contains('is-expanded')).toBe(true);

      expect(checkoutHeading).not.toBeNull();
      expect(checkoutHeading.textContent).toBe('Finaliser ma commande');

      expect(aside.querySelector('#ck-relais-section')).not.toBeNull();
      expect(aside.querySelector('#ck-pay-grid')).not.toBeNull();
      expect(aside.querySelector('.ck-final-total')).not.toBeNull();

      expect(document.getElementById('btn-confirm-recap')).toBeNull();
    });

    it('sur mobile, le CTA final reste hors de la zone défilante', () => {
      const originalWidth = window.innerWidth;
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
      state.cart = [{
        product: { id: 'p1', name: 'Produit test', price_kmf: 4500 },
        qty: 1,
      }];

      checkoutCart();

      const confirmBtn = document.getElementById('btn-confirm-order');
      const aside = dom.orderBody.querySelector('.ck-checkout-aside');
      expect(confirmBtn.parentElement).toBe(dom.orderBody.parentElement);
      expect(aside.contains(confirmBtn)).toBe(false);
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth });
    });
  });

  describe('submitOrder — validations', () => {
    it('aucun relais sélectionné → toast erreur, marque la section en erreur', () => {
      const relaisSection = document.createElement('div');
      relaisSection.id = 'ck-relais-section';
      relaisSection.scrollIntoView = jest.fn();
      document.body.appendChild(relaisSection);
      // relais chargés (ready) mais AUCUN sélectionné → guard historique
      state.orderData = { relayStatus: 'ready' };
      const btn = document.createElement('button');

      return submitOrder(btn).then(() => {
        expect(showToast).toHaveBeenCalledWith(
          'Veuillez choisir un point relais pour la livraison.', 'error'
        );
        expect(relaisSection.classList.contains('is-error')).toBe(true);
        expect(requireIdentity).not.toHaveBeenCalled();
      });
    });

    it('garde anti double-clic : busy=1 posé après résolution OTP → aucun apiPost déclenché', async () => {
      state.orderData = { selectedRelaisId: 1, relayStatus: 'ready' };
      state.cart = [{
        product: { id: 'busy-guard', name: 'Produit test', price_kmf: 1000 },
        qty: 1,
      }];
      requireIdentity.mockResolvedValue({ phone: '+269123456', full_name: 'Amina' });
      const btn = document.createElement('button');
      btn.dataset.busy = '1';

      setConfirmedCheckoutQuote();
      await submitOrder(btn);

      expect(requireIdentity).toHaveBeenCalled();
      expect(apiPost).not.toHaveBeenCalled();
    });

    it('un mode absent de la projection serveur ne permet aucune commande',async()=>{
      state.orderData={selectedRelaisId:7,payment_mode:'cash_relais',relayStatus:'ready'};
      state.cart=[{product:{id:1},qty:1}];
      setConfirmedCheckoutQuote();
      state.orderData.mobileMoneyAvailability={available:false,checkout_modes:{cash_relais:false}};
      await submitOrder(document.createElement('button'));
      expect(requireIdentity).not.toHaveBeenCalled();
      expect(apiPost).not.toHaveBeenCalled();
      expect(showToast).toHaveBeenCalledWith(expect.stringContaining('indisponible'),'error');
    });

    it('OTP annulé (requireIdentity résout null) → aucune commande créée, panier intact', async () => {
      state.orderData = { selectedRelaisId: 1, relayStatus: 'ready' };
      requireIdentity.mockResolvedValue(null);
      state.cart = [{ product: { id: 1 }, qty: 1 }];
      const btn = document.createElement('button');

      setConfirmedCheckoutQuote();
      await submitOrder(btn);

      expect(apiPost).not.toHaveBeenCalled();
      expect(clearCart).not.toHaveBeenCalled();
      expect(state.cart).toHaveLength(1);
    });
  });

  describe('submitOrder — chemin succès cash_relais', () => {
    it('crée la commande, vide le panier, affiche la confirmation', async () => {
      state.orderData = { selectedRelaisId: 7, payment_mode: 'cash_relais', relayStatus: 'ready' };
      state.cart = [{ product: { id: 1 }, qty: 2 }];

      requireIdentity.mockResolvedValue({ phone: '+269123456', full_name: 'Amina' });
      apiPost.mockResolvedValue({ order: { reference: 'CMD-001', id: 55, payment_mode: 'cash_relais', payment_status: 'pending' } });

      const btn = document.createElement('button');
      setConfirmedCheckoutQuote();
      await submitOrder(btn);

      // Lot 3 : plus de recipient_name/recipient_phone envoyés — l'identité de
      // retrait est déduite côté backend depuis le compte OTP (tracking_phone).
      expect(apiPost).toHaveBeenCalledWith('/api/orders', expect.objectContaining({
        expected_total_kmf: 20000,
        items: [{ product_id: '1', quantity: 2, confection_type: 'aucun', variant_combo: null, requested_transport_rail: null }],
        relais_id: 7,
        payment_mode: 'cash_relais',
        tracking_phone: '+269123456',
      }), expect.objectContaining({ idempotencyKey: 'idem-key-1' }));
      const sentPayload = apiPost.mock.calls[0][1];
      expect(sentPayload).not.toHaveProperty('recipient_name');
      expect(sentPayload).not.toHaveProperty('recipient_phone');
      expect(sentPayload.pickup_code_recipient).toBeUndefined();
      expect(clearCart).toHaveBeenCalled();
      expect(showToast).toHaveBeenCalledWith('Commande enregistrée — paiement au relais.', 'success');
      expect(btn.dataset.busy).toBe('0');
      // renderOrderSuccess a bien tourné (appel interne, vérifié par effet de bord) :
      expect(buildOrderSuccessDOM).toHaveBeenCalled();
      expect(dom.orderTitle.textContent).toBe('✅ Commande enregistrée');
    });

    it('Contrat liste : propage uniquement les claims sélectionnés et le destinataire organizer', async () => {
      state.orderData = {
        selectedRelaisId: 7,
        payment_mode: 'cash_relais',
        relayStatus: 'ready',
        pickupCodeRecipient: 'organizer',
      };
      state.checkoutDisplayContext = {
        origin: 'SHARED_LIST',
        sharedCartId: 'cart-1',
        isCreator: false,
        creatorFirstName: 'Samsam',
        title: 'Achat pour la liste de Samsam',
      };
      state.cart = [
        { product: { id: 1 }, qty: 1, shared_cart_item_id: 'sci-abc' },
      ];

      requireIdentity.mockResolvedValue({ phone: '+269123456', full_name: 'Amina' });
      apiPost.mockResolvedValue({ order: { reference: 'CMD-002', id: 56 } });

      const btn = document.createElement('button');
      setConfirmedCheckoutQuote();
      await submitOrder(btn);

      const payload = apiPost.mock.calls[0][1];
      const sentItems = payload.items;
      expect(sentItems[0].shared_cart_item_id).toBe('sci-abc');
      expect(payload.pickup_code_recipient).toBe('organizer');
    });

    it('erreur API → toast erreur, bouton réactivé, busy remis à 0', async () => {
      state.orderData = { selectedRelaisId: 7, payment_mode: 'cash_relais', relayStatus: 'ready' };
      state.cart = [{ product: { id: 1 }, qty: 1 }];

      requireIdentity.mockResolvedValue({ phone: '+269123456', full_name: 'Amina' });
      apiPost.mockRejectedValue(new Error('Relais complet'));

      const btn = document.createElement('button');
      btn.disabled = true;
      setConfirmedCheckoutQuote();
      await submitOrder(btn);

      expect(showToast).toHaveBeenCalledWith('Relais complet', 'error');
      expect(btn.disabled).toBe(false);
      expect(btn.dataset.busy).toBe('0');
      expect(clearCart).not.toHaveBeenCalled();
    });

    it("erreur API -> émet 'checkout:order-failed' avec le code métier (correctif V2-B.1 §5, sans coupler ce module à la liste)", async () => {
      state.orderData = { selectedRelaisId: 7, payment_mode: 'cash_relais', relayStatus: 'ready' };
      state.cart = [{ product: { id: 1 }, qty: 1 }];
      requireIdentity.mockResolvedValue({ phone: '+269123456', full_name: 'Amina' });
      const err = new Error('Cet article de la liste vient déjà d\'être pris par quelqu\'un d\'autre.');
      err.code = 'shared_cart_item_already_claimed';
      err.status = 409;
      apiPost.mockRejectedValue(err);

      const onOrderFailed = jest.fn();
      bus.on('checkout:order-failed', onOrderFailed);

      const btn = document.createElement('button');
      setConfirmedCheckoutQuote();
      await submitOrder(btn);

      expect(onOrderFailed).toHaveBeenCalledWith({ code: 'shared_cart_item_already_claimed', status: 409 });
      bus.off('checkout:order-failed', onOrderFailed);
    });
  });

  describe('submitOrder — chemin Stripe', () => {
    it('Stripe non chargé après ensureStripe → erreur explicite, commande créée mais paiement bloqué', async () => {
      state.orderData = { selectedRelaisId: 7, payment_mode: 'stripe_eur', relayStatus: 'ready' };
      state.cart = [{ product: { id: 1 }, qty: 1 }];
      const cbIsMe = document.createElement('input');
      cbIsMe.id = 'cb-benf-is-me';
      cbIsMe.checked = true;
      document.body.appendChild(cbIsMe);

      requireIdentity.mockResolvedValue({ phone: '+269123456', full_name: 'Amina' });
      apiPost.mockImplementation((path) => {
        if (path === '/api/orders') return Promise.resolve({ order: { reference: 'CMD-002', id: 56 } });
        return Promise.resolve({});
      });

      // Empêche ensureStripe() de tenter de charger le vrai script externe
      // js.stripe.com (jamais résolu sous jsdom → timeout). window.Stripe
      // reste défini mais _stripeCard n'est jamais initialisé dans ce test,
      // donc le garde-fou "Stripe non chargé" du code se déclenche quand même.
      const originalStripe = window.Stripe;
      window.Stripe = function StripeStub() { return {}; };

      const btn = document.createElement('button');
      setConfirmedCheckoutQuote();
      await submitOrder(btn);

      window.Stripe = originalStripe;

      expect(showToast).toHaveBeenCalledWith(
        expect.stringContaining('Stripe non chargé'), 'error'
      );
      expect(clearCart).not.toHaveBeenCalled();
    });
  });

  describe('renderOrderSuccess', () => {
    it('construit le DOM de confirmation et met à jour le titre', () => {
      renderOrderSuccess({ reference: 'CMD-XYZ' }, 'Amina', undefined, {});
      expect(buildOrderSuccessDOM).toHaveBeenCalledWith(dom.orderBody, { reference: 'CMD-XYZ' });
      expect(dom.orderTitle.textContent).toBe('✅ Commande confirmée');
    });

    it('câble le bouton fermer (closeBtn) : clic → closeOrderModal + scrollPageToTop', () => {
      jest.useFakeTimers();
      const closeBtn = document.createElement('button');
      buildOrderSuccessDOM.mockReturnValueOnce({ copyBtn: null, closeBtn, trackBtn: null });
      dom.orderModal.classList.add('open');

      renderOrderSuccess({ reference: 'CMD-XYZ' }, 'Amina', undefined, {});
      jest.runAllTimers();
      closeBtn.click();

      expect(dom.orderModal.classList.contains('open')).toBe(false);
      jest.useRealTimers();
    });

    it('câble le bouton copier (copyBtn) : clic → copie la référence dans le presse-papier', () => {
      jest.useFakeTimers();
      const copyBtn = document.createElement('button');
      buildOrderSuccessDOM.mockReturnValueOnce({ copyBtn, closeBtn: null, trackBtn: null });
      Object.assign(navigator, {
        clipboard: { writeText: jest.fn(() => Promise.resolve()) },
      });

      renderOrderSuccess({ reference: 'CMD-XYZ' }, 'Amina', undefined, {});
      jest.runAllTimers();
      copyBtn.click();

      expect(navigator.clipboard.writeText).toHaveBeenCalledWith('CMD-XYZ');
      jest.useRealTimers();
    });
  });

  // ═══════════════════════════════════════════════════════════════
  // renderCheckout() + checkoutCart() — orchestration DOM complète
  //
  // Dette du plan d'attaque : jusqu'ici hors périmètre car renderCheckout()
  // est une liaison locale ES (non interceptable par mock) appelée en
  // interne par checkoutCart(). On l'exerce désormais réellement, avec une
  // fixture DOM plus lourde et des mocks corrigés pour retourner de vrais
  // noeuds DOM (buildIdentityRecapDOM/makeInput/makePhoneInput/
  // makeIntlPhoneInput renvoyaient des objets litéraux `{}` dans les mocks
  // précédents — jamais démasqué puisque renderCheckout n'était jamais
  // appelée ; insertBefore/appendChild sur un non-Node aurait fait planter
  // le rendu).
  // ═══════════════════════════════════════════════════════════════

  function tick(ms = 0) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  async function flush(n = 4) {
    for (let i = 0; i < n; i++) await tick(0);
  }

  describe('checkoutCart — orchestration', () => {
    it('panier non vide → construit CheckoutSelection et ouvre directement le checkout unifié', async () => {
      state.cart = [{
        product: { id: 1, name: 'Produit test', price_kmf: 3000 },
        qty: 1,
      }];

      checkoutCart();
      await flush();

      expect(closeCart).toHaveBeenCalled();
      expect(state.orderData.payment_mode).toBe('cash_relais');

      expect(state.orderData.checkoutSelection).toMatchObject({
        source: 'personal-cart',
        sourceId: null,
        total: 3000,
      });

      expect(state.orderData.checkoutSelection.items).toHaveLength(1);

      expect(dom.orderModal.classList.contains('open')).toBe(true);
      expect(document.body.classList.contains('cart-open')).toBe(true);
      expect(dom.orderTitle.textContent).toContain('Finaliser ma commande');

      const summary = dom.orderBody.querySelector('#ck-order-summary');

      expect(summary).not.toBeNull();
      expect(summary.querySelectorAll('.ck-recap-item')).toHaveLength(1);

      // Récapitulatif + checkout = une seule surface.
      expect(dom.orderBody.textContent).toContain('Retrait sécurisé');

      expect(document.getElementById('btn-confirm-recap')).toBeNull();
      expect(document.getElementById('btn-confirm-order')).not.toBeNull();
    });

    it('Buy Now → finalise uniquement la ligne transmise, sans fusionner le reste du panier', async () => {
      state.cart = [
        { product: { id: 1, name: 'Déjà au panier', price_kmf: 10000 }, qty: 1 },
        { product: { id: 2, name: 'Produit courant', price_kmf: 25000 }, qty: 1 },
      ];

      checkoutCart({ lines: [state.cart[1]], context: { origin: 'BUY_NOW' } });
      await flush();

      expect(state.orderData.checkoutSelection.items).toHaveLength(1);
      expect(state.orderData.checkoutSelection.items[0].product.id).toBe(2);
      expect(state.orderData.checkoutSelection.total).toBe(25000);
      expect(state.cart).toHaveLength(2);
    });

    it('récapitulatif et paiement cohabitent sans confirmation intermédiaire', async () => {
      state.cart = [{
        product: { id: 1, name: 'Produit test', price_kmf: 3000 },
        qty: 1,
      }];

      checkoutCart();
      await flush();

      expect(dom.orderBody.querySelector('#ck-order-summary')).not.toBeNull();
      expect(dom.orderBody.querySelector('#ck-pay-grid')).not.toBeNull();
      expect(dom.orderBody.textContent).toContain('Retrait sécurisé');

      expect(document.getElementById('btn-confirm-recap')).toBeNull();
      expect(document.getElementById('btn-confirm-order')).not.toBeNull();
    });

    it('modale produit ouverte au moment du checkout → fermée en premier (bus modal:close)', async () => {
      state.cart = [{ product: { id: 1 }, qty: 1 }];
      dom.modalOverlay.classList.add('open');
      let onModalClose = jest.fn();
      bus.on('modal:close', onModalClose);

      checkoutCart();
      await flush();

      expect(onModalClose).toHaveBeenCalled();
    });

    it('touche Échap après ouverture → ferme la modale de commande', async () => {
      state.cart = [{ product: { id: 1 }, qty: 1 }];
      checkoutCart();
      await flush();
      expect(dom.orderModal.classList.contains('open')).toBe(true);

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

      expect(dom.orderModal.classList.contains('open')).toBe(false);
    });

    it('confine le focus dans le checkout et rend l\'arrière-plan inerte', async () => {
      const outside = document.createElement('button');
      outside.textContent = 'Action boutique';
      document.body.appendChild(outside);
      outside.focus();
      state.cart = [{ product: { id: 1, name: 'Produit test', price_kmf: 3000 }, qty: 1 }];

      checkoutCart();
      await flush();

      const dialog = dom.orderModal.querySelector('.k-order-modal');
      const focusable = Array.from(dialog.querySelectorAll('button:not([disabled]), input:not([disabled])'));
      const first = focusable[0];
      const last = focusable.at(-1);

      expect(dialog.getAttribute('role')).toBe('dialog');
      expect(dialog.getAttribute('aria-modal')).toBe('true');
      expect(outside.inert).toBe(true);

      last.focus();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      expect(document.activeElement).toBe(first);

      closeOrderModal();
      await flush();
      expect(outside.inert).toBe(false);
      expect(document.activeElement).toBe(outside);
    });

    it('clic sur l\'overlay (en dehors du contenu) → ferme la modale de commande', async () => {
      state.cart = [{ product: { id: 1 }, qty: 1 }];
      checkoutCart();
      await flush();

      dom.orderModal.dispatchEvent(new Event('click', { bubbles: true }));

      expect(dom.orderModal.classList.contains('open')).toBe(false);
    });
  });

  describe('checkout — continuité avec les produits récemment consultés', () => {
    it('déduplique, inverse la récence et distingue inclusion, ajout et choix de variante', () => {
      const products = [
        { id: 1, name: 'Dans la commande', price_kmf: 1000 },
        { id: 2, name: 'Simple', price_kmf: 2000 },
        { id: 3, name: 'Avec variantes', price_kmf: 3000, has_variants: true },
        { id: 4, name: 'Indisponible', price_kmf: 4000, is_available: false },
      ];
      const selection = {
        source: 'personal-cart',
        items: [{ product: products[0], qty: 1 }],
      };

      const entries = buildCheckoutRecentChoices(
        [1, 2, 3, 2, 4],
        products,
        selection,
        [],
        6
      );

      expect(entries.map((entry) => entry.product.id)).toEqual([4, 2, 3, 1]);
      expect(entries.map((entry) => entry.action)).toEqual([
        'unavailable',
        'add',
        'choose',
        'included',
      ]);
    });

    it('réutilise une unique ligne variante connue et conserve son libellé', () => {
      const product = { id: 8, name: 'Robe', price_kmf: 12000, has_variants: true };
      const line = {
        product,
        qty: 1,
        variant_combo: { couleur: 'Beige', taille: 'M' },
        variant_label: 'Beige / M',
      };

      const [entry] = buildCheckoutRecentChoices(
        [8],
        [product],
        { source: 'personal-cart', items: [] },
        [line]
      );

      expect(entry.action).toBe('add');
      expect(entry.cartLine).toBe(line);
      expect(entry.variantLabel).toBe('Beige / M');
    });

    it('ne projette jamais l’historique personnel dans un checkout de liste partagée', () => {
      expect(buildCheckoutRecentChoices(
        [1],
        [{ id: 1, name: 'Produit' }],
        { source: 'shared-list', items: [] },
        []
      )).toEqual([]);
    });

    it('un ajout explicite enrichit CheckoutSelection et recalcule le total', async () => {
      const current = { product: { id: 1, name: 'Initial', price_kmf: 3000 }, qty: 1 };
      const recentProduct = { id: 2, name: 'Récent', price_kmf: 5000 };
      const addedLine = { product: recentProduct, qty: 1, variant_combo: null };
      state.cart = [current];
      state.products = [current.product, recentProduct];
      state.viewedHistory = [2];
      addToCart.mockReturnValue(addedLine);

      checkoutCart();
      await flush();

      const firstCall = renderCheckoutRecentProducts.mock.calls[0];
      expect(firstCall).toBeDefined();
      const [entry] = firstCall[1];
      firstCall[2].onAdd(entry);

      expect(addToCart).toHaveBeenCalledWith(recentProduct, 1, null, undefined);
      expect(state.orderData.checkoutSelection.items).toHaveLength(2);
      expect(state.orderData.checkoutSelection.items[1]).toMatchObject({
        product: recentProduct,
        qty: 1,
        checkout_included: true,
      });
      expect(state.orderData.checkoutSelection.total).toBe(8000);
    });
  });

  describe('checkout mobile compact — sélection et relais canoniques', () => {
    it('garde la liste dépliable et synchronise son compteur sur les lignes incluses', () => {
      state.cart = [
        { product: { id: 'robe-xl', name: 'Robe XL', price_kmf: 7990 }, qty: 1 },
        { product: { id: 'robe-m', name: 'Robe M', price_kmf: 7990 }, qty: 1 },
      ];
      renderCheckout();
      const summary = dom.orderBody.querySelector('#ck-order-summary');
      const toggle = summary.querySelector('.ck-recap-toggle');
      const count = summary.querySelector('.ck-recap-count');
      const aside = dom.orderBody.querySelector('.ck-checkout-aside');

      expect(count.textContent).toBe('(2 articles)');
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(summary.classList.contains('is-expanded')).toBe(false);
      toggle.click();
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      expect(summary.classList.contains('is-expanded')).toBe(true);

      const checkboxes = summary.querySelectorAll('.ck-recap-item-select');
      expect(checkboxes).toHaveLength(2);
      checkboxes[1].checked = false;
      checkboxes[1].dispatchEvent(new Event('change', { bubbles: true }));
      expect(count.textContent).toBe('(1 article)');
      expect(aside.querySelector('.ck-mobile-relay-heading strong').textContent).toBe('Point de retrait');
      expect(aside.querySelector('#ck-relais-section')).not.toBeNull();
      expect(aside.querySelector('#ck-pay-grid')).not.toBeNull();
      expect(dom.orderBody.querySelector('.ck-recap-subtotal-caption small').textContent)
        .toContain('Livraison incluse');
    });
  });

  describe('checkout premium — projection sans modification métier', () => {
    it('montre un sous-total indicatif et des variantes lisibles', async () => {
      state.cart = [{
        product: { id: 1, name: 'Chemise', price_kmf: 8990, image_url: 'https://res.cloudinary.com/demo/chemise.jpg' },
        qty: 2,
        variant_combo: { cj_color: 'Red', cj_size: '3XL' },
      }];
      renderCheckout();
      expect(document.getElementById('ck-recap-subtotal-value').textContent).toContain('17980');
      const variant = dom.orderBody.querySelector('.ck-recap-item-variant').textContent;
      expect(variant).toContain('Couleur : Rouge');
      const photo = dom.orderBody.querySelector('img.ck-recap-item-img');
      photo.dispatchEvent(new Event('error'));
      expect(photo.hasAttribute('src')).toBe(false);
      expect(photo.classList.contains('ck-recap-item-img--empty')).toBe(true);
      expect(variant).toContain('Taille : 3XL');
      expect(variant).not.toContain('cj_');
    });
  });

  describe('renderCheckout — structure de base et identité', () => {
    beforeEach(() => {
      state.orderData = {};
      apiGet.mockImplementation(() => Promise.resolve({}));
      getCurrentIdentity.mockReturnValue(null);
      restoreIdentity.mockResolvedValue(null);
    });

    it('construit « ← Retour » : ferme le checkout unifié puis rouvre le panier', async () => {
      state.cart = [{
        product: { id: 1, name: 'Produit test', price_kmf: 3000 },
        qty: 1,
      }];

      renderCheckout();
      dom.orderModal.classList.add('open');

      const backBtn =
        dom.orderTitle.querySelector('.ck-modal-back-btn--header');

      expect(backBtn).not.toBeNull();
      expect(backBtn.textContent).toContain('Retour');

      backBtn.click();

      expect(dom.orderModal.classList.contains('open')).toBe(false);

      await tick(170);

      expect(openCart).toHaveBeenCalled();
    });

    it('identité déjà connue → ligne repliée placée après le récap, sans restoreIdentity', async () => {
      state.cart = [{
        product: { id: 1, name: 'Produit test', price_kmf: 3000 },
        qty: 1,
      }];

      getCurrentIdentity.mockReturnValue({
        full_name: 'Amina',
        phone: '+269123456',
      });

      renderCheckout();
      await flush();

      expect(renderStepHeader).toHaveBeenCalledWith(
        expect.objectContaining({
          state: 'done',
          label: 'Amina',
          sublabel: expect.stringContaining('+269123456'),
          onChange: expect.any(Function),
        })
      );

      const summary = dom.orderBody.querySelector('#ck-order-summary');
      const identity = dom.orderBody.querySelector('#ck-identity-recap');

      expect(summary).not.toBeNull();
      expect(identity).not.toBeNull();
      const layout = dom.orderBody.querySelector('.ck-checkout-layout');
      const primary = layout?.querySelector('.ck-checkout-primary');
      const aside = layout?.querySelector('.ck-checkout-aside');

      expect(layout).not.toBeNull();
      expect(primary?.contains(summary)).toBe(true);
      expect(aside?.contains(identity)).toBe(true);

      // Mobile : primary/aside sont display:contents, donc cet ordre
      // structurel conserve visuellement récapitulatif → identité.
      const heading = aside.querySelector('.ck-checkout-heading');

      expect(layout.firstElementChild).toBe(primary);
      expect(primary.nextElementSibling).toBe(aside);

      expect(heading).not.toBeNull();
      expect(heading.textContent).toBe('Finaliser ma commande');

      // Nouvelle hiérarchie volontaire :
      // titre transactionnel → identité → retrait → paiement.
      expect(aside.firstElementChild).toBe(heading);
      expect(heading.nextElementSibling).toBe(identity);

      expect(restoreIdentity).not.toHaveBeenCalled();
    });

    it('pas d\'identité connue, restauration silencieuse négative → invitation "Première commande"', async () => {
      restoreIdentity.mockResolvedValue(null);

      renderCheckout();
      await flush();

      expect(dom.orderBody.querySelector('#ck-guest-hint')).not.toBeNull();
      expect(dom.orderBody.querySelector('#ck-identity-recap')).toBeNull();
    });
 
    it('P0 — visiteur sans devis : identification accessible avant le total serveur, puis confirmation possible', async () => {
      state.user = null;
      state.cart = [{ product: { id: 1, name: 'Chemise', price_kmf: 8990 }, qty: 1 }];
      state.orderData.selectedRelaisId = 1;
      apiGet.mockImplementation(path => path === '/api/relais'
        ? Promise.resolve([{ id: 1, name: 'Relais Moroni', island: 'Grande Comore' }])
        : Promise.resolve(paymentAvailabilityForTest(path)));
      const verified = { full_name: 'Amina', phone: '+269123456' };
      apiPost.mockImplementation(path => {
        if (path !== '/api/orders/preview') return Promise.resolve({});
        if (!state.user) return Promise.reject(Object.assign(new Error('Vérification du numéro requise pour commander'), { code: 'identity_required' }));
        return Promise.resolve({ items_total_kmf: 8990, transport_price_kmf: 0, discount_kmf: 0, total_kmf: 8990 });
      });
      requireIdentity.mockResolvedValue(verified);

      renderCheckout();
      await flush();
      const confirm = document.getElementById('btn-confirm-order');
      const login = dom.orderBody.querySelector('#ck-guest-hint .k-ck-guest-login');
      expect(confirm.disabled).toBe(true);
      expect(login).not.toBeNull();
      login.click();
      await flush();

      expect(requireIdentity).toHaveBeenCalledWith(expect.objectContaining({ title: 'Sécuriser votre commande' }));
      expect(state.user).toEqual(verified);
      expect(dom.orderBody.querySelector('#ck-guest-hint')).toBeNull();
      expect(dom.orderBody.querySelector('#ck-identity-recap')).not.toBeNull();
      expect(confirm.disabled).toBe(false);
      expect(apiPost).toHaveBeenCalledWith('/api/orders/preview', expect.objectContaining({ relais_id: '1' }), expect.any(Object));
    });

    it('P0 — annulation de l’identification : la commande reste impossible et le panier intact', async () => {
      state.user = null;
      state.cart = [{ product: { id: 1, name: 'Chemise', price_kmf: 8990 }, qty: 1 }];
      requireIdentity.mockResolvedValue(null);
      renderCheckout();
      await flush();
      const login = dom.orderBody.querySelector('#ck-guest-hint .k-ck-guest-login');
      login.click();
      await flush();
      expect(login.disabled).toBe(false);
      expect(document.getElementById('btn-confirm-order').disabled).toBe(true);
      expect(state.cart).toHaveLength(1);
    });

    it('pas d\'identité connue, restauration silencieuse positive → carte récap insérée après coup', async () => {
      restoreIdentity.mockResolvedValue({ full_name: 'Fatima', phone: '+269987654' });

      renderCheckout();
      await flush();

      expect(renderStepHeader).toHaveBeenCalledWith(expect.objectContaining({
        state: 'done', label: 'Fatima', sublabel: expect.stringContaining('+269987654'),
      }));
      expect(state.user).toEqual({ full_name: 'Fatima', phone: '+269987654' });
      expect(dom.orderBody.querySelector('#ck-guest-hint')).toBeNull();
    });

    it('affiche le bloc statique « Retrait sécurisé » (pas de toggle, pas de champ bénéficiaire)', async () => {
      getCurrentIdentity.mockReturnValue({ full_name: 'Amina', phone: '+269123456' });
      renderCheckout();
      await flush();

      const notice = dom.orderBody.querySelector('.ck-secure-pickup-notice');
      expect(notice).not.toBeNull();
      expect(notice.textContent).toContain('Retrait sécurisé');
      expect(notice.textContent).toContain('WhatsApp vérifié');
      expect(dom.orderBody.querySelector('.ck-recip-seg')).toBeNull();
      expect(dom.orderBody.querySelector('.ck-recip-fields')).toBeNull();
      expect(dom.orderBody.querySelector('#of-beneficiary-name')).toBeNull();
      expect(dom.orderBody.querySelector('#of-beneficiary-phone')).toBeNull();

      // La carte identité est désormais une ligne repliée (accordéon) : plus de
      // bascule Moi/Quelqu'un d'autre à masquer, un seul point de tap "Changer".
      const idCard = dom.orderBody.querySelector('#ck-identity-recap');
      expect(idCard).not.toBeNull();
      expect(idCard.className).toContain('ck-step-header--done');
    });
    it('liste reçue : propose buyer par défaut ou organizer, sans numéro libre', async () => {
      state.checkoutDisplayContext = {
        origin: 'SHARED_LIST',
        sharedCartId: 'cart-1',
        isCreator: false,
        creatorFirstName: 'Samsam',
        title: 'Achat pour la liste de Samsam',
      };

      state.orderData = {
        payment_mode: 'cash_relais',
        checkoutSelection: {
          source: 'shared-list',
          sourceId: 'cart-1',
          items: [{
            product: { id: 'p-test', name: 'Produit liste', price_kmf: 5000 },
            qty: 1,
            shared_cart_item_id: 'sci-received',
          }],
          total: 5000,
        },
      };

      renderCheckout();
      await flush();

      const block = dom.orderBody.querySelector('.ck-recipient-section');
      expect(block).not.toBeNull();
      expect(block.textContent).toContain('Me l’envoyer');
      expect(block.textContent).toContain('L’envoyer à Samsam');
      expect(block.querySelector('input[value="buyer"]').checked).toBe(true);
      expect(block.querySelector('input[value="organizer"]').checked).toBe(false);
      expect(block.querySelector('input[type="tel"]')).toBeNull();
    });

    it('Ma liste : masque le choix redondant du destinataire du code', async () => {
      state.checkoutDisplayContext = {
        origin: 'SHARED_LIST',
        sharedCartId: 'cart-1',
        isCreator: true,
        creatorFirstName: 'Amina',
        title: 'Achat pour Ma liste',
      };

      state.orderData = {
        payment_mode: 'cash_relais',
        checkoutSelection: {
          source: 'shared-list',
          sourceId: 'cart-1',
          items: [{
            product: { id: 'p-test', name: 'Produit liste', price_kmf: 5000 },
            qty: 1,
            shared_cart_item_id: 'sci-creator',
          }],
          total: 5000,
        },
      };

      renderCheckout();
      await flush();

      expect(dom.orderBody.querySelector('.ck-recipient-section')).toBeNull();
    });
  });

  describe('renderCheckout — point relais', () => {
    beforeEach(() => {
      state.orderData = {};
      getCurrentIdentity.mockReturnValue(null);
      restoreIdentity.mockResolvedValue(null);
    });

    it('un seul relais : il est retenu et localisable', async () => {
      apiGet.mockImplementation((path) => {
        if (path === '/api/relais') {
          return Promise.resolve([
            { id: 1, name: 'Relais Anjouan', address: 'Mutsamudu' },
          ]);
        }
        return Promise.resolve({});
      });

      renderCheckout();
      await flush();

      let summary = dom.orderBody.querySelector('#ck-relais-summary');
      expect(summary).not.toBeNull();
      expect(summary.textContent).toContain('Relais Anjouan');
      expect(state.orderData.selectedIsland).toBe('Ndzouani');
      const mapLink = summary.querySelector('.ck-relais-map-link');
      expect(mapLink).not.toBeNull();
      expect(mapLink.textContent).toBe('📍 Localiser ce relais');
      expect(mapLink.href).toContain('query=Relais%20Anjouan%2C%20Mutsamudu');
      expect(mapLink.target).toBe('_blank');
      expect(mapLink.rel).toBe('noopener');

      mapLink.addEventListener('click', event => event.preventDefault(), { once: true });
      mapLink.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      expect(document.querySelector('.ck-relais-overlay')).toBeNull();
    });

    it('plusieurs relais : aucun n’est présumé, le client choisit', async () => {
      apiGet.mockImplementation((path) => Promise.resolve(path === '/api/relais'
        ? [{ id: 1, name: 'Relais Anjouan', address: 'Mutsamudu' }, { id: 2, name: 'Relais Moroni', address: 'Moroni' }] : {}));

      renderCheckout();
      await flush();

      const summary = dom.orderBody.querySelector('#ck-relais-summary');
      expect(summary.textContent).toContain('Choisissez votre point de retrait');
      expect(summary.textContent).toContain('2 points possibles');
      expect(state.orderData.selectedRelaisId).toBeNull();
      expect(dom.orderBody.querySelector('.ck-relais-map-link')).toBeNull();
    });

    it('aucun relais renvoyé par l\'API → message "Aucun relais disponible"', async () => {
      apiGet.mockImplementation((path) => (path === '/api/relais' ? Promise.resolve([]) : Promise.resolve({})));

      renderCheckout();
      await flush();

      expect(dom.orderBody.querySelector('.ck-relais-empty')).not.toBeNull();
    });

    it('erreur réseau au chargement des relais → message d\'erreur', async () => {
      apiGet.mockImplementation((path) =>
        path === '/api/relais' ? Promise.reject(new Error('network down')) : Promise.resolve({})
      );

      renderCheckout();
      await flush();

      expect(dom.orderBody.querySelector('.ck-relais-error')).not.toBeNull();
    });

    it('clic "Changer" → ouvre le picker, sélection d\'une autre île met à jour le relais retenu', async () => {
      apiGet.mockImplementation((path) => {
        if (path === '/api/relais') {
          return Promise.resolve([
            { id: 1, name: 'Relais Anjouan', address: 'Mutsamudu' },
            { id: 2, name: 'Relais Moroni', address: 'Moroni' },
          ]);
        }
        return Promise.resolve({});
      });

      renderCheckout();
      await flush();

      dom.orderBody.querySelector('#ck-relais-summary').click();
      let overlay = document.querySelector('.ck-relais-overlay');
      expect(overlay).not.toBeNull();
      expect(dom.orderModal.querySelector('.k-order-modal').inert).toBe(true);

      const pickerButtons = Array.from(overlay.querySelectorAll('button:not([disabled])'));
      pickerButtons.at(-1).focus();
      pickerButtons.at(-1).dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      expect(document.activeElement).toBe(pickerButtons[0]);

      let ileBtn = Array.from(overlay.querySelectorAll('.ck-relais-iles button'))
        .find((b) => b.dataset.ile === 'Ngazidja');
      ileBtn.click();

      overlay.querySelector('.ck-relais-sheet-cta').click();
      await flush();

      expect(state.orderData.selectedRelaisName).toBe('Relais Moroni');
      expect(dom.orderBody.querySelector('#ck-relais-summary').textContent).toContain('Relais Moroni');
      expect(dom.orderBody.querySelector('.ck-relais-map-link').href)
        .toContain('query=Relais%20Moroni%2C%20Moroni');
      expect(dom.orderModal.querySelector('.k-order-modal').inert).toBe(false);
    });

    it('deux relais dans la même ville : les deux sont proposés, rien n\'est présumé', async () => {
      apiGet.mockImplementation((path) => Promise.resolve(path === '/api/relais' ? [
        { id: 1, name: 'Relais Centre', zone: 'Yaoundé', address: 'Centre' },
        { id: 2, name: 'Relais Bastos', zone: 'Yaoundé', address: 'Bastos' },
        { id: 3, name: 'Relais Akwa', zone: 'Douala', address: 'Akwa' },
      ] : {}));
      renderCheckout();
      await flush();
      const summary = dom.orderBody.querySelector('#ck-relais-summary');
      expect(summary.textContent).toContain('3 points possibles');
      expect(state.orderData.selectedRelaisId).toBeNull();
      summary.click();
      const overlay = document.querySelector('.ck-relais-overlay');
      [...overlay.querySelectorAll('.ck-relais-iles button')].find((b) => b.dataset.ile === 'Yaoundé').click();
      expect(overlay.querySelectorAll('.ck-relais-option')).toHaveLength(2);
      expect(overlay.querySelector('.ck-relais-sheet-cta').disabled).toBe(true);
      overlay.querySelector('[data-relais="2"]').click();
      expect(overlay.querySelector('[data-relais="2"]').getAttribute('aria-pressed')).toBe('true');
      overlay.querySelector('.ck-relais-sheet-cta').click();
      await flush();
      expect(state.orderData.selectedRelaisId).toBe(2);
      expect(dom.orderBody.querySelector('#ck-relais-summary').textContent).toContain('Relais Bastos');
    });
  });

  describe('renderCheckout — paiement (chips) et wallet', () => {
    beforeEach(() => {
      state.orderData = {};
      getCurrentIdentity.mockReturnValue(null);
      restoreIdentity.mockResolvedValue(null);
      apiGet.mockImplementation(() => Promise.resolve({}));
    });

    it('cash présélectionné mais non autorisé avant réponse serveur', async () => {
      renderCheckout();
      await flush();

      let cashRadio = dom.orderBody.querySelector('input[value="cash_relais"]');
      expect(cashRadio.checked).toBe(true);
      expect(cashRadio.disabled).toBe(true);
      expect(dom.orderBody.querySelector('input[value="stripe_eur"]').disabled).toBe(true);
      expect(dom.orderBody.querySelector('input[value="paypal_eur"]').disabled).toBe(true);
    });

    it('bascule sur Stripe → révèle le bloc carte, affiche "Paiement carte indisponible" (Stripe non chargé en test)', async () => {
      renderCheckout();
      await flush();

      // Empêche ensureStripe() de charger le vrai script externe js.stripe.com
      // (onload/onerror jamais déclenché sous jsdom → promesse qui ne se
      // résout jamais). Même pattern que le test submitOrder — chemin Stripe.
      let originalStripe = window.Stripe;
      window.Stripe = function StripeStub() { return {}; };

      state.orderData.mobileMoneyAvailability = authorizedPaymentProjection();
      let stripeRadio = dom.orderBody.querySelector('input[value="stripe_eur"]');
      stripeRadio.checked = true;
      stripeRadio.dispatchEvent(new Event('change', { bubbles: true }));
      await flush();

      window.Stripe = originalStripe;

      let wrap = document.getElementById('stripe-card-wrap');
      expect(wrap.classList.contains('is-visible')).toBe(true);
      expect(document.getElementById('stripe-card-error').textContent).toContain('Paiement carte indisponible');
      expect(document.getElementById('stripe-card-error').textContent).toContain('Choisissez PayPal');
      expect(document.getElementById('stripe-card-status').getAttribute('role')).toBe('status');
      expect(document.getElementById('stripe-card-status').classList.contains('is-hidden')).toBe(true);
    });

    it('bascule sur PayPal → révèle le bloc PayPal, câble le bouton officiel, masque "Confirmer"', async () => {
      renderCheckout();
      await flush();

      state.orderData.mobileMoneyAvailability = authorizedPaymentProjection();
      let paypalRadio = dom.orderBody.querySelector('input[value="paypal_eur"]');
      paypalRadio.checked = true;
      paypalRadio.dispatchEvent(new Event('change', { bubbles: true }));
      await flush();

      expect(document.getElementById('paypal-wrap').classList.contains('is-visible')).toBe(true);
      expect(document.getElementById('paypal-button-container').getAttribute('aria-live')).toBe('polite');
      expect(renderPayPalButton).toHaveBeenCalledWith('paypal-button-container', expect.objectContaining({
        validateBeforeClick: expect.any(Function),
        prepareKomerceOrder: expect.any(Function),
        onSuccess: expect.any(Function),
        onError: expect.any(Function),
      }));
      expect(document.getElementById('btn-confirm-order').style.display).toBe('none');
    });

    it('PayPal n’est révélé que par la projection du relais, jamais par un booléen global', async () => {
      apiGet.mockImplementation(path=>Promise.resolve(path==='/api/relais'?[{id:7,name:'Relais Moroni',island:'Grande Comore'}]:paymentAvailabilityForTest(path)));
      renderCheckout();
      await flush();
      expect(document.getElementById('ck-chip-paypal').style.display).toBe('');
      expect(document.querySelector('input[value="paypal_eur"]').disabled).toBe(false);
      expect(isPayPalEnabled).not.toHaveBeenCalled();
      expect(ensurePayPalSDK).not.toHaveBeenCalled();
    });

    it('checkWalletBalance : solde 0 → section masquée, pas de crédit proposé (règle §3, simplification checkout final)', async () => {
      // Règle §3 (mock_checkout_final_simplifie.html) : à crédit nul, on ne
      // propose PAS l'utilisation du crédit — la section reste masquée.
      // Remplace l'ancien test "R3, non-régression" (fix 2026-07-11) qui
      // exigeait l'inverse (section toujours visible, y compris à 0) pour
      // sortir d'un état "Chargement…" bloqué. Le nouvel objectif — ne
      // jamais rester bloqué sur "Chargement…" — est conservé (assertion
      // ci-dessous sur balText), simplement sans rendre la section visible
      // quand il n'y a explicitement rien à proposer.
      global.fetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ balance_kmf: 0 }) });
      renderCheckout();
      await flush();

      const section = document.getElementById('wallet-section');
      const balText = document.getElementById('wallet-balance-text');
      expect(section.classList.contains('is-visible')).toBe(false);
      expect(balText.textContent).not.toContain('Chargement');
      expect(balText.textContent).not.toContain('NaN');
      expect(balText.textContent).not.toContain('undefined');
    });

    it('checkWalletBalance : solde positif → affiche le montant et rend la section visible', async () => {
      global.fetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ balance_kmf: 1500 }) });
      renderCheckout();
      await flush();

      const section = document.getElementById('wallet-section');
      const balText = document.getElementById('wallet-balance-text');
      expect(section.classList.contains('is-visible')).toBe(true);
      expect(balText.textContent).toContain('1500');
    });

    it('checkWalletBalance : échec réseau → sort de "Chargement…" sans crasher', async () => {
      global.fetch.mockRejectedValueOnce(new Error('network down'));
      renderCheckout();
      await flush();

      const balText = document.getElementById('wallet-balance-text');
      expect(balText.textContent).not.toContain('Chargement');
    });

    it('case "utiliser mon crédit" → délègue à updateWalletDisplay (câblage confirmé par effet)', async () => {
      global.fetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ balance_kmf: 1000 }) });
      renderCheckout();
      await flush();

      let cb = document.getElementById('cb-use-wallet');
      cb.checked = true;
      cb.dispatchEvent(new Event('change', { bubbles: true }));

      expect(state.orderData.use_wallet).toBe(true);
      expect(document.getElementById('wallet-deduction').classList.contains('is-visible')).toBe(true);
    });

    it('clic sur "Confirmer" → délègue à submitOrder (requireIdentity sollicité)', async () => {
      state.cart = [{ product: { id: 1 }, qty: 1 }];
      state.orderData.selectedRelaisId = 1;
      // FIX 2026-07-10 : le bouton n'est activable que si relayStatus === 'ready'
      // → on fait résoudre /api/relais pour passer par la vraie state machine.
      apiGet.mockImplementation((path) => {
        if (path === '/api/relais') return Promise.resolve([{ id: 1, name: 'Relais Moroni', island: 'Grande Comore' }]);
        return Promise.resolve(paymentAvailabilityForTest(path));
      });
      requireIdentity.mockResolvedValue(null); // on ne pousse pas jusqu'à l'appel API ici
      // Le bouton exige le devis serveur (total livraison comprise) : POST /api/orders/preview.
      apiPost.mockResolvedValue({ items_total_kmf: 0, transport_price_kmf: 26, discount_kmf: 0, total_kmf: 26 });
      renderCheckout();
      await flush();

      const btn = document.getElementById('btn-confirm-order');
      expect(btn.disabled).toBe(false); // relais ready + sélectionné + devis serveur reçu
      expect(apiPost).toHaveBeenCalledWith('/api/orders/preview', expect.objectContaining({ relais_id: '1' }), expect.any(Object));
      btn.click();
      await flush();

      expect(requireIdentity).toHaveBeenCalled();
    });

    describe('règle §8 — CTA "Confirmer la commande · X KMF" (jamais "Payer", jamais "(net wallet)")', () => {
      it('mode cash, sans wallet → CTA uniforme avec le total', async () => {
        setCheckoutTotal(2000);
        renderCheckout();
        await flush();

        const lastCall = setCheckoutConfirmButton.mock.calls.at(-1);
        expect(lastCall[1]).toBe('✓ Confirmer la commande · 2000 KMF');
        expect(lastCall[1]).not.toMatch(/Payer|net wallet/);
      });

      it('mode Stripe sélectionné → même gabarit de CTA (jamais "💳 Payer")', async () => {
        setCheckoutTotal(2000);
        renderCheckout();
        await flush();

        const stripeRadio = dom.orderBody.querySelector('input[value="stripe_eur"]');
        stripeRadio.checked = true;
        stripeRadio.dispatchEvent(new Event('change', { bubbles: true }));
        await flush();

        const lastCall = setCheckoutConfirmButton.mock.calls.at(-1);
        expect(lastCall[1]).toBe('✓ Confirmer la commande · 2000 KMF');
        expect(lastCall[1]).not.toMatch(/Payer/);
      });

      it('wallet coché, couverture partielle → CTA porte le montant NET (après déduction), toujours le même gabarit', async () => {
        global.fetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ balance_kmf: 800 }) });
        setCheckoutTotal(2000);
        renderCheckout();
        await flush();

        const cb = document.getElementById('cb-use-wallet');
        cb.checked = true;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
        await flush();

        const lastCall = setCheckoutConfirmButton.mock.calls.at(-1);
        expect(lastCall[1]).toBe('✓ Confirmer la commande · 1200 KMF');
      });
    });

    describe('règle §3 — ordre wallet avant paiement + masquage total quand le crédit couvre tout', () => {
      it('le bloc wallet précède le bloc paiement dans le DOM (parité visuelle avec le mock)', async () => {
        renderCheckout();
        await flush();

        const walletSection = document.getElementById('wallet-section');
        const paymentSection = document.querySelector('.ck-payment-section');
        expect(walletSection).toBeTruthy();
        expect(paymentSection).toBeTruthy();
        // DOCUMENT_POSITION_FOLLOWING (4) : paymentSection vient après walletSection.
        expect(walletSection.compareDocumentPosition(paymentSection) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      });

      it('wallet coché + solde couvrant tout le total → masque le choix du moyen de paiement, affiche le message de couverture', async () => {
        global.fetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ balance_kmf: 5000 }) });
        setCheckoutTotal(2000);
        renderCheckout();
        await flush();

        const cb = document.getElementById('cb-use-wallet');
        cb.checked = true;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
        await flush();

        expect(document.getElementById('ck-payment-summary').classList.contains('ck-force-hidden')).toBe(true);
        expect(document.getElementById('ck-pay-grid').classList.contains('ck-force-hidden')).toBe(true);
        expect(document.getElementById('ck-wallet-full-cover-msg').classList.contains('is-visible')).toBe(true);
        expect(document.getElementById('ck-wallet-full-cover-msg').textContent).toContain('couvre toute la commande');
      });

      it('wallet décoché après avoir tout couvert → réaffiche le choix du moyen de paiement', async () => {
        global.fetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ balance_kmf: 5000 }) });
        setCheckoutTotal(2000);
        renderCheckout();
        await flush();

        const cb = document.getElementById('cb-use-wallet');
        cb.checked = true;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
        await flush();
        cb.checked = false;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
        await flush();

        expect(document.getElementById('ck-payment-summary').classList.contains('ck-force-hidden')).toBe(false);
        expect(document.getElementById('ck-pay-grid').classList.contains('ck-force-hidden')).toBe(false);
        expect(document.getElementById('ck-wallet-full-cover-msg').classList.contains('is-visible')).toBe(false);
      });

      it('od.payment_mode n\'est jamais modifié par le masquage — décoration pure (invariant commande/paiement préservé)', async () => {
        global.fetch.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ balance_kmf: 5000 }) });
        setCheckoutTotal(2000);
        renderCheckout();
        await flush();

        const cb = document.getElementById('cb-use-wallet');
        cb.checked = true;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
        await flush();

        expect(state.orderData.payment_mode).toBe('cash_relais');
      });
    });
  });

  describe('renderCheckout — PayPal (callbacks _validateCheckoutForm / _createKomerceOrderForPayPal / _onPayPalSuccess)', () => {
    // Ces 3 fonctions sont privées à b-checkout.js (non exportées) : on les
    // exerce via les callbacks passés à renderPayPalButton, capturés par le
    // mock jest.fn() (Migration 079 — cœur argent du chemin PayPal).
    async function activatePaypalAndGetCallbacks() {
      renderCheckout();
      await flush();
      state.orderData.mobileMoneyAvailability = authorizedPaymentProjection();
      let paypalRadio = dom.orderBody.querySelector('input[value="paypal_eur"]');
      paypalRadio.checked = true;
      paypalRadio.dispatchEvent(new Event('change', { bubbles: true }));
      await flush();
      return renderPayPalButton.mock.calls[0][1];
    }

    beforeEach(() => {
      state.orderData = {};
      state.pendingPaypalOrderRef = null;
      state.lastApiResult = null;
      state.shareToken = null;
      getCurrentIdentity.mockReturnValue(null);
      restoreIdentity.mockResolvedValue(null);
      apiGet.mockImplementation(() => Promise.resolve({}));
    });

    it("validateBeforeClick : pas d'identité (téléphone) → toast erreur, false", async () => {
      getCurrentIdentity.mockReturnValue(null);
      const { validateBeforeClick } = await activatePaypalAndGetCallbacks();

      const ok = await validateBeforeClick();

      expect(ok).toBe(false);
      expect(showToast).toHaveBeenCalledWith(expect.stringContaining('téléphone'), 'error');
    });

    it('validateBeforeClick : identité ok mais aucun relais sélectionné → toast erreur, false', async () => {
      getCurrentIdentity.mockReturnValue({ full_name: 'Amina', phone: '+269123456' });
      state.orderData.selectedRelaisId = null;
      const { validateBeforeClick } = await activatePaypalAndGetCallbacks();

      const ok = await validateBeforeClick();

      expect(ok).toBe(false);
      expect(showToast).toHaveBeenCalledWith(expect.stringContaining('relais'), 'error');
    });

    it('validateBeforeClick : identité + relais ok → true, aucun toast (Lot 3 : plus de validation bénéficiaire)', async () => {
      getCurrentIdentity.mockReturnValue({ full_name: 'Amina', phone: '+269123456' });
      state.orderData.selectedRelaisId = 1;
      state.cart = [{
        product: { id: 'paypal-valid', name: 'Produit PayPal', price_kmf: 1000 },
        qty: 1,
      }];
      const { validateBeforeClick } = await activatePaypalAndGetCallbacks();

      const ok = await validateBeforeClick();

      expect(ok).toBe(true);
      expect(showToast).not.toHaveBeenCalled();
    });

    it("prepareKomerceOrder : crée la commande Komerce (payment_mode=paypal_eur) sans identité de retrait alternative, mémorise la référence pending", async () => {
      getCurrentIdentity.mockReturnValue({ full_name: 'Amina', phone: '+269123456' });
      state.orderData.selectedRelaisId = 7;
      state.orderData.use_wallet = true;
      state.cart = [{ product: { id: 42 }, qty: 2 }];
      apiPost.mockResolvedValueOnce({ order: { reference: 'CMD-PP-001', id: 99 } });
      const { prepareKomerceOrder } = await activatePaypalAndGetCallbacks();

      setConfirmedCheckoutQuote();
      const result = await prepareKomerceOrder();

      expect(apiPost).toHaveBeenCalledWith('/api/orders', expect.objectContaining({
        items: [{ product_id: '42', quantity: 2, confection_type: 'aucun', variant_combo: null, requested_transport_rail: null }],
        relais_id: 7,
        payment_mode: 'paypal_eur',
        use_wallet: true,
        tracking_phone: '+269123456',
      }), expect.objectContaining({ idempotencyKey: 'idem-key-1' }));
      const [, sentPayload] = apiPost.mock.calls[0];
      expect(sentPayload).not.toHaveProperty('recipient_name');
      expect(sentPayload).not.toHaveProperty('recipient_phone');
      expect(result).toEqual({ order_reference: 'CMD-PP-001', order_id: 99 });
      expect(state.pendingPaypalOrderRef).toBe('CMD-PP-001');
      expect(state.lastApiResult).toEqual({ order: { reference: 'CMD-PP-001', id: 99 } });
    });

    it('prepareKomerceOrder : idempotence — une ref pending existante est réutilisée sans nouvel appel API', async () => {
      state.cart = [];
      const { prepareKomerceOrder } = await activatePaypalAndGetCallbacks();
      // La référence ne peut être réutilisée que dans la MÊME intention PayPal.
      // Un véritable changement de moyen de paiement l'invalide volontairement.
      state.pendingPaypalOrderRef = 'CMD-PP-EXISTING';

      const result = await prepareKomerceOrder();

      expect(result).toEqual({ order_reference: 'CMD-PP-EXISTING' });
      expect(apiPost).not.toHaveBeenCalled();
    });

    it('onSuccess : vide le panier, réinitialise la ref pending, affiche la confirmation', async () => {
      state.pendingPaypalOrderRef = 'CMD-PP-002';
      state.lastApiResult = { order: { reference: 'CMD-PP-002', total_kmf: 15000 } };
      const { onSuccess } = await activatePaypalAndGetCallbacks();

      onSuccess({ id: 'CAPTURE-1' });

      expect(clearCart).toHaveBeenCalled();
      expect(state.pendingPaypalOrderRef).toBeNull();
      expect(buildOrderSuccessDOM).toHaveBeenCalledWith(
        dom.orderBody,
        { reference: 'CMD-PP-002', total_kmf: 15000 }
      );
    });
  });

  describe('renderCheckout — suggestions sur checkout de liste partagée (22-08-2026)', () => {
    beforeEach(() => {
      state.orderData = {
        payment_mode: 'cash_relais',
        checkoutSelection: {
          source: 'shared-list',
          sourceId: 'cart-1',
          items: [{
            product: { id: 'p-test', name: 'Produit liste', price_kmf: 5000 },
            qty: 1,
            shared_cart_item_id: 'sci-received',
          }],
          total: 5000,
        },
      };
      state.checkoutDisplayContext = {
        origin: 'SHARED_LIST',
        sharedCartId: 'cart-1',
        isCreator: true,
        title: 'Ma liste',
      };
      getCurrentIdentity.mockReturnValue(null);
      restoreIdentity.mockResolvedValue(null);
    });

    it('appelle /api/boutique/suggestions avec les product_id de la liste, jamais l’historique perso', async () => {
      apiGet.mockImplementation((url) =>
        url.startsWith('/api/boutique/suggestions')
          ? Promise.resolve({ count: 0, suggestions: [] })
          : Promise.resolve({})
      );

      renderCheckout();
      await flush();

      const suggestionCall = apiGet.mock.calls.find(
        (call) => call[0].startsWith('/api/boutique/suggestions')
      );
      expect(suggestionCall).toBeDefined();
      expect(suggestionCall[0]).toContain('cart_product_ids=p-test');
    });

    it('rend le rail avec un titre honnête, jamais "Récemment consultés" (liste partagée = pas d’historique perso pertinent)', async () => {
      apiGet.mockImplementation((url) =>
        url.startsWith('/api/boutique/suggestions')
          ? Promise.resolve({
              count: 1,
              suggestions: [{
                product_id: 'p-sug', name: 'Suggestion', price_kmf: 8000,
                image_url: null, category: 'Mode', subcategory: null,
                reason_code: 'cart_complement', reason_label: 'Complète votre panier',
              }],
            })
          : Promise.resolve({})
      );

      renderCheckout();
      await flush();

      const call = renderCheckoutRecentProducts.mock.calls.find(
        (c) => c[2]?.title === 'Vous pourriez aussi aimer'
      );
      expect(call).toBeDefined();
      expect(call[2].subtitle).toMatch(/panier personnel/);
      expect(call[1][0].product.id).toBe('p-sug');
      expect(call[1][0].variantLabel).toBe('Complète votre panier');
      // Transverse (22-08-2026, suite) : conteneur = dom.orderBody, PAS
      // .ck-checkout-primary — .ck-checkout-layout est une grille CSS 2
      // colonnes en desktop, un rail imbriqué dans la colonne gauche reste
      // coincé à sa largeur.
      expect(call[0]).toBe(dom.orderBody);
      expect(call[2].sectionClass).toContain('ck-checkout-suggestions--transverse');
    });

    it('ajout depuis une suggestion : va dans le panier personnel, ne modifie JAMAIS le récap de la liste figée', async () => {
      apiGet.mockImplementation((url) =>
        url.startsWith('/api/boutique/suggestions')
          ? Promise.resolve({
              count: 1,
              suggestions: [{
                product_id: 'p-sug', name: 'Suggestion', price_kmf: 8000,
                image_url: null, category: 'Mode', subcategory: null,
                reason_code: 'cart_complement', reason_label: 'Complète votre panier',
              }],
            })
          : Promise.resolve({})
      );

      renderCheckout();
      await flush();

      const call = renderCheckoutRecentProducts.mock.calls.find(
        (c) => c[2]?.title === 'Vous pourriez aussi aimer'
      );
      const [entry] = call[1];
      const itemsBefore = state.orderData.checkoutSelection.items.length;

      call[2].onAdd(entry);

      expect(addToCart).toHaveBeenCalledWith(entry.product, 1, null, undefined);
      expect(state.orderData.checkoutSelection.items).toHaveLength(itemsBefore); // récap figé inchangé
      expect(showToast).toHaveBeenCalledWith('✓ Ajouté à votre panier personnel', 'success');
    });

    it('échec réseau : silencieux, ne casse jamais le rendu du checkout', async () => {
      apiGet.mockImplementation((url) =>
        url.startsWith('/api/boutique/suggestions')
          ? Promise.reject(new Error('network down'))
          : Promise.resolve({})
      );

      expect(() => renderCheckout()).not.toThrow();
      await flush();

      const summary = dom.orderBody.querySelector('#ck-order-summary');
      expect(summary).not.toBeNull(); // le reste du checkout s'est bien rendu
    });

    it('panier personnel (pas liste partagée) : jamais d’appel à /api/boutique/suggestions', async () => {
      state.orderData.checkoutSelection.source = 'personal-cart';
      apiGet.mockImplementation(() => Promise.resolve({}));

      renderCheckout();
      await flush();

      const suggestionCall = apiGet.mock.calls.find(
        (call) => call[0].startsWith('/api/boutique/suggestions')
      );
      expect(suggestionCall).toBeUndefined();
    });
  });
});

describe('récap checkout : produit manuel sans snapshot (#3900 R5)', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../../js/b-checkout.js'), 'utf8');
  test('nom et image retombent sur la ligne panier', () => {
    expect(src).toContain("name: rawProduct.name || it.name || it.product_name || ''");
    expect(src).toContain("image_url: rawProduct.image_url || rawProduct.image || it.image_url || it.image || ''");
  });
});

test('la préparation opt-in du checkout réutilise la clé du writer',()=>{
 const fs=require('node:fs');
 const source=fs.readFileSync(require('node:path').join(__dirname,'../../js/b-checkout.js'),'utf8');
 expect(source).toContain('recette_checkout');
 expect(source).toContain('idempotencyKey: state.checkoutAttemptKey');
 expect(source).toContain('idempotencyKey: state.mobileMoneyAttemptKey');
});
