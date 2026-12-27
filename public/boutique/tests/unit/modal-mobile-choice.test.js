'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
// Fiche mobile : la galerie suit la couleur choisie, et le choix survit au feuilletage.

const mockHandlers = {};
jest.mock('../../js/b-bus.js', () => ({
  bus: { on: (event, fn) => { (mockHandlers[event] ||= []).push(fn); }, emit: jest.fn() },
}));
jest.mock('../../js/b-store.js', () => ({
  state: {}, dom: {}, modalZone: () => null, getRequestedTransportRail: () => null,
}));
jest.mock('../../js/b-modal-product.js', () => ({ buildCarouselSlides: jest.fn(), goToSlide: jest.fn() }));
jest.mock('../../js/b-modal-image-ux.js', () => ({ setupImageUX: jest.fn() }));
jest.mock('../../js/b-modal.js', () => ({ closeModal: jest.fn() }));
jest.mock('../../js/b-cart.js', () => ({ addToCart: jest.fn() }));
jest.mock('../../js/b-share-cart.js', () => ({ startShareFlow: jest.fn() }));
jest.mock('../../js/b-scroll-owner.js', () => ({ isDesktop: jest.fn(() => false) }));

const { state, dom } = require('../../js/b-store.js');
const { isDesktop } = require('../../js/b-scroll-owner.js');
const { buildCarouselSlides } = require('../../js/b-modal-product.js');
const { createModalSelection, selectModalOption } = require('../../js/view-models/modal-selection-model.js');
const { renderMobileProductDetail } = require('../../js/b-modal-mobile-product.js');
const { setupProductDetailModal } = require('../../js/b-modal-product-detail-bootstrap.js');

const photo = id => ({ id, url: `/${id}.jpg`, option_values: {} });
const unit = (color, media_ids, available_quantity = 5) => ({
  sku_id: `sku-${color}`, option_values: { color }, media_ids, available_quantity,
  stock_status: available_quantity > 0 ? 'AVAILABLE' : 'OUT_OF_STOCK',
});
const bag = (id = 'sac', noir = 5) => ({
  contract_version: '1', inventory_model: 'SKU', product: { id, name: 'Sac' }, pricing: {},
  option_axes: [{ key: 'color', display_name: 'Couleur', values: [{ value: 'Rose' }, { value: 'Noir' }] }],
  media: ['scene', 'rose', 'noir'].map(photo),
  sellable_units: [unit('Rose', ['rose']), unit('Noir', ['noir'], noir)],
  delivery_options: [],
});
const lastGallery = () => buildCarouselSlides.mock.calls.at(-1)[0].images;
const pick = (detail, value) => selectModalOption(detail, createModalSelection(detail), 'color', value);

beforeEach(() => {
  jest.clearAllMocks();
  isDesktop.mockReturnValue(false);
  document.body.innerHTML = '<div id="k-modal"><div class="k-modal-img-wrap"><button id="k-modal-share-fab"></button></div>'
    + '<div class="k-modal-name-row"><button id="k-modal-fav-btn"></button></div>'
    + '<div class="k-modal-price-row"><span id="k-modal-price"></span></div><div id="k-modal-variants"></div></div>';
  dom.modal = document.getElementById('k-modal');
  dom.modalVariants = document.getElementById('k-modal-variants');
  for (const key of Object.keys(state)) delete state[key];
});

describe('galerie mobile selon la couleur', () => {
  it('sans choix, montre toutes les photos et ne met pas en garde', () => {
    renderMobileProductDetail(bag(), createModalSelection(bag()));
    expect(lastGallery()).toEqual(['/scene.jpg', '/rose.jpg', '/noir.jpg']);
    expect(state.carouselIllustrative).toEqual([false, false, false]);
  });

  it("montre la couleur choisie puis les photos communes, jamais celles d'une autre couleur", () => {
    renderMobileProductDetail(bag(), pick(bag(), 'Noir'));
    expect(lastGallery()).toEqual(['/noir.jpg', '/scene.jpg']);
    expect(state.carouselIllustrative).toEqual([false, true]);
  });

  it('photo unique non rattachée : gardée, signalée comme illustrative', () => {
    const detail = bag();
    detail.media = [photo('scene')];
    detail.sellable_units.forEach((u) => { u.media_ids = []; });
    renderMobileProductDetail(detail, pick(detail, 'Noir'));
    expect(lastGallery()).toEqual(['/scene.jpg']);
    expect(state.carouselIllustrative).toEqual([true]);
  });
});

describe('choix conservé en feuilletant', () => {
  const emit = (event, payload) => (mockHandlers[event] || []).forEach(fn => fn(payload));
  async function open(detail) {
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => detail }));
    state.modalOpen = true;
    state.modalProduct = { id: detail.product.id };
    emit('modal:opened', state.modalProduct);
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  }
  beforeAll(() => setupProductDetailModal());

  it('revient sur la fiche avec la couleur choisie, et place favori et partage près du prix', async () => {
    await open(bag('p1'));
    expect(state.modalSelection.selected_options).toEqual({});
    state.modalSelection = pick(bag('p1'), 'Noir');
    emit('modal:selection-rendered');
    await open(bag('autre'));
    expect(state.modalSelection.selected_options).toEqual({});
    await open(bag('p1'));
    expect(state.modalSelection.selected_sku_id).toBe('sku-Noir');
    const row = document.querySelector('.k-modal-price-row');
    expect(row.querySelector('#k-modal-fav-btn')).not.toBeNull();
    expect(row.querySelector('#k-modal-share-fab')).not.toBeNull();
    emit('modal:closed');
    expect(document.querySelector('.k-modal-img-wrap #k-modal-share-fab')).not.toBeNull();
  });

  it("n'impose pas un choix épuisé entre-temps, ni sur ordinateur", async () => {
    await open(bag('p2'));
    state.modalSelection = pick(bag('p2'), 'Noir');
    emit('modal:selection-rendered');
    await open(bag('p2', 0));
    expect(state.modalSelection.selected_options.color).not.toBe('Noir');
    isDesktop.mockReturnValue(true);
    await open(bag('p2'));
    expect(state.modalSelection.selected_options).toEqual({});
  });
});
