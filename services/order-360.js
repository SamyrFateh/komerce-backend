/**
 * @komerce-arch
 * @role          canonical-order-360-service
 * @domain        admin-dashboard
 * @layer         service
 * @criticality   high
 * @inputs        server_resolved_order, projection_options
 * @outputs       order_360_projection, authorized_purchasing_projection, authorized_costs_projection, logistics_control_position
 * @depends       db, logistics-control-chain-projection, order-reference-v2, services/dashboard-finance-canonical.js, services/relay-collect-amount.js
 * @used-by       routes/admin-order-360.js
 * @db-read       order_reference_units, orders, users, relais, markets, order_items, products, parcels, parcel_items, order_status_history, scans, order_incidents, order_comments, client_notifications, invoices, transaction_documents, purchase_orders, purchase_lines, suppliers
 * @db-write      none
 * @db-txn        none
 * @doctrine      entity_360_reunites_without_recomputing, server_market_scope_is_authority
 * @impact-areas  admin-dashboard, orders, logistics, notifications, documents, finance, purchasing, market-authorization
 * @version       2026-10
 */

'use strict';

const db = require('../db');
const { resolveBusinessTimezone } = require('./market-business-day');
const controlChain = require('./logistics-control-chain-projection');
const financeCanonical = require('./dashboard-finance-canonical');
const { resolveCollectAmount } = require('./relay-collect-amount');
const referenceV2 = require('./order-reference-v2');

const ORDER_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/;

function normalizeReference(value) {
  const reference = String(value || '').trim();
  return ORDER_REFERENCE.test(reference) ? reference : null;
}

async function resolveOrder(reference) {
  const normalized = normalizeReference(reference);
  if (!normalized) return { invalid: true, order: null };

  const { rows } = await db.query(`
    SELECT
      o.id, o.reference, o.market_id, o.user_id,
      o.status::text AS status,
      o.payment_status::text AS payment_status,
      o.payment_mode::text AS payment_mode,
      o.total_kmf, o.display_total_amount, o.display_currency,
      o.destination_island, o.routing_mode, o.transit_hub,
      o.created_at, o.updated_at, o.simulation_scope,
      u.full_name AS customer_name, u.email AS customer_email, u.phone AS customer_phone,
      r.name AS relais_name, r.address AS relais_address, r.phone AS relais_phone,
      r.island AS relais_island,
      m.code AS market_code, m.name AS market_name, m.currency AS market_currency, m.business_timezone AS market_timezone
    FROM orders o
    LEFT JOIN users u ON u.id = o.user_id
    LEFT JOIN relais r ON r.id = o.relais_id
    LEFT JOIN markets m ON m.id = o.market_id
    WHERE UPPER(o.reference) = UPPER($1)
    LIMIT 1
  `, [normalized]);

  return { invalid: false, order: rows[0] || null };
}

function publicOrder(order) {
  // Le pivot KMF n'est pas le prix d'achat affichable sur les marchés XAF.
  // Reprendre uniquement le snapshot client conservé à la commande (fail-closed).
  const marketTotal = resolveCollectAmount({
    total_kmf: order.total_kmf,
    display_total_amount: order.display_total_amount,
    display_currency: order.display_currency,
    market_currency: order.market_currency,
  });
  return Object.freeze({
    reference: order.reference,
    ...referenceV2.orderProjection(order.reference),
    status: order.status,
    // Commande de recette (RCT1) : ouverte par référence, jamais masquée, toujours marquée.
    simulation_scope: order.simulation_scope || null,
    payment: Object.freeze({
      status: order.payment_status,
      mode: order.payment_mode,
      total_kmf: Number(order.total_kmf) || 0, // pivot comptable, jamais étiqueté XAF
      market_total: marketTotal.amount,
      market_currency: marketTotal.currency,
      market_total_available: marketTotal.available,
    }),
    destination: Object.freeze({
      island: order.destination_island || null,
      routing_mode: order.routing_mode || null,
      transit_hub: order.transit_hub || null,
      relais: Object.freeze({
        name: order.relais_name || null,
        address: order.relais_address || null,
        phone: order.relais_phone || null,
        island: order.relais_island || null,
      }),
    }),
    customer: Object.freeze({
      name: order.customer_name || null,
      email: order.customer_email || null,
      phone: order.customer_phone || null,
    }),
    market: Object.freeze({
      code: order.market_code || null,
      name: order.market_name || null,
      currency: order.market_currency || null,
    }),
    business_timezone: resolveBusinessTimezone({ code: order.market_code, business_timezone: order.market_timezone }).timezone,
    created_at: order.created_at,
    updated_at: order.updated_at,
  });
}

// La projection Finance porte l'identifiant interne de la commande : il n'est jamais publié par Commande 360.
function publicCosts(costing) {
  if (!costing) return null;
  const { order_id: _internalOrderId, ...visible } = costing;
  return Object.freeze(visible);
}

function publicControlPosition(position, { includePurchasing = false } = {}) {
  if (!position) return null;
  const envelope = position.envelope || { type: 'ORDER', refs: [] };
  const refs = envelope.type === 'PURCHASE_ORDER' && !includePurchasing
    ? []
    : toSafeRefs(envelope.refs);

  return Object.freeze({
    stage: position.stage || null,
    health: position.health || 'GREEN',
    exception: position.exception ? Object.freeze({
      code: position.exception.code || null,
      summary: position.exception.summary || null,
      owner_role: position.exception.owner_role || null,
    }) : null,
    envelope: Object.freeze({
      type: envelope.type || 'ORDER',
      refs: Object.freeze(refs),
    }),
    split: position.split === true,
  });
}

function toSafeRefs(value) {
  return Array.isArray(value) ? value.filter(Boolean).map(String) : [];
}

async function loadOrder360(order, { includePurchasing = false, includeCosts = false } = {}) {
  if (!order || !order.id) throw new Error('order_360_resolved_order_required');
  const marketPurchasing = includePurchasing === 'market';
  const readPurchasing = includePurchasing === true || marketPurchasing;

  const orderId = order.id;
  const [itemsResult, parcelsResult, parcelItemsResult, historyResult, scansResult,
    incidentsResult, commentsResult, notificationsResult, invoicesResult, documentsResult, purchasingResult, controlPosition] = await Promise.all([
    db.query(`
      SELECT oi.id, oi.product_id, oi.quantity, oi.price_kmf,
             p.product_ref, p.name AS product_name, p.category, p.image_url
      FROM order_items oi
      LEFT JOIN products p ON p.id = oi.product_id
      WHERE oi.order_id = $1::uuid
      ORDER BY oi.created_at ASC
    `, [orderId]),
    db.query(`
      SELECT p.id, p.reference, p.reference AS tracking_number, p.status::text AS status,
             p.type, p.weight_kg, p.created_at, p.prepared_at, p.shipped_at, p.updated_at
      FROM parcels p
      WHERE p.order_id = $1::uuid AND p.status != 'cancelled'
      ORDER BY p.created_at ASC
    `, [orderId]),
    db.query(`
      SELECT pi.parcel_id, pi.order_item_id, pi.quantity, pr.name AS product_name
      FROM parcel_items pi
      JOIN parcels pa ON pa.id = pi.parcel_id
      LEFT JOIN order_items oi ON oi.id = pi.order_item_id
      LEFT JOIN products pr ON pr.id = oi.product_id
      WHERE pa.order_id = $1::uuid AND pa.status != 'cancelled'
      ORDER BY pa.created_at ASC, pi.id ASC
    `, [orderId]),
    db.query(`
      SELECT h.status::text AS status, h.note, h.created_at, u.full_name AS changed_by_name
      FROM order_status_history h
      LEFT JOIN users u ON u.id = h.changed_by
      WHERE h.order_id = $1::uuid
      ORDER BY h.created_at DESC
    `, [orderId]),
    db.query(`
      SELECT s.step, s.notes, s.created_at, u.full_name AS scanned_by_name
      FROM scans s
      LEFT JOIN users u ON u.id = s.scanned_by
      WHERE s.order_id = $1::uuid
      ORDER BY s.created_at DESC
    `, [orderId]),
    db.query(`
      SELECT i.type, i.description, i.priority, i.status, i.created_at,
             i.resolved_at, i.resolution_note,
             COALESCE(u.full_name, i.reporter_name) AS reporter_name
      FROM order_incidents i
      LEFT JOIN users u ON u.id = i.reporter_id
      WHERE i.order_id = $1::uuid
      ORDER BY i.created_at DESC
    `, [orderId]),
    db.query(`
      SELECT c.author_name, c.author_role, c.text, c.created_at
      FROM order_comments c
      WHERE c.order_id = $1::uuid
      ORDER BY c.created_at DESC
      LIMIT 50
    `, [orderId]),
    db.query(`
      SELECT event_key, severity, title, message, status,
             created_at, acknowledged_at, resolved_at
      FROM client_notifications
      WHERE entity_type = 'order' AND entity_id = $1::uuid
      ORDER BY created_at DESC
    `, [orderId]),
    db.query(`
      SELECT invoice_number, payment_status, delivered_via, delivered_at, created_at
      FROM invoices
      WHERE order_id = $1::uuid
      ORDER BY created_at DESC
    `, [orderId]),
    db.query(`
      SELECT document_type, reference, status, file_url, issued_at
      FROM transaction_documents
      WHERE order_id = $1::uuid
      ORDER BY issued_at DESC
    `, [orderId]),
    readPurchasing
      ? db.query(`
          SELECT po.id, po.status::text AS status, po.procurement_hub_ref,
                 po.supplier_order_id, po.created_at, po.updated_at,
                 s.name AS supplier_name, s.platform AS supplier_platform
            FROM purchase_orders po
            JOIN suppliers s ON s.id = po.supplier_id
           WHERE (po.order_id = $1::uuid
              OR EXISTS (
                   SELECT 1
                     FROM purchase_lines pl
                     JOIN order_items poi ON poi.id = pl.order_item_id
                    WHERE pl.purchase_order_id = po.id
                      AND poi.order_id = $1::uuid
                 ))
             ${marketPurchasing ? 'AND po.market_id = $2::uuid' : ''}
           ORDER BY po.created_at ASC, po.id ASC
        `, marketPurchasing ? [orderId, order.market_id] : [orderId])
      : Promise.resolve({ rows: [] }),
    controlChain.getOrderControlSnapshot(order),
  ]);

  const parcelItemsByParcel = new Map();
  for (const row of parcelItemsResult.rows) {
    const bucket = parcelItemsByParcel.get(row.parcel_id) || [];
    bucket.push(Object.freeze({ product_name: row.product_name || null, quantity: Number(row.quantity) || 0 }));
    parcelItemsByParcel.set(row.parcel_id, bucket);
  }

  const parcels = parcelsResult.rows.map(row => {
    const parcelItems = parcelItemsByParcel.get(row.id) || [];
    return Object.freeze({
      reference: row.reference,
      tracking_number: row.tracking_number || null,
      status: row.status,
      type: row.type || null,
      weight_kg: row.weight_kg == null ? null : Number(row.weight_kg),
      items_quantity: parcelItems.reduce((sum, item) => sum + item.quantity, 0),
      created_at: row.created_at,
      prepared_at: row.prepared_at,
      shipped_at: row.shipped_at,
      updated_at: row.updated_at,
      items: Object.freeze(parcelItems),
    });
  });

  // Only sold-unit ordinals persisted at checkout; no inference from parcel quantities.
  const isV2 = referenceV2.isOrderReference(order.reference);
  const unitsByItem = new Map();
  if (isV2) {
    const { rows } = await db.query('SELECT order_item_id,ordinal FROM order_reference_units WHERE order_id=$1 ORDER BY ordinal', [orderId]);
    for (const unit of rows) {
      const key = String(unit.order_item_id);
      if (!unitsByItem.has(key)) unitsByItem.set(key, []);
      unitsByItem.get(key).push(Object.freeze(referenceV2.projectUnit(order.reference, unit.ordinal)));
    }
  }
  const items = itemsResult.rows.map(row => Object.freeze({
    ...(isV2 ? { article_references: Object.freeze(unitsByItem.get(String(row.id)) || []) } : {}),
    product_ref: row.product_ref || null,
    product_name: row.product_name || null,
    category: row.category || null,
    quantity: Number(row.quantity) || 0,
    unit_price_kmf: Number(row.price_kmf) || 0,
    image_url: row.image_url || null,
  }));

  const incidents = incidentsResult.rows.map(row => Object.freeze({
    type: row.type,
    description: row.description || null,
    priority: row.priority,
    status: row.status,
    reporter: row.reporter_name || null,
    created_at: row.created_at,
    resolved_at: row.resolved_at,
    resolution_note: row.resolution_note || null,
  }));

  const notifications = notificationsResult.rows.map(row => Object.freeze({
    event_key: row.event_key,
    severity: row.severity,
    title: row.title,
    message: row.message,
    status: row.status,
    created_at: row.created_at,
    acknowledged_at: row.acknowledged_at,
    resolved_at: row.resolved_at,
  }));

  const documents = documentsResult.rows.map(row => Object.freeze({
    document_type: row.document_type,
    reference: row.reference,
    status: row.status,
    file_url: row.file_url || null,
    issued_at: row.issued_at,
  }));

  const openIncidents = incidents.filter(row => !['resolved', 'closed'].includes(row.status)).length;
  const totalQuantity = items.reduce((sum, row) => sum + row.quantity, 0);
  const purchaseOrders = purchasingResult.rows.map(row => Object.freeze({
    id: row.id,
    status: row.status,
    supplier_name: row.supplier_name || null,
    supplier_platform: row.supplier_platform || null,
    ...(marketPurchasing ? {} : {
      procurement_hub_ref: row.procurement_hub_ref || null,
      supplier_order_id: row.supplier_order_id || null,
    }),
    created_at: row.created_at,
    updated_at: row.updated_at,
  }));

  return Object.freeze({
    order: publicOrder(order),
    control_position: publicControlPosition(controlPosition, { includePurchasing: includePurchasing === true }),
    summary: Object.freeze({
      items: items.length,
      quantity: totalQuantity,
      parcels: parcels.length,
      // Filiation Hub (L9b) : articles de la commande couverts par au moins un colis actif — lu depuis parcel_items, jamais recalculé ailleurs.
      items_assigned: new Set(parcelItemsResult.rows.map(row => row.order_item_id).filter(Boolean)).size,
      open_incidents: openIncidents,
      notifications: notifications.length,
      documents: documents.length,
    }),
    items: Object.freeze(items),
    parcels: Object.freeze(parcels),
    history: Object.freeze(historyResult.rows.map(row => Object.freeze({
      status: row.status, note: row.note || null, changed_by: row.changed_by_name || null, created_at: row.created_at,
    }))),
    scans: Object.freeze(scansResult.rows.map(row => Object.freeze({
      step: row.step, notes: row.notes || null, scanned_by: row.scanned_by_name || null, created_at: row.created_at,
    }))),
    incidents: Object.freeze(incidents),
    comments: Object.freeze(commentsResult.rows.map(row => Object.freeze({
      author: row.author_name || row.author_role || null,
      role: row.author_role || null,
      text: row.text,
      created_at: row.created_at,
    }))),
    notifications: Object.freeze(notifications),
    invoices: Object.freeze(invoicesResult.rows.map(row => Object.freeze({
      invoice_number: row.invoice_number,
      payment_status: row.payment_status,
      delivered_via: row.delivered_via || null,
      delivered_at: row.delivered_at,
      created_at: row.created_at,
    }))),
    documents: Object.freeze(documents),
    // Coûts & écarts : projection Finance canonique d'une seule commande, jamais recalculée ici. Présente seulement
    // pour un acteur autorisé finance.read ; null = non applicable (commande annulée/remboursée).
    ...(includeCosts ? { costs: publicCosts(await financeCanonical.getOrderCosting(order.id)) } : {}),
    ...(readPurchasing ? {
      purchasing: Object.freeze({
        read_only: marketPurchasing,
        purchase_orders: Object.freeze(purchaseOrders),
      }),
    } : {}),
    data_quality: Object.freeze({
      generated_at: new Date().toISOString(),
      source_tables: Object.freeze([
        'orders', 'order_items', 'products', 'parcels', 'parcel_items',
        ...(isV2 ? ['order_reference_units'] : []),
        'order_status_history', 'scans', 'order_incidents', 'order_comments',
        'client_notifications', 'invoices', 'transaction_documents',
        ...(readPurchasing ? ['purchase_orders', 'purchase_lines', 'suppliers'] : []),
      ]),
    }),
  });
}

module.exports = { ORDER_REFERENCE, normalizeReference, resolveOrder, publicOrder, publicControlPosition, loadOrder360 };
