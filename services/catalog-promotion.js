/**
 * @komerce-arch
 * @role          catalog-promotion-orchestrator
 * @domain        catalog
 * @layer         service
 * @criticality   high
 * @inputs        product_id, normalized_source_contract (V2 validé)
 * @outputs       catalog_media_rows, product_variants_rows, product_skus_rows, product_sku_media_rows, product_content_profile_row, product_content_sections_rows, product_attributes_rows
 * @depends       services/catalog-promotion/axes.js, services/catalog-promotion/sku.js, services/catalog-promotion/sku-media.js, services/catalog-promotion/content.js, services/suppliers/normalized-product.js
 * @used-by       routes/sourcing-scanner.js (POST /candidates/:id/import-product)
 * @db-read       product_skus, products
 * @db-write      products, catalog_media, product_attributes, product_content_profile, product_content_sections, product_sku_media, product_skus, product_variants
 * @db-txn        caller_owned
 * @doctrine      PDC-8 (tous lots), DOCTRINE_INGESTION_CATALOGUE.md, docs/doctrine/DOCTRINE_CATALOGUE.md §5, docs/doctrine/DOCTRINE_SUPPLIER_ORDER_IDENTITY.md
 * @impact-areas  catalog,purchasing
 * @version       2026-09 — persistance Supplier Order Identity
 */

/**
 * KOMERCE — PDC-8 Lot 6 : orchestration transactionnelle de la promotion
 * ═══════════════════════════════════════════════════════════════════════
 *
 * Assemble les 3 fonctions pures déjà livrées (Lots 3/4/5) et l'upsert
 * média (Lot 2, schéma seul jusqu'ici) en une seule opération atomique.
 *
 * PROPRIÉTÉ DE TRANSACTION : ce module NE FAIT JAMAIS BEGIN/COMMIT/ROLLBACK.
 * Il reçoit un `client` déjà engagé dans une transaction ouverte par
 * l'appelant (routes/sourcing-scanner.js). C'est l'appelant qui décide du
 * commit final (après mise à jour du candidat) et du rollback en cas
 * d'erreur, à n'importe quelle étape.
 *
 * IDEMPOTENCE : chaque écriture s'appuie sur une contrainte UNIQUE réelle
 * (ux_catalog_media_source_identity, product_variants_unique_value,
 * ux_product_skus_supplier_identity, ux_product_sku_media_pair) — une
 * re-promotion du même produit ne duplique jamais une ligne.
 *
 * V1 LEGACY : normalized_source_contract absent/null → aucune promotion,
 * pas une erreur (produit legacy, cf. PDC-8 §PÉRIMÈTRE).
 */

'use strict';

const { mapOptionAxesToDescriptiveRows } = require('./catalog-promotion/axes');
const { planSkuReconciliation } = require('./catalog-promotion/sku');
const { promoteVideo } = require('./catalog-supplier-video');
const { resolveSkuMediaLinks } = require('./catalog-promotion/sku-media');
const {
  mapContentToProfileRow,
  mapContentToSectionRows,
  mapContentToAttributeRows,
} = require('./catalog-promotion/content');
const { _validateRichStructureV2: validateRichStructureV2 } = require('./suppliers/normalized-product');

/**
 * Validation pré-promotion. Ne réutilise PAS validateNormalizedProduct (le
 * schéma V2 exige raw_payload, intentionnellement absent du snapshot
 * normalized_source_contract). Réutilise le validateur de structure riche
 * (axes/media/sellable_units) et ajoute les vérifications propres à la
 * promotion (PDC-8 §PROMOTION) :
 *   - schema_version doit être exactement '2' (une promotion V1 n'existe
 *     pas : l'appelant ne doit même pas invoquer promoteCatalog pour du V1) ;
 *   - sellable_units fourni explicitement vide = intention SKU sans rien
 *     d'exploitable → rejeté ; absent/null = produit V1 sans SKU, valide ;
 *   - purchase_price, quand présent, doit être un nombre strictement positif
 *     (les contraintes de type ont déjà été vérifiées à l'ingestion, mais la
 *     promotion revalide explicitement par prudence contre un snapshot
 *     corrompu ou modifié hors pipeline) ;
 *   - stock_available, quand présent, doit être un entier >= 0.
 *
 * @param {object} contract normalized_source_contract snapshot
 * @throws {Error} status 422 si invalide, message listant toutes les erreurs
 */
function validateForPromotion(contract) {
  const errors = [];

  if (String(contract.schema_version) !== '2') {
    errors.push(`schema_version doit être "2" pour la promotion (reçu: ${JSON.stringify(contract.schema_version)})`);
  }

  errors.push(...validateRichStructureV2(contract));

  if (Array.isArray(contract.sellable_units) && contract.sellable_units.length === 0) {
    errors.push('sellable_units fourni vide — aucune sellable_unit exploitable');
  }

  for (let i = 0; i < (contract.sellable_units || []).length; i++) {
    const unit = contract.sellable_units[i];
    if (unit.purchase_price !== undefined && unit.purchase_price !== null) {
      if (typeof unit.purchase_price !== 'number' || !(unit.purchase_price > 0)) {
        errors.push(`sellable_units[${i}].purchase_price doit être un nombre positif`);
      }
    }
    if (unit.stock_available !== undefined && unit.stock_available !== null) {
      if (typeof unit.stock_available !== 'number' || !Number.isInteger(unit.stock_available) || unit.stock_available < 0) {
        errors.push(`sellable_units[${i}].stock_available doit être un entier >= 0`);
      }
    }
  }

  // Fiche produit enrichie : projection à blanc (aucune écriture) pour faire échouer tôt une
  // incohérence de contenu (section_key dupliqué/réservé, type de section invalide, attribut
  // dupliqué) — même invariant "valider avant d'écrire" que le reste de cette fonction.
  try { mapContentToProfileRow(contract); } catch (e) { errors.push(e.message); }
  try { mapContentToSectionRows(contract); } catch (e) { errors.push(e.message); }
  try { mapContentToAttributeRows(contract); } catch (e) { errors.push(e.message); }

  if (errors.length > 0) {
    const e = new Error(`normalized_source_contract invalide pour promotion : ${errors.join(' ; ')}`);
    e.status = 422;
    throw e;
  }
}

/**
 * Upsert idempotent de contract.media[] vers catalog_media.
 *
 * Identité stable : (product_id, source_media_id) quand connu — une
 * re-promotion met à jour LA MÊME ligne. Un média sans source_media_id
 * (source pauvre) est simplement inséré à chaque appel : aucune contrainte
 * d'unicité ne s'applique (index partiel), duplication honnête documentée
 * en migration 106, pas un bug de ce module.
 *
 * @returns {Promise<Map<string, string>>} source_media_id -> media_id (les
 *   médias sans source_media_id ne peuvent pas être référencés par
 *   media_refs et n'apparaissent donc pas dans cette map).
 */
async function promoteMedia(client, productId, media) {
  const mediaBySourceId = new Map();

  for (const m of media || []) {
    const { rows } = await client.query(
      `INSERT INTO catalog_media (product_id, source_media_id, url, role, alt, option_values, display_order)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (product_id, source_media_id) WHERE source_media_id IS NOT NULL
       DO UPDATE SET
         url = EXCLUDED.url,
         role = EXCLUDED.role,
         alt = EXCLUDED.alt,
         option_values = EXCLUDED.option_values,
         display_order = CASE WHEN catalog_media.display_order = -1 THEN -1 ELSE EXCLUDED.display_order END,
         updated_at = now()
       RETURNING id, source_media_id`,
      [
        productId,
        m.supplier_media_id || null,
        m.url,
        m.role || 'PRODUCT',
        m.alt || null,
        m.option_values ? JSON.stringify(m.option_values) : null,
        m.display_order ?? null,
      ]
    );
    const row = rows[0];
    if (row.source_media_id) {
      mediaBySourceId.set(row.source_media_id, row.id);
    }
  }

  return mediaBySourceId;
}

/**
 * Upsert idempotent des lignes descriptives d'axes (Lot 3) vers
 * product_variants. S'appuie sur la contrainte UNIQUE réelle
 * (product_id, variant_type, variant_value) pour l'idempotence
 * inter-appels (re-promotion) — mapOptionAxesToDescriptiveRows ne
 * dédoublonne qu'au sein d'un même appel.
 */
async function promoteAxes(client, productId, optionAxes) {
  const rows = mapOptionAxesToDescriptiveRows(optionAxes);

  for (const row of rows) {
    await client.query(
      `INSERT INTO product_variants (product_id, variant_type, variant_value, display_name, display_order)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (product_id, variant_type, variant_value)
       DO UPDATE SET display_name = EXCLUDED.display_name`,
      [productId, row.variant_type, row.variant_value, row.display_name, row.display_order]
    );
  }

  return rows;
}

function hasIncomingSupplierOrderIdentity(sellableUnits) {
  return (sellableUnits || []).some((unit) => (
    (unit?.supplier_unit_ref !== undefined && unit?.supplier_unit_ref !== null)
    || (unit?.supplier_order_identity !== undefined && unit?.supplier_order_identity !== null)
  ));
}

/**
 * Exécute le plan de réconciliation SKU (Lot 4) en DB.
 *
 * Doctrine stock (PDC-8 §STOCK) : quand stockKnown est faux (source ne
 * rapporte pas stock_available pour ce SKU), on n'écrase JAMAIS un stock
 * réel existant par 0 — la colonne reste intouchée pour un update/réactivation.
 * Pour une création, il n'y a pas de valeur existante à préserver : 0 est le
 * seul état sûr (non vendable tant que le stock n'est pas positivement connu).
 *
 * Doctrine prix (PDC-8 §MAPPING V2 → CANONIQUE §SKU) : price_kmf n'est
 * jamais fixé par ce plan, ni en création ni en mise à jour.
 *
 * Supplier Order Identity : supplier_sku reste l'identité de réconciliation.
 * Les colonnes de commande ne sont chargées/écrites que lorsqu'une identité
 * native arrive dans le replay. Un replay historique sans identité ne peut
 * donc jamais effacer une identité déjà persistée.
 *
 * @returns {Promise<Map<string, string>>} supplier_sku -> sku_id (product_skus.id)
 */
async function promoteSkus(client, productId, sellableUnits) {
  const { rows: baseExistingSkus } = await client.query(
    `SELECT id, supplier_sku, source, variant_combo, stock, is_active
       FROM product_skus
      WHERE product_id = $1`,
    [productId]
  );

  let existingSkus = baseExistingSkus;
  const identityAwareReplay = hasIncomingSupplierOrderIdentity(sellableUnits);

  if (identityAwareReplay && existingSkus.length > 0) {
    const { rows: identityRows } = await client.query(
      `SELECT id, supplier_unit_ref, supplier_order_identity
         FROM product_skus
        WHERE product_id = $1`,
      [productId]
    );
    const identityById = new Map(identityRows.map((row) => [row.id, row]));
    existingSkus = existingSkus.map((row) => ({ ...row, ...(identityById.get(row.id) || {}) }));
  }

  const plan = planSkuReconciliation(existingSkus, sellableUnits || []);
  const skuIdBySupplierSku = new Map();

  for (const item of plan.toCreate) {
    let rows;
    if (item.supplier_unit_ref || item.supplier_order_identity) {
      ({ rows } = await client.query(
        `INSERT INTO product_skus (
           product_id, supplier_sku, source, supplier_unit_ref,
           supplier_order_identity, variant_combo, stock, is_active
         )
         VALUES ($1, $2, 'SUPPLIER', $3, $4::jsonb, $5, $6, true)
         RETURNING id, supplier_sku`,
        [
          productId,
          item.supplier_sku,
          item.supplier_unit_ref || null,
          item.supplier_order_identity ? JSON.stringify(item.supplier_order_identity) : null,
          item.variant_combo ? JSON.stringify(item.variant_combo) : null,
          item.stock,
        ]
      ));
    } else {
      ({ rows } = await client.query(
        `INSERT INTO product_skus (product_id, supplier_sku, source, variant_combo, stock, is_active)
         VALUES ($1, $2, 'SUPPLIER', $3, $4, true)
         RETURNING id, supplier_sku`,
        [productId, item.supplier_sku, item.variant_combo ? JSON.stringify(item.variant_combo) : null, item.stock]
      ));
    }
    skuIdBySupplierSku.set(rows[0].supplier_sku, rows[0].id);
  }

  for (const item of plan.toUpdate) {
    if (item.supplier_unit_ref || item.supplier_order_identity) {
      await client.query(
        `UPDATE product_skus
            SET supplier_unit_ref = $1,
                supplier_order_identity = $2::jsonb,
                variant_combo = $3,
                stock = CASE WHEN $4::boolean THEN $5 ELSE stock END,
                updated_at = now()
          WHERE id = $6`,
        [
          item.supplier_unit_ref || null,
          item.supplier_order_identity ? JSON.stringify(item.supplier_order_identity) : null,
          item.variant_combo ? JSON.stringify(item.variant_combo) : null,
          item.stockKnown,
          item.stock,
          item.id,
        ]
      );
    } else {
      await client.query(
        `UPDATE product_skus
            SET variant_combo = $1,
                stock = CASE WHEN $2::boolean THEN $3 ELSE stock END,
                updated_at = now()
          WHERE id = $4`,
        [item.variant_combo ? JSON.stringify(item.variant_combo) : null, item.stockKnown, item.stock, item.id]
      );
    }
    skuIdBySupplierSku.set(item.supplier_sku, item.id);
  }

  for (const item of plan.toReactivate) {
    if (item.supplier_unit_ref || item.supplier_order_identity) {
      await client.query(
        `UPDATE product_skus
            SET is_active = true,
                supplier_unit_ref = $1,
                supplier_order_identity = $2::jsonb,
                variant_combo = $3,
                stock = CASE WHEN $4::boolean THEN $5 ELSE stock END,
                updated_at = now()
          WHERE id = $6`,
        [
          item.supplier_unit_ref || null,
          item.supplier_order_identity ? JSON.stringify(item.supplier_order_identity) : null,
          item.variant_combo ? JSON.stringify(item.variant_combo) : null,
          item.stockKnown,
          item.stock,
          item.id,
        ]
      );
    } else {
      await client.query(
        `UPDATE product_skus
            SET is_active = true,
                variant_combo = $1,
                stock = CASE WHEN $2::boolean THEN $3 ELSE stock END,
                updated_at = now()
          WHERE id = $4`,
        [item.variant_combo ? JSON.stringify(item.variant_combo) : null, item.stockKnown, item.stock, item.id]
      );
    }
    skuIdBySupplierSku.set(item.supplier_sku, item.id);
  }

  for (const item of plan.toDeactivate) {
    await client.query(
      `UPDATE product_skus SET is_active = false, updated_at = now() WHERE id = $1`,
      [item.id]
    );
  }

  return skuIdBySupplierSku;
}

/**
 * Exécute le plan de couture SKU ↔ Media (Lot 5) en DB. Idempotent via la
 * contrainte UNIQUE (sku_id, media_id) — ON CONFLICT DO NOTHING.
 */
async function promoteSkuMedia(client, sellableUnits, skuIdBySupplierSku, mediaBySourceId) {
  const sellableUnitsResolved = (sellableUnits || [])
    .filter((u) => skuIdBySupplierSku.has(u.supplier_sku))
    .map((u) => ({ sku_id: skuIdBySupplierSku.get(u.supplier_sku), media_refs: u.media_refs }));

  const links = resolveSkuMediaLinks(sellableUnitsResolved, mediaBySourceId);

  for (const link of links) {
    await client.query(
      `INSERT INTO product_sku_media (sku_id, media_id)
       VALUES ($1, $2)
       ON CONFLICT (sku_id, media_id) DO NOTHING`,
      [link.sku_id, link.media_id]
    );
  }

  return links;
}

/**
 * Upsert idempotent du profil éditorial 1:1 (Lot Content — fiche produit enrichie).
 *
 * OVERRIDE MANUEL (DOCTRINE_CATALOGUE.md §5, "le pipeline est la source, jamais la fiche") : la
 * clause `WHERE product_content_profile.source <> 'MANUAL'` fait qu'une ligne déjà retouchée à la
 * main (source='MANUAL') n'est JAMAIS écrasée par une re-promotion fournisseur — ON CONFLICT DO
 * UPDATE ne s'applique tout simplement pas, sans logique de lecture préalable en JS.
 *
 * @returns {Promise<boolean>} true si la ligne a été (créée ou) mise à jour, false si un override
 *   manuel existant a été préservé (aucune écriture appliquée).
 */
async function promoteContentProfile(client, productId, profileRow) {
  const { rows } = await client.query(
    `INSERT INTO product_content_profile (product_id, brand, short_description, source, enrichment_version, reviewed)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (product_id) DO UPDATE SET
       brand = EXCLUDED.brand,
       short_description = EXCLUDED.short_description,
       source = EXCLUDED.source,
       enrichment_version = EXCLUDED.enrichment_version,
       reviewed = EXCLUDED.reviewed,
       updated_at = now()
     WHERE product_content_profile.source <> 'MANUAL'
     RETURNING id`,
    [productId, profileRow.brand, profileRow.short_description, profileRow.source, profileRow.enrichment_version, profileRow.reviewed]
  );
  return rows.length > 0;
}

/**
 * Upsert idempotent des sections éditoriales + materials/care/warilings (section_key réservés)
 * vers product_content_sections. Même principe de préservation d'override manuel que le profil
 * (clause WHERE source <> 'MANUAL' sur le DO UPDATE).
 *
 * RÉJOUABILITÉ : une section absente de CE replay (et non MANUAL) est désactivée, jamais
 * supprimée — même doctrine que la désactivation SKU (Lot 4). Une section qui réapparaît à un
 * appel suivant est réactivée par le DO UPDATE (is_active = true), sans jamais dupliquer la ligne
 * grâce à la contrainte UNIQUE(product_id, section_key).
 *
 * @returns {Promise<{upserted: number, deactivated: number}>}
 */
async function promoteContentSections(client, productId, sectionRows) {
  for (const row of sectionRows) {
    await client.query(
      `INSERT INTO product_content_sections (product_id, section_key, title, section_type, content_json, display_order, source, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, true)
       ON CONFLICT (product_id, section_key) DO UPDATE SET
         title = EXCLUDED.title,
         section_type = EXCLUDED.section_type,
         content_json = EXCLUDED.content_json,
         display_order = EXCLUDED.display_order,
         source = EXCLUDED.source,
         is_active = true,
         updated_at = now()
       WHERE product_content_sections.source <> 'MANUAL'`,
      [productId, row.section_key, row.title, row.section_type, JSON.stringify(row.content_json), row.display_order, row.source]
    );
  }

  const keptKeys = sectionRows.map((r) => r.section_key);
  const { rowCount } = await client.query(
    `UPDATE product_content_sections
        SET is_active = false, updated_at = now()
      WHERE product_id = $1
        AND is_active = true
        AND source <> 'MANUAL'
        AND NOT (section_key = ANY($2::text[]))`,
    [productId, keptKeys]
  );

  return { upserted: sectionRows.length, deactivated: rowCount };
}

/**
 * Upsert idempotent des attributs (highlights + specifications) vers product_attributes. Même
 * doctrine d'override manuel et de réjouabilité que promoteContentSections ci-dessus, mais
 * l'identité est un triplet (kind, group_key, attribute_key) : la désactivation des lignes
 * disparues du replay s'appuie sur un anti-join via unnest() plutôt qu'une simple colonne.
 *
 * @returns {Promise<{upserted: number, deactivated: number}>}
 */
async function promoteContentAttributes(client, productId, attributeRows) {
  for (const row of attributeRows) {
    await client.query(
      `INSERT INTO product_attributes (product_id, kind, group_key, attribute_key, label, value_text, unit, display_order, source, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, true)
       ON CONFLICT (product_id, kind, group_key, attribute_key) DO UPDATE SET
         label = EXCLUDED.label,
         value_text = EXCLUDED.value_text,
         unit = EXCLUDED.unit,
         display_order = EXCLUDED.display_order,
         source = EXCLUDED.source,
         is_active = true,
         updated_at = now()
       WHERE product_attributes.source <> 'MANUAL'`,
      [productId, row.kind, row.group_key, row.attribute_key, row.label, row.value_text, row.unit, row.display_order, row.source]
    );
  }

  const kinds = attributeRows.map((r) => r.kind);
  const groups = attributeRows.map((r) => r.group_key);
  const keys = attributeRows.map((r) => r.attribute_key);
  const { rowCount } = await client.query(
    `UPDATE product_attributes pa
        SET is_active = false, updated_at = now()
      WHERE pa.product_id = $1
        AND pa.is_active = true
        AND pa.source <> 'MANUAL'
        AND NOT EXISTS (
          SELECT 1 FROM unnest($2::text[], $3::text[], $4::text[]) AS keep(kind, group_key, attribute_key)
           WHERE keep.kind = pa.kind AND keep.group_key = pa.group_key AND keep.attribute_key = pa.attribute_key
        )`,
    [productId, kinds, groups, keys]
  );

  return { upserted: attributeRows.length, deactivated: rowCount };
}

/**
 * Orchestration Lot Content : profil + sections + attributs, dans cet ordre. Toujours appelée
 * pour un contrat V2 (même sans aucun champ éditorial) afin que la provenance ('SUPPLIER' par
 * défaut) reste tracée sur product_content_profile — un produit pauvre reste honnête, jamais
 * absent de la trace de promotion.
 *
 * @param {{source?: string, enrichmentVersion?: string|null, reviewed?: boolean}} [options]
 */
async function promoteContent(client, productId, contract, options = {}) {
  const profileRow = mapContentToProfileRow(contract, options);
  const sectionRows = mapContentToSectionRows(contract, options);
  const attributeRows = mapContentToAttributeRows(contract, options);

  const profileUpdated = await promoteContentProfile(client, productId, profileRow);
  const sections = await promoteContentSections(client, productId, sectionRows);
  const attributes = await promoteContentAttributes(client, productId, attributeRows);

  return {
    profile: profileUpdated ? 'upserted' : 'preserved_manual_override',
    sections,
    attributes,
  };
}

/**
 * Point d'entrée Lot 6. Promeut un normalized_source_contract V2 validé
 * vers le catalogue canonique (catalog_media, product_variants,
 * product_skus, product_sku_media), dans la transaction déjà ouverte par
 * l'appelant sur `client`.
 *
 * @param {import('pg').PoolClient} client client déjà en transaction (BEGIN
 *   exécuté par l'appelant)
 * @param {{ productId: string, normalizedSourceContract: object|null }} params
 * @returns {Promise<{ promoted: boolean, reason?: string, media?: number, variants?: number, skus?: object, skuMediaLinks?: number }>}
 */
async function promoteCatalog(client, { productId, normalizedSourceContract }) {
  if (!productId) {
    const e = new Error('productId requis'); e.status = 422; throw e;
  }

  if (!normalizedSourceContract) {
    // Produit V1 legacy — aucune structure riche à promouvoir. Pas une erreur.
    return { promoted: false, reason: 'v1_legacy' };
  }

  validateForPromotion(normalizedSourceContract);

  const mediaBySourceId = await promoteMedia(client, productId, normalizedSourceContract.media);
  await promoteVideo(client, productId, normalizedSourceContract.video);
  const variantRows = await promoteAxes(client, productId, normalizedSourceContract.option_axes);
  const skuIdBySupplierSku = await promoteSkus(client, productId, normalizedSourceContract.sellable_units);
  const skuMediaLinks = await promoteSkuMedia(
    client,
    normalizedSourceContract.sellable_units,
    skuIdBySupplierSku,
    mediaBySourceId
  );
  const content = await promoteContent(client, productId, normalizedSourceContract, {
    source: 'SUPPLIER',
    enrichmentVersion: normalizedSourceContract._enrichmentVersion || 'promoted',
  });

  return {
    promoted: true,
    media: mediaBySourceId.size,
    variants: variantRows.length,
    skus: { count: skuIdBySupplierSku.size },
    skuMediaLinks: skuMediaLinks.length,
    content,
  };
}

/**
 * Narrow, auditable recovery path for an empty media set.
 * No SKU, price, content or product-lifecycle mutation is performed.
 * The caller must have locked the candidate product and checked absence of
 * all prior catalog_media rows before invoking this writer.
 */
async function restoreSourceMediaOnly(client, productId, contract) {
  validateForPromotion(contract);
  const media = contract?.media;
  if (!Array.isArray(media) || media.length === 0)
    throw Object.assign(new Error('Médias V2 absents'), {
      status: 422, code: 'catalog_media_source_empty',
    });
  const known = new Set();
  const roles = new Set(['PRODUCT','SCENE','DETAIL','SIZE_GUIDE','OTHER']);
  for (const item of media) {
    const id = String(item?.supplier_media_id || '').trim();
    if (!id || known.has(id)) throw Object.assign(
      new Error('Identité fournisseur média manquante ou dupliquée'),
      { status: 422, code: 'catalog_media_identity_unproven' }
    );
    known.add(id);
    let uri;
    try { uri = new URL(item.url); } catch (_) { /* deny */ }
    if (!uri || uri.protocol !== 'https:' || !uri.hostname.includes('.') ||
        uri.username || uri.password || !roles.has(item.role || 'PRODUCT')) {
      throw Object.assign(new Error('URL ou rôle média fournisseur invalide'),
        { status: 422, code: 'catalog_media_source_invalid' });
    }
  }
  const byId = await promoteMedia(client, productId, media);
  if (byId.size !== known.size) throw Object.assign(
    new Error('Réconciliation média incomplète'), { status: 409, code: 'catalog_media_recovery_incomplete' }
  );
  return [...byId.keys()];
}

/**
 * G13 recovery: restore missing supplier SKU identities on an already-linked
 * inactive Catalogue draft. The Sourcing authority owns target selection,
 * transaction + locks; Catalog owns this *existing* SKU reconciliation writer.
 * No replay of title, media, content, inventory cutover, price or approval.
 */
async function restoreMissingSourceSkusOnly(client, productId, contract) {
  validateForPromotion(contract);
  const units = Array.isArray(contract?.sellable_units)
    ? contract.sellable_units.filter(unit=>unit?.is_active!==false) : null;
  if (!Array.isArray(units) || units.length === 0)
    throw Object.assign(new Error('Unités V2 manquantes'), {status:422,code:'source_skus_missing'});
  const { normalizeIdentity } = require('./suppliers/supplier-order-identity');
  const seen = new Set();
  for (const unit of units) {
    const sku = String(unit?.supplier_sku || '').trim();
    const ref = String(unit?.supplier_unit_ref || '').trim();
    if (!sku || !ref || seen.has(sku))
      throw Object.assign(new Error('SKU source inactif, incomplet ou doublonné'), {status:409,code:'source_sku_not_exact'});
    seen.add(sku);
    const identity=normalizeIdentity(unit.supplier_order_identity,ref);
    if(identity.provider !== 'cj')
      throw Object.assign(new Error('Identité SKU non CJ'), {status:409,code:'source_sku_provider_mismatch'});
  }
  const {rows:[count]}=await client.query(
    'SELECT COUNT(*)::int AS n FROM product_skus WHERE product_id=$1',
    [productId]);
  if(Number(count.n)!==0)
    throw Object.assign(new Error('Le produit possède déjà des SKU ; réparation interdite'), {status:409,code:'source_skus_already_exist'});
  await promoteAxes(client,productId,contract.option_axes);
  const mapped=await promoteSkus(client,productId,units);
  if(mapped.size!==units.length)
    throw Object.assign(new Error('Réconciliation des SKU incomplète'), {status:409,code:'source_sku_recovery_partial'});
  return {restored: mapped.size};
}

/**
 * Écrivain Catalog borné : pose l'identité de commande d'un fournisseur HUMAIN
 * (local / whatsapp) sur UN SKU actif existant, sans rejouer titre, médias,
 * contenu, prix ni approbation. Ne remplace jamais une identité différente.
 */
async function applyHumanSupplierIdentityToSku(client, { productId, skuId, supplierSku, supplierUnitRef, identity }) {
  const { normalizeIdentity, identitiesMatch } = require('./suppliers/supplier-order-identity');
  const fail = (code, status = 409) => Object.assign(new Error(code), { code, status });
  const ref = String(supplierUnitRef || '').trim();
  const normalized = normalizeIdentity(identity, ref);
  if (!['local', 'whatsapp'].includes(normalized.provider)) throw fail('HUMAN_IDENTITY_PROVIDER_INVALID', 422);
  const { rows: [sku] } = await client.query(
    `SELECT id, supplier_sku, supplier_unit_ref, supplier_order_identity
       FROM product_skus WHERE id = $1 AND product_id = $2 AND is_active = TRUE FOR UPDATE`,
    [skuId, productId]
  );
  if (!sku) throw fail('SKU_NOT_FOUND', 404);
  if (sku.supplier_order_identity && !identitiesMatch(sku.supplier_order_identity, normalized)) throw fail('SKU_IDENTITY_CONFLICT');
  if (sku.supplier_unit_ref && sku.supplier_unit_ref !== ref) throw fail('SKU_IDENTITY_CONFLICT');
  if (sku.supplier_sku && supplierSku && sku.supplier_sku !== supplierSku) throw fail('SKU_IDENTITY_CONFLICT');
  await client.query(
    `UPDATE product_skus
        SET supplier_unit_ref = $1, supplier_order_identity = $2::jsonb,
            supplier_sku = COALESCE(supplier_sku, $3), updated_at = now()
      WHERE id = $4`,
    [ref, JSON.stringify(normalized), supplierSku || null, skuId]
  );
  return { sku_id: skuId, supplier_unit_ref: ref, supplier_order_identity: normalized };
}

/** Initial supplier availability on an inactive handed-off draft, not a physical receipt.
 * Never run a full re-promotion: it could overwrite edited content or add/retire SKUs. */
async function completeDraftSupplierAvailability(client, productId, units) {
  const conflict=()=>Object.assign(new Error('Disponibilité du brouillon ou identité SKU modifiée.'),{status:409,code:'draft_supplier_availability_conflict'});
  const {rows:[product]}=await client.query("SELECT id,stock,is_active,lifecycle_status,inventory_model FROM products WHERE id=$1 FOR UPDATE",[productId]);
  if(!product||product.is_active!==false||product.lifecycle_status!=='candidate'||product.inventory_model!=='LEGACY_VARIANTS'||Number(product.stock)!==0)throw conflict();
  const {rows:skus}=await client.query('SELECT id,supplier_sku,supplier_unit_ref,supplier_order_identity,stock,source,is_active FROM product_skus WHERE product_id=$1 ORDER BY id FOR UPDATE',[productId]);
  if(!Array.isArray(units)||!units.length||skus.length!==units.length||new Set(units.map(u=>u.supplier_sku)).size!==units.length||skus.some(k=>k.source!=='SUPPLIER'||k.is_active!==true||Number(k.stock)!==0||units.filter(u=>u.supplier_sku===k.supplier_sku&&u.supplier_unit_ref===k.supplier_unit_ref).length!==1))throw conflict();
  const total=units.reduce((sum,u)=>sum+u.stock_available,0);
  if(units.some(u=>!Number.isSafeInteger(u.stock_available)||u.stock_available<0)||!Number.isSafeInteger(total)||total>2147483647)throw conflict();
  for(const k of skus){const u=units.find(x=>x.supplier_sku===k.supplier_sku);const {rowCount}=await client.query('UPDATE product_skus SET stock=$2,updated_at=now() WHERE id=$1 AND stock=0 AND supplier_order_identity=$3::jsonb',[k.id,u.stock_available,JSON.stringify(u.supplier_order_identity)]);if(rowCount!==1)throw conflict();}
  // Legacy aggregate mirrors the same supplier announcement, as at initial handoff.
  const {rowCount}=await client.query("UPDATE products SET stock=$2,updated_at=now() WHERE id=$1 AND is_active=FALSE AND lifecycle_status='candidate' AND inventory_model='LEGACY_VARIANTS' AND stock=0",[productId,total]);if(rowCount!==1)throw conflict();
  return {supplier_available:total};
}

/** Add a previously non-existent manual supplier identity. No reconciliation/upsert of an existing SKU. */
async function appendRevisionSupplierSku(client,productId,unit,axes){
  const {normalizeIdentity}=require('./suppliers/supplier-order-identity');
  const identity=normalizeIdentity(unit.supplier_order_identity,unit.supplier_unit_ref);
  if(!['local','whatsapp'].includes(identity.provider)||unit.stock_available!==0||!unit.supplier_sku||unit.supplier_sku!==unit.supplier_unit_ref)
    throw Object.assign(new Error('Identité de variante manuelle invalide'),{status:422,code:'revision_variant_identity'});
  for(const axis of mapOptionAxesToDescriptiveRows(axes)){
    await client.query(`INSERT INTO product_variants (product_id,variant_type,variant_value,display_name,display_order)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT (product_id,variant_type,variant_value) DO NOTHING`,
      [productId,axis.variant_type,axis.variant_value,axis.display_name,axis.display_order]);
  }
  const {rows:[created]}=await client.query(`INSERT INTO product_skus (product_id,supplier_sku,source,supplier_unit_ref,supplier_order_identity,variant_combo,stock,is_active)
    VALUES ($1,$2,'SUPPLIER',$3,$4::jsonb,$5::jsonb,0,TRUE) RETURNING id`,
    [productId,unit.supplier_sku,unit.supplier_unit_ref,JSON.stringify(identity),JSON.stringify(unit.option_values)]);
  if(!created)throw Object.assign(new Error('Nouvelle variante non créée'),{status:409,code:'revision_variant_conflict'});
  return created.id;
}

async function setRevisionHasVariants(client,productId){
  const {rowCount}=await client.query(`UPDATE products SET has_variants=TRUE,updated_at=NOW() WHERE id=$1 AND inventory_model='SKU' AND has_variants=FALSE
    AND NOT EXISTS(SELECT 1 FROM product_skus WHERE product_id=$1 AND is_active=TRUE AND variant_combo IS NULL)`,[productId]);
  if(rowCount!==1)throw Object.assign(new Error('Structure du produit modifiée'),{status:409,code:'revision_variants_conflict'});
}

module.exports = {
  appendRevisionSupplierSku,
  setRevisionHasVariants,
  completeDraftSupplierAvailability,
  applyHumanSupplierIdentityToSku,
  restoreSourceMediaOnly,
  restoreMissingSourceSkusOnly,
  validateForPromotion,
  promoteCatalog,
  _promoteContentProfile: promoteContentProfile,
  _promoteContentSections: promoteContentSections,
  _promoteContentAttributes: promoteContentAttributes,
};
