'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
jest.mock('../../js/cart-public-api.js', () => ({ addToCart: jest.fn((product) => ({ product })) }));
jest.mock('../../js/b-utils.js', () => ({ ...jest.requireActual('../../js/b-utils.js'), showToast: jest.fn() }));
jest.mock('../../js/product-store.js', () => ({ currentMarketCode: jest.fn(() => 'CG') }));

const { mountFixture, resetState } = require('./helpers/boutiqueTestKit.js');
const { bus } = require('../../js/b-bus.js');
const { state } = require('../../js/b-store.js');
const { addToCart } = require('../../js/cart-public-api.js');
const { setupPdpKit } = require('../../js/b-pdp-kit.js');

const product = (id, name, amount) => ({ id, name, image_url: '/' + id + '.webp', price_kmf: amount, market_price_source: 'LOCAL_ACTIVE', market_price_effective_amount: amount, market_price_currency: 'XAF' });
const robe = product('p1', 'Robe', 30000), voile = product('p2', 'Voile', 10000), bijou = product('p3', 'Bijou', 5000);
const unit = (sku, size) => ({ sku_id: sku, stock_status: 'AVAILABLE', available_quantity: 5, option_values: size ? { size } : {}, media_ids: [] });
const sized = (p) => ({ product: p, inventory_model: 'SKU', media: [], option_axes: [{ key: 'size', display_name: 'size', values: [{ value: 'S' }, { value: 'M' }] }], sellable_units: [unit(p.id + '-S', 'S'), unit(p.id + '-M', 'M')] });
const plain = (p) => ({ product: p, inventory_model: 'SKU', media: [], option_axes: [], sellable_units: [unit(p.id + '-U')] });
let answers, slot;
const settle = async () => { for (let n = 0; n < 12; n += 1) await Promise.resolve(); };
const show = async (p) => { state.modalProduct = p; bus.emit('modal:detail-ready'); await settle(); };
const dialog = () => document.querySelector('.k-kit-dialog');
const tap = (label) => [...dialog().querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') || b.textContent).startsWith(label)).click();
const lines = () => [...dialog().querySelectorAll('.k-kit-line')].map((l) => [l.querySelector('strong').textContent, l.querySelector('.k-kit-qty')?.textContent || '0']);
const plainText = (node) => node.textContent.replace(/[\u202f\u00a0]/g, ' ');

beforeAll(() => {
  setupPdpKit();
  HTMLDialogElement.prototype.showModal ||= function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close ||= function close() { this.open = false; this.dispatchEvent(new Event('close')); };
});
beforeEach(() => {
  bus.emit('modal:closed');
  resetState(state);
  mountFixture('<div id="k-modal-kit" hidden></div>');
  slot = document.getElementById('k-modal-kit');
  addToCart.mockClear();
  answers = { kits: [{ kit_ref: 'KIT-1', name: 'Mariage', description: 'Tout pour le jour J', source: 'KIT', items: [{ quantity: 2, included: true, product: voile }, { quantity: 1, included: true, product: robe }, { quantity: 1, included: false, product: bijou }] }], p1: sized(robe), p2: plain(voile), p3: plain(bijou) };
  global.fetch = jest.fn(async (url) => {
    const id = /products\/(p\d)\/detail/.exec(url)?.[1];
    const body = id ? answers[id] : { kits: answers.kits };
    return { ok: Boolean(body), json: async () => body };
  });
});

test('sans assemblage ou en cas de panne, la fiche reste telle quelle', async () => {
  answers.kits = [];
  await show(robe);
  expect(slot.hidden).toBe(true);
  global.fetch = jest.fn().mockRejectedValue(new Error('réseau'));
  await show(voile);
  expect(slot.hidden).toBe(true);
});

test('le bloc part de l’article affiché, annonce le total et ne se recharge pas à chaque rendu', async () => {
  await show(robe);
  await show(robe);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(slot.querySelector('.k-kit-title').textContent).toBe('Mariage');
  expect(slot.querySelector('.k-kit-names').textContent).toBe('Avec : Voile');
  expect(plainText(slot.querySelector('.k-kit-open'))).toContain('50 000 XAF');
  answers.kits[0].source = 'ORDERS';
  await show(voile);
  expect(slot.querySelector('.k-kit-title').textContent).toBe('Souvent achetés ensemble');
});

test('le client ajoute, enlève, choisit la taille, puis tout part au panier en une fois', async () => {
  await show(robe);
  slot.querySelector('.k-kit-open').click();
  await settle();
  expect(lines()).toEqual([['Robe', '1'], ['Voile', '2'], ['Bijou', '0']]);
  tap('Ajouter Bijou'); tap('Une unité de moins : Voile');
  expect(plainText(dialog().querySelector('.k-kit-cta'))).toBe('Ajouter 3 articles45 000 XAF');
  // La taille n'est jamais choisie à la place du client.
  dialog().querySelector('.k-kit-cta').click();
  expect(addToCart).not.toHaveBeenCalled();
  expect(dialog().querySelector('.k-kit-error').textContent).toBe('À choisir : taille');
  const size = dialog().querySelector('select'); size.value = 'M'; size.dispatchEvent(new Event('change'));
  tap('Enlever Voile');
  expect(lines()).toEqual([['Robe', '1'], ['Voile', '0'], ['Bijou', '1']]);
  dialog().querySelector('.k-kit-cta').click();
  expect(addToCart.mock.calls.map(([p, qty, , o]) => [p.sku_id, qty, o.variant_combo])).toEqual([['p1-M', 1, { size: 'M' }], ['p3-U', 1, {}]]);
  expect(dialog().open).toBe(false);
  expect(require('../../js/b-utils.js').showToast).toHaveBeenCalledWith('✓ 2 articles au panier', 'success');
});

test('un article devenu indisponible est écarté, sans bloquer les autres', async () => {
  answers.p2 = null;
  await show(robe);
  slot.querySelector('.k-kit-open').click();
  await settle();
  expect(dialog().textContent).toContain('Indisponible');
  expect(lines()[1]).toEqual(['Voile', '0']);
  tap('Enlever Robe');
  expect(dialog().querySelector('.k-kit-cta').disabled).toBe(true);
  bus.emit('modal:closed');
  expect([dialog().open, slot.hidden]).toEqual([false, true]);
});
