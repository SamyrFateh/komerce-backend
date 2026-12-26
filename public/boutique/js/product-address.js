/**
 * @komerce-arch-lite
 * @role          product-address
 * @domain        catalog
 * @layer         domain-helper
 * @owner         public/boutique/js/b-modal-core.js
 * @purpose       une adresse par produit (/KM/produit/KPR-000253), pour partager, revenir en arrière et retrouver la fiche
 * @impact-areas  catalog, product-modal, sharing
 * @version       2026-12
 */
'use strict';

const PRODUCT_PATH = /^\/([A-Za-z]{2})\/produit\/([A-Za-z0-9-]{3,60})\/?$/;

function marketCode() {
  try { return window.KomerceMarket?.get?.()?.code || null; } catch (_) { return null; }
}

/** Adresse de la fiche dans le pays courant ; `null` si le produit n'a pas de référence publique. */
export function productAddress(product, code = marketCode()) {
  const ref = product?.product_ref || product?.reference;
  return ref && code ? `/${code}/produit/${encodeURIComponent(ref)}` : null;
}

export function productShareUrl(product) {
  const path = productAddress(product);
  return window.location.origin + (path || `/?p=${product?.id}`);
}

/** Référence demandée par l'adresse d'arrivée. */
export function requestedProductRef(pathname = window.location.pathname) {
  const match = PRODUCT_PATH.exec(pathname || '');
  return match ? decodeURIComponent(match[2]) : null;
}

/** Page à retrouver sous la fiche : la boutique du pays, jamais l'adresse du produit fermé. */
export function shopAddress(pathname = window.location.pathname) {
  const match = PRODUCT_PATH.exec(pathname || '');
  return match ? `/${match[1].toUpperCase()}` : null;
}

/** Partage du téléphone quand il existe, WhatsApp sinon. */
export async function shareProduct(product) {
  const url = productShareUrl(product);
  const text = `Regarde ce que j'ai trouvé sur Komerce : ${product?.name || ''}`.trim();
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try { await navigator.share({ title: product?.name || 'Komerce', text, url }); return 'native'; }
    catch (error) { if (error?.name === 'AbortError') return 'cancelled'; }
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`, '_blank', 'noopener');
  return 'whatsapp';
}
