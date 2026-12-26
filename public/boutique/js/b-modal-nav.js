/**
 * @komerce-arch-lite
 * @role          boutique-b-modal-nav
 * @domain        shared-cart-modal
 * @layer         ui-component
 * @owner         public/boutique/js/b-modal-core.js
 * @purpose       supports public/boutique/js/b-modal-core.js
 * @impact-areas  boutique
 * @version       2026-06
 */
'use strict';

/**
 * @module b-modal-nav
 * @brief Navigation prev/next entre produits dans la modal — extrait de b-modal.js (ARCH-2, PR3).
 *
 * Périmètre :
 *   - navigateModal(direction) : produit suivant/précédent (avec transition animée).
 *   - updateModalNavArrows(list, idx) : compteur (topbar), flèches topbar (desktop) et
 *     flèches latérales de part et d'autre de la photo (mobile, sous sa médiane :
 *     la main ne cache plus le produit).
 *   - Mobile : changement de fiche sans flash (l'ancienne photo couvre la zone jusqu'au
 *     décodage de la nouvelle). Balayer la photo fait défiler les photos du produit ; au-delà
 *     de la dernière, un premier geste annonce le produit voisin, le suivant y passe.
 *
 * Note de découpage (ARCH-2) : la responsabilité « historique / retour catalogue »
 *   reste partiellement dans b-modal.js pour cette PR. Les flags _modalHistoryPushed /
 *   _closingFromPopstate et le handler popstate sont MUTÉS par openModal/closeModal
 *   (un binding importé n'est pas réassignable entre modules), et modalGoBack appelle
 *   closeModal en direct (même sémantique que le bouton X — passer par bus.emit('modal:close')
 *   déclencherait des listeners tiers absents du chemin direct). Ces éléments migreront
 *   avec le core en PR5, où ils redeviennent intra-module.
 *
 * Découplage cycle : navigateModal ouvre via bus.emit('modal:open', { id, pushHistory:false })
 *   au lieu d'appeler openModal directement → ce module n'importe RIEN de b-modal.js.
 *   Le pushHistory:false (pas de nouvelle entrée d'historique sur prev/next) est préservé
 *   par le handler bus.on('modal:open') de b-modal.js, étendu pour relayer pushHistory.
 *
 * Consommateurs : b-modal.js (openModal appelle updateModalNavArrows ; setupModal câble
 *   navigateModal au clavier ←/→ ; navigateModal est ré-exporté pour la surface publique).
 *
 * Dépendances : b-bus.js, b-store.js
 */

import { bus }        from './b-bus.js';
import { state, dom } from './b-store.js';
import { getModalNavList } from './catalog-visible-order.js';
import { optimizeImgUrl, applyProductImageFallback } from './b-utils.js';
import { isDesktop } from './b-scroll-owner.js';

'use strict';

  const VEIL_MAX_MS = 1500;       // réseau lent : on rend la main au chargement normal
  const SWIPE_MIN_PX = 40;        // même seuil que le défilement des photos (b-modal-core.js)
  const EDGE_PX = 24;             // bords réservés au geste retour du système
  const ANNOUNCE_MS = 3500;       // fenêtre pour confirmer le passage par un second geste

  const CHEVRON = { '-1': 'M15 5l-7 7 7 7', 1: 'M9 5l7 7-7 7' };

  const sideArrow = (direction) => document.getElementById(direction < 0 ? 'k-modal-side-prev' : 'k-modal-side-next');

  function createSideArrow(direction) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = direction < 0 ? 'k-modal-side-prev' : 'k-modal-side-next';
    button.className = 'k-modal-side-nav';
    button.dataset.direction = String(direction);
    button.setAttribute('aria-label', direction < 0 ? 'Produit précédent' : 'Produit suivant');
    button.innerHTML = '<img alt="" draggable="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" '
      + `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${CHEVRON[direction]}"/></svg>`;
    button.addEventListener('click', (event) => {
      event.stopPropagation(); // la photo ouvre le plein écran au clic
      navigateModal(direction);
    });
    button.querySelector('img').addEventListener('error', (event) => applyProductImageFallback(event.target));
    return button;
  }

  /** Produit d'où l'on vient par une suggestion : la flèche gauche y ramène avant tout autre voisin. */
  function cameFrom() {
    const id = state.modalHistory?.[state.modalHistory.length - 1];
    return id == null ? null : state.products.find(p => String(p.id) === String(id)) || null;
  }

  const neighbour = (list, currentIdx, direction) =>
    (direction < 0 && cameFrom()) || (currentIdx < 0 ? null : list[currentIdx + direction]) || null;

  /**
   * Flèches mobiles : dans la zone photo, visibles sous 900px seulement (CSS). Elles portent la
   * miniature du produit voisin, pour ne pas se confondre avec « photo suivante ».
   */
  function updateSideArrows(list, currentIdx) {
    const wrap = dom.modal?.querySelector('.k-modal-img-wrap');
    if (!wrap) return;
    for (const direction of [-1, 1]) {
      let button = sideArrow(direction);
      if (!button) {
        button = createSideArrow(direction);
        wrap.appendChild(button);
      }
      const product = neighbour(list, currentIdx, direction);
      button.hidden = list.length <= 1 && !product;
      button.disabled = !product;
      button.classList.remove('is-announced');
      if (!product || isDesktop()) continue;
      const name = product.name || '';
      button.dataset.name = name;
      button.setAttribute('aria-label', `${direction < 0 ? 'Produit précédent' : 'Produit suivant'}${name ? ` : ${name}` : ''}`);
      const thumb = button.querySelector('img');
      thumb.hidden = !product.image_url;
      delete thumb.dataset.kFallbackApplied;
      delete thumb.dataset.kOriginalTried;
      if (product.image_url) thumb.src = optimizeImgUrl(product.image_url, 120);
    }
    setupProductSwipe();
  }

  // ── Boutons ← → dans la topbar de la modal
  /**
   * Met à jour les flèches de navigation produit suivant/précédent.
   * Visible mobile ET desktop (mobile : version compacte, cf. modal-shell.css).
   * @param {number} currentIndex - Index produit dans la liste
   * @param {number} total - Total produits disponibles
   */
  function updateModalNavArrows(list, currentIdx) {
    let navEl = document.getElementById('k-modal-nav');
    if (!navEl) {
      navEl = document.createElement('div');
      navEl.id = 'k-modal-nav';
      // Styles in CSS: #k-modal-nav

      const prevBtn = document.createElement('button');
      prevBtn.id = 'k-modal-prev';
      prevBtn.className = 'k-modal-nav-btn';
      prevBtn.textContent = '‹';
      prevBtn.setAttribute('aria-label', 'Produit précédent');
      prevBtn.title = 'Produit précédent (←)';
      prevBtn.addEventListener('click', () => navigateModal(-1));

      const counter = document.createElement('span');
      counter.id = 'k-modal-nav-pos';      // renommé — évite conflit avec #k-modal-counter (compteur image)
      counter.className = 'k-modal-nav-counter';

      const nextBtn = document.createElement('button');
      nextBtn.id = 'k-modal-next';
      nextBtn.className = 'k-modal-nav-btn';
      nextBtn.textContent = '›';
      nextBtn.setAttribute('aria-label', 'Produit suivant');
      nextBtn.title = 'Produit suivant (→)';
      nextBtn.addEventListener('click', () => navigateModal(1));

      navEl.appendChild(prevBtn);
      navEl.appendChild(counter);
      navEl.appendChild(nextBtn);

      // Insérer dans la topbar à droite du bouton back
      const topbar = dom.modal.querySelector('.k-modal-topbar');
      if (topbar) {
        const right = topbar.querySelector('.k-modal-topbar-right');
        topbar.insertBefore(navEl, right);
      }
    }

    const counter = document.getElementById('k-modal-nav-pos'); // renommé
    const prevBtn = document.getElementById('k-modal-prev');
    const nextBtn = document.getElementById('k-modal-next');

    // P2 pager 1/1 (2026-07) : total <= 1 => aucun produit précédent/suivant
    // possible, le pager n'a pas lieu d'être affiché (il ne réserve alors
    // aucune largeur dans la topbar). total > 1 => affiché normalement.
    updateSideArrows(list, currentIdx);
    const shouldShow = list.length > 1;
    navEl.hidden = !shouldShow;
    navEl.style.display = shouldShow ? '' : 'none';
    if (!shouldShow) return;

    if (counter) counter.textContent = isDesktop()
      ? `${currentIdx + 1}/${list.length}` : `Produit ${currentIdx + 1} sur ${list.length}`;
    if (counter) counter.setAttribute('aria-label', `Produit ${currentIdx + 1} sur ${list.length}`);
    if (prevBtn) prevBtn.classList.toggle('is-disabled', currentIdx <= 0);
    if (nextBtn) nextBtn.classList.toggle('is-disabled', currentIdx >= list.length - 1);
  }

  /**
   * Navigue vers le produit suivant/précédent dans le modal.
   * Maintient une pile d'historique pour le bouton retour.
   * @param {number} direction - +1 (suivant) ou -1 (précédent)
   */
  function navigateModal(direction) {
    if (!state.modalProduct) return;
    const list = getModalNavList(state.modalProduct.id);
    const currentIdx = list.findIndex(p => p.id === state.modalProduct.id);
    if (!isDesktop()) {
      const target = neighbour(list, currentIdx, direction);
      if (!target) return;
      if (direction < 0 && cameFrom()) state.modalHistory.pop();
      else state.modalHistory = [];
      swapProductMobile(target.id);
      const beyond = list.findIndex(p => p.id === target.id);
      if (beyond >= 0) prepareNeighbour(list[beyond + direction]);
      flashCounter();
      return;
    }
    if (currentIdx === -1) return;
    const nextIdx = currentIdx + direction;
    if (nextIdx < 0 || nextIdx >= list.length) return;

    const scrollEl = dom.modal.querySelector('.k-modal-scroll');
    if (scrollEl) {
      scrollEl.style.transition = 'opacity .12s, transform .12s';
      scrollEl.style.opacity = '0';
      scrollEl.style.transform = `translateX(${direction > 0 ? '-24px' : '24px'})`;
      setTimeout(() => {
        bus.emit('modal:open', { id: list[nextIdx].id, pushHistory: false });
        scrollEl.style.transition = 'none';
        scrollEl.style.opacity = '0';
        scrollEl.style.transform = `translateX(${direction > 0 ? '24px' : '-24px'})`;
        requestAnimationFrame(() => requestAnimationFrame(() => {
          scrollEl.style.transition = 'opacity .18s, transform .18s';
          scrollEl.style.opacity = '1';
          scrollEl.style.transform = 'translateX(0)';
        }));
      }, 130);
    } else {
      bus.emit('modal:open', { id: list[nextIdx].id, pushHistory: false });
    }
  }

  /**
   * Mobile : la fiche change tout de suite (des appuis rapides avancent d'autant), et la photo
   * quittée reste posée sur la zone jusqu'à ce que la nouvelle soit prête à peindre.
   */
  function swapProductMobile(id) {
    const wrap = dom.modal.querySelector('.k-modal-img-wrap');
    const current = wrap?.querySelectorAll('.k-modal-slide')[state.carouselIndex || 0];
    let veil = wrap?.querySelector('.k-modal-swap-veil');
    if (!veil && current?.complete && current.naturalWidth) {
      veil = document.createElement('div');
      veil.className = 'k-modal-swap-veil';
      veil.setAttribute('aria-hidden', 'true');
      const image = document.createElement('img');
      image.src = current.currentSrc || current.src;
      image.alt = '';
      veil.appendChild(image);
      wrap.appendChild(veil);
    }
    bus.emit('modal:open', { id, pushHistory: false });
    if (!veil) return;

    const token = String(id);
    veil.dataset.for = token;
    const lift = () => { if (veil.dataset.for === token) veil.remove(); };
    const next = dom.modalImg;
    const ready = next && typeof next.decode === 'function' ? next.decode().catch(() => {}) : Promise.resolve();
    ready.then(lift);
    setTimeout(lift, VEIL_MAX_MS);
  }

  /** Prépare une seule fiche, dans le sens du feuilletage ; jamais en mode économie de données. */
  function prepareNeighbour(product) {
    if (!product || navigator.connection?.saveData) return;
    if (product.image_url) new Image().src = optimizeImgUrl(product.image_url, 800);
    bus.emit('modal:prepare', { id: product.id });
  }

  /** Signale discrètement que le produit, et pas seulement la photo, vient de changer. */
  function flashCounter() {
    const counter = document.getElementById('k-modal-nav-pos');
    if (!counter) return;
    counter.classList.add('is-new');
    setTimeout(() => counter.classList.remove('is-new'), 700);
  }

  let _announceTimer = null;
  function clearAnnounce() {
    clearTimeout(_announceTimer);
    for (const direction of [-1, 1]) sideArrow(direction)?.classList.remove('is-announced');
  }

  /** Premier geste au-delà des photos : annonce. Second, tant que l'annonce est visible : passage. */
  function announceOrPass(direction) {
    const button = sideArrow(direction);
    if (!button || button.disabled || button.hidden) return;
    const announced = button.classList.contains('is-announced');
    clearAnnounce();
    if (announced) { navigateModal(direction); return; }
    button.classList.add('is-announced');
    _announceTimer = setTimeout(clearAnnounce, ANNOUNCE_MS);
  }

  function swipeAllowed(target) {
    if (!target?.closest || isDesktop()) return false;
    if (dom.modal.classList.contains('k-modal--discovery') || dom.modal.classList.contains('k-modal--service')) return false;
    if (target.closest('button, a, input, select, textarea, [role="button"]')) return false;
    return Boolean(target.closest('.k-modal-img-wrap'));
  }

  function setupProductSwipe() {
    const zone = dom.modal?.querySelector('.k-modal-product-zone');
    if (!zone || zone.dataset.productSwipe) return;
    zone.dataset.productSwipe = '1';
    let start = null;
    zone.addEventListener('touchstart', (event) => {
      const touch = event.touches[0];
      const inside = touch.clientX > EDGE_PX && touch.clientX < window.innerWidth - EDGE_PX;
      const zoomed = (window.visualViewport?.scale || 1) > 1.05;
      // Position relevée au départ : b-modal-core.js fait défiler la photo avant notre touchend.
      const index = state.carouselIndex || 0;
      start = event.touches.length === 1 && inside && !zoomed && swipeAllowed(event.target)
        ? { x: touch.clientX, y: touch.clientY, first: index <= 0, last: index >= (state.carouselCount || 1) - 1 } : null;
    }, { passive: true });
    zone.addEventListener('touchcancel', () => { start = null; }, { passive: true });
    zone.addEventListener('touchend', (event) => {
      if (!start) return;
      const { x, y, first, last } = start;
      start = null;
      const dx = event.changedTouches[0].clientX - x;
      const dy = event.changedTouches[0].clientY - y;
      if (Math.abs(dx) <= SWIPE_MIN_PX || Math.abs(dx) <= Math.abs(dy) * 1.8) return;
      const direction = dx < 0 ? 1 : -1;
      if (direction > 0 ? last : first) announceOrPass(direction);
      else clearAnnounce();
    }, { passive: true });
  }

export { updateModalNavArrows, navigateModal };
