/**
 * @komerce-arch
 * @role          boutique-ui-utilities
 * @domain        boutique
 * @layer         util
 * @criticality   high
 * @inputs        raw_values, api_paths, product_media, currency_values
 * @outputs       sanitized_html, formatted_values, optimized_images, api_results
 * @depends       b-store.js, fetch
 * @depends-note  Intl
 * @used-by       public/boutique/js/b-cart-core.js, public/boutique/js/b-cart-pill.js, public/boutique/js/b-cart-quote.js, public/boutique/js/b-cart.js, public/boutique/js/b-catalog.js, public/boutique/js/b-checkout-render.js, public/boutique/js/b-checkout.js, public/boutique/js/b-favs.js, public/boutique/js/b-identity.js, public/boutique/js/b-komerce.js, public/boutique/js/b-market-price-format.js, public/boutique/js/b-mini-cart.js, public/boutique/js/b-mobile-money.js, public/boutique/js/b-modal-buybox-shared.js, public/boutique/js/b-modal-core.js, public/boutique/js/b-modal-desktop-product.js, public/boutique/js/b-modal-discovery-detail.js, public/boutique/js/b-modal-mobile-product.js, public/boutique/js/b-modal-product-fields.js, public/boutique/js/b-modal-product.js, public/boutique/js/b-modal-suggestions.js, public/boutique/js/b-nav.js, public/boutique/js/b-notifications.js, public/boutique/js/b-passkey-security.js, public/boutique/js/b-paypal.js, public/boutique/js/b-subcat.js, public/boutique/js/b-tracking.js, public/boutique/js/b-wallet.js, public/boutique/js/b-withdrawals.js, public/boutique/js/boutique.js, public/boutique/js/discovery-inquiry.js, public/boutique/js/group/group-api.js, public/boutique/js/group/group-library-remove.js, public/boutique/js/group/group-side-cart.js, public/boutique/js/local-stock-badge.js, public/boutique/js/main.js, public/boutique/js/render/render-categories.js, public/boutique/js/render/render-discovery-rail.js, public/boutique/js/render/render-home-sections.js, public/boutique/js/render/render-product-card.js, public/boutique/js/view-models/product-card-view-model.js, public/boutique/tests/unit/b-checkout-relay-status.test.js, public/boutique/tests/unit/b-checkout-render.test.js, public/boutique/tests/unit/b-checkout.test.js, public/boutique/tests/unit/b-identity-passkey.test.js, public/boutique/tests/unit/b-identity-recovery.test.js, public/boutique/tests/unit/b-identity.test.js, public/boutique/tests/unit/b-komerce.test.js, public/boutique/tests/unit/b-mobile-money.test.js, public/boutique/tests/unit/b-modal-mobile-product-pdc6-coverage.test.js, public/boutique/tests/unit/b-paypal.test.js, public/boutique/tests/unit/b-tracking-loading-states.test.js, public/boutique/tests/unit/b-tracking.test.js, public/boutique/tests/unit/b-utils-currency-adapter.test.js, public/boutique/tests/unit/b-utils.test.js, public/boutique/tests/unit/b-wallet-loading-states.test.js, public/boutique/tests/unit/b-wallet.test.js, public/boutique/tests/unit/group-side-cart.test.js, public/boutique/tests/unit/render-product-card.test.js
 * @used-by-note  all-boutique-js-modules
 * @doctrine      sanitize_before_render, api_errors_lisibles, prix_lisible
 * @impact-areas  all-boutique, security, catalog, checkout, modal, tracking
 * @version       2026-06
 */
'use strict';

import { dom } from './b-store.js';

/**
 * @module b-utils
 * @brief Helpers purs : image Cloudinary, prix, format, sanitize, carousel.
 *
 * Converti de IIFE → ES module (Phase 1 Option C).
 * Rétro-compatible : expose aussi window.KUtils pour tout code legacy.
 *
 * Usage ES module :
 *   import { fmt, fmtPrice, optimizeImgUrl, sanitize } from './b-utils.js';
 *
 * Usage legacy (window.KUtils) :
 *   const { fmt } = window.KUtils;   ← encore valide pendant la migration
 */
/* global Intl, crypto */

/** Affiche une notification UI temporaire — utilitaire transversal. */
export function showToast(msg, type, duration) {
  type = type || '';
  const message = document.createElement('div');
  message.className = 'k-toast-simple';
  message.textContent = String(msg || '');
  dom.toast.replaceChildren(message);
  dom.toast.className = 'k-toast show' + (type ? ' ' + type : '');
  clearTimeout(dom.toast._t);
  dom.toast._t = setTimeout(() => dom.toast.classList.remove('show'), duration || 2800);
}

/** Annonce destinée aux seuls lecteurs d'écran, sans rien afficher. */
export function announce(msg) {
  let region = document.getElementById('k-announcer');
  if (!region) {
    region = document.createElement('p');
    region.id = 'k-announcer';
    region.className = 'sr-only';
    region.setAttribute('role', 'status');
    document.body.append(region);
  }
  region.textContent = String(msg || '');
}

/* ── TAUX DE CHANGE ─────────────────────────────────────── */
export const _rates    = { EUR: 495, KMF: 1 };
export const _currency = detectCurrency();

/* ── CURRENCY BOUNDARY ADAPTER (P2, freeze 22-08-2026) ──────
   b-utils.js devient un ADAPTER de la Currency Boundary — il ne porte
   plus sa propre logique de conversion (l'ancien _rates ci-dessus reste
   exporté pour compat mais n'est plus lu par fmt()/fmtPrice() en interne).
   La source unique reste currency_parities (P1, DB), transmise en entier
   via GET /api/public/config — jamais une copie locale maintenue à la
   main dans ce fichier. */

let _parities = null;          // Map<currency, eur_rate> — snapshot de P1
let _parityFetchStarted = false;
let _parityFetch = null;

function _kickOffParityFetch() {
  if (_parityFetchStarted) return;
  _parityFetchStarted = true;
  _parityFetch = fetch('/api/public/config', { credentials: 'include' })
    .then(res => (res.ok ? res.json() : Promise.reject(new Error('config indisponible'))))
    .then(cfg => {
      const map = new Map();
      for (const p of (cfg.currency_parities || [])) map.set(p.currency, Number(p.eur_rate));
      _parities = map;
    })
    .catch(() => { /* silencieux — fmt() n'affiche aucun montant tant que ça échoue */ });
}
_kickOffParityFetch(); // démarré au chargement du module, jamais bloquant

/**
 * Promesse à attendre avant le premier rendu des prix hors Comores ;
 * null quand le marché n'a besoin d'aucun taux (KMF).
 */
export function ratesReady() {
  return _resolveMarket().currency === 'KMF' ? null : _parityFetch;
}

function _resolveMarket() {
  const km = typeof window !== 'undefined' ? window.KomerceMarket : null;
  if (!km) return { code: 'KM', currency: 'KMF', minor_unit: 0 };
  const overrideCode = km.getPreviewOverride && km.getPreviewOverride();
  const code = overrideCode || km.DEFAULT || 'KM';
  return (km.getByCode && km.getByCode(code)) || { code: 'KM', currency: 'KMF', minor_unit: 0 };
}

/** Devise du marché courant (KMF aux Comores, XAF au Cameroun et au Congo). */
export function marketCurrency() {
  return _resolveMarket().currency;
}

/**
 * Projette un montant KMF (source, economic-engine) vers targetCurrency —
 * TOUJOURS dérivé via EUR (invariant 9), même formule et mêmes lignes DB
 * que utils/currency.js#projectAmount() côté serveur, jamais un axe direct
 * KMF-XAF recalculé ou stocké côté client.
 * @returns {number|null} null si les parités ne sont pas encore chargées —
 *   l'appelant sait alors retomber sur un affichage KMF sûr.
 */
function _projectKmf(amountKmf, targetCurrency) {
  if (targetCurrency === 'KMF') return amountKmf;
  if (!_parities) return null;
  const kmfRate = _parities.get('KMF');
  const targetRate = _parities.get(targetCurrency);
  if (!kmfRate || !targetRate) return null;
  return (amountKmf / kmfRate) * targetRate;
}

/* ── PHOTOS : VERSION RÉDUITE CHEZ L'HÉBERGEUR ───────────── */

const ALICDN_SIZES = [80, 120, 220, 350, 480, 640, 960];

/** Un réducteur par hébergeur connu ; un hébergeur inconnu garde son URL. */
const IMAGE_RESIZERS = [
  { host: /(^|\.)res\.cloudinary\.com$/, resize: (url, w) => (url.includes('f_auto') ? url
    : url.replace('/upload/', '/upload/f_auto,q_auto' + (w ? ',w_' + w : '') + '/')) },
  { host: /(^|\.)cjdropshipping\.com$/, resize: (url, w) =>
    url + '?x-oss-process=image/resize,w_' + (w || 800) + '/format,webp/quality,q_75' },
  { host: /^ik\.imagekit\.io$/, resize: (url, w) => url + '?tr=w-' + (w || 800) + ',q-75' },
  { host: /(^|\.)alicdn\.com$/, resize: (url, w) => {
    if (!/\/kf\/[^/]+\.(jpe?g|png)$/i.test(url)) return url;
    const size = ALICDN_SIZES.find(candidate => candidate >= (w || 800)) || 960;
    return url + '_' + size + 'x' + size + 'q75.jpg_.webp';
  } },
];

/**
 * Demande à l'hébergeur une photo à la taille affichée.
 * @param {string} url - URL image
 * @param {number} [w]  - Largeur cible en pixels
 * @returns {string} URL réduite, ou l'URL d'origine si l'hébergeur ne sait pas réduire
 */
export function optimizeImgUrl(url, w) {
  const match = /^https?:\/\/([^/?#]+)[^?#]*$/i.exec(url || '');
  if (!match || /\.(gif|svg)$/i.test(url)) return url;
  const provider = IMAGE_RESIZERS.find(({ host }) => host.test(match[1].toLowerCase()));
  return provider ? provider.resize(url, w) : url;
}

/** URL d'origine d'une photo réduite chez un fournisseur, sinon null. */
function _originalImageUrl(src) {
  const original = String(src || '')
    .replace(/\?(x-oss-process|tr)=.*$/, '')
    .replace(/_\d+x\d+q75\.jpg_\.webp$/, '');
  return original && original !== src ? original : null;
}

/**
 * Alias optimizeImgUrl pour les images promos.
 * @param {string} url - URL image
 * @param {number} [w]  - Largeur cible
 * @returns {string} URL optimisée
 */
export function promoImgUrl(url, w) {
  return optimizeImgUrl(url, w);
}

/* ── SÉCURITÉ ────────────────────────────────────────────── */

/**
 * Échappe du HTML pour éviter les injections XSS.
 * @param {string} s - Chaîne à sécuriser
 * @returns {string} HTML échappé
 */
// Tournure française par pays ; un marché absent de la liste rend une chaîne vide.
const MARKET_PLACES = { KM: 'aux Comores', CM: 'au Cameroun', CG: 'au Congo', DJ: 'à Djibouti', YT: 'à Mayotte' };

/** « au Cameroun », « aux Comores »… pour la boutique affichée. */
export function marketPlace() {
  try { return MARKET_PLACES[window.KomerceMarket.get().code] || ''; } catch { return ''; }
}

export function sanitize(s) {
  const div = document.createElement('div');
  div.textContent = s;
  return div.innerHTML;
}

/* ── PRIX & FORMAT ───────────────────────────────────────── */

/**
 * Détecte la devise locale via le fuseau horaire.
 * @returns {'KMF'|'EUR'}
 */
export function detectCurrency() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    if (/Comoro|Mayotte/i.test(tz)) return 'KMF';
  } catch(e) {}
  return 'EUR';
}

/**
 * Formate un montant EXPRIMÉ EN KMF (economic-engine base currency, jamais
 * touchée par ce chantier) pour affichage.
 *
 * SÉMANTIQUE DU 2e ARGUMENT — a changé le 22 août 2026 (P2, Currency
 * Boundary) :
 *
 *   fmt(amount, 'KMF')  'KMF' n'est plus un ordre "force KMF littéral" — il
 *                        devient l'alias "projette vers la devise du MARCHÉ
 *                        COURANT" (résolu via market-context.js, override
 *                        ?market= inclus). Avant l'ouverture de Mayotte/
 *                        Cameroun/Congo, KM était le seul marché existant :
 *                        'KMF' et "marché courant" désignaient la même
 *                        chose par coïncidence, pas par contrat. Les 33
 *                        appels existants de fmt(x, 'KMF') dans ce dépôt
 *                        n'ont PAS été modifiés : ils héritent de ce nouveau
 *                        comportement automatiquement.
 *
 *   fmt(amount, 'EUR')  comportement INCHANGÉ : force EUR, ignore le
 *                        marché — reste un ordre littéral, comme avant.
 *                        Toute devise explicite AUTRE que 'KMF' garde ce
 *                        comportement (ex. b-cart.js, la ligne
 *                        "≈ " + fmt(total, 'EUR') de conversion diaspora,
 *                        continue de fonctionner à l'identique).
 *
 *   fmt(amount)          plus de détection par fuseau horaire — résout le
 *                        marché courant, comme fmt(amount, 'KMF').
 *
 * Repli de sécurité : hors Comores, tant que les parités (P1) ne sont pas
 * chargées, aucun montant n'est affiché ('…'). Jamais de KMF hors KM.
 *
 * @param {number} kmf - Montant en KMF
 * @param {string} [currency] - voir sémantique ci-dessus
 * @returns {string}
 */
export function fmt(kmf, currency) {
  const n = Number(kmf) || 0;

  // Devise explicite ≠ 'KMF' : comportement historique inchangé, jamais de
  // projection marché — un ordre littéral (ex. la ligne "≈ EUR" diaspora).
  if (currency && currency !== 'KMF') {
    const rate = _rates[currency] || 1;
    const val = Math.round(n / rate);
    return val.toLocaleString('fr-FR') + (currency === 'EUR' ? ' €' : ' ' + currency);
  }

  // 'KMF' explicite ou absent : résout le marché courant, projette.
  const market = _resolveMarket();
  const projected = _projectKmf(n, market.currency);

  // Parités pas encore chargées (marché hors Comores) : aucun montant plutôt
  // qu'un montant en KMF montré à un client d'un autre pays.
  if (projected === null) return '…';

  const minorUnit = market.minor_unit || 0;
  const formatted = new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: minorUnit,
    maximumFractionDigits: minorUnit,
  }).format(projected);
  return formatted + ' ' + (market.currency === 'EUR' ? '€' : market.currency);
}

/**
 * Formate un montant EN KMF (source) projeté vers la devise du marché
 * courant — alias de fmt(kmf, 'KMF'). Jusqu'au 22 août 2026, affichait
 * TOUJOURS littéralement 'KMF' sans aucune conversion.
 * @param {number} kmf
 * @returns {string}
 */
export function fmtPrice(kmf) {
  return fmt(kmf, 'KMF');
}


/* ── PRODUIT ─────────────────────────────────────────────── */

/**
 * Fallback image universel — data URI inline, ne dépend d'aucun fichier serveur.
 * Affiche un visuel neutre « Photo à venir ».
 *
 * Pourquoi data URI plutôt que /images/placeholder-product.svg :
 *   · Cloudinary peut renvoyer HTTP 200 avec sa propre image d'erreur
 *     (une petite icône cassée) → onerror ne se déclenche jamais, la vraie
 *     URL du serveur n'est jamais atteinte.
 *   · Un data URI est chargé immédiatement depuis la mémoire, sans requête
 *     réseau, sans possibilité d'échec.
 */
export const PRODUCT_IMAGE_FALLBACK_URL = (() => {
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">',
    '<rect width="64" height="64" fill="#f3f6e6"/>',
    '<g fill="none" stroke="#2a7a3e" stroke-width="2" stroke-linejoin="round" opacity=".55">',
    '<rect x="19" y="17" width="26" height="20" rx="3"/><circle cx="27" cy="24" r="2.5"/>',
    '<path d="m20 35 8-7 5 4 4-4 8 7"/></g>',
    '<text x="32" y="48" text-anchor="middle" font-size="5" fill="#33503c"',
    ' font-family="system-ui,sans-serif">Photo à venir</text>',
    '</svg>',
  ].join('');
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
})();

/**
 * Applique le fallback sur une instance IMG existante.
 * Garde le marqueur kFallbackApplied pour éviter toute boucle.
 */
export function applyProductImageFallback(image) {
  if (!image || image.dataset?.kFallbackApplied === '1') return false;
  // Version réduite refusée par l'hébergeur : retenter une fois l'original.
  const original = image.dataset.kOriginalTried === '1' ? null : _originalImageUrl(image.src);
  if (original) {
    image.dataset.kOriginalTried = '1';
    image.src = original;
    return true;
  }
  image.dataset.kFallbackApplied = '1';
  image.removeAttribute('srcset');
  image.alt = '';
  image.classList.add('is-image-fallback');
  image.src = PRODUCT_IMAGE_FALLBACK_URL;
  return true;
}

/**
 * Marqueur HTML : en cas d'échec, retire l'image et pose `is-img-error` sur son
 * conteneur, dont le CSS révèle le pictogramme de repli.
 * @param {string} [hostSelector] - conteneur à marquer
 */
export function imageRemoveOnErrorAttr(hostSelector) {
  return 'data-k-remove-on-error="' + (hostSelector || '') + '"';
}

function _removeFailedImage(image) {
  const hostSelector = image.dataset.kRemoveOnError;
  if (hostSelector) image.closest(hostSelector)?.classList.add('is-img-error');
  image.remove();
}

/**
 * Marqueur HTML pour les images produit gérées par le fallback canonique.
 *
 * IMPORTANT CSP : aucun onload/onerror inline. Les événements load/error
 * sont capturés une seule fois au niveau document, y compris pour les
 * cartes injectées dynamiquement après le boot.
 */
const MIN_DIM = 16;

export function productImageFallbackAttr() {
  return 'data-k-product-image="1"';
}

function _isManagedProductImage(target) {
  return Boolean(
    target &&
    target.tagName === 'IMG' &&
    target.dataset?.kProductImage === '1'
  );
}

function _validateProductImage(image) {
  if (!_isManagedProductImage(image) || image.dataset.kFallbackApplied === '1') return;
  if (image.naturalWidth < MIN_DIM || image.naturalHeight < MIN_DIM) {
    applyProductImageFallback(image);
  }
}

function _installProductImageFallbackDelegation() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (!root || root.dataset.kProductImageFallbackBound === '1') return;
  root.dataset.kProductImageFallbackBound = '1';

  document.addEventListener('error', (event) => {
    if (event.target?.dataset?.kRemoveOnError !== undefined) _removeFailedImage(event.target);
    else if (_isManagedProductImage(event.target)) applyProductImageFallback(event.target);
  }, true);

  document.addEventListener('load', (event) => {
    const image = event.target;
    if (image?.dataset?.kRemoveOnError !== undefined && image.naturalWidth < MIN_DIM) _removeFailedImage(image);
    else if (_isManagedProductImage(image)) _validateProductImage(image);
  }, true);
}

_installProductImageFallbackDelegation();

/**
 * Retourne l'emoji associé à un produit.
 * @param {Object} p - Objet produit
 * @returns {string} Emoji ou '📦'
 */
export function productEmoji(p) {
  return p.emoji || '📦';
}

/**
 * Génère une clé d'idempotence UUID v4.
 * @returns {string} UUID
 */
export function genIdempotencyKey() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

/* ── CAROUSEL PRODUIT ────────────────────────────────────── */

/**
 * Génère le HTML du carousel d'images d'un produit.
 * @param {Object} p      - Objet produit (images, image_url, name)
 * @param {number} [width=400] - Largeur cible Cloudinary
 * @returns {string} HTML du carousel avec dots
 */
export function renderProductCarousel(p, width) {
  width = width || 400;
  let imgs = [];
  if (p.images) {
    try { imgs = typeof p.images === 'string' ? JSON.parse(p.images) : p.images; }
    catch(_) { imgs = []; }
  }
  if (Array.isArray(imgs)) {
    const seen = new Set();
    imgs = imgs.filter((src) => {
      const key = String(src || '').trim();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  if (!Array.isArray(imgs) || imgs.length === 0) {
    imgs = p.image_url ? [p.image_url] : [];
  }
  if (!imgs.length) {
    return `<img class="k-card-img is-image-fallback" src="${PRODUCT_IMAGE_FALLBACK_URL}" alt="" loading="lazy" decoding="async">`;
  }
  const slides = imgs.map((src, i) =>
    `<div class="k-card-slide"><img class="k-card-slide-img" src="${optimizeImgUrl(src, width)}" alt="" loading="lazy" decoding="async" ${productImageFallbackAttr()}></div>`
  ).join('');
  const dots = imgs.length > 1
    ? `<div class="k-card-dots">${imgs.map((_, i) => `<span class="k-card-dot${i === 0 ? ' active' : ''}"></span>`).join('')}</div>`
    : '';
  return `<div class="k-card-carousel">${slides}</div>${dots}`;
}

/**
 * Bind les dots de navigation sur un carousel de carte produit.
 * Gère scroll, touch et mouse pour sync dots + flag justSwiped.
 * @param {Element} card - Élément .k-card contenant le carousel
 */
export function bindCarouselDots(card) {
  const carousel = card.querySelector('.k-card-carousel');
  const dots      = card.querySelectorAll('.k-card-dot');
  if (!carousel || carousel.dataset.bound) return;
  carousel.dataset.bound = '1';
  if (dots.length > 1) {
    let raf = null;
    carousel.addEventListener('scroll', () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = null;
        const idx = Math.round(carousel.scrollLeft / carousel.clientWidth);
        dots.forEach((d, i) => d.classList.toggle('active', i === idx));
      });
    }, { passive: true });
  }
  let sx = 0, sy = 0, moved = false;
  const onStart = (e) => { const t = e.touches ? e.touches[0] : e; sx = t.clientX; sy = t.clientY; moved = false; };
  const onMove  = (e) => { const t = e.touches ? e.touches[0] : e; if (Math.abs(t.clientX - sx) > 10 || Math.abs(t.clientY - sy) > 10) moved = true; };
  const onEnd   = ()  => { if (moved) { card.dataset.justSwiped = '1'; setTimeout(() => delete card.dataset.justSwiped, 250); } };
  carousel.addEventListener('touchstart', onStart, { passive: true });
  carousel.addEventListener('touchmove',  onMove,  { passive: true });
  carousel.addEventListener('touchend',   onEnd,   { passive: true });
  carousel.addEventListener('mousedown',  onStart);
  carousel.addEventListener('mousemove',  (e) => { if (e.buttons) onMove(e); });
  carousel.addEventListener('mouseup',    onEnd);
}

// ── API helpers (wrappers around window.K.request) ──
function _assertApi() {
  if (!window.K?.request) throw new Error('[Komerce] komerce-api.js manquant ou en erreur');
}

/**
 * ARCH-4 : accès centralisé et guardé à l'API globale K.
 * Tous les modules qui ont besoin de K doivent passer par getAPI()
 * plutôt que d'accéder directement à window.K — permet de détecter
 * les usages avant que komerce-api.js soit chargé.
 * @returns {typeof K} L'instance K
 * @throws {Error} Si K n'est pas encore disponible
 */
function getAPI() {
  if (typeof K === 'undefined' || !K) {
    throw new Error('[Komerce] komerce-api.js non chargé — getAPI() appelé trop tôt');
  }
  return K;
}

/**
 * GET via la couche centrale K.request.
 * @param {string} path
 * @param {{signal?: AbortSignal, timeoutMs?: number, retries?: number}} [options]
 *   FIX 2026-07-10 : les options (signal, timeoutMs) sont désormais TRANSMISES
 *   à K.request — avant, apiGet(path) les ignorait silencieusement et les
 *   AbortController posés côté checkout n'avaient aucun effet.
 */
export function apiGet(path, options) {
  _assertApi();
  const opts = options || {};
  const retries = Number.isFinite(opts.retries) ? opts.retries : 2;
  return window.K.request(path, 'GET', null, retries, opts);
}

/** Télécharge un fichier privé via la session httpOnly courante. */
export function apiDownload(path, options) {
  _assertApi();
  return window.K.download(path, options || {});
}
export function apiPost(path, body, options) {
  _assertApi();
  const opts = options || {};
  const retries = Number.isFinite(opts.retries) ? opts.retries : 2;
  return window.K.request(path, 'POST', body || null, retries, opts);
}
/**
 * PUT via la couche centrale K.request.
 * Lot 4 (Mon Komerce) : nécessaire pour PUT /api/auth/me (Mes informations,
 * Mes préférences). Par défaut retries: 0 — une requête PUT mute un état
 * serveur, on ne la rejoue pas silencieusement comme un GET.
 */
export function apiPut(path, body, options) {
  _assertApi();
  const opts = options || {};
  const retries = Number.isFinite(opts.retries) ? opts.retries : 0;
  return window.K.request(path, 'PUT', body || null, retries, opts);
}
/**
 * DELETE via la couche centrale K.request.
 * Lot 5 (retrait exceptionnel) : nécessaire pour
 * DELETE /api/auth/me/pickup-authorization. Retries: 0 par défaut, même
 * doctrine que apiPut — une DELETE mute un état serveur.
 */
export function apiDelete(path, options) {
  _assertApi();
  const opts = options || {};
  const retries = Number.isFinite(opts.retries) ? opts.retries : 0;
  return window.K.request(path, 'DELETE', null, retries, opts);
}
/* ── COMPAT LEGACY window.KUtils ─────────────────────────── */
// Conservé pendant la migration pour tout code qui consomme window.KUtils
// À supprimer quand boutique.js sera entièrement migré en ES module (Phase 7)
if (typeof window !== 'undefined') {
  window.KUtils = {
    optimizeImgUrl,
    sanitize,
    promoImgUrl,
    renderProductCarousel,
    bindCarouselDots,
    detectCurrency,
    fmt,
    fmtPrice,
    productEmoji,
    genIdempotencyKey,
    _currency,
    _rates,
  };
}

// ── Utilitaire XSS — FRESH-061 ───────────────────────────────────────────────
// Échapper les données utilisateur avant injection dans innerHTML.
// Usage : el.innerHTML = `<p>${escHtml(userInput)}</p>`;
// Préférer textContent pour les nœuds texte simples.
if (typeof window !== 'undefined' && !window.escHtml) {
  window.escHtml = function escHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };
}
