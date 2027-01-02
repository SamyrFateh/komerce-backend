/**
 * @komerce-arch
 * @role          creator-qualification-service
 * @domain        catalog
 * @layer         service
 * @criticality   high
 * @inputs        actor_marche_resolu_serveur, draft_id, supplier_id, product_ref, motif
 * @outputs       qualification_row
 * @depends       db.js, services/market-supplier-service.js
 * @used-by       routes/market-delegation-supplier.js
 * @db-read       creator_supplier_qualifications, creator_profiles, product_sheet_drafts, suppliers, products
 * @db-write      creator_supplier_qualifications
 * @db-txn        une transaction à l'activation
 * @doctrine      market_authority_only, activation_requires_native_approval, revoke_not_delete, fail_closed
 * @impact-areas  catalog, market-delegation
 * @version       2027-01
 */
'use strict';

const db = require('../db');
const suppliers = require('./market-supplier-service');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (status, message, code) => Object.assign(new Error(message), { status, code });

/** Brouillon d'un créateur actif de ce marché, citant son propre fournisseur actif. Sinon refus. */
async function checkDraft(actor, draftId, supplierId) {
  const authz = await suppliers.authorize(db, actor);
  const { rows: [row] } = UUID.test(String(draftId)) && UUID.test(String(supplierId)) ? await db.query(
    `SELECT d.created_by AS creator_user_id FROM product_sheet_drafts d
       JOIN creator_profiles c ON c.user_id = d.created_by AND c.market_id = d.destination_market_id AND c.revoked_at IS NULL
       JOIN suppliers s ON s.id = $2 AND s.created_by = d.created_by AND s.owner_market_id = d.destination_market_id AND s.is_active = TRUE AND s.deleted_at IS NULL
      WHERE d.id = $1 AND d.destination_market_id = $3 AND d.payload #>> '{fields,supplier_id}' = $2::text`,
    [draftId, supplierId, authz.market_id]) : { rows: [] };
  if (!row) throw fail(409, 'Cette fiche de créateur ne correspond pas à ce fournisseur.', 'creator_draft_mismatch');
  return { creatorUserId: row.creator_user_id, supplierId, marketId: authz.market_id };
}

/** Premier produit d'un couple créateur–fournisseur : en attente, sans effet. Rejouable. */
async function request(actor, checked, productRef) {
  const key = [checked.creatorUserId, checked.supplierId, checked.marketId];
  const { rows: [created] } = await db.query(
    `INSERT INTO creator_supplier_qualifications (creator_user_id, supplier_id, market_id, product_id, requested_by)
     SELECT $1, $2, $3, p.id, $5 FROM products p WHERE p.product_ref = $4
     ON CONFLICT (creator_user_id, supplier_id, market_id) WHERE status IN ('PENDING','ACTIVE') DO NOTHING
     RETURNING id, status`, [...key, productRef, actor.actorUserId]);
  if (created) return created;
  const { rows: [open] } = await db.query(
    `SELECT id, status FROM creator_supplier_qualifications
      WHERE creator_user_id = $1 AND supplier_id = $2 AND market_id = $3 AND status IN ('PENDING','ACTIVE')`, key);
  return open || null;
}

/** N'active que sur le fait natif : le produit lié est approuvé. Une ligne retirée ne revient jamais. */
async function activate(actor, productRef) {
  const authz = await suppliers.authorize(db, actor);
  return db.withTransaction(async client => {
    const { rows } = await client.query(
      `SELECT q.id FROM creator_supplier_qualifications q JOIN products p ON p.id = q.product_id
        WHERE p.product_ref = $1 AND q.market_id = $2 AND q.status = 'PENDING' AND q.creator_user_id <> $3
          AND p.lifecycle_status = 'active' AND p.is_active = TRUE AND p.quality_validated = TRUE
        FOR UPDATE OF q`, [productRef, authz.market_id, actor.actorUserId]);
    if (!rows.length) return null;
    const { rows: [done] } = await client.query(
      `UPDATE creator_supplier_qualifications SET status = 'ACTIVE', decided_by = $2, decided_at = now()
        WHERE id = $1 AND status = 'PENDING' RETURNING id, status`, [rows[0].id, actor.actorUserId]);
    return done || null;
  });
}

/** Bloque les publications suivantes ; ne touche ni produits, ni commandes, ni gains. */
async function revoke(actor, id, reason) {
  const authz = await suppliers.authorize(db, actor);
  const why = String(reason || '').trim();
  if (!why || why.length > 300) throw fail(422, 'Indiquez le motif du retrait.', 'creator_qualification_reason_required');
  const { rows: [row] } = UUID.test(String(id)) ? await db.query(
    `UPDATE creator_supplier_qualifications SET status = 'REVOKED', revoked_by = $3, revoked_at = now(), revoke_reason = $4
      WHERE id = $1 AND market_id = $2 AND status IN ('PENDING','ACTIVE') RETURNING id, status`,
    [id, authz.market_id, actor.actorUserId, why]) : { rows: [] };
  if (!row) throw fail(404, 'Qualification introuvable.', 'creator_qualification_not_found');
  return row;
}

module.exports = { checkDraft, request, activate, revoke };
