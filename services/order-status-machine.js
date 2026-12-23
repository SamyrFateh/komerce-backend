/**
 * @komerce-arch
 * @role          order-status-state-machine
 * @domain        orders
 * @layer         machine
 * @criticality   critical
 * @inputs        order_id, current_status, target_status, actor, reason
 * @outputs       validated_transition, order_history, side_effects
 * @depends       db.js, services/client-notification-service.js, services/pickup-secret-service.js
 * @used-by       order-payment-confirmation.js, routes/orders.js, routes/admin/system.js, routes/orders/cancel.js, routes/orders/status.js, routes/parcel-api-v2/helpers.js, routes/pickup-secret.js, routes/transitaire-api.js, services/admin-order-refund.js, services/cash-reminder-service.js, services/g6-hub-recipe-closure.js, services/hub-v1-fixture-payment.js, services/local-relay-receipt-service.js, services/operations-workspace.js, services/order-checkout-persistence.js, services/order-payment-confirmation.js, services/parcel-auto-create-service.js, services/parcel-operations.js, services/paypal-refund-authority.js, services/pickup-collection-recorder.js, services/pickup-collection-service.js, services/purchasing-completion-service.js, services/qr-collection-core.js, services/relay-parcel-item-reconciliation.js, services/sav-replacement-order.js, services/scan-engine.js, services/scan-operations.js, services/simulator/state-advancer.js, services/stripe-refund-authority.js, utils/orderParcelLinkRules.js, utils/parcelSync.js
 * @used-by-note  cancellation-flows, admin-flows
 * @db-read       international_shipment_relay_receipts, order_items, orders, products, relais, scans, wallet_transactions, wallets
 * @db-write      order_items, order_status_history, orders
 * @db-write-via:pickup-secret-service pickup_reveal_codes
 * @db-write-via:customs-shipment-service customs_shipments
 * @db-write-via:product-admin-service products, product_variants
 * @db-txn        single_status_transition_gate, append_history_before_side_effects
 * @doctrine      status_transition_source_unique, payment_to_stock_single_entry, annulation_tracee
 * @impact-areas  orders, payments, stock, wallet, sourcing, notifications, dashboards
 * @version       2026-09
 */

/**
 * KOMERCE — Order Status Machine (services/order-status-machine.js) — v1.4 (pending status)
 *
 * ╔══════════════════════════════════════════════════════════════════════╗
 * ║  SINGLE SOURCE OF TRUTH for all order status transitions.          ║
 * ║                                                                      ║
 * ║  Architectural decisions D1/D2: every status change MUST go here.  ║
 * ╚══════════════════════════════════════════════════════════════════════╝
 *
 * v1.4 — Ajout du statut 'pending' :
 *   - pending   = commande créée, en attente de paiement
 *   - confirmed = paiement reçu (cash OU Stripe), prêt pour CT
 *   - ordered   = commande passée chez le fournisseur
 *
 * Sources:
 *   'patch'  — Admin/agent manually changes status via PATCH
 *   'scan'   — Scan-triggered via parcelSync (forward-only via isForwardTransition)
 *   'system' — Auto-transition (wallet 100%, auto-ordered after payment)
 *   'stripe_webhook' — Webhook Stripe (pending → confirmed)
 *   'cash_confirm'   — Agent relais confirme cash (pending → confirmed)
 *   'wallet_full_payment' — Wallet couvre 100% de la commande (pending → confirmed)
 *   'paypal_capture' — Capture PayPal confirmée (pending → confirmed) — migration 079
 *   'mobile_money_orange_money' — Orange Money confirmé par relecture provider
 *   'mobile_money_mtn_momo' — MTN MoMo confirmé par relecture provider
 *   'mobile_money_kartapay' — KartaPay confirmé par relecture provider
 *
 * Guarantees (D6):
 *   - Every transition inserts into order_status_history
 *   - Timestamps are set ONCE (COALESCE — never overwritten)
 *   - Forward-only for scan/system (idempotent, never goes backward)
 */

'use strict';

const db = require('../db');
const log = require('../utils/logger').child({ module: 'order-status-machine' });
const { adjustStock } = require('./product-admin-service');
const { sourceStatusesFor, sqlGuard } = require('./payment-status-validator');
const clientNotifications = require('./client-notification-service');
const { consumeAllocationsForOrder, releaseAllocationsForOrder } = require('./local-stock-service');

// ═══════════════════════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════════════════════

const ORDER_STATUSES = Object.freeze([
  'pending',               // en attente de paiement
  'confirmed',             // paiement reçu, prêt pour CT
  'ordered', 'preparation', 'shipped', 'in_transit',
  'available', 'collected', 'cancelled', 'refunded',
]);

/** Rank for forward-only checks. Higher = further along. */
const STATUS_RANK = Object.freeze({
  pending:     0,
  confirmed:   1,
  ordered:     2,
  preparation: 3,
  shipped:     4,
  in_transit:  5,
  available:   6,
  collected:   7,
  // cancelled/refunded are special — handled separately
});

/** Strict transition matrix (for 'patch' source). */
const VALID_TRANSITIONS = Object.freeze({
  pending:     ['confirmed', 'cancelled'],
  confirmed:   ['ordered', 'cancelled'],
  ordered:     ['preparation', 'cancelled'],
  preparation: ['shipped', 'cancelled'],
  shipped:     ['in_transit', 'cancelled'],
  in_transit:  ['available', 'cancelled'],
  available:   ['collected', 'cancelled'],
  collected:   [],
  cancelled:   ['refunded'],
  refunded:    [],
});

/** Role permissions per target status (for 'patch' source). */
const TRANSITION_ROLES = Object.freeze({
  pending: ['admin', 'system'],
  confirmed:   ['admin', 'agent_relais', 'system'],  // paiement confirmé
  ordered:     ['admin', 'agent_hub'],
  preparation: ['admin', 'agent_hub'],
  shipped:     ['admin', 'agent_hub'],
  in_transit:  ['admin', 'agent_hub', 'agent_transitaire'],
  available:   ['admin', 'agent_relais'],
  collected:   ['admin', 'agent_relais'],
  cancelled:   ['admin'],
  refunded:    ['admin'],
});

/** Timestamp column for each status on orders table. */
const STATUS_TIMESTAMP = Object.freeze({
  pending:     'pending_at',     // ← NOUVEAU
  confirmed:   'confirmed_at',   // ← NOUVEAU (optionnel, à ajouter si besoin)
  ordered:     'ordered_at',
  preparation: 'preparation_at',
  shipped:     'shipped_at',
  in_transit:  'in_transit_at',
  available:   'available_at',
  collected:   'collected_at',
  cancelled:   'cancelled_at',
});

// Sources qui prouvent un paiement et ne peuvent faire que pending → confirmed.
// Mobile Money arrive ici uniquement APRÈS relecture autoritative du provider
// (payment-mobile-money.js) : le callback/webhook seul n'est jamais une preuve.
const PAYMENT_CONFIRMATION_SOURCES = new Set([
  'stripe_webhook',
  'cash_confirm',
  'wallet_full_payment',
  'paypal_capture',
  'mobile_money_orange_money',
  'mobile_money_mtn_momo',
  'mobile_money_kartapay',
]);

// ═══════════════════════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Check if a transition is a valid forward movement.
 * Used for scan and system sources.
 */
function isForwardTransition(from, to) {
  if (to === 'cancelled') return !['collected', 'refunded'].includes(from);
  if (to === 'refunded') return from === 'cancelled';
  const fromRank = STATUS_RANK[from];
  const toRank = STATUS_RANK[to];
  if (fromRank === undefined || toRank === undefined) return false;
  return toRank > fromRank;
}

// ═══════════════════════════════════════════════════════════════════════════════
// transitionOrderStatus() — THE SINGLE ENTRY POINT
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Transition an order's status. This is the ONLY function allowed to write
 * orders.status in the entire codebase.
 *
 * @param {object} opts
 * @param {string}      opts.orderId       — UUID of the commande
 * @param {string}      opts.newStatus     — Target order_status
 * @param {object}      opts.actor         — { id, role } of who initiated (default: system)
 * @param {string}      opts.source        — Source de la transition :
 *   - 'patch'          : mutation admin directe (role check VALID_ROLES_PER_STATUS)
 *   - 'scan'           : scan terrain via scan-engine ou parcelSync (forward-only via isForwardTransition)
 *   - 'system'         : déclenchement interne (cron, webhook, machine) — même branche que 'scan'
 *   - 'stripe_webhook' : confirmation Stripe automatique
 *   - 'cash_confirm'   : confirmation cash agent
 *   - 'mobile_money_*' : confirmation Mobile Money après relecture provider
 *   - 'cancel'         : annulation via routes/orders/cancel.js — utilise la branche isForwardTransition
 *                        (cancelled est un mouvement forward depuis la plupart des statuts).
 *                        Le contrôle d'accès est géré dans cancel.js (requireAdmin ou cutoff_status).
 *                        NE PAS copier ce pattern sans ajouter un contrôle d'accès explicite côté route.
 * @param {string|null} opts.scanId        — Scan UUID (for scan source)
 * @param {string|null} opts.note          — Optional note for history
 * @param {string|null} opts.cancelReason  — Reason for cancellation (set on orders.cancel_reason)
 * @param {object|null} opts.dbClient      — Transaction client (optional)
 * @returns {Promise<{success:boolean, previousStatus:string, newStatus:string, noop?:boolean, pickupCode?:string, cancelEffects?:object, error?:string}>}
 */
async function transitionOrderStatus({
  orderId,
  newStatus,
  actor = { id: null, role: 'system' },
  source = 'patch',
  scanId = null,
  note = null,
  cancelReason = null,
  dbClient = null,
}) {
  const q = dbClient || db;

  // ── 1. Load current order ────────────────────────────────────────────────
  const forUpdate = dbClient ? ' FOR UPDATE OF o' : '';
  const { rows: [order] } = await q.query(
    `SELECT o.id, o.status, o.payment_status, o.payment_mode, o.relais_id, o.pickup_secret_hash,
            o.user_id, o.reference, r.name AS relais_name
       FROM orders o
       LEFT JOIN relais r ON r.id = o.relais_id
      WHERE o.id = $1${forUpdate}`,
    [orderId]
  );
  if (!order) {
    return { success: false, error: 'Commande introuvable' };
  }

  const previousStatus = order.status;

  // ── 2. Idempotent: same status = no-op ───────────────────────────────────
  if (previousStatus === newStatus) {
    return { success: true, previousStatus, newStatus, noop: true };
  }

  // ── 3. Validate transition ───────────────────────────────────────────────
  if (source === 'patch') {
    // Strict: only allowed transitions
    const allowed = VALID_TRANSITIONS[previousStatus] || [];
    if (!allowed.includes(newStatus)) {
      return {
        success: false, previousStatus, newStatus,
        error: `Transition invalide: ${previousStatus} → ${newStatus}. Autorisées: ${allowed.join(', ') || 'aucune (état terminal)'}`,
      };
    }

    // Role check
    const allowedRoles = TRANSITION_ROLES[newStatus] || ['admin'];
    if (!allowedRoles.includes(actor.role)) {
      return {
        success: false, previousStatus, newStatus,
        error: `Rôle "${actor.role}" non autorisé pour → ${newStatus}`,
      };
    }

    // Special: agent_relais can only set 'confirmed' for cash_relais
    if (newStatus === 'confirmed' && actor.role === 'agent_relais' && order.payment_mode !== 'cash_relais') {
      return { success: false, error: "Agent relais: uniquement commandes cash relais" };
    }

  } else if (source === 'local_relay_receipt') {
    // Dedicated, signed physical proof. No generic system/scan shortcut and
    // no fabricated shipped / in_transit history for stock held locally.
    const roleAllowed = ['admin','agent_relais'].includes(actor?.role);
    const relayAllowed = actor?.role !== 'agent_relais' ||
      (actor.relais_id && String(actor.relais_id) === String(order.relais_id));
    if (newStatus !== 'available' ||
        !['confirmed','ordered','preparation','shipped','in_transit'].includes(previousStatus) ||
        order.payment_status !== 'paid' || !order.relais_id ||
        !actor?.id || !roleAllowed || !relayAllowed || !scanId) {
      return {success:false,previousStatus,newStatus,
        code:'LOCAL_RECEIPT_FORBIDDEN',error:'Réception locale non autorisée ou commande non éligible'};
    }
    const {rows:proofs}=await q.query(
      "SELECT id FROM scans WHERE id=$1 AND order_id=$2 AND step='relais_received' AND scanned_by=$3 LIMIT 1",
      [scanId,orderId,actor.id]);
    const {rows:[composition]}=await q.query(
      "SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE fulfillment_source='LOCAL_STOCK')::int AS local, COUNT(*) FILTER (WHERE fulfillment_source='IMPORT')::int AS imported FROM order_items WHERE order_id=$1",
      [orderId]);
    if (!proofs.length || !composition || Number(composition.total)===0 ||
        Number(composition.local)<1 ||
        Number(composition.local)+Number(composition.imported)!==Number(composition.total)) {
      return {success:false,previousStatus,newStatus,
        code:'LOCAL_RECEIPT_PROOF_INVALID',error:'Preuve de réception ou provenance locale insuffisante'};
    }
  } else if (source === 'relay_attestation') {
    // P0-1 : disponibilité dérivée de l'attestation immuable du relais (quantités réellement reçues, même partielles).
    // Pas de raccourci scan/system : l'acteur est le relais de la commande (ou admin) et une attestation > 0 doit exister.
    const roleAllowed = ['admin','agent_relais'].includes(actor?.role);
    const relayAllowed = actor?.role !== 'agent_relais' ||
      (actor.relais_id && String(actor.relais_id) === String(order.relais_id));
    if (newStatus !== 'available' ||
        !['confirmed','ordered','preparation','shipped','in_transit'].includes(previousStatus) ||
        order.payment_status !== 'paid' || !order.relais_id || !actor?.id || !roleAllowed || !relayAllowed) {
      return {success:false,previousStatus,newStatus,
        code:'RELAY_ATTESTATION_FORBIDDEN',error:'Attestation relais non autorisée ou commande non éligible'};
    }
    const {rows:[att]}=await q.query(
      `SELECT COALESCE(SUM(r.received_qty),0)::int AS received
         FROM international_shipment_relay_receipts r JOIN order_items oi ON oi.id = r.order_item_id
        WHERE oi.order_id = $1`, [orderId]);
    if (!att || Number(att.received) < 1) {
      return {success:false,previousStatus,newStatus,
        code:'RELAY_ATTESTATION_MISSING',error:'Aucune quantité attestée par le relais pour cette commande'};
    }
  } else if (PAYMENT_CONFIRMATION_SOURCES.has(source)) {
    // Payment confirmation sources: STRICTLY pending → confirmed only
    if (!(previousStatus === 'pending' && newStatus === 'confirmed')) {
      // Already paid, or wrong transition → graceful no-op
      return { success: true, previousStatus, newStatus: previousStatus, noop: true };
    }
  } else if (String(source).startsWith('mobile_money_')) {
    // Fail closed : un nouvel adapter Mobile Money doit être explicitement
    // autorisé ici avant de pouvoir muter l'état financier d'une commande.
    return {
      success: false,
      previousStatus,
      newStatus: previousStatus,
      error: `Source Mobile Money non reconnue: ${source}`,
    };
  } else if (source === 'g6_hub_recipe') {
    // Clôture de marchandise PHYSIQUEMENT conservée au Hub en quarantaine.
    // Ce chemin n'est ouvert qu'à la transaction admin du service G6 ;
    // il ne saurait servir à contourner les contrôles d'une commande normale.
    if (!dbClient || !actor?.id || actor.role !== 'admin' || newStatus !== 'cancelled') {
      return {success:false,code:'G6_HUB_SSOT_FORBIDDEN',error:'Clôture Hub G6 réservée à la transaction admin'};
    }
    const {rows:[g6]}=await q.query(
      'SELECT simulation_scope,payment_mode,wallet_applied_kmf FROM orders WHERE id=$1 FOR UPDATE',[orderId]);
    if (g6?.simulation_scope !== 'G6-BUYER' || g6?.payment_mode !== 'cash_relais' ||
        Number(g6?.wallet_applied_kmf || 0)!==0) {
      return {success:false,code:'G6_HUB_SSOT_SCOPE',error:'Clôture Hub G6 hors périmètre financier'};
    }
  } else if (source === 'refund_external') {
    // Remboursement externe (PayPal/Stripe) : * → refunded autorisé
    // L'argent a DÉJÀ été rendu — bloquer la transition = incohérence DB.
    // Exception documentée I-BACK-3 (P3-A.4, 2026-06).
    if (newStatus !== 'refunded') {
      return { success: false, error: `refund_external ne peut cibler que 'refunded'` };
    }
  } else {
    // scan/system/auto: forward-only, no role check
    if (!isForwardTransition(previousStatus, newStatus)) {
      return { success: true, previousStatus, newStatus: previousStatus, noop: true };
    }
  }

  // ── 3b. Gate réception physique (C2) : point d'étranglement unique vers/au-delà de `preparation` ──
  // Hub, Purchasing, création automatique de colis et scans passent tous ici : aucune préparation
  // sans couverture physique quantitative (quarantaine et unités inutilisables exclues).
  // Seule l'ENTRÉE en preparation est gardée : annulations, remboursements et états déjà avancés
  // (historique) ne sont jamais bloqués ni réécrits.
  // Toute transition qui FRANCHIT le rang `preparation` est gardée (y compris les sauts scan/system/simulator
  // confirmed|ordered → shipped|in_transit|available|collected) : sinon un saut de rang contournerait le gate.
  const crossesPreparation = STATUS_RANK[previousStatus] !== undefined
    && STATUS_RANK[newStatus] !== undefined
    && STATUS_RANK[previousStatus] < STATUS_RANK.preparation
    && STATUS_RANK[newStatus] >= STATUS_RANK.preparation;
  if (crossesPreparation && source !== 'local_relay_receipt' && source !== 'relay_attestation') {
    const { getOrderPhysicalCoverage } = require('./order-physical-coverage-service');
    const coverage = await getOrderPhysicalCoverage(q, orderId);
    if (!coverage.covered) {
      return {
        success: false, previousStatus, newStatus,
        code: 'PHYSICAL_RECEPTION_INCOMPLETE',
        error: 'Réception physique incomplète : réceptionner les colis fournisseur via le parcours hub canonique avant la préparation.',
        coverage: coverage.uncovered,
      };
    }
  }

  // ── 4. Build UPDATE query ────────────────────────────────────────────────
  const setParts = ['status = $1::order_status', 'updated_at = NOW()'];
  const values = [newStatus];
  let paramIdx = 2;

  // Timestamp for this status (set ONCE via COALESCE)
  const tsCol = STATUS_TIMESTAMP[newStatus];
  if (tsCol) {
    // Check if column exists before using COALESCE (pending_at/confirmed_at may not exist yet)
    setParts.push(`${tsCol} = COALESCE(${tsCol}, NOW())`);
  }

  // ── 4b. Gate douane : bloquer → available si douane non déclarée ─────────
  // Doctrine DOUANE_DECLARATION_PIVOT : la réception ne peut pas être validée
  // tant que le montant douane de l'expédition n'a pas été saisi par l'admin.
  // Commandes sans colis groupage (pas de customs_shipment lié) : laissées passer.
  if (newStatus === 'available' && source !== 'local_relay_receipt') {
    const { isCustomsDeclaredForOrder } = require('./customs-shipment-service');
    const customsCheck = await isCustomsDeclaredForOrder(q, orderId);
    if (!customsCheck.allowed) {
      return { success: false, error: customsCheck.reason, code: 'CUSTOMS_NOT_DECLARED' };
    }
  }

  // Cancel reason
  if (newStatus === 'cancelled' && cancelReason) {
    setParts.push(`cancel_reason = $${paramIdx}`);
    values.push(cancelReason);
    paramIdx++;
  }

  values.push(orderId);

  await q.query(
    `UPDATE orders SET ${setParts.join(', ')} WHERE id = $${paramIdx}`,
    values
  );

  // Une expédition douane groupée ne devient confirmed qu'une fois toutes ses
  // commandes liées effectivement post-douane. Le helper est group-safe.
  if (newStatus === 'available' && source !== 'local_relay_receipt') {
    const { confirmCustomsShipmentsForOrder } = require('./customs-shipment-service');
    await confirmCustomsShipmentsForOrder(q, orderId);
  }

  // Auto-generate le code de retrait canonique quand → available (idempotent —
  // no-op si un secret existe déjà, ex. déjà généré à la confirmation du
  // paiement). require() tardif : évite le cycle avec pickup-secret-service.js,
  // qui dépend lui-même de transitionOrderStatus.
  let pickupCode = null;
  if (newStatus === 'available' && !order.pickup_secret_hash) {
    const { ensureSecretGenerated, cacheCodeForReveal } = require('./pickup-secret-service');
    const secretResult = await ensureSecretGenerated({
      orderId:  orderId,
      relaisId: order.relais_id || null,
      channel:  'status_available',
      dbClient: dbClient || null,
    });
    pickupCode = secretResult.code || null;
    if (pickupCode && order.payment_mode === 'sav_replacement') {
      await cacheCodeForReveal(orderId, pickupCode, q);
    }
  }

  // ── 5. Special: confirmed (paiement reçu) → set payment_status = 'paid' ──
  // Ceci remplace la logique qui était dans payments.js.
  // Les sources Mobile Money n'arrivent ici qu'après relecture du provider :
  // on ne fait donc jamais confiance au webhook/callback seul.
  // Garde alignée sur payment-status-validator.js (P5-N2/N3, 2026-07) : ce
  // bloc ne s'exécute déjà que si previousStatus === 'pending' (variable en
  // mémoire) — la clause WHERE ajoute la même garantie côté DB, en défense
  // en profondeur contre une course avec une autre transition concurrente.
  if (
    newStatus === 'confirmed' &&
    previousStatus === 'pending' &&
    (PAYMENT_CONFIRMATION_SOURCES.has(source) || source === 'system')
  ) {
    const paidGuard = sqlGuard(sourceStatusesFor('paid'));
    await q.query(
      `UPDATE orders SET payment_status = 'paid' WHERE id = $1 AND ${paidGuard}`,
      [orderId]
    );

    // Vague 2 D2 — stock local (local-stock-service.js), totalement
    // indépendant de products.stock/product_skus.stock (§5b plus bas).
    // Idempotent par construction (WHERE consumed_at IS NULL) — un webhook
    // rejoué ne trouve plus rien à consommer la deuxième fois.
    await consumeAllocationsForOrder(q, orderId);
  }

  // ── 5b. Auto-effects: cancelled → wallet reversal + stock restore ────────
  let cancelEffects = null;

  if (newStatus === 'cancelled') {
    cancelEffects = {
      walletReversalAmount: 0,
      walletReversalTxId: null,
      stockItemsRestored: 0,
      purchaseOrders: null,
    };

    // Vague 2 D2 — stock local (local-stock-service.js), totalement
    // indépendant du "Stock restore" ci-dessous (products.stock/
    // product_skus.stock). Jamais conditionné par stockWasDecremented :
    // ce flag concerne un système de stock différent. Idempotent par
    // construction — une double annulation (ou un état déjà consommé)
    // ne libère rien de plus la deuxième fois. Couvre les 3 sources
    // d'annulation existantes (utilisateur/admin via routes/orders/
    // cancel.js, chaos simulateur, abandon cash automatique via
    // cash-reminder-service.js) sans aucun code nouveau dans ces
    // appelants — les trois passent déjà par transitionOrderStatus.
    // La restitution d'une allocation déjà consommée exige le verrou de
    // commande de la transaction d'annulation et un état antérieur précoce.
    // Les circuits physiques, SAV et quarantaine ne sont pas un retour en stock.
    const restoreConsumedLocal = Boolean(dbClient) && source !== 'g6_hub_recipe' &&
      ['confirmed','ordered','preparation'].includes(previousStatus);
    await releaseAllocationsForOrder(q, orderId, { restoreConsumed: restoreConsumedLocal });

    // Wallet reversal (idempotent via idempotency_key)
    const { rows: [orderInfo] } = await q.query(
      `SELECT wallet_applied_kmf, user_id, reference FROM orders WHERE id = $1`,
      [orderId]
    );
    const walletApplied = Number(orderInfo?.wallet_applied_kmf || 0);

    if (walletApplied > 0 && orderInfo.user_id) {
      const walletService = require('../services/wallet-service');
      try {
        const wResult = await walletService.removeFromOrder(q, { orderId });
        cancelEffects.walletReversalAmount = wResult.reversed_kmf;
        cancelEffects.walletReversalTxId = wResult.transaction?.id || null;
        log.info({ order_id: orderId, user_id: orderInfo.user_id, amount_kmf: wResult.reversed_kmf }, 'Wallet reversed after order cancellation');
      } catch (e) {
        log.error({ err: e, order_id: orderId, user_id: orderInfo.user_id }, 'Wallet removeFromOrder failed, trying credit fallback');
        try {
          // Montant et devise du débit d'origine (wallet de la devise du marché), jamais l'équivalent KMF.
          const { rows: [dbt] } = await q.query(
            `SELECT t.amount_kmf, w.currency FROM wallet_transactions t JOIN wallets w ON w.id = t.wallet_id
              WHERE t.idempotency_key = $1 AND t.type = 'debit'`, [`checkout_${orderId}`]);
          const wResult = await walletService.credit(q, {
            userId:         orderInfo.user_id,
            amountKmf:      dbt ? Number(dbt.amount_kmf) : walletApplied,
            currency:       dbt ? dbt.currency : undefined,
            reason:         'order_cancel',
            referenceId:    orderId,
            idempotencyKey: `wallet_reversal_${orderId}`,
            note:           `Avoir wallet — annulation ${orderInfo.reference}`,
            createdBy:      actor.id,
          });
          cancelEffects.walletReversalAmount = walletApplied;
          cancelEffects.walletReversalTxId = wResult.transaction?.id || null;
        } catch (e2) {
          log.error({ err: e2, order_id: orderId, user_id: orderInfo.user_id }, 'Wallet credit fallback failed');
        }
      }
    }

    // Stock restore — UNIQUEMENT si le stock avait réellement été décrémenté.
    // Le décrément se fait au passage pending → confirmed (order-payment-confirmation.js).
    // Annuler une commande jamais confirmée (pending) ne doit
    // PAS rendre de stock, sinon on crée du stock fantôme.
    const stockWasDecremented = STATUS_RANK[previousStatus] >= STATUS_RANK.confirmed;
    if (source === 'g6_hub_recipe') {
      // La marchandise est toujours au Hub et vient d'être mise en QUARANTINED
      // par le service métier dans la même transaction. Ce n'est PAS du stock
      // commercial restitué. Les restaurations normales restent inchangées.
      cancelEffects.stockItemsRestored = 0;
      cancelEffects.g6HubStockQuarantined = true;
    } else if (stockWasDecremented) {
      // Symétrie avec le décrément : restaurer stock produit ET stock variantes.
      // PDC-7 (Lot 7) — même correctif que parcel-operations.js:497-523 : oi.sku_id
      // et p.inventory_model sont OBLIGATOIRES ici. Sans eux, adjustStock() route
      // tout item sur le chemin legacy quel que soit son vrai modèle, et un produit
      // inventory_model='SKU' ne voit jamais son stock product_skus restauré à
      // l'annulation générale (bug historique documenté, corrigé uniquement côté
      // backorder jusqu'ici — ce chemin de restauration générale était le deuxième
      // moteur non corrigé).
      const { rows: items } = await q.query(
        `SELECT oi.product_id, oi.quantity, oi.variant_combo, oi.sku_id, oi.procure_on_order, oi.fulfillment_source, p.has_variants, p.inventory_model
           FROM order_items oi
           JOIN products p ON p.id = oi.product_id
          WHERE oi.order_id = $1`,
        [orderId]
      );
      // Never restore a stock unit that an on-order sale never consumed.
      // Le stock import n'est pas consommé par les ventes locales.
      // Les anciens doubles débits éventuels relèvent d'un rapprochement
      // historique distinct, pas d'une restitution automatique supposée.
      const stockItems = items.filter(item => item.procure_on_order !== true && item.fulfillment_source !== 'LOCAL_STOCK');
      await adjustStock(q, stockItems, 'increment');
      cancelEffects.stockItemsRestored = stockItems.length;
      if (items.length > 0) {
        log.info({ order_id: orderId, items_count: items.length, previous_status: previousStatus }, 'Stock restored after order cancellation');
      }
    } else {
      cancelEffects.stockItemsRestored = 0;
      log.info({ order_id: orderId, previous_status: previousStatus }, 'Stock non restauré : commande jamais confirmée (stock jamais décrémenté)');
    }

    // Purchase orders sync — pending/notified auto-cancelled, engaged POs alerted.
    try {
      const { syncPurchaseOrdersOnOrderCancel } = require('./cancel-order-purchase-orders');
      cancelEffects.purchaseOrders = await syncPurchaseOrdersOnOrderCancel(q, {
        orderId,
        orderReference: orderInfo?.reference || null,
        actor,
        reason: cancelReason || note || null,
      });
    } catch (poErr) {
      log.error({ err: poErr, order_id: orderId }, 'Purchase orders cancel sync failed');
      cancelEffects.purchaseOrders = { error: poErr.message };
    }

    // Shared-list claim release (Boutique First, D2) — une ligne de commande
    // annulée libère l'article de la liste partagée à laquelle elle était
    // rattachée, pour qu'un autre participant puisse le réclamer. La colonne
    // shared_cart_item_id porte l'arbitrage via un index unique standard :
    // NULL n'entre jamais en conflit avec NULL, donc remettre à NULL ici
    // suffit à rouvrir l'article sans machine à états ni verrou applicatif.
    try {
      const { rowCount } = await q.query(
        `UPDATE order_items
            SET shared_cart_item_id = NULL
          WHERE order_id = $1
            AND shared_cart_item_id IS NOT NULL`,
        [orderId]
      );
      cancelEffects.sharedListClaimsReleased = rowCount;
      if (rowCount > 0) {
        log.info({ order_id: orderId, count: rowCount }, 'Shared-list claims released after order cancellation');
      }
    } catch (claimErr) {
      log.error({ err: claimErr, order_id: orderId }, 'Shared-list claim release failed');
      cancelEffects.sharedListClaimsReleased = { error: claimErr.message };
    }
  }

  // ── 6. D6: Always log to order_status_history ───────────────────────────
  const historyNote = note || `[${source}] ${previousStatus} → ${newStatus}`;
  try {
    await q.query(
      `INSERT INTO order_status_history (order_id, status, scan_id, changed_by, note)
       VALUES ($1, $2::order_status, $3, $4, $5)`,
      [orderId, newStatus, scanId, actor.id, historyNote]
    );
  } catch (histErr) {
    log.error({ err: histErr, order_id: orderId, status: newStatus }, 'Order status history insert failed');
    throw histErr;
  }

  // Projection client essentielle uniquement. L'émission est idempotente et
  // best-effort pour ne jamais bloquer un retrait ou une transition terrain.
  // GET /api/auth/me/notifications réconcilie les émissions manquées depuis
  // la vérité du statut commande.
  try {
    // Un client SQL fourni appartient à une transaction appelante : une
    // erreur SQL même catchée la placerait en état aborted. Dans ce cas on ne
    // projette rien ici ; la lecture client réconcilie après le commit depuis
    // orders.status. Sans transaction externe, le statut est déjà durable et
    // la projection best-effort peut être tentée immédiatement.
    if (!dbClient && order.user_id) {
      await clientNotifications.reconcileOrderMilestonesForUser(order.user_id, { dbClient:q, orderId:order.id });
    }
  } catch (notificationErr) {
    log.error({ err: notificationErr, order_id: orderId, status: newStatus }, 'Client notification projection failed; reconciliation will retry');
  }

  log.info({ order_id: orderId, previous_status: previousStatus, new_status: newStatus, source }, 'Order status transition applied');

  // A8 : annulation / remboursement → marge canonique « not_applicable » (NULL) dans la même transaction.
  // No-op si le writer est désactivé ; échec isolé par SAVEPOINT, jamais bloquant.
  if (newStatus === 'cancelled' || newStatus === 'refunded') {
    await require('./cost-allocation/canonical-margin-writer').refreshCanonicalMarginForOrders([orderId], { client: dbClient });
  }

  return { success: true, previousStatus, newStatus, pickupCode, cancelEffects };
}


/**
 * appendOrderHistoryNote — Sprint A (MULTI_WRITER_TABLES.md).
 *
 * Historise un événement sur la commande SANS changer orders.status.
 * Distinct de transitionOrderStatus() : ne valide aucune transition, ne
 * déclenche aucun effet de bord (stock, wallet, notifications) — c'est
 * une simple note d'audit (ex: "Colis X → shipped", "Backorder annulé").
 *
 * Introduit pour que order_status_history reste écrit depuis un seul
 * point de code partagé, même quand l'appelant (ex: logistics) ne fait
 * pas une transition de commande à proprement parler.
 *
 * @param {object} client    - client DB (transaction en cours chez l'appelant)
 * @param {string} orderId
 * @param {string} status    - statut courant de la commande (non modifié)
 * @param {string} note
 * @param {string} changedBy - user.id
 */
async function appendOrderHistoryNote(client, orderId, status, note, changedBy) {
  return client.query(
    `INSERT INTO order_status_history (order_id, status, note, changed_by)
     VALUES ($1, $2, $3, $4)`,
    [orderId, status, note, changedBy]
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// EXPORTS
// ═══════════════════════════════════════════════════════════════════════════════

module.exports = {
  transitionOrderStatus,
  appendOrderHistoryNote,
  ORDER_STATUSES,
  VALID_TRANSITIONS,
  TRANSITION_ROLES,
  STATUS_RANK,
  STATUS_TIMESTAMP,
  PAYMENT_CONFIRMATION_SOURCES,
  isForwardTransition,
};
