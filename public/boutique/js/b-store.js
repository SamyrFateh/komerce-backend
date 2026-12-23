/**
 * @komerce-arch
 * @role          boutique-shared-state
 * @domain        boutique
 * @layer         state
 * @criticality   critical
 * @inputs        dom_refs, persisted_cart, products, session_context
 * @outputs       shared_state, dom_registry, constants, scroll_context
 * @depends       localStorage, sessionStorage
 * @depends-note  DOM
 * @used-by       public/boutique/js/b-cart-core.js, public/boutique/js/b-cart-pill.js, public/boutique/js/b-cart-quote.js, public/boutique/js/b-cart-stepper-guard.js, public/boutique/js/b-cart.js, public/boutique/js/b-catalog-desktop-enhancers.js, public/boutique/js/b-catalog.js, public/boutique/js/b-checkout.js, public/boutique/js/b-desktop-sidebar.js, public/boutique/js/b-favs.js, public/boutique/js/b-group-banner.js, public/boutique/js/b-identity.js, public/boutique/js/b-mini-cart.js, public/boutique/js/b-modal-buybox-shared.js, public/boutique/js/b-modal-cart.js, public/boutique/js/b-modal-core.js, public/boutique/js/b-modal-desktop-product.js, public/boutique/js/b-modal-image-ux.js, public/boutique/js/b-modal-mobile-product.js, public/boutique/js/b-modal-nav.js, public/boutique/js/b-modal-product-detail-bootstrap.js, public/boutique/js/b-modal-product-fields.js, public/boutique/js/b-modal-product.js, public/boutique/js/b-modal-social-proof.js, public/boutique/js/b-modal-suggestions.js, public/boutique/js/b-nav.js, public/boutique/js/b-on-demand.js, public/boutique/js/b-pager.js, public/boutique/js/b-pdp-curation-suggestions.js, public/boutique/js/b-product-open-contract.js, public/boutique/js/b-share-cart.js, public/boutique/js/b-subcat.js, public/boutique/js/b-tracking.js, public/boutique/js/b-utils.js, public/boutique/js/boutique.js, public/boutique/js/controllers/home-controller.js, public/boutique/js/discovery-rail.js, public/boutique/js/group/group-checkout-adapter.js, public/boutique/js/group/group-library-remove.js, public/boutique/js/group/group-side-cart.js, public/boutique/js/group/group-state.js, public/boutique/js/local-stock-badge-mount.js, public/boutique/js/main.js, public/boutique/js/render/render-home-sections.js, public/boutique/js/render/render-product-card.js, public/boutique/tests/unit/b-cart-active-flows.test.js, public/boutique/tests/unit/b-cart-core-sku-price.test.js, public/boutique/tests/unit/b-cart-core.test.js, public/boutique/tests/unit/b-cart-mobile-drawer.test.js, public/boutique/tests/unit/b-cart-pill.test.js, public/boutique/tests/unit/b-cart-quote.test.js, public/boutique/tests/unit/b-cart-stepper-guard.test.js, public/boutique/tests/unit/b-cart.test (5).js, public/boutique/tests/unit/b-cart.test.js, public/boutique/tests/unit/b-catalog-desktop-enhancers-coverage.test.js, public/boutique/tests/unit/b-catalog-desktop-enhancers.test.js, public/boutique/tests/unit/b-checkout-relay-status.test.js, public/boutique/tests/unit/b-checkout.test.js, public/boutique/tests/unit/b-desktop-sidebar.test.js, public/boutique/tests/unit/b-favs.test.js, public/boutique/tests/unit/b-group-banner-coverage.test.js, public/boutique/tests/unit/b-group-banner.test.js, public/boutique/tests/unit/b-identity-passkey.test.js, public/boutique/tests/unit/b-identity-recovery.test.js, public/boutique/tests/unit/b-identity.test.js, public/boutique/tests/unit/b-mini-cart.test.js, public/boutique/tests/unit/b-modal-buybox-shared.test.js, public/boutique/tests/unit/b-modal-cart.test.js, public/boutique/tests/unit/b-modal-core-actions-composition.test.js, public/boutique/tests/unit/b-modal-core-active-flows.test.js, public/boutique/tests/unit/b-modal-core-desktop-click.test.js, public/boutique/tests/unit/b-modal-core-pdc6-baseline.test.js, public/boutique/tests/unit/b-modal-core-pdc6-coverage.test.js, public/boutique/tests/unit/b-modal-core.test.js, public/boutique/tests/unit/b-modal-desktop-enhancers.test.js, public/boutique/tests/unit/b-modal-desktop-product.test.js, public/boutique/tests/unit/b-modal-image-current-media.test.js, public/boutique/tests/unit/b-modal-image-ux.test.js, public/boutique/tests/unit/b-modal-mobile-product-pdc6-coverage.test.js, public/boutique/tests/unit/b-modal-mobile-product.test.js, public/boutique/tests/unit/b-modal-nav.test.js, public/boutique/tests/unit/b-modal-product-detail-bootstrap-branches.test.js, public/boutique/tests/unit/b-modal-product-detail-bootstrap-pdc6-coverage.test.js, public/boutique/tests/unit/b-modal-product-detail-bootstrap.test.js, public/boutique/tests/unit/b-modal-product-mdm9.test.js, public/boutique/tests/unit/b-modal-product.test.js, public/boutique/tests/unit/b-modal-social-proof.test.js, public/boutique/tests/unit/b-modal-suggestions.test.js, public/boutique/tests/unit/b-modal-variant-guidance.test.js, public/boutique/tests/unit/b-nav-history.test.js, public/boutique/tests/unit/b-nav.test.js, public/boutique/tests/unit/b-pager.test.js, public/boutique/tests/unit/b-pdp-curation-suggestions.test.js, public/boutique/tests/unit/b-product-open-contract.test.js, public/boutique/tests/unit/b-share-cart-active-flows.test.js, public/boutique/tests/unit/b-share-cart.test.js, public/boutique/tests/unit/b-store.test.js, public/boutique/tests/unit/b-subcat-active-flows.test.js, public/boutique/tests/unit/b-subcat.test.js, public/boutique/tests/unit/discovery-product-click.test.js, public/boutique/tests/unit/discovery-rail-actions.test.js, public/boutique/tests/unit/discovery-rail-mount.test.js, public/boutique/tests/unit/group-checkout-adapter.test.js, public/boutique/tests/unit/group-library-remove.test.js, public/boutique/tests/unit/group-side-cart.test.js, public/boutique/tests/unit/group-state.test.js, public/boutique/tests/unit/home-controller-discovery-anchor.test.js, public/boutique/tests/unit/home-controller.test.js, public/boutique/tests/unit/market-country-cart-isolation.test.js, public/boutique/tests/unit/modal-cart-stepper-cycle.test.js, public/boutique/tests/unit/modal-mobile-desktop-parity.test.js, public/boutique/tests/unit/render-home-sections.test.js, public/boutique/tests/unit/render-product-card.test.js, public/boutique/tests/unit/shipping-mode-pill.test.js
 * @used-by-note  all-boutique-js-modules
 * @doctrine      state_partage_explicite, panier_local_source_unique, dom_refs_centralisees
 * @impact-areas  all-boutique, cart, checkout, catalog, modal, shared-cart, tracking
 * @version       2026-07
 */
'use strict';

/**
 * @module b-store
 * @brief Source de vérité unique pour l'état applicatif et les constantes.
 *
 * Contient :
 *   - state       → état mutable partagé (panier, catalogue, modal…)
 *
 *   - dom         → cache des refs DOM (peuplé par initDom() au boot)
 *   - $, $$       → aliases querySelector / querySelectorAll
 *
 * Usage :
 *
 */

import { bus } from './b-bus.js';

/* ── CONSTANTES ──────────────────────────────────────────── */

/** Version du panier — incrémenter pour forcer un reset localStorage */
export const CART_VERSION = 3;

/** Nombre de produits chargés par page Temu */
export const PAGE_SIZE = 20;

/* ── HELPERS DOM ─────────────────────────────────────────── */

/**
 * Alias quertySelector.
 * @param {string} s - Sélecteur CSS
 * @returns {Element|null}
 */
export const $ = (s) => document.querySelector(s);

/**
 * Alias querySelectorAll.
 * @param {string} s - Sélecteur CSS
 * @returns {NodeList}
 */
export const $$ = (s) => document.querySelectorAll(s);

/* ── CART INIT ───────────────────────────────────────────── */

/**
 * Migration de compatibilité — anciens paniers localStorage stockaient
 * `delivery_mode: 'sea'|'air'`. Le modèle actif est `requested_transport_rail`
 * (code canonique du rail, cf. migration DB 117). Cette fonction traduit une
 * seule fois à l'hydratation puis supprime le champ legacy de l'objet : la
 * prochaine saveCart() ne le réécrit jamais (aucune clé `delivery_mode` n'est
 * plus produite ailleurs dans le code actif).
 */
const LEGACY_DELIVERY_MODE_TO_RAIL = Object.freeze({
  sea: 'SEA_STANDARD',
  air: 'AIR_EXPRESS',
});
function _migrateLegacyCartItem(item) {
  if (!item || typeof item !== 'object' || !('delivery_mode' in item)) return item;
  const { delivery_mode, ...rest } = item;
  if (rest.requested_transport_rail === undefined) {
    rest.requested_transport_rail = LEGACY_DELIVERY_MODE_TO_RAIL[delivery_mode] ?? null;
  }
  return rest;
}

/**
 * Un marché = un panier personnel distinct. KM garde les clés historiques
 * pour ne perdre aucun panier existant sur / ou /boutique.
 * Le marché est un contexte d'affichage, jamais une autorisation d'achat.
 */
export function cartStorageKeys() {
  const market = typeof window !== 'undefined' ? window.KomerceMarket?.get?.()?.code : null;
  const code = typeof market === 'string' && /^[A-Z]{2}$/.test(market) ? market : 'KM';
  const suffix = code === 'KM' ? '' : '_' + code;
  return { cart: 'kmrc_cart' + suffix, version: 'kmrc_cart_v' + suffix };
}

/**
 * Charge le panier depuis localStorage en vérifiant la version.
 * @returns {Array} Tableau d'items panier (peut être vide)
 */
function _loadCart() {
  try {
    const keys = cartStorageKeys();
    const v = localStorage.getItem(keys.version);
    if (String(v) !== String(CART_VERSION)) return [];
    const items = JSON.parse(localStorage.getItem(keys.cart) || '[]');
    return Array.isArray(items) ? items.map(_migrateLegacyCartItem) : [];
  } catch(e) { return []; }
}

/* ── STATE ───────────────────────────────────────────────── */

/**
 * État applicatif global (mutable).
 * Toujours modifier via les fonctions des modules (jamais direct depuis HTML).
 */
export const state = {
  products: [],
  filtered: [],
  cart: _loadCart(),

  favs: JSON.parse(localStorage.getItem('k_favs') || '[]'),
  activeCat: 'all',
  activeSubcat: null,
  sectionSubcats: {},
  /** Mode pager Temu — { cat: 'Mode', sub: 'Femme' } | null */
  flatSubcat: null,
  /** Modal ouvert (vrai entre openModal et closeModal). Lu par b-pager.js
   *  pour bloquer l'auto-advance pendant l'affichage d'une fiche produit.
   *  AVANT le fix : déclaré nulle part, lu 3 fois → garde inerte → scroll
   *  horizontal automatique parasite après fermeture de modal. */
  modalOpen: false,
  /** Surface de détail active dans l'unique shell #k-modal. */
  modalKind: 'product', // product | physical_offer | service
  modalRef: null,
  /** Projection de lecture pour Physical Offer / Service ; jamais un faux Product. */
  modalDetail: null,
  modalProduct: null,
  modalSubcatFilter: null,
  modalQty: 1,
  modalHistory: [],
  /** PDC-4 — contrat détail produit public actuellement affiché sur mobile. */
  modalProductDetail: null,
  /** Projection des champs affichés, écrite uniquement par b-modal-product-fields.js.
   * Le mini-héro est un consommateur en lecture seule (aucune logique de prix). */
  modalIdentityProjection: null,
  /** PDC-3 — état dérivé unique de sélection SKU, partagé par les renderers. */
  modalSelection: null,
  /**
   * État de sélection du mode de livraison — partagé entre mobile, desktop
   * et tous les CTA (Ajouter, Acheter, panier partagé, cagnotte).
   *
   * Structure :
   *   { requested_transport_rail: 'SEA_STANDARD' | 'AIR_EXPRESS' | null }
   *
   * null = aucun choix explicite (le backend ne déduit pas silencieusement).
   * Réinitialisé à l'ouverture d'un nouveau produit et à la fermeture de modal.
   * Ne jamais lire un dataset DOM comme source de vérité pour cette valeur.
   */
  modalDeliverySelection: { requested_transport_rail: null },
  /* getRequestedTransportRail est exporté juste après cet objet — ne pas
     dupliquer sa lecture inline dans les CTA (Ajouter / Acheter / partagé). */
  /** Signature des médias déjà rendus ; évite de reconstruire le carousel à vide. */
  modalMediaSignature: '',
  /** Variantes legacy sélectionnées : transition jusqu'à extinction PDC-6. */
  modalVariantCombo: {},
  /** Historique des produits vus (IDs), persisté en localStorage.
      Utilisé pour la section "Vu récemment" en desktop. */
  viewedHistory: JSON.parse(localStorage.getItem('k_viewed_history') || '[]'),
  carouselIndex: 0,
  carouselCount: 1,
  searchTimeout: null,
  relais: [],
  orderData: { payment_mode: 'cash_relais' },
  /**
   * Contexte éphémère du checkout courant. null pour Mon panier ; objet
   * structuré pour SHARED_LIST. Jamais persisté.
   */
  checkoutDisplayContext: null,
  walletBalance: 0,
  page: 0,
  pageSize: PAGE_SIZE,
  checkoutAttemptKey: null,
  pendingStripeOrderRef: null,
  mobileMoneyAttemptKey: null,
  pendingMobileMoneyOrderRef: null,
  /** Panier partagé actif — posé par b-share-cart.js */
  shareToken: null,
  shareId:    null,
  cartName:   '',
  shareExpiry: null,
  /**
   * L3 (mandat §5) — token ?p= détecté au boot par b-nav.js::handleParticipantUrl(),
   * posé ici SANS activation immédiate pour éviter la race avec
   * restoreSharedCartFromBackend()/mine. Consommé une seule fois par
   * b-share-cart.js::install(), qui décide alors de l'ordre d'activation
   * (URL prioritaire, jamais deux activations concurrentes).
   */
  _pendingParticipantToken: null,
  /**
   * PROMPT_FINAL_IMPLEMENTATION_LISTE_PARTAGEABLE_SIDE_CART — contexte de
   * liste partageable projetée dans le side cart / drawer canonique.
   * Jamais fusionné avec state.cart (mandat §3, invariant explicite).
   */
  sharedListContext: {
    sharedCartId: null,
    token: null,
    status: 'open', // open | closed | cancelled
    isCreator: false,
    creatorFirstName: null,
    // GAP-05 (Lot 2) — [{first_name, items_count}], peuplé par
    // activateSharedListContext depuis data.contributors (payload gaté
    // isCreator côté backend, shared-cart-reads.js).
    contributors: [],
    title: null,
    message: null,
    items: [],
  },
  /**
   * Amendement V2 §A (PROMPT_FINAL_IMPLEMENTATION_LISTE_PARTAGEABLE_SIDE_
   * CART_V2) — quelle surface est projetée dans le side cart / drawer
   * canonique : 'personal' | 'shared-list'. Distinct de sharedListContext
   * (qui décrit si un contexte de liste existe) : un contexte peut rester
   * actif en arrière-plan pendant que cartSurface === 'personal' (panier
   * personnel et liste coexistent, ne se ferment jamais l'un l'autre).
   */
  cartSurface: 'personal',
  /**
   * Bibliothèque « Mes listes » — dernier résultat de
   * GET /api/shared-carts/library. Elle vit dans Mon Komerce et n'est jamais
   * une valeur de cartSurface : le side cart ne connaît que personal/shared-list.
   */
  libraryContext: { created: [], saved: [] },
  /**
   * V2-F — tokens des listes reçues sauvegardées PENDANT la session courante
   * (source de vérité immédiate pour l'état "✓ Liste sauvegardée" du bouton,
   * avant tout rechargement de libraryContext.saved). Partagé via state pour
   * que group-side-cart.js (qui l'alimente à la sauvegarde) et
   * group-library-remove.js (syncActiveListSaveButton, qui le consulte)
   * voient le même Set sans dépendance circulaire entre modules.
   */
  savedListTokensThisSession: new Set(),
  /**
   * Amendement V2 §B (PROMPT_FINAL_IMPLEMENTATION_LISTE_PARTAGEABLE_SIDE_
   * CART_V2) — surface à restaurer dans le side cart / drawer canonique à
   * la fermeture de la modale produit, quand celle-ci a été ouverte depuis
   * une ligne de liste partagée (bus.emit('modal:open', { source:
   * 'shared-list', ... })).
   *
   * null = la modale n'a pas été ouverte depuis la liste, ou a déjà été
   * consommée : bus.on('modal:closed', ...) ne doit restaurer qu'une fois,
   * jamais rejouer une restauration obsolète sur une fermeture ultérieure
   * non liée à la liste. Le module qui déclenche l'ouverture pose la
   * valeur ; le module qui gère 'modal:closed' la lit puis la remet à
   * null immédiatement (consommation unique).
   */
  modalReturnSurface: null,
};

/**
 * Helper partagé unique — source de vérité pour tout CTA transactionnel
 * (Ajouter au panier, Acheter maintenant, Panier partagé) qui doit connaître
 * le rail de transport demandé par le client.
 *
 * Ne lit jamais un dataset DOM. `null` = aucun choix explicite ; ce n'est pas
 * au CTA de déduire un rail par défaut (cf. DOCTRINE_TRANSPORT_RAILS §4).
 *
 * @returns {string|null} code canonique du rail ('SEA_STANDARD' | 'AIR_EXPRESS') ou null
 */
export function getRequestedTransportRail() {
  return state.modalDeliverySelection?.requested_transport_rail ?? null;
}

// Debug global (read-only) — dev/local uniquement (pas en prod)
if (
  typeof window !== 'undefined' &&
  window.location &&
  (() => { const h = window.location.hostname; return h === 'localhost' || h === '127.0.0.1' || h.endsWith('.local'); })()
) {
  window._kstate = state;
}

/* ── SCROLL SHARED STATE ─────────────────────────────────── */

/**
 * État de scroll partagé entre modules.
 * Évite les window.* partagés entre b-cart.js et b-checkout.js.
 */
export const scroll = {
  /** Position Y sauvegardée avant ouverture d'un overlay (panier, checkout). */
  savedY: 0,
  /** Vrai pendant un scroll programmatique vers une section (anti-rebond). */
  scrollingToSection: false,
};


/* ── SUBCATEGORIES MAP — LOT 10 ─────────────────────────── */
/*
 * SUBCATS supprimé — source de vérité déplacée vers la DB.
 * Utiliser getSubcategories(catKey) depuis ./shop-schema.js
 * (fetche GET /api/categories au boot, fallback hardcodé si API indispo).
 */


/* ── DOM REFS ────────────────────────────────────────────── */

/**
 * Cache des références DOM.
 * Vide jusqu'à l'appel de initDom() dans main.js (après DOMContentLoaded).
 * @type {Object.<string, Element|null>}
 */
export const dom = {};

/**
 * @hook modalZone(selector)
 * @brief Lookup scopé au root #k-modal — évite que chaque enhancer fasse
 *   son propre `dom.modal ? dom.modal.querySelector(...) : null`.
 *   Zones : .k-modal-img-wrap, .k-modal-topbar, .k-modal-info, .k-modal-actions,
 *           .k-modal-scroll, .k-modal-meta, .k-modal-carousel[-track], .k-modal-product-zone
 * Usage : import { modalZone } from './b-store.js';
 */
export function modalZone(selector) {
  return dom.modal ? dom.modal.querySelector(selector) : null;
}

/**
 * Setter léger — mutation d'état + bus, SANS renderGrid().
 *
 * Réservé aux contextes scroll où le pager gère déjà l'affichage :
 *   - b-pager._syncChip   (listener scroll natif / rAF)
 *   - home-controller     (branche pagerActive — scrollPagerToCat gère le rendu)
 *
 * Placé ici (b-store) et non dans b-catalog pour éviter la dépendance
 * circulaire b-catalog → b-pager → b-catalog.
 *
 * @param {string} cat
 * @param {string|null} [sub=null]
 */
export function setActiveCatState(cat, sub = null) {
  state.activeCat    = cat;
  state.activeSubcat = sub;
  state.flatSubcat   = null;
  state.page         = 0;
  bus.emit('catalog:cat-changed', cat);
}

/**
 * Peuple le cache DOM depuis le document.
 * Doit être appelé une seule fois dans main.js après DOMContentLoaded.
 */
export function initDom() {
  Object.assign(dom, {
    promoRail:          $('#k-promo-rail'),
    grid:               $('#k-grid'),
    loading:            $('#k-loading'),
    searchInput:        $('#k-search-input'),
    searchDrop:         $('#k-search-dropdown'),
    cartBtn:            $('#k-cart-btn'),
    cartBadge:          $('#k-cart-badge'),
    // Product Modal
    modalOverlay:       $('#k-modal-overlay'),
    modal:              $('#k-modal'),
    modalBack:          $('#k-modal-back'),
    modalBackLabel:     $('#k-modal-back-label'),
    modalClose:         $('#k-modal-close'),
    modalCartBtn:       $('#k-modal-cart-btn'),
    modalCartBadge:     $('#k-modal-cart-badge'),
    modalImg:           $('#k-modal-img'),
    modalCarousel:      $('#k-modal-carousel'),
    modalCarouselTrack: $('#k-modal-carousel-track'),
    modalDots:          $('#k-modal-dots'),
    modalDetails:       $('#k-modal-details'),
    modalPromoBadge:    $('#k-modal-promo-badge'),
    modalName:          $('#k-modal-name'),
    modalSku:           $('#k-modal-sku'),
    modalDesc:          $('#k-modal-desc'),
    modalPrice:         $('#k-modal-price'),
    modalOldPrice:      $('#k-modal-old-price'),
    modalCat:           $('#k-modal-cat'),
    modalStock:         $('#k-modal-stock'),
    modalVariants:      $('#k-modal-variants'),
    modalQtyVal:        $('#k-qty-val'),
    qtyMinus:           $('#k-qty-minus'),
    qtyPlus:            $('#k-qty-plus'),
    addCartBtn:         $('#k-add-cart-btn'),
    sugRail:            $('#k-sug-rail'),
    // Cart Drawer
    cartOverlay:        $('#k-cart-overlay'),
    cartDrawer:         $('#k-cart-drawer'),
    cartHeader:         $('#k-cart-header'),
    cartHeaderTitle:    $('#k-cart-header-title'),
    cartClose:          $('#k-cart-close'),
    cartBody:           $('#k-cart-body'),
    cartFooter:         $('#k-cart-footer'),
    cartTotalVal:       $('#k-cart-total-val'),
    cartTotalConv:      $('#k-cart-total-conv'),
    cartContinue:       $('#k-cart-continue'),
    cartClear:          $('#k-cart-clear'),
    cartCheckout:       $('#k-cart-checkout'),
    // Order Modal
    orderModal:         $('#k-order-modal'),
    orderTitle:         $('#k-order-title'),
    orderBody:          $('#k-order-body'),
    orderClose:         $('#k-order-close'),
    // Toast
    toast:              $('#k-toast'),
    // Scroll container mobile (pager Temu + scroll infini)
    pageScroll:         $('#k-page-scroll'),
  });
}

/**
 * Recalcule le scroll top mobile après resize/orientation change.
 * (Style inline légitime : mesure de hauteur runtime impossible en CSS)
 */
export function updateMobileScrollTop() {
  if (window.innerWidth > 899) return;
  const doUpdate = () => {
    // Mesure cohérente avec _recalcPagerVars() dans b-pager.js :
    // on prend le bas réel du dernier élément fixe (hero + chips).
    let top = 0;
    [
      document.getElementById('k-hero-fixed-wrap'),
      document.getElementById('k-sticky-bar'),
      document.querySelector('.k-cats-shell'),
    ].forEach(function(el) {
      if (!el) return;
      const b = el.getBoundingClientRect().bottom;
      if (b > top) top = b;
    });
    // Fallback si éléments non encore rendus
    if (top < 10) {
      const w = document.getElementById('k-hero-fixed-wrap');
      const headerH = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--header-h')) || 44;
      top = (w ? w.offsetHeight : 140) + headerH;
    }
    const s = dom.pageScroll;
    if (s) s.style.top = top + 'px';
  };
  requestAnimationFrame(doUpdate);
  setTimeout(doUpdate, 400);
}
