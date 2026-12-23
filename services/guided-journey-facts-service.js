/**
 * @komerce-arch
 * @role          guided-journey-facts
 * @domain        orders
 * @layer         service
 * @criticality   medium
 * @inputs        authenticated actor, exact order reference
 * @outputs       counts and stages of one order journey; no customer data, no amount, no internal id
 * @depends       services/order-read-authorization.js
 * @used-by       routes/guided-journey.js
 * @db-read       orders, markets, order_items, order_status_history, cash_confirmation_controls, scans, pickup_client_session_items, international_shipment_events, international_shipment_relay_receipts, order_reference_unit_receipts, order_reference_unit_labels, hub_scan_label_box_scans, hub_physical_units, international_shipments, international_shipment_hub_units, purchase_orders, purchase_lines, purchase_order_authorizations
 * @db-write      none
 * @db-txn        none
 * @doctrine      read_only_projection, existing_order_read_authority, no_disclosure_on_refusal
 * @impact-areas  orders, recette
 * @version       2026-12
 */
'use strict';
const { isE2eTestAccount } = require('./simulation-visibility');

const { canReadOrder } = require('./order-read-authorization');

const REFERENCE = /^[A-Z]{2}-[A-Z0-9_-]{3,76}$/;
const STAGES = Object.freeze(['hub_ready', 'handed_over', 'forwarder_received', 'in_transit', 'arrived', 'customs_released', 'local_delivery', 'relay_received']);
const notFound = () => Object.assign(new Error('Commande introuvable.'), { status: 404, code: 'ORDER_NOT_FOUND' });

async function readFacts(db, orderId) {
  const { rows: [row] } = await db.query(
    `WITH items AS (
       SELECT id, quantity, fulfillment_source::text AS source FROM order_items WHERE order_id = $1
     ), pos AS (
       SELECT DISTINCT po.id, po.status::text AS status
         FROM purchase_lines pl JOIN purchase_orders po ON po.id = pl.purchase_order_id JOIN items i ON i.id = pl.order_item_id
        WHERE pl.cancelled_at IS NULL AND po.status::text <> 'cancelled'
     ), labels AS (
       SELECT u.ordinal, b.id AS box_id, b.state::text AS state
         FROM order_reference_unit_labels u
         LEFT JOIN hub_scan_label_box_scans x ON x.label_id = u.label_id AND x.removed_at IS NULL
         LEFT JOIN hub_physical_units b ON b.id = x.box_unit_id
        WHERE u.order_id = $1
     ), ships AS (
       SELECT DISTINCT s.id, s.stage::text AS stage
         FROM international_shipments s JOIN international_shipment_hub_units h ON h.shipment_id = s.id
        WHERE h.physical_unit_id IN (SELECT box_id FROM labels WHERE box_id IS NOT NULL)
     )
     SELECT (SELECT COALESCE(sum(quantity), 0)::int FROM items WHERE source = 'LOCAL_STOCK') AS local_units,
            (SELECT COALESCE(sum(quantity), 0)::int FROM items WHERE source IS DISTINCT FROM 'LOCAL_STOCK') AS import_units,
            (SELECT count(*)::int FROM order_reference_unit_receipts WHERE order_id = $1 AND local_scan_id IS NOT NULL AND shipment_receipt_id IS NULL) AS local_received,
            (SELECT count(*)::int FROM order_reference_unit_receipts WHERE order_id = $1 AND shipment_receipt_id IS NOT NULL) AS import_received,
            (SELECT count(*)::int FROM pos) AS purchase_orders,
            (SELECT count(*)::int FROM pos WHERE EXISTS (SELECT 1 FROM purchase_order_authorizations a WHERE a.purchase_order_id = pos.id AND a.authorization_type = 'purchase_commitment')) AS committed,
            (SELECT count(*)::int FROM pos WHERE status IN ('confirmed', 'shipped', 'hub_received')) AS confirmed,
            (SELECT count(*)::int FROM pos WHERE EXISTS (SELECT 1 FROM purchase_order_authorizations a WHERE a.purchase_order_id = pos.id AND a.authorization_type = 'supplier_payment')) AS settled,
            (SELECT count(*)::int FROM pos WHERE status = 'hub_received') AS received,
            (SELECT count(*)::int FROM labels WHERE state IN ('PACKED', 'DISPATCHED')) AS packed_units,
            (SELECT array_agg(stage) FROM ships) AS stages`,
    [orderId]
  );
  // Plusieurs expéditions : la moins avancée fait foi, sinon une branche en retard serait dite franchie.
  const ranks = (row.stages || []).map(stage => STAGES.indexOf(stage));
  const { stages, ...counts } = row;
  return { ...counts, stage: ranks.length && !ranks.includes(-1) ? STAGES[Math.min(...ranks)] : null };
}

/** Heure à laquelle chaque étape s'est achevée. Un métier et une heure, jamais une personne. */
async function readMoments(db, orderId) {
  const { rows: [row] } = await db.query(
    `WITH pos AS (
       SELECT DISTINCT po.id, po.created_at, po.confirmed_at, po.hub_received_at
         FROM purchase_lines pl JOIN purchase_orders po ON po.id = pl.purchase_order_id JOIN order_items i ON i.id = pl.order_item_id
        WHERE i.order_id = $1 AND pl.cancelled_at IS NULL AND po.status::text <> 'cancelled'
     ), boxed AS (
       SELECT x.box_unit_id, x.scanned_at FROM order_reference_unit_labels u
         JOIN hub_scan_label_box_scans x ON x.label_id = u.label_id AND x.removed_at IS NULL WHERE u.order_id = $1
     ), moves AS (
       SELECT e.shipment_id, e.to_stage::text AS stage, e.occurred_at FROM international_shipment_events e
        WHERE e.event_type = 'stage_changed' AND e.shipment_id IN (
          SELECT h.shipment_id FROM international_shipment_hub_units h WHERE h.physical_unit_id IN (SELECT box_unit_id FROM boxed))
     )
     SELECT (SELECT created_at FROM orders WHERE id = $1) AS boutique,
            COALESCE((SELECT max(confirmed_at) FROM cash_confirmation_controls WHERE order_id = $1),
                     (SELECT min(created_at) FROM order_status_history WHERE order_id = $1 AND status::text = 'confirmed')) AS encaisser,
            (SELECT max(created_at) FROM pos) AS achats,
            (SELECT max(a.decided_at) FROM purchase_order_authorizations a JOIN pos ON pos.id = a.purchase_order_id WHERE a.authorization_type = 'purchase_commitment') AS visa,
            (SELECT max(confirmed_at) FROM pos) AS fournisseur,
            (SELECT max(a.decided_at) FROM purchase_order_authorizations a JOIN pos ON pos.id = a.purchase_order_id WHERE a.authorization_type = 'supplier_payment') AS reglement,
            (SELECT max(hub_received_at) FROM pos) AS reception,
            (SELECT max(scanned_at) FROM boxed) AS kombox,
            (SELECT max(occurred_at) FROM moves WHERE stage = 'handed_over') AS depart,
            (SELECT max(occurred_at) FROM moves WHERE stage = 'arrived') AS transport,
            (SELECT max(occurred_at) FROM moves WHERE stage = 'local_delivery') AS douane,
            (SELECT max(s.created_at) FROM order_reference_unit_receipts r JOIN scans s ON s.id = r.local_scan_id WHERE r.order_id = $1) AS preparation,
            (SELECT max(q.received_at) FROM order_reference_unit_receipts r JOIN international_shipment_relay_receipts q ON q.id = r.shipment_receipt_id WHERE r.order_id = $1) AS "relais-reception",
            (SELECT max(s.created_at) FROM pickup_client_session_items p JOIN scans s ON s.id = p.collection_scan_id WHERE p.order_id = $1) AS remise`,
    [orderId]
  );
  return Object.fromEntries(Object.entries(row || {}).filter(([, at]) => at));
}

/** Le transitaire ne lit que ce qui lui a été remis ; tous les autres rôles suivent la règle de lecture existante. */
const mayRead = async (db, actor, order, facts) => actor?.role === 'agent_transitaire'
  ? STAGES.indexOf(facts.stage) >= STAGES.indexOf('handed_over')
  : canReadOrder(actor, order, db);

async function readGuidedJourney(db, { actor, reference }) {
  const ref = String(reference || '').trim().toUpperCase();
  if (!REFERENCE.test(ref)) throw notFound();
  const { rows: [order] } = await db.query(
    `SELECT o.id, o.reference, o.status::text AS status, o.payment_status::text AS payment_status, o.user_id, o.relais_id, o.market_id, o.simulation_scope, m.code AS market_code
       FROM orders o JOIN markets m ON m.id = o.market_id WHERE o.reference = $1`, [ref]
  );
  if (!order || actor?.role === 'client') throw notFound();
  const facts = await readFacts(db, order.id);
  if (!await mayRead(db, actor, order, facts)) throw notFound();
  return {
    reference: order.reference, market: { code: order.market_code },
    circuit: facts.local_units && facts.import_units ? 'mixte' : facts.local_units ? 'local' : 'hub',
    status: order.status, payment_status: order.payment_status,
    // Une commande simulée n'apparaît au comptoir que des comptes de recette : ne pas guider les autres vers une file vide.
    counter_visible: order.simulation_scope == null || await isE2eTestAccount(actor.id, db), facts, moments: await readMoments(db, order.id),
  };
}

module.exports = { readGuidedJourney, STAGES };
