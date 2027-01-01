/**
 * @komerce-arch
 * @role          pickup-secret
 * @domain        logistics
 * @layer         route
 * @criticality   medium
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       response_or_domain_result, side_effects
 * @depends       db.js, middleware/auth.js, services/order-mutation-service.js, services/confirm-pickup-cash-payment.js, services/loyalty-service.js, services/order-status-machine.js, services/pickup-secret-access-service.js, services/pickup-secret-customer-rotation-service.js, services/pickup-secret-service.js, services/purchasing-trigger-service.js, services/verify-qr-collection.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       order_items, orders, pickup_client_sessions, pickup_print_tokens, pickup_reveal_codes, products, relais, users
 * @db-write      pickup_print_tokens, pickup_reveal_codes
 * @db-write-via:order-mutation-service orders
 * @db-txn        resolve_before_behavior_change
 * @doctrine      resolve_before_behavior_change
 * @impact-areas  logistics
 * @version       2026-06
 */

/**
 * KOMERCE — Pickup Secret API v1
 *
 * Implémentation du modèle Western Union pour Komerce :
 *   - Code secret généré AU MOMENT DU PAIEMENT (jamais avant)
 *   - Code hashé en DB (sha256 + salt unique par commande)
 *   - Le code clair n'est renvoyé qu'UNE SEULE FOIS (au moment de la génération)
 *   - Validation du code au moment du retrait avec rate limit
 *
 * Voir /docs/SECURITY-MODEL.md pour la doctrine complète.
 *
 * Routes :
 *   POST /api/pickup/pay-cash/:orderId   — Encaissement cash → génère le code
 *   GET  /api/pickup/receipt/:orderId    — HTML imprimable du reçu (agent only, one-shot)
 *   POST /api/pickup/verify/:orderId     — Vérifier un code au retrait (rate-limited)
 *   POST /api/pickup/collect/:orderId    — Marquer comme récupéré (après verify OK)
 *   POST /api/pickup/regenerate/:orderId — Admin : régénérer un code (perte de reçu)
 *   POST /api/pickup/customer-regenerate/:orderId — Client propriétaire : nouveau code (R1 #3900)
 *
 * Lot 5 — retrait exceptionnel par autorisation nominative (substitution,
 * jamais le moyen normal) :
 *   GET  /api/pickup/exceptional-pickup/:orderId         — Disponibilité (booléen, jamais le nom)
 *   POST /api/pickup/exceptional-pickup/:orderId/collect — Remise après contrôle de pièce
 */

'use strict';

const express = require('express');
const crypto  = require('crypto');
const router  = express.Router();
const db      = require('../db');
const { authenticate, requireAdmin } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { pickup } = require('../validators');
const { transitionOrderStatus } = require('../services/order-status-machine');
const { confirmPickupCashPayment } = require('../services/confirm-pickup-cash-payment');
const { consumeRevealCodeOnce } = require('../services/pickup-secret-access-service');
const { customerGenerateNewCode } = require('../services/pickup-secret-customer-rotation-service');
const log = require('../utils/logger').child({ module: 'pickup-secret' });
const { buildReceiptHTML, escapeHTML } = require('../utils/pickup-receipt-html');
// O7.2 (Cycle B) : generatePickupCode/hashCode/generateAndStoreSecret/
// cacheCodeForReveal étaient dupliqués ici alors qu'un service équivalent,
// déjà testé, existait sans être câblé (services/pickup-secret-service.js,
// logistics). On délègue désormais à ce service — comportement runtime
// identique (code repris à l'identique dans le service). C'est aussi ce qui
// permet à services/payment-paypal.js et services/payment-stripe.js
// (payments) de ne plus importer un fichier ROUTE pour générer un code
// retrait au moment du paiement. Voir docs/O7_2_CYCLE_ANALYSIS.md, Cycle B.
const {
  generateAndStoreSecret, cacheCodeForReveal,
  verifyPickupCode, collectOrder, collectByPickupCode, regenerateCode,
  getExceptionalPickupAvailability, collectByAuthorizedName,
} = require('../services/pickup-secret-service');

// ══════════════════════════════════════════════════════════════════════════════
// HELPERS
// ══════════════════════════════════════════════════════════════════════════════

// generatePickupCode / hashCode / normalizeCode / verifyPickupCode / regenerateCode :
// voir services/pickup-secret-service.js — seul propriétaire de la logique
// métier du secret de retrait (Lot 2C).

// Helper : rôle agent relais ou admin
function isRelaisOrAdmin(req) {
  const role = req.user?.role;
  return role === 'admin' || role === 'agent_relais';
}
function requireRelaisOrAdmin(req, res, next) {
  if (!isRelaisOrAdmin(req)) {
    return res.status(403).json({ error: 'Accès réservé agents relais et admin' });
  }
  next();
}

// ══════════════════════════════════════════════════════════════════════════════
// FONCTION UTILITAIRE PARTAGÉE — Génération anti-collision + stockage DB
// ══════════════════════════════════════════════════════════════════════════════
//
// Utilisée par tous les canaux d'émission du code :
//   • POST /pay-cash (agent relais)       → channel = 'cash_relais'
//   • Webhook Stripe (payment_intent OK)  → channel = 'stripe'
//   • Callback Mobile Money               → channel = 'mobile_money'
//   • Validation Wallet                   → channel = 'wallet'
//   • Regenerate admin (perte)            → channel = passé en paramètre
// generateAndStoreSecret : voir services/pickup-secret-service.js (O7.2 Cycle B)

// ══════════════════════════════════════════════════════════════════════════════
// 1. POST /pay-cash/:orderId — Encaissement cash, génère le code secret
// ══════════════════════════════════════════════════════════════════════════════
// L'agent encaisse le cash. Le backend génère le code. Le code clair est renvoyé
// UNE SEULE FOIS (l'agent doit l'imprimer immédiatement). Après ça, seul le hash
// reste en DB.
router.post('/pay-cash/:orderId', authenticate, requireRelaisOrAdmin, async (req, res, next) => {
  try {
    const result = await confirmPickupCashPayment({
      orderId: req.params.orderId,
      user: { ...req.user, taskLeaseToken: req.get('X-Hub-Task-Session') },
      payload: req.body,
      generateAndStoreSecret,
    });

    if (result.status !== 200) {
      return res.status(result.status).json(result.body);
    }

    const printToken = crypto.randomBytes(24).toString('hex');
    // SEC-1b : INSERT en DB (pickup_print_tokens) — survit aux redémarrages + multi-instance (2026-05-26)
    await db.query(
      `INSERT INTO pickup_print_tokens (token, order_id, code, payer_name, expires_at)
       VALUES ($1, $2, $3, $4, NOW() + INTERVAL '2 minutes')
       ON CONFLICT (token) DO NOTHING`,
      [printToken, result.body.order_id, result.body.code, result.body.payer_name || null]
    );

    res.json({
      success:     true,
      message:     result.body.message,
      code:        result.body.code,
      print_token: printToken,
      order_ref:   result.body.order_ref,
      amount_kmf:  result.body.amount_kmf,
    });

    // Post-commit hooks — fire-and-forget, non-bloquants
    try {
      const loyaltyService = require('../services/loyalty-service');
      loyaltyService.handleOrderConfirmed({ orderId: result.body.order_id })
        .then(r => { if (r && !r.skipped) log.info('[loyalty] hook OK:', r); })
        .catch(e => log.warn({ err: e }, '[loyalty] hook error:'));
    } catch (_) { /* non-bloquant */ }

    try {
      // O7.2 (Cycle B) : importait auparavant routes/purchasing.js (une route,
      // pas une boundary de feature) pour son ré-export de compatibilité.
      // triggerPurchasing est un vrai service purchasing — on le prend
      // directement. Voir docs/O7_2_CYCLE_ANALYSIS.md, Cycle B.
      const { triggerPurchasing } = require('../services/purchasing-trigger-service');
      triggerPurchasing(result.body.order_id)
        .then(r => log.info('[PURCHASING] Pickup cash trigger OK:', result.body.order_ref, r))
        .catch(e => log.error('[PURCHASING] Pickup cash trigger error:', result.body.order_ref, e.message));
    } catch (e) {
      log.error({ err: e }, '[PICKUP-CASH-POSTCOMMIT] triggerPurchasing load error:');
    }

  } catch (err) { next(err); }
});

// SEC-1b : printTokens Map in-memory supprimée (2026-05-26).
// Les tokens d'impression sont persistés dans pickup_print_tokens (migration 070).
// Le nettoyage est assuré par startPickupTokenCleanupCron (bootstrap/crons.js).

// ══════════════════════════════════════════════════════════════════════════════
// 2. GET /receipt/:orderId?token=... — HTML imprimable du reçu
// ══════════════════════════════════════════════════════════════════════════════
// Accès protégé par print_token (valable 2 min après encaissement).
// Retourne un HTML prêt à être imprimé (window.print()).
router.get('/receipt/:orderId', authenticate, requireRelaisOrAdmin, async (req, res, next) => {
  try {
    const { orderId } = req.params;
    const { token }   = req.query;

    if (!token) {
      return res.status(400).send('<h1>Token manquant</h1>');
    }

    // SEC-1b : lecture depuis DB (pickup_print_tokens) (2026-05-26)
    const { rows: [tokenData] } = await db.query(
      `DELETE FROM pickup_print_tokens
        WHERE token = $1 AND order_id = $2 AND expires_at > NOW()
        RETURNING order_id, code, payer_name, expires_at`,
      [token, orderId]
    );
    if (!tokenData) {
      return res.status(403).send('<h1>Token invalide ou expiré</h1>');
    }
    const data = { orderId: tokenData.order_id, code: tokenData.code, payer_name: tokenData.payer_name };

    // Récupérer les détails de la commande pour le reçu
    const { rows: [order] } = await db.query(`
      SELECT
        o.reference, o.total_kmf, o.created_at,
        o.payment_received_at,
        o.payer_name,
        r.name AS relais_name, r.zone AS relais_city,
        u.full_name AS agent_name
      FROM orders o
      LEFT JOIN relais r ON r.id = o.relais_id
      LEFT JOIN users u ON u.id = o.payment_received_by_agent_id
      WHERE o.id = $1
    `, [orderId]);

    if (!order) {
      return res.status(404).send('<h1>Commande introuvable</h1>');
    }

    // Récupérer les articles
    const { rows: items } = await db.query(`
      SELECT oi.quantity, oi.price_kmf, p.name AS product_name
      FROM order_items oi
      JOIN products p ON p.id = oi.product_id
      WHERE oi.order_id = $1
    `, [orderId]);

    // Générer le HTML imprimable
    const html = buildReceiptHTML({
      code:       data.code,
      order,
      items,
      money: await require('../services/fx-authority').marketMoney(db, { orderId }, [order.total_kmf, ...items.map(i => i.price_kmf * i.quantity)]),
    });

    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(html);

  } catch (err) { next(err); }
});

router.post('/verify/:orderId', authenticate, requireRelaisOrAdmin, async (req, res, next) => {
  try {
    const { orderId } = req.params;
    const { code }    = req.body;
    const agentId     = req.user.id;

    // Lot 2C : logique métier (rate limit, expiration, comparaison hash
    // salé, compteurs) déléguée à pickup-secret-service.verifyPickupCode.
    // Le routeur reste un adaptateur HTTP pur.
    const result = await verifyPickupCode({ orderId, code, agentId });
    res.status(result.status).json(result.body);

  } catch (err) { next(err); }
});

// ══════════════════════════════════════════════════════════════════════════════
// 4. POST /collect/:orderId — Marquer la commande comme récupérée
// ══════════════════════════════════════════════════════════════════════════════
// Le dashboard repasse le code déjà vérifié afin que la vérification finale
// et la remise physique soient atomiques. Sans code, les commandes AVAILABLE
// sont refusées par le service pour préserver le one-shot en retrait partiel.
// Cycle B (O7.2) : la logique inline de collect a été déplacée dans
// services/pickup-secret-service.js:collectOrder, comme pour les autres
// fonctions de ce fichier. collectOrder pose désormais un FOR UPDATE +
// relecture dans une transaction unique (résolution @db-txn
// resolve_before_behavior_change). Le routeur reste un adaptateur HTTP.
router.post('/collect/:orderId', authenticate, requireRelaisOrAdmin, async (req, res, next) => {
  try {
    const pickupCode = req.body?.pickup_code || req.body?.code || null;
    const result = pickupCode
      ? await collectByPickupCode({
          code:            pickupCode,
          user:            req.user,
          expectedOrderId: req.params.orderId,
          collectedByName: req.body?.collected_by_name,
          ip:              req.ip,
          userAgent:       req.get('user-agent') || null,
        })
      : await collectOrder({
          orderId:         req.params.orderId,
          agentId:         req.user.id,
          role:            req.user.role,
          collectedByName: req.body?.collected_by_name,
        });
    res.status(result.status).json(result.body);
  } catch (err) { next(err); }
});

// ══════════════════════════════════════════════════════════════════════════════
// 5. POST /regenerate/:orderId — Admin régénère un code (perte de reçu)
// ══════════════════════════════════════════════════════════════════════════════
// Réservé admin. Invalide l'ancien code et en génère un nouveau.
// Utilisé quand un client vient déclarer la perte de son reçu après avoir
// présenté sa pièce d'identité.
router.post('/regenerate/:orderId', authenticate, requireAdmin, async (req, res, next) => {
  try {
    const { orderId } = req.params;
    const adminId     = req.user.id;
    const { reason }  = req.body;

    // Lot 2C : génération anti-collision, contrôle du motif et compteur de
    // régénérations délégués à pickup-secret-service.regenerateCode. Le
    // routeur reste un adaptateur HTTP pur — préserve exactement le
    // contrôle admin, le motif obligatoire, la révélation unique du
    // nouveau code, et l'absence de code dans les logs.
    const result = await regenerateCode({ orderId, adminId, reason });
    res.status(result.status).json(result.body);

  } catch (err) { next(err); }
});

// ══════════════════════════════════════════════════════════════════════════════
// 5bis. Retrait exceptionnel par autorisation nominative (Lot 5)
// ══════════════════════════════════════════════════════════════════════════════
// Substitution exceptionnelle au code secret — jamais le moyen normal. Voir
// services/pickup-secret-service.js pour la doctrine complète (§ du lot).
// Le routeur reste un adaptateur HTTP pur, comme pour le reste du fichier.

router.get(
  '/exceptional-pickup/:orderId',
  authenticate,
  requireRelaisOrAdmin,
  validate(pickup.exceptionalAvailability),
  async (req, res, next) => {
  try {
    const result = await getExceptionalPickupAvailability({
      orderId: req.params.orderId,
      agentId: req.user.id,
      role:    req.user.role,
    });
    res.status(result.status).json(result.body);
  } catch (err) { next(err); }
  }
);

router.post(
  '/exceptional-pickup/:orderId/collect',
  authenticate,
  requireRelaisOrAdmin,
  validate(pickup.exceptionalCollect),
  async (req, res, next) => {
  try {
    const result = await collectByAuthorizedName({
      orderId:         req.params.orderId,
      agentId:         req.user.id,
      role:            req.user.role,
      givenNames:      req.body.given_names,
      familyName:      req.body.family_name,
      documentChecked: req.body.document_checked,
    });
    res.status(result.status).json(result.body);
  } catch (err) { next(err); }
  }
);

// ══════════════════════════════════════════════════════════════════════════════
// 6. GET /status/:orderId — Status du code (pas le code clair, jamais)
// ══════════════════════════════════════════════════════════════════════════════
// Utile pour l'agent relais qui cherche à savoir si une commande a déjà un code
// (= payée) ou pas encore.
router.get('/status/:orderId', authenticate, requireRelaisOrAdmin, async (req, res, next) => {
  try {
    const { orderId } = req.params;

    const { rows: [order] } = await db.query(`
      SELECT o.id, o.reference, o.status, o.payment_status, o.total_kmf, o.relais_id,
             o.payer_name,
             o.tracking_phone,
             o.tracking_phone_secondary,
             o.tracking_phone_confirmed_at,
             o.pickup_secret_created_at,
             o.pickup_secret_expires_at,
             o.pickup_secret_attempts,
             o.pickup_secret_blocked_until,
             o.pickup_secret_regen_count,
             o.pickup_secret_last4,
             o.collected_at, o.collected_by_name,
             u.full_name AS client_name,
             u.phone     AS client_phone
      FROM orders o
      LEFT JOIN users u ON u.id = o.user_id
      WHERE o.id = $1
    `, [orderId]);

    if (!order) {
      return res.status(404).json({ error: 'Commande introuvable' });
    }

    // Portée relais : un agent relais ne lit que les commandes de SON relais
    // (téléphones, nom du payeur et du client, montant). Même règle que
    // assertOrderBelongsToRelais (routes/relay-dashboard.js). Sans relais affecté : refus.
    if (req.user.role === 'agent_relais'
        && (!req.user.relais_id || String(order.relais_id) !== String(req.user.relais_id))) {
      log.warn(`[PICKUP-STATUS] IDOR bloqué — user ${req.user.id} (relais ${req.user.relais_id || '-'}) → order ${order.id}`);
      return res.status(403).json({ error: "Cette commande n'appartient pas à votre relais" });
    }

    res.json({
      order_ref: order.reference,
      status: order.status,
      payment_status: order.payment_status,
      total_kmf: Number(order.total_kmf || 0),
      client_name: order.client_name,
      payer_name: order.payer_name,
      tracking: {
        // Numéro principal : priorité à tracking_phone, fallback sur phone user
        primary:   order.tracking_phone || order.client_phone || null,
        secondary: order.tracking_phone_secondary || null,
        confirmed_at: order.tracking_phone_confirmed_at,
      },
      secret: {
        exists: !!order.pickup_secret_created_at,
        created_at: order.pickup_secret_created_at,
        expires_at: order.pickup_secret_expires_at,
        attempts: order.pickup_secret_attempts || 0,
        blocked_until: order.pickup_secret_blocked_until,
        regen_count: order.pickup_secret_regen_count || 0,
        // Affichage masqué à l'agent : "•••-•••-XX" (les 4 derniers chars visibles)
        // L'agent n'a jamais accès au code complet via l'API, c'est voulu.
        last4:  order.pickup_secret_last4 || null,
        masked: order.pickup_secret_last4
                  ? ('•••-•' + order.pickup_secret_last4.slice(0, 2) + '-' + order.pickup_secret_last4.slice(2))
                  : null,
      },
      collected: {
        at: order.collected_at,
        by_name: order.collected_by_name,
      },
    });

  } catch (err) { next(err); }
});

// ══════════════════════════════════════════════════════════════════════════════
// 7. GET /reveal-once/:orderId — Révélation du code au payeur (UNE FOIS)
// ══════════════════════════════════════════════════════════════════════════════
//
// Utilisé par la boutique après paiement Stripe / Wallet pour afficher le code
// au PAYEUR (pas à un agent) UNE SEULE FOIS.
//
// Contraintes de sécurité :
//   • Le code ne peut être révélé qu'à l'utilisateur authentifié qui est le
//     propriétaire de la commande (user_id match)
//   • Le code n'est renvoyé QU'UNE FOIS — au premier appel réussi on marque
//     pickup_secret_revealed_at, les appels suivants renvoient un 410 Gone
//   • Fenêtre serrée : doit être appelé dans les 30 minutes après émission
//   • Si déjà révélé → 410 Gone avec procédure de perte comme message
//
// Ce endpoint est le seul moyen d'obtenir le code clair pour Stripe/Wallet/MM.
// Cash utilise /receipt/:orderId qui est côté agent.

router.get('/reveal-once/:orderId', authenticate, async (req, res, next) => {
  try {
    const { orderId } = req.params;
    const userId      = req.user.id;

    // 1. Vérifier que l'utilisateur est bien propriétaire de la commande
    const { rows: [order] } = await db.query(`
      SELECT id, reference, user_id,
             pickup_secret_channel,
             pickup_secret_emitted_at,
             pickup_secret_revealed_at,
             pickup_secret_last4,
             pickup_secret_hash,
             pickup_secret_salt,
             total_kmf
      FROM orders WHERE id = $1
    `, [orderId]);

    if (!order) {
      return res.status(404).json({ error: 'Commande introuvable' });
    }

    if (!order.user_id || order.user_id !== userId) {
      return res.status(403).json({ error: 'Cette commande ne vous appartient pas' });
    }

    // 2. Pas de code = paiement pas encore validé par Stripe/MM (webhook en retard)
    if (!order.pickup_secret_hash) {
      return res.status(202).json({
        status: 'pending',
        message: 'Paiement en cours de validation, réessayez dans quelques secondes',
      });
    }

    // 3. Code déjà révélé → 410 Gone (procédure de perte)
    if (order.pickup_secret_revealed_at) {
      return res.status(410).json({
        error: 'Code déjà révélé une fois',
        already_revealed_at: order.pickup_secret_revealed_at,
        message: 'Pour retrouver votre code, utilisez la procédure de perte.',
        // Pour aider l'UI à afficher la preuve masquée
        masked: order.pickup_secret_last4
                  ? ('•••-•••-' + order.pickup_secret_last4.slice(-2))
                  : null,
      });
    }

    // 4. Fenêtre temporelle : 30 minutes max après émission
    const emittedAt = new Date(order.pickup_secret_emitted_at);
    const windowEnd = new Date(emittedAt.getTime() + 30 * 60 * 1000);
    if (new Date() > windowEnd) {
      return res.status(410).json({
        error: 'Fenêtre de révélation expirée',
        message: 'Le code ne peut plus être affiché. Utilisez la procédure de perte.',
        masked: order.pickup_secret_last4
                  ? ('•••-•••-' + order.pickup_secret_last4.slice(-2))
                  : null,
      });
    }

    // 5. Révélation : on ne peut PAS reconstruire le code depuis le hash (c'est
    //    le principe du hash). Donc on stocke temporairement le code clair en
    //    DB (table pickup_reveal_codes, TTL 30 min) au moment de la génération.
    //    Migré de REVEAL_CACHE (Map in-memory) vers DB en SEC-1 / migration 070.
    //    Atomique : UPDATE garde IS NULL + DELETE RETURNING dans une transaction.
    const revealedCode = await consumeRevealCodeOnce(orderId);
    if (!revealedCode) {
      // Déjà révélé (course) / ligne absente ou expirée → 410
      return res.status(410).json({
        error: 'Code non disponible',
        message: 'Le code n\'est plus disponible (déjà révélé, redémarrage serveur ou expiration). Utilisez la procédure de perte.',
        masked: order.pickup_secret_last4
                  ? ('•••-•••-' + order.pickup_secret_last4.slice(-2))
                  : null,
      });
    }

    log.info(`[PICKUP-SECRET] 👁 Code révélé (one-shot) order=${orderId} channel=${order.pickup_secret_channel}`);

    // 7. Générer le payload QR (format KMR1.base64url)
    const qrPayloadRaw = JSON.stringify({ c: revealedCode, o: order.reference });
    const qrPayload = 'KMR1.' + Buffer.from(qrPayloadRaw)
      .toString('base64')
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

    return res.json({
      order_ref:   order.reference,
      code:        revealedCode,
      qr_payload:  qrPayload,
      channel:     order.pickup_secret_channel,
      total_kmf:   Number(order.total_kmf || 0),
      expires_in_days: 60,
      warning:     'Ce code ne s\'affichera qu\'une seule fois. Notez-le ou prenez une capture d\'écran maintenant.',
    });

  } catch (err) { next(err); }
});

// POST /customer-regenerate/:orderId — #3900 R1 : le propriétaire génère un
// nouveau code (rotation canonique, affiché une seule fois, quota 5/24 h, audité).
router.post('/customer-regenerate/:orderId', authenticate, async (req, res, next) => {
  try {
    const result = await customerGenerateNewCode({ orderId: req.params.orderId, userId: req.user.id });
    res.status(result.status).json(result.body);
  } catch (err) { next(err); }
});

// ── V35 R3 : session de retrait « un QR client ou un code » (client x relais) ──
// Autorité : services/qr-collection-core.js via services/verify-qr-collection.js.
// Le client obtient son justificatif ; l'agent relais ouvre, scanne chaque article, confirme.
const pickupSession = require('../services/verify-qr-collection');
const UUID_RE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const { marketOperatorObjectScope, marketOfRelais } = require('../middleware/market-operator-object-scope');
// market_operator : execution.parcel.collect sur le marché du relais (corps pour open, session pour :id).
// Le rôle de compatibilité agent_relais n'ouvre RIEN de plus : le code/QR de retrait reste exigé par le cœur de session.
const sessionOpenScope = marketOperatorObjectScope('execution.parcel.collect', async (req) => {
  const relaisId = req.body && req.body.relais_id;
  return { markets: await marketOfRelais(relaisId), relaisId };
}, { compatRole: 'agent_relais' });
const sessionIdScope = marketOperatorObjectScope('execution.parcel.collect', async (req) => {
  if (!UUID_RE.test(String(req.params.id || ''))) return { markets: null };
  const { rows } = await require('../db').query('SELECT relais_id FROM pickup_client_sessions WHERE id=$1::uuid', [req.params.id]);
  const relaisId = rows[0] && rows[0].relais_id;
  return { markets: relaisId ? await marketOfRelais(relaisId) : null, relaisId };
}, { compatRole: 'agent_relais' });
// Administrateur : aucun relais attaché à son compte. Il agit pour le relais qu'il choisit (ouverture) ou celui de la session,
// sous son propre nom. Le code du client reste exigé par le cœur de session.
const adminRelay = pick => async (req, res, next) => {
  if (req.user?.role !== 'admin') return next();
  try {
    const relaisId = await pick(req);
    const { rows: [relay] } = UUID_RE.test(String(relaisId || ''))
      ? await require('../db').query('SELECT id FROM relais WHERE id=$1::uuid AND is_active IS NOT FALSE', [relaisId]) : { rows: [] };
    // Relais absent ou fermé : le cœur de session refuse, comme avant.
    if (relay) req.user = { ...req.user, relais_id: relaisId };
    return next();
  } catch (err) { return next(err); }
};
const adminOpenRelay = adminRelay(req => req.body?.relais_id || req.user.relais_id);
const adminSessionRelay = adminRelay(async req => {
  if (!UUID_RE.test(String(req.params.id || ''))) return null;
  const { rows: [row] } = await require('../db').query('SELECT relais_id FROM pickup_client_sessions WHERE id=$1::uuid', [req.params.id]);
  return row?.relais_id;
});
const sessionReply = (res, r) => { res.set('Cache-Control', 'private, no-store'); return res.status(r.status).json(r.body); };

router.get('/client-session/relays', authenticate, async (req, res, next) => {
  try { sessionReply(res, await pickupSession.listClientWithdrawalRelays({ user: req.user })); } catch (err) { next(err); }
});
router.post('/client-session/credential', authenticate, async (req, res, next) => {
  try {
    const relaisId = String(req.body?.relais_id || '');
    if (!UUID_RE.test(relaisId)) return res.status(400).json({ code: 'PICKUP_SESSION_RELAY_INVALID' });
    sessionReply(res, await pickupSession.issueClientSessionCredential({ user: req.user, relaisId }));
  } catch (err) { next(err); }
});
router.post('/client-session/open', authenticate, sessionOpenScope, requireRelaisOrAdmin, adminOpenRelay, (req, res, next) => require('../middleware/rate-limit').pickupSessionOpenLimiter(req, res, next), async (req, res, next) => {
  try {
    sessionReply(res, await pickupSession.openClientSession({
      credential: req.body?.credential, agent: req.user }));
  } catch (err) { next(err); }
});
router.get('/client-session/:id', authenticate, sessionIdScope, requireRelaisOrAdmin, adminSessionRelay, async (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    if (!UUID_RE.test(req.params.id)) return res.status(400).json({ code: 'PICKUP_SESSION_ID_INVALID' });
    sessionReply(res, await pickupSession.readClientSession({ sessionId: req.params.id, agent: req.user }));
  } catch (err) { next(err); }
});
router.post('/client-session/:id/scan', authenticate, sessionIdScope, requireRelaisOrAdmin, adminSessionRelay, async (req, res, next) => {
  try {
    if (!UUID_RE.test(req.params.id)) return res.status(400).json({ code: 'PICKUP_SESSION_ID_INVALID' });
    sessionReply(res, await pickupSession.scanClientSessionItem({
      sessionId: req.params.id, agent: req.user, code: req.body?.code }));
  } catch (err) { next(err); }
});
router.post('/client-session/:id/confirm', authenticate, sessionIdScope, requireRelaisOrAdmin, adminSessionRelay, async (req, res, next) => {
  try {
    if (!UUID_RE.test(req.params.id)) return res.status(400).json({ code: 'PICKUP_SESSION_ID_INVALID' });
    sessionReply(res, await pickupSession.confirmClientSession({ sessionId: req.params.id, agent: req.user }));
  } catch (err) { next(err); }
});
router.post('/client-session/:id/cancel', authenticate, sessionIdScope, requireRelaisOrAdmin, adminSessionRelay, async (req, res, next) => {
  try {
    if (!UUID_RE.test(req.params.id)) return res.status(400).json({ code: 'PICKUP_SESSION_ID_INVALID' });
    sessionReply(res, await pickupSession.cancelClientSession({ sessionId: req.params.id, agent: req.user }));
  } catch (err) { next(err); }
});

// cacheCodeForReveal : voir services/pickup-secret-service.js (O7.2 Cycle B)

module.exports = router;
