/**
 * @komerce-arch
 * @role          desktop-product-modal-renderer
 * @domain        catalog
 * @layer         ui-renderer
 * @criticality   high
 * @inputs        product_detail_v1, modal_selection_state
 * @outputs       desktop_product_modal_dom
 * @depends       b-store.js, b-utils.js, b-scroll-owner.js, b-modal-product.js, b-modal-image-ux.js, b-simple-facts.js, view-models/modal-selection-model.js, view-models/modal-cart-product-model.js, view-models/product-content-model.js
 * @used-by       b-modal-product-detail-bootstrap.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      docs/doctrine/DOCTRINE_PRODUCT_DETAIL_CONTRACT.md, docs/boutique/BOUTIQUE_MODAL_ARCHITECTURE.md
 * @impact-areas  product-modal, desktop, sku-selection, delivery-options, media-carousel, product-content
 * @version       2026-07 — Lot Content, commit 4 (contenu enrichi partagé)
 */

'use strict';

import { drawnFacts, renderSimpleFacts } from './b-simple-facts.js';
import { state, dom, modalZone, getRequestedTransportRail } from './b-store.js';
import { bus } from './b-bus.js';
import { fmtPrice, optimizeImgUrl } from './b-utils.js';
import { isDesktop } from './b-scroll-owner.js';
import {
  OPTION_STATE,
  selectModalOption,
} from './view-models/modal-selection-model.js';
import { buildCarouselSlides, goToSlide } from './b-modal-product.js';
import { setupImageUX } from './b-modal-image-ux.js';
import { appendDemonstrationLink } from './b-modal-video.js';
import { renderSubtotalInto, renderPaymentModes, wireBuyNowButton } from './b-modal-buybox-shared.js';
import { deriveDeliveryMode, reconcileDeliverySelection } from './view-models/delivery-mode-model.js';
import { showToast } from './b-cart-core.js';
import { paintDetailFields } from './b-modal-product-fields.js';
import {
  buildProductContentViewModel,
  shouldOfferReadMore,
  CONTENT_LABELS,
} from './view-models/product-content-model.js';
import { isModalPurchaseReady } from './view-models/modal-cart-product-model.js';
import { productShareUrl, shareProduct } from './product-address.js';
import { displayAxisLabel, displayOption, supplierColourRef, optionSwatch, optionThumbnail, orderedOptions, OPTION_LIST_THRESHOLD } from './modal-option-display.js';

let _qtyObserver = null;
let _qtyObservedEl = null;

function isPhotoAxis(axis) {
  return /couleur|color|coloris|teinte/i.test(axis.key || axis.display_name || '');
}

function mediaSignature(selection) {
  return (selection.selected_media || []).map((media) => `${media.id}:${media.url}`).join('|');
}

function renderMedia(detail, selection, force = false) {
  const signature = `${mediaSignature(selection)}#${detail.video?.url || ''}`;
  if (!force && state.modalMediaSignature === signature) return;
  state.modalMediaSignature = signature;

  const media = selection.selected_media && selection.selected_media.length
    ? selection.selected_media
    : (detail.media || []);

  buildCarouselSlides({
    name: detail.product.name,
    images: media.map((item) => item.url),
    media, // preserve reviewed caption and variant association
    video: detail.video,
    image_url: media[0]?.url || '',
  });
  goToSlide(0);
  setupImageUX();
}

// Chantier déduplication (§3) : name/sku/price/old-price/cat/promo-badge
// sont peints par paintDetailFields() (owner unique, b-modal-product-fields.js).
// Ne restent ici que les zones réellement propres au desktop : desc (le
// mobile l'efface, MDM-7) et la neutralisation des anciennes zones legacy
// (aed/flash/stock-bar), qui n'existent pas côté mobile.
function hasDesktopVariants(detail) {
  return Array.isArray(detail?.option_axes) && detail.option_axes.length > 0;
}

function renderIdentity(detail) {
  /* Doctrine PDP v3.1 — §3 (verrouillée) : la BuyBox n'affiche QUE la
     short_description, quel que soit le nombre d'axes (0 / 1 / N). La
     description longue (product.description) vit exclusivement sous le hero
     (renderLongDescription) — jamais remontée ici pour combler un vide laissé
     par une BuyBox plus courte que le hero, jamais tronquée côté client. Le
     vide éventuel de la colonne droite est comblé par les suggestions en rail
     (§1/§8), pas par la description. */
  const shortDescription = buildProductContentViewModel(detail.content).shortDescription;

  if (dom.modalDesc) {
    dom.modalDesc.textContent = shortDescription || '';
    dom.modalDesc.hidden = !shortDescription;
    dom.modalDesc.classList.remove('is-expanded');
  }

  // Les anciennes zones reconstruisaient prix EUR, économie et faux stock depuis
  // le produit brut. PDC-5 les neutralise ; PDC-6 supprimera leur code legacy.
  const aed = document.getElementById('k-modal-aed-price');
  const flash = document.getElementById('k-modal-flash-bar');
  const stockBar = document.getElementById('k-modal-stock-bar');
  if (aed) aed.innerHTML = '';
  if (flash) flash.innerHTML = '';
  if (stockBar) stockBar.innerHTML = '';
}

function renderStock(selection) {
  if (!dom.modalStock) return;

  if (!selection.selection_supported) {
    dom.modalStock.textContent = '';
    dom.modalStock.hidden = true;
    return;
  }

  dom.modalStock.hidden = false;

  if (selection.selected_sku_id) {
    // P2-fix : badge numérique ● N en stock / Plus que N / Épuisé
    // Même logique que renderStockPill() dans b-modal-mobile-product.js
    // (contrat product_detail_v1, sellable_units[].available_quantity)
    const unit = (state.modalProductDetail?.sellable_units || [])
      .find((u) => u.sku_id === selection.selected_sku_id);
    const qty = unit?.available_quantity;

    if (qty == null || Number.isNaN(qty)) {
      dom.modalStock.textContent = '● En stock';
      dom.modalStock.className = 'k-modal-stock k-modal-stock--ok';
    } else if (unit?.stock_status === 'ON_ORDER') {
      dom.modalStock.textContent = '● Sur commande';
      dom.modalStock.className = 'k-modal-stock k-modal-stock--ok';
    } else if (qty === 0) {
      dom.modalStock.textContent = '● Épuisé';
      dom.modalStock.className = 'k-modal-stock k-modal-stock--out';
    } else if (qty <= 5) {
      dom.modalStock.textContent = `● Plus que ${qty}`;
      dom.modalStock.className = 'k-modal-stock k-modal-stock--low';
    } else {
      dom.modalStock.textContent = `● ${qty} en stock`;
      dom.modalStock.className = 'k-modal-stock k-modal-stock--ok';
    }
    return;
  }

  dom.modalStock.textContent = Object.keys(selection.selected_options).length > 0
    ? 'Choisissez la suite'
    : 'Choisissez vos options';
  dom.modalStock.className = 'k-modal-stock';
}

function renderActions(detail, selection) {
  const isSku = detail.inventory_model === 'SKU';
  const enabled = isModalPurchaseReady(state.modalProduct || detail.product, detail, selection);
  const message = document.getElementById('k-modal-selection-message');
  if (!enabled && !isSku && message) {
    message.textContent = 'Choix d’option momentanément indisponible — achat désactivé.';
    message.hidden = false;
  }
  // Mandat §3.2 — remplacement, jamais coexistence. En mode édition d'une
  // liste dont l'utilisateur est le créateur, "Ajouter au panier" et
  // "Acheter maintenant" doivent disparaître (pas seulement se désactiver)
  // pendant que "Ajouter à cette liste" est affiché : avant ce correctif
  // les trois CTA restaient visibles simultanément (capture production).
  [dom.addCartBtn, document.getElementById('k-buy-now-btn')].forEach((button) => {
    if (!button) return;
    button.hidden = false;
    button.disabled = !enabled;
    if (!enabled) button.setAttribute('aria-describedby', 'k-modal-selection-message');
    else button.removeAttribute('aria-describedby');
  });

  // PDC-6 : le stepper modal (+/-) mute encore le panier "product-id first"
  // (quickAdd/quickRemove résolvent par product.id, jamais par selected_sku_id).
  // Ce n'est donc jamais une voie de mutation valide pour un produit SKU,
  // même une fois le SKU résolu et les CTA réactivés. Le stepper reste permis
  // uniquement pour l'inventaire historique/non-SKU où cette mutation reste valide.
  [dom.qtyMinus, dom.qtyPlus].forEach((control) => {
    if (!control) return;
    control.disabled = isSku || !enabled;
  });

  const buyNowBtn = document.getElementById('k-buy-now-btn');
  if (buyNowBtn) buyNowBtn.textContent = '⚡ Acheter';
  wireBuyNowButton(buyNowBtn);

  // P0 : pour les produits SKU, le renderer ne connaît pas la ligne panier
  // correspondant à la taille/couleur courante. Une autre variante déjà au
  // panier ne doit jamais masquer « Ajouter » : b-modal-cart.js est l'unique
  // owner de --filled SKU et synchronise l'état exact après le rendu.
  const actionsEl = modalZone('.k-modal-actions');
  if (actionsEl) {
    if (isSku) {
      actionsEl.classList.remove('k-modal-actions--filled');
    } else {
      // Compatibilité produits simples/legacy : présence product-id-first.
      const productId = detail.product?.id;
      const inCart = Boolean(
        productId != null
        && (state.cart || []).some((item) => String(item.product?.id) === String(productId) && (item.qty || 0) > 0)
      );
      actionsEl.classList.toggle('k-modal-actions--filled', inCart);
    }
  }
}

/** Contenu unique de la réassurance ; le mobile le place après les options. */
export const TRUST_MARKUP = `
    <span class="k-modal-trust-item"><svg viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>Paiement sécurisé</span>
    <span class="k-modal-trust-item"><svg viewBox="0 0 24 24"><rect x="1" y="3" width="15" height="13" rx="2"/><path d="M16 8l4 2v6l-4 2"/></svg>Retrait en relais</span>
  `;

/**
 * Bandeau de garanties transactionnelles — pas de l'enrichissement éditorial,
 * donc toujours affiché, produit simple ou enrichi. Contenu statique : rendu
 * une seule fois par ouverture de modal, pas rebuild à chaque changement de
 * sélection (variantes).
 *
 * Exporté (2026-07, États 4-modale/état C+D) : owner unique reste ce fichier
 * (seul writer de #k-modal-trust, cf. scripts/modal-ownership.contract.json),
 * mais b-modal-mobile-product.js importe et appelle cette même fonction pour
 * peupler la réassurance compacte mobile — pas de duplication de contenu, pas
 * de second writer, juste un second appelant du même owner. L'idempotence
 * (childElementCount) protège contre le double-appel desktop+mobile au même
 * cycle de rendu.
 */
export function renderTrust() {
  const el = document.getElementById('k-modal-trust');
  if (!el || el.childElementCount) return;
  el.innerHTML = TRUST_MARKUP;
}

/**
 * Partage produit (WhatsApp + copier le lien) — dépend de l'id produit,
 * donc rerendu uniquement quand le produit affiché change.
 */
export function renderShare(detail) {
  const fab = document.getElementById('k-modal-share-fab');
  if (fab) {
    fab.hidden = detail?.product?.id == null;
    fab.onclick = () => shareProduct(detail.product);
  }
  const el = document.getElementById('k-modal-share-row');
  if (!el) return;
  const productId = detail?.product?.id;
  if (productId == null) {
    el.innerHTML = '';
    el.dataset.pid = '';
    return;
  }
  if (el.dataset.pid === String(productId)) return;
  el.dataset.pid = String(productId);

  const url = productShareUrl(detail.product);
  const message = encodeURIComponent(`👀 Regarde ce que j'ai trouvé sur Komerce !\n${url}`);
  el.innerHTML = `
    <button class="k-modal-share-btn k-modal-share-btn--wa" type="button" data-href="https://wa.me/?text=${message}">
      <svg viewBox="0 0 24 24" fill="#fff"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/></svg>
      WA
    </button>
    <button class="k-modal-share-btn" type="button" data-action="copy">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/></svg>
      Lien
    </button>
  `;
  el.querySelector('.k-modal-share-btn--wa')?.addEventListener('click', (event) => {
    window.open(event.currentTarget.dataset.href, '_blank');
  });
  el.querySelector('[data-action="copy"]')?.addEventListener('click', () => {
    navigator.clipboard.writeText(url).then(() => showToast('🔗 Lien copié !'));
  });
}

function optionReason(optionState) {
  if (optionState === OPTION_STATE.OUT_OF_STOCK) return 'Rupture';
  if (optionState === OPTION_STATE.INCOMPATIBLE) return 'Non proposé';
  return '';
}

function renderSelectionMessage(root, selection) {
  const message = document.createElement('p');
  message.id = 'k-modal-selection-message';
  message.className = 'k-modal-selection-message';
  message.setAttribute('role', 'status');
  message.setAttribute('aria-live', 'polite');
  message.textContent = selection.selection_message || '';
  message.hidden = !selection.selection_message;
  root.appendChild(message);
}

/**
 * Liste native à ouvrir pour les axes longs (une vingtaine de modèles de téléphone) : même modèle de sélection que les boutons.
 * Un choix indisponible reste visible avec son motif, mais ne peut pas être pris.
 */
export function renderOptionList(detail, selection, axis, options, states, onSelectionChanged) {
  const select = document.createElement('select');
  select.className = 'k-vg-select';
  select.dataset.optionState = OPTION_STATE.AVAILABLE;
  select.setAttribute('aria-label', displayAxisLabel(axis));
  const selected = selection.selected_options[axis.key];
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = 'Choisir';
  placeholder.disabled = true;
  placeholder.selected = !selected;
  select.appendChild(placeholder);
  options.forEach((option) => {
    const stateValue = states.get(option.value) || OPTION_STATE.INCOMPATIBLE;
    const entry = document.createElement('option');
    entry.value = option.value;
    entry.textContent = displayOption(axis, option.value) + (stateValue === OPTION_STATE.AVAILABLE ? '' : ` — ${optionReason(stateValue)}`);
    entry.disabled = stateValue !== OPTION_STATE.AVAILABLE && selected !== option.value;
    entry.selected = selected === option.value;
    select.appendChild(entry);
  });
  select.addEventListener('change', () => {
    if (!select.value) return;
    state.modalSelection = selectModalOption(detail, state.modalSelection, axis.key, select.value);
    onSelectionChanged();
    bus.emit('modal:selection-rendered');
  });
  return select;
}

function renderAxis(detail, selection, axis, onSelectionChanged) {
  const group = document.createElement('section');
  group.className = 'k-vg';
  group.dataset.axisKey = axis.key;

  const label = document.createElement('div');
  label.className = 'k-vg-label';
  const type = document.createElement('span');
  type.className = 'k-vg-label-type';
  type.textContent = displayAxisLabel(axis);
  const sep = document.createElement('span');
  sep.className = 'k-vg-label-sep';
  sep.textContent = '·';
  const value = document.createElement('span');
  value.className = 'k-vg-label-val';
  value.textContent = selection.selected_options[axis.key] ? displayOption(axis, selection.selected_options[axis.key]) : 'Choisir';
  label.append(type, sep, value);
  group.appendChild(label);

  const photo = isPhotoAxis(axis) || axis.values.every(option => optionThumbnail(detail, axis, option));
  const wrap = document.createElement('div');
  wrap.className = photo ? 'k-vg-skus' : 'k-vg-sizes';
  const states = new Map(
    (selection.option_states[axis.key] || []).map((entry) => [entry.value, entry.state])
  );

  const options = orderedOptions(axis);
  if (!photo && options.length > OPTION_LIST_THRESHOLD) {
    group.appendChild(renderOptionList(detail, selection, axis, options, states, onSelectionChanged));
    return group;
  }

  options.forEach((option) => {
    const stateValue = states.get(option.value) || OPTION_STATE.INCOMPATIBLE;
    const active = selection.selected_options[axis.key] === option.value;
    const unavailable = stateValue !== OPTION_STATE.AVAILABLE;
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.optionValue = option.value;
    button.dataset.optionState = stateValue;
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
    button.setAttribute(
      'aria-label',
      `${displayAxisLabel(axis)} ${displayOption(axis, option.value)}${unavailable ? ` — ${optionReason(stateValue)}` : ''}`
    );

    const thumbnail = photo && optionThumbnail(detail, axis, option);
    if (thumbnail) {
      button.className = `k-sku${active ? ' k-sku--active' : ''}${unavailable ? ' k-vp--out' : ''}`;
      const image = document.createElement('img');
      image.src = optimizeImgUrl(thumbnail, 140);
      image.alt = '';
      image.loading = 'lazy';
      const name = document.createElement('span');
      name.className = 'k-sku-name';
      name.textContent = displayOption(axis, option.value);
      button.append(image, name);
    } else if (photo && optionSwatch(option.value)) {
      // F5 — Swatch couleur pur (pas de thumbnail) : cercle CSS coloré
      button.className = `k-sku k-sku--color${active ? ' k-sku--active' : ''}${unavailable ? ' k-vp--out' : ''}`;
      button.style.background = optionSwatch(option.value);
      button.title = displayOption(axis, option.value);
    } else {
      button.className = `k-vp${active ? ' k-vp--active' : ''}${unavailable ? ' k-vp--out' : ''}`;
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
      // Le renderer vient de finir sa mise à jour SKU. Le recalcul en
      // capture du clic peut s'être exécuté AVANT ce rendu : réconcilier
      // après garantit que l'ancienne classe "blocked" est retirée.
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

/**
 * Sélecteur de mode de livraison desktop — dérivé exclusivement de
 * `detail.delivery_options[]`. Aucun libellé, délai ou prix en dur : ce
 * renderer n'invente jamais Maritime/Express, ne connaît que ce que le
 * contrat lui donne. La sélection vit dans `state.modalDeliverySelection`
 * (owner : b-store.js) — jamais dans un dataset DOM.
 */
function renderDeliverySelector(container, detail) {
  const options = (detail?.delivery_options || []).filter((option) => option.available !== false);

  // Une seule option (ou aucune) exposée → pill informative, aucun choix à
  // faire. L'afficher n'est pas une demande explicite du client : on ne
  // force jamais requested_transport_rail ici (cf. reconcileDeliverySelection).
  if (options.length <= 1) {
    const { mode } = deriveDeliveryMode(options);
    const opt = options[0] || null;
    const label = opt?.label || 'Livraison';
    const pill = document.createElement('div');
    pill.className = `k-modal-delivery-pill k-modal-delivery-pill--${mode}`;
    pill.dataset.deliveryMode = mode;
    const icon = document.createElement('span');
    icon.className = 'k-modal-delivery-pill-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.appendChild(_deliveryIconSvg(mode === 'air'));
    pill.appendChild(icon);
    const text = document.createElement('span');
    // Prix + délai issus exclusivement de l'option réelle (contrat) — jamais
    // du mode générique air/sea dérivé du préfixe de code, qui n'a aucune
    // garantie de correspondre à la convention AIR_/SEA_ (ex. FREIGHT_HOME).
    const extra = [opt?.price_kmf != null ? fmtPrice(opt.price_kmf) : null, opt?.eta_label || null]
      .filter(Boolean)
      .join(' · ');
    text.textContent = extra ? `${label} · ${extra}` : label;
    pill.appendChild(text);
    container.appendChild(pill);
    return;
  }

  // Plusieurs options réellement exposées → radiogroup. Le clic est la
  // seule façon d'obtenir un requested_transport_rail non-null : tant
  // qu'aucun bouton n'a été cliqué, aucun n'est sélectionné (aria-checked
  // false partout), même si un choix précédent existait sur un autre
  // produit — reconcileDeliverySelection() a déjà tranché avant l'appel.
  const wrap = document.createElement('div');
  wrap.className = 'k-dsel-wrap';
  wrap.setAttribute('role', 'radiogroup');
  wrap.setAttribute('aria-label', 'Mode de livraison');

  const selectedRail = getRequestedTransportRail();

  options.forEach((option) => {
    const isAir = typeof option.code === 'string' && option.code.startsWith('AIR_');
    const isSelected = option.code === selectedRail;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'k-dsel-btn';
    btn.dataset.rail = option.code;
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(isSelected));
    if (isSelected) btn.classList.add('is-selected');

    const iconWrap = document.createElement('span');
    iconWrap.className = 'k-dsel-icon';
    iconWrap.setAttribute('aria-hidden', 'true');
    iconWrap.appendChild(_deliveryIconSvg(isAir));

    const body = document.createElement('span');
    body.className = 'k-dsel-body';
    const labelEl = document.createElement('span');
    labelEl.className = 'k-dsel-label';
    labelEl.textContent = option.label;
    body.appendChild(labelEl);
    // Délai uniquement si le moteur logistique en fournit un — jamais de
    // texte générique en remplacement d'un eta_label absent.
    if (option.eta_label) {
      const delayEl = document.createElement('span');
      delayEl.className = 'k-dsel-delay';
      delayEl.textContent = option.eta_label;
      body.appendChild(delayEl);
    }

    btn.append(iconWrap, body);

    // Prix uniquement si price_kmf est fourni. Pas de "Inclus"/"Frais à
    // confirmer" par défaut : un rail sans prix stabilisé qui apparaîtrait
    // ici serait une régression de buildDeliveryOptions(), pas un cas à
    // habiller côté frontend.
    if (option.price_kmf != null) {
      const priceEl = document.createElement('span');
      priceEl.className = 'k-dsel-price';
      priceEl.textContent = fmtPrice(option.price_kmf);
      btn.appendChild(priceEl);
    } else if (option.unavailable_reason) {
      const reasonEl = document.createElement('span');
      reasonEl.className = 'k-dsel-price k-dsel-price--pending';
      reasonEl.textContent = option.unavailable_reason;
      btn.appendChild(reasonEl);
    }

    btn.addEventListener('click', () => {
      state.modalDeliverySelection = { requested_transport_rail: option.code };
      wrap.querySelectorAll('.k-dsel-btn').forEach((b) => {
        const active = b.dataset.rail === option.code;
        b.classList.toggle('is-selected', active);
        b.setAttribute('aria-checked', String(active));
      });
    });

    wrap.appendChild(btn);
  });

  container.appendChild(wrap);
}

function renderDeliveryOptions(detail) {
  const el = document.getElementById('k-modal-delivery');
  if (!el) return;
  const deliveryOptions = detail?.delivery_options || [];
  state.modalDeliverySelection = reconcileDeliverySelection(
    deliveryOptions,
    state.modalDeliverySelection
  );
  el.innerHTML = '';
  renderDeliverySelector(el, detail);
}

/* ── Icône livraison (SVG uniquement — doctrine "un seul langage graphique") ──
 * Dupliquée volontairement côté mobile (b-modal-mobile-product.js) : les deux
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


/* ── Lot Content, commit 4 : contenu enrichi sous la zone transactionnelle ──
 * Même view-model que le mobile (view-models/product-content-model.js) —
 * seule la composition DOM diffère. Aucun recalcul métier ici : tri,
 * filtrage, regroupement et décision "Lire la suite" viennent tous du
 * view-model partagé.
 */

function appendEnrichedTextBlock(container, { heading, text, offerReadMore }) {
  const block = document.createElement('div');
  block.className = 'k-modal-enriched-block';

  const title = document.createElement('h3');
  title.className = 'k-modal-section-title';
  title.textContent = heading;
  block.appendChild(title);

  const textEl = document.createElement('p');
  textEl.className = offerReadMore ? 'k-modal-enriched-text' : 'k-modal-enriched-text is-expanded';
  textEl.textContent = text;
  block.appendChild(textEl);

  if (offerReadMore) {
    const readMore = document.createElement('button');
    readMore.type = 'button';
    readMore.className = 'k-modal-enriched-read-more';
    readMore.textContent = 'Lire la suite';
    readMore.addEventListener('click', () => {
      const expanded = textEl.classList.toggle('is-expanded');
      readMore.textContent = expanded ? 'Réduire' : 'Lire la suite';
    });
    block.appendChild(readMore);
  }

  container.appendChild(block);
}

/* PDP v3.1 — description longue sous le hero.
   Aucun fallback vers short_description et aucune troncature fabriquée. */
function renderLongDescription(detail) {
  const container = document.getElementById('k-modal-long-description');
  if (!container) return;

  container.innerHTML = '';

  /* Doctrine PDP v3.1 — §3 (verrouillée) : product.description descend sous le
     hero dès qu'elle existe, AVEC OU SANS variantes. La BuyBox ne conserve que
     la short_description (renderIdentity). Aucun fallback vers short_description
     ici, aucune troncature fabriquée à partir de la description. */
  const description =
    typeof detail?.product?.description === 'string'
      ? detail.product.description.trim()
      : '';

  if (!description && !detail?.demonstration_url) {
    container.hidden = true;
    return;
  }

  container.hidden = false;
  if (description) appendEnrichedTextBlock(container, {
    heading: 'Description',
    text: description,
    offerReadMore: false, // La description principale reste intégrale dans sa carte desktop.
  });
  appendDemonstrationLink(container, detail);
}

function appendEnrichedBulletBlock(container, { heading, items, variant }) {
  if (!items.length) return;
  const block = document.createElement('div');
  block.className = `k-modal-enriched-block k-modal-enriched-block--${variant}`;

  const title = document.createElement('h3');
  title.className = 'k-modal-section-title';
  title.textContent = heading;
  block.appendChild(title);

  const list = document.createElement('ul');
  list.className = 'k-modal-enriched-bullet-list';
  items.forEach((item) => {
    const li = document.createElement('li');
    li.textContent = item;
    list.appendChild(li);
  });
  block.appendChild(list);
  container.appendChild(block);
}

function appendEnrichedKeyValueBlock(container, { heading, entries }) {
  const block = document.createElement('div');
  block.className = 'k-modal-enriched-block k-modal-enriched-block--specs';

  const title = document.createElement('h3');
  title.className = 'k-modal-section-title';
  title.textContent = heading;
  block.appendChild(title);

  const dl = document.createElement('dl');
  dl.className = 'k-modal-enriched-spec-list';
  entries.forEach(({ label, value }) => {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value;
    dl.appendChild(dt);
    dl.appendChild(dd);
  });
  block.appendChild(dl);
  container.appendChild(block);
}

function appendEnrichedSpecifications(container, specificationGroups) {
  if (!specificationGroups.length) return;
  const block = document.createElement('div');
  block.className = 'k-modal-enriched-block k-modal-enriched-block--specs';

  const title = document.createElement('h3');
  title.className = 'k-modal-section-title';
  title.textContent = CONTENT_LABELS.specifications;
  block.appendChild(title);

  specificationGroups.forEach((group) => {
    if (group.group) {
      const groupLabel = document.createElement('div');
      groupLabel.className = 'k-modal-enriched-spec-group-label';
      groupLabel.textContent = group.group;
      block.appendChild(groupLabel);
    }
    const dl = document.createElement('dl');
    dl.className = 'k-modal-enriched-spec-list';
    group.items.forEach((item) => {
      const dt = document.createElement('dt');
      dt.textContent = item.label;
      const dd = document.createElement('dd');
      dd.textContent = item.unit ? `${item.value} ${item.unit}` : item.value;
      dl.appendChild(dt);
      dl.appendChild(dd);
    });
    block.appendChild(dl);
  });

  container.appendChild(block);
}

/**
 * Quand un produit ancien ne fournit pas content.specifications, afficher
 * uniquement les caractéristiques EXPLICITES de sa description ou de ses axes.
 * Aucune valeur supposée (matière, coupe, stock, dimensions) n'est inventée.
 * Strictement desktop : le view-model partagé et le rendu mobile ne changent pas.
 */
function explicitLegacySpecificationGroups(detail) {
  const description = typeof detail?.product?.description === 'string'
    ? detail.product.description : '';
  const items = [];
  const seen = new Set();
  const push = (label, value) => {
    const clean = typeof value === 'string' ? value.trim().replace(/[,;]+$/, '') : '';
    if (!clean || clean.length > 110 || seen.has(label)) return;
    items.push({ label, value: clean, unit: null });
    seen.add(label);
  };
  const coupe = description.match(/\bcoupe\s+(ample|fluide|droite|ajustée|cintrée|oversize)\b/i);
  const dos = description.match(/\bdos\s+(fendu|ouvert|croisé|nageur)\b/i);
  if (coupe) push('Coupe', coupe[1]);
  if (dos) push('Dos', dos[1]);
  // Découpage limité aux étiquettes présentes dans le texte réel du catalogue.
  for (const [label, expression] of [
    ['Tailles', /\bTailles?\s*:\s*([^.!?\n]+)/i],
    ['Contenu', /\bContenu\s*:\s*([^.!?\n]+)/i],
    ['Matière', /\bMati[èe]re\s*:\s*([^.!?\n]+)/i],
    ['Coloris', /\bColoris(?:\s+proposés)?\s*:\s*([^.!?\n]+)/i],
  ]) {
    const match = description.match(expression);
    if (match) push(label, match[1]);
  }
  if (!seen.has('Tailles')) {
    const sizeAxis = (detail?.option_axes || []).find(axis =>
      /^(taille|size|pointure|tailles)$/i.test(axis?.key || axis?.display_name || '')
    );
    const values = (sizeAxis?.values || []).map(value =>
      typeof value === 'string' ? value : value?.value
    ).filter(value => typeof value === 'string' && value.trim());
    if (values.length) push('Tailles', values.join(', '));
  }
  // Le mock conserve une table courte : les informations complémentaires
  // (matière et coloris) restent disponibles intégralement dans la description.
  const priority = new Set(['Coupe', 'Dos', 'Tailles', 'Contenu']);
  const featured = items.filter(item => priority.has(item.label));
  const visible = featured.length >= 3 ? featured : items.slice(0, 4);
  return visible.length ? [{ group: null, items: visible }] : [];
}

/**
 * Rend content.* dans #k-modal-enriched-content, sous la zone transactionnelle
 * (galerie + buy box). No-op si le conteneur est absent du shell (compat
 * markup non encore migré) ou si le produit n'a aucune matière enrichie —
 * jamais de bloc vide, comme en mobile.
 */
// La carte repliée montre les quatre premières caractéristiques, tous groupes confondus.
const DESKTOP_SPEC_PREVIEW_COUNT = 4;
let desktopDetailsExpanded = false;
let desktopDescriptionObserver = null;

function renderDetailsDisclosure(panel, specifications) {
  desktopDescriptionObserver?.disconnect();
  desktopDescriptionObserver = null;
  panel?.querySelector('[data-desktop-details-toggle]')?.remove();
  if (!panel) return;

  const description = panel.querySelector('#k-modal-long-description .k-modal-enriched-text');
  const lists = Array.from(specifications?.querySelectorAll('.k-modal-enriched-spec-list') || []);
  const cells = lists.flatMap(list => Array.from(list.children));
  if (specifications) specifications.id = 'k-modal-desktop-specifications';
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.desktopDetailsToggle = '';
  button.className = 'k-modal-enriched-read-more';
  button.setAttribute('aria-controls', [
    description && 'k-modal-long-description',
    specifications?.id,
  ].filter(Boolean).join(' '));

  const apply = () => {
    const expanded = desktopDetailsExpanded;
    const hasMoreSpecs = cells.length > DESKTOP_SPEC_PREVIEW_COUNT * 2;
    description?.classList.toggle('is-expanded', expanded);
    const hasMoreText = Boolean(description && description.scrollHeight > description.clientHeight + 1);
    if (description && !expanded && !hasMoreText) description.classList.add('is-expanded');

    cells.forEach((cell, index) => {
      cell.hidden = !expanded && index >= DESKTOP_SPEC_PREVIEW_COUNT * 2;
    });
    lists.forEach(list => {
      const label = list.previousElementSibling;
      if (label?.classList.contains('k-modal-enriched-spec-group-label')) {
        const generic = /^(general|général)$/i.test(label.textContent.trim());
        label.hidden = !expanded && (generic || Boolean(list.firstElementChild?.hidden));
      }
    });

    const host = description?.parentElement || specifications;
    if (host && (expanded || hasMoreSpecs || hasMoreText)) {
      button.textContent = expanded ? 'Réduire' : 'Voir tous les détails';
      button.setAttribute('aria-expanded', String(expanded));
      if (!button.isConnected) host.appendChild(button);
    } else {
      button.remove();
    }
  };

  button.addEventListener('click', () => {
    desktopDetailsExpanded = !desktopDetailsExpanded;
    apply();
  });
  apply();

  if (description && typeof ResizeObserver !== 'undefined') {
    let width = description.clientWidth;
    desktopDescriptionObserver = new ResizeObserver(() => {
      if (!description.isConnected || width === description.clientWidth) return;
      width = description.clientWidth;
      if (!desktopDetailsExpanded) apply();
    });
    desktopDescriptionObserver.observe(description);
  }
}

function renderEnrichedContent(detail) {
  const container = document.getElementById('k-modal-enriched-content');
  if (!container) return;
  container.innerHTML = '';

  // FIX (diagnostic overflow produit simple, LOT 3) : le hidden ci-dessous
  // retire bien #k-modal-enriched-content de la grille (display:none), mais
  // le track de grille explicite (row 4, modal-shell.css) récupère quand
  // même son gap des deux côtés même vide — ~44px de trou artificiel mesuré.
  // La classe --no-enriched (modal-shell.css) retombe sur une grille à 4
  // rangées réelles pour supprimer ce doublon de gap. Toggle ici : seul
  // point qui décide déjà si ce produit a du contenu enrichi ou non.
  const zone = container.closest('.k-modal-product-zone');

  // La composition desktop regroupe la description et les caractéristiques
  // dans la même carte, sous le hero. Le contenu restant demeure en dessous.
  const detailsPanel = document.getElementById('k-modal-long-details');
  const oldSpecs = detailsPanel?.querySelector('.k-modal-enriched-block--specs');
  oldSpecs?.remove();
  const vm = buildProductContentViewModel(detail.content);

  // Fiche simple : les dessins sont déjà montrés sous le prix.
  if (!drawnFacts(detail).length) appendEnrichedBulletBlock(container, { heading: CONTENT_LABELS.highlights, items: vm.highlights.map((h) => h.label), variant: 'highlights' });
  // Repli historique uniquement quand la fiche possède sa vraie carte
  // de détails/description. Un short_description seul reste sans enrichissement.
  const canInferFromExplicitCopy = Boolean(detailsPanel &&
    document.getElementById('k-modal-long-description')?.hidden === false);
  const specGroups = vm.specificationGroups.length
    ? vm.specificationGroups
    : (canInferFromExplicitCopy ? explicitLegacySpecificationGroups(detail) : []);
  appendEnrichedSpecifications(container, specGroups);
  appendEnrichedBulletBlock(container, { heading: CONTENT_LABELS.materials, items: vm.materials, variant: 'materials' });
  appendEnrichedBulletBlock(container, { heading: CONTENT_LABELS.care, items: vm.care, variant: 'care' });
  appendEnrichedBulletBlock(container, { heading: CONTENT_LABELS.warnings, items: vm.warnings, variant: 'warnings' });

  vm.sections.forEach((section) => {
    if (section.type === 'TEXT') {
      appendEnrichedTextBlock(container, { heading: section.title, text: section.text, offerReadMore: section.offer_read_more });
    } else if (section.type === 'BULLETS') {
      appendEnrichedBulletBlock(container, { heading: section.title, items: section.items, variant: 'editorial' });
    } else if (section.type === 'KEY_VALUE') {
      appendEnrichedKeyValueBlock(container, { heading: section.title, entries: section.entries });
    }
  });

  const specifications = container.querySelector('.k-modal-enriched-block--specs');
  if (detailsPanel && specifications) detailsPanel.appendChild(specifications);
  const hasDescription = Boolean(document.getElementById('k-modal-long-description')?.hidden === false);
  const hasSpecs = Boolean(specifications);
  detailsPanel?.classList.toggle('k-modal-long-details--two-columns', hasDescription && hasSpecs);
  detailsPanel?.classList.toggle('k-modal-long-details--empty', !hasDescription && !hasSpecs);
  const heading = document.getElementById('k-modal-long-details-heading');
  if (heading) heading.hidden = !hasDescription && !hasSpecs;
  renderDetailsDisclosure(detailsPanel, specifications);

  // short_description et brand ne suffisent pas à créer une section
  // desktop sous le hero : seules les sections réellement rendues comptent.
  const hasRenderedBlocks = container.childElementCount > 0;
  container.hidden = !hasRenderedBlocks;
  if (zone) {
    zone.classList.toggle('k-modal-product-zone--no-enriched', !hasRenderedBlocks);
  }
}

/* Lot 6D — les suggestions sont une section transversale sous le hero.
   La présence d'axes n'influence plus leur emplacement. */
function applyDesktopSuggestionRailState() {
  const zone = modalZone('.k-modal-product-zone');
  if (!zone) return;
  zone.classList.remove('k-modal-product-zone--suggestions-in-rail');
}

function renderSubtotal(detail, selection) {
  const actions = modalZone('.k-modal-actions');
  if (!actions) return;
  let subtotal = actions.querySelector('.k-modal-subtotal');
  if (!subtotal) {
    subtotal = document.createElement('div');
    subtotal.className = 'k-modal-subtotal';
    actions.appendChild(subtotal);
  }

  renderSubtotalInto(subtotal, detail, selection, state.modalQty);
}

function renderPaymentSection(detail, selection) {
  const el = document.getElementById('k-modal-payment');
  if (!el) return;

  renderPaymentModes(el, {
    activeMode: state.modalPaymentMode,
    onModeChange: (key) => { state.modalPaymentMode = key; },
  });
}

function ensureQtyObserver() {
  const qtyEl = dom.modalQtyVal;
  if (!qtyEl || typeof MutationObserver === 'undefined') return;
  if (_qtyObserver && _qtyObservedEl === qtyEl) return;

  if (_qtyObserver) _qtyObserver.disconnect();
  _qtyObservedEl = qtyEl;
  _qtyObserver = new MutationObserver(() => {
    if (!isDesktop() || !state.modalProductDetail || !state.modalSelection) return;
    renderSubtotal(state.modalProductDetail, state.modalSelection);
  });
  _qtyObserver.observe(qtyEl, {
    childList: true,
    characterData: true,
    subtree: true,
  });
}

/**
 * Composition desktop : galerie à gauche et Buy Box à droite. Toute disponibilité
 * provient de `selection`; ce renderer ne lit jamais product_variants.stock.
 */
export function renderDesktopProductDetail(detail, selection, { forceMedia = false } = {}) {
  const container = dom.modalVariants || document.getElementById('k-modal-variants');
  if (!container || !isDesktop()) return;

  state.modalProductDetail = detail;
  state.modalSelection = selection;
  state.modalVariantCombo = selection.selection_supported
    ? { ...selection.selected_options }
    : {};

  // Le shell desktop partage le même contrat d'état que le mobile : cette
  // classe distingue un produit réellement configurable d'un produit simple.
  // La géométrie du média peut ainsi utiliser l'espace libre d'un produit sans
  // variantes sans modifier la densité des fiches qui doivent afficher des
  // axes de sélection.
  dom.modal?.classList.toggle(
    'k-modal--has-variants',
    Boolean(selection.selection_supported)
  );

  function rerender() {
    renderDesktopProductDetail(detail, state.modalSelection);
  }

  container.innerHTML = '';
  const root = document.createElement('div');
  root.dataset.pdc5Root = '1';
  container.appendChild(root);
  const simpleFacts = renderSimpleFacts(detail);
  if (simpleFacts) root.appendChild(simpleFacts);

  if (selection.selection_supported) {
    (detail.option_axes || []).forEach((axis) => {
      root.appendChild(renderAxis(detail, selection, axis, rerender));
    });
  }
  renderSelectionMessage(root, selection);

  paintDetailFields(detail, selection);
  renderIdentity(detail);
  renderStock(selection);
  renderActions(detail, selection);
  renderTrust();
  renderShare(detail);
  renderDeliveryOptions(detail);
  renderLongDescription(detail);
  renderEnrichedContent(detail);
  applyDesktopSuggestionRailState(detail);
  renderMedia(detail, selection, forceMedia);
  ensureQtyObserver();
}

export function refreshDesktopProductSubtotal() {
  if (!state.modalProductDetail || !state.modalSelection) return;
  renderSubtotal(state.modalProductDetail, state.modalSelection);
}

export function clearDesktopProductDetailState() {
  desktopDetailsExpanded = false;
  desktopDescriptionObserver?.disconnect();
  desktopDescriptionObserver = null;
  if (_qtyObserver) _qtyObserver.disconnect();
  _qtyObserver = null;
  _qtyObservedEl = null;
}
