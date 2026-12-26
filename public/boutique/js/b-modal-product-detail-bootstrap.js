/**
 * @komerce-arch
 * @role          product-detail-modal-orchestrator
 * @domain        catalog
 * @layer         ui-controller
 * @criticality   high
 * @inputs        modal_lifecycle, product_id, product_detail_v1, responsive_breakpoint, market_context
 * @outputs       shared_modal_selection_state, responsive_product_modal_render
 * @depends       b-bus.js, b-store.js, b-utils.js, b-modal-mobile-product.js, b-modal-desktop-product.js, view-models/modal-selection-model.js, market-context.js
 * @used-by       main.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      docs/doctrine/DOCTRINE_PRODUCT_DETAIL_CONTRACT.md, docs/boutique/BOUTIQUE_MODAL_ARCHITECTURE.md, market_display_matches_buyer_price
 * @impact-areas  product-modal, mobile, desktop, product-detail, sku-selection, market-autonomy
 * @version       2026-09
 */

'use strict';

import { bus } from './b-bus.js';
import { state, dom } from './b-store.js';
import { optimizeImgUrl } from './b-utils.js';
import { OPTION_STATE, createModalSelection, selectModalOption } from './view-models/modal-selection-model.js';
import { isDesktop } from './b-scroll-owner.js';
import {
  clearMobileProductDetailState,
  renderMobileProductDetail,
} from './b-modal-mobile-product.js';
import {
  clearDesktopProductDetailState,
  renderDesktopProductDetail,
} from './b-modal-desktop-product.js';

let _installed = false;
import { currentMarketCode } from './product-store.js';

let _generation = 0;
let _viewportMode = null;
let _resizeTimer = null;

function viewportMode() {
  return isDesktop() ? 'desktop' : 'mobile';
}

function currentProductId() {
  return state.modalProduct ? String(state.modalProduct.id) : null;
}

function clearProductDetailState() {
  clearDesktopProductDetailState();
  clearMobileProductDetailState();
  state.modalDeliverySelection = { requested_transport_rail: null };
}

function transactionalControls() {
  const buyNow = document.getElementById('k-buy-now-btn');
  return [dom.addCartBtn, buyNow, dom.qtyMinus, dom.qtyPlus].filter(Boolean);
}

function lockTransactionalPath() {
  transactionalControls().forEach((control) => { control.disabled = true; });
}

function clearLegacyVariantsPaint() {
  const container = dom.modalVariants || document.getElementById('k-modal-variants');
  if (container) container.innerHTML = '';
}

function renderDetailSkeleton() {
  const container = dom.modalVariants || document.getElementById('k-modal-variants');
  if (!container) return;
  const el = document.createElement('div');
  el.className = 'k-mdm-skeleton';
  el.setAttribute('aria-hidden', 'true');
  el.dataset.mdmSkeleton = '1';
  el.innerHTML =
    '<div class="k-mdm-skeleton-row k-mdm-skeleton-row--short"></div>' +
    '<div class="k-mdm-skeleton-row k-mdm-skeleton-row--chip"></div>' +
    '<div class="k-mdm-skeleton-row k-mdm-skeleton-row--full"></div>';
  container.innerHTML = '';
  container.appendChild(el);
}

function renderDetailUnavailable() {
  const container = dom.modalVariants || document.getElementById('k-modal-variants');
  if (!container) return;
  const el = document.createElement('div');
  el.className = 'k-mdm-detail-error';
  el.dataset.mdmDetailError = '1';
  el.textContent = 'Options et livraison indisponibles — vérifiez votre connexion.';
  container.innerHTML = '';
  container.appendChild(el);
}

// Favori et partage : un seul bouton natif chacun, déplacé (et non cloné) à côté du prix
// sur mobile, sous le pouce et hors de la photo. Les listeners restent attachés au même
// noeud et le breakpoint desktop restitue chacun à son emplacement initial.
function syncFavoritePlacement(mode) {
  const root = dom.modal || document.getElementById('k-modal');
  const favorite = root?.querySelector('#k-modal-fav-btn');
  const target = root?.querySelector(
    mode === 'mobile' ? '.k-modal-price-row' : '.k-modal-name-row'
  );
  if (favorite && target && favorite.parentElement !== target) {
    target.appendChild(favorite);
  }
  const share = root?.querySelector('#k-modal-share-fab');
  const shareTarget = root?.querySelector(mode === 'mobile' ? '.k-modal-price-row' : '.k-modal-img-wrap');
  if (share && shareTarget && share.parentElement !== shareTarget) shareTarget.appendChild(share);
}

function renderResponsiveProductDetail(detail, selection, forceMedia) {
  _viewportMode = viewportMode();
  if (_viewportMode === 'mobile') {
    renderMobileProductDetail(detail, selection, { forceMedia });
  } else {
    renderDesktopProductDetail(detail, selection, { forceMedia });
  }
  syncFavoritePlacement(_viewportMode);
  bus.emit('modal:detail-ready');
}

function syncResponsiveComposition() {
  if (!state.modalOpen || !state.modalProductDetail || !state.modalSelection) return;
  const nextMode = viewportMode();
  if (nextMode === _viewportMode) return;

  renderResponsiveProductDetail(
    state.modalProductDetail,
    state.modalSelection,
    false
  );
  bus.emit('modal:composition-synced');
}

function onViewportResize() {
  clearTimeout(_resizeTimer);
  _resizeTimer = setTimeout(syncResponsiveComposition, 120);
}

// Fiche voisine préparée pendant le feuilletage mobile : elle s'affiche d'un seul tenant.
// Durée courte : prix et stock restent ceux de la minute, et le serveur tranche à l'achat.
const PREPARED_TTL_MS = 60_000;
const _prepared = new Map();

function detailUrl(productId) {
  const marketCode = currentMarketCode();
  const marketQuery = marketCode ? `?market=${encodeURIComponent(marketCode)}` : '';
  return `/api/products/${productId}/detail${marketQuery}`;
}

async function fetchProductDetail(productId) {
  const response = await fetch(detailUrl(productId), { credentials: 'include' });
  if (!response.ok) throw new Error(`Product detail HTTP ${response.status}`);
  return response.json();
}

async function prepareProductDetail(productId) {
  const key = detailUrl(productId);
  if (_prepared.has(key)) return;
  try {
    const detail = await fetchProductDetail(productId);
    _prepared.clear(); // une seule fiche d'avance
    _prepared.set(key, { detail, at: Date.now() });
    const first = detail?.media?.[0]?.url;
    if (first) new Image().src = optimizeImgUrl(first, 800);
  } catch { /* préparation facultative : l'ouverture normale prendra le relais */ }
}

function takePreparedDetail(productId) {
  const key = detailUrl(productId);
  const entry = _prepared.get(key);
  _prepared.delete(key);
  return entry && Date.now() - entry.at < PREPARED_TTL_MS ? entry.detail : null;
}

// Choix du client par produit, le temps de la visite : revenir sur une fiche mobile retrouve
// la couleur et la taille choisies. Rien n'est rejoué si le choix n'est plus disponible.
const _choices = new Map();

function rememberChoice() {
  const id = currentProductId();
  const chosen = state.modalSelection?.selected_options;
  if (id && chosen && Object.keys(chosen).length) _choices.set(id, { ...chosen });
}

function restoreChoice(detail, selection, productId) {
  const chosen = viewportMode() === 'mobile' && _choices.get(productId);
  if (!chosen) return selection;
  return Object.entries(chosen).reduce((current, [key, value]) => {
    const known = current.option_states?.[key]?.some(
      (option) => option.value === value && option.state === OPTION_STATE.AVAILABLE
    );
    return known ? selectModalOption(detail, current, key, value) : current;
  }, selection);
}

async function loadProductDetail(product) {
  if (!product) return;

  const productId = String(product.id);
  const generation = ++_generation;
  clearProductDetailState();
  _viewportMode = null;
  lockTransactionalPath();
  const prepared = takePreparedDetail(productId);
  if (!prepared) renderDetailSkeleton();

  try {
    const detail = prepared || await fetchProductDetail(productId);
    if (generation !== _generation) return;
    if (!state.modalOpen) return;
    if (currentProductId() !== productId) return;

    const selection = restoreChoice(detail, createModalSelection(detail), productId);
    state.modalProductDetail = detail;
    state.modalSelection = selection;
    renderResponsiveProductDetail(detail, selection, true);
  } catch (error) {
    if (generation === _generation && state.modalOpen && currentProductId() === productId) {
      clearLegacyVariantsPaint();
      renderDetailUnavailable();
      lockTransactionalPath();
    }
    console.warn('[Product Detail] contrat modal indisponible:', error?.message || error);
  }
}

export function setupProductDetailModal() {
  if (_installed) return;
  _installed = true;

  bus.on('modal:opened', (product) => {
    syncFavoritePlacement(viewportMode());
    loadProductDetail(product);
  });

  bus.on('modal:selection-rendered', rememberChoice);

  bus.on('modal:prepare', ({ id } = {}) => { if (id != null) prepareProductDetail(String(id)); });

  if (state.modalOpen && state.modalProduct && !state.modalProductDetail) {
    loadProductDetail(state.modalProduct);
  }

  bus.on('modal:closed', () => {
    syncFavoritePlacement('desktop');
    _generation += 1;
    clearTimeout(_resizeTimer);
    _viewportMode = null;
    clearProductDetailState();
  });

  window.addEventListener('resize', onViewportResize, { passive: true });
}

export const _productDetailBootstrapTestApi = Object.freeze({
  renderResponsiveProductDetail,
  syncResponsiveComposition,
});