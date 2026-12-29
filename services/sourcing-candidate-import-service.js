/**
 * @komerce-arch
 * @role          sourcing-candidate-import-owner
 * @domain        sourcing
 * @layer         service
 * @criticality   high
 * @inputs        catalog_import_candidate, full_snapshot_context
 * @outputs       persisted_candidate, archive_count
 * @depends       none
 * @used-by       services/suppliers/catalog-import-json.js, services/suppliers/catalog-import-orchestrator.js
 * @db-read       sourcing_candidates
 * @db-write      sourcing_candidates, sourcing_candidate_events
 * @db-txn        caller_owned
 * @doctrine      docs/doctrine/DOCTRINE_INGESTION_CATALOGUE.md
 * @impact-areas  sourcing, catalog
 * @version       2026-10
 */

'use strict';

/**
 * Lifecycle-owner boundary for catalog import writes into sourcing candidates.
 *
 * The catalog orchestrator keeps connector/normalization/eligibility orchestration,
 * while this sourcing-owned service is the only place that persists the candidate
 * lifecycle facts produced by that import.
 *
 * q is deliberately injected so callers keep their existing pool/client and
 * transaction semantics unchanged.
 */

async function upsertCandidateFromCatalogImport(q, {
  importId,
  supplierName,
  supplierId = null,
  product,
  normalized,
  normalizedSourceContract,
  scan,
  verdict,
  autoState,
  autoRejectedReason,
  userId,
}) {
  const scanJson = JSON.stringify({
    ...scan.scan_result,
    sourcing_decision: scan.sourcing_decision,
    reason: scan.reason,
    recommended_action: scan.recommended_action,
    eligibility: verdict,
  });
  const incomingDataSources = JSON.stringify(normalized.data_sources);

  const upsertRes = await q.query(
    `INSERT INTO sourcing_candidates (
       import_id, supplier_name, supplier_product_id,
       product_name, supplier_category, purchase_price, currency,
       image_url, product_url, description,
       stock_available, min_order_qty, supplier_delay_days,
       weight_kg, dim_l_cm, dim_w_cm, dim_h_cm,
       komerce_category, estimated_weight_kg, estimated_volume_m3,
       purchase_price_kmf, target_margin_pct,
       data_sources, scan_result, scan_at, confidence,
       state, rejected_reason, updated_by, raw_payload,
       normalized_source_contract, supplier_id
     ) VALUES (
       $1, $2, $3,
       $4, $5, $6, $7,
       $8, $9, $10,
       $11, $12, $13,
       $14, $15, $16, $17,
       $18, $19, $20,
       $21, $22,
       $23::jsonb, $24, NOW(), $25,
       $26, $27, $28, $29::jsonb,
       $30::jsonb, $31::uuid
     )
     ON CONFLICT (supplier_name, supplier_product_id)
       WHERE supplier_product_id IS NOT NULL
     DO UPDATE SET
       import_id           = EXCLUDED.import_id,
       supplier_id         = COALESCE(EXCLUDED.supplier_id, sourcing_candidates.supplier_id),
       product_name        = EXCLUDED.product_name,
       supplier_category   = EXCLUDED.supplier_category,
       purchase_price      = CASE WHEN (sourcing_candidates.data_sources->>'purchase_price') = 'manual'
                                  THEN sourcing_candidates.purchase_price
                                  ELSE EXCLUDED.purchase_price END,
       currency            = CASE WHEN (sourcing_candidates.data_sources->>'purchase_price') = 'manual'
                                  THEN sourcing_candidates.currency
                                  ELSE EXCLUDED.currency END,
       purchase_price_kmf  = CASE WHEN (sourcing_candidates.data_sources->>'purchase_price') = 'manual'
                                  THEN sourcing_candidates.purchase_price_kmf
                                  ELSE EXCLUDED.purchase_price_kmf END,
       komerce_category    = CASE WHEN (sourcing_candidates.data_sources->>'category') = 'manual'
                                  THEN sourcing_candidates.komerce_category
                                  ELSE EXCLUDED.komerce_category END,
       estimated_weight_kg = CASE WHEN (sourcing_candidates.data_sources->>'weight') = 'manual'
                                  THEN sourcing_candidates.estimated_weight_kg
                                  ELSE EXCLUDED.estimated_weight_kg END,
       estimated_volume_m3 = CASE WHEN (sourcing_candidates.data_sources->>'volume') = 'manual'
                                  THEN sourcing_candidates.estimated_volume_m3
                                  ELSE EXCLUDED.estimated_volume_m3 END,
       target_margin_pct   = CASE WHEN (sourcing_candidates.data_sources->>'target_margin') = 'manual'
                                  THEN sourcing_candidates.target_margin_pct
                                  ELSE EXCLUDED.target_margin_pct END,
       image_url           = EXCLUDED.image_url,
       product_url         = EXCLUDED.product_url,
       description         = EXCLUDED.description,
       raw_payload         = EXCLUDED.raw_payload,
       normalized_source_contract = EXCLUDED.normalized_source_contract,
       stock_available     = EXCLUDED.stock_available,
       min_order_qty       = EXCLUDED.min_order_qty,
       supplier_delay_days = EXCLUDED.supplier_delay_days,
       weight_kg           = EXCLUDED.weight_kg,
       dim_l_cm            = EXCLUDED.dim_l_cm,
       dim_w_cm            = EXCLUDED.dim_w_cm,
       dim_h_cm            = EXCLUDED.dim_h_cm,
       -- Merge supplier observations, then restore ONLY pre-existing
       -- human-owned provenance keys. JSONB || uses the RIGHT operand on
       -- duplicate keys; the old order silently removed manual locks on the
       -- first replay, allowing the next replay to overwrite human values.
       -- Keep supplier raw_payload and normalized_source_contract unchanged.
       data_sources        = COALESCE(sourcing_candidates.data_sources, '{}'::jsonb)
                             || COALESCE(EXCLUDED.data_sources, '{}'::jsonb)
                             || COALESCE((
                               SELECT jsonb_object_agg(src.key, src.value)
                                 FROM jsonb_each_text(COALESCE(sourcing_candidates.data_sources, '{}'::jsonb))
                                      AS src(key, value)
                                WHERE src.value = 'manual'
                             ), '{}'::jsonb),
       scan_result         = EXCLUDED.scan_result,
       scan_at             = NOW(),
       confidence          = EXCLUDED.confidence,
       state               = CASE WHEN sourcing_candidates.state IN ('imported_to_catalog', 'rejected')
                                  THEN sourcing_candidates.state
                                  ELSE EXCLUDED.state END,
       rejected_reason     = CASE WHEN sourcing_candidates.state IN ('imported_to_catalog', 'rejected')
                                  THEN sourcing_candidates.rejected_reason
                                  ELSE EXCLUDED.rejected_reason END,
       updated_by          = EXCLUDED.updated_by
     WHERE COALESCE(EXCLUDED.raw_payload->>'draft_only','false') <> 'true'
     RETURNING *, (xmax <> 0) AS was_updated`,
    [
      importId, supplierName, product.supplier_product_id || null,
      product.product_name, product.supplier_category || null, product.purchase_price || null, product.currency || 'AED',
      product.image_url || null, product.product_url || null, product.description || null,
      product.stock_available ?? null, product.min_order_qty || null, product.supplier_delay_days || null,
      product.weight_kg || null, product.dimensions?.l_cm || null, product.dimensions?.w_cm || null, product.dimensions?.h_cm || null,
      normalized.komerce_category, normalized.estimated_weight_kg, normalized.estimated_volume_m3,
      normalized.purchase_price_kmf, normalized.target_margin_pct,
      incomingDataSources, scanJson, scan.confidence,
      autoState, autoRejectedReason, userId || null,
      product.raw_payload ? JSON.stringify(product.raw_payload) : null,
      normalizedSourceContract ? JSON.stringify(normalizedSourceContract) : null,
      supplierId || null,
    ]
  );

  const row = upsertRes.rows[0];
  if (!row) throw Object.assign(new Error('Référence fournisseur déjà utilisée : reprenez la fiche existante.'), { status: 409, code: 'supplier_draft_reference_exists' });
  const wasUpdated = row.was_updated;

  if (wasUpdated) {
    const manualSources = row.data_sources || {};
    const lockedFields = Object.entries(manualSources)
      .filter(([, value]) => value === 'manual')
      .map(([key]) => key);

    await q.query(
      `INSERT INTO sourcing_candidate_events
         (candidate_id, event_type, changes, notes, triggered_by)
       VALUES ($1, 'data_correction', $2, $3, $4)`,
      [
        row.id,
        JSON.stringify({ re_import: true, locked_manual_fields: lockedFields }),
        lockedFields.length
          ? `Re-import : ${lockedFields.join(', ')} conservé(s) (édition manuelle).`
          : 'Re-import sans champ manuel verrouillé.',
        userId || null,
      ]
    );
  }

  return { row, wasUpdated };
}

async function archiveMissingCandidatesFromCatalogImport(q, {
  supplierName,
  importedIds,
  userId,
  importId,
}) {
  const archiveRes = await q.query(
    `UPDATE sourcing_candidates
        SET state = 'archived', updated_by = $1
      WHERE supplier_name = $2
        AND supplier_product_id IS NOT NULL
        AND supplier_product_id <> ALL($3::text[])
        AND state NOT IN ('imported_to_catalog', 'rejected', 'archived')
      RETURNING id, supplier_product_id, state`,
    [userId || null, supplierName, importedIds]
  );

  for (const archived of archiveRes.rows) {
    await q.query(
      `INSERT INTO sourcing_candidate_events
         (candidate_id, event_type, old_state, new_state, notes, triggered_by)
       VALUES ($1, 'state_change', $2, 'archived', $3, $4)`,
      [
        archived.id,
        archived.state,
        `Absent du full-snapshot import ${importId}`,
        userId || null,
      ]
    );
  }

  return archiveRes.rows.length;
}

/**
 * Mise en attente d'un candidat issu du connecteur JSON. catalog lit et classe le fichier ;
 * sourcing garde seul l'écriture. Un candidat importé ou rejeté reste un instantané figé.
 */
async function stageCandidateFromJsonImport(client, {
  importId, entry, contract, state, profile, normalizedSourceContract, promotionStatus, findings,
}) {
  const c = contract || {};
  await client.query(
    `INSERT INTO sourcing_candidates (
       import_id, supplier_name, supplier_product_id,
       product_name, supplier_category, purchase_price, currency,
       image_url, product_url, description, stock_available,
       min_order_qty, supplier_delay_days, weight_kg,
       data_sources, state, raw_payload, normalized_source_contract,
       promotion_status, findings,
       profile_id, profile_version, profile_hash,
       source_sha256, source_row_sha256, connector_version, observed_at
     ) VALUES (
       $1, $2, $3,
       $4, $5, $6, $7,
       $8, $9, $10, $11,
       $12, $13, $14,
       $15::jsonb, $16, $17::jsonb, $18::jsonb,
       $19, $20::jsonb,
       $21, $22, $23,
       $24, $25, $26, NOW()
     )
     ON CONFLICT (supplier_name, supplier_product_id)
       WHERE supplier_product_id IS NOT NULL
     DO UPDATE SET
       import_id           = EXCLUDED.import_id,
       product_name         = EXCLUDED.product_name,
       supplier_category    = EXCLUDED.supplier_category,
       purchase_price       = EXCLUDED.purchase_price,
       currency             = EXCLUDED.currency,
       image_url            = EXCLUDED.image_url,
       product_url          = EXCLUDED.product_url,
       description          = EXCLUDED.description,
       stock_available      = EXCLUDED.stock_available,
       min_order_qty        = EXCLUDED.min_order_qty,
       supplier_delay_days  = EXCLUDED.supplier_delay_days,
       weight_kg            = EXCLUDED.weight_kg,
       raw_payload          = EXCLUDED.raw_payload,
       normalized_source_contract = EXCLUDED.normalized_source_contract,
       promotion_status     = EXCLUDED.promotion_status,
       findings             = EXCLUDED.findings,
       profile_id           = EXCLUDED.profile_id,
       profile_version      = EXCLUDED.profile_version,
       profile_hash         = EXCLUDED.profile_hash,
       source_sha256        = EXCLUDED.source_sha256,
       source_row_sha256    = EXCLUDED.source_row_sha256,
       connector_version    = EXCLUDED.connector_version,
       observed_at          = NOW(),
       state                = EXCLUDED.state
     -- ING-I5 : un candidat terminal reste un snapshot cohérent. On ne
     -- conserve pas seulement son state tout en écrasant son contrat, son
     -- batch et ses diagnostics par une observation plus récente.
     WHERE sourcing_candidates.state NOT IN ('imported_to_catalog', 'rejected')
     `,
    [
      importId, profile.supplier_name, entry.supplier_product_id,
      c.product_name ?? null, c.supplier_category ?? null, c.purchase_price ?? null, c.currency ?? null,
      c.image_url ?? null, c.product_url ?? null, c.description ?? null, c.stock_available ?? null,
      c.min_order_qty ?? null, c.supplier_delay_days ?? null, c.weight_kg ?? null,
      JSON.stringify({ source: 'json_connector' }), state, JSON.stringify(entry.raw_payload ?? null), normalizedSourceContract,
      promotionStatus, JSON.stringify(findings),
      profile.profile_id, profile.profile_version, profile.profile_hash || null,
      profile.source_sha256 || null, entry.source_row_sha256 || null, profile.connector_version || null,
    ]
  );
}

module.exports = {
  stageCandidateFromJsonImport,
  upsertCandidateFromCatalogImport,
  archiveMissingCandidatesFromCatalogImport,
};
