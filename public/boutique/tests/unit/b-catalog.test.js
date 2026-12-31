'use strict';


/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
/**
 * Couverture du contrat public de b-catalog.js.
 *
 * Les dépendances de rendu, panier, pager et stockage sont testées dans leurs
 * modules respectifs. Ici, on vérifie l'orchestration catalogue : état,
 * desktop/mobile, pagination, recherche, délégation des clics et chargement.
 */

const mockBus = { on: jest.fn(), emit: jest.fn() };
const mockState = {};
const mockDom = {};
const mockScroll = {};

const mockRenderProductCard = jest.fn((item) =>
  `<article class="k-card" data-id="${item.id}">` +
    `<button class="k-card-add" data-add="${item.id}">+</button>` +
  '</article>'
);
const mockRenderHomeSections = jest.fn(() =>
  '<section class="k-cat-section"><article class="k-card" data-id="home"></article></section>'
);
const mockBindCarouselDots = jest.fn();
const mockOpenModal = jest.fn();
const mockToggleFav = jest.fn();
const mockQuickAdd = jest.fn();
const mockQuickRemove = jest.fn();
const mockOpenCartWithHighlight = jest.fn();
const mockMarkAllCartButtons = jest.fn();
const mockPruneObsoleteCart = jest.fn();
const mockShowToast = jest.fn();
const mockRenderSubcatRail = jest.fn();
const mockSetupHomeController = jest.fn();
const mockCenterRailChip = jest.fn();
const mockIsDesktop = jest.fn(() => true);
const mockClearInlinePagerStyles = jest.fn();
const mockEnsureDesktopScrollOwner = jest.fn();
const mockScrollPageToTop = jest.fn();
const mockScrollPageToElement = jest.fn();
const mockDestroyMobilePager = jest.fn();
const mockSetupMobilePager = jest.fn();
const mockRecalcPagerVars = jest.fn();
const mockScrollPagerToCat = jest.fn();
const mockSetupInfiniteLoop = jest.fn();
const mockRenderFlatSubcat = jest.fn(() => '<article class="k-card" data-id="flat"></article>');
const mockMountFlatSubcatChrome = jest.fn();
const mockUnmountFlatSubcatChrome = jest.fn();
const mockBindFlatSubcatControls = jest.fn();
const mockRecalcPagerHeight = jest.fn();
const mockSetupFlatSubcatPager = jest.fn();
const mockWriteCache = jest.fn();
const mockReadCache = jest.fn(() => []);
const mockSetProducts = jest.fn((items) => items);
const mockGetAllProducts = jest.fn(() => mockState.products || []);
const mockMatchesSubcategory = jest.fn((category, key, value) => {
  const aliases = {
    Phones: ['Phones', 'Téléphones'],
    Audio: ['Audio', 'Accessoires'],
  };
  return (aliases[key] || [key]).includes(value);
});

jest.mock('../../js/b-bus.js', () => ({ bus: mockBus }));
jest.mock('../../js/b-store.js', () => ({
  state: mockState,
  dom: mockDom,
  $: jest.fn((selector) => global.document.querySelector(selector)),
  $$: jest.fn((selector) => Array.from(global.document.querySelectorAll(selector))),
  PAGE_SIZE: 24,
  scroll: mockScroll,
}));
jest.mock('../../js/b-utils.js', () => ({
  optimizeImgUrl: jest.fn((url, width) => `${url}?w=${width}`),
  sanitize: jest.fn((value) => String(value == null ? '' : value)),
  promoImgUrl: jest.fn((url, width) => `${url}?promo=${width}`),
  fmt: jest.fn(String),
  fmtPrice: jest.fn((value) => `${value} KMF`),
  productEmoji: jest.fn(() => '📦'),
  productImageFallbackAttr: jest.fn(() => 'data-image-fallback="1"'),
  _currency: 'KMF',
  _rates: {},
  renderProductCarousel: jest.fn(),
  bindCarouselDots: mockBindCarouselDots,
}));
jest.mock('../../js/b-cart-core.js', () => ({
  showToast: mockShowToast,
  cartQty: jest.fn(() => 0),
  updateCartBadge: jest.fn(),
  isFav: jest.fn(() => false),
}));
jest.mock('../../js/b-cart.js', () => ({
  renderCartBody: jest.fn(),
  toggleFav: mockToggleFav,
  quickAdd: mockQuickAdd,
  quickRemove: mockQuickRemove,
  openCartWithHighlight: mockOpenCartWithHighlight,
  markAllCartButtons: mockMarkAllCartButtons,
  pruneObsoleteCart: mockPruneObsoleteCart,
}));
jest.mock('../../js/b-subcat.js', () => ({
  initFlatSubcat: jest.fn(),
  renderSubcatChips: jest.fn(),
  _setupFlatSubcatPager: mockSetupFlatSubcatPager,
  _renderFlatSubcat: mockRenderFlatSubcat,
  _mountFlatSubcatChrome: mockMountFlatSubcatChrome,
  _unmountFlatSubcatChrome: mockUnmountFlatSubcatChrome,
  _bindFlatSubcatControls: mockBindFlatSubcatControls,
  _recalcPagerHeight: mockRecalcPagerHeight,
}));
jest.mock('../../js/b-pager.js', () => ({
  _setupMobilePager: mockSetupMobilePager,
  _recalcPagerVars: mockRecalcPagerVars,
  _setupHorizontalWrap: jest.fn(),
  _syncChipToScroll: jest.fn(),
  _onPagerScroll: jest.fn(),
  _scrollPagerToCat: mockScrollPagerToCat,
  _scrollPagerToGhost: jest.fn(),
  _setupInfiniteLoop: mockSetupInfiniteLoop,
  destroyMobilePager: mockDestroyMobilePager,
}));
jest.mock('../../js/b-modal.js', () => ({ openModal: mockOpenModal }));
jest.mock('../../js/shop-schema.js', () => ({
  normalizeCategoryKey: jest.fn((category) => category),
  getSectionOrder: jest.fn(() => []),
  setStockedCategories: jest.fn(),
  matchesSubcategory: mockMatchesSubcategory,
}));
jest.mock('../../js/render/render-product-card.js', () => ({
  renderProductCard: mockRenderProductCard,
}));
jest.mock('../../js/render/render-home-sections.js', () => ({
  renderHomeSections: mockRenderHomeSections,
}));
jest.mock('../../js/controllers/home-controller.js', () => ({
  setupHomeController: mockSetupHomeController,
  centerRailChip: mockCenterRailChip,
  renderSubcatRail: mockRenderSubcatRail,
}));
jest.mock('../../js/b-scroll-owner.js', () => ({
  isDesktop: mockIsDesktop,
  clearInlinePagerStyles: mockClearInlinePagerStyles,
  ensureDesktopScrollOwner: mockEnsureDesktopScrollOwner,
  scrollPageToTop: mockScrollPageToTop,
  scrollPageToElement: mockScrollPageToElement,
}));
jest.mock('../../js/product-store.js', () => ({
  setProducts: mockSetProducts,
  getAllProducts: mockGetAllProducts,
  getPromoProducts: jest.fn(() => []),
  writeCache: mockWriteCache,
  readCache: mockReadCache,
}));

const catalog = require('../../js/b-catalog.js');

function product(id, category = 'Tech', overrides = {}) {
  return {
    id,
    name: `Produit ${id}`,
    category,
    subcategory: 'Téléphones',
    description: `Description ${id}`,
    image_url: `/p${id}.jpg`,
    price_kmf: id * 1000,
    promo_pct: 0,
    is_available: true,
    ...overrides,
  };
}

function mountCatalogDom() {
  document.body.innerHTML = `
    <section id="k-catalog-section"></section>
    <div id="k-page-scroll"></div>
    <div id="k-grid"></div>
    <div id="k-promo-rail"></div>
    <div id="k-promos-section"></div>
    <div class="k-search">
      <input id="k-search-input">
      <div id="k-search-drop"></div>
    </div>
    <div id="k-load-more-spinner" class="show"></div>
  `;
  mockDom.grid = document.getElementById('k-grid');
  mockDom.pageScroll = document.getElementById('k-page-scroll');
  mockDom.promoRail = document.getElementById('k-promo-rail');
  mockDom.searchInput = document.getElementById('k-search-input');
  mockDom.searchDrop = document.getElementById('k-search-drop');
  mockDom.cats = document.createElement('div');
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.clearAllTimers();
  mountCatalogDom();
  Object.keys(mockState).forEach((key) => delete mockState[key]);
  Object.assign(mockState, {
    products: [],
    filtered: [],
    cart: [],
    favs: [],
    activeCat: 'all',
    activeSubcat: null,
    flatSubcat: null,
    page: 0,
    pageSize: 2,
    searchTimeout: null,
  });
  mockScroll.scrollingToSection = false;
  mockIsDesktop.mockReturnValue(true);
  mockGetAllProducts.mockImplementation(() => mockState.products);
  mockSetProducts.mockImplementation((items) => items);
  mockReadCache.mockReturnValue([]);
  mockPruneObsoleteCart.mockImplementation(() => {});
  global.requestAnimationFrame = (callback) => { callback(); return 1; };
  global.K = { products: { list: jest.fn() } };
  window.K = global.K;
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
  delete global.K;
  delete window.K;
});

describe('b-catalog — rendu et pagination', () => {
  test('rend les promotions, duplique le rail et ouvre le produit', () => {
    mockState.products = [product(1, 'Tech', { promo_pct: 20 })];

    catalog.renderPromos();

    expect(mockDom.promoRail.querySelectorAll('.k-promo-card')).toHaveLength(2);
    mockDom.promoRail.querySelector('.k-promo-card').click();
    expect(mockOpenModal).toHaveBeenCalledWith('1');
  });

  test('marque la section promotions vide', () => {
    mockState.products = [product(1)];
    catalog.renderPromos();
    expect(document.getElementById('k-promos-section').dataset.empty).toBe('1');
  });

  test('rend une catégorie desktop et réserve la hauteur si une page reste', () => {
    mockState.activeCat = 'Tech';
    mockState.filtered = [product(1), product(2), product(3, 'Mode')];
    mockState.pageSize = 1;

    catalog.renderGrid();

    expect(mockDestroyMobilePager).toHaveBeenCalled();
    expect(mockRenderSubcatRail).toHaveBeenCalledWith('Tech', { count: 2 });
    expect(mockDom.grid.querySelectorAll('.k-card')).toHaveLength(1);
    expect(document.getElementById('k-catalog-section').classList.contains('k-cat-has-more')).toBe(true);
  });

  test('rend la home desktop en sections et nettoie le pager mobile', () => {
    mockState.filtered = [
      product(1), product(2), product(3), product(4),
      product(5, 'Mode'), product(6, 'Mode'), product(7, 'Mode'), product(8, 'Mode'),
    ];

    catalog.renderGrid();

    expect(mockRenderHomeSections).toHaveBeenCalledWith(expect.objectContaining({
      isMobile: false,
      allProducts: mockState.filtered,
    }));
    expect(mockRenderSubcatRail).toHaveBeenCalledWith(null);
    expect(mockEnsureDesktopScrollOwner).toHaveBeenCalled();
    expect(mockDom.grid.classList.contains('k-grid-has-sections')).toBe(true);
  });

  test('la home desktop conserve une catégorie réelle avec seulement deux produits', () => {
    mockState.filtered = [
      product('mode-1', 'Mode & Beauté'),
      product('mode-2', 'Mode & Beauté'),
    ];
    mockState.products = [...mockState.filtered];

    catalog.renderGrid();

    const args = mockRenderHomeSections.mock.calls.at(-1)[0];
    expect(args.isMobile).toBe(false);
    expect(args.items.map((item) => item.id)).toEqual(
      expect.arrayContaining(['mode-1', 'mode-2'])
    );
    expect(args.items).toHaveLength(2);
  });

  test('monte le mode flat-subcat mobile', () => {
    mockIsDesktop.mockReturnValue(false);
    mockState.flatSubcat = 'Téléphones';
    mockState.filtered = [product(1)];

    catalog.renderGrid();

    expect(mockRenderFlatSubcat).toHaveBeenCalled();
    expect(mockMountFlatSubcatChrome).toHaveBeenCalled();
    expect(mockBindFlatSubcatControls).toHaveBeenCalled();
    expect(mockRecalcPagerHeight).toHaveBeenCalled();
    expect(mockSetupFlatSubcatPager).toHaveBeenCalled();
    expect(mockDom.pageScroll.classList.contains('k-pager-active')).toBe(true);
  });

  it('mobile : un rendu différé ne remet pas la cage du catalogue sur un autre onglet', () => {
    mockIsDesktop.mockReturnValue(false);
    mockDom.pageScroll.classList.remove('k-pager-active');
    for (const view of ['k-view-fav', 'k-view-track', 'k-view-komerce']) {
      document.body.classList.add(view);
      catalog.renderGrid();
      expect(mockDom.pageScroll.classList.contains('k-pager-active')).toBe(false);
      document.body.classList.remove(view);
    }
    document.body.classList.add('k-view-shop');
    catalog.renderGrid();
    expect(mockDom.pageScroll.classList.contains('k-pager-active')).toBe(true);
    document.body.classList.remove('k-view-shop');
  });

  test('ajoute la page suivante et libère le spinner', () => {
    mockState.activeCat = 'Tech';
    mockState.filtered = [product(1), product(2), product(3)];
    mockState.pageSize = 1;

    catalog.appendNextPage();

    expect(mockState.page).toBe(1);
    expect(mockDom.grid.querySelector('[data-id="2"]')).not.toBeNull();
    expect(document.getElementById('k-load-more-spinner').classList.contains('show')).toBe(false);
    expect(document.getElementById('k-catalog-section').classList.contains('k-cat-has-more')).toBe(true);
  });

  test('filtre une sous-catégorie via ses alias taxonomiques sans retomber sur tout l\'univers', () => {
    mockState.activeCat = 'Tech';
    mockState.activeSubcat = 'Phones';
    mockState.filtered = [
      product(1, 'Tech', { subcategory: 'Téléphones' }),
      product(2, 'Tech', { subcategory: 'Ordinateurs' }),
    ];

    catalog.renderGrid();

    expect(mockDom.grid.querySelector('[data-id="1"]')).not.toBeNull();
    expect(mockDom.grid.querySelector('[data-id="2"]')).toBeNull();
  });

  test('une sous-catégorie sans produit affiche un résultat vide', () => {
    mockState.activeCat = 'Tech';
    mockState.activeSubcat = 'Montres';
    mockState.filtered = [product(1, 'Tech', { subcategory: 'Ordinateurs' })];

    catalog.renderGrid();

    expect(mockDom.grid.querySelector('.k-card')).toBeNull();
  });

  test('setActiveCat remet la navigation à zéro et émet le changement', () => {
    mockState.flatSubcat = 'Ancien';
    mockState.page = 4;

    catalog.setActiveCat('Maison', 'Cuisine');

    expect(mockState.activeCat).toBe('Maison');
    expect(mockState.activeSubcat).toBe('Cuisine');
    expect(mockState.flatSubcat).toBeNull();
    expect(mockState.page).toBe(0);
    expect(mockBus.emit).toHaveBeenCalledWith('catalog:cat-changed', 'Maison');
  });

  test('appuyer dans la liste de résultats ne retire pas le focus du champ (sinon la recherche se replie avant le clic)', () => {
    catalog.setupSearch();
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    mockDom.searchDrop.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
  });

  test('setActiveCat clôt la recherche active avant de changer d’univers', () => {
    mockState.products = [
      product(1, 'Mode', { name: 'Chemise' }),
      product(2, 'Tech', { name: 'Téléphone' }),
    ];
    mockState.filtered = [mockState.products[0]];
    mockDom.searchInput.value = 'chemise';
    mockDom.searchDrop.classList.add('open');
    mockDom.searchDrop.innerHTML = '<div class="k-search-item">Chemise</div>';

    catalog.setActiveCat('Tech');

    expect(mockDom.searchInput.value).toBe('');
    expect(mockDom.searchDrop.classList.contains('open')).toBe(false);
    expect(mockDom.searchDrop.innerHTML).toBe('');
    expect(mockState.filtered).toEqual(mockState.products);
    expect(mockDom.grid.querySelector('[data-id="2"]')).not.toBeNull();
  });
});

describe('b-catalog — navigation et recherche', () => {
  test('délègue favori, ajout, retrait et ouverture de modal', () => {
    mockState.activeCat = 'Tech';
    mockState.filtered = [product(1)];
    catalog.renderGrid();

    const card = mockDom.grid.querySelector('.k-card');
    card.insertAdjacentHTML('afterbegin', '<button class="k-card-fav" data-fav="1">♡</button>');
    card.querySelector('.k-card-fav').click();
    expect(mockToggleFav).toHaveBeenCalledWith('1', expect.any(HTMLElement));

    card.querySelector('.k-card-add').click();
    expect(mockQuickAdd).toHaveBeenCalledWith('1', expect.any(HTMLElement));

    card.querySelector('.k-card-add').innerHTML = '<span class="k-add-minus">−</span>';
    card.querySelector('.k-add-minus').click();
    expect(mockQuickRemove).toHaveBeenCalledWith('1', expect.any(HTMLElement));

    card.querySelector('.k-card-add').remove();
    card.click();
    expect(mockOpenModal).toHaveBeenCalledWith('1');
  });

  test('un contrôle multi-variante ouvre le panier, jamais la modale produit', () => {
    mockState.activeCat = 'Tech';
    mockState.filtered = [product(1)];
    catalog.renderGrid();

    const card = mockDom.grid.querySelector('.k-card');
    const control = card.querySelector('.k-card-add');
    control.innerHTML = '<button type="button" data-action="review">3</button>';
    control.querySelector('[data-action="review"]').click();

    expect(mockOpenCartWithHighlight).toHaveBeenCalledWith('1');
    expect(mockOpenModal).not.toHaveBeenCalled();
  });

  test('le rayon vide renvoie vers « Tout », le swipe et les points ne déclenchent pas la fiche', () => {
    mockState.activeCat = 'Tech';
    mockState.filtered = [product(1)];
    catalog.renderGrid();

    const allChip = document.createElement('button');
    allChip.className = 'k-chip';
    allChip.dataset.cat = 'all';
    const openAll = jest.fn();
    allChip.addEventListener('click', openAll);
    document.body.appendChild(allChip);
    mockDom.grid.insertAdjacentHTML('beforeend', '<button data-empty-see-all>Voir tout le catalogue</button>');
    mockDom.grid.querySelector('[data-empty-see-all]').click();
    expect(openAll).toHaveBeenCalledTimes(1);

    const card = mockDom.grid.querySelector('.k-card');
    card.insertAdjacentHTML('beforeend', '<div class="k-card-dots"><i></i></div>');
    card.querySelector('.k-card-dots i').click();
    card.dataset.justSwiped = '1';
    card.click();
    expect(mockOpenModal).not.toHaveBeenCalled();
    delete card.dataset.justSwiped;

    const control = card.querySelector('.k-card-add');
    control.dataset.hasVariants = '1';
    control.innerHTML = '<button data-action="add">+</button><span>1</span>';
    control.querySelector('span').click();
    expect(mockQuickAdd).not.toHaveBeenCalled();
    control.querySelector('button').click();
    expect(mockQuickAdd).toHaveBeenCalledWith('1', expect.any(HTMLElement), { hasVariants: true });
  });

  test('« Voir plus » révèle les cartes et « Voir tout » ouvre le rayon', () => {
    mockState.products = [product(1), product(2, 'Mode')];
    mockState.filtered = [...mockState.products];
    mockRenderHomeSections.mockReturnValueOnce(
      '<div class="k-cat-section"><button class="k-sec-see-all" data-see-cat="Mode">Voir tout</button>' +
      '<span class="k-sec-more-card"><div class="k-card" data-id="2"></div></span>' +
      '<div class="k-sec-see-more-wrap"><button class="k-sec-see-more">Voir plus</button></div></div>'
    );
    catalog.renderGrid();
    mockDom.grid.querySelector('.k-sec-see-more').click();
    expect(mockDom.grid.querySelector('.k-sec-more-card')).toBeNull();
    expect(mockDom.grid.querySelector('.k-sec-see-more')).toBeNull();
    mockDom.grid.querySelector('.k-sec-see-all').click();
    expect(mockState.activeCat).toBe('Mode');
    expect(mockScrollPageToTop).toHaveBeenCalledWith('smooth');
  });

  test('sur mobile, une recherche lancée depuis un rayon affiche la page Tout', () => {
    jest.useFakeTimers();
    mockIsDesktop.mockReturnValue(false);
    mockState.activeCat = 'Tech';
    mockState.products = [product(1, 'Mode', { name: 'Robe' })];
    mockState.filtered = [...mockState.products];
    mockDom.searchInput.value = 'robe';
    catalog.renderGrid();
    jest.advanceTimersByTime(100);
    expect(mockScrollPagerToCat).toHaveBeenLastCalledWith('all', 'instant');
    mockDom.searchInput.value = '';
    catalog.renderGrid();
    jest.advanceTimersByTime(100);
    expect(mockScrollPagerToCat).toHaveBeenLastCalledWith('Tech', 'instant');
  });

  test('route le scroll vers le pager mobile puis une section desktop', () => {
    mockIsDesktop.mockReturnValue(false);
    mockDom.pageScroll.classList.add('k-pager-active');
    mockDom.grid.scrollTo = jest.fn();

    catalog.scrollToCategorySection('all');
    expect(mockDom.grid.scrollTo).toHaveBeenCalledWith({ left: 0, behavior: 'smooth' });
    catalog.scrollToCategorySection('Tech');
    expect(mockScrollPagerToCat).toHaveBeenCalledWith('Tech');

    mockIsDesktop.mockReturnValue(true);
    const section = document.createElement('section');
    section.id = 'k-sec-Mode---Beaut-';
    document.body.appendChild(section);
    jest.useFakeTimers();
    catalog.scrollToCategorySection('Mode & Beauté');
    expect(mockScrollPageToElement).toHaveBeenCalledWith(section, -8, 'smooth');
    expect(mockScroll.scrollingToSection).toBe(true);
    jest.advanceTimersByTime(700);
    expect(mockScroll.scrollingToSection).toBe(false);
  });

  test('branche le contrôleur catégories et centralise le centrage', () => {
    const chip = document.createElement('button');
    catalog.setupCats();
    expect(mockSetupHomeController).toHaveBeenCalledWith(expect.objectContaining({
      renderGrid: expect.any(Function),
      scrollPagerToCat: mockScrollPagerToCat,
      scrollToCategorySection: catalog.scrollToCategorySection,
    }));
    catalog.centerActiveChip(chip);
    expect(mockCenterRailChip).toHaveBeenCalledWith(chip);
  });

  test('sur mobile, restaure le pager et la liste AVANT ouverture du PDP depuis la recherche', () => {
    jest.useFakeTimers();
    mockIsDesktop.mockReturnValue(false);
    mockState.activeCat = 'all';
    mockState.products = [
      product(1, 'Tech', { name: 'Écouteurs Alpha' }),
      product(2, 'Maison', { name: 'Torchons Beta' }),
    ];
    mockState.filtered = [...mockState.products];
    catalog.setupSearch();

    mockDom.searchInput.value = 'écouteurs';
    mockDom.searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    jest.advanceTimersByTime(250);
    expect(mockState.filtered).toHaveLength(1);

    mockOpenModal.mockImplementationOnce((id) => {
      expect(id).toBe('1');
      expect(mockDom.searchDrop.classList.contains('open')).toBe(false);
      expect(mockDom.searchInput.value).toBe('');
      expect(mockState.filtered).toHaveLength(2);
    });
    mockDom.searchDrop.querySelector('.k-search-item').click();
    expect(mockOpenModal).toHaveBeenCalledTimes(1);
  });

  test('recherche dans tout le catalogue depuis un rayon desktop et ouvre le résultat', () => {
    jest.useFakeTimers();
    mockState.activeCat = 'Tech';
    mockState.products = [
      product(1, 'Tech', { name: 'Téléphone Alpha' }),
      product(2, 'Mode', { name: 'Robe Alpha' }),
    ];
    mockState.filtered = [...mockState.products];
    catalog.setupSearch();

    mockDom.searchInput.value = 'alpha';
    mockDom.searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    jest.advanceTimersByTime(250);

    expect(mockState.filtered.map((item) => item.id)).toEqual([1, 2]);
    expect(mockDom.searchDrop.classList.contains('open')).toBe(true);
    expect(mockDom.searchDrop.querySelectorAll('.k-search-item')).toHaveLength(2);
    mockDom.searchDrop.querySelector('.k-search-item').click();
    expect(mockOpenModal).toHaveBeenCalledWith('1');
    expect(mockDom.searchInput.value).toBe('');
    expect(mockDom.searchDrop.classList.contains('open')).toBe(false);
  });

  test('parcourt les résultats au clavier, ouvre avec Entrée et ferme avec Échap', () => {
    jest.useFakeTimers();
    mockState.products = [
      product(1, 'Tech', { name: 'Téléphone Alpha' }),
      product(2, 'Mode', { name: 'Robe Alpha' }),
    ];
    mockState.filtered = [...mockState.products];
    catalog.setupSearch();
    const type = (value) => {
      mockDom.searchInput.value = value;
      mockDom.searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      jest.advanceTimersByTime(250);
    };
    const press = key => mockDom.searchInput.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    const active = () => mockDom.searchDrop.querySelector('.is-active')?.dataset.id;

    type('alpha');
    press('a');
    expect(active()).toBeUndefined();
    press('ArrowDown');
    expect(active()).toBe('1');
    press('ArrowDown');
    press('ArrowDown');
    expect(active()).toBe('1');
    press('ArrowUp');
    expect(active()).toBe('2');
    expect(mockDom.searchInput.getAttribute('aria-activedescendant')).toBe('k-search-item-1');
    press('Escape');
    expect(mockDom.searchDrop.classList.contains('open')).toBe(false);
    press('Enter');
    expect(mockOpenModal).toHaveBeenCalledWith('2');

    type('alpha');
    press('Enter');
    expect(mockDom.searchDrop.classList.contains('open')).toBe(false);
    expect(mockOpenModal).toHaveBeenCalledTimes(1);

    type('introuvable');
    press('ArrowDown');
    expect(active()).toBeUndefined();
  });

  // [P0-A #2] Verrouille le correctif « grille vide après recherche »
  // (cf. js/b-catalog.js — _resetSearchFilter, L745). Sans cette
  // restauration, un clic sur un résultat de recherche laisse
  // state.filtered narrow : le rendu suivant applique _balancedPick() à
  // cette liste étroite au lieu de restaurer le catalogue complet. Ce test
  // échoue si _resetSearchFilter() est retiré de l'écouteur de clic du dropdown.
  test.each([1, 2, 3])(
    'clic sur un résultat de recherche (%i correspondance(s)) : la grille se re-rend non vide',
    (hitCount) => {
      jest.useFakeTimers();
      mockState.activeCat = 'all';
      // 3 catégories × 5 produits — vérifie que la restauration revient
      // bien au catalogue complet avant le rendu de vitrine.
      mockState.products = [
        ...Array.from({ length: 5 }, (_, i) => product(`tech-${i}`, 'Tech')),
        ...Array.from({ length: 5 }, (_, i) => product(`mode-${i}`, 'Mode')),
        ...Array.from({ length: 5 }, (_, i) => product(`maison-${i}`, 'Maison')),
      ];
      // Marque exactement `hitCount` produits avec un terme unique cherché.
      for (let i = 0; i < hitCount; i++) mockState.products[i].name = `Zorglub ${i}`;
      mockState.filtered = [...mockState.products];
      catalog.setupSearch();

      mockDom.searchInput.value = 'zorglub';
      mockDom.searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      jest.advanceTimersByTime(250);
      expect(mockState.filtered).toHaveLength(hitCount);
      expect(mockDom.searchDrop.querySelectorAll('.k-search-item')).toHaveLength(hitCount);

      mockRenderHomeSections.mockClear();
      mockDom.searchDrop.querySelector('.k-search-item').click();

      // La restauration doit repasser sur le catalogue complet, pas rester
      // sur les `hitCount` résultats de recherche.
      expect(mockState.filtered).toHaveLength(mockState.products.length);
      // Le dernier appel de rendu doit recevoir des items à afficher —
      // c'est la mesure qui distingue « grille vide » de « grille rendue ».
      const lastCall = mockRenderHomeSections.mock.calls.at(-1)[0];
      expect(lastCall.items.length).toBeGreaterThan(0);
    }
  );
});

describe('b-catalog — chargement produits', () => {
  test('fallback hors réseau : lit le cache canonique marché, pas la clé legacy', async () => {
    const cached = [product(10, 'Tech'), product(11, 'Mode', { is_available: false })];
    global.K.products.list.mockRejectedValue(new TypeError('Network lost'));
    mockReadCache.mockReturnValue(cached);
    mockSetProducts.mockImplementation((items) => {
      mockState.products = items;
      return items;
    });
    mockGetAllProducts.mockImplementation(() => mockState.products);

    await catalog.loadProducts();

    expect(mockReadCache).toHaveBeenCalledTimes(1);
    expect(mockState.products).toEqual([cached[0]]);
    expect(mockWriteCache).not.toHaveBeenCalled();
  });

  test('charge, normalise, rend et nettoie le panier obsolète', async () => {
    const raw = [product(1), product(2, 'Mode', { is_available: false })];
    global.K.products.list.mockResolvedValue({ products: raw });
    mockState.cart = [{ id: 'obsolete' }];
    mockPruneObsoleteCart.mockImplementation(() => { mockState.cart = []; });
    mockSetProducts.mockImplementation((items) => {
      mockState.products = items;
      return items;
    });
    mockGetAllProducts.mockImplementation(() => mockState.products);

    await catalog.loadProducts();

    expect(global.K.products.list).toHaveBeenCalledWith({ limit: 60 });
    expect(mockWriteCache).toHaveBeenCalledWith([raw[0]]);
    expect(mockState.products).toEqual([raw[0]]);
    expect(mockMarkAllCartButtons).toHaveBeenCalled();
    expect(mockPruneObsoleteCart).toHaveBeenCalledWith(new Set(['1']));
    expect(mockShowToast).toHaveBeenCalledWith('1 produit obsolète retiré du panier', 'info');
  });
});

describe('b-catalog — spike vertical-shell retiré', () => {
  const fs = require('fs');
  const path = require('path');
  const source = fs.readFileSync(
    path.join(__dirname, '../../js/b-catalog.js'),
    'utf8'
  );

  test('ne câble plus le spike Phase 2 (shell vertical)', () => {
    expect(source).not.toMatch(/spike-vertical-shell/);
    expect(source).not.toMatch(/spike-shell-vertical/);
  });

  describe('grand catalogue, chargé par pages', () => {
    const page = (from, count) => Array.from({ length: count }, (_, i) => product(from + i));
    const list = calls => global.K.products.list.mockImplementation(calls);

    beforeEach(() => {
      jest.clearAllMocks();
      mockSetProducts.mockImplementation((items) => { mockState.products = items; return items; });
      mockGetAllProducts.mockImplementation(() => [...mockState.products]);
      mockState.cart = [{ id: '300' }];
    });

    test('affiche la première page, puis complète sans toucher au panier entre les deux', async () => {
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      list(async ({ offset = 0, limit }) => {
        if (offset) await gate;
        return { total: 320, products: page(offset + 1, Math.min(limit, 320 - offset)) };
      });
      const loading = catalog.loadProducts();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(mockState.products).toHaveLength(60);
      expect(mockPruneObsoleteCart).not.toHaveBeenCalled();
      expect(mockWriteCache).not.toHaveBeenCalled();
      release();
      await loading;
      expect(global.K.products.list.mock.calls.map(([params]) => params)).toEqual([{ limit: 60 }, { limit: 250, offset: 60 }, { limit: 250, offset: 310 }]);
      expect(mockState.products).toHaveLength(320);
      expect(mockPruneObsoleteCart.mock.calls[0][0].has('300')).toBe(true);
    });

    test('un produit servi deux fois n’apparaît qu’une fois ; la recherche en cours couvre tout', async () => {
      list(async ({ offset = 0 }) => ({ total: 62, products: offset ? page(60, 3) : page(1, 60) }));
      document.querySelector('#k-search-input, input').value = 'produit';
      await catalog.loadProducts();
      expect(mockState.products).toHaveLength(62);
    });

    test('suite indisponible : la première page reste, panier et cache intacts', async () => {
      list(async ({ offset }) => { if (offset) throw new TypeError('coupure'); return { total: 90, products: page(1, 60) }; });
      await catalog.loadProducts();
      expect(mockState.products).toHaveLength(60);
      expect(mockPruneObsoleteCart).not.toHaveBeenCalled();
      expect(mockWriteCache).not.toHaveBeenCalled();
    });
  });
});
