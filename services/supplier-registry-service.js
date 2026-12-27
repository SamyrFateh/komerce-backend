/**
 * @komerce-arch
 * @role          supplier-registry-service
 * @domain        sourcing
 * @layer         service
 * @criticality   high
 * @inputs        supplier_id, name, platform, contacts, lead_time_days, notes, actor
 * @outputs       supplier_registry_rows, supplier_record_with_offers, supplier_mutation_result
 * @depends       db.js, services/supplier-source-resolution.js, services/sourcing-qualified-continuity-worklist.js, utils/recipe-data.js
 * @used-by       routes/admin-sourcing-workspace.js, services/sourcing-workspace.js
 * @db-read       suppliers, product_suppliers, products, product_skus, sourcing_candidates, sourcing_candidate_events
 * @db-write      suppliers
 * @db-txn        deactivation_guard_and_update_in_one_transaction
 * @doctrine      single_supplier_registry, purchasing_truth_is_suppliers, partners_never_a_product_supplier
 * @impact-areas  sourcing, purchasing, admin-dashboard
 * @version       2026-12
 */
'use strict';

// Décision propriétaire (27/12/2026) : `suppliers`, le registre lu par les achats, est le seul registre
// des fournisseurs de produits. Le poste Sourcing n'écrit plus dans `partners`.
const db = require('../db');
const { assertSourceRemovable } = require('./supplier-source-resolution');
const continuityWorklist = require('./sourcing-qualified-continuity-worklist');
const { isRecipeSupplierName } = require('../utils/recipe-data');
const log = require('../utils/logger').child({ module: 'supplier-registry' });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MANUAL = ['local', 'whatsapp'];
const OFFER_LIMIT = 100;
// Refus levés par une simple approbation ; les autres demandent d'abord une nouvelle confirmation de l'offre.
const APPROVABLE = /^(?:MANUAL_OFFER_APPROVAL_[A-Z_]+|POLICY_MISSING_OR_INVALID|PRICE_REVIEW_REQUIRED)$/;
const TEXT_LIMITS = Object.freeze({ name: 160, contact_name: 160, contact_phone: 60, contact_email: 200, notes: 2000 });

const fail = (status, message, code, details) => Object.assign(new Error(message), { status, code, ...(details ? { details } : {}) });
const squash = value => String(value ?? '').replace(/\s+/g, ' ').trim();

function project(row) {
  return {
    supplier_id: row.id,
    name: row.name,
    platform: row.platform,
    acquisition: MANUAL.includes(row.platform) ? 'MANUAL' : 'API',
    contact_name: row.contact_name || null,
    contact_phone: row.contact_phone || null,
    contact_email: row.contact_email || null,
    lead_time_days: row.lead_time_days == null ? null : Number(row.lead_time_days),
    notes: row.notes || null,
    is_active: row.is_active === true,
    hub_scoped: row.owner_scope === 'hub',
    system: row.system_key || null,
    recipe: isRecipeSupplierName(row.name),
    ...(row.products_count === undefined ? {} : { products_count: Number(row.products_count) }),
  };
}

async function listSuppliers(q = db) {
  const { rows } = await q.query(
    `SELECT s.id, s.name, s.platform, s.contact_name, s.contact_phone, s.contact_email, s.lead_time_days, s.notes,
            s.is_active, s.owner_scope, s.system_key,
            COUNT(DISTINCT ps.product_id)::int AS products_count
       FROM suppliers s
       LEFT JOIN product_suppliers ps ON ps.supplier_id = s.id AND ps.is_active = TRUE AND ps.deleted_at IS NULL
      WHERE s.deleted_at IS NULL
      GROUP BY s.id
      ORDER BY CASE WHEN s.system_key = 'central_hub' THEN 0 ELSE 1 END, lower(s.name), s.id`);
  return rows.map(project);
}

async function requireSupplier(supplierId, q = db, { lock = false } = {}) {
  const id = String(supplierId || '').trim().toLowerCase();
  if (!UUID.test(id)) throw fail(400, 'Identifiant fournisseur invalide', 'supplier_id_invalid');
  const { rows: [row] } = await q.query(
    `SELECT id, name, platform, contact_name, contact_phone, contact_email, lead_time_days, notes, is_active, owner_scope, system_key
       FROM suppliers WHERE id = $1 AND deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`, [id]);
  if (!row) throw fail(404, 'Fournisseur introuvable', 'supplier_not_found');
  return row;
}

function assertEditable(row) {
  if (row.system_key) throw fail(409, 'Cette fiche système ne se modifie pas', 'supplier_system_immutable');
}

function optionLabel(combo) {
  if (!combo || typeof combo !== 'object' || Array.isArray(combo)) return null;
  return Object.values(combo).map(String).join(', ') || null;
}

/** Une ligne par variante vendue par ce fournisseur, avec l'état décidé par le moteur de continuité existant. */
async function readOffers(client, supplier) {
  const { rows } = await client.query(
    `SELECT p.product_ref, p.name AS product_name, k.sku, k.variant_combo,
            COALESCE(k.supplier_sku, ps.supplier_sku) AS supplier_sku,
            ps.supplier_price_aed::float8 AS mapping_price_aed,
            (k.supplier_order_identity->'payload'->>'supplier_id' = $1::text
              AND k.supplier_order_identity->>'provider' IN ('local','whatsapp')) AS confirmed,
            proof.changes AS proof, proof.created_at AS confirmed_at
       FROM product_suppliers ps
       JOIN products p ON p.id = ps.product_id
       LEFT JOIN product_skus k ON k.product_id = p.id AND k.is_active = TRUE
       LEFT JOIN LATERAL (
         SELECT e.changes, e.created_at FROM sourcing_candidate_events e
           JOIN sourcing_candidates c ON c.id = e.candidate_id
          WHERE c.product_id = p.id AND e.changes->>'action' = 'HUMAN_SUPPLIER_QUALIFIED'
            AND e.changes->>'supplier_id' = $1::text AND e.changes->>'sku' = k.sku
          ORDER BY e.created_at DESC LIMIT 1) proof ON TRUE
      WHERE ps.supplier_id = $1::uuid AND ps.is_active = TRUE AND ps.deleted_at IS NULL
      ORDER BY p.name, p.product_ref, k.sku LIMIT ${OFFER_LIMIT + 1}`, [supplier.id]);
  const manual = MANUAL.includes(supplier.platform);
  const offers = [];
  for (const row of rows.slice(0, OFFER_LIMIT)) {
    const offer = {
      product_ref: row.product_ref, product_name: row.product_name, sku: row.sku || null, option_label: optionLabel(row.variant_combo),
      supplier_sku: row.supplier_sku || null, price: row.mapping_price_aed, currency: row.mapping_price_aed == null ? null : 'AED',
      stock_available: null, observed_at: null, proof_url: null, state: 'API_MANAGED', reason: null,
    };
    if (!row.sku) offer.state = 'SKU_REQUIRED';
    else if (manual && row.confirmed !== true) offer.state = 'TO_CONFIRM';
    else if (manual) {
      const proof = row.proof || {};
      Object.assign(offer, {
        price: proof.supplier_price == null ? offer.price : Number(proof.supplier_price), currency: proof.currency || offer.currency,
        stock_available: proof.stock_available == null ? null : Number(proof.stock_available),
        observed_at: row.confirmed_at || null, proof_url: /^https:\/\//.test(proof.proof_url || '') ? proof.proof_url : null,
      });
      try {
        // eslint-disable-next-line no-await-in-loop
        const verdict = await continuityWorklist.inspect(client, { product_ref: row.product_ref, sku: row.sku }, new Date().toISOString());
        offer.state = verdict.sellable ? (verdict.alert ? 'TO_RENEW' : 'ORDERABLE')
          : APPROVABLE.test(verdict.reason || '') ? 'TO_APPROVE' : verdict.reason === 'OBSERVATION_EXPIRED' ? 'EXPIRED' : 'TO_CONFIRM';
        offer.reason = verdict.sellable ? null : verdict.reason || null;
      } catch (error) {
        // Seuls les refus métier explicites deviennent un état ; une erreur SQL reste une erreur.
        if (![400, 404, 409].includes(error?.status) || !/^CONTINUITY_[A-Z_]+$/.test(error?.code || '')) throw error;
        offer.state = 'TO_CONFIRM';
        offer.reason = error.code;
      }
    }
    offers.push(offer);
  }
  return { offers, truncated: rows.length > OFFER_LIMIT };
}

async function getSupplier(supplierId) {
  const client = await db.getClient();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const row = await requireSupplier(supplierId, client);
    const { offers, truncated } = await readOffers(client, row);
    await client.query('COMMIT');
    return { scope: 'supplier_registry', supplier: project(row), offers, offers_truncated: truncated };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

function readFields(body = {}, { partial }) {
  const out = {};
  for (const [field, limit] of Object.entries(TEXT_LIMITS)) {
    if (body[field] === undefined) continue;
    const value = field === 'notes' ? String(body[field] ?? '').trim() : squash(body[field]);
    if (value.length > limit) throw fail(400, `Champ trop long : ${field}`, 'supplier_field_too_long');
    out[field] = value || null;
  }
  if (out.contact_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.contact_email)) throw fail(400, 'Adresse e-mail invalide', 'supplier_email_invalid');
  if (body.lead_time_days !== undefined && body.lead_time_days !== null && body.lead_time_days !== '') {
    const days = Number(body.lead_time_days);
    if (!Number.isInteger(days) || days < 0 || days > 3650) throw fail(400, 'Délai : nombre entier de 0 à 3650 jours', 'supplier_lead_time_invalid');
    out.lead_time_days = days;
  }
  if ((!partial || 'name' in out) && !out.name) throw fail(400, 'Le nom du fournisseur est obligatoire', 'supplier_name_required');
  return out;
}

// Le nom sert de clé aux imports et candidats : deux fiches homonymes seraient indiscernables.
async function assertNameFree(client, name, exceptId = null) {
  await client.query("SELECT pg_advisory_xact_lock(hashtext('supplier_registry_name'), hashtext(lower($1)))", [name]);
  const { rows } = await client.query(
    'SELECT 1 FROM suppliers WHERE deleted_at IS NULL AND lower(btrim(name)) = lower($1) AND id IS DISTINCT FROM $2::uuid LIMIT 1', [name, exceptId]);
  if (rows.length) throw fail(409, 'Un fournisseur porte déjà ce nom', 'supplier_name_exists');
}

async function createSupplier(body, actor) {
  const fields = readFields(body, { partial: false });
  const platform = squash(body?.platform).toLowerCase();
  if (!MANUAL.includes(platform)) throw fail(400, 'Choisissez Local ou WhatsApp. Un fournisseur API s’ajoute depuis Sources', 'supplier_platform_manual_only');
  return db.withTransaction(async client => {
    await assertNameFree(client, fields.name);
    const { rows: [row] } = await client.query(
      `INSERT INTO suppliers (name, platform, contact_name, contact_phone, contact_email, notes, lead_time_days, auto_order, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7::int, 2),FALSE,$8)
       RETURNING id, name, platform, contact_name, contact_phone, contact_email, lead_time_days, notes, is_active, owner_scope, system_key`,
      [fields.name, platform, fields.contact_name ?? null, fields.contact_phone ?? null, fields.contact_email ?? null,
        fields.notes ?? null, fields.lead_time_days ?? null, actor?.id || null]);
    log.info({ supplierId: row.id, actorId: actor?.id || null }, '[supplier-registry] fournisseur créé');
    return project(row);
  });
}

async function updateSupplier(supplierId, body, actor) {
  const fields = readFields(body, { partial: true });
  if (!Object.keys(fields).length) throw fail(400, 'Aucun champ à modifier', 'supplier_update_empty');
  return db.withTransaction(async client => {
    const row = await requireSupplier(supplierId, client, { lock: true });
    assertEditable(row);
    if (fields.name && fields.name !== row.name) {
      const { rows } = await client.query('SELECT 1 FROM sourcing_candidates WHERE supplier_name = $1 LIMIT 1', [row.name]);
      if (rows.length) throw fail(409, 'Ce fournisseur a déjà des produits importés : son nom ne peut plus changer', 'supplier_name_locked');
      await assertNameFree(client, fields.name, row.id);
    }
    const names = Object.keys(fields);
    const { rows: [after] } = await client.query(
      `UPDATE suppliers SET ${names.map((name, i) => `${name} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1
       RETURNING id, name, platform, contact_name, contact_phone, contact_email, lead_time_days, notes, is_active, owner_scope, system_key`,
      [row.id, ...names.map(name => fields[name])]);
    log.info({ supplierId: row.id, actorId: actor?.id || null, fields: names }, '[supplier-registry] fiche modifiée');
    return project(after);
  });
}

async function setSupplierActive(supplierId, active, actor) {
  return db.withTransaction(async client => {
    const row = await requireSupplier(supplierId, client, { lock: true });
    assertEditable(row);
    // Même garde que les Achats : ni engagement ouvert, ni produit vendable laissé sans fournisseur.
    if (!active && row.is_active) await assertSourceRemovable(client, { supplierId: row.id });
    const { rows: [after] } = await client.query(
      `UPDATE suppliers SET is_active = $2, updated_at = NOW() WHERE id = $1
       RETURNING id, name, platform, contact_name, contact_phone, contact_email, lead_time_days, notes, is_active, owner_scope, system_key`,
      [row.id, Boolean(active)]);
    log.info({ supplierId: row.id, actorId: actor?.id || null, active: Boolean(active) }, '[supplier-registry] activité modifiée');
    return project(after);
  });
}

module.exports = { listSuppliers, getSupplier, createSupplier, updateSupplier, setSupplierActive, project };
