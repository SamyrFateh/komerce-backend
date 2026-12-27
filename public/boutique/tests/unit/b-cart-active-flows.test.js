'use strict';


/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
/**
 * Couverture des flux actifs avancés de b-cart.js : variantes, drawer,
 * side-cart, édition collective, partage reçu et longue pression.
 */

const mockScrollToCategorySection = jest.fn();
const mockShowToast = jest.fn();
const mockUpdateCartBadge = jest.fn();
const mockSaveCart = jest.fn();
const mockCartQty = jest.fn(() => 0);
const mockCartTotal = jest.fn(() => 0);
const mockSaveFavs = jest.fn();
const mockIsDesktop = jest.fn(() => false);
const mockGetScrollY = jest.fn(() => 0);
const mockScrollToPosition = jest.fn();
const mockApiGet = jest.fn();
const mockApiPost = jest.fn();
const mockSwitchView = jest.fn();


jest.mock('../../js/b-catalog.js', () => ({
  scrollToCategorySection: mockScrollToCategorySection,
}));

jest.mock('../../js/b-utils.js', () => ({
  sanitize: jest.fn((value) => String(value == null ? '' : value)),
  fmt: jest.fn((value, currency) => `${value} ${currency || 'KMF'}`),
  fmtPrice: jest.fn((value) => `${value} KMF`),
  optimizeImgUrl: jest.fn((url, width) => `${url}?w=${width}`),
  productEmoji: jest.fn(() => '📦'),
  _currency: 'KMF',
  apiGet: mockApiGet,
  apiPost: mockApiPost,
  PRODUCT_IMAGE_FALLBACK_URL: 'data:image/svg+xml,<svg/>',
  imageRemoveOnErrorAttr: jest.fn((host) => `data-k-remove-on-error=\"${host || ''}\"`),
  productImageFallbackAttr: jest.fn(() => 'onload="this.classList.add(\'k-img-ok\')" onerror="this.src=\'data:image/svg+xml,<svg/>\'"'),
  applyProductImageFallback: jest.fn(),
}));

jest.mock('../../js/b-cart-core.js', () => ({
  showToast: mockShowToast,
  updateCartBadge: mockUpdateCartBadge,
  saveCart: mockSaveCart,
  cartQty: mockCartQty,
  cartTotal: mockCartTotal,
  saveFavs: mockSaveFavs,
}));

jest.mock('../../js/b-scroll-owner.js', () => ({
  isDesktop: mockIsDesktop,
  getScrollY: mockGetScrollY,
  scrollToPosition: mockScrollToPosition,
}));

jest.mock('../../js/shop-schema.js', () => ({
  getCategoryIcon: jest.fn(() => '💻'),
  normalizeCategoryKey: jest.fn((category) => category),
}));

jest.mock('../../js/b-nav.js', () => ({ switchView: mockSwitchView }));

document.body.innerHTML = '<input id="k-search-input">';
Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1200 });

const { state, dom, scroll } = require('../../js/b-store.js');
const { bus } = require('../../js/b-bus.js');
const { addToCart, renderCartBody, loadSharedCart } = require('../../js/b-cart.js');
const { setupModalCart, _syncModalQtyUI } = require('../../js/b-modal-cart.js');

function product(id, overrides = {}) {
  return {
    id,
    name: `Produit ${id}`,
    category: 'Tech',
    price_kmf: 1000 * Number(id || 1),
    image_url: '',
    promo_pct: 0,
    ...overrides,
  };
}

function mountDrawer() {
  document.body.innerHTML = `
    <input id="k-search-input">
    <div id="k-cart-btn"></div>
    <div id="k-modal-cart-btn"></div>
    <div id="k-cart-item-count"></div>
    <div id="k-cart-item-plural"></div>
    <div id="k-cart-subtotal-val"></div>
    <button id="k-cart-checkout"></button>
    <button id="k-cart-share"></button>
    <button id="k-cart-clear"></button>
    <div class="k-cart-footer-btns"></div>
    <button class="k-bnav-item active" data-tab="home"></button>
    <button class="k-bnav-item" data-tab="shop"></button>
    <button class="k-bnav-item" data-tab="komerce"></button>
    <button class="k-header-nav-btn" data-tab="komerce"></button>
  `;
  dom.cartBody = document.createElement('div');
  dom.cartFooter = document.createElement('div');
  dom.cartHeaderTitle = document.createElement('div');
  dom.cartHeader = document.createElement('div');
  dom.cartOverlay = document.createElement('div');
  dom.cartDrawer = document.createElement('div');
  dom.cartTotalVal = document.createElement('div');
  dom.cartTotalConv = document.createElement('div');
  dom.cartBtn = document.getElementById('k-cart-btn');
  dom.cartBadge = document.createElement('span');
  dom.addCartBtn = document.createElement('button');
  document.body.append(
    dom.cartBody, dom.cartFooter, dom.cartHeaderTitle, dom.cartHeader,
    dom.cartOverlay, dom.cartDrawer, dom.cartTotalVal, dom.cartTotalConv,
    dom.cartBadge, dom.addCartBtn,
  );
}

function mountSideCart() {
  const sc = document.createElement('aside');
  sc.id = 'k-side-cart';
  sc.innerHTML = `
    <div class="k-sc-header"></div>
    <div id="k-sc-total"></div>
    <span id="k-sc-count-inline"></span>
    <div id="k-sc-items"></div>
    <button id="k-sc-cta"></button>
    <button id="k-sc-checkout"></button>
    <button id="k-sc-share"></button>
    <span id="k-sc-shared-badge"></span>
    <button id="k-sc-clear"></button>
  `;
  const label = document.createElement('span');
  label.id = 'k-bnav-cart-label';
  document.body.append(sc, label);
  return sc;
}

async function settleAsync() {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
  mountDrawer();
  state.cart = [];
  state.products = [];
  state.favs = [];
  state.activeCat = 'all';
  state.activeSubcat = null;
  state.modalProduct = null;
  state.modalVariantCombo = null;
  state.shareToken = null;
  scroll.savedY = 0;
  mockIsDesktop.mockReturnValue(false);
  mockGetScrollY.mockReturnValue(0);
  mockCartQty.mockImplementation(() => state.cart.reduce((sum, item) => sum + item.qty, 0));
  mockCartTotal.mockImplementation(() => state.cart.reduce(
    (sum, item) => sum + (item.product.price_kmf || 0) * item.qty,
    0,
  ));
  global.fetch = jest.fn();
  global.confirm = jest.fn(() => true);
  window.confirm = global.confirm;
  window.history.replaceState({}, '', '/boutique');
  Element.prototype.scrollIntoView = jest.fn();
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
});

test('sépare les variantes du même produit et incrémente une combinaison identique', () => {
  const p = product(7);
  state.modalProduct = p;
  state.modalVariantCombo = { taille: 'M', couleur: 'Bleu' };
  addToCart(p, 2);
  addToCart(p, 1);
  state.modalVariantCombo = { taille: 'L', couleur: 'Bleu' };
  addToCart(p, 1);

  expect(state.cart).toHaveLength(2);
  expect(state.cart[0]).toMatchObject({ qty: 3, variant_label: 'M / Bleu' });
  expect(state.cart[1]).toMatchObject({ qty: 1, variant_label: 'L / Bleu' });
});

test('P0 — même produit, deux SKU de tailles différentes : lignes et prix indépendants', () => {
  const robe = product(7, { price_kmf: 7990 });
  state.modalProduct = robe;
  state.modalVariantCombo = { Couleur: 'Navy Blue', Taille: 'XL' };
  addToCart({ ...robe, sku_id: 'sku-xl', price_kmf: 7990 }, 1);

  state.modalVariantCombo = { Couleur: 'Navy Blue', Taille: 'M' };
  addToCart({ ...robe, sku_id: 'sku-m', price_kmf: 8990 }, 1);

  expect(state.cart).toHaveLength(2);
  expect(state.cart[0]).toMatchObject({
    sku_id: 'sku-xl', qty: 1, price: 7990,
    variant_combo: { Couleur: 'Navy Blue', Taille: 'XL' },
  });
  expect(state.cart[1]).toMatchObject({
    sku_id: 'sku-m', qty: 1, price: 8990,
    variant_combo: { Couleur: 'Navy Blue', Taille: 'M' },
  });

  // L'ordre des propriétés du JSON ne fait pas partie de l'identité SKU.
  state.modalVariantCombo = { Taille: 'M', Couleur: 'Navy Blue' };
  addToCart({ ...robe, sku_id: 'sku-m', price_kmf: 8990 }, 1);
  expect(state.cart).toHaveLength(2);
  expect(state.cart[0].qty).toBe(1);
  expect(state.cart[1].qty).toBe(2);
  expect(mockSaveCart).toHaveBeenCalledTimes(3);
});

test('P0 — rail de transport distinct : deux lignes même SKU jamais fusionnées', () => {
  const robe = product(7, { price_kmf: 7990 });
  state.modalProduct = robe;
  state.modalVariantCombo = { Taille: 'M' };
  const sku = { ...robe, sku_id: 'sku-m' };
  addToCart(sku, 1, null, { requested_transport_rail: 'SEA_STANDARD' });
  addToCart(sku, 1, null, { requested_transport_rail: 'AIR_EXPRESS' });
  expect(state.cart).toHaveLength(2);
  expect(state.cart.map(i => i.requested_transport_rail)).toEqual(['SEA_STANDARD', 'AIR_EXPRESS']);
});

test('P0 — un SKU explicite différent ne fusionne pas même avec un combo identique', () => {
  const robe = product(7, { price_kmf: 7990 });
  state.modalProduct = robe;
  state.modalVariantCombo = { Taille: 'M' };
  addToCart({ ...robe, sku_id: 'sku-m' }, 1);
  addToCart({ ...robe, sku_id: 'sku-l' }, 1);
  expect(state.cart).toHaveLength(2);
  expect(state.cart.map(i => i.sku_id)).toEqual(['sku-m', 'sku-l']);
});

test('termine l’animation fly-to-cart et nettoie ses particules', () => {
  const source = document.createElement('button');
  source.getBoundingClientRect = () => ({ left: 10, top: 20, width: 20, height: 20 });
  dom.cartBtn.getBoundingClientRect = () => ({ left: 200, top: 40, width: 40, height: 40 });
  // P1-fix (audit desktop 2026-07) : durée de vol 900ms → 500ms, pour que la
  // particule libère la zone actions plus vite (owner : b-cart.js::flyToCart).
  const timestamps = [1, 501];
  global.requestAnimationFrame = jest.fn((callback) => {
    callback(timestamps.shift() || 501);
    return 1;
  });

  addToCart(product(2, { image_url: '/img/p2.jpg' }), 1, source);
  expect(document.body.querySelectorAll('[style*="z-index: 9998"]')).toHaveLength(6);
  // Décollage : 350ms → 150ms.
  jest.advanceTimersByTime(150);
  expect(dom.cartBadge.classList.contains('bump')).toBe(true);
  // Nettoyage post-impact : 200ms → 120ms.
  jest.advanceTimersByTime(120);
  expect(document.body.querySelectorAll('[style*="z-index: 9998"]')).toHaveLength(0);
  // Verrouille aussi la classe stable utilisée par les oracles Playwright
  // (assertNoOverlayOnActions) : l'élément doit être identifiable et
  // effectivement retiré du DOM après nettoyage.
  expect(document.body.querySelectorAll('.k-fly-particle')).toHaveLength(0);
});


/* FLY-CART-GEOMETRY regression :
   un ajout depuis une modale ouverte ne doit jamais remplacer le transform
   CSS qui centre #k-modal-cart-btn. */
test('fly-to-cart vers le panier modal conserve sa géométrie après impact', () => {
  const source = document.createElement('button');
  source.getBoundingClientRect = () => ({
    left: 10, top: 300, width: 40, height: 40,
  });

  const modalOverlay = document.createElement('div');
  modalOverlay.classList.add('open');

  const modalCartBtn = document.getElementById('k-modal-cart-btn');
  const modalBadge = document.createElement('span');
  modalBadge.className = 'k-modal-cart-badge';
  modalCartBtn.appendChild(modalBadge);

  modalCartBtn.getBoundingClientRect = () => ({
    left: 180, top: 20, width: 42, height: 42,
  });

  const previousOverlay = dom.modalOverlay;
  const previousModalCartBtn = dom.modalCartBtn;
  const previousModalBadge = dom.modalCartBadge;

  dom.modalOverlay = modalOverlay;
  dom.modalCartBtn = modalCartBtn;
  dom.modalCartBadge = modalBadge;

  const timestamps = [1, 501];
  global.requestAnimationFrame = jest.fn((callback) => {
    callback(timestamps.shift() || 501);
    return 1;
  });

  try {
    addToCart(product(22, { image_url: '/img/p22.jpg' }), 1, source);

    // 150 ms : départ de l'arc puis impact synchrone via le rAF stub.
    jest.advanceTimersByTime(150);

    expect(modalBadge.classList.contains('bump')).toBe(true);

    // Invariant métier/visuel : le JS ne possède pas la géométrie du bouton.
    // Le translate(-50%, -50%) reste donc exclusivement dans le CSS.
    expect(modalCartBtn.style.transform).toBe('');
    expect(modalCartBtn.style.transition).toBe('');

    jest.advanceTimersByTime(120);
    expect(document.querySelectorAll('.k-fly-particle')).toHaveLength(0);
  } finally {
    dom.modalOverlay = previousOverlay;
    dom.modalCartBtn = previousModalCartBtn;
    dom.modalCartBadge = previousModalBadge;
  }
});

test.each([false, true])('le vrai bouton Ajouter ferme la fiche seulement après mutation (%s desktop)', (desktop) => {
  mockIsDesktop.mockReturnValue(desktop);
  const emitSpy = jest.spyOn(bus, 'emit');
  try {
    dom.qtyMinus = document.createElement('button');
    dom.qtyPlus = document.createElement('button');
    dom.modalQtyVal = document.createElement('span');
    state.modalProduct = product(3);
    state.modalProductDetail = null;
    state.modalSelection = null;
    setupModalCart();
    _syncModalQtyUI();
    dom.addCartBtn.click();
    expect(state.cart).toHaveLength(0);
    expect(emitSpy).not.toHaveBeenCalledWith('modal:close');
    state.modalProductDetail = { inventory_model: 'SIMPLE', option_axes: [], media: [] };
    _syncModalQtyUI();
    dom.addCartBtn.click();
    expect(state.cart).toHaveLength(1);
    expect(state.cart[0].product.id).toBe(3);
    expect(emitSpy).toHaveBeenCalledWith('modal:close');
    jest.advanceTimersByTime(1500);
    expect(dom.addCartBtn.classList.contains('confirmed')).toBe(false);
  } finally {
    emitSpy.mockRestore();
    state.modalProductDetail = null;
    state.modalSelection = null;
  }
});

test('câble image, nom, quantité et suppression dans le drawer', () => {
  const emitSpy = jest.spyOn(bus, 'emit');
  state.cart = [{ product: product(5, { image_url: '/img/p5.jpg' }), qty: 2 }];
  renderCartBody();
  expect(dom.cartBody.querySelector('.k-cart-item-unit').textContent).toContain('× 2');
  dom.cartBody.querySelector('.k-cart-item-img').click();
  expect(emitSpy).toHaveBeenCalledWith('modal:open', { id: 5 });

  renderCartBody();
  // Classe canonique corrigée dans b-cart.js : .k-qty-ctrl (mandat §2, mismatch CSS résolu)
  dom.cartBody.querySelectorAll('.k-qty-ctrl')[1].click();
  expect(state.cart[0].qty).toBe(3);
  dom.cartBody.querySelectorAll('.k-qty-ctrl')[0].click();
  expect(state.cart[0].qty).toBe(2);
  dom.cartBody.querySelector('.k-cart-item-remove').click();
  expect(state.cart).toHaveLength(0);
  emitSpy.mockRestore();
});

test('P0 — drawer : deux tailles visibles, plus/moins ne modifient que leur ligne', () => {
  const robe = product(7, { price_kmf: 7990 });
  state.cart = [
    { product: { ...robe, sku_id: 'sku-xl' }, sku_id: 'sku-xl', qty: 2,
      variant_combo: { Couleur: 'Navy Blue', Taille: 'XL' } },
    { product: { ...robe, sku_id: 'sku-m' }, sku_id: 'sku-m', qty: 1,
      variant_combo: { Couleur: 'Navy Blue', Taille: 'M' } },
  ];

  renderCartBody();
  const lines = dom.cartBody.querySelectorAll('.k-cart-item');
  expect(lines).toHaveLength(2);
  expect(lines[0].querySelector('.k-cart-item-variant').textContent).toContain('Taille : XL');
  expect(lines[1].querySelector('.k-cart-item-variant').textContent).toContain('Taille : M');
  lines[1].querySelectorAll('.k-qty-ctrl')[1].click();
  expect(state.cart.map(i => i.qty)).toEqual([2, 2]);
  renderCartBody();
  dom.cartBody.querySelectorAll('.k-cart-item')[0].querySelectorAll('.k-qty-ctrl')[0].click();
  expect(state.cart.map(i => i.qty)).toEqual([1, 2]);
});

test('le CTA vide ferme le drawer et réactive la boutique', () => {
  document.body.classList.add('cart-open');
  dom.cartOverlay.classList.add('open');
  dom.cartDrawer.classList.add('open');
  renderCartBody();
  document.getElementById('k-cart-empty-shop').click();
  expect(document.body.classList.contains('cart-open')).toBe(false);
  expect(document.querySelector('[data-tab="shop"]').classList.contains('active')).toBe(true);
});

test('rend le side-cart, sa promo, sa variante et ses mutations', () => {
  const sc = mountSideCart();
  state.cart = [
    { product: product(1), qty: 1 },
    { product: product(2, { image_url: '/img/p2.jpg', promo_pct: 20 }), qty: 2, variant_label: 'Rouge / XL' },
  ];
  bus.emit('side-cart:render');

  expect(document.getElementById('k-bnav-cart-label').textContent).toBe('5000 KMF');
  expect(sc.querySelectorAll('.k-sc-item')).toHaveLength(2);
  expect(sc.querySelector('.k-sc-item').textContent).toContain('Rouge / XL');
  expect(sc.querySelector('.k-sc-item-old-price')).not.toBeNull();

  sc.querySelector('.k-sc-step-plus').click();
  expect(state.cart[1].qty).toBe(3);
  bus.emit('side-cart:render');
  sc.querySelector('.k-sc-item-remove').click();
  expect(state.cart).toHaveLength(1);
});

test('side-cart : Voir, Commander, Vider et état vide', () => {
  const sc = mountSideCart();
  state.cart = [{ product: product(13), qty: 1 }];
  mockGetScrollY.mockReturnValue(345);
  const emitSpy = jest.spyOn(bus, 'emit');
  bus.emit('side-cart:render');
  sc.querySelector('#k-sc-cta').click();
  expect(scroll.savedY).toBe(345);
  sc.querySelector('#k-sc-checkout').click();
  expect(emitSpy).toHaveBeenCalledWith('checkout:open');

  window.confirm.mockReturnValueOnce(false);
  sc.querySelector('#k-sc-clear').click();
  expect(state.cart).toHaveLength(1);
  window.confirm.mockReturnValueOnce(true);
  sc.querySelector('#k-sc-clear').click();
  expect(state.cart).toHaveLength(0);
  bus.emit('side-cart:render');
  expect(document.getElementById('k-bnav-cart-label').textContent).toBe('Panier');
  emitSpy.mockRestore();
});

test('charge un panier legacy puis un panier API personnalisé', async () => {
  window.history.replaceState({}, '', '/boutique?cart=21:2,22:1');
  state.products = [product('21'), product('22')];
  loadSharedCart();
  jest.advanceTimersByTime(200);
  jest.advanceTimersByTime(500);
  expect(state.cart).toHaveLength(2);
  expect(dom.cartDrawer.classList.contains('open')).toBe(true);

  mountDrawer();
  state.cart = [];
  state.products = [product('31')];
  window.history.replaceState({}, '', '/boutique?share=tok-abc');
  mockApiGet.mockResolvedValue({ sharer_name: 'Amina', items: [{ product_id: '31', qty: 4 }] });
  loadSharedCart();
  await settleAsync();
  jest.advanceTimersByTime(200);
  jest.advanceTimersByTime(500);
  expect(state.shareToken).toBe('tok-abc');
  expect(state.cart[0].qty).toBe(4);
  expect(dom.cartHeaderTitle.textContent).toBe('🎁 Panier de Amina');
});

test('signale une erreur API de panier partagé', async () => {
  window.history.replaceState({}, '', '/boutique?share=bad-token');
  mockApiGet.mockRejectedValue(new Error('réseau'));
  const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  loadSharedCart();
  await settleAsync();
  expect(mockShowToast).toHaveBeenCalledWith('Impossible de charger le panier partagé.', 'error');
  warnSpy.mockRestore();
});

test('ignore l’appui long historique et adapte le placeholder', () => {
  const control = document.createElement('div');
  control.className = 'k-card-add in-cart';
  control.dataset.add = '41';
  control.innerHTML = '<button type="button" data-action="increment">+</button>';
  document.body.appendChild(control);
  state.cart = [{ product: product('41'), qty: 2 }];

  control.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  jest.advanceTimersByTime(400);
  expect(control.classList.contains('stepper-open')).toBe(false);
  expect(control.querySelector('.k-card-add-stepper')).toBeNull();

  const input = document.getElementById('k-search-input');
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 320 });
  window.dispatchEvent(new Event('resize'));
  expect(input.placeholder).toBe('Rechercher...');
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 600 });
  window.dispatchEvent(new Event('resize'));
  expect(input.placeholder).toBe('Rechercher un produit...');
});
