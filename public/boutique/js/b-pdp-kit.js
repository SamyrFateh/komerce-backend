/**
 * @komerce-arch
 * @role          product-modal-kit
 * @domain        recommendations
 * @layer         ui-component
 * @criticality   high
 * @inputs        current_product, product_detail_contract, kits_around_product
 * @outputs       assembly_block, adjustable_assembly_dialog, cart_lines
 * @depends       b-bus.js, b-store.js, b-utils.js, cart-public-api.js, b-market-price-format.js, product-store.js, modal-selection-model.js, modal-cart-product-model.js
 * @used-by       main.js
 * @doctrine      suggestions_decouverte_non_intrusives, item_price_is_the_only_price, never_choose_a_variant_silently
 * @impact-areas  modal, product-discovery, cart
 * @version       2027-01
 */
'use strict';

import { bus } from './b-bus.js';
import { state } from './b-store.js';
import { showToast, optimizeImgUrl } from './b-utils.js';
import { addToCart } from './cart-public-api.js';
import { fmtLocalLinesTotal, fmtLocalProductPrice } from './b-market-price-format.js';
import { currentMarketCode } from './product-store.js';
import { displayAxisLabel, displayOption, orderedOptions } from './modal-option-display.js';
import { createModalSelection, selectModalOption } from './view-models/modal-selection-model.js';
import { buildModalCartProduct, quickAddDecision } from './view-models/modal-cart-product-model.js';

const SLOT_ID = 'k-modal-kit';
let installed = false;
let turn = 0;
let shown = null;
let dialog = null;

function node(tag, cls, text) {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text != null) element.textContent = text;
  return element;
}

function button(text, cls, onClick, label) {
  const element = node('button', cls, text);
  element.type = 'button';
  if (label) element.setAttribute('aria-label', label);
  element.addEventListener('click', onClick);
  return element;
}

function picture(product, width) {
  const image = node('img', 'k-kit-img');
  image.alt = '';
  image.loading = 'lazy';
  image.src = optimizeImgUrl(product.image_url || '', width);
  return image;
}

/** Un kit composé porte son nom ; seule une vraie habitude d'achat se dit « souvent achetés ensemble ». */
export function kitTitle(kit) {
  return kit.source === 'ORDERS' ? 'Souvent achetés ensemble' : kit.name;
}

const countLabel = (count) => count + (count > 1 ? ' articles' : ' article');
const totalOf = (lines) => fmtLocalLinesTotal(lines.filter((line) => line.qty > 0)
  .map((line) => ({ product: line.cartProduct || line.product, qty: line.qty, price: (line.cartProduct || line.product).price_kmf })));

/** L'article de la fiche passe en premier, avec le choix déjà fait par le client. */
function linesOf(kit, productId) {
  const lines = kit.items.map((item) => ({ product: item.product, base: item.quantity, qty: item.included ? item.quantity : 0, detail: null, selection: null, error: '' }));
  return [...lines.filter((line) => String(line.product.id) === productId), ...lines.filter((line) => String(line.product.id) !== productId)];
}

function block(kit, productId) {
  const lines = linesOf(kit, productId);
  const section = node('section', 'k-kit-block');
  section.append(node('h3', 'k-kit-title', kitTitle(kit)));
  const strip = node('div', 'k-kit-strip');
  const chosen = lines.filter((line) => line.qty > 0);
  chosen.slice(0, 4).forEach((line, index) => {
    if (index) strip.append(node('span', 'k-kit-plus', '+'));
    strip.append(picture(line.product, 160));
  });
  if (chosen.length > 4) strip.append(node('span', 'k-kit-more', '+' + (chosen.length - 4)));
  const open = button('', 'k-kit-open', () => openKit(kit, productId, open));
  open.append(node('span', null, 'Voir et ajuster'), node('strong', null, totalOf(lines)));
  section.append(strip, node('p', 'k-kit-names', 'Avec : ' + chosen.slice(1).map((line) => line.product.name).join(', ')), open);
  return section;
}

async function detailOf(product, market) {
  const response = await fetch('/api/products/' + encodeURIComponent(product.id) + '/detail?market=' + encodeURIComponent(market), { credentials: 'include' });
  if (!response.ok) throw new Error('detail');
  return response.json();
}

const missingAxes = (line) => (line.detail?.option_axes || []).filter((axis) => !Object.hasOwn(line.selection?.selected_options || {}, axis.key));

function updateLine(line) {
  const product = line.detail ? buildModalCartProduct(line.product, line.detail, line.selection) : null;
  line.cartProduct = product?.sku_id ? product : null;
}

function choices(line, repaint) {
  const wrap = node('div', 'k-kit-choices');
  for (const axis of line.detail.option_axes || []) {
    if (axis.values.length < 2) continue;
    const label = node('label', null, displayAxisLabel(axis));
    const select = node('select');
    select.append(new Option('Choisir', ''));
    for (const option of orderedOptions(axis)) {
      const entry = new Option(displayOption(axis, option.value), option.value);
      const known = line.selection.option_states[axis.key]?.find((candidate) => candidate.value === option.value);
      entry.disabled = Boolean(known) && known.state !== 'AVAILABLE';
      select.append(entry);
    }
    select.value = line.selection.selected_options[axis.key] || '';
    select.addEventListener('change', () => {
      if (!select.value) return;
      line.selection = selectModalOption(line.detail, line.selection, axis.key, select.value);
      line.error = '';
      updateLine(line);
      repaint();
    });
    label.append(select);
    wrap.append(label);
  }
  return wrap;
}

function row(line, repaint) {
  const own = node('li', 'k-kit-line' + (line.qty ? '' : ' is-out'));
  const text = node('div', 'k-kit-text');
  text.append(node('strong', null, line.product.name), node('span', 'k-kit-price', fmtLocalProductPrice(line.cartProduct || line.product)));
  if (line.qty && line.detail) text.append(choices(line, repaint));
  if (line.error) text.append(node('small', 'k-kit-error', line.error));
  const actions = node('div', 'k-kit-actions');
  const set = (qty) => { line.qty = Math.max(0, Math.min(99, qty)); line.error = ''; repaint(); };
  if (line.unavailable) actions.append(node('small', null, 'Indisponible'));
  else if (!line.qty) actions.append(button('Ajouter', 'k-kit-add', () => set(line.base), 'Ajouter ' + line.product.name));
  else {
    actions.append(
      button('−', 'k-kit-step', () => set(line.qty - 1), (line.qty === 1 ? 'Enlever ' : 'Une unité de moins : ') + line.product.name),
      node('span', 'k-kit-qty', String(line.qty)),
      button('+', 'k-kit-step', () => set(line.qty + 1), 'Une unité de plus : ' + line.product.name));
  }
  own.append(picture(line.product, 160), text, actions);
  return own;
}

function ensureDialog() {
  if (dialog?.isConnected) return dialog;
  dialog = node('dialog', 'k-kit-dialog');
  dialog.setAttribute('aria-labelledby', 'k-kit-heading');
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  document.body.append(dialog);
  return dialog;
}

export async function openKit(kit, productId, trigger = null) {
  const host = ensureDialog();
  const market = currentMarketCode();
  const lines = linesOf(kit, productId);
  const head = node('header', 'k-kit-head');
  const heading = node('h2', null, kitTitle(kit));
  heading.id = 'k-kit-heading';
  head.append(heading, button('×', 'k-kit-close', () => host.close(), 'Fermer'));
  const list = node('ul', 'k-kit-list');
  const note = node('p', 'k-kit-note');
  note.setAttribute('role', 'status');
  const add = button('', 'k-kit-cta', confirm);
  const footer = node('footer', 'k-kit-foot');
  footer.append(note, add);
  const body = node('div', 'k-kit-body');
  if (kit.description) body.append(node('p', 'k-kit-desc', kit.description));
  body.append(list);
  host.replaceChildren(head, body, footer);
  let loading = true;

  function paint() {
    const focused = document.activeElement?.getAttribute?.('aria-label');
    list.replaceChildren(...lines.map((line) => row(line, paint)));
    const count = lines.reduce((sum, line) => sum + line.qty, 0);
    add.disabled = loading || !count;
    add.replaceChildren(node('span', null, loading ? 'Chargement…' : count ? 'Ajouter ' + countLabel(count) : 'Aucun article choisi'), node('strong', null, count ? totalOf(lines) : ''));
    if (focused) [...list.querySelectorAll('button')].find((item) => item.getAttribute('aria-label') === focused)?.focus({ preventScroll: true });
  }

  function confirm() {
    const chosen = lines.filter((line) => line.qty > 0);
    for (const line of chosen) {
      const missing = missingAxes(line).map((axis) => displayAxisLabel(axis).toLowerCase());
      if (missing.length) line.error = 'À choisir : ' + missing.join(', ');
      else if (!line.detail || quickAddDecision(line.product, line.detail, line.selection) === 'UNAVAILABLE') line.error = 'Indisponible : enlevez cet article.';
      else line.error = '';
    }
    const blocked = chosen.filter((line) => line.error);
    if (blocked.length) {
      paint();
      note.textContent = blocked.length > 1 ? blocked.length + ' articles demandent un choix.' : 'Un article demande un choix.';
      list.querySelector('.k-kit-error')?.scrollIntoView({ block: 'center' });
      return;
    }
    const added = chosen.filter((line) => addToCart(line.cartProduct || line.product, line.qty, null, { variant_combo: line.selection.selected_options, requested_transport_rail: null }));
    host.close();
    if (added.length) showToast('✓ ' + countLabel(added.reduce((sum, line) => sum + line.qty, 0)) + ' au panier', 'success');
  }

  host.addEventListener('close', () => trigger?.isConnected && trigger.focus({ preventScroll: true }), { once: true });
  paint();
  if (!host.open) host.showModal();
  await Promise.all(lines.map(async (line) => {
    try {
      const current = String(line.product.id) === productId && String(state.modalProductDetail?.product?.id ?? '') === productId;
      line.detail = current ? state.modalProductDetail : await detailOf(line.product, market);
      line.selection = current && state.modalSelection ? state.modalSelection : createModalSelection(line.detail);
      if (quickAddDecision(line.product, line.detail, line.selection) === 'UNAVAILABLE') { line.unavailable = true; line.qty = 0; }
      updateLine(line);
    } catch {
      line.unavailable = true;
      line.qty = 0;
    }
  }));
  loading = false;
  paint();
}

function clear() {
  turn += 1;
  shown = null;
  const slot = document.getElementById(SLOT_ID);
  if (slot) { slot.hidden = true; slot.replaceChildren(); }
}

/** Jamais bloquant : sans assemblage ou en cas de panne, la fiche reste telle quelle. */
async function refresh() {
  const slot = document.getElementById(SLOT_ID);
  const productId = state.modalProduct ? String(state.modalProduct.id) : '';
  const market = currentMarketCode();
  if (!slot || !productId || !market) return clear();
  const key = market + ':' + productId;
  if (shown === key) return undefined;
  clear();
  shown = key;
  const mine = turn;
  try {
    const response = await fetch('/api/product-kits/public?market=' + encodeURIComponent(market) + '&product=' + encodeURIComponent(productId));
    const kits = response.ok ? (await response.json()).kits || [] : [];
    if (mine !== turn || !kits.length) return undefined;
    slot.replaceChildren(...kits.map((kit) => block(kit, productId)));
    slot.hidden = false;
  } catch { /* l'assemblage est un plus : son absence ne gêne pas l'achat */ }
  return undefined;
}

export function setupPdpKit() {
  if (installed) return;
  installed = true;
  bus.on('modal:detail-ready', refresh);
  bus.on('modal:closed', () => { clear(); if (dialog?.open) dialog.close(); });
}
