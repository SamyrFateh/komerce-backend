/**
 * @komerce-arch
 * @role          mobile-product-modal-renderer
 * @domain        catalog
 * @layer         ui-renderer
 * @criticality   high
 * @inputs        product_detail_v1, modal_selection_state
 * @outputs       mobile_product_modal_dom
 * @depends       b-store.js, b-utils.js, b-modal-product.js, b-modal-image-ux.js, b-simple-facts.js, view-models/modal-selection-model.js, view-models/modal-cart-product-model.js
 * @used-by       b-modal-product-detail-bootstrap.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      docs/doctrine/DOCTRINE_PRODUCT_DETAIL_CONTRACT.md, docs/boutique/BOUTIQUE_MODAL_ARCHITECTURE.md
 * @impact-areas  product-modal, mobile, sku-selection, delivery-options, media-carousel
 * @version       2026-07 — MDM canonical rewrite
 *
 * Composition canonique mobile v3 :
 *
 *   TOPBAR (sticky, existing shell)
 *   MEDIA (image carousel, promo badge, voir en grand, favori overlay)
 *   IDENTITY COMPACT (name 1-line + ref inline | price + old_price + stock pill + promo tag)
 *   OPTIONS (axes from option_axes[], thumbnails if available)
 *   INFO STRIP (dispo chip + delivery_options[] chips — single horizontal row)
 *   ── fold ──
 *   DESCRIPTION, POINTS FORTS, CARACTÉRISTIQUES, COMPOSITION, ENTRETIEN,
 *   À SAVOIR, SECTIONS ÉDITORIALES COMPLÉMENTAIRES — voir renderBelowFold()
 *   pour l'ordre exact ; contenu piloté par content.* (Lot Content, commit 4)
 *   STICKY CTA BAR (qty + panier + acheter — existing shell actions)
 *
 * renderBelowFold() délègue tri/filtrage/regroupement/"lire la suite" à
 * view-models/product-content-model.js — ce fichier ne possède que le DOM.
 *
 * Removed from mobile composition (MDM-8):
 * - renderSubtotal() → price + qty suffice on product sheet
 * - renderPaymentSection() → belongs to purchase flow, not product sheet
 * - hardcoded reassurance blocks (a duplicated, locally-owned mobile block)
 *
 * Réintroduit (2026-07, fidélité 4 états, état C+D) : réassurance compacte
 * mobile — PAS un nouveau bloc hardcodé, mais un appel à renderTrust(),
 * l'owner unique déjà utilisé par le desktop (b-modal-desktop-product.js).
 * Toujours affichée (produit simple ET enrichi) car garantie transactionnelle
 * factuelle, jamais du contenu éditorial conditionnel. Voir renderTrust().
 *
 * The modal selects and renders. It never reconstructs stock, invents a SKU
 * combination, hardcodes delivery labels, or becomes a mini-checkout.
 */

'use strict';

import { state, dom, getRequestedTransportRail } from './b-store.js';
import { bus } from './b-bus.js';
import { fmtPrice, optimizeImgUrl } from './b-utils.js';
import {
  OPTION_STATE,
  selectModalOption,
} from './view-models/modal-selection-model.js';
import { buildCarouselSlides, goToSlide } from './b-modal-product.js';
import { setupImageUX } from './b-modal-image-ux.js';
import { appendDemonstrationLink } from './b-modal-video.js';
import { renderSimpleFacts, stopListening } from './b-simple-facts.js';
import { wireBuyNowButton } from './b-modal-buybox-shared.js';
import { reconcileDeliverySelection } from './view-models/delivery-mode-model.js';
import { paintDetailFields } from './b-modal-product-fields.js';
import { renderTrust, renderShare, renderOptionList, TRUST_MARKUP } from './b-modal-desktop-product.js';
import {
  buildProductContentViewModel,
  shouldOfferReadMore,
  CONTENT_LABELS,
} from './view-models/product-content-model.js';
import { isDesktop } from './b-scroll-owner.js';
import { isModalPurchaseReady } from './view-models/modal-cart-product-model.js';
import { displayAxisLabel, displayOption, supplierColourRef, optionSwatch, optionThumbnail, orderedOptions, OPTION_LIST_THRESHOLD } from './modal-option-display.js';

/* ── helpers ──────────────────────────────────────────────────── */

// §4 — isMobileViewport() remplacée par !isDesktop() (unification viewport).
function isMobileViewport() {
  return !isDesktop();
}

function isPhotoAxis(axis) {
  return /couleur|color|coloris|teinte/i.test(axis.key || axis.display_name || '');
}

function activeUnit(detail, selection) {
  return (detail.sellable_units || []).find(
    (unit) => unit.sku_id === selection.selected_sku_id
  ) || null;
}

function mediaSignature(selection) {
  return (selection.selected_media || [])
    .map((media) => `${media.id}:${media.url}`)
    .join('|');
}

/** Motif d'un choix indisponible ; n'est lu que pour ceux-là. */
const optionMessage = (optionState) => (optionState === OPTION_STATE.OUT_OF_STOCK ? 'Rupture' : 'Non proposé');

/* ── MDM-2 : Media ────────────────────────────────────────────── */

/**
 * Couleur choisie : sa photo d'abord, puis les photos communes à tout le produit. Celles d'une
 * autre couleur restent hors de la galerie ; balayer ne change donc jamais le choix affiché.
 */
function galleryMedia(detail, selection) {
  const all = detail.media || [];
  const selected = selection.selected_media?.length ? selection.selected_media : all;
  const linked = new Set((detail.sellable_units || []).flatMap((unit) => unit.media_ids || []));
  const isCommon = (media) => !linked.has(media.id) && Object.keys(media.option_values || {}).length === 0;
  if (selected.every(isCommon) || !selection.selected_sku_id) return selected;
  return [...selected, ...all.filter((media) => isCommon(media) && !selected.includes(media))];
}

/** Photo qui ne prouve pas la couleur choisie, quand le produit en propose plusieurs. */
function isIllustrative(detail, selection, media) {
  const axis = (detail.option_axes || []).find(isPhotoAxis);
  if (!axis || axis.values.length < 2 || !selection.selected_options?.[axis.key]) return false;
  const unit = activeUnit(detail, selection);
  if (unit?.media_ids?.includes(media.id)) return false;
  return media.option_values?.[axis.key] !== selection.selected_options[axis.key];
}

function renderMedia(detail, selection, force = false) {
  const media = galleryMedia(detail, selection);
  const signature = `${mediaSignature({ selected_media: media })}#${media.map((item) => Number(isIllustrative(detail, selection, item))).join('')}#${detail.video?.url || ''}`;
  if (!force && state.modalMediaSignature === signature) return;
  state.modalMediaSignature = signature;

  buildCarouselSlides({
    name: detail.product.name,
    images: media.map((item) => item.url),
    media, // preserve reviewed caption and variant association
    video: detail.video,
    image_url: media[0]?.url || '',
  });
  state.carouselIllustrative = media.map((item) => isIllustrative(detail, selection, item));
  goToSlide(0);
  setupImageUX();
}

/* ── MDM-3 : Identity compact ─────────────────────────────────── */

/**
 * M1 — Badge stock à droite du prix (spec mobile §5.5).
 * Trois états dérivés uniquement de `unit.available_quantity` (contrat
 * product_detail_v1, sellable_units[]) : jamais de donnée inventée.
 * Sans unité résolue (ex. sélection incomplète), le pill reste masqué —
 * aucune valeur de repli fictive.
 */
function renderStockPill(unit) {
  const row = dom.modalPrice?.closest('.k-modal-price-row') || dom.modal?.querySelector('.k-modal-price-row');
  if (!row) return;

  const qty = unit?.available_quantity;
  let pill = row.querySelector('#k-modal-stock-pill');

  if (qty == null || Number.isNaN(qty)) {
    if (pill) pill.hidden = true;
    return;
  }

  if (!pill) {
    pill = document.createElement('span');
    pill.id = 'k-modal-stock-pill';
    pill.innerHTML =
      '<span class="k-mdm-stock-pill-dot"></span>' +
      '<span class="k-mdm-stock-pill-label"></span>';
    row.appendChild(pill);
  }

  let variant = 'ok';
  let label = 'En stock';
  if (unit?.stock_status === 'ON_ORDER') {
    variant = 'ok';
    label = 'Sur commande';
  } else if (qty === 0) {
    variant = 'out';
    label = 'Épuisé';
  } else if (qty <= 5) {
    variant = 'low';
    label = `Plus que ${qty}`;
  }

  pill.hidden = false;
  pill.className = `k-mdm-stock-pill k-mdm-stock-pill--${variant}`;
  pill.querySelector('.k-mdm-stock-pill-label').textContent = label;
}

// Chantier déduplication (§3) : name/sku/price/old-price/cat/promo-badge
// sont peints par paintDetailFields() (owner unique, b-modal-product-fields.js
// — même code que desktop, vérifié ligne à ligne avant convergence). Ne
// reste ici que ce qui diverge réellement du desktop : le pill de stock
// (DOM différent de renderStock desktop) et l'effacement de la description
// (déplacée sous le fold, MDM-7 — le desktop l'affiche, le mobile la vide).
function renderIdentity(detail, selection) {
  paintDetailFields(detail, selection);

  // Stock pill — right of price (M1, spec §5.5). Reuses available_quantity
  // from the active SKU unit ; never reconstructed.
  const unit = activeUnit(detail, selection);
  renderStockPill(unit);

  // Description — moved below fold (MDM-7). Clear the legacy inline desc
  // so it doesn't compete with the transactional core.
  if (dom.modalDesc) {
    dom.modalDesc.textContent = '';
    dom.modalDesc.classList.add('u-hidden');
  }
}

/* ── MDM-4 : Options SKU + availability ──────────────────────── */

function mobileAxisLabel(axis) { return displayAxisLabel(axis); }

function renderAxis(detail, selection, axis, onSelectionChanged) {
  const group = document.createElement('section');
  group.className = 'k-vg';
  group.dataset.axisKey = axis.key;

  const label = document.createElement('div');
  label.className = 'k-vg-label';
  const selected = selection.selected_options[axis.key] || '';
  label.innerHTML =
    '<span class="k-vg-label-type"></span>' +
    '<span class="k-vg-label-sep">·</span>' +
    '<span class="k-vg-label-val"></span>';
  label.querySelector('.k-vg-label-type').textContent = mobileAxisLabel(axis);
  label.querySelector('.k-vg-label-val').textContent = selected ? displayOption(axis, selected) : 'Choisir';
  group.appendChild(label);

  const photo = isPhotoAxis(axis) || axis.values.every(option => optionThumbnail(detail, axis, option));
  const wrap = document.createElement('div');
  wrap.className = photo ? 'k-vg-skus' : 'k-vg-sizes';

  const states = new Map(
    (selection.option_states[axis.key] || []).map((entry) => [
      entry.value,
      entry.state,
    ])
  );

  const options = orderedOptions(axis);
  // Un seul choix, déjà retenu et disponible : la ligne « Taille · 5,5 m » suffit.
  if (options.length === 1 && selected === options[0].value && states.get(selected) === OPTION_STATE.AVAILABLE) {
    group.classList.add('k-vg--single');
    return group;
  }
  if (!photo && options.length > OPTION_LIST_THRESHOLD) {
    group.appendChild(renderOptionList(detail, selection, axis, options, states, onSelectionChanged));
    return group;
  }

  options.forEach((option) => {
    const stateValue = states.get(option.value) || OPTION_STATE.INCOMPATIBLE;
    const active = selected === option.value;
    const unavailable = stateValue !== OPTION_STATE.AVAILABLE;
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.optionValue = option.value;
    button.dataset.optionState = stateValue;
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
    button.setAttribute(
      'aria-label',
      `${mobileAxisLabel(axis)} ${displayOption(axis, option.value)}${
        unavailable ? ` — ${optionMessage(stateValue)}` : ''
      }`
    );

    const thumbnail = photo && optionThumbnail(detail, axis, option);
    if (thumbnail) {
      button.className = `k-sku${active ? ' k-sku--active' : ''}${
        unavailable ? ' k-vp--out' : ''
      }`;
      const image = document.createElement('img');
      image.src = optimizeImgUrl(thumbnail, 140);
      image.alt = '';
      image.loading = 'lazy';
      const name = document.createElement('span');
      name.className = 'k-sku-name';
      name.textContent = displayOption(axis, option.value);
      button.appendChild(image);
      button.appendChild(name);
    } else if (photo && optionSwatch(option.value)) {
      // Swatch couleur pur : le choix reste lisible sans dépendre
      // uniquement de la teinte. Le rond porte la couleur, le bouton
      // conserve le nom visible et l'aria-label complet.
      button.className = `k-sku k-sku--color${active ? ' k-sku--active' : ''}${
        unavailable ? ' k-vp--out' : ''
      }`;

      const swatch = document.createElement('span');
      swatch.className = 'k-sku-color-dot';
      swatch.style.background = optionSwatch(option.value);
      swatch.setAttribute('aria-hidden', 'true');

      const name = document.createElement('span');
      name.className = 'k-sku-name';
      name.textContent = displayOption(axis, option.value);

      button.append(swatch, name);
      button.title = displayOption(axis, option.value);
    } else {
      button.className = `k-vp${active ? ' k-vp--active' : ''}${
        unavailable ? ' k-vp--out' : ''
      }`;
      button.textContent = displayOption(axis, option.value);
    }

    button.addEventListener('click', () => {
      state.modalSelection = selectModalOption(
        detail,
        state.modalSelection,
        axis.key,
        option.value
      );
      onSelectionChanged();
      // Même convergence post-rendu SKU que sur desktop : aucune CTA ne
      // conserve l'aria-disabled d'une sélection précédente achetable.
      bus.emit('modal:selection-rendered');
    });

    wrap.appendChild(button);
  });

  group.appendChild(wrap);
  if (axis.values.some(option => supplierColourRef(axis, option.value) && !optionThumbnail(detail, axis, option))) {
    const note = document.createElement('small');
    note.textContent = 'Les couleurs numérotées sont des références fournisseur.';
    group.appendChild(note);
  }
  return group;
}

function renderSelectionMessage(root, selection) {
  const message = document.createElement('div');
  message.id = 'k-modal-selection-message';
  message.className = 'k-mdm-selection-msg';
  message.setAttribute('role', 'status');
  message.setAttribute('aria-live', 'polite');

  // Les labels de chaque axe portent déjà le guidage "Choisir".
  // Ne répéter ici que les messages réellement utiles :
  // rupture, incompatibilité, combinaison non proposée, etc.
  const rawMessage = String(selection.selection_message || '').trim();
  const isGenericGuidance =
    rawMessage === 'Choisissez vos options' ||
    rawMessage === 'Choisissez la suite';

  message.textContent = isGenericGuidance ? '' : rawMessage;
  message.hidden = !message.textContent;
  root.appendChild(message);
}

/* ── Icône livraison (SVG uniquement — doctrine "un seul langage graphique") ──
 * Dupliquée volontairement côté desktop (b-modal-desktop-product.js) : les deux
 * surfaces ont des rendus DOM distincts par architecture (cf. reference-modale-
 * architecture.html), ce n'est pas un état partagé qui justifierait un import. */
function _deliveryIconSvg(isAir) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('aria-hidden', 'true');
  if (isAir) {
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', '22'); line.setAttribute('y1', '2');
    line.setAttribute('x2', '11'); line.setAttribute('y2', '13');
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    poly.setAttribute('points', '22 2 15 22 11 13 2 9 22 2');
    svg.append(line, poly);
  } else {
    const path1 = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path1.setAttribute('d', 'M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z');
    const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    poly.setAttribute('points', '3.27 6.96 12 12.01 20.73 6.96');
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', '12'); line.setAttribute('y1', '22.08');
    line.setAttribute('x2', '12'); line.setAttribute('y2', '12');
    svg.append(path1, poly, line);
  }
  return svg;
}

/* ── MDM-5 : Info strip (dispo + delivery chips) ──────────────── */

function renderInfoStrip(detail, selection, root) {
  const strip = document.createElement('div');
  strip.className = 'k-mdm-info-strip';
  strip.dataset.infoStrip = '1';

  // Aucun guidage générique ici : chaque axe porte déjà "Choisir".
  // Les seuls messages de sélection utiles (rupture, incompatibilité...)
  // sont rendus séparément par renderSelectionMessage().

  const heading = document.createElement('div');
  heading.className = 'k-mdm-delivery-heading';
  heading.textContent = 'Livraison';
  strip.appendChild(heading);

  // Delivery chips — exclusively from detail.delivery_options[]
  // Never hardcoded. Zero chips if array is empty. Les options indisponibles
  // restent affichées (info transparente, comportement historique du chip
  // mobile) mais ne participent jamais au choix interactif.
  const options = detail?.delivery_options || [];
  const availableOptions = options.filter((option) => option.available !== false);
  // Plusieurs options réellement disponibles → chaque chip disponible
  // devient un choix explicite (role=radio), miroir du sélecteur desktop
  // (.k-dsel-wrap) — voir b-modal-desktop-product.js::renderDeliverySelector.
  const isInteractive = availableOptions.length > 1;
  const selectedRail = isInteractive ? getRequestedTransportRail() : null;

  if (isInteractive) {
    strip.setAttribute('role', 'radiogroup');
    strip.setAttribute('aria-label', 'Mode de livraison');
  }

  options.forEach((option) => {
    const isAir = typeof option.code === 'string' && option.code.startsWith('AIR_');
    const isClickable = isInteractive && option.available !== false;
    const isSelected = isClickable && option.code === selectedRail;
    const chip = document.createElement(isClickable ? 'button' : 'span');
    chip.className = `k-mdm-chip k-mdm-chip--delivery${isAir ? ' k-mdm-chip--air' : ''}`;
    if (isClickable) {
      chip.type = 'button';
      chip.dataset.rail = option.code;
      chip.setAttribute('role', 'radio');
      chip.setAttribute('aria-checked', String(isSelected));
      if (isSelected) chip.classList.add('k-mdm-chip--delivery-selected');
    }
    const iconWrap = document.createElement('span');
    iconWrap.className = 'k-mdm-chip-icon';
    iconWrap.appendChild(_deliveryIconSvg(isAir));
    const labelSpan = document.createElement('span');
    labelSpan.className = 'k-mdm-chip-label';
    labelSpan.textContent = option.label;
    chip.append(iconWrap, labelSpan);

    // P1 livraison mobile (2026-07) : chaque mode de livraison a sa propre
    // zone verticale (chip pleine largeur, meta sur sa propre ligne) au lieu
    // d'une rangée horizontale dense — voir CSS .k-mdm-chip--delivery.
    // Append meta (price, ETA) if provided by contract
    const meta = [];
    if (option.price_kmf != null) meta.push(fmtPrice(option.price_kmf));
    if (option.eta_label) meta.push(option.eta_label);
    if (meta.length > 0) {
      const metaSpan = document.createElement('span');
      metaSpan.className = 'k-mdm-chip-meta';
      metaSpan.textContent = meta.join(' · ');
      chip.appendChild(metaSpan);
    }

    if (isClickable) {
      chip.addEventListener('click', () => {
        state.modalDeliverySelection = { requested_transport_rail: option.code };
        strip.querySelectorAll('.k-mdm-chip--delivery[data-rail]').forEach((c) => {
          const active = c.dataset.rail === option.code;
          c.classList.toggle('k-mdm-chip--delivery-selected', active);
          c.setAttribute('aria-checked', String(active));
        });
      });
    }

    strip.appendChild(chip);
  });

  // Fallback: no delivery options at all
  if (options.length === 0) {
    const fallback = document.createElement('span');
    fallback.className = 'k-mdm-chip k-mdm-chip--delivery';
    const fallbackIcon = document.createElement('span');
    fallbackIcon.className = 'k-mdm-chip-icon';
    fallbackIcon.appendChild(_deliveryIconSvg(false));
    const fallbackLabel = document.createElement('span');
    fallbackLabel.className = 'k-mdm-chip-label';
    fallbackLabel.textContent = 'Livraison communiquée à la commande';
    fallback.append(fallbackIcon, fallbackLabel);
    strip.appendChild(fallback);
  }

  root.appendChild(strip);
}

/* ── MDM-6 : Actions state (CTA enable/disable) ──────────────── */

function renderActions(detail, selection) {
  const isSku = detail.inventory_model === 'SKU';
  const enabled = isModalPurchaseReady(state.modalProduct || detail.product, detail, selection);
  const message = document.getElementById('k-modal-selection-message');
  if (!enabled && !isSku && message) {
    message.textContent = 'Choix d’option momentanément indisponible — achat désactivé.';
    message.hidden = false;
  }
  // Mandat §3.2 — remplacement, jamais coexistence (voir b-modal-desktop-product.js
  // pour le même correctif côté desktop).
  [dom.addCartBtn, document.getElementById('k-buy-now-btn')].forEach(
    (button) => {
      if (!button) return;
      button.hidden = false;
      button.disabled = !enabled;
      if (!enabled)
        button.setAttribute('aria-describedby', 'k-modal-selection-message');
      else button.removeAttribute('aria-describedby');
    }
  );

  // Stepper: disabled for SKU products (product-id-first mutation is invalid
  // for SKU inventory — see PDC-6 doctrine note)
  [dom.qtyMinus, dom.qtyPlus].forEach((control) => {
    if (!control) return;
    control.disabled = isSku || !enabled;
  });

  wireBuyNowButton(document.getElementById('k-buy-now-btn'));
}

/* ── MDM-7 : Below-fold enriched content ─────────────────────── */

/**
 * Section générique "texte replié" — utilisée par la description longue et
 * par toute section éditoriale de type TEXT. Le bouton "Lire la suite"
 * n'est posé que si offerReadMore est vrai (contenu réellement masqué par
 * le clamp visuel) — jamais un bouton systématique (règle UX mobile).
 */
function appendTextSection(root, { heading, lead = '', text, offerReadMore }) {
  const section = document.createElement('section');
  section.className = 'k-mdm-desc-section k-mdm-content-section';

  const headingEl = document.createElement('h4');
  headingEl.className = 'k-mdm-section-heading';
  headingEl.textContent = heading;
  section.appendChild(headingEl);

  if (lead) {
    const leadEl = document.createElement('div');
    leadEl.className = 'k-mdm-desc-lead';
    leadEl.textContent = lead;
    leadEl.title = lead;
    section.appendChild(leadEl);
  }

  const textEl = document.createElement('div');
  textEl.className = offerReadMore ? 'k-mdm-desc-text' : 'k-mdm-desc-text k-mdm-desc-text--expanded';
  textEl.textContent = text;
  section.appendChild(textEl);

  if (offerReadMore) {
    const readMore = document.createElement('button');
    readMore.className = 'k-mdm-read-more';
    readMore.type = 'button';
    readMore.textContent = 'Lire la suite';
    readMore.addEventListener('click', () => {
      const expanded = textEl.classList.toggle('k-mdm-desc-text--expanded');
      readMore.textContent = expanded ? 'Réduire' : 'Lire la suite';
    });
    section.appendChild(readMore);
  }

  root.appendChild(section);
}

/** Section liste à puces compacte — points forts, composition, entretien, avertissements. */
function appendBulletSection(root, { heading, items, variant }) {
  if (!items.length) return;
  const section = document.createElement('section');
  section.className = `k-mdm-content-section k-mdm-content-section--${variant}`;

  const headingEl = document.createElement('h4');
  headingEl.className = 'k-mdm-section-heading';
  headingEl.textContent = heading;
  section.appendChild(headingEl);

  const list = document.createElement('ul');
  list.className = 'k-mdm-bullet-list';
  items.forEach((item) => {
    const li = document.createElement('li');
    li.textContent = item;
    list.appendChild(li);
  });
  section.appendChild(list);
  root.appendChild(section);
}

/** Caractéristiques : liste clé/valeur, regroupée par group_key quand fourni. */
function appendSpecificationsSection(root, specificationGroups) {
  if (!specificationGroups.length) return;
  const section = document.createElement('section');
  section.className = 'k-mdm-content-section k-mdm-content-section--specs';

  const headingEl = document.createElement('h4');
  headingEl.className = 'k-mdm-section-heading';
  headingEl.textContent = CONTENT_LABELS.specifications;
  section.appendChild(headingEl);

  specificationGroups.forEach((group) => {
    if (group.group) {
      const groupHeading = document.createElement('div');
      groupHeading.className = 'k-mdm-spec-group-label';
      groupHeading.textContent = group.group;
      section.appendChild(groupHeading);
    }

    const dl = document.createElement('dl');
    dl.className = 'k-mdm-spec-list';
    group.items.forEach((item) => {
      const dt = document.createElement('dt');
      dt.textContent = item.label;
      const dd = document.createElement('dd');
      dd.textContent = item.unit ? `${item.value} ${item.unit}` : item.value;
      dl.appendChild(dt);
      dl.appendChild(dd);
    });
    section.appendChild(dl);
  });

  root.appendChild(section);
}

/** Sections éditoriales complémentaires — TEXT/BULLETS/KEY_VALUE, déjà ordonnées et filtrées par le view-model. */
function appendEditorialSections(root, sections) {
  sections.forEach((section) => {
    if (section.type === 'TEXT') {
      appendTextSection(root, {
        heading: section.title,
        text: section.text,
        offerReadMore: section.offer_read_more,
      });
      return;
    }

    if (section.type === 'BULLETS') {
      appendBulletSection(root, { heading: section.title, items: section.items, variant: 'editorial' });
      return;
    }

    if (section.type === 'KEY_VALUE') {
      const wrapper = document.createElement('section');
      wrapper.className = 'k-mdm-content-section k-mdm-content-section--specs';
      const headingEl = document.createElement('h4');
      headingEl.className = 'k-mdm-section-heading';
      headingEl.textContent = section.title;
      wrapper.appendChild(headingEl);

      const dl = document.createElement('dl');
      dl.className = 'k-mdm-spec-list';
      section.entries.forEach((entry) => {
        const dt = document.createElement('dt');
        dt.textContent = entry.label;
        const dd = document.createElement('dd');
        dd.textContent = entry.value;
        dl.appendChild(dt);
        dl.appendChild(dd);
      });
      wrapper.appendChild(dl);
      root.appendChild(wrapper);
    }
  });
}

/**
 * Rend le contenu enrichi sous le fold, dans l'ordre canonique : description,
 * points forts, caractéristiques, composition, entretien, avertissements,
 * sections éditoriales complémentaires. Une collection vide ne rend rien —
 * aucune coquille vide, aucun titre orphelin (règle MDM-9 : produit simple →
 * seule la description s'affiche).
 */
function renderBelowFold(detail, root, vm) {
  const description = detail.product.description || '';
  const hasDetails = Boolean(
    description || vm.highlights.length || vm.specificationGroups.length
    || vm.materials.length || vm.care.length || vm.warnings.length
    || vm.sections.length || detail.demonstration_url
  );
  if (!hasDetails) return; // pas de titre ni de séparateur orphelin

  const fold = document.createElement('hr');
  fold.className = 'k-mdm-fold';
  root.appendChild(fold);
  const heading = document.createElement('h3');
  heading.className = 'k-mdm-details-title';
  heading.textContent = 'Détails du produit';
  root.appendChild(heading);

  // Description longue — priorité au texte produit historique ; le chapeau
  // éditorial (content.short_description), quand distinct, l'introduit sans
  // jamais dupliquer le même texte deux fois.
  if (description) {
    const lead =
      vm.shortDescription && vm.shortDescription !== description
        ? vm.shortDescription
        : '';

    appendTextSection(root, {
      heading: 'Description',
      lead,
      text: description,
      offerReadMore: shouldOfferReadMore(description),
    });
  }

  appendDemonstrationLink(root, detail);
  appendBulletSection(root, { heading: CONTENT_LABELS.highlights, items: vm.highlights.map((h) => h.label), variant: 'highlights' });
  appendSpecificationsSection(root, vm.specificationGroups);
  appendBulletSection(root, { heading: CONTENT_LABELS.materials, items: vm.materials, variant: 'materials' });
  appendBulletSection(root, { heading: CONTENT_LABELS.care, items: vm.care, variant: 'care' });
  appendBulletSection(root, { heading: CONTENT_LABELS.warnings, items: vm.warnings, variant: 'warnings' });
  appendEditorialSections(root, vm.sections);
}

/* ── Main render ──────────────────────────────────────────────── */

/**
 * Renders the canonical mobile product composition (v3) from the product
 * detail contract and the shared selection state.
 *
 * Composition order:
 *   1. Info strip (availability + delivery chips)
 *   2. Options (axes) — rendered into #k-modal-variants container
 *   3. Selection message
 *   4. Below-fold content (description)
 *   5. Identity (name, ref, price) — rendered into existing shell DOM
 *   6. Actions state — rendered into existing shell CTA bar
 *   7. Media — rendered into existing carousel
 *
 * Steps 5-7 target existing shell elements (dom.*) rather than the
 * variants container, maintaining compatibility with the shell layout.
 */
export function renderMobileProductDetail(
  detail,
  selection,
  { forceMedia = false } = {}
) {
  const container =
    dom.modalVariants || document.getElementById('k-modal-variants');
  if (!container || !isMobileViewport()) return;

  state.modalProductDetail = detail;
  state.modalSelection = selection;
  // Compatibility: backend SKU resolves from variant_combo
  state.modalVariantCombo = selection.selection_supported
    ? { ...selection.selected_options }
    : {};

  function rerender() {
    renderMobileProductDetail(detail, state.modalSelection);
  }

  // MDM-8: Remove any legacy hardcoded reassurance injected by core
  dom.modal?.querySelector('[data-mobile-reassurance]')?.remove();

  // Fidélité 4 états (2026-07) : calculé une fois, réutilisé pour le
  // below-fold éditorial uniquement. Rien d'inventé ici — `hasEnrichedContent`
  // reflète strictement la présence de données éditoriales réelles
  // (content.*), jamais une heuristique produit.
  const contentVm = buildProductContentViewModel(detail.content);

  // P3-fix : classe CSS pour réduire le hero quand le produit a des variantes
  if (dom.modal) {
    dom.modal.classList.toggle('k-modal--has-variants', Boolean(selection.selection_supported));
    // DOCTRINE (confirmée 2026-07, cf. HANDOFF §6 règle D) : réassurance,
    // partage ET suggestions sont TOUJOURS montés — jamais conditionnés à
    // hasEnrichedContent, sur aucune surface. Les suggestions non-enrichies
    // sont du cross-sell légitime (d'autres produits), pas du faux contenu
    // enrichi sur l'article courant. On ne masque donc plus jamais
    // #k-modal-suggestions via cette classe — la classe
    // .k-modal--suggestions-hidden et sa règle CSS sont retirées.
  }

  // Réassurance transactionnelle — toujours affichée (produit simple ET
  // enrichi), même owner unique que le desktop (voir renderTrust()).
  renderTrust();

  // Partage produit — toujours affiché (produit simple ET enrichi), même
  // owner unique que le desktop (RÉF-2026-07 doc canonique §3 : Partage =
  // Oui/Oui). Absent jusqu'ici côté mobile — renderShare() n'était appelée
  // que depuis renderDesktopProductDetail(), jamais depuis ce renderer.
  renderShare(detail);

  // Clear and rebuild the variants container
  container.innerHTML = '';
  const root = document.createElement('div');
  root.dataset.pdc4Root = '1';
  root.className = 'k-mdm-root';
  container.appendChild(root);

  // Réconcilier l'état de sélection livraison avec le contrat produit courant.
  // Mobile et desktop partagent state.modalDeliverySelection — jamais dataset DOM.
  // Afficher une option, même unique, n'est pas un choix explicite du client :
  // requested_transport_rail reste null tant qu'aucun clic n'a eu lieu. Seul un
  // choix précédent encore valide parmi les options actuelles est conservé.
  const deliveryOptions = detail?.delivery_options || [];
  state.modalDeliverySelection = reconcileDeliverySelection(
    deliveryOptions,
    state.modalDeliverySelection
  );

  // Fiche simple : les dessins se lisent avant tout le reste.
  const simpleFacts = renderSimpleFacts(detail);
  if (simpleFacts) root.appendChild(simpleFacts);

  // MDM-4: Option axes — le produit se configure avant toute information
  // logistique. Sur mobile, Couleur/Taille/etc. restent donc immédiatement
  // après l'identité commerciale.
  if (selection.selection_supported) {
    detail.option_axes.forEach((axis) => {
      root.appendChild(renderAxis(detail, selection, axis, rerender));
    });
  }

  // Selection message (e.g. "L indisponible — rupture")
  renderSelectionMessage(root, selection);

  // MDM-5: Livraison APRÈS les variantes.
  // Un produit simple n'ayant aucun axe, la livraison remonte naturellement
  // juste après l'identité ; un produit configurable présente d'abord tous
  // ses choix produit puis seulement ses choix logistiques.
  renderInfoStrip(detail, selection, root);

  // Réassurance après les choix : sur petit écran, les options passent avant.
  const trust = document.createElement('div');
  trust.className = 'k-modal-trust k-mdm-trust';
  trust.innerHTML = TRUST_MARKUP;
  root.appendChild(trust);

  // MDM-7: Description below fold
  if (simpleFacts) {
    // Le texte reste disponible, replié : il ne concurrence plus les dessins.
    const more = document.createElement('details');
    more.className = 'k-simple-more';
    const label = document.createElement('summary');
    label.textContent = 'Plus de détails';
    more.appendChild(label);
    renderBelowFold(detail, more, { ...contentVm, highlights: [] });
    if (more.childElementCount > 1) root.appendChild(more);
  } else {
    renderBelowFold(detail, root, contentVm);
  }

  // MDM-3: Identity into shell DOM
  renderIdentity(detail, selection);

  // MDM-6: Actions state into shell CTA bar
  renderActions(detail, selection);

  // MDM-2: Media into shell carousel
  renderMedia(detail, selection, forceMedia);
}

export function clearMobileProductDetailState() {
  stopListening();
  state.modalProductDetail = null;
  state.modalSelection = null;
  state.modalMediaSignature = '';
}
