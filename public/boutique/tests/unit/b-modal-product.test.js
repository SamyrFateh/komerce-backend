'use strict';


/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
/**
 * tests/unit/b-modal-product.test.js
 *
 * Module #2 (suite) du plan d'attaque frontend — js/b-modal-product.js (678L), 0%.
 *
 * Module léger (seules dépendances : b-bus, b-store, b-utils — aucun cycle
 * avec b-modal-core.js), ce qui permet une couverture large sans mocking
 * lourd.
 *
 * Périmètre couvert :
 *   - buildCarouselSlides (slides, dots vs compteur >5 images, miniatures desktop)
 *   - goToSlide (borne, sync dots/miniatures/compteur, bus carousel:changed)
 *   - _syncScrollPadding (LOT N-1 : source unique --k-modal-cta-h, statique vs fallback fixed)
 *   - setupModalFAB / hideModalFAB (topbar enrichie, cleanup observers)
 *   - openSizeGuide / closeSizeGuide (overlay, onglets, fermeture croix/backdrop/Escape)
 *
 * PDC-6 : _renderVariants et ses helpers (intelligence produit legacy) ont
 *   été supprimés de b-modal-product.js ; leur couverture est retirée ici.
 *
 * state/dom/bus viennent des vrais b-store.js/b-bus.js. b-utils.js est mocké
 * (fonctions pures de formatage, comme dans les lots précédents).
 */

jest.mock('../../js/b-utils.js', () => ({
  optimizeImgUrl: jest.fn((url) => url),
  fmtPrice: jest.fn((n) => String(n) + ' KMF'),
  applyProductImageFallback: jest.fn(),
}));

const { state, dom } = require('../../js/b-store.js');
const { bus } = require('../../js/b-bus.js');

const {
  buildCarouselSlides, goToSlide, openSizeGuide, closeSizeGuide,
  _syncScrollPadding,
  setupModalFAB, hideModalFAB, syncEnrichedTopbarProduct,
} = require('../../js/b-modal-product.js');

function makeProduct(overrides) {
  // image_url est le média canonique/curaté (celui de la carte) : par défaut
  // il correspond au premier élément de `images` quand une galerie est
  // fournie, comme en production, sauf si le test override explicitement
  // image_url (ex. pour tester le fallback ou une désynchronisation).
  const defaultImageUrl = overrides && Array.isArray(overrides.images) && overrides.images.length
    ? overrides.images.find(Boolean) || 'img1.jpg'
    : 'img1.jpg';
  return Object.assign({
    id: 1, name: 'Riz basmati 5kg', price_kmf: 5000, image_url: defaultImageUrl,
  }, overrides);
}

function resetDom() {
  document.body.innerHTML = '';
  document.documentElement.style.cssText = '';

  dom.modalCarouselTrack = document.createElement('div');
  dom.modalDots = document.createElement('div');
  dom.modal = document.createElement('div');
  dom.modal.id = 'k-modal';
  const imgWrap = document.createElement('div');
  imgWrap.className = 'k-modal-img-wrap';
  dom.modal.appendChild(imgWrap);
  const info = document.createElement('div');
  info.className = 'k-modal-info';
  dom.modal.appendChild(info);
  dom.modalVariants = document.createElement('div');
  dom.modalPrice = document.createElement('div');
  document.body.appendChild(dom.modal);
  document.body.appendChild(document.createElement('div')).id = 'unused';
}

describe('b-modal-product', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetDom();
    state.carouselIndex = 0;
    state.carouselCount = 1;
    state.modalProduct = null;
    state.modalIdentityProjection = null;
    state._fabObserver = null;
    state._topbarObserver = null;
  });

  describe('buildCarouselSlides', () => {
    it('une seule image → 1 slide, pas de dots, pas de miniatures', () => {
      buildCarouselSlides(makeProduct({ image_url: 'a.jpg' }));
      expect(dom.modalCarouselTrack.querySelectorAll('.k-modal-slide')).toHaveLength(1);
      expect(dom.modalDots.querySelectorAll('.k-modal-dot')).toHaveLength(0);
      expect(dom.modal.querySelector('.k-modal-thumbs')).toBeNull();
      expect(dom.modal.querySelectorAll('.k-modal-carousel-handle')).toHaveLength(0);
      expect(state.carouselCount).toBe(1);
    });

    it('plusieurs images (≤5) → un dot par image, le premier actif, miniatures créées', () => {
      buildCarouselSlides(makeProduct({ images: ['a.jpg', 'b.jpg', 'c.jpg'] }));
      const dots = dom.modalDots.querySelectorAll('.k-modal-dot');
      expect(dots).toHaveLength(3);
      expect(dots[0].classList.contains('is-active')).toBe(true);
      expect(dom.modal.querySelectorAll('.k-modal-thumb')).toHaveLength(3);
      const handles = dom.modal.querySelectorAll('.k-modal-carousel-handle');
      expect(handles).toHaveLength(2);
      expect(dom.modal.querySelector('.k-modal-carousel-handle--prev').disabled).toBe(true);
      expect(dom.modal.querySelector('.k-modal-carousel-handle--next').disabled).toBe(false);
      expect(state.carouselCount).toBe(3);
    });

    it('plus de 5 images → compteur "1/N" visible au lieu des dots', () => {
      const images = Array.from({ length: 8 }, (_, i) => `img${i}.jpg`);
      buildCarouselSlides(makeProduct({ images }));
      expect(dom.modalDots.querySelectorAll('.k-modal-dot')).toHaveLength(0);
      const counter = dom.modal.querySelector('.k-modal-counter');
      expect(counter.textContent).toBe('1/8');
      expect(counter.classList.contains('is-visible')).toBe(true);
    });

    it('filtre les images falsy et retombe sur image_url si `images` est vide', () => {
      buildCarouselSlides(makeProduct({ images: [null, ''], image_url: 'fallback.jpg' }));
      const slides = dom.modalCarouselTrack.querySelectorAll('.k-modal-slide');
      expect(slides).toHaveLength(1);
      expect(slides[0].src).toContain('fallback.jpg');
    });

    it('clic sur un dot appelle goToSlide (délègue au module lui-même)', () => {
      buildCarouselSlides(makeProduct({ images: ['a.jpg', 'b.jpg'] }));
      const dots = dom.modalDots.querySelectorAll('.k-modal-dot');
      dots[1].click();
      expect(state.carouselIndex).toBe(1);
    });

    // ── MDM-9 : data-gallery-mode et data-media-count ────────────
    it('MDM-9 — une seule image → data-gallery-mode="single", data-media-count="1"', () => {
      buildCarouselSlides(makeProduct({ image_url: 'single.jpg' }));
      const wrap = dom.modal.querySelector('.k-modal-img-wrap');
      expect(wrap.dataset.galleryMode).toBe('single');
      expect(wrap.dataset.mediaCount).toBe('1');
    });

    it('MDM-9 — plusieurs images → data-gallery-mode="multiple", data-media-count correct', () => {
      buildCarouselSlides(makeProduct({ images: ['a.jpg', 'b.jpg', 'c.jpg'] }));
      const wrap = dom.modal.querySelector('.k-modal-img-wrap');
      expect(wrap.dataset.galleryMode).toBe('multiple');
      expect(wrap.dataset.mediaCount).toBe('3');
    });

    it('MDM-9 — rebuild multiple ne change pas le mode si même nombre d\'images', () => {
      buildCarouselSlides(makeProduct({ images: ['a.jpg', 'b.jpg'] }));
      buildCarouselSlides(makeProduct({ images: ['c.jpg', 'd.jpg'] }));
      const wrap = dom.modal.querySelector('.k-modal-img-wrap');
      expect(wrap.dataset.galleryMode).toBe('multiple');
      expect(wrap.dataset.mediaCount).toBe('2');
      // Pas de duplication
      expect(dom.modalCarouselTrack.querySelectorAll('.k-modal-slide')).toHaveLength(2);
      expect(dom.modalDots.querySelectorAll('.k-modal-dot')).toHaveLength(2);
    });

    it('MDM-9 — passage de multiple à single met à jour le mode', () => {
      buildCarouselSlides(makeProduct({ images: ['a.jpg', 'b.jpg'] }));
      expect(dom.modal.querySelector('.k-modal-img-wrap').dataset.galleryMode).toBe('multiple');
      buildCarouselSlides(makeProduct({ image_url: 'only.jpg' }));
      expect(dom.modal.querySelector('.k-modal-img-wrap').dataset.galleryMode).toBe('single');
      expect(dom.modal.querySelector('.k-modal-img-wrap').dataset.mediaCount).toBe('1');
    });

    it('MDM-9 — mode multiple nettoie --k-modal-subject-scale', () => {
      const wrap = dom.modal.querySelector('.k-modal-img-wrap');
      wrap.style.setProperty('--k-modal-subject-scale', '1.3');
      buildCarouselSlides(makeProduct({ images: ['a.jpg', 'b.jpg'] }));
      expect(wrap.style.getPropertyValue('--k-modal-subject-scale')).toBe('');
    });
  });

  it('« Photo illustrative » suit la photo affichée et ne survit pas au produit suivant', () => {
    const wrap = dom.modal.querySelector('.k-modal-img-wrap');
    const flagged = () => wrap.classList.contains('is-illustrative');
    buildCarouselSlides(makeProduct({ images: ['a.jpg', 'b.jpg'] }));
    state.carouselIllustrative = [false, true];
    goToSlide(1);
    expect(flagged()).toBe(true);
    goToSlide(0);
    expect(flagged()).toBe(false);
    goToSlide(1);
    buildCarouselSlides(makeProduct({ images: ['c.jpg', 'd.jpg'] }));
    expect(flagged()).toBe(false);
  });

  describe('goToSlide', () => {
    beforeEach(() => {
      buildCarouselSlides(makeProduct({ images: ['a.jpg', 'b.jpg', 'c.jpg'] }));
    });

    it('index hors bornes (négatif ou ≥ count) → ignoré', () => {
      goToSlide(-1);
      expect(state.carouselIndex).toBe(0);
      goToSlide(99);
      expect(state.carouselIndex).toBe(0);
    });

    it('index valide → met à jour carouselIndex, sync dots/miniatures/compteur, transform du track', () => {
      goToSlide(2);
      expect(state.carouselIndex).toBe(2);
      expect(dom.modalCarouselTrack.style.transform).toBe('translateX(-200%)');
      const dots = dom.modalDots.querySelectorAll('.k-modal-dot');
      expect(dots[2].classList.contains('is-active')).toBe(true);
      expect(dots[0].classList.contains('is-active')).toBe(false);
      const thumbs = dom.modal.querySelectorAll('.k-modal-thumb');
      expect(thumbs[2].classList.contains('is-active')).toBe(true);
    });

    it('les poignées reflètent les bornes du carousel', () => {
      const prev = dom.modal.querySelector('.k-modal-carousel-handle--prev');
      const next = dom.modal.querySelector('.k-modal-carousel-handle--next');

      expect(prev.disabled).toBe(true);
      expect(next.disabled).toBe(false);

      goToSlide(2);

      expect(prev.disabled).toBe(false);
      expect(next.disabled).toBe(true);

      goToSlide(0);

      expect(prev.disabled).toBe(true);
      expect(next.disabled).toBe(false);
    });

    it('les poignées précédent/suivant pilotent le carousel canonique', () => {
      const prev = dom.modal.querySelector('.k-modal-carousel-handle--prev');
      const next = dom.modal.querySelector('.k-modal-carousel-handle--next');

      next.click();
      expect(state.carouselIndex).toBe(1);

      prev.click();
      expect(state.carouselIndex).toBe(0);
    });

    it('émet bus "carousel:changed" avec l\'index', () => {
      const spy = jest.spyOn(bus, 'emit');
      goToSlide(1);
      expect(spy).toHaveBeenCalledWith('carousel:changed', 1);
      spy.mockRestore();
    });
  });

  describe('_syncScrollPadding (LOT N-1 — source unique --k-modal-cta-h)', () => {
    it('sans .k-modal-actions dans le DOM → ne throw pas, ne pose rien', () => {
      expect(() => _syncScrollPadding()).not.toThrow();
      expect(document.documentElement.style.getPropertyValue('--k-modal-cta-h')).toBe('');
    });

    it('.k-modal-actions enfant direct de #k-modal (statique) → --k-modal-cta-h = 0px, quel que soit le viewport', () => {
      const actions = document.createElement('div');
      actions.className = 'k-modal-actions';
      dom.modal.appendChild(actions); // enfant DIRECT → architecture statique

      window.innerWidth = 1200; // LOT N-1 : la variable n'est plus gatée par innerWidth
      _syncScrollPadding();
      expect(document.documentElement.style.getPropertyValue('--k-modal-cta-h')).toBe('0px');
    });

    it('.k-modal-actions PAS enfant direct (fallback position:fixed) → --k-modal-cta-h = hauteur mesurée', () => {
      const wrapper = document.createElement('div');
      dom.modal.appendChild(wrapper);
      const actions = document.createElement('div');
      actions.className = 'k-modal-actions';
      wrapper.appendChild(actions); // PAS enfant direct de #k-modal → fallback fixed
      Object.defineProperty(actions, 'offsetHeight', { value: 149, configurable: true });

      window.innerWidth = 360;
      _syncScrollPadding();
      expect(document.documentElement.style.getPropertyValue('--k-modal-cta-h')).toBe('149px');
    });

    // [MDM-8 phase 2] Les 3 tests "debug --k-vh" ont été retirés avec le code
    // qu'ils couvraient : c'était un bloc de debug temporaire conditionné par
    // ?debugvh=1, dont le commentaire disait explicitement "à retirer une
    // fois le fix --k-vh validé sur device" — --k-vh n'existe déjà plus nulle
    // part en CSS (confirmé par grep), c'était un vestige de debug, pas un
    // mécanisme actif (audit MDM8_AUDIT_PHASE1.md §1.4/§1.5).

    it("branche une seule fois le ResizeObserver par appel (pas d'accumulation sur ouvertures répétées)", () => {
      const actions = document.createElement('div');
      actions.className = 'k-modal-actions';
      dom.modal.appendChild(actions);

      const disconnectSpy = jest.fn();
      const observeSpy = jest.fn();
      global.ResizeObserver = jest.fn().mockImplementation(function () {
        this.disconnect = disconnectSpy;
        this.observe = observeSpy;
      });

      _syncScrollPadding();
      _syncScrollPadding();
      expect(global.ResizeObserver).toHaveBeenCalledTimes(2);
      expect(disconnectSpy).toHaveBeenCalledTimes(1); // le 2e appel déconnecte le 1er observer
      expect(observeSpy).toHaveBeenCalledTimes(2);
      delete global.ResizeObserver;
    });
  });

  describe('setupModalFAB (topbar enrichie)', () => {
    function addTopbar() {
      const modalEl = document.getElementById('k-modal');
      const topbar = document.createElement('div');
      topbar.className = 'k-modal-topbar';
      modalEl.appendChild(topbar);
      return topbar;
    }

    it('sans #k-modal-topbar ou sans modalProduct → ne throw pas, ne crée rien', () => {
      state.modalProduct = null;
      expect(() => setupModalFAB()).not.toThrow();
      expect(dom.modal.querySelector('.k-modal-topbar-product')).toBeNull();
    });

    it('avec topbar + produit actif → crée le bloc produit avec nom/prix', () => {
      addTopbar();
      state.modalProduct = makeProduct({ name: 'Huile 1L', price_kmf: 1200 });
      // Projection d'affichage remise par le propriétaire b-modal-product-fields.
      state.modalIdentityProjection = { name: 'Huile 1L', price: '1200 KMF' };
      setupModalFAB();
      const productEl = dom.modal.querySelector('.k-modal-topbar-product');
      expect(productEl).not.toBeNull();
      expect(productEl.querySelector('.k-topbar-name').textContent).toBe('Huile 1L');
      expect(productEl.querySelector('.k-topbar-price-val').textContent).toBe('1200 KMF');
    });

    it('produit en promo → affiche le badge promo dans la topbar', () => {
      addTopbar();
      state.modalProduct = makeProduct({ promo_pct: 15 });
      setupModalFAB();
      const promo = dom.modal.querySelector('.k-topbar-price-promo');
      expect(promo.textContent).toBe('-15%');
      expect(promo.classList.contains('u-hidden')).toBe(false);
    });

    it('second appel réutilise le bloc existant sans le dupliquer', () => {
      addTopbar();
      state.modalProduct = makeProduct();
      setupModalFAB();
      setupModalFAB();
      expect(dom.modal.querySelectorAll('.k-modal-topbar-product')).toHaveLength(1);
    });
  });

  describe('hideModalFAB', () => {
    it('retire is-scrolled du modal et visible des FAB, déconnecte les observers', () => {
      dom.modal.classList.add('is-scrolled');
      const backTop = document.createElement('button');
      backTop.id = 'k-modal-back-top';
      backTop.classList.add('visible');
      document.body.appendChild(backTop);
      const fabObserver = { disconnect: jest.fn() };
      const topbarObserver = { disconnect: jest.fn() };
      state._fabObserver = fabObserver;
      state._topbarObserver = topbarObserver;

      hideModalFAB();

      expect(dom.modal.classList.contains('is-scrolled')).toBe(false);
      expect(backTop.classList.contains('visible')).toBe(false);
      expect(fabObserver.disconnect).toHaveBeenCalled();
      expect(topbarObserver.disconnect).toHaveBeenCalled();
      expect(state._fabObserver).toBeNull();
      expect(state._topbarObserver).toBeNull();
    });

    it('sans observers ni FAB dans le DOM → ne throw pas', () => {
      expect(() => hideModalFAB()).not.toThrow();
    });
  });

  describe('openSizeGuide / closeSizeGuide', () => {
    it('crée l\'overlay au premier appel, onglet "clothes" actif par défaut', () => {
      openSizeGuide();
      const overlay = document.getElementById('k-size-guide-overlay');
      expect(overlay).not.toBeNull();
      expect(overlay.classList.contains('is-open')).toBe(true);
      expect(document.body.classList.contains('k-sg-open')).toBe(true);
      expect(overlay.querySelector('.k-sg-tab[data-tab="clothes"]').classList.contains('is-active')).toBe(true);
      expect(overlay.querySelector('.k-sg-section[data-section="clothes"]').classList.contains('u-hidden')).toBe(false);
    });

    it('type="shoes" → active l\'onglet et la section chaussures', () => {
      openSizeGuide('shoes');
      const overlay = document.getElementById('k-size-guide-overlay');
      expect(overlay.querySelector('.k-sg-tab[data-tab="shoes"]').classList.contains('is-active')).toBe(true);
      expect(overlay.querySelector('.k-sg-section[data-section="shoes"]').classList.contains('u-hidden')).toBe(false);
      expect(overlay.querySelector('.k-sg-section[data-section="clothes"]').classList.contains('u-hidden')).toBe(true);
    });

    it('réutilise le même overlay au second appel (pas de duplication)', () => {
      openSizeGuide('clothes');
      openSizeGuide('kids');
      expect(document.querySelectorAll('#k-size-guide-overlay')).toHaveLength(1);
      const overlay = document.getElementById('k-size-guide-overlay');
      expect(overlay.querySelector('.k-sg-tab[data-tab="kids"]').classList.contains('is-active')).toBe(true);
    });

    it('clic sur un onglet bascule la section affichée', () => {
      openSizeGuide('clothes');
      const overlay = document.getElementById('k-size-guide-overlay');
      overlay.querySelector('.k-sg-tab[data-tab="shoes"]').click();
      expect(overlay.querySelector('.k-sg-tab[data-tab="shoes"]').classList.contains('is-active')).toBe(true);
      expect(overlay.querySelector('.k-sg-section[data-section="shoes"]').classList.contains('u-hidden')).toBe(false);
      expect(overlay.querySelector('.k-sg-section[data-section="clothes"]').classList.contains('u-hidden')).toBe(true);
    });

    it('clic sur la croix ferme l\'overlay', () => {
      openSizeGuide();
      const overlay = document.getElementById('k-size-guide-overlay');
      overlay.querySelector('.k-sg-close').click();
      expect(overlay.classList.contains('is-open')).toBe(false);
      expect(document.body.classList.contains('k-sg-open')).toBe(false);
    });

    it('clic sur le fond (backdrop) ferme l\'overlay, clic dans le panneau ne ferme pas', () => {
      openSizeGuide();
      const overlay = document.getElementById('k-size-guide-overlay');
      overlay.querySelector('.k-sg-panel').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(overlay.classList.contains('is-open')).toBe(true);
      overlay.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(overlay.classList.contains('is-open')).toBe(false);
    });

    it('touche Escape ferme l\'overlay', () => {
      openSizeGuide();
      const overlay = document.getElementById('k-size-guide-overlay');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(overlay.classList.contains('is-open')).toBe(false);
    });

    it('closeSizeGuide sans overlay existant → ne throw pas', () => {
      expect(() => closeSizeGuide()).not.toThrow();
    });
  });
  describe('mini-héro V4', () => {
    it('synchronise le SKU sans recalcul de prix et remonte à la galerie au clic', () => {
      const topbar = document.createElement('div');
      topbar.className = 'k-modal-topbar';
      topbar.innerHTML = '<div class="k-modal-topbar-right"></div>';
      const scroll = document.createElement('div');
      scroll.className = 'k-modal-scroll';
      scroll.scrollTo = jest.fn();
      scroll.innerHTML = '<div class="k-modal-img-wrap"></div>';
      dom.modal.append(topbar, scroll);
      dom.modalName = document.createElement('h2');
      dom.modalName.textContent = 'Organisateur';
      dom.modalPrice.textContent = '18 400 XAF';
      state.modalIdentityProjection = { name: 'Organisateur', price: '18 400 XAF' };
      state.modalProduct = makeProduct({ image_url: 'parent.jpg' });
      state.modalProductDetail = { media: [{ url: 'parent.jpg' }], pricing: { promo_pct: 0 } };
      state.modalSelection = { selected_media: [{ url: 'model-a.jpg' }] };

      setupModalFAB();
      const mini = dom.modal.querySelector('.k-modal-topbar-product');
      const thumb = mini.querySelector('.k-topbar-thumb');
      expect(thumb.tagName).toBe('BUTTON');
      expect(thumb.getAttribute('aria-label')).toBe('Revenir aux photos du produit');
      expect(mini.querySelector('.k-topbar-price-val').textContent).toBe('18 400 XAF');
      expect(mini.querySelector('.k-topbar-thumb-img').getAttribute('src')).toBe('model-a.jpg');

      dom.modalPrice.textContent = '19 900 XAF';
      state.modalIdentityProjection = { name: 'Organisateur', price: '19 900 XAF' };
      state.modalSelection = { selected_media: [{ url: 'model-b.jpg' }] };
      syncEnrichedTopbarProduct();
      expect(mini.querySelector('.k-topbar-price-val').textContent).toBe('19 900 XAF');
      expect(mini.querySelector('.k-topbar-thumb-img').getAttribute('src')).toBe('model-b.jpg');

      thumb.click();
      expect(scroll.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
      hideModalFAB();
    });
  });

});
