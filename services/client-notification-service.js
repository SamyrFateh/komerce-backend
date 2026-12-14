/**
 * @komerce-arch
 * @role          client-notification-service
 * @domain        notification
 * @layer         service
 * @criticality   high
 * @inputs        confirmed business event, authenticated user
 * @outputs       idempotent in-app notification lifecycle
 * @depends       db.js
 * @used-by       services/order-status-machine.js, routes/client-notifications.js
 * @db-read       client_notifications, orders, relais
 * @db-write      client_notifications
 * @db-txn        best_effort_after_unwrapped_transition, read_reconciliation
 * @doctrine      DOCTRINE_NOTIFICATIONS_CLIENT_KOMERCE.md
 * @impact-areas  notifications, orders, boutique
 * @version       2026-08
 */

'use strict';

const db = require('../db');

const ORDER_MILESTONES = Object.freeze({
  cash_pending: {
    eventKey: 'order.cash_pending', severity: 'urgent',
    title: 'En attente de paiement au relais',
    message: (reference, relaisName) => `Commande ${reference} : rendez-vous ${relaisName ? 'au relais '+relaisName : 'dans votre relais'} pour régler votre commande en espèces et la confirmer.`,
  },
  pending: {
    eventKey: 'order.received', severity: 'important',
    title: 'Commande reçue',
    message: reference => `Commande ${reference} enregistrée. Consultez son suivi.`,
  },
  confirmed: {
    eventKey: 'order.payment_confirmed', severity: 'important',
    title: 'Paiement confirmé',
    message: reference => `Le paiement de la commande ${reference} est confirmé.`,
  },
  in_transit: {
    eventKey: 'order.in_transit', severity: 'important',
    title: 'Votre commande est en transit',
    message: reference => `Commande ${reference} : votre colis est en route vers le relais.`,
  },
  collected: {
    eventKey: 'order.collected', severity: 'important',
    title: 'Commande retirée',
    message: reference => `Commande ${reference} : le retrait a été enregistré.`,
  },
  cancelled: {
    eventKey: 'order.cancelled', severity: 'important',
    title: 'Commande annulée',
    message: reference => `Commande ${reference} annulée. Consultez le détail pour connaître la situation de votre paiement.`,
  },
  refunded: {
    eventKey: 'order.refunded', severity: 'important',
    title: 'Commande remboursée',
    message: reference => `Commande ${reference} remboursée. Consultez le détail.`,
  },
  preparation: {
    eventKey: 'order.preparation',
    severity: 'important',
    title: 'Votre commande est en préparation',
    message: reference => `Commande ${reference} : nous préparons votre colis.`,
  },
  shipped: {
    eventKey: 'order.shipped',
    severity: 'important',
    title: 'Votre commande a été expédiée',
    message: reference => `Commande ${reference} : votre colis est en route vers le relais.`,
  },
  available: {
    eventKey: 'order.pickup_ready',
    severity: 'urgent',
    title: 'Votre colis est disponible',
    message: (reference, relaisName) => relaisName
      ? `Commande ${reference} à retirer au relais ${relaisName}.`
      : `Commande ${reference} prête à être retirée au relais.`,
  },
});

const MILESTONE_EVENT_KEYS = Object.values(ORDER_MILESTONES).map(row => row.eventKey);
const PICKUP_READY_EVENT = ORDER_MILESTONES.available.eventKey;

async function emitOrderMilestone({ dbClient, status, userId, orderId, orderReference, relaisName = null }) {
  const milestone = status === 'pending' ? null : ORDER_MILESTONES[status];
  if (!milestone || !userId || !orderId || !orderReference) return null;
  const q = dbClient || db;
  await q.query(
    `UPDATE client_notifications
        SET status = 'resolved', resolved_at = COALESCE(resolved_at, NOW())
      WHERE user_id = $1 AND entity_type = 'order' AND entity_id = $2
        AND event_key = ANY($3::text[]) AND event_key <> $4 AND status = 'open'
        AND EXISTS (SELECT 1 FROM orders o WHERE o.user_id=$1 AND o.id=$2
                    AND (${CURRENT_EVENT_SQL})=$4)`,
    [userId, orderId, MILESTONE_EVENT_KEYS, milestone.eventKey]
  );
  const { rows } = await q.query(
    `INSERT INTO client_notifications (
       user_id, event_key, entity_type, entity_id, order_reference,
       severity, title, message, action_target, requires_ack
     ) SELECT $1, $2, 'order', $3, $4, $5, $6, $7, 'orders', TRUE
     WHERE EXISTS (SELECT 1 FROM orders o WHERE o.user_id=$1 AND o.id=$3
                   AND (${CURRENT_EVENT_SQL})=$2)
     ON CONFLICT (user_id, event_key, entity_type, entity_id) DO NOTHING
     RETURNING *`,
    [
      userId,
      milestone.eventKey,
      orderId,
      orderReference,
      milestone.severity,
      milestone.title,
      milestone.message(orderReference, relaisName),
    ]
  );
  return rows[0] || null;
}

async function emitPickupReady(options) {
  return emitOrderMilestone({ ...options, status: 'available' });
}

async function emitExceptional({
  dbClient, eventKey, userId, orderId, orderReference,
  title, message, severity = 'urgent',
}) {
  if (!/^order\.exception\.[a-z0-9_.-]+$/.test(String(eventKey || ''))) {
    throw new Error('[client-notifications] eventKey exceptionnel invalide');
  }
  if (!['important', 'urgent'].includes(severity)) {
    throw new Error('[client-notifications] severity exceptionnelle invalide');
  }
  if (!userId || !orderId || !orderReference || !title || !message) return null;
  const q = dbClient || db;
  const { rows } = await q.query(
    `INSERT INTO client_notifications (
       user_id, event_key, entity_type, entity_id, order_reference,
       severity, title, message, action_target, requires_ack
     ) VALUES ($1, $2, 'order', $3, $4, $5, $6, $7, 'orders', TRUE)
     ON CONFLICT (user_id, event_key, entity_type, entity_id) DO NOTHING
     RETURNING *`,
    [userId, eventKey, orderId, orderReference, severity, title, message]
  );
  return rows[0] || null;
}

// One projection of the CURRENT committed business state. Acknowledged rows
// are immutable for the event key. Reopening the app never reopens them.
const CURRENT_EVENT_SQL = `CASE
  WHEN o.status = 'pending' AND o.payment_mode = 'cash_relais' AND o.payment_status = 'pending' THEN 'order.cash_pending'
  WHEN o.status = 'pending' THEN 'order.received'
  WHEN o.status = 'confirmed' AND o.payment_status = 'paid' THEN 'order.payment_confirmed'
  WHEN o.status IN ('ordered', 'preparation') THEN 'order.preparation'
  WHEN o.status = 'shipped' THEN 'order.shipped'
  WHEN o.status = 'in_transit' THEN 'order.in_transit'
  WHEN o.status = 'available' THEN 'order.pickup_ready'
  WHEN o.status = 'collected' THEN 'order.collected'
  WHEN o.status = 'cancelled' THEN 'order.cancelled'
  WHEN o.status = 'refunded' THEN 'order.refunded'
  ELSE NULL END`;

async function reconcileOrderMilestonesForUser(userId, { dbClient, orderId = null } = {}) {
  const q = dbClient || db;
  const values = orderId ? [userId, MILESTONE_EVENT_KEYS, orderId] : [userId, MILESTONE_EVENT_KEYS];
  const scope = orderId ? ' AND o.id = $3' : '';
  await q.query(
    `UPDATE client_notifications n
        SET status = 'resolved', resolved_at = COALESCE(resolved_at, NOW())
       FROM orders o
      WHERE n.user_id = $1 AND o.user_id = $1
        AND n.entity_type = 'order' AND n.entity_id = o.id
        AND n.event_key = ANY($2::text[]) AND n.status = 'open'
        AND n.event_key IS DISTINCT FROM ${CURRENT_EVENT_SQL}${scope}`, values);
  // No historical terminal flood at rollout: a completed order without any
  // prior milestone is projected only by its actual post-commit hook.
  const terminalScope = orderId ? '' : `AND (o.status NOT IN ('collected','cancelled','refunded')
       OR EXISTS (SELECT 1 FROM client_notifications previous
         WHERE previous.user_id=o.user_id AND previous.entity_type='order'
           AND previous.entity_id=o.id AND previous.event_key=ANY($2::text[])))`;
  const literals = s => "'" + String(s).replace(/'/g, "''") + "'";
  const milestones = Object.values(ORDER_MILESTONES);
  const title = milestones.map(m => 'WHEN ' + literals(m.eventKey) + ' THEN ' + literals(m.title)).join(' ');
  const message = milestones.map(m => {
    const [before,after] = m.message('__REF__').split('__REF__');
    return 'WHEN '+literals(m.eventKey)+' THEN '+literals(before)+' || projection.reference || '+literals(after);
  }).join(' ');
  await q.query(
    `WITH projection AS (
       SELECT o.user_id, o.id, o.reference, r.name AS relais_name,
              ${CURRENT_EVENT_SQL} AS event_key
       FROM orders o LEFT JOIN relais r ON r.id=o.relais_id
       WHERE o.user_id=$1${scope} ${terminalScope}
     )
     INSERT INTO client_notifications (
       user_id,event_key,entity_type,entity_id,order_reference,
       severity,title,message,action_target,requires_ack
     )
     SELECT projection.user_id,projection.event_key,'order',projection.id,projection.reference,
       CASE WHEN projection.event_key IN ('order.cash_pending','order.pickup_ready') THEN 'urgent' ELSE 'important' END,
       CASE projection.event_key ${title} END,
       CASE WHEN projection.event_key='order.cash_pending' AND projection.relais_name IS NOT NULL
          THEN 'Commande ' || projection.reference || ' : rendez-vous au relais ' || projection.relais_name || ' pour régler votre commande en espèces et la confirmer.'
            WHEN projection.event_key='order.pickup_ready' AND projection.relais_name IS NOT NULL
          THEN 'Commande ' || projection.reference || ' à retirer au relais ' || projection.relais_name || '.'
            ELSE CASE projection.event_key ${message} END END,
       'orders',TRUE
     FROM projection WHERE projection.event_key IS NOT NULL AND projection.event_key=ANY($2::text[])
     ON CONFLICT (user_id,event_key,entity_type,entity_id) DO NOTHING`, values);
}

async function reconcileOrderForId(orderId, { dbClient } = {}) {
  if (!orderId) return;
  const q = dbClient || db;
  const {rows} = await q.query('SELECT user_id FROM orders WHERE id=$1', [orderId]);
  if (rows[0]?.user_id) await reconcileOrderMilestonesForUser(rows[0].user_id, { dbClient:q, orderId });
}

async function reconcilePickupReadyForUser(userId, options) {
  return reconcileOrderMilestonesForUser(userId, options);
}

async function listOpenForUser(userId, { dbClient } = {}) {
  const q = dbClient || db;
  await reconcileOrderMilestonesForUser(userId, { dbClient: q });
  const { rows } = await q.query(
    `SELECT id, event_key, severity, title, message, action_target,
            order_reference, requires_ack, created_at
       FROM client_notifications
      WHERE user_id = $1 AND status = 'open'
      ORDER BY CASE severity WHEN 'urgent' THEN 0 ELSE 1 END, created_at DESC
      LIMIT 20`,
    [userId]
  );
  return rows;
}

async function acknowledgeForUser(userId, notificationId, { dbClient } = {}) {
  const q = dbClient || db;
  const { rows } = await q.query(
    `UPDATE client_notifications
        SET status = 'acknowledged', acknowledged_at = COALESCE(acknowledged_at, NOW())
      WHERE id = $1 AND user_id = $2 AND status = 'open'
      RETURNING id, status, acknowledged_at`,
    [notificationId, userId]
  );
  return rows[0] || null;
}

async function resolveOrderMilestones(orderId, { dbClient } = {}) {
  const q = dbClient || db;
  const { rowCount } = await q.query(
    `UPDATE client_notifications
        SET status = 'resolved', resolved_at = COALESCE(resolved_at, NOW())
      WHERE entity_type = 'order' AND entity_id = $1 AND event_key = ANY($2::text[])
        AND status = 'open'`,
    [orderId, MILESTONE_EVENT_KEYS]
  );
  return rowCount;
}

async function resolvePickupForOrder(orderId, options) {
  return resolveOrderMilestones(orderId, options);
}

// A reply event is unique to the immutable message. It does not expose
// the conversation body through the global notification feed.
async function emitClientRequestReply({dbClient,userId,requestId,reference,messageId}) {
  const q=dbClient||db;
  const {rows}=await q.query(
    `INSERT INTO client_notifications
       (user_id,event_key,entity_type,entity_id,order_reference,severity,title,message,action_target,requires_ack)
     VALUES($1,$2,'client_request',$3,$4,'important','Réponse de votre conseiller','Une réponse est disponible dans votre conversation.','client_requests',TRUE)
     ON CONFLICT (user_id,event_key,entity_type,entity_id) DO NOTHING RETURNING id`,
    [userId,'client_request.reply.'+messageId,requestId,reference]);
  return rows[0]||null;
}

module.exports = {
  emitClientRequestReply,
  PICKUP_READY_EVENT,
  ORDER_MILESTONES,
  emitOrderMilestone,
  emitPickupReady,
  emitExceptional,
  reconcileOrderMilestonesForUser,
  reconcileOrderForId,
  reconcilePickupReadyForUser,
  listOpenForUser,
  acknowledgeForUser,
  resolveOrderMilestones,
  resolvePickupForOrder,
};
