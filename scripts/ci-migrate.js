'use strict';

/**
 * KOMERCE — CI Database Setup (scripts/ci-migrate.js)
 * ============================================================================
 * Charge le schéma CI et applique les migrations en attente.
 *
 * MODÈLE (depuis juin 2026) :
 *   La source de vérité est docs/db/railway-live-schema.sql (dump Railway,
 *   rafraîchi par `npm run db:snapshot`, garanti frais par la porte CI
 *   check-schema-freshness.js). Puisque la fraîcheur est une invariante
 *   structurelle, TOUTES les migrations présentes au dernier rafraîchissement
 *   du dump sont déjà reflétées dans ce fichier — les rejouer casserait tout
 *   (conflits "already exists", énumérations manquantes…).
 *
 * Ce que fait ce script :
 *   1) Crée schema_migrations si absente.
 *   2) Baseline automatique = migrations présentes dans le git-tree au commit
 *      qui a produit le dump ET réellement représentées dans sa structure.
 *   3) Appelle run-migrations.js pour appliquer les migrations nouvelles ou
 *      partiellement absentes du snapshot.
 *   4) Les migrations CI_EXCLUDED sont aussi baselinées, mais leur raison
 *      d'exclusion est différente et documentée.
 *
 * Usage (ci.yml uniquement — NE PAS utiliser en prod) :
 *   node scripts/ci-migrate.js
 * ============================================================================
 */

const path = require('path');
const { execSync } = require('child_process');
const db = require('../db');
const { run, listMigrationFiles } = require('./run-migrations');

const ROOT = path.join(__dirname, '..');
const DUMP_FILE = path.join(ROOT, 'docs', 'db', 'railway-live-schema.sql');

const CI_EXCLUDED = new Set([
  '064_enrich_test_products.sql',
  '069_analytical_indexes.sql',
]);

/**
 * Migrations dont la présence dans l'arbre git ne suffit pas : on vérifie une
 * sentinelle structurelle avant de les considérer représentées dans le dump.
 * Cela protège la CI contre un snapshot partiel (tables ajoutées mais ALTER
 * TABLE oubliés, par exemple).
 */
const STRUCTURAL_PROBES = Object.freeze({
  '457_on_demand_conversations.sql': async (client) => {
    const {rows:[row]}=await client.query(`SELECT
      to_regclass('public.client_requests') IS NOT NULL
      AND to_regclass('public.conversation_messages') IS NOT NULL
      AND to_regclass('public.conversation_attachments') IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname='client_notifications_entity_target_check' AND conrelid='public.client_notifications'::regclass)
      AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='client_requests' AND column_name='verified_callback_phone')
      AS represented`);
    return row?.represented===true;
  },
  // 526 ne remplace que le corps d'une fonction : un dump pris avant son application en staging
  // l'inclut dans la baseline git alors que l'ancienne règle y figure encore.
  '526_settlement_paid_without_request.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT COUNT(*) > 0 AS represented FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND pg_get_functiondef(p.oid) LIKE '%OLD.status IN (''READY'',''REQUESTED'') AND NEW.status = ''PAID''%'
         AND p.prokind = 'f'`);
    return row?.represented === true;
  },
  // Migration 423 has no new tables/columns: it installs AFTER STATEMENT
  // NOTIFY triggers. A schema-only dump can include its SQL file in the git
  // baseline yet omit those triggers. Probe the actual catalog before
  // baselining, or CI would silently certify a DB without realtime events.
  '423_dashboard_refresh_notifications.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT
        to_regprocedure('public.notify_dashboard_refresh()') IS NOT NULL
        AND (
          SELECT COUNT(DISTINCT c.relname)::int
          FROM pg_trigger t
          JOIN pg_class c ON c.oid = t.tgrelid
          JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public'
            AND c.relname IN ('orders','products','purchase_orders')
            AND t.tgname = 'dashboard_refresh_after_write'
            AND NOT t.tgisinternal
        ) = 3 AS represented
    `);
    return row?.represented === true;
  },

  // Migration de DONNÉES (règles applicatives) : un dump de schéma ne contient pas ses lignes.
  // Sans cette sonde, un rafraîchissement du dump la baseline et la CI perd les règles du writer.
  '302_canonical_margin_writer_rules.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT COUNT(*)::int = 2 AS ok
        FROM business_rules
       WHERE key IN ('CANONICAL_MARGIN_WRITER_ENABLED', 'CANONICAL_MARGIN_WRITE_PROVISIONAL')`);
    return Boolean(row && row.ok);
  },
  // 517 adds both schema and the canonical commercial glossary. Schema-only
  // snapshots do not contain the OBJECT/FACT rows; replay the idempotent seed.
  '517_catalog_glossary_simple_sheet.sql': async (client) => {
    const { rows: [schema] } = await client.query(`
      SELECT COUNT(*)::int = 3 AS ok FROM information_schema.columns
      WHERE table_schema='public' AND table_name='catalog_glossary'
        AND column_name IN ('kind','icon','is_generic')`);
    if (schema?.ok !== true) return false;
    const { rows: [data] } = await client.query(`
      SELECT COUNT(*) FILTER (WHERE kind='OBJECT') > 500
        AND COUNT(*) FILTER (WHERE kind='FACT') > 90 AS ok
      FROM public.catalog_glossary WHERE is_active=TRUE`);
    return data?.ok === true;
  },
  '276_market_delegation_operating_governance.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='membership_capabilities' AND column_name='limit_amount')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='assignment_capability_ceiling' AND column_name='limit_amount')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='assignment_memberships' AND column_name='is_operating_lead')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='assignment_memberships' AND column_name='effective_until')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='market_operating_assignments' AND column_name='central_referent_user_id')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname='membership_capability_limit_nonnegative_check')
        AS represented
    `);
    return row?.represented === true;
  },

  '286_cash_deposit_declared_currency.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='cash_deposits' AND column_name='declared_amount')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='cash_deposits' AND column_name='declared_currency')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='cash_deposits' AND column_name='fx_rate_to_kmf')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='cash_deposits' AND column_name='fx_source')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname='cash_deposits_declared_snapshot_chk')
        AS represented
    `);
    return row?.represented === true;
  },

  '285_market_payment_accounts.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT to_regclass('public.market_payment_accounts') IS NOT NULL AS represented
    `);
    return row?.represented === true;
  },

  // Financial custody chain: snapshot baseline must prove 287 → 288 → 289 structures.
  '287_cash_custody_ledger.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT to_regclass('public.cash_deposit_allocations') IS NOT NULL
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='cash_deposits' AND column_name='movement_kind')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='cash_deposits' AND column_name='market_id_source')
        AS represented
    `);
    return row?.represented === true;
  },
  '288_cash_custody_recipients.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT to_regclass('public.market_cash_destinations') IS NOT NULL
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='market_cash_control_policies' AND column_name='custody_max_days')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='membership_capabilities' AND column_name='limit_amount')
        AS represented
    `);
    return row?.represented === true;
  },
  '289_cash_custody_transfers.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT to_regclass('public.cash_custody_movements') IS NOT NULL
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='cash_deposits' AND column_name='recipient_user_id')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='cash_deposits' AND column_name='regularizes_deposit_id')
        AND to_regclass('public.cash_custody_receipts') IS NOT NULL
        AS represented
    `);
    return row?.represented === true;
  },

  '231_incident_sla_escalation_contract.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='incidents' AND column_name='due_at')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='incidents' AND column_name='escalation_level')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname='incidents_escalation_level_check')
        AS represented
    `);
    return row?.represented === true;
  },

  '230_incident_governance_contract.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT
        EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='incidents' AND column_name='origin_domain')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='incidents' AND column_name='resolver_domain')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='incidents' AND column_name='resolution_class')
        AS represented
    `);
    return row?.represented === true;
  },

  '274_market_delegation_audit_market.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT
        EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema='public' AND table_name='market_delegation_audit' AND column_name='market_id')
        AND EXISTS (SELECT 1 FROM pg_trigger
                    WHERE tgname='trg_market_delegation_audit_market_guard' AND NOT tgisinternal)
        AS represented
    `);
    return row?.represented === true;
  },

  '270_capability_registry_effect_amount_bearing.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT
        EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'capability_registry' AND column_name = 'effect')
        AND EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'capability_registry' AND column_name = 'amount_bearing')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'capability_registry_effect_check')
        AS represented
    `);
    return row?.represented === true;
  },

  '278_market_lifecycle.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT
        EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'markets' AND column_name = 'lifecycle_status')
        AND EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'markets' AND column_name = 'storefront_texts')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'markets_lifecycle_status_check')
        AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'markets_lifecycle_is_active_check')
        AS represented
    `);
    return row?.represented === true;
  },

  '110_catalog_import_audit.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT
        EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name = 'supplier_catalog_imports'
             AND column_name = 'profile_id'
        )
        AND EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name = 'supplier_catalog_imports'
             AND column_name = 'batch_findings'
        )
        AND EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name = 'sourcing_candidates'
             AND column_name = 'promotion_status'
        )
        AND to_regclass('public.supplier_catalog_import_rejections') IS NOT NULL
        AND to_regclass('public.sourcing_candidate_observations') IS NOT NULL
        AS represented
    `);
    return row?.represented === true;
  },
  '118_transport_pricing.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT
        EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name = 'orders'
             AND column_name = 'transport_price_kmf'
        )
        AND EXISTS (
          SELECT 1 FROM business_rules
           WHERE category = 'logistics'
             AND key = 'SEA_KMF_PER_KG_COMMERCIAL'
        )
        AS represented
    `);
    return row?.represented === true;
  },
  '112_add_series_to_products.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'series'
      ) AS represented
    `);
    return row?.represented === true;
  },
  '113_air_express_opt_out.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'air_excluded'
      ) AS represented
    `);
    return row?.represented === true;
  },
  '114_order_items_delivery_mode.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'order_items' AND column_name = 'delivery_mode'
      ) AS represented
    `);
    return row?.represented === true;
  },
  '116_air_eligibility_status.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT
        EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'air_eligibility_status'
        )
        AND EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'air_exclusion_reason'
        )
        AS represented
    `);
    return row?.represented === true;
  },
  '117_requested_transport_rail.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'order_items' AND column_name = 'requested_transport_rail'
      ) AS represented
    `);
    return row?.represented === true;
  },
  '121_exceptional_pickup_authorization.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT
        to_regclass('public.user_pickup_authorizations') IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'exceptional_pickup_attempts'
        )
        AND EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'pickup_collected_via'
        )
        AND EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'scans' AND column_name = 'pickup_method'
        )
        AS represented
    `);
    return row?.represented === true;
  },
  '123_shared_cart_item_claim_bridge.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT
        EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'order_items' AND column_name = 'shared_cart_item_id'
        )
        AND EXISTS (
          SELECT 1 FROM pg_indexes
           WHERE schemaname = 'public' AND indexname = 'order_items_shared_cart_item_id_unique'
        )
        AS represented
    `);
    return row?.represented === true;
  },
  '127_shared_cart_saved_access.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT to_regclass('public.shared_cart_saved_access') IS NOT NULL AS represented
    `);
    return row?.represented === true;
  },
  '225_purchase_orders_exact_supplier_identity.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT
        EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'purchase_orders' AND column_name = 'order_item_id'
        )
        AND EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'purchase_orders' AND column_name = 'product_sku_id'
        )
        AND EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'purchase_orders' AND column_name = 'supplier_unit_ref'
        )
        AND EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'purchase_orders' AND column_name = 'supplier_order_identity'
        )
        AND EXISTS (
          SELECT 1 FROM pg_indexes
           WHERE schemaname = 'public' AND indexname = 'ux_purchase_orders_order_item_supplier_active'
        )
        AS represented
    `);
    return row?.represented === true;
  },
  '240_supplier_platform_allegro.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT EXISTS (
        SELECT 1
          FROM pg_constraint c
          JOIN pg_class t ON t.oid = c.conrelid
          JOIN pg_namespace n ON n.oid = t.relnamespace
         WHERE n.nspname = 'public'
           AND t.relname = 'suppliers'
           AND c.conname = 'suppliers_platform_check'
           AND pg_get_constraintdef(c.oid) ILIKE '%allegro%'
      ) AS represented
    `);
    return row?.represented === true;
  },
});

function baselineFromDumpCommit() {
  try {
    const dumpRel = path.relative(ROOT, DUMP_FILE).replace(/\\/g, '/');
    const commitHash = execSync(
      `git log --format="%H" -1 -- "${dumpRel}"`,
      { cwd: ROOT, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
    ).trim();

    if (!commitHash) {
      console.warn('[ci-migrate] WARN: git log sur le dump n\'a retourné aucun commit — baseline vide.');
      return new Set();
    }

    const listing = execSync(
      `git ls-tree -r --name-only "${commitHash}" -- migrations/`,
      { cwd: ROOT, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }
    );

    const NUMERIC = /^\d{3}/;
    const files = listing
      .split('\n')
      .map((p) => path.basename(p))
      .filter((f) => NUMERIC.test(f) && f.endsWith('.sql'));

    console.log(`[ci-migrate] Baseline git : ${files.length} migration(s) au commit ${commitHash.slice(0, 8)}`);
    return new Set(files);
  } catch (error) {
    console.warn(`[ci-migrate] WARN: impossible de calculer la baseline git (${error.message}) — baseline vide.`);
    return new Set();
  }
}

async function reconcileStructuralBaseline(client, baseline) {
  const reconciled = new Set(baseline);

  for (const [filename, probe] of Object.entries(STRUCTURAL_PROBES)) {
    if (!reconciled.has(filename)) continue;
    const represented = await probe(client);
    if (!represented) {
      reconciled.delete(filename);
      console.warn(
        `[ci-migrate] Snapshot incomplet pour ${filename} — migration retirée de la baseline et appliquée réellement.`
      );
    }
  }

  return reconciled;
}

// A staging snapshot may contain a deployment of a feature branch whose
// migration is not yet in the git history of the dump commit. Recognize only
// the explicitly listed schema-only migration, and only on full catalog proof.
const POST_SNAPSHOT_PROBES = Object.freeze({
  '465_hub_box_departure_proof.sql': async (client) => {
    const { rows: [row] } = await client.query(`
      SELECT
        EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema='public' AND table_name='hub_box_custody_scans'
            AND column_name='transport_evidence' AND data_type='jsonb'
            AND is_nullable='YES' AND column_default IS NULL
        )
        AND EXISTS (
          SELECT 1 FROM pg_constraint c
          WHERE c.conrelid=to_regclass('public.hub_box_custody_scans')
            AND c.conname='hub_box_custody_scans_event_type_check'
            AND c.contype='c' AND c.convalidated
            AND pg_get_constraintdef(c.oid) =
              'CHECK ((event_type = ANY (ARRAY[''HUB_HANDOVER''::text, ''CARRIER_ACCEPTED''::text, ''CARRIER_LOADED''::text, ''CARRIER_DEPARTED''::text])))'
        ) AS represented
    `);
    return row?.represented === true;
  },
});

async function reconcilePostSnapshotBaseline(client, baseline, availableMigrations) {
  const reconciled = new Set(baseline);
  const available = new Set(availableMigrations);
  for (const [filename, probe] of Object.entries(POST_SNAPSHOT_PROBES)) {
    if (!available.has(filename)) continue;
    if (await probe(client)) {
      reconciled.add(filename);
      console.log(`[ci-migrate] Snapshot structure verified for ${filename}.`);
    } else {
      reconciled.delete(filename);
    }
  }
  return reconciled;
}

async function main() {
  const client = await db.getClient();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename   TEXT PRIMARY KEY,
        checksum   TEXT,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    const all = listMigrationFiles();
    const gitBaseline = await reconcilePostSnapshotBaseline(
      client, await reconcileStructuralBaseline(client, baselineFromDumpCommit()), all
    );
    const fullBaseline = new Set([...gitBaseline, ...CI_EXCLUDED]);
    const toBaseline = all.filter((f) => fullBaseline.has(f));
    const toApply = all.filter((f) => !fullBaseline.has(f));

    let baselined = 0;
    for (const filename of toBaseline) {
      const reason = CI_EXCLUDED.has(filename) ? 'ci-excluded' : 'ci-dump-baseline';
      const { rowCount } = await client.query(
        `INSERT INTO schema_migrations (filename, checksum)
         VALUES ($1, $2)
         ON CONFLICT (filename) DO NOTHING`,
        [filename, reason]
      );
      if (rowCount > 0) baselined++;
    }

    console.log(`[ci-migrate] Baselinées : ${baselined} (${gitBaseline.size} dump + ${CI_EXCLUDED.size} ci-excluded)`);
    if (toApply.length > 0) {
      console.log(`[ci-migrate] À appliquer : ${toApply.length} migration(s) post-snapshot/incomplète(s)`);
      for (const filename of toApply) console.log(`   • ${filename}`);
    } else {
      console.log('[ci-migrate] Rien à appliquer — dump structurellement à jour.');
    }
  } finally {
    client.release();
  }

  const { applied } = await run();
  console.log(`[ci-migrate] ✅ ${applied.length} migration(s) appliquée(s).`);
}

if (require.main === module) {
  main()
    .then(() => process.exit(0))
    .catch((error) => {
      console.error('[ci-migrate] ÉCHEC :', error.message);
      process.exit(1);
    });
}

module.exports = {
  CI_EXCLUDED,
  STRUCTURAL_PROBES,
  POST_SNAPSHOT_PROBES,
  reconcilePostSnapshotBaseline,
  baselineFromDumpCommit,
  reconcileStructuralBaseline,
  main,
};
