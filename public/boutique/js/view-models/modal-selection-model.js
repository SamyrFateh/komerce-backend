/**
 * @komerce-arch
 * @role          product-modal-selection-model
 * @domain        catalog
 * @layer         view-model
 * @criticality   high
 * @inputs        public_product_detail_v1, modal_option_selection
 * @outputs       modal_selection_state
 * @depends       none
 * @used-by       public/boutique/js/b-cart.js, public/boutique/js/b-modal-desktop-product.js, public/boutique/js/b-modal-mobile-product.js, public/boutique/js/b-modal-product-detail-bootstrap.js, public/boutique/tests/unit/b-modal-desktop-product.test.js, public/boutique/tests/unit/b-modal-mobile-product-pdc6-coverage.test.js, public/boutique/tests/unit/b-modal-mobile-product.test.js, public/boutique/tests/unit/b-modal-product-detail-bootstrap.test.js, public/boutique/tests/unit/b-modal-variant-guidance.test.js, public/boutique/tests/unit/golden-product-selection-gpm3.test.js, public/boutique/tests/unit/modal-mobile-desktop-parity.test.js, public/boutique/tests/unit/modal-selection-model.test.js, public/boutique/tests/unit/shipping-mode-pill.test.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      docs/doctrine/DOCTRINE_PRODUCT_DETAIL_CONTRACT.md, docs/boutique/BOUTIQUE_MODAL_ARCHITECTURE.md
 * @impact-areas  product-modal, product-selection, sku, media-carousel
 * @version       2026-07
 */

'use strict';

export const OPTION_STATE = Object.freeze({
  AVAILABLE: 'AVAILABLE',
  OUT_OF_STOCK: 'OUT_OF_STOCK',
  INCOMPATIBLE: 'INCOMPATIBLE',
});

function selectionError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function axisKeys(detail) {
  return (detail.option_axes || []).map((axis) => axis.key);
}

function isOrderableUnit(unit) {
  return unit.stock_status === 'AVAILABLE' || unit.stock_status === 'ON_ORDER';
}

function unitMatches(unit, options) {
  return Object.entries(options).every(([key, value]) => unit.option_values[key] === value);
}

/**
 * Les axes sont indépendants de l'ordre de présentation.
 * Pour une valeur candidate, on conserve les choix des AUTRES axes,
 * même s'ils apparaissent après cet axe dans option_axes.
 */
function optionStateFor(detail, selectedOptions, axisKey, value) {
  const otherOptions = Object.fromEntries(
    Object.entries(selectedOptions).filter(([key]) => key !== axisKey)
  );
  const candidates = detail.sellable_units.filter((unit) =>
    unit.option_values[axisKey] === value && unitMatches(unit, otherOptions)
  );

  if (candidates.length === 0) return OPTION_STATE.INCOMPATIBLE;
  if (candidates.some(isOrderableUnit)) return OPTION_STATE.AVAILABLE;
  return OPTION_STATE.OUT_OF_STOCK;
}

function buildOptionStates(detail, selectedOptions) {
  const states = {};
  for (const axis of detail.option_axes) {
    states[axis.key] = axis.values.map((option) => ({
      value: option.value,
      state: optionStateFor(detail, selectedOptions, axis.key, option.value),
    }));
  }
  return states;
}

function resolveSelectedSku(detail, selectedOptions) {
  const keys = axisKeys(detail);
  if (!keys.every((key) => Object.prototype.hasOwnProperty.call(selectedOptions, key))) return null;

  // No axes: exactly one eligible SKU, or no selection. Never choose an
  // arbitrary first SKU from multiple ambiguous units.
  if (keys.length === 0) {
    const units = detail.sellable_units.filter((unit) =>
      isOrderableUnit(unit) && Object.keys(unit.option_values || {}).length === 0
    );
    return units.length === 1 ? units[0] : null;
  }

  const match = detail.sellable_units.find((unit) =>
    keys.every((key) => unit.option_values[key] === selectedOptions[key])
  );

  return match && isOrderableUnit(match) ? match : null;
}

function mediaMatchesSelection(media, selectedOptions) {
  const entries = Object.entries(media.option_values || {});
  return entries.length > 0
    && entries.every(([key, value]) => selectedOptions[key] === value);
}

function deriveSelectedMedia(detail, selectedOptions, selectedSku) {
  if (selectedSku && selectedSku.media_ids.length > 0) {
    const ids = new Set(selectedSku.media_ids);
    return detail.media.filter((media) => ids.has(media.id));
  }

  const specific = detail.media.filter((media) => mediaMatchesSelection(media, selectedOptions));
  if (specific.length > 0) return specific;

  const global = detail.media.filter((media) => Object.keys(media.option_values || {}).length === 0);
  return global.length > 0 ? global : detail.media.slice();
}

function deriveSkuState(detail, selectedOptions, selectionMessage = null) {
  const selectedSku = resolveSelectedSku(detail, selectedOptions);
  return {
    inventory_model: detail.inventory_model,
    selection_supported: true,
    selected_options: { ...selectedOptions },
    selected_sku_id: selectedSku ? selectedSku.sku_id : null,
    selected_media: deriveSelectedMedia(detail, selectedOptions, selectedSku),
    option_states: buildOptionStates(detail, selectedOptions),
    selection_message: selectionMessage,
  };
}

function deriveLegacyState(detail) {
  const mediaList = (detail && detail.media) || [];
  const global = mediaList.filter((media) => Object.keys(media.option_values || {}).length === 0);
  return {
    inventory_model: (detail && detail.inventory_model) || null,
    selection_supported: false,
    selected_options: {},
    selected_sku_id: null,
    selected_media: global.length > 0 ? global : mediaList.slice(),
    option_states: {},
    selection_message: null,
  };
}

function unavailableMessage(detail, state, axisKey, value, optionState) {
  const contextValues = detail.option_axes
    .filter((axis) => axis.key !== axisKey)
    .map((axis) => state.selected_options[axis.key])
    .filter(Boolean);
  const context = contextValues.length > 0 ? ` pour ${contextValues.join(' / ')}` : '';
  const reason = optionState === OPTION_STATE.OUT_OF_STOCK
    ? 'rupture de stock'
    : 'combinaison non proposée';
  return `${value} indisponible${context} — ${reason}`;
}

/**
 * À l'ouverture, seules les valeurs univoques réellement achetables peuvent
 * être présélectionnées. L'ordre des axes ne change pas cette règle :
 * - une couleur vendable unique est préremplie, pas une taille parmi plusieurs ;
 * - une taille vendable unique est préremplie, pas une couleur parmi plusieurs ;
 * - une seule combinaison vendable résout immédiatement son SKU.
 * Aucun choix fondé sur le premier SKU, le titre ou la photo du produit.
 */
// Preview-only capability: no SKU or stock is invented, no purchase can resolve.
const draftDetails = new WeakSet();
function deriveDraftState(detail, selectedOptions = {}) {
  const combos = Array.isArray(detail.draft_combinations) ? detail.draft_combinations : [];
  const states = Object.fromEntries(detail.option_axes.map(axis => [axis.key,
    axis.values.map(option => ({ value: option.value, state: !combos.length || combos.some(unit =>
      unit.option_values[axis.key] === option.value &&
      unitMatches(unit, Object.fromEntries(Object.entries(selectedOptions).filter(([key]) => key !== axis.key))))
      ? OPTION_STATE.AVAILABLE : OPTION_STATE.INCOMPATIBLE }))]));
  const keys = axisKeys(detail);
  const known = keys.length && keys.every(key => Object.hasOwn(selectedOptions,key)) ?
    combos.find(unit => unitMatches(unit, selectedOptions)) : null;
  return { inventory_model: null, selection_supported: detail.option_axes.length > 0,
    selected_options: selectedOptions, selected_sku_id: null,
    selected_media: deriveSelectedMedia(detail, selectedOptions, known),
    option_states: states, selection_message: null };
}
export function createDraftPreviewSelection(detail) {
  if (!detail || detail.inventory_model !== null || detail.sellable_units.length !== 0)
    throw selectionError('DRAFT_PREVIEW_ONLY', 'Aperçu de brouillon uniquement');
  draftDetails.add(detail);
  return deriveDraftState(detail);
}

export function createModalSelection(detail) {
  if (!detail || detail.inventory_model !== 'SKU') return deriveLegacyState(detail);
  const availableUnits = detail.sellable_units.filter(isOrderableUnit);
  const selectedOptions = {};
  for (const axis of detail.option_axes) {
    const availableValues = axis.values.filter((option) =>
      availableUnits.some((unit) => unit.option_values[axis.key] === option.value)
    );
    if (availableValues.length === 1) selectedOptions[axis.key] = availableValues[0].value;
  }
  return deriveSkuState(detail, selectedOptions);
}

export function selectModalOption(detail, state, axisKey, value) {
  if (!state.selection_supported) return state;

  const axisIndex = detail.option_axes.findIndex((axis) => axis.key === axisKey);
  if (axisIndex < 0) {
    throw selectionError('MODAL_SELECTION_AXIS_UNKNOWN', `Axe produit inconnu : ${axisKey}`);
  }

  const option = state.option_states[axisKey].find((entry) => entry.value === value);
  if (!option) {
    throw selectionError('MODAL_SELECTION_VALUE_UNKNOWN', `Valeur inconnue pour ${axisKey} : ${value}`);
  }

  if (option.state !== OPTION_STATE.AVAILABLE) {
    return {
      ...state,
      selection_message: unavailableMessage(detail, state, axisKey, value, option.state),
    };
  }

  // Ne jamais effacer une taille choisie lors d'un clic sur la couleur,
  // ni l'inverse. Une combinaison incompatible est refusée plus haut.
  // Canoniser l'ordre des clés par option_axes pour que variant_combo ait
  // la même signature JSON quel que soit l'ordre réel des clics.
  const values = { ...state.selected_options, [axisKey]: value };
  const selectedOptions = Object.fromEntries(detail.option_axes
    .filter((axis) => Object.prototype.hasOwnProperty.call(values, axis.key))
    .map((axis) => [axis.key, values[axis.key]]));
  return draftDetails.has(detail) ? deriveDraftState(detail, selectedOptions) : deriveSkuState(detail, selectedOptions);
}
