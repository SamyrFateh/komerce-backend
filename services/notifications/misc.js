/**
 * @komerce-arch
 * @role          notification-misc
 * @domain        notification
 * @layer         service
 * @criticality   medium
 * @inputs        phone, message, event, order_id
 * @outputs       whatsapp_message
 * @depends       services/authkey-client.js, services/notifications/internals.js
 * @used-by       services/notification-service.js
 * @db-read       orders
 * @db-write      notification_log
 * @db-txn        notification_non_blocking
 * @doctrine      notification_non_bloquante
 * @impact-areas  customer-support, whatsapp
 * @version       2026-06
 */

'use strict';

const {
  log,
  callAuthKeyText,
  logNotification,
  suppressForSimulatedOrder,
  _alertNotificationFailure,
} = require('./internals');

// Legacy order-status and reminder callers converge on the current in-app
// milestone. They cannot send a repeated reminder or an external message.
const CLIENT_ORDER_EVENTS = new Set([
  'reminder_h12','reminder_h36','backorder_reminder','preparation','shipped',
  'in_transit','available','collected','partial_ship','exceptional_pickup_collected','backorder_cancelled',
]);
async function notifyText(phone, message, event, orderId = null) {
  if (CLIENT_ORDER_EVENTS.has(event)) {
    if (orderId) {
      try { await require('../client-notification-service').reconcileOrderForId(orderId); }
      catch (err) { log.error({err,order_id:orderId,event}, 'In-app notification projection deferred'); }
    }
    return { ok: true, skipped: true, reason: 'in_app_only' };
  }
  if (!phone || !message) {
    log.warn({ event, order_id: orderId }, '[notifyText] skipped: no phone or message');
    return { ok: false, reason: 'no_phone_or_message' };
  }

  try {
    if (typeof suppressForSimulatedOrder === 'function' && await suppressForSimulatedOrder(orderId, event)) return { ok: false, skipped: true, reason: 'simulation_scope' };
    const result = await callAuthKeyText({ mobile: phone, message });

    // orderId est un UUID (36 chars) — order_ref est désormais text (migration 089)
    // On le passe tel quel ; les callers qui ont la référence humaine doivent utiliser
    // logNotification() directement pour stocker la bonne valeur.
    await logNotification({
      orderRef: orderId || null,
      channel: 'whatsapp',
      event,
      recipient: phone,
      status: result.ok ? 'sent' : 'failed',
      detail: result.ok
        ? { messageId: result.messageId }
        : { error: result.error },
    });

    if (!result.ok) {
      log.warn({ event, phone, order_id: orderId, error: result.error }, '[notifyText] delivery failed');
    }

    return result;
  } catch (err) {
    log.error({ err, event, phone, order_id: orderId }, '[notifyText] error');
    _alertNotificationFailure({ event, orderId, error: err.message });
    return { ok: false, error: err.message };
  }
}

module.exports = { notifyText };
