/**
 * @komerce-arch-lite
 * @role          catalog-visible-order
 * @domain        catalog
 * @layer         domain-helper
 * @owner         public/boutique/js/b-modal-nav.js
 * @purpose       donner à la fiche produit l'ordre des cartes réellement affichées
 * @impact-areas  modal, catalog
 * @version       2026-12
 */
'use strict';

import { state } from './b-store.js';

/**
 * Liste parcourue par ← / → : les cartes telles qu'elles sont affichées
 * (rayon ouvert sur mobile, sections empilées sur ordinateur), pour que
 * « suivant » soit bien le produit que le client voit à côté.
 * @param {string} productId - produit ouvert
 * @returns {Array<Object>}
 */
export function getModalNavList(productId) {
  const fallback = state.filtered.length ? state.filtered : state.products;
  const grid = document.getElementById('k-grid');
  if (!grid) return fallback;
  const scope = [...grid.querySelectorAll('.k-cat-section:not([data-ghost])')]
    .find(section => section.dataset.cat === state.activeCat) || grid;
  const byId = new Map(state.products.map(p => [String(p.id), p]));
  const ids = new Set([...scope.querySelectorAll('.k-card[data-id]')].map(card => card.dataset.id));
  const list = [...ids].map(id => byId.get(id)).filter(Boolean);
  return list.some(p => String(p.id) === String(productId)) ? list : fallback;
}
