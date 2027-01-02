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
 * @db-read       creator_supplier_qualifications, creator_profiles, product_sheet_drafts, suppliers, products, product_suppliers, supplier_local_offers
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
// Drapeau fermé : aucun visa ne naît ni ne s'active. Le retrait reste toujours possible.
const enabled = () => process.env.CREATOR_PROFILE_ENABLED === 'true';
// Preuve native que CE produit vient de CE fournisseur.
const LINKED = `(EXISTS (SELECT 1 FROM product_suppliers ps WHERE ps.product_id = p.id AND ps.supplier_id = s.id AND ps.is_active = TRUE AND ps.deleted_at IS NULL)
  OR EXISTS (SELECT 1 FROM supplier_local_offers o WHERE o.product_id = p.id AND o.supplier_id = s.id AND o.market_id = s.owner_market_id AND o.status = 'APPROVED'))`;

/** Brouillon d'un créateur actif de ce marché, citant son propre fournisseur actif. Sinon refus. */
async function checkDraft(actor, draftId, supplierId) {
  if (!enabled()) return null;
  const authz = await suppliers.authorize(db, actor);
  const { rows: [row] } = UUID.test(String(draftId)) && UUID.test(String(supplierId)) ? await db.query(
    `SELECT d.created_by AS creator_user_id FROM product_sheet_drafts d
       JOIN creator_profiles c ON c.user_id = d.created_by AND c.market_id = d.destination_market_id AND c.revoked_at IS NULL
       JOIN suppliers s ON s.id = $2 AND s.created_by = d.created_by AND s.owner_market_id = d.destination_market_id AND s.is_active = TRUE AND s.deleted_at IS NULL
      WHERE d.id = $1 AND d.destination_market_id = $3 AND d.payload #>> '{fields,supplier_id}' = $2::text`,
    [draftId, supplierId, authz.market_id]) : { rows: [] };
  if (!row) throw fail(409, 'Cette fiche de créateur ne correspond pas à ce fournisseur.', 'creator_draft_mismatch');
  if (row.creator_user_id === actor.actorUserId) throw fail(403, 'Vous ne pouvez pas viser votre propre fiche.', 'creator_self_approval');
  return { draftId, creatorUserId: row.creator_user_id, supplierId, marketId: authz.market_id };
}

/** Premier produit d'un couple créateur–fournisseur : en attente, sans effet. Rejouable. */
async function request(actor, checked, productRef) {
  const key = [checked.creatorUserId, checked.supplierId, checked.marketId];
  const { rows: [created] } = await db.query(
    `INSERT INTO creator_supplier_qualifications (creator_user_id, supplier_id, market_id, product_id, requested_by, draft_id)
     SELECT $1, $2, $3, p.id, $5, $6 FROM products p WHERE p.product_ref = $4
     ON CONFLICT (creator_user_id, supplier_id, market_id) WHERE status IN ('PENDING','ACTIVE') DO NOTHING
     RETURNING id, status`, [...key, productRef, actor.actorUserId, checked.draftId]);
  if (created) return created;
  const { rows: [open] } = await db.query(
    `SELECT id, status FROM creator_supplier_qualifications
      WHERE creator_user_id = $1 AND supplier_id = $2 AND market_id = $3 AND status IN ('PENDING','ACTIVE')`, key);
  return open || null;
}

/** Reprise après une panne : rattache le produit DÉJÀ créé, sans jamais en recréer un. */
async function resume(actor, { draftId, supplierId, productRef }) {
  const checked = await checkDraft(actor, draftId, supplierId);
  if (!checked) throw fail(409, 'Le profil Créateur est fermé.', 'creator_profile_closed');
  const { rows } = await db.query(
    `SELECT 1 FROM products p JOIN suppliers s ON s.id = $2 WHERE p.product_ref = $1 AND ${LINKED}`, [productRef, checked.supplierId]);
  if (!rows.length) throw fail(409, 'Ce produit ne vient pas de ce fournisseur.', 'creator_product_mismatch');
  return request(actor, checked, productRef);
}

/** N'active que sur le fait natif : le produit lié est approuvé. Une ligne retirée ne revient jamais. */
async function activate(actor, productRef) {
  if (!enabled()) return null;
  const authz = await suppliers.authorize(db, actor);
  return db.withTransaction(async client => {
    const { rows } = await client.query(
      `SELECT q.id FROM creator_supplier_qualifications q JOIN products p ON p.id = q.product_id
         JOIN creator_profiles c ON c.user_id = q.creator_user_id AND c.market_id = q.market_id AND c.revoked_at IS NULL
         JOIN suppliers s ON s.id = q.supplier_id AND s.created_by = q.creator_user_id AND s.owner_market_id = q.market_id AND s.is_active = TRUE AND s.deleted_at IS NULL
        WHERE p.product_ref = $1 AND q.market_id = $2 AND q.status = 'PENDING' AND q.creator_user_id <> $3
          AND p.lifecycle_status = 'active' AND p.is_active = TRUE AND p.quality_validated = TRUE
          AND ${LINKED}
        FOR UPDATE OF q FOR SHARE OF c, s`, [productRef, authz.market_id, actor.actorUserId]);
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

module.exports = { checkDraft, request, resume, activate, revoke };
