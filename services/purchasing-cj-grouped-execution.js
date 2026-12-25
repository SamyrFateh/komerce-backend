/**
 * @komerce-arch
 * @role          grouped-cj-order-execution
 * @domain        purchasing
 * @layer         service
 * @criticality   high
 * @inputs        frozen authorized grouped PO, exact purchase line, canonical readiness, server execution context
 * @outputs       observed unpaid CJ order creation, durable native order identity
 * @depends       services/purchasing-grouped-service.js, services/procurement-execution-context.js, services/suppliers/procurement-execution-boundary.js, services/supplier-execution-persistence.js, services/hub-authorization-service.js
 * @used-by       services/purchasing-engagement-service.js
 * @db-read       purchase_orders, purchase_lines, orders, order_items, supplier_execution_orders, supplier_execution_events, purchase_order_authorizations
 * @db-write      supplier_execution_orders, supplier_execution_order_lines, supplier_execution_events, purchase_orders
 * @db-txn        owns_transaction
 * @doctrine      docs/doctrine/DOCTRINE_SUPPLIER_EXECUTION_PERSISTENCE.md, docs/doctrine/DOCTRINE_PROCUREMENT_FULFILLMENT.md
 * @impact-areas  purchasing, supplier-integration
 */
'use strict';
const { isDeepStrictEqual } = require('node:util');

// The caller passes the existing canonical services; no provider transport or new DB writer is introduced.
function assertPlan({ po, line, readiness, context }, fail) {
  const e = readiness?.preflight?.evidence;
  if (po.trigger_mode !== 'auto' || line.supplier_order_identity?.provider !== 'cj' ||
      !line.id || !line.product_sku_id || !line.supplier_unit_ref || !readiness?.ready ||
      readiness.provider !== 'cj' || !readiness.canonical_unit ||
      readiness.supplier_unit_ref !== line.supplier_unit_ref ||
      !isDeepStrictEqual(readiness.identity, line.supplier_order_identity) ||
      e?.auto_order_ready !== true || e.supplier_unit_ref !== line.supplier_unit_ref ||
      e.supplier_sku !== line.supplier_sku ||
      !Number.isSafeInteger(Number(line.quantity)) || Number(line.quantity) < 1 ||
      !Number.isFinite(Number(e.stock_available)) || Number(e.stock_available) < Number(line.quantity) ||
      !Number.isFinite(Number(line.supplier_unit_price)) || Number(line.supplier_unit_price) <= 0 ||
      readiness.money?.currency !== line.supplier_currency || e.currency !== line.supplier_currency ||
      Number(readiness.money?.unit_price) !== Number(line.supplier_unit_price) ||
      Number(e.unit_price) !== Number(line.supplier_unit_price)) {
    throw fail(409, 'CJ_GROUPED_EXACT_PLAN_REQUIRED', 'Identité, quantité ou prix CJ divergents de la ligne autorisée');
  }
  if (context.execution_key !== String(po.id) || context.order_number !== `KOM-PO-${po.id}` ||
      context.procurement_hub_ref !== po.procurement_hub_ref || !context.procurement_destination ||
      !context.certification_environment) {
    throw fail(409, 'CJ_GROUPED_CONTEXT_REQUIRED', 'Contexte fournisseur du Hub non configuré');
  }
  if (context.cj_execution_authorized !== true && context.env?.KOMERCE_CJ_AUTO_ORDER_ENABLED !== '1') {
    throw fail(409, 'CJ_EXECUTION_NOT_AUTHORIZED', 'Création CJ non autorisée par le runtime');
  }
}

async function transaction(client, work) {
  await client.query('BEGIN');
  try { const result = await work(); await client.query('COMMIT'); return result; }
  catch (err) { await client.query('ROLLBACK').catch(() => {}); throw err; }
}

async function executeGroupedCj(plan, deps) {
  const { db, fail, lockGroupedPo, assertCommitmentAuthorized, assertCommercialPurchaseItem,
    commercialRead, executeBoundary, adapters, persist, recordAmbiguity, hasBlockingAmbiguity } = deps;
  assertPlan(plan, fail);
  const { po, line, readiness, context, actorId } = plan;
  const id = String(po.id);
  // Hold a session advisory lock, not a SQL transaction, across the provider call.
  // The committed PO/authorization already exists and freezes line membership.
  const key = `komerce:grouped-cj-submit:${id}`;
  const client = await db.getClient();
  let locked = false, clientError = null;
  const onError = err => { clientError = err; };
  client.on?.('error', onError);
  try {
    const { rows: [lock] } = await client.query('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked', [key]);
    if (!lock?.locked) throw fail(409, 'CJ_EXECUTION_IN_PROGRESS', 'Exécution de cette PO déjà en cours');
    locked = true;
    await transaction(client, async () => {
      const current = await lockGroupedPo(client, id);
      if (current.trigger_mode !== 'auto' || current.supplier_id !== po.supplier_id || current.procurement_hub_ref !== po.procurement_hub_ref) {
        throw fail(409, 'CJ_GROUPED_PO_CHANGED', 'PO modifiée depuis sa préparation');
      }
      await assertCommitmentAuthorized(client, id);
      const { rows } = await commercialRead(client, `SELECT pl.id, pl.product_sku_id, pl.supplier_sku, pl.supplier_unit_ref,
        pl.supplier_order_identity, pl.quantity, pl.supplier_unit_price, pl.supplier_currency,
        oi.id AS commercial_item_id, o.id AS commercial_order_id, oi.fulfillment_source,
        o.status::text AS order_status, o.payment_status::text AS payment_status,
        to_jsonb(o)->>'payment_mode' AS payment_mode, NULLIF(to_jsonb(o)->>'simulation_scope','') AS simulation_scope
        FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id JOIN orders o ON o.id=oi.order_id
        WHERE pl.purchase_order_id=$1 AND pl.cancelled_at IS NULL ORDER BY pl.id
        FOR UPDATE OF pl FOR SHARE OF o,oi NOWAIT`, [id]);
      const currentLine = rows[0];
      if (rows.length !== 1 || currentLine.simulation_scope ||
          ['id','product_sku_id','supplier_sku','supplier_unit_ref','supplier_currency'].some(k => currentLine[k] !== line[k]) ||
          !isDeepStrictEqual(currentLine.supplier_order_identity, line.supplier_order_identity) ||
          Number(currentLine.quantity) !== Number(line.quantity) ||
          Number(currentLine.supplier_unit_price) !== Number(line.supplier_unit_price)) {
        throw fail(409, 'CJ_GROUPED_LINE_CHANGED', 'Ligne autorisée non concordante');
      }
      await assertCommercialPurchaseItem(client, currentLine);
      const existing = await client.query('SELECT id FROM supplier_execution_orders WHERE purchase_order_id=$1', [id]);
      if (existing.rows.length || await hasBlockingAmbiguity(client, { purchaseOrderId:id, provider:'cj' })) {
        throw fail(409, 'CJ_EXECUTION_REVIEW_REQUIRED', 'Exécution préexistante ou ambiguë bloquée : rapprochement nécessaire');
      }
      if (adapters.cj?.supports_idempotent_replay !== true) {
        throw fail(409, 'CJ_REPLAY_CAPABILITY_REQUIRED', 'Rejeu fournisseur non prouvé');
      }
    });
    if (clientError) throw clientError;
    const result = await executeBoundary({ identity:readiness.identity, quantity:Number(line.quantity),
      canonicalUnit:readiness.canonical_unit, preflight:readiness.preflight, context, adapters });
    const native = result?.result;
    if (!result?.crossed || result.place_order_invoked !== true || result.provider !== 'cj' ||
        native?.provider !== 'cj' || !native.supplier_order_id || native.order_number !== context.order_number ||
        native.commitment_verdict !== 'created_unpaid' || native.exact_vid_verified !== true ||
        native.exact_quantity_verified !== true || native.payment_invoked !== false || native.confirmation_invoked !== false) {
      if (result?.place_order_invoked === true) {
        await recordAmbiguity(client, { purchaseOrderId:id, provider:'cj', evidence:result.evidence || {}, replayBlocked:false });
      }
      throw fail(409, result?.reason || 'CJ_CREATE_READBACK_NOT_PROVEN', 'Création CJ non prouvée : PO non déclarée envoyée');
    }
    if (clientError) throw clientError;
    // Persist the native fact first. Only the same atomic commit may mark the PO sent.
    await transaction(client, async () => {
      const current = await lockGroupedPo(client, id, { requireDraft:false });
      const { rows } = await client.query('SELECT id FROM purchase_lines WHERE purchase_order_id=$1 AND id=$2 FOR UPDATE', [id,line.id]);
      if (rows.length !== 1 || current.trigger_mode !== 'auto') throw fail(409,'CJ_EXECUTION_MEMBERSHIP_CHANGED','Rapprochement de la création CJ requis');
      await persist(client, { purchaseOrderId:id, purchaseLineId:line.id, quantity:Number(line.quantity), provider:'cj',
        supplierOrderId:native.supplier_order_id, supplierOrderCode:native.supplier_order_code,
        providerStatus:native.readback_status, executionRecovery:native.execution_recovery });
      const changed = await client.query(`UPDATE purchase_orders SET status='notified', ordered_at=NOW(), updated_at=NOW(),
        sent_at=NOW(), sent_channel='api', sent_by=$2, supplier_order_id=$3
        WHERE id=$1 AND status='draft' AND supplier_order_id IS NULL RETURNING id`, [id,actorId,native.supplier_order_id]);
      if (changed.rows.length !== 1) throw fail(409,'CJ_EXECUTION_PO_STATE_CHANGED','Rapprochement de la création CJ requis');
      await require('./hub-opaque-labels').reservePurchaseOrderLabels(client, { purchaseOrderId:id, actorId });
    });
    return { place_order_invoked:true, supplier_order_id:native.supplier_order_id, payment_invoked:false, confirmation_invoked:false };
  } finally {
    if (locked) {
      try { const {rows:[r]}=await client.query('SELECT pg_advisory_unlock(hashtextextended($1, 0)) AS unlocked',[key]); if(!r?.unlocked) clientError=clientError||new Error('CJ_LOCK_RELEASE_FAILED'); }
      catch(err) { clientError=clientError||err; }
    }
    client.removeListener?.('error',onError);
    client.release(clientError || undefined);
  }
}
module.exports={ executeGroupedCj };
