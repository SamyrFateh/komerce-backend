/**
 * @komerce-arch-lite
 * @role          modal-option-display
 * @domain        catalog
 * @layer         view-model
 * @owner         public/boutique/js/b-modal-desktop-product.js
 * @purpose       présentation des choix d'un produit (couleur, taille, modèle) : mots français, ordre utile, pastille ; la valeur envoyée au panier reste celle du fournisseur
 * @impact-areas  catalog, product-modal
 * @version       2026-12
 */
'use strict';

/** Au-delà, une liste à ouvrir remplace la rangée de boutons. */
export const OPTION_LIST_THRESHOLD = 6;

const COLOURS = {
  black: ['Noir', '#1a1a1a'], white: ['Blanc', '#ffffff'], grey: ['Gris', '#9e9e9e'], gray: ['Gris', '#9e9e9e'],
  silver: ['Argent', '#c0c0c0'], gold: ['Or', '#ffd54f'], red: ['Rouge', '#d32f2f'], 'rose red': ['Rouge rosé', '#c2185b'],
  pink: ['Rose', '#f48fb1'], 'rose gold': ['Or rose', '#b76e79'], orange: ['Orange', '#f57c00'], yellow: ['Jaune', '#fbc02d'],
  green: ['Vert', '#388e3c'], 'army green': ['Vert armée', '#4b5320'], olive: ['Olive', '#827717'], khaki: ['Kaki', '#827717'],
  blue: ['Bleu', '#1565c0'], 'light blue': ['Bleu clair', '#81d4fa'], 'sky blue': ['Bleu ciel', '#4fc3f7'], 'dark blue': ['Bleu foncé', '#123b69'],
  navy: ['Bleu marine', '#0d2f56'], 'navy blue': ['Bleu marine', '#0d2f56'], turquoise: ['Turquoise', '#00897b'], cyan: ['Cyan', '#0097a7'],
  purple: ['Violet', '#7b1fa2'], violet: ['Violet', '#6a1b9a'], brown: ['Marron', '#795548'], beige: ['Beige', '#f0e0c8'], coffee: ['Café', '#4e342e'],
  apricot: ['Abricot', '#fbceb1'], burgundy: ['Bordeaux', '#7b1f2b'], transparent: ['Transparent', 'linear-gradient(135deg,#fff 45%,#cfd8dc 50%,#fff 55%)'],
  blanc: ['Blanc', '#ffffff'], noir: ['Noir', '#1a1a1a'], gris: ['Gris', '#9e9e9e'], rouge: ['Rouge', '#d32f2f'], bordeaux: ['Bordeaux', '#7b1f2b'],
  corail: ['Corail', '#ff7043'], coral: ['Corail', '#ff7043'], rose: ['Rose', '#f48fb1'], ocre: ['Ocre', '#e65100'], jaune: ['Jaune', '#fbc02d'],
  or: ['Or', '#ffd54f'], vert: ['Vert', '#388e3c'], kaki: ['Kaki', '#827717'], bleu: ['Bleu', '#1565c0'], marine: ['Marine', '#0d47a1'],
  'bleu marine': ['Bleu marine', '#0d2f56'], lilas: ['Lilas', '#9c27b0'], naturel: ['Naturel', '#c4a882'], camel: ['Camel', '#c19a6b'],
  marron: ['Marron', '#795548'], brun: ['Brun', '#6d4c41'], chocolat: ['Chocolat', '#4e342e'],
};
const QUALIFIERS = { large: 'grand', big: 'grand', small: 'petit', medium: 'moyen', upgrade: 'version améliorée', set: 'ensemble' };
const PHRASES = {
  default: 'Modèle unique', set: 'Ensemble', '3 set': 'Lot de 3', 'handlebar style': 'Fixation au guidon', 'mirror style': 'Fixation au rétroviseur',
  'hexagon set': 'Jeu hexagonal', wrenches: 'Clés', 'wireless usb': 'USB sans fil', camouflage: 'Camouflage', refill: 'Recharge',
  'ferris wheel': 'Grande roue', jellyfish: 'Méduse', flamingo: 'Flamant rose', city: 'Ville', castle: 'Château',
};
const SIZES = ['xxxs', 'xxs', 'xs', 's', 'm', 'l', 'xl', 'xxl', 'xxxl', '4xl', '5xl', '6xl'];
const SIZE_ALIAS = { '2xl': 'xxl', '3xl': 'xxxl', '2xs': 'xxs', '3xs': 'xxxs' };
const PHONE = /^iphone\s*(\d{1,2})\s*(pro\s*max|pro|plus|mini|air|e)?$/i;
const PHONE_RANK = { '': 0, e: 1, mini: 2, air: 3, plus: 4, pro: 5, 'pro max': 6 };

const norm = value => String(value ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

export function displayAxisLabel(axis) {
  const name = String(axis?.display_name || axis?.key || '').trim().replace(/^cj_(?=color|colour|size|style|quantity|qty|length|couleur|taille)/i, '');
  if (/^(compatibility by model|compatible model|model compatibility)$/i.test(name)) return 'Modèle compatible';
  if (/^(color|colour|couleur|coloris)$/i.test(name)) return 'Couleur';
  if (/^(size|taille)$/i.test(name)) return 'Taille';
  if (/^style$/i.test(name)) return 'Modèle';
  if (/^(quantity|qty)$/i.test(name)) return 'Quantité';
  if (/^(length|longueur)$/i.test(name)) {
    const values = axis?.values || [];
    return values.length && values.every(option => /^\d+\s*pcs?$/i.test(option.value)) ? 'Quantité' : 'Longueur';
  }
  return name;
}

export function supplierColourRef(axis, value) {
  return displayAxisLabel(axis) === 'Couleur' && /^\d+$/.test(String(value).trim());
}

/** Couleur reconnue dans la valeur, qualificatifs mis à part : « Black Large » → noir, « grand ». */
function readColour(value) {
  const key = norm(value);
  if (COLOURS[key]) return { names: [COLOURS[key][0]], hex: [COLOURS[key][1]], extra: [] };
  const words = key.split(' '), names = [], hex = [], extra = [];
  for (let i = 0; i < words.length; i += 1) {
    const pair = COLOURS[words[i] + ' ' + words[i + 1]];
    if (pair) { names.push(pair[0]); hex.push(pair[1]); i += 1; }
    else if (COLOURS[words[i]]) { names.push(COLOURS[words[i]][0]); hex.push(COLOURS[words[i]][1]); }
    else if (QUALIFIERS[words[i]]) extra.push(QUALIFIERS[words[i]]);
    else return null;
  }
  return names.length ? { names, hex, extra } : null;
}

export function displayOption(axis, value) {
  if (supplierColourRef(axis, value)) return 'Réf. ' + value;
  const raw = String(value ?? '').trim(), key = norm(raw);
  if (PHRASES[key]) return PHRASES[key];
  const phone = PHONE.exec(raw);
  if (phone) {
    const model = norm(phone[2] || '').replace(/^pro ?max$/, 'pro max');
    return 'iPhone ' + phone[1] + (model ? (model === 'e' ? 'e' : ' ' + model.replace(/\b\w/g, c => c.toUpperCase())) : '');
  }
  const pieces = /^(\d+)\s*pcs?$/i.exec(raw);
  if (pieces) return pieces[1] + (pieces[1] === '1' ? ' pièce' : ' pièces');
  const yards = /^(\d+(?:\.\d+)?)\s*yards?$/i.exec(raw);
  if (yards) return (Number(yards[1]) * 0.9144).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' m (' + yards[1] + ' yards)';
  if (displayAxisLabel(axis) === 'Couleur') {
    const colour = readColour(raw);
    if (colour) return colour.names.join(' et ').replace(/ et (.)/g, (_, c) => ' et ' + c.toLowerCase()) + (colour.extra.length ? ', ' + colour.extra.join(', ') : '');
  }
  return raw;
}

/** Pastille CSS d'une couleur reconnue ; `null` sinon : on écrit alors le mot, jamais un rond gris muet. */
export function optionSwatch(value) {
  const colour = readColour(value);
  if (!colour) return null;
  return colour.hex.length > 1 ? `linear-gradient(135deg, ${colour.hex[0]} 50%, ${colour.hex[1]} 50%)` : colour.hex[0];
}

function rank(value) {
  const key = norm(value), size = SIZES.indexOf(SIZE_ALIAS[key] || key);
  if (size >= 0) return [0, size, 0];
  const phone = PHONE.exec(String(value).trim());
  if (phone) return [1, Number(phone[1]), PHONE_RANK[norm(phone[2] || '').replace(/^pro ?max$/, 'pro max')] ?? 9];
  const pieces = /^(\d+)\s*pcs?$/i.exec(String(value).trim());
  if (pieces) return [2, Number(pieces[1]), 0];
  return null;
}

/** Tailles S→XL, téléphones par génération, lots par quantité. Une seule valeur inconnue : l'ordre du fournisseur est gardé. */
export function orderedOptions(axis) {
  const values = [...(axis?.values || [])];
  const ranked = values.map(option => ({ option, rank: rank(option.value) }));
  if (ranked.some(entry => !entry.rank) || new Set(ranked.map(entry => entry.rank[0])).size !== 1) return values;
  return ranked.sort((a, b) => a.rank[1] - b.rank[1] || a.rank[2] - b.rank[2]).map(entry => entry.option);
}

/**
 * Photo d'un choix. Une couleur numérotée (« 1 », « 2 ») ne dit rien au client : si chaque
 * numéro mène à une seule photo, différente des autres, on la montre. Sinon, rien n'est supposé.
 */
export function optionThumbnail(detail, axis, option) {
  if (option.thumbnail_url) return option.thumbnail_url;
  if (!supplierColourRef(axis, option.value)) return null;
  const photos = new Map();
  for (const { value } of axis.values) {
    const ids = new Set((detail?.sellable_units || [])
      .filter(unit => unit.option_values?.[axis.key] === value)
      .map(unit => unit.media_ids?.[0]));
    const url = ids.size === 1 && detail.media?.find(media => media.id === [...ids][0])?.url;
    if (!url) return null;
    photos.set(value, url);
  }
  return new Set(photos.values()).size === photos.size ? photos.get(option.value) : null;
}

/** « Couleur : Vert · Taille : S » : le même texte au panier, à la commande et sur le devis. */
export function displayCombo(combo) {
  if (!combo || typeof combo !== 'object' || Array.isArray(combo)) return '';
  return Object.entries(combo).map(([key, value]) => {
    const axis = { key: String(key).replace(/^cj_/i, '') };
    return displayAxisLabel(axis) + ' : ' + displayOption(axis, value);
  }).join(' · ');
}
