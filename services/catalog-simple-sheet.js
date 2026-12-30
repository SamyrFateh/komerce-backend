/**
 * @komerce-arch
 * @role          catalog-simple-sheet
 * @domain        catalog
 * @layer         service
 * @criticality   medium
 * @inputs        titre, description et catégorie fournisseur ; catalog_glossary (OBJECT et FACT)
 * @outputs       proposition de fiche simple : nom court, trois dessins, fiabilité
 * @depends       services/catalog-candidate-product-service.js
 * @used-by       services/catalog-to-validate.js, services/product-sheet-service.js
 * @db-read       boutique_categories, boutique_subcategories, catalog_glossary, products
 * @db-write      catalog_glossary
 * @db-txn        none
 * @doctrine      docs/doctrine/DOCTRINE_CATALOGUE.md, no_paid_ai_api, glossary_never_proves_customs
 * @impact-areas  catalog
 * @version       2026-12-v1
 */
'use strict';

const NAME_MAX = 40;
const FACT_MAX = 3;
// Ce qui suit ces mots décrit l'usage ou le modèle compatible, rarement l'objet vendu.
const TAIL = /\s(?:for|with|fit|fits|compatible|from|by)\s/;

const words = value => ` ${String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’‘`]/g, "'").replace(/'s\b/g, '').replace(/s'(?=\s|$)/g, 's')
  .replace(/[^a-z0-9.+-]+/g, ' ').replace(/(^|\s)[.+-]+|[.+-]+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim()} `;

async function loadRules(q) {
  const { rows } = await q.query(
    `SELECT kind, term_source, term_fr, icon, is_generic FROM catalog_glossary WHERE is_active = TRUE AND kind IN ('OBJECT', 'FACT') ORDER BY created_at, term_source`);
  const rule = row => ({ term: words(row.term_source), label: row.term_fr, icon: row.icon || null, size: row.is_generic ? 0 : words(row.term_source).trim().split(' ').length });
  return { objects: rows.filter(r => r.kind === 'OBJECT').map(rule), facts: rows.filter(r => r.kind === 'FACT').map(rule) };
}

/** Un mot générique (« chaussures ») ne sert qu'à défaut. Sinon l'expression la plus précise gagne ; à précision égale, la dernière : en anglais l'objet ferme le groupe de mots. */
function findObject(text, objects) {
  const hits = objects.map(o => ({ ...o, at: text.lastIndexOf(o.term) })).filter(o => o.at >= 0)
    .sort((a, b) => b.size - a.size || b.at - a.at);
  if (!hits.length) return null;
  const rivals = new Set(hits.filter(h => h.size === hits[0].size).map(h => h.label));
  return { label: hits[0].label, term: hits[0].term.trim(), sure: rivals.size === 1 && hits[0].size > 0 };
}

function proposeSimpleSheet({ title, description = '' } = {}, rules) {
  const full = words(title);
  const cut = full.search(TAIL);
  const head = cut > 0 ? `${full.slice(0, cut)} ` : full;
  const inHead = findObject(head, rules.objects);
  const object = inHead || findObject(full, rules.objects);
  const seen = new Map();
  // Dans l'ordre où le fournisseur en parle.
  const collect = text => rules.facts.map(f => ({ ...f, at: text.indexOf(f.term) })).filter(f => f.at >= 0).sort((x, y) => x.at - y.at)
    .forEach(f => { if (!seen.has(f.icon)) seen.set(f.icon, { key: f.icon, label: f.label }); });
  // Le titre d'abord ; la description ne sert qu'à compléter.
  collect(full);
  if (seen.size < FACT_MAX) collect(words(description));
  if (seen.has('woman') && seen.has('man')) { seen.delete('woman'); seen.delete('man'); }
  if (seen.has('baby')) seen.delete('child');
  return { name: object?.label || null, term: object?.term || null, sure: Boolean(object?.sure && inHead), facts: [...seen.values()].slice(0, FACT_MAX) };
}

/** Une phrase simple à partir des dessins : lue à voix haute et utilisée comme description. */
function simpleDescription(name, facts, category = '') {
  if (!String(name || '').trim()) return ''; // sans nom, aucune phrase : la description reste à écrire
  const list = facts.map(f => f.label.charAt(0).toLowerCase() + f.label.slice(1));
  const text = `${name} : ${list.length > 1 ? `${list.slice(0, -1).join(', ')} et ${list.at(-1)}` : list[0] || 'modèle présenté en photo'}.`;
  return text.length >= 20 || !category ? text : `${text} Rayon ${category}.`;
}

/** Rayon proposé, du plus sûr au moins sûr ; aucun indice = aucune proposition. Une proposition reste à confirmer. */
async function suggestShelf(q, { name = '', title = '' }) {
  const active = `SELECT 1 FROM boutique_subcategories s JOIN boutique_categories c ON c.key = s.category_key AND c.is_active = TRUE WHERE s.is_active = TRUE AND s.category_key = p.boutique_category_key AND s.key = p.boutique_subcategory_key`;
  if (words(name).trim()) {
    const { rows } = await q.query(
      `SELECT p.boutique_category_key AS category, p.boutique_subcategory_key AS subcategory, COUNT(*)::int AS n FROM products p
        WHERE p.is_active = TRUE AND lower(btrim(p.name)) = lower(btrim($1)) AND EXISTS (${active}) GROUP BY 1, 2 ORDER BY n DESC LIMIT 2`, [name]);
    if (rows.length && rows[0].n !== rows[1]?.n) return { category: rows[0].category, subcategory: rows[0].subcategory, origin: 'même nom déjà au Catalogue' };
  }
  const { resolveCommercialObjectTaxonomy } = require('./catalog-candidate-product-service');
  if (title) {
    const direct = await resolveCommercialObjectTaxonomy(q, { product_name: title });
    if (direct.category) return { ...direct, origin: 'titre du fournisseur' };
  }
  // Nom français : ses expressions fournisseur connues dans le glossaire, tant qu'elles désignent toutes le même rayon.
  const { rows: terms } = await q.query(
    "SELECT term_source, term_fr FROM catalog_glossary WHERE kind = 'OBJECT' AND is_active = TRUE AND is_generic = FALSE AND position(' ' IN term_source) > 0 ORDER BY term_source");
  const shelves = new Map();
  for (const term of terms.filter(t => words(name).includes(words(t.term_fr)))) {
    const found = await resolveCommercialObjectTaxonomy(q, { product_name: term.term_source });
    if (found.category) shelves.set(`${found.category}|${found.subcategory}`, found);
  }
  return shelves.size === 1 ? { ...[...shelves.values()][0], origin: 'glossaire' } : null;
}

/** Dessins lisibles dans un nom ou une description déjà en français. */
const factsFrom = (text, rules) => proposeSimpleSheet({ title: text }, rules).facts;

/**
 * Contrôles de cohérence : le système signale, l'humain décide. Komerce ne sait pas lire l'image elle-même :
 * la ressemblance photo / produit reste confirmée par une personne.
 */
function checkCoherence({ name, title = '', description = '', facts = [], variants = [], photos = [], sharedPhotos = 0, twin = null }, rules) {
  const out = [];
  const source = proposeSimpleSheet({ title, description }, rules);
  const said = words(name), known = words(source.name || '').trim();
  if (source.sure && known && known.split(' ')[0].length > 2 && !said.includes(` ${known.split(' ')[0]}`)) out.push(`Le fournisseur décrit « ${source.name} », la fiche dit « ${name} ».`);
  const text = `${words(title)} ${words(description)}`;
  for (const fact of facts) {
    const proven = rules.facts.some(rule => rule.icon === fact.key && text.includes(rule.term));
    if (!proven) out.push(`« ${fact.label} » n’est écrit nulle part dans la source : à vérifier.`);
  }
  if (facts.some(f => f.key === 'woman') && facts.some(f => f.key === 'man')) out.push('La fiche dit à la fois « Pour femme » et « Pour homme ».');
  const labels = variants.map(v => words(Object.values(v.combo || {}).join(' ')).trim());
  if (new Set(labels).size !== labels.length) out.push('Deux variantes portent le même nom.');
  const colours = new Set(variants.flatMap(v => Object.entries(v.combo || {}).filter(([axis]) => /couleur|colou?r/i.test(axis)).map(([, value]) => value)));
  if (colours.size > 1 && photos.length < colours.size) out.push(`${colours.size} couleurs mais ${photos.length} photo${photos.length > 1 ? 's' : ''} : le client ne verra pas chaque couleur.`);
  if (sharedPhotos) out.push(`${sharedPhotos} photo${sharedPhotos > 1 ? 's servent' : ' sert'} déjà à un autre produit.`);
  if (twin) out.push(`Un produit du même nom existe déjà (${twin}).`);
  return out;
}

/** La correction du nom sert aux produits suivants. Écrit dans le glossaire, jamais dans le classement douanier. */
async function learnName(q, { term, name, title }) {
  const phrase = words(term).trim();
  if (phrase.length < 3 || phrase.length > 60 || !words(title).includes(` ${phrase} `)) return false;
  const { rowCount } = await q.query(
    `INSERT INTO catalog_glossary (kind, term_source, term_fr, note) VALUES ('OBJECT', $1, $2, 'appris à la validation')
     ON CONFLICT (term_source) DO UPDATE SET term_fr = EXCLUDED.term_fr, note = EXCLUDED.note, is_generic = FALSE, is_active = TRUE, updated_at = NOW()
      WHERE catalog_glossary.kind = 'OBJECT'`, [phrase, name]);
  return rowCount === 1;
}

module.exports = { NAME_MAX, FACT_MAX, words, loadRules, proposeSimpleSheet, simpleDescription, learnName, suggestShelf, factsFrom, checkCoherence };
