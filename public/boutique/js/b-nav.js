/**
 * @komerce-arch
 * @role          boutique-nav
 * @domain        boutique
 * @layer         ui-component
 * @criticality   high
 * @inputs        view_requests, bus_events, drawer_state, scroll_state, relais_data
 * @outputs       active_view, drawer_state, infinite_scroll, relais_list
 * @depends       b-bus.js, b-store.js, b-utils.js, b-cart-core.js, b-cart.js, b-checkout.js, b-catalog.js, b-favs.js, b-tracking.js, b-komerce.js, group/group-side-cart.js, b-pager.js, b-scroll-owner.js
 * @used-by       boutique.js
 * @doctrine      navigation_sans_friction, mobile_desktop_coherence
 * @impact-areas  boutique-navigation, view-switching, drawer, infinite-scroll
 * @version       2026-06
 */
'use strict';

/**
 * @module b-nav
 * @brief Navigation — switchView, setupBnav, setupDrawer, setupInfiniteScroll, loadRelais
 *
 * Extrait de b-views.js — refacto v2
 */

import { bus }                           from './b-bus.js';
import { state, dom, $, $$ }            from './b-store.js';
import { apiGet }                        from './b-utils.js';
import { showToast }           from './b-cart-core.js';
import { openCart, closeCart, renderCart, clearCart, loadSharedCart } from './b-cart.js';
import { checkoutCart, closeOrderModal } from './b-checkout.js';
import { renderGrid, appendNextPage }    from './b-catalog.js';
import { renderFavView }                 from './b-favs.js';
import { renderTrackView, renderListsView } from './b-tracking.js';
import { openMonKomerce }                  from './b-komerce.js';
import {
  detectParticipantToken,
} from './group/group-side-cart.js';
import { destroyMobilePager }            from './b-pager.js';
import { scrollPageToTop }               from './b-scroll-owner.js';

'use strict';

/**
 * Branche tous les listeners du drawer panier + modal commande.
 */
export function setupDrawer() {
  // Le bouton panier du header est critique : il doit rester cliquable
  // même si un élément secondaire du drawer manque.
  if (!dom.cartBtn) {
    console.error('[b-nav] setupDrawer : cartBtn manquant');
    return;
  }

  // Anti double-binding si setupDrawer est rappelé après hot reload / re-init.
  if (dom.cartBtn.dataset.drawerBound !== '1') {
    dom.cartBtn.addEventListener('click', () => {
      // Desktop : le side cart est déjà résident et visible. Le clic sur
      // l'avatar devient donc le raccourci utile vers le récapitulatif.
      // Mobile : le drawer reste l'étape nécessaire pour relire/modifier le
      // panier avant de commander. Panier vide : on montre aussi le drawer.
      if (window.innerWidth >= 900 && state.cart.length > 0) checkoutCart();
      else openCart();
    });
    dom.cartBtn.dataset.drawerBound = '1';
  }

  if (dom.cartClose && dom.cartClose.dataset.drawerBound !== '1') {
    dom.cartClose.addEventListener('click', closeCart);
    dom.cartClose.dataset.drawerBound = '1';
  }

  if (dom.cartOverlay && dom.cartOverlay.dataset.drawerBound !== '1') {
    dom.cartOverlay.addEventListener('click', closeCart);
    dom.cartOverlay.dataset.drawerBound = '1';
  }

  if (dom.cartContinue && dom.cartContinue.dataset.drawerBound !== '1') {
    dom.cartContinue.addEventListener('click', closeCart);
    dom.cartContinue.dataset.drawerBound = '1';
  }

  if (dom.cartClear && dom.cartClear.dataset.drawerBound !== '1') {
    dom.cartClear.addEventListener('click', () => {
      if (state.cart.length === 0) return;
      if (!window.confirm('Vider le panier ? Cette action ne peut pas être annulée.')) return;
      clearCart();
      showToast('🗑 Panier vidé');
    });
    dom.cartClear.dataset.drawerBound = '1';
  }


  if (dom.cartCheckout && dom.cartCheckout.dataset.drawerBound !== '1') {
    dom.cartCheckout.addEventListener('click', checkoutCart);
    dom.cartCheckout.dataset.drawerBound = '1';
  }

  loadSharedCart();

  if (dom.orderClose && dom.orderClose.dataset.drawerBound !== '1') {
    dom.orderClose.addEventListener('click', closeOrderModal);
    dom.orderClose.dataset.drawerBound = '1';
  }

  if (dom.orderModal && dom.orderModal.dataset.drawerBound !== '1') {
    dom.orderModal.addEventListener('click', (e) => {
      if (e.target === dom.orderModal) closeOrderModal();
    });
    dom.orderModal.dataset.drawerBound = '1';
  }

  const optionalMissing = [
    ['cartClose', dom.cartClose],
    ['cartOverlay', dom.cartOverlay],
    ['cartContinue', dom.cartContinue],
    ['cartClear', dom.cartClear],
    ['cartCheckout', dom.cartCheckout],
    ['orderClose', dom.orderClose],
    ['orderModal', dom.orderModal],
  ].filter(([, el]) => !el).map(([name]) => name);

  if (optionalMissing.length) {
    console.warn('[b-nav] setupDrawer : éléments optionnels manquants :', optionalMissing.join(', '));
  }
}

/**
 * Active le scroll infini (IntersectionObserver sur sentinel).
 */
export function setupInfiniteScroll() {
  const sentinel = document.createElement('div');
  sentinel.id = 'k-scroll-sentinel';
  const spinner = document.createElement('div');
  spinner.id = 'k-load-more-spinner';
  spinner.className = 'k-load-more-spinner';
  spinner.innerHTML = '<div class="k-spinner k-spinner--sm"></div>';
  const catalogSec = document.getElementById('k-catalog-section');
  if (catalogSec) {
    catalogSec.appendChild(spinner);
    catalogSec.appendChild(sentinel);
  }
  const observer = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting) {
      spinner.classList.add('show');
      setTimeout(() => { appendNextPage(); }, 300);
    }
  }, { rootMargin: '200px' });
  observer.observe(sentinel);
}

/**
 * Bascule entre les vues shop / fav / track.
 * @param {string} tab - 'shop' | 'fav' | 'track'
 */
export function switchView(tab) {
  const wasShop = document.body.classList.contains('k-view-shop');

  // Si on quitte la boutique, détruire le pager mobile AVANT de masquer le DOM.
  // Sinon #k-grid / .k-cat-section / ghost pages / listeners / scrollLeft restent
  // partiellement vivants et perturbent le retour Boutique.
  if (wasShop && tab !== 'shop') {
    destroyMobilePager();
  }

  // BUG-05 (historique) — arrêter le polling groupe dès qu'on quitte l'onglet group.
  // PROMPT_FINAL_IMPLEMENTATION_LISTE_PARTAGEABLE_SIDE_CART (mandat §10, étape 8) :
  // group-render-list.js et son stopPolling() (no-op) sont supprimés — l'onglet
  // 'group' et renderGroupView() ne sont plus jamais atteints. Garde retirée.

  document.body.classList.remove('k-view-shop', 'k-view-fav', 'k-view-track', 'k-view-group', 'k-view-komerce');
  document.body.classList.add('k-view-' + tab);
  const secondaryHome = document.getElementById('k-secondary-home');
  if (secondaryHome) secondaryHome.hidden = tab === 'shop';
  const catalog     = document.getElementById('k-catalog-section');
  const favView     = document.getElementById('k-fav-view');
  const trackView   = document.getElementById('k-track-view');
  const groupView   = document.getElementById('k-group-view');
  const komerceView = document.getElementById('k-komerce-view');
  const heroWrap    = document.getElementById('k-hero-fixed-wrap');
  const pageScroll  = dom.pageScroll;
  const promoSec    = document.getElementById('k-promos-section');
  if (catalog)     catalog.classList.toggle('u-hidden', tab !== 'shop');
  if (favView)     favView.classList.toggle('show', tab === 'fav');
  if (trackView)   trackView.classList.toggle('show', tab === 'track');
  if (groupView)   groupView.classList.toggle('show', tab === 'group');
  if (komerceView) komerceView.classList.toggle('show', tab === 'komerce');
  if (promoSec)    promoSec.classList.toggle('u-hidden', tab !== 'shop');
  if (heroWrap)    heroWrap.classList.toggle('u-hidden', tab !== 'shop');

  // FIX 2026-08-13 (KRF post-6B) : #k-bar-spacer est piloté par un
  // IntersectionObserver posé une seule fois dans hero-bootstrap.js
  // setupDesktop(). Si la barre catégories est "collée" (sticky) au
  // moment où on quitte l'onglet Boutique, le spacer reste à
  // display:block/height:98px alors que #k-hero-fixed-wrap (qui contient
  // la vraie barre) vient d'être masqué juste au-dessus — d'où 98px
  // d'espace mort résiduel sur Favoris/Suivi/Mon Komerce. On le force
  // à display:none dès qu'on n'est plus sur 'shop'.
  if (tab !== 'shop') {
    const barSpacer = document.getElementById('k-bar-spacer');
    if (barSpacer) barSpacer.style.display = 'none';

    // FIX 2026-08-13 (KRF post-6B, suite) : #k-header-spacer porte un style
    // inline posé par index.html (calc(header-h + safe-area), pensé mobile).
    // En desktop, hero.css impose 72px !important mais UNIQUEMENT scopé à
    // body.k-view-shop (cf. hero.css §Direction A/2) pour ne pas doubler la
    // réserve du header sticky sur Favoris/Suivi/Mon Komerce. En quittant
    // 'shop', on retombe donc sur le style inline non pertinent en desktop —
    // on le neutralise ici en JS plutôt que via un second !important CSS
    // (cf. check:important guard). Scopé desktop uniquement : le mobile
    // garde son inline calc() géré séparément par setupMobile() ci-dessus.
    if (window.innerWidth >= 900) {
      const headerSpacer = document.getElementById('k-header-spacer');
      if (headerSpacer) headerSpacer.style.height = '0';
    }
  }

  // Notifier les modules desktop (sidebar, merch cards, promo strip)
  bus.emit('view:changed', tab);

  if (pageScroll) {
    pageScroll.dataset.tab = tab;
    if (tab !== 'shop') {
      // Le vrai nettoyage a déjà été fait par destroyMobilePager().
      // On garde ce garde-fou pour le cas où la vue initiale n'était pas shop.
      pageScroll.style.top = '';
      pageScroll.classList.remove('k-pager-active');
    }
  }

  // Fermer le panier si ouvert
  const cartOverlay = document.getElementById('k-cart-overlay');
  const cartDrawer  = document.getElementById('k-cart-drawer');
  if (cartOverlay) cartOverlay.classList.remove('open');
  if (cartDrawer)  cartDrawer.classList.remove('open');
  document.body.classList.remove('cart-open');

  if (tab === 'shop' && wasShop && document.querySelector('#k-grid .k-card')) {
    // Déjà en boutique (mot Komerce, onglet Boutique) : le catalogue affiché est
    // le bon. Le reconstruire le remélangeait et faisait clignoter les photos.
    // Sur mobile, c'est la page de la catégorie visible qui défile.
    const grid = document.getElementById('k-grid');
    const page = [...grid.children].find((el) =>
      el.classList.contains('k-cat-section') && Math.abs(el.offsetLeft - grid.scrollLeft) < 2);
    if (page?.scrollTop) page.scrollTo({ top: 0, behavior: 'smooth' });
    scrollPageToTop('smooth');
  } else if (tab === 'shop') {
    // Recréer le DOM catalogue une fois la vue Boutique redevenue visible.
    // renderGrid() remontera ensuite le pager mobile via b-catalog.js :
    // _recalcPagerVars → _setupInfiniteLoop → _setupMobilePager.
    requestAnimationFrame(function() {
      renderGrid();
      requestAnimationFrame(function() {
        scrollPageToTop('auto');
      });
    });
  } else {
    scrollPageToTop('smooth');
  }
}

// FIX 2026-07-11 : point d'entrée unique vers l'onglet Suivi, exposé via le
// bus plutôt qu'un import direct — b-checkout.js émettait déjà des appels
// bruts à renderTrackView()/switchView() sans les importer (donc no-op
// silencieux, cf. REX F04p). Un import direct depuis b-checkout.js créerait
// un cycle (b-nav.js importe déjà checkoutCart/closeOrderModal depuis
// b-checkout.js) ; le bus découple proprement les deux sens, dans le même
// esprit qu'ARCH-1 (pill/mini-cart via bus.on('cart:update')).
bus.on('nav:goto-track', (opts) => {
  goTab('track', opts);
});

// Lot 4 — lien discret checkout → Mon Komerce > Mon wallet (§5 : le checkout
// ne devient jamais l'écran de gestion du wallet, il ne fait que pointer).
bus.on('nav:goto-komerce-wallet', () => { openMonKomerce({ focus: 'wallet' }); });
bus.on('komerce:show', () => { activateNavTab('komerce'); switchView('komerce'); });

// PROMPT_FINAL_IMPLEMENTATION_LISTE_PARTAGEABLE_SIDE_CART_V2_D — l'onglet
// L'écouteur bus de l'événement nav:goto-group a été retiré (2026-08) : c'était l'unique
// consommateur du raccourci "Mes listes" de Mon Komerce (b-komerce.js), qui
// redirigeait vers l'onglet Suivi > Listes. Ce raccourci a été supprimé
// (deux entrées pour un seul et même endroit) — Suivi reste l'unique entrée
// vers la bibliothèque de listes, via renderListsView() (js/b-tracking.js)
// ou le deep-link ?tab=group ci-dessous (compat liens existants).

/**
 * Branche la bottom nav mobile + les boutons nav desktop.
 */
// Téléphone : retour et titre sur une seule ligne, les mêmes pour tous les onglets.
const TAB_TITLES = { track: 'Mes commandes', shares: 'Mes partages', fav: 'Mes favoris', komerce: 'Mon Komerce' };

export function activateNavTab(tab) {
  document.querySelectorAll('.k-bnav-item, .k-header-nav-btn').forEach((item) => {
    item.classList.toggle('active', !!tab && item.dataset.tab === tab);
  });
  const title = document.getElementById('k-secondary-title');
  if (title) title.textContent = TAB_TITLES[tab] || '';
}

// G-03 — Onglets dans l'historique : retour Android = onglet précédent, puis Boutique.
// `kTrail` = onglets traversés depuis la Boutique, `kUp` = nombre d'étapes jusqu'à elle.
// Revenir sur un onglet déjà traversé remonte à son étape : jamais d'allers-retours sans fin.
const HISTORY_TABS = new Set(['track', 'shares', 'fav', 'komerce']);
let _currentTab = 'shop';

function showTab(tab, opts) {
  _currentTab = tab;
  if (tab === 'komerce') {
    // Neutraliser d'abord la vue précédente : openMonKomerce() affiche
    // ensuite son propre écran explicatif avant toute identification.
    activateNavTab(null);
    switchView('shop');
    openMonKomerce(opts);
    return;
  }
  activateNavTab(tab);
  if (tab === 'fav')    { renderFavView(); switchView('fav'); return; }
  if (tab === 'track')  { renderTrackView(opts); switchView('track'); return; }
  if (tab === 'shares') { renderListsView(); switchView('track'); return; }
  switchView('shop');
}

function goBackBy(steps) {
  if (steps === 1) history.back();
  else if (steps > 1) history.go(-steps);
}

function goTab(tab, opts) {
  const { kTab, kUp = 0, kTrail = [] } = history.state || {};
  const seen = kTrail.find((step) => step.tab === tab);
  if (seen) goBackBy(kUp - seen.up);
  else if (kTab !== tab) {
    const up = kUp + 1;
    history.pushState({ kTab: tab, kUp: up, kTrail: [...kTrail, { tab, up }] }, '');
  }
  showTab(tab, opts);
}

// Explicit home navigation overrides the tab restored on reload.
function goHome() {
  const nextState = { ...(history.state || {}) };
  const up = nextState.kUp || 0;
  ['kTab', 'kUp', 'kTrail', 'kLayer'].forEach((key) => delete nextState[key]);
  const url = new URL(window.location.href);
  url.searchParams.delete('tab');
  history.replaceState(nextState, '', url.pathname + url.search + url.hash);
  showTab('shop');
  goBackBy(up);
}

export function setupBnav() {
  const secondaryHome = document.getElementById('k-secondary-home-btn');
  if (secondaryHome && secondaryHome.dataset.homeNavBound !== '1') {
    secondaryHome.addEventListener('click', goHome);
    secondaryHome.dataset.homeNavBound = '1';
  }
  const logo = document.querySelector('a.k-logo');
  if (logo && logo.dataset.homeNavBound !== '1') {
    logo.addEventListener('click', event => {
      // Preserve native open-in-new-tab and modified-click behavior.
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey ||
          event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      goHome();
    });
    logo.dataset.homeNavBound = '1';
  }
  const allNavBtns = document.querySelectorAll('.k-bnav-item, .k-header-nav-btn');
  allNavBtns.forEach(item => {
    item.addEventListener('click', () => {
      const tab = item.dataset.tab;
      if (tab === 'cart') { activateNavTab(tab); openCart(); return; }
      if (HISTORY_TABS.has(tab)) { goTab(tab); return; }
      // Boutique depuis un onglet : consommer les étapes traversées, pour que le
      // retour suivant quitte la boutique au lieu de revenir sur un onglet quitté.
      if (history.state?.kTab) goHome();
      else showTab('shop');
    });
  });

  window.addEventListener('popstate', (event) => {
    if (event.state && event.state.kModal) return;             // géré par b-modal-core.js
    if (dom.modalOverlay && dom.modalOverlay.classList.contains('open')) return; // idem
    const target = (event.state && event.state.kTab) || 'shop';
    if (target === _currentTab) return;                        // idempotent
    showTab(target);
  });
}

/**
 * Détecte un token participant dans l'URL au boot et bascule sur l'onglet Groupe.
 * Appelée depuis boutique.js après setupBnav().
 */
export function handleParticipantUrl() {
  const token = detectParticipantToken();
  if (!token) {
    // ── Deep-link ?tab= (hors participant) ──────────────────────────
    // Permet d'ouvrir directement un onglet via l'URL, ex: /boutique/?tab=group
    handleTabDeepLink();
    return;
  }

  // P0 — le lien partagé est une adresse de transport autosuffisante.
  // Ne JAMAIS retirer le token au boot : un WebView WhatsApp peut transmettre
  // son URL courante à Chrome/Safari sans partager son sessionStorage. Si
  // `?p=token` était effacé ici, le handoff inter-navigateur perdrait la seule
  // information permettant de reconstruire la liste côté serveur. On conserve
  // donc volontairement l'URL complète ; replaceState reste sans navigation et
  // préserve le contrat historique du bootstrap.
  try {
    const deepLink = new URL(window.location.href);
    window.history.replaceState({}, '', deepLink.toString());
  } catch (_) {}

  // Lien reçu : la boutique reste affichée, la liste se projette dans le
  // side cart / drawer canonique (mandat §1/§4). Aucun onglet dédié.
  document.querySelectorAll('.k-bnav-item, .k-header-nav-btn').forEach(i => {
    i.classList.remove('active');
  });
  // L3 / P0-3 (mandat §5) — NE PAS activer immédiatement ici. On dépose le
  // token détecté ; b-share-cart.js::install() (appelé juste après dans
  // boutique.js) est l'autorité de boot unique et décide de l'ordre entre
  // ce token URL et restoreSharedCartFromBackend()/mine, pour empêcher les
  // deux activations asynchrones concurrentes qui causaient la race.
  state._pendingParticipantToken = token;
}

/**
 * Deep-link ?tab= : ouvre un onglet depuis l'URL au chargement initial.
 * Ex: /boutique/?tab=group, /boutique/?tab=track, /boutique/?tab=fav
 * Nettoie le paramètre après traitement pour éviter les re-triggers
 * sur back/forward.
 */
function handleTabDeepLink() {
  try {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    if (tab === 'shop') {
      goHome();
      return;
    }
    if (!tab) {
      // G-04 — rechargement sur un onglet (pas de ?tab= dans l'URL) : restaurer
      // l'onglet actif depuis l'entrée d'historique plutôt que de retomber sur
      // la Boutique.
      const kept = history.state && history.state.kTab;
      if (kept && HISTORY_TABS.has(kept)) showTab(kept);
      return;
    }

    // 'wallet' : redirection temporaire (Lot 4 §6) — l'ancien onglet wallet
    // autonome a disparu, tout lien ?tab=wallet encore actif ouvre désormais
    // Mon Komerce > Mon wallet. À retirer si aucun consommateur réel ne
    // justifie plus cette redirection.
    const validTabs = ['track', 'shares', 'group', 'fav', 'komerce', 'wallet'];
    if (!validTabs.includes(tab)) return;
    const resolvedTab =
      tab === 'wallet' ? 'komerce' :
      tab === 'group' ? 'shares' :
      tab;

    // Nettoyer ?tab= de l'URL
    params.delete('tab');
    const qs = params.toString();
    const clean = window.location.pathname + (qs ? '?' + qs : '');
    window.history.replaceState({ kTab: resolvedTab }, '', clean);

    // Activer l'onglet (même chemin que le clic bottom-nav / le retour Android)
    showTab(resolvedTab, resolvedTab === 'komerce' && tab === 'wallet' ? { focus: 'wallet' } : undefined);
  } catch (_) {}
}

/**
 * Charge la liste des relais depuis l'API et la stocke dans state.
 */
export async function loadRelais() {
  try {
    const data = await apiGet('/api/relais/public');
    state.relais = data.relais || data || [];
  } catch (e) {
    state.relais = [];
  }
}
