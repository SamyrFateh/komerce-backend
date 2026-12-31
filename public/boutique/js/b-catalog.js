/**
 * @komerce-arch
 * @role          boutique-catalog-renderer
 * @domain        catalog
 * @layer         ui-component
 * @criticality   high
 * @inputs        products, active_category, active_subcategory, search, pagination
 * @outputs       product_grid, home_sections, category_state
 * @depends       b-store.js, b-subcat.js, b-pager.js, b-modal.js, shop-schema.js, render/render-product-card.js, render/render-home-sections.js, product-store.js
 * @used-by       boutique.js, b-desktop-sidebar.js, b-subcat.js, b-nav.js
 * @doctrine      boutique_canal_decouverte, categorie_souscategorie_switch_fluide, navigation_sans_friction
 * @impact-areas  product-discovery, category-navigation, modal-entry, side-cart-layout
 * @version       2026-06
 */
'use strict';

/**
 * b-catalog.js — Module ES · §4 CATALOG + §6 GRID SECTIONS + §8 CATS & SEARCH
 *
 * Refactorisé v3 :
 *   - _normalizeCat       → normalizeCategoryKey (shop-schema.js)
 *   - _renderCard         → renderProductCard    (render/render-product-card.js)
 *   - _renderGridWithSections → renderHomeSections (render/render-home-sections.js)
 *
 * Ce module conserve uniquement :
 *   - La logique de pagination / filtrage (state)
 *   - Le binding des événements (clicks, scroll, pager)
 *   - La recherche
 *   - Le scroll vers les sections
 */

import { bus }           from './b-bus.js';
import {
  state, dom, $, $$, PAGE_SIZE, scroll,
}                         from './b-store.js';
import {
  optimizeImgUrl, sanitize, promoImgUrl, fmt, fmtPrice, productImageFallbackAttr,
  productEmoji, _currency, _rates,
  renderProductCarousel, bindCarouselDots,
}                         from './b-utils.js';
import {
  showToast, cartQty, updateCartBadge, isFav,
}                         from './b-cart-core.js';
import {
  renderCartBody,
  toggleFav, quickAdd, quickRemove, markAllCartButtons,
  pruneObsoleteCart, openCartWithHighlight,
}                         from './b-cart.js';
import {
  initFlatSubcat, renderSubcatChips,
}                              from './b-subcat.js';
import {
  _setupFlatSubcatPager, _renderFlatSubcat,
  _mountFlatSubcatChrome, _unmountFlatSubcatChrome,
  _bindFlatSubcatControls, _recalcPagerHeight,
}                              from './b-subcat.js';
import {
  _setupMobilePager,
  _recalcPagerVars,
  _setupHorizontalWrap,
  _syncChipToScroll,
  _onPagerScroll,
  _scrollPagerToCat,
  _scrollPagerToGhost,
  _setupInfiniteLoop,
  destroyMobilePager,
}                         from './b-pager.js';
import { openModal }      from './b-modal.js';
import {
  normalizeCategoryKey,
  getSectionOrder,
  matchesSubcategory,
  setStockedCategories,
}                         from './shop-schema.js';
import { searchProducts, arrangeProducts } from './catalog-search.js';
import { renderProductCard }  from './render/render-product-card.js';
import { renderHomeSections } from './render/render-home-sections.js';
import {
  setupHomeController  as _setupHomeController,
  centerRailChip       as _centerRailChip,
  renderSubcatRail     as _renderSubcatRail,
} from './controllers/home-controller.js';
import { isDesktop, clearInlinePagerStyles, ensureDesktopScrollOwner, scrollPageToTop, scrollPageToElement } from './b-scroll-owner.js';
import {
  setProducts, getAllProducts, getPromoProducts, writeCache, readCache,
}                             from './product-store.js';

'use strict';

// _normalizeCat → délégué à shop-schema (source unique de vérité)
const _normalizeCat = normalizeCategoryKey;

// Pager → catalog : centrer la chip active (découplage circulaire)
bus.on('chip:center', function(chip) { centerActiveChip(chip); });

// REF-2026-07d : bus.on('cat:select', ...) retiré — son seul émetteur était
// le bouton "Voir les N autres dans [catégorie]" de la recherche interne
// modale, supprimée avec toute la fonctionnalité (barre inline + dropdown +
// récents + vocal). Plus aucun code n'émet cat:select. Événement déplacé
// dans le cimetière JSDoc de b-bus.js. Si le besoin de découplage circulaire
// (BUG-M4) revient, réémettre via bus.emit('cat:select', cat) suffit — le
// listener ci-dessus n'a rien à faire de plus que setActiveCat(cat).

// Fix: écouter catalog:cat-changed émis par b-desktop-upgrade.js (merch cards, promo strip)
// pour synchroniser le rail de chips desktop.
bus.on('catalog:cat-changed', function(cat) {
  // Sync chip rail
  $$('.k-chip').forEach(function(c) {
    c.classList.toggle('active', c.dataset.cat === cat);
  });
  let chip = document.querySelector('.k-chip[data-cat="' + cat + '"]');
  if (chip) centerActiveChip(chip);
  // Bug 2 fix : mettre à jour le rail de sous-catégories (desktop uniquement)
  if (isDesktop()) {
    _renderSubcatRail(cat);
  }
});


// ╔══════════════════════════════════════════════════════════════════╗
// ║  §4 · CATALOG — Promos, grille, pagination                      ║
// ╚══════════════════════════════════════════════════════════════════╝

/**
 * Charge la page suivante de produits (scroll infini — desktop).
 */
/* Réserve de hauteur catalogue (desktop) : pose/retire k-cat-has-more sur
   #k-catalog-section. Tant qu'il reste des pages à charger, le CSS réserve le
   viewport → le footer ne surgit pas en plein scroll infini (anti-saut). */
function _setCatHasMore(hasMore) {
  const sec = document.getElementById('k-catalog-section');
  if (sec) sec.classList.toggle('k-cat-has-more', !!hasMore);
}

function appendNextPage() {
  const spinner = document.getElementById('k-load-more-spinner');

  if (state.flatSubcat && !isDesktop()) {
    if (spinner) spinner.classList.remove('show');
    return;
  }

  // FIX bug "cartes géantes" : en mode sections (display:block), insérer des
  // .k-card directement enfants de #k-grid les fait s'étirer pleine largeur
  // avec aspect-ratio 1/1 → image gigantesque. Le rendu sections est déjà
  // exhaustif (_balancedPick), donc rien à appendre dans ce cas.
  if (dom.grid && dom.grid.classList.contains('k-grid-has-sections')) {
    if (spinner) spinner.classList.remove('show');
    return;
  }

  let list = state.activeCat === 'all'
    ? state.filtered
    : state.activeCat === 'Soldes'
      ? state.filtered.filter(p => (p.promo_pct || 0) > 0)
      : state.filtered.filter(p => _normalizeCat(p.category) === state.activeCat);
  if (state.activeSubcat) {
    list = list.filter(p => matchesSubcategory(state.activeCat, state.activeSubcat, p.subcategory));
  }
  const start = (state.page + 1) * state.pageSize;
  if (start >= list.length) {
    if (spinner) spinner.classList.remove('show');
    _setCatHasMore(false);            // pager épuisé → libère la réserve de hauteur
    return;
  }
  state.page += 1;
  const nextItems = list.slice(start, start + state.pageSize);
  const fragment = nextItems.map(p => renderProductCard(p)).join('');
  dom.grid.insertAdjacentHTML('beforeend', fragment);

  // bindCarouselDots reste par-carte (touch listeners). Les clicks fav/add/card
  // sont gérés par la délégation installée par _bindGridEvents.
  _installGridDelegation();
  dom.grid.querySelectorAll('.k-card:not([data-bound])').forEach(card => {
    card.dataset.bound = '1';
    bindCarouselDots(card);
  });
  _setCatHasMore((state.page + 1) * state.pageSize < list.length); // reste-t-il des pages ?
  if (spinner) spinner.classList.remove('show');
}

/* ── HERO PRODUCT COUNT ─────────────────────────────────────────────
 * Le compteur du bandeau hero ("N produits") vient exclusivement du
 * catalogue réellement chargé — jamais une valeur écrite en dur dans
 * le HTML. Absent ou zéro → l'élément reste masqué plutôt que
 * d'afficher un compte trompeur. Cf. GAP-F1,
 * docs/gaps/GAP_BOUTIQUE_FRONTEND_CORRECTIONS.md.
 */
function updateHeroProductCount(count) {
  const el  = document.getElementById('k-hero-count');
  const sep = document.getElementById('k-hero-count-sep');
  if (!el) return;
  if (!Number.isFinite(count) || count <= 0) {
    el.hidden = true;
    el.textContent = '';
    if (sep) sep.hidden = true;
    return;
  }
  el.textContent = `${count} produit${count > 1 ? 's' : ''}`;
  el.hidden = false;
  if (sep) sep.hidden = false;
}

/* ── LOAD PRODUCTS ──────────────────────────────────────────────── */

/** Première page : de quoi remplir l'accueil. Le reste suit pendant que le client regarde. */
const FIRST_PAGE_SIZE = 60;
const NEXT_PAGE_SIZE = 250;

const _availableProducts = data => (Array.isArray(data) ? data : data.products || []).filter(p => p.is_available !== false);

/** Suite du catalogue. L'ordre du serveur est total : deux pages ne se recoupent pas ; le dédoublonnage couvre un ajout entre deux lectures. */
async function _loadRemainingPages(firstPage) {
  const requests = [];
  for (let offset = FIRST_PAGE_SIZE; offset < firstPage.total; offset += NEXT_PAGE_SIZE) {
    requests.push(K.products.list({ limit: NEXT_PAGE_SIZE, offset }));
  }
  const byId = new Map();
  for (const page of [firstPage, ...await Promise.all(requests)]) {
    for (const product of _availableProducts(page)) byId.set(String(product.id), product);
  }
  return [...byId.values()];
}

function _showFirstPage(products) {
  setProducts(products);
  state.products = getAllProducts();
  state.filtered = [...state.products];
  setupCats();
  renderGrid();
  markAllCartButtons();
}

/** Le client a pu défiler ou chercher pendant le chargement : on lui rend sa place. */
function _renderKeepingPlace() {
  const query = dom.searchInput?.value.trim() || '';
  if (query.length >= 2) state.filtered = searchProducts(state.products, query);
  const scroller = () => dom.grid?.querySelector(`.k-cat-section[data-cat="${state.activeCat}"]:not([data-ghost])`);
  const inSection = scroller()?.scrollTop || 0;
  const inPage = dom.pageScroll?.scrollTop || 0;
  renderGrid();
  requestAnimationFrame(() => {
    if (inSection && scroller()) scroller().scrollTop = inSection;
    if (inPage) dom.pageScroll.scrollTop = inPage;
  });
}

async function loadProducts() {
  let firstPageShown = false;
  // Charger via product-store (source unique — cache + normalisation)
  let products;
  try {
    if (typeof K === 'undefined' || !K.products) throw new Error('K non disponible');
    const data = await K.products.list({ limit: FIRST_PAGE_SIZE });
    let raw = _availableProducts(data);
    if (data.total > FIRST_PAGE_SIZE) {
      _showFirstPage(raw);
      firstPageShown = true;
      raw = await _loadRemainingPages(data);
    }
    writeCache(raw);                       // FIX BUG-C2 : persistance offline
    products = setProducts(raw);           // product-store normalise + met en cache
  } catch (e) {
    if (firstPageShown) {
      // La suite n'est pas arrivée : ce qui est affiché reste valable, et le panier n'est pas
      // comparé à un catalogue incomplet.
      console.warn('[loadProducts] suite du catalogue indisponible', e?.message);
      window.addEventListener('online', () => loadProducts(), { once: true });
      return;
    }
    console.warn('[loadProducts] API KO → fallback cache product-store');
    // Même clé canonique que writeCache() : ne jamais exposer le cache KM
    // aux visiteurs CM/CG lors d'une coupure API.
    const cached = readCache();
    if (cached.length) {
      products = setProducts(cached.filter(p => p.is_available !== false));
    } else {
      _showCatalogLoadError(e);
      return;
    }
  }

  // Synchroniser state avec le store centralisé
  state.products = getAllProducts();
  state.filtered  = [...state.products];

  updateHeroProductCount(state.products.length);
  setStockedCategories(state.products.length ? state.products.map(p => p.rawCategory) : null);

  // Re-sync le rail de chips avec l'ordre DB : le schema async peut s'être résolu
  // après le premier renderCategoryRail() synchrone du boot (race condition).
  // setupCats() re-rend les chips ET repose les listeners de click si le HTML a changé.
  setupCats();

  if (firstPageShown) _renderKeepingPlace();
  else renderGrid();
  markAllCartButtons();

  // Badge favoris en promo
  try {
    const promoFavs = state.products.filter(p => state.favs.includes(p.id) && (p.promo_pct || 0) > 0);
    if (typeof updateFavPromoBadge === 'function') updateFavPromoBadge(promoFavs.length);
  } catch(e) { console.warn('[fav-promo-badge]', e.message); }

  // Nettoyer le panier des produits obsolètes
  const validIds = new Set(state.products.map(p => String(p.id)));
  const before = state.cart.length;
  pruneObsoleteCart(validIds);
  const removed = before - state.cart.length;
  if (removed > 0) {
    showToast(`${removed} produit${removed > 1 ? 's' : ''} obsolète${removed > 1 ? 's' : ''} retiré${removed > 1 ? 's' : ''} du panier`, 'info');
  }
}

/* ── RENDER PROMOS ──────────────────────────────────────────────── */

function renderPromos() {
  const promos = state.products.filter(p => p.promo_pct > 0).slice(0, 10);
  const promoSection = document.getElementById('k-promos-section');
  if (promoSection) {
    if (promos.length === 0) { promoSection.setAttribute('data-empty', '1'); return; }
    promoSection.removeAttribute('data-empty');
  }

  dom.promoRail.innerHTML = promos.map(p => {
    const divisor = 1 - p.promo_pct / 100;
    const oldPrice = divisor > 0 ? Math.round(p.price_kmf / divisor) : p.price_kmf;
    return `
      <div class="k-promo-card" data-id="${p.id}">
        <img class="k-promo-card-img" src="${promoImgUrl(p.image_url, 400)}" alt="${sanitize(p.name)}" loading="lazy" decoding="async" ${productImageFallbackAttr()}>
        <span class="k-promo-badge">-${p.promo_pct}%</span>
        <div class="k-promo-card-info">
          <div class="k-promo-card-name">${sanitize(p.name)}</div>
          <div class="k-promo-card-prices">
            <span class="k-promo-card-price">${fmtPrice(p.price_kmf)}</span>
            <span class="k-promo-card-old">${fmtPrice(oldPrice)}</span>
          </div>
        </div>
      </div>`;
  }).join('');

  const inner = document.createElement('div');
  inner.className = 'k-promo-rail-inner';
  inner.innerHTML = dom.promoRail.innerHTML + dom.promoRail.innerHTML;
  dom.promoRail.innerHTML = '';
  dom.promoRail.appendChild(inner);
  inner.addEventListener('touchstart', () => inner.style.animationPlayState = 'paused');
  inner.addEventListener('touchend',   () => inner.style.animationPlayState = 'running');
  inner.querySelectorAll('.k-promo-card').forEach(card => {
    card.addEventListener('click', () => openModal(card.dataset.id));
  });
}

/* ── RENDER GRID ────────────────────────────────────────────────── */

// _unmountFlatSubcatChrome → importée depuis b-subcat.js

// _renderCard : délégué à render-product-card.js
function _renderCard(p) {
  return renderProductCard(p);
}

/**
 * Setter centralisé pour le changement de catégorie active.
 * Garantit : state cohérent + renderGrid() + bus event en une seule passe.
 *
 * @param {string} cat  - Clé catégorie (ex: 'Mode', 'all')
 * @param {string|null} [sub=null] - Sous-catégorie active (null = toutes)
 */
export function setActiveCat(cat, sub = null) {
  // Une recherche appartient au contexte de catégorie dans lequel elle a été
  // lancée. La conserver au changement d'univers produit une intersection
  // invisible (ex. « chemise » + Tech) et fait croire que la catégorie est
  // vide. Le changement de catégorie clôt donc explicitement la recherche.
  clearTimeout(state.searchTimeout);
  if (dom.searchInput) dom.searchInput.value = '';
  if (dom.searchDrop) {
    dom.searchDrop.classList.remove('open');
    dom.searchDrop.innerHTML = '';
  }
  state.filtered = [...state.products];

  state.activeCat    = cat;
  state.activeSubcat = sub;
  state.flatSubcat   = null;
  state.page         = 0;
  renderGrid();
  bus.emit('catalog:cat-changed', cat);
}

/* ── ANIMATION ENTRÉE GRILLE ────────────────────────────────────
 * Pose k-grid-entering sur dom.grid pour déclencher le slide-up
 * staggeré défini dans categories.css. Retire la classe après la
 * dernière carte animée (~280ms) pour ne pas bloquer les interactions.
 * Gère aussi le micro-pop sur le chip actif.
 * ─────────────────────────────────────────────────────────────── */
function _triggerGridEnterAnim() {
  if (!dom.grid) return;
  dom.grid.classList.remove('k-grid-entering');
  void dom.grid.offsetWidth;
  dom.grid.classList.add('k-grid-entering');
  setTimeout(function() {
    if (dom.grid) dom.grid.classList.remove('k-grid-entering');
  }, 520);

  if (state.activeCat) {
    let chip = document.querySelector('.k-chip[data-cat="' + state.activeCat + '"]');
    if (chip) {
      chip.classList.remove('chip-pop');
      void chip.offsetWidth;
      chip.classList.add('chip-pop');
      chip.addEventListener('animationend', function() {
        chip.classList.remove('chip-pop');
      }, { once: true });
    }
  }
}

/* ── ÉTAT VIDE DU CATALOGUE ──────────────────────────────────────────
 * GAP-F3 (docs/gaps/GAP_BOUTIQUE_FRONTEND_CORRECTIONS.md) — une grille
 * vide n'affichait rien : aucun message, aucune action. Trois raisons
 * distinctes, trois textes distincts. Réutilise le patron visuel déjà
 * établi par renderTrackNoOrders() (js/b-tracking.js, classes
 * .k-track-error*, déjà chargées dans ce bundle CSS).
 *
 * « Être prévenu » n'est PAS un formulaire d'inscription fonctionnel :
 * la doctrine de consentement (docs/doctrine/
 * DOCTRINE_CONSENTEMENT_COMMUNICATION.md) n'est pas encore implémentée.
 * Le seul canal honnête aujourd'hui est le lien WhatsApp déjà utilisé
 * partout ailleurs dans la boutique (js/boutique.js, KOMERCE_WA_URL).
 */
const KOMERCE_WA_EMPTY_CATALOG_URL =
  'https://wa.me/33699272526?text=' +
  encodeURIComponent('Bonjour Komerce ! Le catalogue de mon marché est vide, prévenez-moi quand il ouvre 🙂');

function _renderEmptyState({ icon, title, sub, actionLabel, actionHref, actionId }) {
  const actionHtml = actionHref
    ? `<a class="k-track-retry-btn" id="${actionId}" href="${actionHref}" target="_blank" rel="noopener">${actionLabel}</a>`
    : `<button class="k-track-retry-btn" id="${actionId}" type="button">${actionLabel}</button>`;
  return (
    '<div class="k-track-error k-catalog-empty">' +
      `<div class="k-track-error-icon">${icon}</div>` +
      `<div class="k-track-error-title">${sanitize(title)}</div>` +
      `<div class="k-track-error-sub">${sanitize(sub)}</div>` +
      actionHtml +
    '</div>'
  );
}

// G-L2 — Échec du chargement du catalogue sans cache (première visite) :
// état explicite + « Réessayer » au lieu d'un toast éphémère et d'une grille
// vide. Message juste selon la cause : réseau coupé vs serveur indisponible.
function renderCatalogLoadErrorState(err) {
  const offline = (typeof navigator !== 'undefined' && navigator.onLine === false)
    || (err && err.name === 'TypeError');
  const busy = !!err && (err.status === 429 || err.status === 503);
  return _renderEmptyState({
    icon: offline ? '📶' : '⏳',
    title: offline ? 'Pas de connexion internet' : 'Le catalogue ne répond pas pour le moment',
    sub: offline
      ? 'Vérifiez votre réseau, puis réessayez.'
      : (busy ? 'Beaucoup de visites en ce moment. Réessayez dans quelques instants.'
              : 'Réessayez dans quelques instants.'),
    actionLabel: 'Réessayer',
    actionId: 'k-catalog-retry-btn',
  });
}

function _showCatalogLoadError(err) {
  if (!dom.grid) return;
  // Même mise en page que les états vides de renderGrid() : sur mobile,
  // l'écran se place sous le bloc fixe (header + hero + rail), pager arrêté.
  dom.grid.classList.remove('k-grid-has-sections', 'k-grid-cat-pager');
  destroyMobilePager();
  dom.grid.innerHTML = renderCatalogLoadErrorState(err);
  if (!isDesktop() && dom.pageScroll) {
    dom.pageScroll.classList.add('k-pager-active');
    _recalcPagerVars();
  }
  const retry = () => {
    window.removeEventListener('online', retry);
    const btn = document.getElementById('k-catalog-retry-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Chargement…'; }
    loadProducts();
  };
  document.getElementById('k-catalog-retry-btn')?.addEventListener('click', retry, { once: true });
  window.addEventListener('online', retry, { once: true });
}

function renderCatalogEmptyState() {
  return _renderEmptyState({
    icon: '🧺',
    title: 'Le catalogue de votre marché arrive',
    sub: 'Nous ajoutons les premiers produits. Écrivez-nous sur WhatsApp pour être prévenu dès l’ouverture.',
    actionLabel: 'Être prévenu sur WhatsApp',
    actionHref: KOMERCE_WA_EMPTY_CATALOG_URL,
    actionId: 'k-catalog-empty-wa-btn',
  });
}

function renderCategoryEmptyState() {
  return _renderEmptyState({
    icon: '🔍',
    title: 'Aucun produit dans ce rayon pour l’instant',
    sub: 'De nouveaux produits arrivent régulièrement. En attendant, découvrez tout le catalogue.',
    actionLabel: 'Voir tout le catalogue',
    actionHref: null,
    actionId: 'k-catalog-empty-see-all-btn',
  });
}

function renderSearchEmptyState(query) {
  return _renderEmptyState({
    icon: '🔎',
    title: `Aucun résultat pour « ${query} »`,
    sub: 'Vérifiez l’orthographe ou essayez un mot plus général.',
    actionLabel: 'Réinitialiser la recherche',
    actionHref: null,
    actionId: 'k-catalog-empty-clear-search-btn',
  }).replace(/<\/div>$/, '<button type="button" class="k-od-search-link" data-on-demand="search">Demander à votre conseiller</button></div>');
}

function _bindEmptyStateActions(reason) {
  if (reason === 'category') {
    document.getElementById('k-catalog-empty-see-all-btn')
      ?.addEventListener('click', () => setActiveCat('all'));
  } else if (reason === 'search') {
    document.getElementById('k-catalog-empty-clear-search-btn')
      ?.addEventListener('click', () => setActiveCat(state.activeCat, state.activeSubcat));
  }
  // reason === 'catalog' : lien WhatsApp direct, aucun listener requis.
}

function renderGrid() {
  state.page = 0;
  const _isMobile = !isDesktop();

  // Un rendu différé (ouverture de Mon Komerce, prix rafraîchis) ne doit pas remettre la cage
  // du catalogue sur un autre onglet : elle y bloquait le défilement. Revenir en Boutique redessine.
  if (_isMobile && document.body.matches('.k-view-fav, .k-view-track, .k-view-group, .k-view-komerce')) return;

  // PATCH #227 step 2 — Desktop must never keep the mobile Temu pager cage.
  // Factored: clearInlinePagerStyles() (b-scroll-owner) remplace les resets inline manuels.
  // Timing intentionnel : reset pré-rendu, avant innerHTML — ne pas déplacer après.
  if (!_isMobile) {
    destroyMobilePager();
    const ps = dom.pageScroll;
    if (ps) {
      ps.classList.remove('k-pager-active');
      clearInlinePagerStyles(ps);
    }
    if (dom.grid) {
      dom.grid.classList.remove('k-grid-cat-pager', 'k-grid-flat-subcat');
      clearInlinePagerStyles(dom.grid);
    }
  }

  // ── TEMU FLAT SUBCAT MODE (mobile only) ──
  if (_isMobile && state.flatSubcat) {
    // Couper le pager principal AVANT de monter le flat subcat
    destroyMobilePager();
    dom.grid.classList.add('k-grid-has-sections', 'k-grid-flat-subcat');
    dom.grid.innerHTML = _renderFlatSubcat();
    _triggerGridEnterAnim();
    _mountFlatSubcatChrome();
    _bindGridEvents();
    _bindFlatSubcatControls();
    let _psf = dom.pageScroll;
    if (_psf) _psf.classList.add('k-pager-active');
    _recalcPagerHeight();
    _setupFlatSubcatPager();
    return;
  }

  dom.grid.classList.remove('k-grid-flat-subcat');
  _unmountFlatSubcatChrome();

  // Une recherche porte toujours sur tout le catalogue, quel que soit le rayon ouvert.
  const _searchQuery = (dom.searchInput && dom.searchInput.value.trim()) || '';
  const _searching = _searchQuery.length >= 2;

  let list = (state.activeCat === 'all' || _isMobile || _searching)
    ? state.filtered
    : state.activeCat === 'Soldes'
      ? state.filtered.filter(p => (p.promo_pct || 0) > 0)
      : state.filtered.filter(p => _normalizeCat(p.category) === state.activeCat);
  // Compteur univers (avant filtrage sous-cat) — alimente la barre contextuelle desktop.
  const _catCount = list.length;
  if (!_isMobile && !_searching && state.activeSubcat) {
    list = list.filter(p => matchesSubcategory(state.activeCat, state.activeSubcat, p.subcategory));
  }

  if (list.length === 0) {
    dom.grid.classList.remove('k-grid-has-sections', 'k-grid-cat-pager');
    destroyMobilePager();
    let reason;
    if (state.products.length === 0) {
      dom.grid.innerHTML = renderCatalogEmptyState();
      reason = 'catalog';
    } else if (_searching) {
      dom.grid.innerHTML = renderSearchEmptyState(_searchQuery);
      reason = 'search';
    } else {
      dom.grid.innerHTML = renderCategoryEmptyState();
      reason = 'category';
    }
    _bindEmptyStateActions(reason);
    // Empty/search states share the same fixed viewport below the masthead.
    // No category pager or end-bounce listeners are attached to this screen.
    if (_isMobile && dom.pageScroll) {
      dom.pageScroll.classList.add('k-pager-active');
      _recalcPagerVars();
    }
    return;
  }

  const useSections = state.activeCat === 'all' || _isMobile || _searching;

  // ── RECHERCHE ACTIVE : jamais d'équilibrage ──────────────────────────────
  // _balancedPick est un sélecteur de VITRINE : il limite uniquement la
  // densité des catégories riches. Les catégories maigres restent présentes ;
  // une recherche, elle, conserve toujours la liste exhaustive demandée.
  //
  // Mesuré en prod (969 produits, 2026-07-17) — filtre vs rendu :
  //   "chaussure" 15 trouvés → 14 rendus | "football"  10 → 8
  //   "elite"      1 trouvé  →  0 rendus | "elite pro"  1 → 0
  // Soit : plus la recherche est précise, moins le client trouve. Un client
  // cherchant le nom exact d'un produit en stock obtenait une page vide.
  //
  // On conserve le chemin de rendu (useSections pilote renderHomeSections ET
  // tout le pager mobile — le basculer casserait le scroll). On retire
  // uniquement la sélection. render-home-sections.js n'a aucun seuil de
  // section maigre : lui passer la liste entière est sûr.
  let pageItems;
  if (useSections) {
    // Desktop : 16 par section max (4 visibles + 12 révélables via "Voir plus").
    // Mobile : inchangé.
    pageItems = _searching
      ? list
      : (_isMobile ? _balancedPick(list, 160) : _balancedPick(list, 160, 16));
  } else {
    pageItems = list.slice(0, state.pageSize);
  }

  if (useSections) {
    dom.grid.classList.add('k-grid-has-sections');
    // ── Déléguer le rendu des sections à render-home-sections.js ──
    dom.grid.innerHTML = renderHomeSections({
      items:             pageItems,
      allProducts:       state.filtered,
      isMobile:          _isMobile,
      renderCard:        _renderCard,
      normalizeCategory: _normalizeCat,
      arrange:           arrangeProducts,
      isSearching:       _searching,
    });
    _triggerGridEnterAnim();
    _bindGridEvents();
    if (_isMobile) {
      let _ps = dom.pageScroll;
      // Poser --pager-top/--pager-h AVANT k-pager-active (variables CSS requises
      // par le position:fixed du pager). On appelle uniquement _recalcPagerVars()
      // — pas _setupMobilePager() entier — pour ne pas attacher les scroll
      // listeners avant que _setupInfiniteLoop ait stabilisé le DOM.
      if (_ps) _ps.classList.add('k-pager-active');
      dom.grid.classList.add('k-grid-cat-pager');
      requestAnimationFrame(function() {
        _recalcPagerVars();        // mesure APRÈS que le DOM (hero fixe + chips) soit stabilisé
        _setupInfiniteLoop();      // ghost loop : clone Tout à la fin — DOIT être avant _setupMobilePager
        _setupMobilePager();       // listeners scroll/touch — DOM ghost déjà stabilisé
        if (state.activeCat !== 'all') {
          // Une recherche s'affiche sur la page « Tout », où sont tous les résultats.
          const target = _searching ? 'all' : state.activeCat;
          setTimeout(function() { _scrollPagerToCat(target, 'instant'); }, 80);
        }
      });
    } else {
      let _ps2 = dom.pageScroll;
      if (_ps2) _ps2.classList.remove('k-pager-active');
      dom.grid.classList.remove('k-grid-cat-pager');

      // Univers « Tout » : aucune barre contextuelle (rail sous-cat masqué).
      _renderSubcatRail(null);

      // PATCH #233 — late desktop pager cleanup
      requestAnimationFrame(function() {
        destroyMobilePager();
        ensureDesktopScrollOwner();
      });
    }
    _setCatHasMore(false); // vue sections/accueil : pas de pager auto → plancher seul
    return;
  }

  dom.grid.classList.remove('k-grid-has-sections');
  let _ps3 = dom.pageScroll;
  if (_ps3) _ps3.classList.remove('k-pager-active');

  if (!_isMobile) {
    requestAnimationFrame(function() {
      destroyMobilePager();
    });
  }

  // ── Univers desktop (hors "all") : la barre contextuelle sticky
  //    (#k-subcats-wrap, owner home-controller.js) porte titre + compteur +
  //    sous-cats. b-catalog NE rend plus de header/subchips dans la grille
  //    (suppression du doublon — cf. ownership doctrine). La grille = cartes seules.
  if (!_isMobile && state.activeCat && state.activeCat !== 'all') {
    _renderSubcatRail(state.activeCat, { count: _catCount });
  }

  if (pageItems.length === 0) {
    // Catégorie sans produit : message au lieu d'un grand vide avant le footer.
    dom.grid.innerHTML =
      '<div class="k-sec-empty"><span class="k-sec-empty-icon">📦</span>' +
      '<span class="k-sec-empty-msg">Bientôt disponible dans cette catégorie</span></div>';
    _setCatHasMore(false);
  } else {
    dom.grid.innerHTML = pageItems.map(p => renderProductCard(p)).join('');
    // Desktop : réserve la hauteur tant que le pager (sentinel) peut charger plus.
    _setCatHasMore(!_isMobile && list.length > pageItems.length);
  }
  _triggerGridEnterAnim();
  dom.grid.querySelectorAll('.k-card').forEach(card => bindCarouselDots(card));
}

/* ── HELPERS PAGINATION ─────────────────────────────────────────── */

function _balancedPick(list, pageSize, maxPerCat) {
  // Une vitrine peut limiter la densité d'une catégorie riche, mais elle ne
  // doit jamais faire disparaître une catégorie publiable parce qu'elle ne
  // contient que 1, 2 ou 3 produits. Chaque catégorie réelle reste donc une
  // section candidate ; le plafond ne sert qu'à limiter le nombre de cartes
  // préchargées par section.
  const byCat = new Map();
  const order = [];
  for (const p of list) {
    const cat = _normalizeCat(p.category) || 'Autres';
    if (!byCat.has(cat)) { byCat.set(cat, []); order.push(cat); }
    byCat.get(cat).push(p);
  }

  const nCats = Math.max(order.length, 1);
  const basePerCat = Math.max(1, Math.floor(pageSize / nCats));
  let perCat = basePerCat;
  // Cap dur si l'appelant impose un max (ex : 16 cartes/section sur la home desktop).
  if (typeof maxPerCat === 'number' && maxPerCat > 0) {
    perCat = Math.min(perCat, maxPerCat);
  }

  const flat = [];
  for (const cat of order) {
    const arranged = arrangeProducts(byCat.get(cat));
    const take = Math.min(perCat, arranged.length);
    for (let i = 0; i < take; i++) flat.push(arranged[i]);
  }
  return flat;
}

/* ── GRID EVENTS ────────────────────────────────────────────────── */

// Listener délégué unique (installé une seule fois) — résout les bugs de
// re-binding manquant après re-render, doublons, ou cartes injectées plus
// tard. Couvre fav/add/dots/card-click pour tout #k-grid + tout #k-fav-grid.
let _gridDelegationInstalled = false;
function _installGridDelegation() {
  if (_gridDelegationInstalled) return;
  _gridDelegationInstalled = true;

  document.addEventListener('click', function(e) {
    // Restreint aux zones que l'on veut couvrir : #k-grid (catalogue),
    // #k-fav-grid (vue favoris), .k-cat-section (sections desktop).
    const grid = e.target.closest('#k-grid, #k-fav-grid');
    if (!grid) return;

    if (e.target.closest('[data-empty-see-all]')) {
      const allChip = document.querySelector('.k-chip[data-cat="all"]');
      if (allChip) allChip.click();
      return;
    }

    const card = e.target.closest('.k-card');
    if (!card) return;

    // Les cartes du rail Discovery utilisent le shell visuel .k-card mais
    // possèdent leur propre contrat d'ouverture (kind + ref). En particulier,
    // leur CTA est placé dans .k-card-add : la délégation catalogue l'avalait
    // avant que le parcours Service puisse s'ouvrir sur mobile.
    if (card.matches('.k-discovery-canonical-card[data-discovery-kind][data-discovery-ref]')) return;

    // FAV ────────────────────────────────────────────────────────
    const favBtn = e.target.closest('.k-card-fav');
    if (favBtn) {
      e.preventDefault();
      e.stopPropagation();
      const id = favBtn.dataset.fav || card.dataset.id;
      if (id) {
        toggleFav(id, favBtn);
        if (grid.id === 'k-fav-grid') bus.emit('favorites:view-refresh');
      }
      return;
    }

    // ADD / STEPPER ──────────────────────────────────────────────
    const addControl = e.target.closest('.k-card-add');
    if (addControl) {
      e.preventDefault();
      e.stopPropagation();
      const id = addControl.dataset.add || card.dataset.id;
      if (!id) return;
      let actionBtn = e.target.closest('button[data-action]');
      let action = actionBtn?.dataset.action;

      // Compatibilité avec les cartes/tests historiques pendant la migration DOM :
      // le markup canonique utilise de vrais boutons data-action, mais un ancien
      // contrôle vide ou un span .k-add-minus reste interprété sans créer un
      // second moteur de listeners.
      if (!action) {
        const legacyMinus = e.target.closest('.k-add-minus');
        const legacyPlus = e.target.closest('.k-add-plus-ic');
        if (legacyMinus) {
          action = 'decrement';
          actionBtn = legacyMinus;
        } else if (legacyPlus) {
          action = 'increment';
          actionBtn = legacyPlus;
        } else if (!addControl.querySelector('button[data-action]')) {
          action = 'add';
          actionBtn = addControl;
        }
      }

      if (!action) return;
      if (action === 'decrement') {
        quickRemove(id, actionBtn);
      } else if (action === 'review') {
        // Plusieurs lignes variantes ne forment pas un stepper agrégé fiable :
        // chaque +/- doit viser une ligne exacte. Ouvrir le panier permet cette
        // modification sans transformer le contrôle quantité en raccourci PDP.
        openCartWithHighlight(id);
      } else if (addControl.dataset.hasVariants === '1') {
        quickAdd(id, actionBtn, { hasVariants: true });
      } else {
        quickAdd(id, actionBtn);
      }
      return;
    }

    // DOTS / TAB → on ignore (laisse le carousel gérer)
    if (e.target.closest('.k-card-tab') || e.target.closest('.k-card-dots')) return;

    // Click sur la carte → ouvrir modal (sauf après swipe)
    if (card.dataset.justSwiped === '1') return;
    if (card.dataset.id) openModal(card.dataset.id);
  });
}

function _bindGridEvents() {
  _installGridDelegation();

  // bindCarouselDots reste par-carte (touch listeners spécifiques au DOM)
  dom.grid.querySelectorAll('.k-card').forEach(card => bindCarouselDots(card));

  // ── VOIR PLUS — révèle les cartes cachées de la section inline ──
  dom.grid.querySelectorAll('.k-sec-see-more').forEach(btn => {
    if (btn.dataset.bound === '1') return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      const wrap = btn.closest('.k-cat-section');
      if (!wrap) return;
      // Révèle les cartes cachées en retirant le wrapper span invisible
      wrap.querySelectorAll('.k-sec-more-card').forEach(span => {
        const card = span.firstElementChild;
        if (card) {
          span.replaceWith(card);
          bindCarouselDots(card);
        }
      });
      // Masque le bouton "Voir plus" — plus rien à révéler
      btn.closest('.k-sec-see-more-wrap').remove();
    });
  });

  dom.grid.querySelectorAll('.k-sec-see-all').forEach(btn => {
    if (btn.dataset.bound === '1') return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      const cat = btn.dataset.seeCat;
      if (!cat) return;
      setActiveCat(cat);
      $$('.k-chip').forEach(c => c.classList.remove('active'));
      const chip = document.querySelector('.k-chip[data-cat="' + cat + '"]');
      if (chip) { chip.classList.add('active'); centerActiveChip(chip); }
      // Fix: sync subcats rail + sidebar desktop (était absent → orphelins desktop)
      if (isDesktop()) {
        import('./controllers/home-controller.js').then(function(m) {
          m.renderSubcatRail(cat);
        });
        document.querySelectorAll('.k-sidebar-cat').forEach(function(item) {
          item.classList.toggle('is-active', item.dataset.cat === cat);
        });
      }
      scrollPageToTop('smooth');
    });
  });
  if (typeof _renderFloatingIndex === 'function') _renderFloatingIndex();
}

/* ── SCROLL VERS SECTION ────────────────────────────────────────── */

export function scrollToCategorySection(cat) {
  if (!isDesktop() && dom.pageScroll &&
      dom.pageScroll.classList.contains('k-pager-active')) {
    if (!cat || cat === 'all') {
      let _g = document.getElementById('k-grid');
      if (_g) _g.scrollTo({ left: 0, behavior: 'smooth' });
    } else {
      _scrollPagerToCat(cat);
    }
    return;
  }
  if (!cat || cat === 'all') {
    scrollPageToTop('smooth');
    return;
  }
  let anchorId = 'k-sec-' + cat.replace(/[^a-zA-Z0-9]/g, '-');
  let el = document.getElementById(anchorId);
  if (!el) return;
  scroll.scrollingToSection = true;
  scrollPageToElement(el, -8, 'smooth');
  setTimeout(function() { scroll.scrollingToSection = false; }, 700);
}

/* ── CATS & SEARCH ──────────────────────────────────────────────── */

function setupCats() {
  // Délégué à home-controller.js (source unique des interactions catégories)
  _setupHomeController({
    renderGrid,
    scrollPagerToCat:       _scrollPagerToCat,
    scrollToCategorySection,
  });
}

function centerActiveChip(chip) {
  // FIX vérité unique : délégué à home-controller#centerRailChip.
  // Avant : duplication à l'identique → maintenance double et risque de drift.
  // Le bus 'chip:center' (ligne 72), syncRailActiveState et l'appel direct
  // depuis b-cart passent tous par cette même fonction.
  return _centerRailChip(chip);
}

function setupCatSwipeNav() {
  // FIX balayage instable : ne plus poser de listener click ici.
  // setupHomeController fait déjà la sélection + centrage via
  // syncRailActiveState(cat, { center: true }) → centerRailChip.
  // Empilement précédent : 1 listener par chip + 1 délégué ici + le bus
  // 'chip:center' → centerActiveChip = 3 RAF de scrollTo concurrents.
  // Conservé comme no-op pour ne pas casser les imports.
}

/**
 * Restaure state.filtered à la vitrine de la catégorie active (pas tout le
 * catalogue) et re-rend la grille.
 *
 * ── Pourquoi ce helper existe (bug « plus aucune carte après une recherche ») ──
 * `_searching` (renderGrid, ~L399) est dérivé de dom.searchInput.value, alors
 * que la liste rendue vit dans state.filtered. Ces deux sources DOIVENT être
 * remises à zéro ensemble. Le clic sur un résultat du dropdown vidait l'input
 * sans restaurer state.filtered ni re-rendre : au rendu suivant (fermeture de
 * modale, clic catégorie, événement bus), `_searching` repassait à false et
 * _balancedPick() s'appliquait à la liste étroite laissée par la recherche.
 * Or _balancedPick jette toute section < MIN_PER_SECTION (4) et tout reliquat
 * impair → grille VIDE, rafraîchissement obligatoire.
 * Un seul point de restauration, appelé partout où la recherche se termine.
 */
function _resetSearchFilter() {
  state.filtered = [...state.products];
  renderGrid();
}

/* Résultats au clavier : ↑/↓ parcourent, Entrée ouvre, Échap ferme. */
let submittedQuery = null;

function _handleSearchKeys(e) {
  const items = [...dom.searchDrop.querySelectorAll('.k-search-item')];
  if (e.key === 'Escape') {
    dom.searchDrop.classList.remove('open');
    return;
  }
  const current = items.findIndex(item => item.classList.contains('is-active'));
  if (e.key === 'Enter') {
    if (current >= 0) items[current].click();
    else { submittedQuery = dom.searchInput.value.trim(); dom.searchDrop.classList.remove('open'); dom.searchInput.blur(); }
    e.preventDefault();
    return;
  }
  if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || !items.length) return;
  e.preventDefault();
  const next = e.key === 'ArrowDown'
    ? (current + 1) % items.length
    : (current <= 0 ? items.length : current) - 1;
  items.forEach((item, index) => {
    item.classList.toggle('is-active', index === next);
    item.setAttribute('aria-selected', String(index === next));
  });
  dom.searchInput.setAttribute('aria-activedescendant', items[next].id);
  items[next].scrollIntoView?.({ block: 'nearest' });
}

function setupSearch() {
  dom.searchInput.addEventListener('keydown', _handleSearchKeys);
  dom.searchInput.addEventListener('input', () => {
    submittedQuery = null;
    clearTimeout(state.searchTimeout);
    const q = dom.searchInput.value.trim();
    if (q.length < 2) {
      dom.searchDrop.classList.remove('open');
      _resetSearchFilter();
      return;
    }
    state.searchTimeout = setTimeout(() => {
      const results = searchProducts(state.products, q);
      state.filtered = results;
      renderGrid();
      // « Entrée » a déjà rendu la grille : la liste ne doit pas se rouvrir après coup.
      if (submittedQuery !== q) renderSearchDropdown(results.slice(0, 8));
    }, 250);
  });
  // Sur mobile la recherche se replie dès que le champ perd le focus : sans ceci,
  // l'appui sur un résultat la replie avant le clic et rien ne s'ouvre.
  dom.searchDrop.addEventListener('mousedown', (e) => e.preventDefault());
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.k-search')) dom.searchDrop.classList.remove('open');
  });
}

function renderSearchDropdown(results) {
  dom.searchInput.removeAttribute('aria-activedescendant');
  if (!results.length) {
    dom.searchDrop.innerHTML = '<div class="k-search-empty">Aucun résultat<button type="button" class="k-od-search-link" data-on-demand="search">Demander à votre conseiller</button></div>';
    dom.searchDrop.classList.add('open');
    return;
  }
  dom.searchDrop.innerHTML = results.map((p, index) => `
    <div class="k-search-item" id="k-search-item-${index}" role="option" aria-selected="false" data-id="${p.id}">
      <img src="${optimizeImgUrl(p.image_url, 80)}" alt="${sanitize(p.name)}" loading="lazy" decoding="async">
      <div class="k-search-item-info">
        <div class="k-search-item-name">${sanitize(p.emoji || '')} ${sanitize(p.name)}</div>
        <div class="k-search-item-price">${fmtPrice(p.price_kmf)}</div>
      </div>
    </div>
  `).join('');
  dom.searchDrop.classList.add('open');
  dom.searchDrop.querySelectorAll('.k-search-item').forEach(item => {
    item.addEventListener('click', () => {
      const productId = item.dataset.id;
      dom.searchDrop.classList.remove('open');
      dom.searchInput.value = '';
      // Sur mobile, renderGrid() remonte le pager et ses styles de scroll.
      // Le faire AVANT openModal(), qui verrouille ce scroll pour le PDP.
      // Sinon le pager peut neutraliser l'ouverture de la fiche produit.
      _resetSearchFilter();
      dom.searchInput.blur(); // replie la recherche et le clavier
      openModal(productId);
    });
  });
}

export {
  renderPromos, renderGrid, appendNextPage,
  setupCats, setupCatSwipeNav, centerActiveChip, setupSearch,
  loadProducts, _renderCard, updateHeroProductCount,
  renderCatalogEmptyState, renderCategoryEmptyState, renderSearchEmptyState, renderCatalogLoadErrorState,
};

