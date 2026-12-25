/**
 * @komerce-arch-lite
 * @role          catalog-search
 * @domain        catalog
 * @layer         domain-helper
 * @owner         public/boutique/js/b-catalog.js
 * @purpose       recherche tolérante (accents, pluriel, début de mot, référence) et ordre stable du catalogue
 * @impact-areas  catalog, search
 * @version       2026-12
 */
'use strict';

/** Minuscules, sans accent, ponctuation remplacée par des espaces. */
export function normalizeSearchText(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Forme singulière simple : « robes » → « robe », « bijoux » → « bijou ». */
function singular(word) {
  return word.length > 3 && /[sx]$/.test(word) ? word.slice(0, -1) : word;
}

// Un mot court ne compte qu'en début de mot : « tel » trouve « téléphone », pas « hôtel ».
function hasTerm(text, term) {
  const padded = ' ' + text;
  return padded.includes(' ' + term) || (term.length >= 4 && padded.includes(term));
}

/**
 * Produits correspondant à tous les mots saisis, les plus proches d'abord :
 * référence et nom, puis rayon, puis description.
 * @param {Array<Object>} products
 * @param {string} query
 * @returns {Array<Object>}
 */
export function searchProducts(products, query) {
  const terms = normalizeSearchText(query).split(' ').filter(Boolean).map(singular);
  if (!terms.length) return [];
  const ranked = [];
  products.forEach((product, index) => {
    const name = normalizeSearchText([product.name, product.product_ref].join(' '));
    const shelf = normalizeSearchText([product.category, product.subcategory].join(' '));
    const description = normalizeSearchText(product.description);
    let score = 0;
    for (const term of terms) {
      if (hasTerm(name, term)) continue;
      if (hasTerm(shelf, term)) score += 1;
      else if (hasTerm(description, term)) score += 2;
      else return;
    }
    ranked.push({ product, score, index });
  });
  return ranked.sort((a, b) => a.score - b.score || a.index - b.index).map(entry => entry.product);
}

/**
 * Ordre stable d'une visite à l'autre : les nouveautés d'abord, en alternant
 * les rayons pour garder une vitrine variée sans tirage au sort.
 * @param {Array<Object>} products
 * @returns {Array<Object>} nouvelle liste
 */
export function arrangeProducts(products) {
  const shelves = new Map();
  [...products]
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .forEach((product) => {
      const key = product.category || '';
      if (!shelves.has(key)) shelves.set(key, []);
      shelves.get(key).push(product);
    });
  const groups = [...shelves.values()];
  const arranged = [];
  for (let rank = 0; arranged.length < products.length; rank += 1) {
    for (const group of groups) if (group[rank]) arranged.push(group[rank]);
  }
  return arranged;
}
