/**
 * @komerce-arch
 * @role          product-sheet-service
 * @domain        catalog
 * @layer         service
 * @criticality   high
 * @inputs        acteur (Direction ou responsable de marché), informations que seul l'humain connaît, photos, justificatifs
 * @outputs       brouillon Catalogue unique, fournisseur du registre, offre locale confirmée, pièces reçues et tracées
 * @depends       db.js, services/market-supplier-service.js, services/supplier-registry-service.js, services/market-delegation-local-stock-service.js, services/sourcing-workspace.js, services/sourcing-candidate-actions.js, services/catalog-simple-sheet.js, config/catalog-fact-icons.js
 * @used-by       routes/market-delegation-supplier.js, routes/admin-catalog-workspace.js
 * @db-read       boutique_categories, boutique_subcategories, customs_categories, local_stock, markets, product_skus, products, relais, supplier_local_offers, suppliers, sourcing_candidates
 * @db-write      none
 * @db-write-via  services/sourcing-workspace.js, services/market-supplier-service.js, services/supplier-registry-service.js, services/market-delegation-local-stock-service.js, services/sourcing-candidate-actions.js
 * @db-txn        delegated
 * @doctrine      one_product_one_sheet, technical_fields_are_prefilled, single_supplier_registry, central_approves_sheet, supplier_quantity_is_not_stock
 * @impact-areas  market-delegation, catalog, local-stock, sourcing
 * @version       2026-12-v2
 */
'use strict';

const { randomBytes } = require('crypto');
const db = require('../db');
const registry = require('./supplier-registry-service');
const suppliers = require('./market-supplier-service');
const localStock = require('./market-delegation-local-stock-service');
const candidateActions = require('./sourcing-candidate-actions');
const sheet = require('./catalog-simple-sheet');
const ICONS = require('../config/catalog-fact-icons');

const CENTRAL_CURRENCIES = ['AED', 'EUR', 'USD', 'KMF', 'PLN'];
const VARIANTS_MAX = 60;
const fail = (status, message, code) => Object.assign(new Error(message), { status, code });
const text = value => String(value || '').replace(/\s+/g, ' ').trim();
const inClient = async work => { const client = await db.getClient(); try { return await work(client); } finally { client.release(); } };
// La Direction achète pour tous les pays via le Hub ; un responsable achète pour le sien.
const isLocal = actor => Boolean(actor.marketCode);

/** Ce qu'il faut pour ouvrir la fiche : tout ce que Komerce sait déjà est proposé. */
async function readForm(actor) {
  return db.withTransaction(async client => {
    const owned = isLocal(actor) ? (await suppliers.list(client, actor)).filter(s => s.editable && s.is_active)
      : (await registry.listSuppliers(client)).filter(s => s.is_active && ['local', 'whatsapp'].includes(s.platform) && !s.managed_by_market && !s.system && s.recipe !== true);
    const { rows: [market] } = isLocal(actor) ? await client.query('SELECT currency FROM markets WHERE code = $1', [String(actor.marketCode).toUpperCase()]) : { rows: [null] };
    const { rows: shelves } = await client.query(
      `SELECT c.key AS category, c.label AS category_label, s.key AS subcategory, s.label AS label, cus.label AS customs_label, cus.default_weight_kg::float8 AS estimated_weight_kg
         FROM boutique_subcategories s JOIN boutique_categories c ON c.key = s.category_key
         LEFT JOIN customs_categories cus ON cus.key = s.customs_category_key AND cus.is_active = TRUE
        WHERE s.is_active = TRUE AND c.is_active = TRUE AND c.filter_type IS NULL ORDER BY c.display_order, c.label, s.display_order, s.label`);
    // Le dernier fournisseur utilisé vient en premier, avec la monnaie de son dernier achat connu.
    const { rows: used } = owned.length ? await client.query(
      `SELECT supplier_id, MAX(created_at) AS last_at, (ARRAY_AGG(currency ORDER BY created_at DESC) FILTER (WHERE purchase_price IS NOT NULL AND currency IS NOT NULL))[1] AS currency
         FROM sourcing_candidates WHERE supplier_id = ANY($1::uuid[]) GROUP BY supplier_id`, [owned.map(s => s.supplier_id)]) : { rows: [] };
    const past = new Map(used.map(r => [r.supplier_id, r])), age = s => Number(past.get(s.supplier_id)?.last_at || 0);
    const currencies = market ? [market.currency] : CENTRAL_CURRENCIES;
    // Pour mettre en vente depuis la fiche : le relais où sont les pièces (local), la douane quand le rayon n'en propose pas (Hub).
    const extra = market ? { relais: (await client.query('SELECT r.id, r.name FROM relais r JOIN markets m ON m.id = r.market_id WHERE m.code = $1 AND r.is_active = TRUE ORDER BY r.name', [String(actor.marketCode).toUpperCase()])).rows }
      : { customs: (await client.query('SELECT key, label FROM customs_categories WHERE is_active = TRUE ORDER BY display_order, label')).rows };
    return { ...extra, currencies, shelves, suppliers: [...owned].sort((a, b) => age(b) - age(a)).map(s => {
      const last = past.get(s.supplier_id);
      return { id: s.supplier_id, name: s.name, phone: s.contact_phone || null, used: Boolean(last), currency: currencies.includes(last?.currency) ? last.currency : null };
    }) };
  });
}

/** Proposé pendant la saisie : rayon et dessins, jamais appliqués sans la personne. */
async function suggest(name) {
  const rules = await sheet.loadRules(db);
  return { shelf: await sheet.suggestShelf(db, { name: text(name) }), facts: sheet.factsFrom(name, rules).map(f => ({ ...f, icon: ICONS[f.key] || null })) };
}

const SIZE = /^(?:xxs|xs|s|m|l|xl|xxl|xxxl|\d+(?:[.,]\d+)?(?: ?(?:cm|mm|m|l|ml|kg|g|ans|mois))?|petite?|moyen(?:ne)?|grande?)$/i;
const COLOUR = /^(?:blanc|blanche|noir|noire|rouge|bleu|bleue|vert|verte|jaune|orange|rose|violet|violette|marron|gris|grise|beige|doré|dorée|argenté|argentée|turquoise|bordeaux|kaki|multicolore)(?: (?:clair|claire|foncé|foncée))?$/i;
/** Ce que le client choisit : une taille, une couleur, sinon un modèle. */
const axisOf = labels => (labels.every(l => SIZE.test(l)) ? 'Taille' : labels.every(l => COLOUR.test(l)) ? 'Couleur' : 'Modèle');

/** Couleur ou modèle d'abord, taille ensuite : le même ordre à la saisie, sur la fiche et à l'achat. */
const AXES = ['Couleur', 'Modèle', 'Taille'];
const comboLabel = combo => Object.entries(combo || {}).sort(([a], [b]) => AXES.indexOf(a) - AXES.indexOf(b)).map(([, value]) => value).join(' · ');
const sameCombo = (a, b) => { const keys = Object.keys(a || {}); return keys.length === Object.keys(b || {}).length && keys.every(k => a[k] === b[k]); };
/** Choix nommés par la personne (couleur, taille…) ; null si la ligne vient de l'ancien format à un seul nom. */
function readOptions(raw) {
  if (raw == null) return null;
  const invalid = () => fail(422, 'Choix de variante invalides.', 'product_sheet_variants_invalid');
  if (typeof raw !== 'object' || Array.isArray(raw)) throw invalid();
  const keys = Object.keys(raw);
  if (!keys.length || keys.length > 2 || keys.some(k => !AXES.includes(k) || typeof raw[k] !== 'string' || !text(raw[k]) || text(raw[k]).length > 40) || (keys.length === 2 && !keys.includes('Taille'))) throw invalid();
  return Object.fromEntries(AXES.filter(k => keys.includes(k)).map(k => [k, text(raw[k])]));
}

const supplied = v => v != null && String(v).trim() !== '';
function readVariants(body, draftOnly = false) {
  let rows = body.variants;
  if (typeof rows === 'string') { try { rows = JSON.parse(rows || '[]'); } catch { throw fail(422, 'Variantes illisibles.', 'product_sheet_variants_invalid'); } }
  if (draftOnly && Array.isArray(rows) && rows.some(v => supplied(v?.quantity) || supplied(v?.price))) throw fail(422, 'Pour un brouillon sans achat, laissez prix et quantités vides.', 'product_sheet_draft_purchase_fields');
  rows = (Array.isArray(rows) ? rows : []).map(v => { const options = readOptions(v?.options); return { label: options ? comboLabel(options) : text(v?.label), options, quantity: v?.quantity == null || v.quantity === '' ? (draftOnly ? null : NaN) : Number(v.quantity), price: v?.price == null || v.price === '' ? null : Number(v.price), reference: text(v?.reference) }; }).filter(v => v.label);
  const axes = v => Object.keys(v.options || {}).join('|');
  if (rows.some(v => axes(v) !== axes(rows[0]))) throw fail(422, 'Chaque variante doit avoir les mêmes choix.', 'product_sheet_variants_invalid');
  if (rows.length && !rows[0].options) { const axis = axisOf(rows.map(v => v.label)); rows = rows.map(v => ({ ...v, options: { [axis]: v.label } })); }
  if (rows.length > VARIANTS_MAX) throw fail(422, `${VARIANTS_MAX} variantes au plus.`, 'product_sheet_variants_invalid');
  if (new Set(rows.filter(v=>v.reference).map(v=>v.reference.toLocaleLowerCase('fr'))).size !== rows.filter(v=>v.reference).length) throw fail(422,'Deux références fournisseur identiques.','product_sheet_variants_duplicate');
  if (new Set(rows.map(v => v.label.toLocaleLowerCase('fr'))).size !== rows.length) throw fail(422, 'Deux variantes portent le même nom.', 'product_sheet_variants_duplicate');
  if (rows.some(v => (!draftOnly && (!Number.isInteger(v.quantity) || v.quantity < 0)) || (v.price !== null && (!Number.isFinite(v.price) || v.price <= 0)) || v.reference.length > 120)) throw fail(422, 'Indiquez le nombre de pièces de chaque variante.', 'product_sheet_variants_invalid');
  return rows;
}

/** @param {{photos:string[], proofs:{url,sha256,file_id,name}[]}} files adresses produites par le serveur, jamais par le navigateur */
async function create(actor, body = {}, { photos = [], proofs = [] } = {}) {
  const local = isLocal(actor);
  let videoUrl=null;
  if (body.video_url) { try { const u=new URL(String(body.video_url)); if(u.protocol!=='https:'||u.username||u.password)throw Error(); videoUrl=u.toString(); } catch { throw fail(422,'Adresse vidéo HTTPS invalide','product_sheet_video_invalid'); } }
  if (body.draft_only !== undefined && ![true, false, 'true', 'false'].includes(body.draft_only)) throw fail(422, 'Mode de création invalide.', 'product_sheet_mode_invalid');
  const draftOnly = body.draft_only === true || body.draft_only === 'true';
  if (draftOnly && (supplied(body.price) || supplied(body.quantity) || supplied(body.proof) || proofs.length)) throw fail(422, 'Pour un brouillon sans achat, laissez prix, quantités et justificatifs vides.', 'product_sheet_draft_purchase_fields');
  const name = text(body.name), proof = text(body.proof), price = draftOnly ? null : Number(body.price), variants = readVariants(body, draftOnly);
  const quantity = draftOnly ? null : variants.length ? variants.reduce((sum, v) => sum + v.quantity, 0) : body.quantity == null || body.quantity === '' ? NaN : Number(body.quantity);
  const missing = [[photos.length, 'une photo'], [name.length >= 2 && name.length <= sheet.NAME_MAX, 'un nom court'], [body.category && body.subcategory, 'le rayon'],
    [draftOnly || (Number.isFinite(price) && price > 0), 'le prix d’achat'], [draftOnly || (Number.isInteger(quantity) && quantity >= 0), 'le nombre de pièces'], [draftOnly || (proof && proof.length <= 200) || proofs.length, 'la facture ou le reçu'],
    [body.supplier_id || text(body.supplier_name), 'le fournisseur']].filter(([ok]) => !ok).map(([, label]) => label);
  if (missing.length) throw fail(422, `Il manque : ${missing.join(', ')}.`, 'product_sheet_incomplete');
  const { supplierId, marketId, currency, shelf } = await db.withTransaction(async client => {
    const { rows: [row] } = await client.query('SELECT label FROM boutique_subcategories WHERE category_key = $1 AND key = $2 AND is_active = TRUE', [body.category, body.subcategory]);
    if (!row) throw fail(422, 'Rayon inconnu : choisissez-le dans la liste.', 'product_sheet_shelf_invalid');
    // Nouveau vendeur : créé dans le registre unique, sans quitter la fiche. Un homonyme est refusé par le registre.
    const fields = { name: text(body.supplier_name), platform: 'local', ...(text(body.supplier_phone) ? { contact_phone: text(body.supplier_phone) } : {}) };
    if (!local) {
      const wanted = text(body.currency).toUpperCase();
      if (!CENTRAL_CURRENCIES.includes(wanted)) throw fail(422, 'Choisissez la monnaie d’achat.', 'product_sheet_currency_invalid');
      const id = body.supplier_id || (await registry.createSupplier(fields, { id: actor.actorUserId }, { q: { withTransaction: work => work(client) } })).supplier_id;
      return { supplierId: id, marketId: null, currency: wanted, shelf: row.label };
    }
    const id = body.supplier_id || (await suppliers.create(client, actor, fields)).supplier_id;
    const market = await suppliers.requireProposer(client, actor, id);
    const { rows: [money] } = await client.query('SELECT currency FROM markets WHERE id = $1', [market]);
    return { supplierId: id, marketId: market, currency: money.currency, shelf: row.label };
  });
  const facts = sheet.factsFrom(name, await sheet.loadRules(db));
  const description = String(body.description || '').trim() || sheet.simpleDescription(name, facts, shelf);
  const dimensions = {};
  for (const k of ['l_cm','w_cm','h_cm']) if (body[k] != null && body[k] !== '') {
    const n=Number(body[k]); if (!Number.isFinite(n)||n<=0) throw fail(422,'Dimension invalide','product_sheet_dimensions_invalid'); dimensions[k]=n;
  }
  let photoVariants=[];
  if (body.photo_variants) { try { photoVariants=JSON.parse(body.photo_variants); } catch { throw fail(422,'Photos de variantes invalides','product_sheet_photo_variants_invalid'); } }
  if (!Array.isArray(photoVariants)||photoVariants.length>photos.length||photoVariants.some(v=>v&&!variants.some(x=>Object.values(x.options)[0]===v))) throw fail(422,'Photos de variantes invalides','product_sheet_photo_variants_invalid');
  // Champs techniques : référence, codes, langue et description ne sont jamais demandés. Le poids inconnu reste inconnu.
  const created = await require('./sourcing-workspace').createSupplierProduct(supplierId, {
    name, category: body.category, subcategory: body.subcategory, price, currency, stock: quantity, units: variants, weight_g: body.weight_g, dimensions, photoVariants,
    reference: text(body.reference) || `${local ? String(actor.marketCode).toUpperCase() : 'DIR'}-${randomBytes(5).toString('hex').toUpperCase()}`, description,
  }, photos, { id: actor.actorUserId }, { marketId, prefilled: true, draftOnly });
  const proofRef = proof || `${proofs.length} justificatif${proofs.length > 1 ? 's' : ''} joint${proofs.length > 1 ? 's' : ''}`;
  if (!draftOnly) await candidateActions.recordCommercialProofs(created.candidate_ref, { reference: proof || null, files: proofs }, actor.actorUserId);
  if (created.status === 'TO_APPROVE' && videoUrl) await db.withTransaction(async client=>{
    const {rows:[p]}=await client.query('SELECT id FROM products WHERE product_ref=$1',[created.product_ref]);
    await require('./catalog-supplier-video').promoteVideo(client,p.id,{url:videoUrl,poster_url:photos[0],supplier_media_id:created.product_ref});
  });
  if (draftOnly) return { ...created, supplier_id: supplierId, draft_only: true };
  if (created.status !== 'TO_APPROVE' || !local) return { ...created, supplier_id: supplierId };
  await db.withTransaction(async client => {
    const { rows } = await client.query(
      `SELECT o.id, k.variant_combo FROM supplier_local_offers o JOIN products p ON p.id = o.product_id JOIN product_skus k ON k.id = o.sku_id
        WHERE p.product_ref = $1 AND o.market_id = $2 AND o.supplier_id = $3`, [created.product_ref, marketId, supplierId]);
    for (const offer of rows) {
      const variant = variants.find(v => sameCombo(v.options, offer.variant_combo));
      const announced = variants.length ? variant?.quantity ?? 0 : quantity;
      await suppliers.confirm(client, actor, offer.id, { unit_price: variant?.price ?? price, currency, quantity_available: announced, proof_ref: proofRef });
      // Prix, quantité et preuve viennent du responsable lui-même : ses deux gestes habituels en un seul, chacun tracé.
      await suppliers.approve(client, actor, offer.id);
    }
  });
  return created;
}

/** Scope + row locks: only the original local draft, with the original supplier and its untouched offers. */
async function loadLocalDraftPurchase(client,actor,ref,lock=false) {
  const auth=await suppliers.authorize(client,actor);
  const {rows}=await client.query(`SELECT sc.*,p.id AS product_id,p.product_ref,m.currency AS market_currency
    FROM products p JOIN sourcing_candidates sc ON sc.product_id=p.id AND sc.state='imported_to_catalog'
    JOIN suppliers s ON s.id=sc.supplier_id AND s.is_active=TRUE AND s.deleted_at IS NULL
    JOIN markets m ON m.id=s.owner_market_id AND m.is_active=TRUE
    WHERE p.product_ref=$1 AND p.lifecycle_status='candidate' AND p.is_active=FALSE
      AND s.owner_scope='market' AND s.owner_market_id=$2 AND sc.raw_payload->>'draft_only'='true'
      AND sc.purchase_price IS NULL AND UPPER(COALESCE(sc.scan_result->>'sourcing_decision',''))<>'EXCLUDED'
    ${lock?'FOR UPDATE OF p,sc,s':''}`,[String(ref||'').trim(),auth.market_id]);
  if(rows.length!==1)throw fail(404,'Brouillon d’achat local introuvable ou déjà complété.','local_draft_purchase_not_found');
  const candidate=rows[0];await require('./catalog-market-exposure-service').assertMarketProduct(client,candidate.product_id,auth.market_id);
  const {rows:offers}=await client.query(`SELECT o.id,o.sku_id,o.status,k.supplier_sku,k.supplier_unit_ref,k.variant_combo
    FROM supplier_local_offers o JOIN product_skus k ON k.id=o.sku_id AND k.product_id=o.product_id AND k.is_active=TRUE
    WHERE o.product_id=$1 AND o.market_id=$2 AND o.supplier_id=$3 ORDER BY o.id ${lock?'FOR UPDATE OF o,k':''}`,[candidate.product_id,auth.market_id,candidate.supplier_id]);
  const units=candidate.normalized_source_contract?.sellable_units;
  if(!Array.isArray(units)||!units.length||offers.length!==units.length||new Set(offers.map(o=>o.supplier_sku)).size!==offers.length||offers.some(o=>o.status!=='TO_CONFIRM'||units.filter(u=>u.supplier_sku===o.supplier_sku&&u.supplier_unit_ref===o.supplier_unit_ref&&u.is_active!==false&&u.purchase_price==null&&u.stock_available==null&&u.supplier_order_identity?.payload?.supplier_id===candidate.supplier_id).length!==1))
    throw fail(409,'Les offres ou les variantes du brouillon ont changé.','local_draft_purchase_drift');
  return {candidate,offers};
}
async function readDraftPurchase(actor,ref){return inClient(async client=>{const {candidate,offers}=await loadLocalDraftPurchase(client,actor,ref);return {currency:candidate.market_currency,offers:offers.map(o=>({id:o.id,label:comboLabel(o.variant_combo)||'Modèle unique'}))};});}
async function completeDraftPurchase(actor,ref,body={}){
  const price=Number(body.price),proof=text(body.proof),lines=body.offers;
  if(!Number.isFinite(price)||price<=0||price>1e10||!proof||proof.length>200||!Array.isArray(lines)||!lines.length||lines.length>VARIANTS_MAX||new Set(lines.map(x=>x?.id)).size!==lines.length)throw fail(422,'Indiquez le prix, le justificatif et chaque variante.','local_draft_purchase_invalid');
  return db.withTransaction(async client=>{
    const {candidate,offers}=await loadLocalDraftPurchase(client,actor,ref,true);
    if(lines.length!==offers.length||lines.some(x=>!offers.some(o=>o.id===x.id)))throw fail(409,'Rechargez les variantes du brouillon.','local_draft_purchase_drift');
    const plans=offers.map(o=>{const x=lines.find(l=>l.id===o.id),quantity=Number(x.quantity),value=x.price==null||x.price===''?price:Number(x.price);if(!supplied(x.quantity)||!Number.isSafeInteger(quantity)||quantity<0||quantity>2147483647||!Number.isFinite(value)||value<=0||value>1e10)throw fail(422,'Prix ou quantité invalide pour une variante.','local_draft_purchase_invalid');return {o,quantity,value};});
    const realCurrency=candidate.market_currency, currency=realCurrency==='XAF'?'EUR':realCurrency;
    if(!CENTRAL_CURRENCIES.includes(currency))throw fail(422,'Devise non supportée.','product_sheet_currency_invalid');
    const normalize=async value=>realCurrency==='XAF'?Number((await require('./fx-authority').convert({amount:value,from:'XAF',to:'EUR'})).amount):value;
    const converted=await normalize(price),unitPrices=Object.fromEntries(await Promise.all(plans.map(async p=>[p.o.supplier_sku,await normalize(p.value)])));
    if(!(converted>0)||!Number.isFinite(converted)||Object.values(unitPrices).some(v=>!(v>0)||!Number.isFinite(v)))throw fail(409,'Conversion de coût indisponible.','draft_purchase_cost_unavailable');
    for(const p of plans){await suppliers.confirm(client,actor,p.o.id,{unit_price:p.value,currency:realCurrency,quantity_available:p.quantity,proof_ref:proof});await suppliers.approve(client,actor,p.o.id);}
    await candidateActions.completeLocalDraftPurchase(client,candidate,{price:converted,currency,unitPrices,proof},actor.actorUserId);
    return {product_ref:candidate.product_ref,offers_approved:plans.length,stock_changed:false,publication_changed:false};
  });
}

/** Liste et dossier partagent le même périmètre central ; aucun élargissement de droit. */
function assertHubDraftActor(actor){
  if(!actor?.actorUserId||actor.marketCode||!['admin','agent_hub'].includes(actor.actorRole))throw fail(403,'Réservé au Hub habilité ou à la Direction.','hub_draft_scope');
}
const HUB_DRAFT_SCOPE=`FROM products p
    JOIN sourcing_candidates sc ON sc.product_id=p.id AND sc.state='imported_to_catalog'
    JOIN suppliers s ON s.id=sc.supplier_id AND s.is_active=TRUE AND s.deleted_at IS NULL
    WHERE p.lifecycle_status='candidate' AND p.is_active=FALSE AND p.inventory_model='LEGACY_VARIANTS' AND p.stock=0
      AND s.owner_scope IS DISTINCT FROM 'market' AND s.platform IN ('local','whatsapp') AND s.system_key IS NULL
      AND sc.raw_payload->>'draft_only'='true' AND sc.purchase_price IS NULL AND UPPER(COALESCE(sc.scan_result->>'sourcing_decision',''))<>'EXCLUDED'`;
async function listHubDraftPurchases(actor){
  assertHubDraftActor(actor);
  return inClient(async client=>{
    const {rows}=await client.query(`SELECT p.product_ref,p.name,MIN(s.name) AS supplier ${HUB_DRAFT_SCOPE}
      GROUP BY p.product_ref,p.name HAVING COUNT(*)=1 ORDER BY p.name,p.product_ref`);
    return {items:rows};
  });
}
async function loadHubDraftPurchase(client,actor,ref,lock=false){
  assertHubDraftActor(actor);
  const {rows}=await client.query(`SELECT sc.*,p.id AS product_id,p.product_ref,s.platform AS supplier_platform ${HUB_DRAFT_SCOPE}
    AND p.product_ref=$1 ${lock?'FOR UPDATE OF p,sc,s':''}`,[String(ref||'').trim()]);
  if(rows.length!==1)throw fail(404,'Brouillon Hub introuvable ou déjà complété.','hub_draft_purchase_not_found');
  const candidate=rows[0];const {rows:skus}=await client.query(`SELECT id,supplier_sku,supplier_unit_ref,variant_combo,source,stock,is_active FROM product_skus WHERE product_id=$1 ORDER BY id ${lock?'FOR UPDATE':''}`,[candidate.product_id]);
  const units=candidate.normalized_source_contract?.sellable_units;
  if(!Array.isArray(units)||!units.length||skus.length!==units.length||new Set(skus.map(k=>k.supplier_sku)).size!==skus.length||skus.some(k=>k.source!=='SUPPLIER'||!k.is_active||Number(k.stock)!==0||units.filter(u=>u.supplier_sku===k.supplier_sku&&u.supplier_unit_ref===k.supplier_unit_ref&&u.is_active!==false&&u.purchase_price==null&&u.stock_available==null&&u.supplier_order_identity?.provider===candidate.supplier_platform&&u.supplier_order_identity?.payload?.supplier_id===candidate.supplier_id).length!==1))throw fail(409,'Variantes ou identités modifiées.','hub_draft_purchase_drift');
  return {candidate,skus};
}
async function readHubDraftPurchase(actor,ref){return inClient(async client=>{const {candidate,skus}=await loadHubDraftPurchase(client,actor,ref);return {currencies:CENTRAL_CURRENCIES,currency:candidate.currency,offers:skus.map(k=>({id:k.id,label:comboLabel(k.variant_combo)||'Modèle unique'}))};});}
async function completeHubDraftPurchase(actor,ref,body={}){
  const price=Number(body.price),currency=text(body.currency).toUpperCase(),proof=text(body.proof),lines=body.offers;
  if(!CENTRAL_CURRENCIES.includes(currency)||!Number.isFinite(price)||price<=0||price>1e7||!proof||proof.length>200||!Array.isArray(lines)||!lines.length||lines.length>VARIANTS_MAX||new Set(lines.map(x=>x?.id)).size!==lines.length)throw fail(422,'Indiquez le prix, la devise, le justificatif et chaque variante.','hub_draft_purchase_invalid');
  return db.withTransaction(async client=>{
    const {candidate,skus}=await loadHubDraftPurchase(client,actor,ref,true);
    if(lines.length!==skus.length||lines.some(x=>!skus.some(k=>k.id===x.id)))throw fail(409,'Rechargez les variantes du brouillon.','hub_draft_purchase_drift');
    const plans=skus.map(k=>{const x=lines.find(l=>l.id===k.id),quantity=Number(x.quantity),value=x.price==null||x.price===''?price:Number(x.price);if(!supplied(x.quantity)||!Number.isSafeInteger(quantity)||quantity<0||quantity>2147483647||!Number.isFinite(value)||value<=0||value>1e7)throw fail(422,'Prix ou disponibilité invalide pour une variante.','hub_draft_purchase_invalid');return {k,quantity,value};});
    if(plans.reduce((sum,p)=>sum+p.quantity,0)>2147483647)throw fail(422,'Disponibilité totale trop élevée.','hub_draft_purchase_invalid');
    return candidateActions.completeHubDraftPurchase(client,candidate,{price,currency,proof,unitPrices:Object.fromEntries(plans.map(p=>[p.k.supplier_sku,p.value])),unitQuantities:Object.fromEntries(plans.map(p=>[p.k.supplier_sku,p.quantity]))},actor.actorUserId);
  });
}

/** Offre locale du produit dans ce marché : quantité annoncée par le vendeur d'un côté, pièces comptées de l'autre. */
async function read(actor, productId) {
  return inClient(async client => {
    const authz = await suppliers.authorize(client, actor);
    await require('./catalog-market-exposure-service').assertMarketProduct(client, productId, authz.market_id);
    const { rows: offers } = await client.query(
      `SELECT o.id, o.sku_id, o.status, o.quantity_available, o.proof_ref, o.unit_price::float8 AS unit_price, o.currency, s.name AS supplier, k.sku, k.variant_combo
         FROM supplier_local_offers o JOIN suppliers s ON s.id = o.supplier_id AND s.is_active = TRUE AND s.deleted_at IS NULL JOIN product_skus k ON k.id = o.sku_id
        WHERE o.market_id = $1 AND o.product_id = $2::uuid AND o.status <> 'TO_CONFIRM' AND k.is_active=TRUE ORDER BY k.created_at, k.id`, [authz.market_id, productId]);
    const { rows: relais } = await client.query('SELECT id, name FROM relais WHERE market_id = $1 AND is_active = TRUE ORDER BY name', [authz.market_id]);
    const { rows: [stock] } = await client.query('SELECT qty_physical, commercial_exposure FROM local_stock WHERE market_id = $1 AND product_id = $2::uuid LIMIT 1', [authz.market_id, productId]);
    return { offers: offers.map(({ variant_combo: combo, ...o }) => ({ ...o, label: comboLabel(combo) || null })), relais,
      stock: stock ? { quantity: Number(stock.qty_physical), exposed: stock.commercial_exposure === 'ENABLED' } : null };
  });
}

/** Pièces comptées au relais : même registre de réception que « Stock local », une ligne tracée par variante et par clé. */
async function receive(actor, productId, body = {}, key) {
  if (!key) throw fail(400, 'Clé de réception requise.', 'LOCAL_STOCK_IDEMPOTENCY_KEY_REQUIRED');
  const { offers } = await read(actor, productId);
  const pieces = (Array.isArray(body.pieces) ? body.pieces : []).filter(p => Number(p?.quantity) > 0);
  if (!pieces.length) throw fail(422, 'Indiquez le nombre de pièces comptées.', 'product_sheet_pieces_required');
  if (!body.relais_id) throw fail(422, 'Choisissez le relais.', 'product_sheet_relay_required');
  const lines = pieces.map(p => ({ offer: offers.find(o => o.id === p.offer_id), quantity: Number(p.quantity) }));
  if (lines.some(l => !l.offer || !Number.isInteger(l.quantity))) throw fail(422, 'Pièces invalides : rechargez la fiche.', 'product_sheet_pieces_invalid');
  await db.withTransaction(async client => { for (const { offer } of lines) await suppliers.approve(client, actor, offer.id); });
  return inClient(async client => {
    const receipts = [];
    for (const { offer, quantity } of lines) {
      const receipt = await localStock.declareReceipt(client, { ...actor, productId, skuId: offer.sku_id, relaisId: body.relais_id, qtyReceived: quantity,
        proofRef: offer.proof_ref, localOfferId: offer.id, idempotencyKey: `${key}:${offer.id}`,
        note: quantity === offer.quantity_available ? null : `Annoncé ${offer.quantity_available}, compté ${quantity}` });
      receipts.push({ sku: offer.sku, announced: offer.quantity_available, counted: quantity, replayed: receipt.replayed });
    }
    const stock = await localStock.setExposure(client, { ...actor, productId, exposure: 'ENABLED' });
    return { product_id: productId, quantity: Number(stock.qty_physical), exposed: true, receipts };
  });
}

module.exports = { CENTRAL_CURRENCIES, readForm, suggest, create, read, receive, readDraftPurchase, completeDraftPurchase, listHubDraftPurchases, readHubDraftPurchase, completeHubDraftPurchase };
