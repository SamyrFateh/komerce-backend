/**
 * @komerce-arch
 * @role          catalog-to-validate
 * @domain        catalog
 * @layer         service
 * @criticality   high
 * @inputs        product_ref, décision humaine en un geste (nom, dessins, photos gardées, rayon)
 * @outputs       file « À valider », fiche proposée, produit approuvé ou motifs en clair
 * @depends       db.js, config/catalog-fact-icons.js, services/catalog-simple-sheet.js, services/catalog-workspace.js, services/catalog-certification.js, services/catalog-fr-quality.js, services/catalog-overrides.js, services/product-sku-service.js, services/catalog-product-mutation-service.js, services/catalog-visual-fr-human-review-write.js, services/sourcing-candidate-actions.js, services/supplier-registry-service.js, services/boutique-taxonomy-admin.js, services/pricing-market-corridor.js, utils/currency.js, services/catalog-supplier-video.js, services/catalog-sheet-revision-media.js, services/catalog-product-detail.js, services/catalog-media-visual-fr-proof.js
 * @used-by       routes/admin-catalog-workspace.js, routes/admin/system.js
 * @db-read       boutique_subcategories, catalog_media, catalog_media_visual_fr_reviews, customs_categories, local_stock, markets, product_market_exposure, product_skus, product_sku_media, product_suppliers, product_variants, products, sourcing_candidate_events, catalog_sheet_revisions, sourcing_candidates, supplier_local_offers, suppliers, catalog_field_overrides, product_attributes
 * @db-write      catalog_sheet_revisions
 * @db-write-via  services/catalog-workspace.js, services/catalog-product-mutation-service.js, services/catalog-visual-fr-human-review-write.js, services/supplier-registry-service.js, services/catalog-supplier-video.js
 * @db-write-via:catalog-sheet-revision-media catalog_sheet_revision_media
 * @db-txn        yes
 * @doctrine      docs/doctrine/DOCTRINE_CATALOGUE.md, human_approval_required, no_paid_ai_api, price_authority_stays_in_pricing
 * @impact-areas  catalog, sourcing
 * @version       2026-12-v1
 */
'use strict';

const db = require('../db');
const { createHash } = require('node:crypto');
const revisionMedia = require('./catalog-sheet-revision-media');
const revisionVideo = require('./catalog-supplier-video');
const mediaStorage = require('./product-media-storage');
const revisionVariants = require('./catalog-sheet-revision-variants');
const { _buildOptionAxes, _buildCanonicalMedia } = require('./catalog-product-detail');
const { localVisualReplaySql } = require('./catalog-media-visual-fr-proof');
const workspace = require('./catalog-workspace');
const sheet = require('./catalog-simple-sheet');
const { certifyCatalogProduct } = require('./catalog-certification');
const { frenchLanguageProblems, describeFrenchProblems } = require('./catalog-fr-quality');
const overrides = require('./catalog-overrides');
const { assignMissingSkuCodes } = require('./product-sku-service');
const mutation = require('./catalog-product-mutation-service');
const { recordVisualFrReview } = require('./catalog-visual-fr-human-review-write');
const candidateActions = require('./sourcing-candidate-actions');
const { keepSupplierOnPromotion } = require('./supplier-registry-service');
const taxonomy = require('./boutique-taxonomy-admin');
const corridor = require('./pricing-market-corridor');
const { projectAmount } = require('../utils/currency');
const ICONS = require('../config/catalog-fact-icons');

const fail = (code, message, status = 422, reasons) => Object.assign(new workspace.CatalogWorkspaceError(code, message, status), reasons ? { reasons } : {});

// Motifs réglés par le geste de validation lui-même : inutile d'alerter avant.
const SOLVED = new Set(['french_editorial_not_ready', 'name_missing', 'description_missing', 'boutique_category_missing', 'boutique_subcategory_missing', 'boutique_taxonomy_inactive_or_invalid',
  ...['enrichment_required', 'description_required', 'french_not_detected', 'missing_name', 'title_too_long', 'title_source_noise'].map(code => `publication_guard:${code}`)]);
const SOLVED_BY_LINK = new Set(['supplier_mapping_missing', 'qualified_supplier_required', 'qualified_supplier_platform_required']);
const REASON = {
  decision_not_accepted: 'le sourcing ne l’a pas retenu',
  source_contract_v2_missing: 'la fiche fournisseur est incomplète : relancez l’import',
  supplier_name_missing: 'le fournisseur est inconnu', supplier_product_id_missing: 'la référence du fournisseur manque',
  customs_category_missing: 'la catégorie de douane manque', media_missing: 'aucune photo',
  active_supplier_sku_missing: 'aucune variante à commander chez le fournisseur',
  supplier_order_identity_incomplete: 'une variante n’a pas de référence fournisseur',
  qualified_supplier_required: 'le fournisseur n’est pas rattaché ou il est inactif', qualified_supplier_platform_required: 'la plateforme du fournisseur est inconnue',
  qualified_supplier_units_required: 'aucune variante à commander chez le fournisseur', qualified_supplier_unit_ref_required: 'une variante n’a pas de référence fournisseur',
  qualified_supplier_cost_required: 'un prix d’achat manque', qualified_supplier_currency_required: 'la monnaie d’achat manque', qualified_supplier_availability_required: 'le stock du fournisseur manque',
  supplier_mapping_missing: 'le fournisseur n’est pas rattaché', catalog_real_supplier_required: 'il faut un vrai fournisseur',
};
const explain = reasons => [...new Set((reasons || []).map(code => REASON[code] || `contrôle du catalogue : ${String(code).replace(/^publication_guard:/, '').replace(/_/g, ' ').toLowerCase()}`))];

const { localSourceSql } = require('./catalog-market-exposure-service');
const PENDING = `p.lifecycle_status = 'candidate' AND p.is_active = FALSE AND p.content_source IN ('connector_raw','ai_enriched','manual')`;
const ACTIVE_REVISION = `p.lifecycle_status='active' AND p.is_active=TRUE AND p.quality_validated=TRUE AND EXISTS (SELECT 1 FROM sourcing_candidates sc WHERE sc.product_id=p.id AND sc.state='imported_to_catalog')`;
const VIEWS = {
  todo: PENDING,
  done: ACTIVE_REVISION,
  rejected: `p.lifecycle_status = 'rejected'`,
};

async function listQueue({ view = 'todo', marketActor = null } = {}) {
  const local = localSourceSql('p');
  const auth = marketActor ? await require('./market-supplier-service').authorize(db, marketActor) : null;
  const scope = auth ? `(${local} AND NOT ${localSourceSql('p', '$1::uuid')})` : view === 'local' ? local : `NOT ${local}`;
  if (marketActor && view === 'local') view = 'todo';
  const key = view === 'local' && !marketActor ? 'local' : Object.hasOwn(VIEWS, view) ? view : 'todo';
  const params = auth ? [auth.market_id] : [];
  const where = key === 'local' ? 'TRUE' : VIEWS[key];
  const [{ rows: [counts] }, { rows }] = await Promise.all([
    db.query(`SELECT ${Object.entries(VIEWS).map(([name, where]) => `COUNT(*) FILTER (WHERE ${where})::int AS ${name}`).join(', ')} FROM products p WHERE ${scope}`, params),
    db.query(`SELECT p.product_ref, p.name, p.lifecycle_status, p.boutique_category_key AS category,
                     CASE WHEN origin.owner_scope='market' THEN 'Full Local' WHEN origin.platform IN ('local','whatsapp') THEN 'Manuel Hub' WHEN origin.platform IS NOT NULL THEN 'Import API' ELSE 'Non renseigné' END AS origin,
                     CASE WHEN origin.owner_scope='market' THEN 'Local' ELSE 'Hub central' END AS circuit,
                     origin.name AS supplier, origin.market_code,

                     COALESCE((SELECT cm.url FROM catalog_media cm WHERE cm.product_id = p.id AND cm.is_active = TRUE ORDER BY cm.display_order ASC NULLS LAST, cm.created_at LIMIT 1), p.image_url) AS image_url,
                     ARRAY(SELECT m.code FROM product_market_exposure e JOIN markets m ON m.id = e.market_id
                            WHERE e.product_id = p.id AND e.commercial_exposure = 'ENABLED' AND m.is_active = TRUE ORDER BY m.code) AS markets
                FROM products p
                LEFT JOIN LATERAL (SELECT COALESCE(s.name, sc.supplier_name) AS name,
                    COALESCE(s.platform, sc.normalized_source_contract #>> '{sellable_units,0,supplier_order_identity,provider}') AS platform,
                    s.owner_scope, m.code AS market_code
                    FROM sourcing_candidates sc LEFT JOIN suppliers s ON s.id=sc.supplier_id LEFT JOIN markets m ON m.id=s.owner_market_id
                    WHERE sc.product_id=p.id AND sc.state='imported_to_catalog' ORDER BY sc.updated_at DESC NULLS LAST LIMIT 1) origin ON TRUE
                WHERE (${where}) AND ${scope} ORDER BY ${key === 'todo' ? 'p.created_at ASC' : 'p.updated_at DESC'}`, params),
  ]);
  return { view: key, counts, items: rows };
}

/** Prix proposé par le moteur économique, dans la monnaie du pays. Une proposition, jamais une décision. */
async function proposePrice(product, market) {
  const result = await corridor.buildMarketCorridorForProduct({ market, product });
  if (result.selected.local_amount != null) return { amount: result.selected.local_amount, active: true };
  const e = result.selected.economics || {}, n = value => (Number(value) > 0 ? Number(value) : null);
  const cost = n(e.variable_cost_complete_kmf), amount = n(e.coverage_reference_price_kmf), floor = n(e.minimum_safe_price_kmf);
  if (cost == null || amount == null || amount < cost || (floor != null && amount < floor) || e.strategy_risk === 'destructive') return { amount: null };
  const local = market.currency === 'KMF' ? amount : Number(await projectAmount(amount, 'KMF', market.currency));
  return { amount: Number.isFinite(local) && local > 0 ? Math.ceil(local) : null };
}

async function loadPending(productRef, marketActor = null, q = db, lock = false, revision = false) {
  const auth = marketActor ? await require('./market-supplier-service').authorize(q, marketActor) : null;
  const { rows: [row] } = await q.query(
    `SELECT p.id, p.product_ref, p.name, p.description, p.name_source, p.description_source, p.content_source, p.needs_review, p.updated_at::text AS edit_version,
            p.boutique_category_key, p.boutique_subcategory_key, p.category,
            EXISTS (SELECT 1 FROM catalog_field_overrides co WHERE co.product_id=p.id AND co.field_name='name' AND co.reason IN ('Atelier canonique : brouillon enregistré','Fiche simple validée')) AS atelier_saved,
            p.price_kmf, p.cost_kmf, p.weight_kg,
            COALESCE(p.volume_cm3, 0) / 1000000.0 AS volume_m3, p.promo_pct, p.is_promo, p.promo_until,
            sc.id AS candidate_id, sc.supplier_id, sc.supplier_name, sc.supplier_product_id, sc.supplier_category, sc.currency, sc.purchase_price, (sc.raw_payload->>'draft_only'='true' AND sc.purchase_price IS NULL) AS purchase_pending, sc.stock_available AS source_stock, sc.normalized_source_contract->'sellable_units' AS source_units,
            (SELECT jsonb_build_object('price', MAX(o.unit_price), 'currency', MAX(o.currency), 'quantity', SUM(o.quantity_available)) FROM supplier_local_offers o WHERE o.product_id = p.id AND o.supplier_id=sc.supplier_id AND o.market_id=s.owner_market_id AND o.unit_price IS NOT NULL HAVING COUNT(*) > 0) AS local_offer,
            (SELECT SUM(ls.qty_physical) FROM local_stock ls WHERE ls.product_id = p.id) AS counted_pieces,
            (SELECT e.changes->'commercial_proofs' FROM sourcing_candidate_events e WHERE e.candidate_id = sc.id AND e.changes ? 'commercial_proofs' ORDER BY e.created_at DESC LIMIT 1) AS proofs,
            (SELECT t.product_ref FROM products t WHERE t.id <> p.id AND t.is_active = TRUE AND lower(btrim(t.name)) = lower(btrim(p.name)) LIMIT 1) AS twin,
            (SELECT COUNT(DISTINCT cm.url)::int FROM catalog_media cm WHERE cm.product_id = p.id AND cm.is_active = TRUE AND EXISTS (SELECT 1 FROM catalog_media o WHERE o.url = cm.url AND o.product_id <> p.id AND o.is_active = TRUE)) AS shared_photos,
            sc.normalized_source_contract #>> '{sellable_units,0,supplier_order_identity,provider}' AS provider,
            COALESCE(s.name, sc.supplier_name) AS supplier_label, s.contact_phone AS supplier_phone, s.platform AS supplier_platform, lower(COALESCE(p.source_locale, '')) LIKE 'fr%' AS french_source,
            (SELECT mk.code FROM markets mk WHERE mk.id = s.owner_market_id AND s.owner_scope = 'market') AS only_market,
            sub.customs_category_key AS shelf_customs, cus.label AS customs_label, cus.default_weight_kg,
            EXISTS (SELECT 1 FROM product_suppliers ps WHERE ps.product_id = p.id AND ps.is_active = TRUE AND ps.deleted_at IS NULL) AS supplier_linked
       FROM products p
       LEFT JOIN LATERAL (SELECT * FROM sourcing_candidates c WHERE c.product_id = p.id AND c.state = 'imported_to_catalog' ORDER BY c.updated_at DESC NULLS LAST LIMIT 1) sc ON TRUE
       LEFT JOIN suppliers s ON s.id = sc.supplier_id
       LEFT JOIN boutique_subcategories sub ON sub.category_key = p.boutique_category_key AND sub.key = p.boutique_subcategory_key
       LEFT JOIN customs_categories cus ON cus.is_active = TRUE AND cus.key = CASE WHEN COALESCE(p.category, 'autre') IN ('', 'autre') THEN sub.customs_category_key ELSE p.category END
      WHERE p.product_ref = $1 AND ${revision?ACTIVE_REVISION:PENDING} AND ${auth ? `(${localSourceSql('p')} AND NOT ${localSourceSql('p','$2::uuid')})` : `NOT ${localSourceSql('p')}`} ${lock ? 'FOR UPDATE OF p' : ''}`, [String(productRef || '').trim(), ...(auth ? [auth.market_id] : [])]);
  if (!row) throw fail('catalog_candidate_not_found', 'Ce produit n’est plus à valider', 404);
  return row;
}

/** Le fournisseur du candidat, sinon l'unique fournisseur central actif de sa plateforme. Deux possibles : on ne choisit pas. */
async function resolveSupplier(q, row) {
  if (row.supplier_id) return { id: row.supplier_id, name: row.supplier_label };
  if (!row.provider) return null;
  const { rows } = await q.query(
    `SELECT id, name FROM suppliers WHERE LOWER(platform) = $1 AND is_active = TRUE AND deleted_at IS NULL
        AND system_key IS NULL AND owner_scope IS DISTINCT FROM 'market' LIMIT 2`, [String(row.provider).toLowerCase()]);
  return rows.length === 1 ? rows[0] : null;
}

const activeMedia = async (q, productId) => (await q.query(
  `SELECT cm.id, cm.url, cm.source_media_id, cm.option_values, cm.role, cm.alt,
          ${localVisualReplaySql('cm.product_id')} AS local_visual_replay_eligible, vr.text_presence, vr.source_url AS reviewed_url,
          vr.source_media_id AS review_source_media_id, vr.option_values AS review_option_values,
          vr.reviewed_by, vr.reviewed_at, vr.source_transcription, vr.french_translation, vr.french_presentation
     FROM catalog_media cm LEFT JOIN catalog_media_visual_fr_reviews vr ON vr.media_id = cm.id
    WHERE cm.product_id = $1 AND cm.is_active = TRUE AND cm.video_url IS NULL ORDER BY cm.display_order ASC NULLS LAST, cm.created_at, cm.id`, [productId])).rows;

// A missing or stale review is not evidence that an image is text-free.
function photoReview(m) {
  const review = m.text_presence ? { source_media_id: m.review_source_media_id, source_url: m.reviewed_url,
    option_values: m.review_option_values, reviewed_by: m.reviewed_by, reviewed_at: m.reviewed_at,
    text_presence: m.text_presence, source_transcription: m.source_transcription, french_translation: m.french_translation,
    french_presentation: m.french_presentation } : null;
  const proof = require('./catalog-media-visual-fr-proof').inspectOne(m, review);
  return { text: ['PRESENT','UNREADABLE'].includes(m.text_presence), review_state: proof.state, review_reason: proof.reason };
}

const customsUnknown = row => !row.category || row.category === 'autre';

/** Une fiche déjà écrite en français est reprise telle quelle : on ne retraduit jamais. */
function readyFrench(row) {
  return (row.content_source === 'manual' || (row.content_source === 'connector_raw' && row.french_source)) && row.needs_review === false && Boolean(row.name) && Boolean(row.description)
    && frenchLanguageProblems({ title: row.name, description: row.description }).length === 0;
}

/**
 * Champs remplis par Komerce. Statut strict : REAL (déclaré par une source), ESTIMATED (moyenne connue),
 * COMPUTED (produit par Komerce), MISSING (inconnu, jamais inventé), NOT_NEEDED (sans objet dans ce circuit).
 */
function technicalFacts(row, skus) {
  const kg = value => `${Number(value).toLocaleString('fr-FR', { maximumFractionDigits: 3 })} kg`;
  const local = Boolean(row.only_market), pieces = n => `${n} pièce${n > 1 ? 's' : ''}`;
  const reportedUnits = Array.isArray(row.source_units) ? row.source_units.filter(u=>u.is_active!==false) : [];
  const knownQuantity = row.source_stock != null || (reportedUnits.length > 0 && reportedUnits.every(u=>u.stock_available != null));
  const paid = Number(row.local_offer?.price ?? row.purchase_price), currency = row.local_offer?.currency || row.currency || '';
  const fact = (label, value, status, origin, group = 'achat') => ({ label, group, value: value ?? null, status: value == null && status !== 'NOT_NEEDED' ? 'MISSING' : status, origin });
  const weight = Number(row.weight_kg) > 0 ? fact('Poids', kg(row.weight_kg), 'REAL', 'fournisseur', 'logistique')
    : local ? fact('Poids', null, 'NOT_NEEDED', 'inutile pour un achat sur place', 'logistique')
      : fact('Poids', Number(row.default_weight_kg) > 0 ? kg(row.default_weight_kg) : null, 'ESTIMATED', 'moyenne de la catégorie', 'logistique');
  const customs = !customsUnknown(row) ? fact('Douane', row.customs_label, 'REAL', 'classement douanier', 'logistique')
    : row.customs_label ? fact('Douane', row.customs_label, 'ESTIMATED', 'proposée d’après le rayon', 'logistique')
      : fact('Douane', null, local ? 'NOT_NEEDED' : 'MISSING', local ? 'inutile pour un achat sur place' : null, 'logistique');
  return [
    fact('Codes SKU', !skus.length ? null : skus.every(s => s.sku) ? skus.slice(0, 4).map(s => s.sku).join(', ') + (skus.length > 4 ? ` et ${skus.length - 4} autres` : '') : `${skus.length} à la validation`, 'COMPUTED', 'créés par Komerce', 'references'),
    local ? fact('Annoncé par le vendeur', row.local_offer ? pieces(Number(row.local_offer.quantity || 0)) : null, 'REAL', 'offre locale, pas encore du stock')
      : fact('Disponible chez le fournisseur', knownQuantity && skus.length ? pieces(skus.reduce((sum, s) => sum + Number(s.stock || 0), 0)) : null, 'REAL', 'annoncé, pas dans nos relais'),
    ...(local ? [fact('Compté au relais', pieces(Number(row.counted_pieces || 0)), 'REAL', 'réceptions enregistrées')] : []),
    fact('Prix d’achat', paid > 0 ? `${paid.toLocaleString('fr-FR')} ${currency}`.trim() : null, 'REAL', 'fournisseur'),
    weight, customs,
    ...(Number(row.volume_m3) > 0 ? [fact('Volume', `${Math.round(Number(row.volume_m3) * 1e6).toLocaleString('fr-FR')} cm³`, 'REAL', 'fournisseur', 'logistique')] : []),
    fact('Référence fournisseur', row.supplier_product_id || null, 'REAL', 'fournisseur', 'references'),
  ];
}

const drawn = fact => ({ ...fact, icon: ICONS[fact.key] || null });

async function readProduct(productRef, marketActor = null, revision = false) {
  const row = await loadPending(productRef, marketActor, db, false, revision);
  const [rules, media, categories, skus, markets, facts, supplier, customs] = await Promise.all([
    sheet.loadRules(db), activeMedia(db, row.id), taxonomy.listCategories({ active: true }),
    db.query('SELECT id, sku, stock, variant_combo FROM product_skus WHERE product_id = $1 AND is_active = TRUE', [row.id]),
    db.query('SELECT id, code, name, currency FROM markets WHERE is_active = TRUE ORDER BY code'),
    certifyCatalogProduct(db, row.id, revision?{requalification:true}:{}), resolveSupplier(db, row),
    customsUnknown(row) && !row.only_market ? db.query('SELECT key, label FROM customs_categories WHERE is_active = TRUE ORDER BY display_order, label') : { rows: [] },
  ]);
  const [axisRows,skuMedia] = await Promise.all([
    db.query('SELECT variant_type, variant_value, display_name, image_url, images, display_order FROM product_variants WHERE product_id=$1 ORDER BY variant_type, display_order ASC, variant_value ASC',[row.id]),
    skus.rows.length ? db.query('SELECT sku_id, media_id FROM product_sku_media WHERE sku_id=ANY($1::uuid[])',[skus.rows.map(k=>k.id)]) : {rows:[]}
  ]);
  const previewAxes = _buildOptionAxes(axisRows.rows);
  const draftCombinations = skus.rows.map(k=>({option_values:k.variant_combo||{}, media_ids:skuMedia.rows.filter(m=>m.sku_id===k.id).map(m=>m.media_id)}));
  const title = row.name_source || row.name;
  const french = revision || readyFrench(row) || row.french_source;
  const proposal = sheet.proposeSimpleSheet({ title, description: row.description_source || '' }, rules);
  const shelf = row.boutique_category_key && row.boutique_subcategory_key ? null : await sheet.suggestShelf(db, { name: french ? row.name : proposal.name || '', title });
  const revisionFacts = revision ? await currentRevisionFacts(db,row.id) : null;
  const shownFacts = revision ? revisionFacts : row.atelier_saved
    ? (await db.query("SELECT attribute_key AS key,label FROM product_attributes WHERE product_id=$1 AND kind='HIGHLIGHT' AND source='MANUAL' AND is_active=TRUE ORDER BY display_order",[row.id])).rows
    : proposal.facts.length || !french ? proposal.facts : sheet.factsFrom(`${row.name} ${row.description || ''}`, rules);
  // La reprise automatique ne garde qu'une phrase, parfois aucune. Tant que personne n'a relu la fiche, le texte saisi pour un vendeur manuel est montré en entier.
  const typed = row.french_source && row.content_source === 'connector_raw' && !row.atelier_saved && ['local', 'whatsapp'].includes(String(row.supplier_platform || '').toLowerCase()) ? row.description_source : null;
  const description = revision ? row.description || '' : french ? typed || row.description || row.description_source || '' : sheet.simpleDescription(proposal.name || '', shownFacts);
  const automatic = !row.supplier_linked && Boolean(supplier && row.supplier_product_id);
  const choices = {};
  for (const { variant_combo: combo } of skus.rows) for (const [axis, value] of Object.entries(combo || {})) (choices[axis] ||= new Set()).add(String(value));
  const prices = await Promise.all(markets.rows.filter(market => !row.only_market || market.code === row.only_market).map(async market => ({
    market: market.code, name: market.name, currency: market.currency, ...(await proposePrice(row, market).catch(() => ({ amount: null }))),
  })));
  const result = {
    product_ref: row.product_ref, source_title: title,
    origin: row.only_market ? 'Full Local' : ['local','whatsapp'].includes(String(row.supplier_platform || '').toLowerCase()) ? 'Manuel Hub' : (row.supplier_platform || row.provider) ? 'Import API' : null,
    circuit: row.only_market ? 'Local' : 'Hub central',
    name: french ? row.name : proposal.name || '', description, learn_term: proposal.term, already_french: french,
    sure: french || proposal.sure, facts: shownFacts.map(drawn),
    fact_options: [...new Map(rules.facts.map(f => [f.icon, drawn({ key: f.icon, label: f.label })])).values()],
    photos: media.map(m => {
      const shown = _buildCanonicalMedia([{...m,review_source_url:m.reviewed_url}],true)?.[0];
      return {id:m.id,url:m.url,...photoReview(m),...(revision&&isReviewedPhoto(m)?{text:false}:{}),
        option_values:m.option_values||{},preview_url:shown?.url||m.url,
        ...(shown?.presentation_fr?{presentation_fr:shown.presentation_fr}:{})};
    }),
    preview_axes:previewAxes, preview_combinations:draftCombinations,
    category: row.boutique_category_key || shelf?.category || null, subcategory: row.boutique_subcategory_key || shelf?.subcategory || null, shelf_origin: shelf?.origin || null,
    checks: sheet.checkCoherence({ name: french ? row.name : proposal.name || title, title: french ? '' : title, description: row.description_source || row.description || '', facts: french ? [] : shownFacts,
      variants: skus.rows.map(k => ({ combo: k.variant_combo })), photos: media, sharedPhotos: row.shared_photos, twin: row.twin }, rules),
    proofs: row.proofs || null,
    video: await revisionVideo.videoForReview(db,row.id),
    categories: categories.filter(c => !c.filter_type).map(c => ({ key: c.key, label: c.label,
      subcategories: c.subcategories.filter(x => x.is_active !== false).map(x => ({ key: x.key, label: x.label })) })).filter(c => c.subcategories.length),
    supplier: { name: (automatic ? supplier.name : row.supplier_label) || null, phone: row.supplier_phone || null, linked: row.supplier_linked, automatic },
    choices: Object.entries(choices).map(([axis, values]) => ({ axis, values: [...values] })),
    purchase_pending: row.purchase_pending===true,
    only_market: markets.rows.find(m => m.code === row.only_market)?.name || null, technical: technicalFacts(row, skus.rows),
    // Demandée seulement si Komerce ne la connaît pas ; la valeur du rayon est proposée.
    customs: !revision&&customs.rows.length ? { options: customs.rows, value: row.shelf_customs || '' } : null,
    prices, blockers: explain((facts?.certification?.reasons || []).filter(code => !SOLVED.has(code)
      && !(automatic && SOLVED_BY_LINK.has(code))
      && !(customsUnknown(row) && ['customs_category_missing', 'decision_not_accepted'].includes(code)))),
  };
  if(revision){
    const base=revisionBase(row,media,revisionFacts,result.video),draft=await pendingRevision(db,row.id);
    result.revision={base_token:base.token,version:draft?.version||0,stale:!!draft&&draft.base_token!==base.token};
    const variantView=revisionVariants.view(await revisionVariants.state(db,row));
    if(variantView)result.revision.variants=variantView;
    if(draft?.payload?.variant_changes?.length){
      if(draft.base_token===base.token&&variantView&&draft.payload.variant_token===variantView.token) result.revision.variant_changes=draft.payload.variant_changes;
      else result.revision.variant_changes_stale=true;
    }
    if(draft&&draft.base_token===base.token){
      const p=draft.payload;Object.assign(result,{name:p.name,description:p.description,category:p.category,subcategory:p.subcategory,facts:p.facts.map(key=>result.fact_options.find(f=>f.key===key)).filter(Boolean)});
      result.revision.removed_photos=p.removed_photos;result.revision.cover_media_id=p.cover_media_id;
      result.revision.video_action=p.video_action||'KEEP';result.revision.video_url=p.video_url||null;
      if(p.cover_media_id){const i=result.photos.findIndex(m=>m.id===p.cover_media_id);if(i>0)result.photos.unshift(result.photos.splice(i,1)[0]);}
    }
    const staged=draft?await revisionMedia.list(db,draft.id):[];
    const mediaBase=marketActor?'/api/market-delegation/markets/'+encodeURIComponent(marketActor.marketCode)+'/local-products/review':'/api/admin/workspaces/catalog/to-validate';
    result.revision.media_options=skus.rows.filter(k=>Object.keys(k.variant_combo||{}).length).map(k=>({id:k.id,label:Object.values(k.variant_combo).join(' · ')}));
    for(const m of staged)result.photos.push({id:m.id,url:mediaBase+'/'+encodeURIComponent(row.product_ref)+'/revision/photos/'+m.id,text:false,staged:true,review_state:'NOT_INSPECTED',option_values:m.option_values||{}});
    if(result.revision.cover_media_id){const i=result.photos.findIndex(m=>m.id===result.revision.cover_media_id);if(i>0)result.photos.unshift(result.photos.splice(i,1)[0]);}
    result.purchase_pending=false;
  }
  return result;
}

// Existing canonical video decision; legacy video_confirmed remains compatible.
function requestedVideoDecision(body) {
  const decision=body.video_decision === undefined ? (body.video_confirmed === true ? 'APPROVED' : null) : body.video_decision;
  if (decision !== null && !['APPROVED','REJECTED'].includes(decision)) throw fail('simple_video_decision_invalid','Décision vidéo invalide');
  if (decision === 'APPROVED' && body.video_confirmed !== true) throw fail('simple_video_confirmation_required','Confirmez avoir regardé la vidéo');
  if (body.video_confirmed === true && decision !== 'APPROVED') throw fail('simple_video_decision_conflict','Décisions vidéo contradictoires');
  return decision;
}

/** Enrichissement d'une fiche canonique inactive. Le visa est un geste distinct. */
async function saveDraftProduct(productRef, body = {}, actor, marketActor = null) {
  return db.withTransaction(async client => {
    const row = await loadPending(productRef, marketActor, client, true);
    const name = String(body.name || '').replace(/\s+/g,' ').trim();
    if (name.length < 2 || name.length > sheet.NAME_MAX) throw fail('simple_name_invalid','Donnez un nom court');
    const description = String(body.description || '').trim();
    if (!description || description.length > 4000) throw fail('simple_description_invalid','Description en français requise (4000 caractères au plus)');
    const problems = frenchLanguageProblems({title:name,description});
    if (problems.length) throw fail('catalog_fr_language_check_failed',describeFrenchProblems(problems));
    if (Boolean(body.category) !== Boolean(body.subcategory)) throw fail('simple_category_required','Choisissez le rayon complet');
    const rules = await sheet.loadRules(client);
    const options = new Map(rules.facts.map(f=>[f.icon,{key:f.icon,label:f.label}]));
    const keys = [...new Set(Array.isArray(body.facts)?body.facts:[])];
    if(keys.length>sheet.FACT_MAX || keys.some(k=>!options.has(k))) throw fail('simple_facts_invalid','Pictogrammes invalides');
    const photos = await activeMedia(client,row.id);
    // Retrait/remise restent une sélection locale jusqu'au visa, pas une preuve de conformité.
    // Enregistrer la fiche ne désactive pas le patrimoine média.
    if(body.cover_media_id && !photos.some(m=>m.id===body.cover_media_id && !photoReview(m).text))
      throw fail('simple_cover_invalid','Photo principale indisponible ou signalée');
    await overrides.upsertOverrides(client,row.id,{name,description},{reason:'Atelier canonique : brouillon enregistré',setBy:actor?.id||null});
    if (row.french_source) await overrides.finalizeReviewedManualPreparation(client,row.id);
    if(body.category) await mutation.assignBoutiqueTaxonomy(client,row.id,body.category,body.subcategory);
    await mutation.saveSimpleSheet(client,row.id,{facts:keys.map(k=>options.get(k))});
    if(body.cover_media_id) await mutation.saveEditorial(client,row.id,{coverMediaId:body.cover_media_id});
    return {product_ref:row.product_ref, saved:true, approved:false, market_exposure_changed:false};
  });
}

async function validateProduct(productRef, body = {}, actor, marketActor = null) {
  const row = await loadPending(productRef, marketActor);
  const videoDecision = requestedVideoDecision(body);
  if(videoDecision){const video=await require('./catalog-supplier-video').videoForReview(db,row.id);if(!video||video.url!==body.video_url)throw fail('simple_video_changed','La vidéo a changé : rechargez la fiche',409);}
  const name = String(body.name || '').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > sheet.NAME_MAX) throw fail('simple_name_invalid', `Donnez un nom court, ${sheet.NAME_MAX} lettres au plus`);
  if (!body.category || !body.subcategory) throw fail('simple_category_required', 'Choisissez le rayon');
  const rules = await sheet.loadRules(db);
  const options = new Map(rules.facts.map(f => [f.icon, { key: f.icon, label: f.label }]));
  const keys = [...new Set(Array.isArray(body.facts) ? body.facts : [])];
  if (keys.length > sheet.FACT_MAX || keys.some(key => !options.has(key))) throw fail('simple_facts_invalid', 'Trois dessins au plus, choisis dans la liste');
  const facts = keys.map(key => options.get(key));
  const media = await activeMedia(db, row.id);
  const removed = [...new Set(Array.isArray(body.removed_photos) ? body.removed_photos : [])];
  if (removed.some(id => !media.some(m => m.id === id))) throw fail('simple_photos_changed', 'Les photos ont changé : rechargez la fiche', 409);
  const kept = media.filter(m => !removed.includes(m.id));
  if (kept.some(m => photoReview(m).text)) throw fail('simple_photo_text_flagged', 'Retirez les photos signalées ou faites corriger leur contrôle visuel avant validation');
  if (!kept.length) throw fail('simple_photo_required', 'Gardez au moins une photo');
  if (body.photos_without_text !== true) throw fail('simple_photos_confirmation_required', 'Confirmez que les photos gardées montrent ce produit, sans texte étranger');
  const unchanged = readyFrench(row) && row.name === name;
  const description = body.description === undefined ? (unchanged ? row.description : sheet.simpleDescription(name, facts)) : String(body.description).trim();
  if (!description || description.length > 4000) throw fail('simple_description_invalid','Description en français requise (4000 caractères au plus)');
  if(body.cover_media_id && !kept.some(m=>m.id===body.cover_media_id)) throw fail('simple_cover_invalid','Choisissez une photo principale conservée');
  const editorialUnchanged=unchanged && row.description===description;
  const problems = frenchLanguageProblems({ title: name, description });
  if (problems.length) throw fail('catalog_fr_language_check_failed', `Nom refusé : ${describeFrenchProblems(problems)}`);

  // Douane encore inconnue : le choix de la Direction, sinon le lien rayon › douane qu'elle gère. Un classement existant n'est jamais remplacé.
  if (customsUnknown(row)) {
    const { rows: [link] } = await db.query('SELECT customs_category_key AS key FROM boutique_subcategories WHERE category_key = $1 AND key = $2', [body.category, body.subcategory]);
    const key = String(body.customs_category || '').trim() || link?.key;
    // Achat entièrement local : la douane reste inconnue plutôt qu'inventée.
    if (!key && !row.only_market) throw fail('simple_customs_required', 'Choisissez la catégorie de douane');
    if (key) await db.withTransaction(async client => {
      await mutation.assignKomerceCategory(client, row.id, key);
      if (row.candidate_id) {
        await candidateActions.updateCandidate(row.candidate_id, { komerce_category: key }, actor?.id || null, client);
        await candidateActions.scanCandidate(row.candidate_id, actor?.id || null, client, { keepState: true });
      }
    });
  }

  // Chaque étape est rejouable : tant que l'approbation finale n'a pas réussi, le produit reste à valider.
  await workspace.classifyProduct(row.product_ref, { category: body.category, subcategory: body.subcategory });
  if (row.french_source) {
    // Source déjà en français : relue par un humain, jamais retraduite.
    await db.withTransaction(async client => {
      if (!editorialUnchanged) await overrides.upsertOverrides(client, row.id, { name, description }, { reason: 'Fiche simple validée', setBy: actor?.id || null });
      await overrides.finalizeReviewedManualPreparation(client, row.id);
    });
  } else if (!editorialUnchanged) await workspace.prepareCandidateFrench(row.product_ref, { name, description, reason: 'Fiche simple validée' }, actor);
  await db.withTransaction(async client => {
    await assignMissingSkuCodes(client, row.id);
    if(videoDecision){
      const video=await require('./catalog-supplier-video').videoForReview(client,row.id);
      if(!video||video.url!==body.video_url)throw fail('simple_video_changed','La vidéo a changé : rechargez la fiche',409);
      const result=await require('./catalog-supplier-video').reviewVideo(client,{productId:row.id,mediaId:video.media_id,decision:videoDecision,videoUrl:video.url,confirmed:videoDecision==='APPROVED',reviewerId:String(actor?.id||'')});
      if(result.status!==200)throw fail(result.code,'Vidéo non validée',result.status);
    }
    await mutation.saveSimpleSheet(client, row.id, { removedMediaIds: removed, facts });
    if(body.cover_media_id) await mutation.saveEditorial(client,row.id,{coverMediaId:body.cover_media_id});
    for (const m of kept) {
      if (photoReview(m).review_state === 'NO_RELEVANT_TEXT_REVIEWED') continue;
      const review = await recordVisualFrReview(client, { productId: row.id, mediaId: m.id, reviewerId: String(actor?.id || ''),
        review: { source_media_id: m.source_media_id, source_url: m.url, option_values: m.option_values, text_presence: 'NONE' } });
      if (review.status !== 200) throw fail(review.code, 'Une photo n’a pas pu être confirmée : rechargez la fiche', review.status);
    }
    if (!row.supplier_linked) {
      const supplier = await resolveSupplier(client, row);
      if (supplier) await keepSupplierOnPromotion(client, { productId: row.id, actorId: actor?.id || null,
        candidate: { supplier_id: supplier.id, supplier_product_id: row.supplier_product_id, currency: row.currency, purchase_price: row.purchase_price } });
    }
    if (body.learn_term) await sheet.learnName(client, { term: body.learn_term, name, title: row.name_source || '' });
  });
  try {
    await workspace.approveCandidate(row.product_ref, actor, { marketActor });
  } catch (error) {
    if (!Array.isArray(error.reasons) || !error.reasons.length) throw error;
    throw fail('simple_validation_blocked', `Pas encore vendable : ${explain(error.reasons).join(' ; ')}.`, 409, error.reasons);
  }
  return { product_ref: row.product_ref, name, approved: true, market_exposure_changed: false };
}

// Post-visa: a private proposal is not an edit of the currently qualified record.
const isReviewedPhoto=m=>['NO_RELEVANT_TEXT_REVIEWED','FR_PRESENTATION_REVIEWED'].includes(photoReview(m).review_state);
async function currentRevisionFacts(q,id){
  return (await q.query("SELECT attribute_key AS key,label FROM product_attributes WHERE product_id=$1 AND kind='HIGHLIGHT' AND is_active=TRUE ORDER BY display_order,attribute_key",[id])).rows;
}
function revisionBase(row,media,facts,video=null){
  const snapshot={edit_version:row.edit_version,name:row.name,description:row.description,category:row.boutique_category_key,subcategory:row.boutique_subcategory_key,
    media:media.map(m=>({id:m.id,url:m.url,source_media_id:m.source_media_id,option_values:m.option_values,reviewed_at:m.reviewed_at,text_presence:m.text_presence})),facts,...(video?{video}: {})};
  return {snapshot,token:createHash('sha256').update(JSON.stringify(snapshot)).digest('hex')};
}
async function pendingRevision(q,id){
  return (await q.query('SELECT id,version,base_token,payload FROM catalog_sheet_revisions WHERE product_id=$1 AND applied_at IS NULL',[id])).rows[0]||null;
}
async function writeSheetRevision(productRef,body={},actor,marketActor=null,apply=false){
  if(!actor?.id||(marketActor&&String(actor.id)!==String(marketActor.actorUserId)))throw fail('revision_actor_required','Acteur habilité requis',403);
  const fields=new Set(['base_token','version','name','description','category','subcategory','facts','cover_media_id','removed_photos','photos_without_text','new_photos_without_text','video_action','video_url','video_confirmed','variant_changes','variant_token','variants_confirmed']);
  if(Object.keys(body).some(k=>!fields.has(k)))throw fail('revision_fields_forbidden','Les identités, variantes, coûts, stocks et offres ne sont pas modifiables ici',422);
  const uploaded=[];
  try{return await db.withTransaction(async q=>{
    const row=await loadPending(productRef,marketActor,q,true,true);
    await q.query('SELECT id FROM catalog_media WHERE product_id=$1 ORDER BY id FOR UPDATE',[row.id]);
    await q.query('SELECT vr.media_id FROM catalog_media_visual_fr_reviews vr JOIN catalog_media cm ON cm.id=vr.media_id WHERE cm.product_id=$1 ORDER BY vr.media_id FOR UPDATE OF vr',[row.id]);
    await q.query("SELECT attribute_key FROM product_attributes WHERE product_id=$1 AND kind='HIGHLIGHT' ORDER BY attribute_key FOR UPDATE",[row.id]);
    const media=await activeMedia(q,row.id),facts=await currentRevisionFacts(q,row.id),video=await revisionVideo.videoForReview(q,row.id),base=revisionBase(row,media,facts,video),draft=await pendingRevision(q,row.id);
    if(body.base_token!==base.token||body.version!==(draft?.version||0))throw fail('revision_conflict','La fiche ou le brouillon a changé : rechargez-la',409);
    let variantState=null,variantPlan=null;
    if(draft?.payload?.variant_changes?.length&&body.variant_changes===undefined)throw fail('revision_variants_pending','Décidez explicitement du brouillon de variantes.',409);
    if(body.variant_changes!==undefined&&!Array.isArray(body.variant_changes))throw fail('revision_variants_invalid','Décisions de variantes invalides.');
    if(body.variant_changes?.length){
      variantState=await revisionVariants.state(q,row,true);
      variantPlan=revisionVariants.plan(variantState,body.variant_changes,body.variant_token);
      require('./catalog-promotion').validateForPromotion(variantPlan.next);
      await revisionVariants.checkRetirements(q,row.id,variantPlan);
      if(apply&&body.variants_confirmed!==true)throw fail('revision_variants_confirmation','Confirmez les nouvelles identités, conditions, disponibilités et photos avant de revalider.');
    }
    const name=String(body.name||'').replace(/\s+/g,' ').trim(),description=String(body.description||'').trim();
    if(name.length<2||name.length>sheet.NAME_MAX||!description||description.length>4000)throw fail('revision_text_invalid','Nom court et description en français requis');
    const problems=frenchLanguageProblems({title:name,description});if(problems.length)throw fail('catalog_fr_language_check_failed',describeFrenchProblems(problems));
    if(!body.category||!body.subcategory)throw fail('simple_category_required','Choisissez le rayon');
    const rules=await sheet.loadRules(q),options=new Map(rules.facts.map(f=>[f.icon,{key:f.icon,label:f.label}]));
    if(facts.length>sheet.FACT_MAX||facts.some(f=>!options.has(f.key)))throw fail('revision_existing_highlights_unsupported','Les pictogrammes actuels nécessitent une correction dans le référentiel',409);
    const keys=Array.isArray(body.facts)?[...new Set(body.facts)]:null;
    if(!keys||keys.length>sheet.FACT_MAX||keys.some(k=>!options.has(k)))throw fail('simple_facts_invalid','Pictogrammes invalides');
    const staged=draft?await revisionMedia.list(q,draft.id,apply):[];
    const allMedia=[...media,...staged];
    const removed=Array.isArray(body.removed_photos)?[...new Set(body.removed_photos)]:null;
    if(!removed||removed.some(id=>!allMedia.some(m=>m.id===id)))throw fail('simple_photos_changed','Les photos ont changé : rechargez la fiche',409);
    const kept=media.filter(m=>!removed.includes(m.id)),newKept=staged.filter(m=>!removed.includes(m.id));if(!kept.length&&!newKept.length)throw fail('simple_photo_required','Gardez au moins une photo');
    const cover=body.cover_media_id||null;if(cover&&![...kept,...newKept].some(m=>m.id===cover))throw fail('simple_cover_invalid','Choisissez une photo conservée');
    const videoAction=body.video_action||'KEEP';
    if(!['KEEP','REPLACE','REMOVE'].includes(videoAction))throw fail('revision_video_action','Décision vidéo invalide');
    let videoUrl=null;
    if(videoAction==='REPLACE'){
      try{if(typeof body.video_url!=='string'||body.video_url.length>2048)throw Error();const u=new URL(body.video_url.trim());if(u.protocol!=='https:'||u.username||u.password)throw Error();videoUrl=u.toString();}
      catch{throw fail('revision_video_url','Adresse HTTPS de la vidéo invalide');}
      if(apply&&body.video_confirmed!==true)throw fail('revision_video_confirmation','Regardez et confirmez la vidéo avant de revalider');
    }
    if(videoAction==='REMOVE'&&!video)throw fail('revision_video_missing','Aucune vidéo à retirer',409);
    const payload={name,description,category:body.category,subcategory:body.subcategory,facts:keys,removed_photos:removed,cover_media_id:cover,...(staged.length?{new_photo_ids:newKept.map(m=>m.id)}:{}),...(videoAction!=='KEEP'?{video_action:videoAction,video_url:videoUrl}: {}),...(variantPlan?{variant_changes:body.variant_changes,variant_token:variantState.token}:{})};
    if(apply){
      if(body.photos_without_text!==true||kept.some(m=>!isReviewedPhoto(m)))throw fail('revision_media_not_qualified','Confirmez les photos et conservez uniquement des médias qualifiés',422);
      if(newKept.length&&body.new_photos_without_text!==true)throw fail('revision_new_photos_confirmation','Confirmez que les nouvelles photos montrent ce produit et ne comportent aucun texte client à qualifier');
      if(newKept.length)await revisionMedia.publish(q,{productId:row.id,draftId:draft.id,photos:newKept,name,actorId:actor.id,uploaded});
      await overrides.upsertOverrides(q,row.id,{name,description},{reason:'Atelier canonique : requalification post-visa',setBy:actor.id});
      await mutation.assignBoutiqueTaxonomy(q,row.id,payload.category,payload.subcategory);
      await mutation.saveSimpleSheet(q,row.id,{facts:keys.map(k=>options.get(k)),removedMediaIds:removed.filter(id=>media.some(m=>m.id===id))});
      if(cover)await mutation.saveEditorial(q,row.id,{coverMediaId:cover});
      if(videoAction==='REPLACE'){
        const {rows:[poster]}=await q.query('SELECT url FROM catalog_media WHERE product_id=$1 AND is_active=TRUE AND video_url IS NULL ORDER BY display_order NULLS LAST,created_at,id LIMIT 1',[row.id]);
        if(!poster?.url)throw fail('revision_video_poster','Une photo principale qualifiée est nécessaire');
        // Existing canonical writer, no server request to the supplied HTTPS address.
        await revisionVideo.promoteVideo(q,row.id,{url:videoUrl,poster_url:poster.url,supplier_media_id:'manual-revision:'+base.token.slice(0,32)});
        const current=await revisionVideo.videoForReview(q,row.id);
        if(!current||current.url!==videoUrl)throw fail('revision_video_changed','La vidéo a changé',409);
        const decision=await revisionVideo.reviewVideo(q,{productId:row.id,mediaId:current.media_id,decision:'APPROVED',videoUrl,confirmed:true,reviewerId:actor.id});
        if(decision.status!==200)throw fail(decision.code,'Qualification vidéo refusée',decision.status);
      }else if(videoAction==='REMOVE'){
        const decision=await revisionVideo.reviewVideo(q,{productId:row.id,mediaId:video.media_id,decision:'REJECTED',videoUrl:video.url,confirmed:false,reviewerId:actor.id});
        if(decision.status!==200)throw fail(decision.code,'Retrait vidéo refusé',decision.status);
      }
      if(variantPlan)await revisionVariants.apply(q,row,variantState,variantPlan,actor,marketActor);
      const verdict=await certifyCatalogProduct(q,row.id,{requalification:true});
      const visual=await require('./catalog-visual-fr-evidence-read').inspectCatalogVisualFrEvidence(q,row.id);
      if(!verdict?.certification?.certified||visual.ready!==true){const reasons=[...(verdict?.certification?.reasons||[]),...(visual.ready!==true?['visual_fr_review_required']:[])];throw fail('revision_certification_failed','Requalification refusée : '+explain(reasons).join(' ; '),409,reasons);}
    }
    const version=(draft?.version||0)+1;
    const values=[row.id,version,base.token,JSON.stringify(base.snapshot),JSON.stringify(payload),actor.id,apply];
    if(draft)await q.query(`UPDATE catalog_sheet_revisions SET version=$2,base_token=$3,before_snapshot=$4::jsonb,payload=$5::jsonb,saved_by=$6,updated_at=NOW(),
       applied_at=CASE WHEN $7 THEN NOW() ELSE NULL END,applied_by=CASE WHEN $7 THEN $6::uuid ELSE NULL::uuid END WHERE product_id=$1 AND applied_at IS NULL`,values);
    else await q.query(`INSERT INTO catalog_sheet_revisions (product_id,version,base_token,before_snapshot,payload,saved_by,applied_at,applied_by)
       VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,CASE WHEN $7 THEN NOW() ELSE NULL END,CASE WHEN $7 THEN $6::uuid ELSE NULL::uuid END)`,values);
    if(apply&&staged.length)await revisionMedia.finish(q,draft.id);
    return {product_ref:row.product_ref,version:apply?0:version,saved:true,requalified:apply,market_exposure_changed:false,stock_changed:false,variants_changed:apply&&Boolean(variantPlan)};
  });}catch(error){if(uploaded.length)await revisionMedia.cleanup(uploaded);throw error;}
}
/**
 * Photo ou vidéo déposée sur une fiche à valider. Le produit est encore inactif : rien n'est visible des clients,
 * et la validation demande toujours le contrôle humain. Un refus après l'envoi efface le fichier stocké.
 */
const DRAFT_PHOTO_MAX=30;
async function assertDraftMediaAccess(productRef,marketActor=null){await loadPending(productRef,marketActor);}
async function addDraftPhoto(productRef,file,marketActor=null){
  const row=await loadPending(productRef,marketActor),sourceId='manual-sheet:'+createHash('sha256').update(file.buffer).digest('hex');
  const check=media=>{
    if(media.some(m=>m.source_media_id===sourceId))throw fail('sheet_photo_duplicate','Cette photo est déjà dans la fiche',409);
    if(media.length>=DRAFT_PHOTO_MAX)throw fail('sheet_photo_limit',`${DRAFT_PHOTO_MAX} photos au plus : retirez-en une d’abord`,409);
  };
  check(await activeMedia(db,row.id));
  const stored=await mediaStorage.uploadProductImage(file,row.id);
  try{
    return await db.withTransaction(async q=>{
      const locked=await loadPending(productRef,marketActor,q,true);
      check(await activeMedia(q,locked.id));
      return {photo:{id:await revisionMedia.attachToDraft(q,{productId:locked.id,sourceId,url:stored.url,alt:locked.name}),url:stored.url,text:false,review_state:'NOT_INSPECTED'}};
    });
  }catch(error){await revisionMedia.cleanup([stored]);throw error;}
}
/** `revision` : la vidéo d'une fiche déjà validée reste une adresse du brouillon privé, jamais posée sur la fiche qualifiée. */
async function addSheetVideo(productRef,file,marketActor=null,revision=false){
  const row=await loadPending(productRef,marketActor,db,false,revision);
  const poster=(await activeMedia(db,row.id)).find(m=>/^https:/.test(m.url||''))?.url;
  if(!poster)throw fail('sheet_video_photo_first','Ajoutez d’abord une photo : elle sert d’image à la vidéo',409);
  const stored=await mediaStorage.uploadProductVideo(file,row.id);
  if(revision)return {video:{url:stored.url,poster_url:poster,state:'PENDING'}};
  try{
    return await db.withTransaction(async q=>{
      const locked=await loadPending(productRef,marketActor,q,true);
      await revisionVideo.promoteVideo(q,locked.id,{supplier_media_id:'manual-sheet',url:stored.url,poster_url:poster});
      return {video:await revisionVideo.videoForReview(q,locked.id)};
    });
  }catch(error){await revisionMedia.cleanup([stored]);throw error;}
}
async function assertRevisionPhotoAccess(productRef,marketActor=null){await loadPending(productRef,marketActor,db,false,true);}
async function stageRevisionPhoto(productRef,body={},file,actor,marketActor=null){
  if(!actor?.id||(marketActor&&String(actor.id)!==String(marketActor.actorUserId)))throw fail('revision_actor_required','Acteur habilité requis',403);
  return db.withTransaction(async q=>{
    const row=await loadPending(productRef,marketActor,q,true,true),draft=await pendingRevision(q,row.id);
    const base=revisionBase(row,await activeMedia(q,row.id),await currentRevisionFacts(q,row.id),await revisionVideo.videoForReview(q,row.id));
    if(!draft||body.base_token!==base.token||draft.base_token!==base.token||String(body.version)!==String(draft.version))throw fail('revision_conflict','Enregistrez le brouillon actuel avant d’ajouter la photo',409);
    const photo=await revisionMedia.stage(q,{draftId:draft.id,productId:row.id,skuId:body.sku_id||null,file,actorId:actor.id});
    const version=draft.version+1;await q.query('UPDATE catalog_sheet_revisions SET version=$2,saved_by=$3,updated_at=NOW() WHERE id=$1 AND applied_at IS NULL',[draft.id,version,actor.id]);
    return {...photo,version};
  });
}
async function readRevisionPhoto(productRef,photoId,marketActor=null){
  const row=await loadPending(productRef,marketActor,db,false,true),draft=await pendingRevision(db,row.id);
  if(!draft)throw fail('revision_photo_not_found','Photo privée introuvable',404);
  return revisionMedia.read(db,draft.id,photoId);
}

// The media owner validates local factory authorization before any deletion.
async function purgeLocalFactoryRevisions(q, options) {
  const media = await revisionMedia.purgeLocalFactoryRevisionMedia(q, options);
  const revisions = (await q.query('DELETE FROM catalog_sheet_revisions')).rowCount;
  return { catalog_sheet_revision_media: media, catalog_sheet_revisions: revisions };
}

module.exports = { purgeLocalFactoryRevisions, listQueue, readProduct, saveDraftProduct, validateProduct, writeSheetRevision, assertDraftMediaAccess, addDraftPhoto, addSheetVideo, assertRevisionPhotoAccess, stageRevisionPhoto, readRevisionPhoto, explain };
