/**
 * @feature       orders
 * @type          feature
 * @domain        orders
 * @status        production
 * @owner         backend-core
 * @since         2025-09
 * @doctrine      docs/doctrine/FEATURE_DOCTRINE.md
 * @registry      docs/doctrine/APP_FEATURE_REGISTRY.md
 */
'use strict';

module.exports = {

  // ── Identite ─────────────────────────────────────────────────────────────
  name:     'orders',
  type:     'feature',   // feature | transversal
  domain:   'orders',
  status:   'production',   // draft | staging | production | deprecated
  owner:    'backend-core',
  since:    '2025-09',
  doctrine: 'docs/doctrine/FEATURE_DOCTRINE.md',

  // ── Service rendu ────────────────────────────────────────────────────────
  service: 'Faire exister une commande, de la creation au statut final, avec un cout figure et une reference lisible.',

  // ── Perimetre ────────────────────────────────────────────────────────────
  perimeter: {
    in: [
      'creation, annulation, machine de statut de la commande',
      'vague de tri temporaire interne, références V1 historiques et V2 commande 00 / unités 01–99 sous opt-in distinct, non activé avant certification',
      'snapshot de cout a la commande',
      'rattachement aux colis et aux achats fournisseurs',
      'collecte QR au retrait',
      'projection checkout boutique : finalisation d’une sélection en commande, sans ownership de l’encaissement',
      'workflow de litige (disputes) : statut open/processing/resolved/closed et note de résolution — services/dispute-mutation-service.js, jamais refund_kmf/refund_eur, qui restent hors de ce workflow (voir refunds ci-dessous)',
      'SAV V1 : demande de retour rattachée à un article réellement remis, sans preuve de reprise physique ni mouvement financier',
    ],
    out: [
      'encaissement du paiement (feature payments)',
      'logique panier partage (feature shared-cart, consommatrice d\'orders)',
      'remboursement (feature refunds, lecture seule sur orders) — le montant refund_kmf/refund_eur d\'un litige n\'est ni lu ni écrit par le workflow de statut, même quand le litige passe resolved/closed',
      'tarification (feature economic-engine, orders ne fait que la consommer)',
      'matérialisation, conservation et téléchargement des factures (feature documents ; orders ne fournit que l’événement confirmé et les données source)',
      'engagement fournisseur : création, confirmation, réception et annulation d\'un bon de commande ' +
        '(feature purchasing, scindée d\'orders au Lot O1.4, 2026-07-12) — orders déclenche ' +
        'la synchronisation d\'annulation via l\'API interne purchasing, sans SQL direct sur purchase_orders',
    ],
  },

  // ── Perimetre fichiers ───────────────────────────────────────────────────
  docs: [
    'docs/doctrine/DOCTRINE_ANNULATION.md',
    'docs/doctrine/DOCTRINE_HUB_PHYSICAL_IDENTITY.md',
    'docs/doctrine/CHECKOUT_UNIFIED_ATTACK.md',
    'docs/contract/LOCAL_RELAY_RECEIPT_P0_20261102.md',
    'docs/doctrine/DOCTRINE_RETOURS_PRODUIT.md',
  ],

  files: {
    ci: [
      // Debt Zero D5 (2026-12) — workflows rattachés d’après les scripts et tests qu’ils exécutent.
      '.github/workflows/golden-two-orders-inventory.yml',
      '.github/workflows/order-wave-branch-preflight.yml',
      '.github/workflows/staging-g6-a-client-guard-issue.yml',
      '.github/workflows/staging-g6-a-cm-cg-buyer-chromium.yml',
      '.github/workflows/staging-g6-a-order-readback-issue.yml',
      '.github/workflows/staging-g6-a-price-snapshot-diagnostic.yml',
      '.github/workflows/staging-g6-km-real-buyer-otp-order.yml',
      '.github/workflows/staging-g6-order-readonly-readback.yml',
      '.github/workflows/staging-g6-p2-buyer-cart-checkout-readonly.yml',
      '.github/workflows/staging-v44-dashboard-d1-create-orders.yml',
      '.github/workflows/staging-v44-dashboard-orders-readonly.yml',
    ],
    migrations: [
      'migrations/472_order_article_reference_v2.sql',
      'migrations/473_order_reference_v2_relay_receipts.sql',
      'migrations/474_order_reference_v2_pickup.sql',
    ],
    utils: [
      'utils/orderParcelLinkRules.js',
    ],
    services: [
      'services/checkout-qualified-supplier-guard.js',
      'services/order-service.js',
      'services/order-delivery-wave-service.js',
      'services/order-reference-v2.js',
      'services/order-read-authorization.js',
      'services/guided-journey-facts-service.js',
      'services/verify-qr-collection.js',
      'services/qr-collection-core.js',
      'services/order-cost-snapshot.js',
      'services/order-display-snapshot.js',
      'services/order-status-machine.js',
      'services/g6-hub-recipe-closure.js',
      'services/order-financial-closure-reconciliation.js',
      'services/order-financial-closure-signal.js',
      'services/order-checkout-service.js',
      'services/order-checkout-idempotency.js',
      'services/checkout-observation-reader.js',
      'services/public-cart-quote-service.js',
      'services/rct1-checkout-reference-guard.js',
      'services/hub-v1-fixture-checkout-guard.js',
      'services/hub-v1-fixture-payment.js',
      'services/dashboard-rct1-orders.js',
      'services/order-checkout-item-resolution.js',
      'services/order-checkout-persistence.js',
      'services/order-fx-snapshot.js',
      'services/order-post-commit-hooks.js',
      'services/admin-order-refund.js',
      'services/dispute-mutation-service.js',
      'services/relay-return-request-service.js',
      'services/relay-return-compensation-service.js',
      'services/sav-replacement-order.js',
      'services/cancel-order-purchase-orders.js',
      'services/order-payment-confirmation.js',
      'services/order-item-availability-service.js',
      'services/order-item-refund-settlement.js',
      'services/order-mutation-service.js',
      'services/payment-service.js',
    ],
    routes: [
      'routes/admin/orders.js',
      'routes/admin/delete-order-cascade.js',
      'routes/orders.js',
      'routes/orders/detail.js',
      'routes/guided-journey.js',
      'routes/orders/parcels.js',
      'routes/orders/status.js',
      'routes/orders/create.js',
      'routes/orders/qr.js',
      'routes/orders/list.js',
      'routes/orders/cancel.js',
      'routes/order-api-v2.js',
    ],
    boutique: [
      // Projection checkout frontend canonique — décision produit 2026-08.
      // Le domaine UI reste "checkout", mais l'owner métier est orders.
      'js/b-checkout.js',
      'js/b-checkout-render.js',
      'css/checkout-vertical-rail.css',
    ],
    tests: [
      'tests/unit/guided-journey-facts-service.test.js',
      'tests/unit/guided-journey-route.test.js',
      'tests/unit/checkout-observation-reader.test.js',
      'tests/unit/order-fx-snapshot.test.js',
      'tests/unit/g6-hub-recipe-closure.test.js',
      'tests/unit/rct1-checkout-reference-guard.test.js',
      'tests/unit/dashboard-rct1-orders.test.js',
      'tests/unit/order-status-schema-canonical-closure.test.js',
      'tests/unit/order-fulfillment-snapshot-migration.test.js',
      'tests/unit/order-fulfillment-snapshot.test.js',
      'tests/unit/order-status-machine-mobile-money.test.js',
      'tests/unit/order-status-local-receipt.test.js',
      'tests/e2e-api/orders.local-relay-receipt.e2e.test.js',
      'tests/unit/qr-collection-core-emission.test.js',
      // E2E fonctionnel — preuve d'unicite de remise (Lot 1 retrait-secours).
      'tests/e2e-api/orders.single-collect.e2e.test.js',
      // E2E fonctionnel Feature First — orders est PROPRIETAIRE ;
      // auth, catalog, logistics et business-rules sont traversees.
      'tests/e2e-api/orders.cancellation-doctrine.e2e.test.js',
      // E2E fonctionnel Feature First (chantier E2E positive-contracts).
      // Scénario vertical : orders est la feature PROPRIETAIRE ; auth,
      // catalog, payments et logistics sont traversées, pas co-proprietaires.
      'tests/e2e-api/orders.checkout-payment-cycle.e2e.test.js',
      'tests/e2e-api/customer-to-customer.golden.e2e.test.js',
      // E2E fonctionnel — chantier currency debt (audit 09-2026), LOT 1a.
      // Preuve contre Postgres réel que orders.total_kmf (migration 213,
      // integer -> numeric) reste correcte : décodage number (pas string),
      // centimes préservés, deux vues dépendantes (suppliers_stats,
      // v_order_margins) et deux fonctions PL/pgSQL (compute_real_margin,
      // auto_unsold) inchangées en valeur.
      'tests/e2e-api/orders.total-kmf-numeric.e2e.test.js',
      // E2E fonctionnel — chantier currency debt, LOT 1b. Les 10 colonnes
      // monétaires restantes d'orders (migration 214, integer -> numeric),
      // suite de la 213. Couvre spécifiquement le trigger column-specific
      // trg_compute_real_margin (BEFORE UPDATE OF cost_real_kmf) : Postgres
      // bloque un ALTER TYPE sur une colonne référencée par la DÉFINITION
      // d'un trigger, pas seulement son corps — trouvé par exécution réelle.
      'tests/e2e-api/orders.remaining-kmf-numeric.e2e.test.js',
      // E2E fonctionnel — chantier currency debt, LOT 6. Les 4 colonnes de
      // PRIX LIGNE (order_items/basket_items/product_skus/product_variants),
      // les plus exposées du chantier (86 fichiers chacune). Comble une
      // incohérence des lots précédents : orders.total_kmf était numeric
      // mais ses propres lignes ne l'étaient pas — un total à centimes était
      // structurellement impossible.
      'tests/e2e-api/orders.line-prices-numeric.e2e.test.js',
      'tests/unit/admin-order-refund.test.js',
      'tests/unit/order-read-authorization.test.js',
      'tests/unit/admin-order-refund-payment-service.test.js',
      'tests/unit/cancel-order-purchase-orders.test.js',
      'tests/unit/delete-order-cascade.test.js',
      'tests/unit/order-api-v2.test.js',
      'tests/unit/order-cost-snapshot.test.js',
      'tests/unit/order-display-snapshot.test.js',
      'tests/integration/order-display-snapshot.test.js',
      'tests/unit/order-payment-confirmation.test.js',
      'tests/unit/order-checkout-service-relay-boundary.test.js',
      'tests/unit/hub-v1-fixture-checkout-guard.test.js',
      'tests/unit/hub-v1-fixture-payment.test.js',
      'tests/integration/hub-v1-fixture-payment-postgres.test.js',
      'tests/integration/hub-v1-atomic-checkout-payment-postgres.test.js',
      'tests/unit/order-checkout-item-resolution.test.js',
      'tests/unit/order-checkout-persistence.test.js',
      'tests/unit/order-post-commit-hooks.test.js',
      'tests/unit/order-item-availability-service.test.js',
      'tests/unit/order-item-refund-settlement.test.js',
      'tests/unit/order-mutation-service.test.js',
      'tests/unit/dispute-mutation-service.test.js',
      'tests/unit/relay-return-request-service.test.js',
      'tests/unit/relay-return-compensation-service.test.js',
      'tests/unit/sav-replacement-order.test.js',
      'tests/unit/payment-service.test.js',
      'tests/unit/order-service.test.js',
      'tests/unit/order-delivery-wave-service.test.js',
      'tests/unit/order-reference-v2.test.js',
      'tests/unit/pickup-client-session.test.js',
      'tests/integration/order-delivery-wave-migration-postgres.test.js',
      'tests/unit/orderParcelLinkRules.test.js',
      'tests/unit/orders-parcels-route.test.js',
      'tests/unit/parcels.test.js',
      'tests/unit/qr.test.js',
      'tests/unit/qr-collection-core.test.js',
      'tests/unit/verify-qr-collection.test.js',
      'tests/integration/admin-order-refund-payment-service.test.js',
      'tests/unit/cash-operations.test.js',
      'tests/unit/confirm-payment-cycle.test.js',
      'tests/unit/order-status-machine.test.js',
      'tests/unit/order-financial-closure-reconciliation.test.js',
      'tests/unit/order-financial-closure-signal.test.js',
      'tests/unit/order-status-client-notifications.test.js',
      // Rapatriés depuis features/notification.feature.js (doublon singulier
      // supprimé, audit 2026-07-06 §2d) — mal rangés là-bas : ils testent en
      // réalité routes/orders.js et ses sous-routers (déjà possédés ci-dessus
      // dans files.routes), pas le domaine notification.
      'tests/unit/orders-aggregator-route.test.js',
      'tests/unit/orders-cancel-route.test.js',
      'tests/unit/orders-create-route.test.js',
      'tests/unit/checkout-qualified-supplier-guard.test.js',
      'tests/unit/order-checkout-idempotency.test.js',
      'tests/unit/v43-checkout-observation.test.js',
      'tests/integration/checkout-idempotency-postgres.test.js',
      'tests/unit/public-cart-quote-service.test.js',
      'tests/unit/order-checkout-market-lifecycle.test.js',
      'tests/unit/orders-detail.test.js',
      'tests/unit/orders-list.test.js',
      'tests/unit/orders-status-route.test.js',
    ],
  },

  // ── Contrat d'interface ──────────────────────────────────────────────────
  // ── Tables DB (inféré, audit 2026-07-06, §axe2 ; revérifié campagne WNO 2026-08) ─
  // Généré par parsing réel des appels .query() (pas un grep de mots) :
  // R = lu par cette feature, W = écrit par cette feature, RW = les deux.
  // Une table listée ici pour PLUSIEURS features est une vraie propriété
  // partagée détectée dans le code, pas un artefact de méthode — à
  // documenter explicitement si volontaire, ou à re-scoper sinon.
  // Champ auto-généré : à corriger à la main si une requête dynamique
  // (nom de table construit par variable) a échappé au scan.
  //
  // LOT1 WRITER-NOT-OWNER : purchase_orders a quitté le périmètre DB d'orders.
  // cancel-order-purchase-orders.js est désormais un wrapper sans SQL vers
  // services/purchasing-cancel-service.js, propriétaire du lifecycle PO.
  db: {
    tables: [
      'suppliers: R',
      'customs_history: W',
      'disputes: W',
      'order_comments: W',
      'order_item_cost_imputations: RW',
      'order_items: RW!',  // OWNER (campagne WRITER-NOT-OWNER, 2026-08)
      'order_status_history: RW',
      'pickup_client_sessions: RW!', // QR pickup lifecycle, owned by orders
      'pickup_client_session_items: RW!', // exact handover evidence
      'orders: RW!',  // OWNER (campagne WRITER-NOT-OWNER, 2026-08)
      'incidents: R',
      'international_shipment_relay_receipts: R',
      'international_shipment_hub_units: R',
      'hub_scan_label_box_scans: R',
      'hub_scan_labels: R',
      'hub_purchase_allocations: R',
      'relay_return_compensations: RW!', // Compensation SAV, décision unique (A1)
      'order_delivery_waves: RW!', // staging/isolated test, grouped by verified recipient ID
      'order_reference_v2_cursors: RW!', // immutable allocation cursor, no recycled roots
      'order_reference_units: RW!', // immutable commercial unit ordinals
      'order_reference_unit_labels: RW!', // canonical received QR mapping
      'order_reference_unit_receipts: RW!', // exact immutable receipt of reserved unit
      'order_checkout_idempotency: RW!', // Unique checkout claim (migration 408 ; staged, pas encore live)
      'parcel_items: R',
      'parcels: R',
      'product_variants: R',  // W-via:product-admin-service (adjustStock variantes)
      'products: R',          // W-via:product-admin-service (adjustStock — order-payment-confirmation.js, order-status-machine.js)
      'recipients: RW',
      'refunds: R',
      'refund_execution_intents: R',
      'order_item_refund_reservations: R',
      'local_item_refund_reservations: R',
      'relais: R',
      'sms_log: W',
      'users: R',
      'scans: W~',
      'signals: R',              // W-via:signal-service
    ],
  },

  security: {
    status: 'CONFIRMED_MIXED',
    authedRoutesDetected: 32,
    totalRoutes: 34,
    note: "La facture a été transférée à documents et n'expose plus de route publique. La seule capability publique restante dans orders est GET /api/orders/retrait/:token, validée par verify-qr-collection.js.",
  },
  contract: {
    exposes: [
      "POST /api/admin/orders/:id/items/:itemId/local-refund-reservations",
      "POST /api/admin/orders/:id/items/:itemId/local-refund-reservations/:reservationId/authorize-cash",
      "POST /api/admin/orders/:id/items/:itemId/local-refund-reservations/:reservationId/manual-mobile/:action",
      "POST /api/admin/orders/:id/items/:itemId/n27-remnant-reservations",
      "POST /api/admin/orders/:id/items/:itemId/refund-reservations",
      "POST /api/admin/orders/:id/items/:itemId/refund-reservations/:reservationId/execute",
      "POST /api/admin/orders/:id/items/:itemId/refund-reservations/:reservationId/reconcile",
      "GET /api/admin/orders/:orderReference/item-refund-context",
      "GET /api/admin/orders/:orderReference/n27-remnant-context",
      "GET /api/admin/orders/item-refund-readiness",
      "GET /api/admin/orders/local-refunds",
      "GET /api/admin/orders/n27-remnant-readiness",
      "POST /api/orders/:id/close-g6-hub-recipe",
      "POST /api/orders/preview",
      "POST /api/orders/quote-pdf",
      'GET/POST /api/orders',
      'GET /api/orders/:ref',
      'POST /api/orders/:id/cancel',
      // Rapatriées depuis le route-registry (audit 2026-07-06, lot interface-inverse)
      // — routes réelles câblées via bootstrap/api-routes.js, jamais déclarées jusqu'ici.
      'GET /api/admin/orders',
      'DELETE /api/admin/orders/:id',
      'POST /api/admin/orders/:id/refund',
      'POST /api/orders/:id/cancel-backorder',
      'PATCH /api/orders/:id/cost',
      'GET /api/orders/:id/history',
      'GET /api/guided-journey/orders/:reference',
      'POST /api/orders/:id/mark-availability',
      'GET /api/orders/:id/parcels',
      'POST /api/orders/:id/partial-ship',
      'POST /api/orders/:id/qr-token',
      'PATCH /api/orders/:id/status',
      'POST /api/orders/:id/local-relay-receipt',
      'GET /api/orders/:id/sub-orders',
      'GET /api/orders/credits',
      'PATCH /api/orders/parcels/:parcelId/status',
      'GET /api/orders/problems',
      'GET /api/orders/relais',
      'GET /api/orders/retrait/:token',
      'PATCH /api/orders/sub-orders/:subId/status',
      'GET /api/v2/orders',
      'GET /api/v2/orders/:ref',
      'POST /api/v2/orders/:ref/confirm-cash',
      'POST /api/v2/orders/:ref/create-parcel',
      'GET /api/v2/orders/pending-cash',
      'GET /api/v2/orders/ready-for-parcel',
    ],
    // O7.3 (provider orders) : formalise transitionOrderStatus() comme
    // capacité exposée cross-feature. Ownership déjà confirmé O7.1 (WRITER !=
    // LIFECYCLE OWNER — orders reste seul lifecycle owner, le simulateur ne
    // fait que déclencher via cette fonction, jamais d'écriture directe sur
    // orders.status). Le reste de la state machine (ORDER_STATUSES,
    // VALID_TRANSITIONS, TRANSITION_ROLES, STATUS_RANK, STATUS_TIMESTAMP,
    // isForwardTransition, appendOrderHistoryNote) reste interne à orders,
    // non exposé cross-feature. Voir docs/O7_3_BOUNDARY_ANALYSIS.md.
    internalApi: [
      { fn: 'transitionOrderStatus', file: 'services/order-status-machine.js' },
      // LOT11 ? persistence canonique orders.payment_status.
      // La matrice m?tier de transition reste fournie par payments/payment-status-validator.
      { fn: 'markPaid', file: 'services/payment-service.js' },
      { fn: 'markRefunded', file: 'services/payment-service.js' },
      { fn: 'markFailed', file: 'services/payment-service.js' },
      // Non-production uniquement : chaos-test explicite, écriture conservée chez l'owner payment.
      { fn: 'forcePaymentStatusForSimulation', file: 'services/payment-service.js' },
      { fn: 'setInventoryCompletion', file: 'services/order-mutation-service.js' },
      { fn: 'recomputeCustomsCosts', file: 'services/order-mutation-service.js' },
      { fn: 'backfillRoutingFields', file: 'services/order-mutation-service.js' },
      { fn: 'setStripePaymentId', file: 'services/order-mutation-service.js' },
      { fn: 'setPaypalOrderId', file: 'services/order-mutation-service.js' },
      { fn: 'setPaypalCaptureMetadata', file: 'services/order-mutation-service.js' },
      { fn: 'setPaypalCaptureId', file: 'services/order-mutation-service.js' },
      { fn: 'appendOrderNote', file: 'services/order-mutation-service.js' },
      { fn: 'markCashPaidAt', file: 'services/order-mutation-service.js' },
      { fn: 'markCashReminderSent', file: 'services/order-mutation-service.js' },
      { fn: 'setWalletApplied', file: 'services/order-mutation-service.js' },
      { fn: 'setSupplierSnapshot', file: 'services/order-mutation-service.js' },
      { fn: 'setComputedStatus', file: 'services/order-mutation-service.js' },
      { fn: 'writePickupSecret', file: 'services/order-mutation-service.js' },
      { fn: 'setPickupAttemptState', file: 'services/order-mutation-service.js' },
      { fn: 'setPickupAttemptsOnly', file: 'services/order-mutation-service.js' },
      { fn: 'setExceptionalPickupAttemptState', file: 'services/order-mutation-service.js' },
      { fn: 'setCollectedByName', file: 'services/order-mutation-service.js' },
      { fn: 'recordPickupRegeneration', file: 'services/order-mutation-service.js' },
      { fn: 'markPickupSecretRevealed', file: 'services/order-mutation-service.js' },
      { fn: 'finalizePickupCollection', file: 'services/order-mutation-service.js' },
      { fn: 'updateOrderItemAvailabilityDetails', file: 'services/order-item-availability-service.js' },
      { fn: 'setOrderItemAvailabilityStatus', file: 'services/order-item-availability-service.js' },
      // Projection frontend orders : points d'entrée consommés notamment
      // par shared-cart ; payment reste une capacité traversée.
      { fn: 'checkoutCart', file: 'public/boutique/js/b-checkout.js' },
      { fn: 'makeInput', file: 'public/boutique/js/b-checkout.js' },
    ],
    consumes: [
      'sourcing (lecture de la continuité qualifiée de l’offre avant checkout, sans écriture Sourcing)',
      'supplier-connectivity (identité fournisseur et contrôle de disponibilité canonique avant checkout)',
      'dashboard (RCT1 canonical projection reuses dashboard-orders LIFECYCLE read-only contract; service dashboard-rct1-orders.js -> services/dashboard-orders.js)',
      'market-delegation (order-read-authorization.js consulte operations.read pour borner les détails de commande au marché délégué ; aucune capability ou identité reçue du client n’est une preuve)',
      'platform-ops (monitoring/exploitation transverse observé dans le code)',
      'infrastructure (dépendance technique transversale observée : DB, logger, helpers ou bootstrap possédés par infrastructure)',
      'decision-signals (sink durable Action Center pour le signal de clôture financière en attente des faits économiques via signal-service)',
      'decision-signals (projection transactionnelle du cycle de vie des litiges clients via signal-service)',
      'incident-management (G6-CLEANUP : création gouvernée d’un incident de quarantaine pour chaque unité physique conservée au Hub, via incident-write-service)',
      "business-rules (FF-C1 2026-07-29 — lecture du référentiel de règles métier ; preuve: routes/orders/create.js -> utils/rules.js ; routes/orders/qr.js -> utils/rules.js ; routes/orders/list.js -> utils/rules.js ; +1)",
'wallet (application credit)',
      'economic-engine (cout figure a la commande)',
      'logistics (rattachement colis ; couverture physique de réception : order-physical-coverage-service, gate C2 vers preparation)',
      'catalog (lecture produit)',
      'market-autonomy (prix LOCAL_ACTIVE résolu depuis le market_id serveur du relais avant snapshot de commande)',
      'local-stock (Vague 2 D2 — allocateForOrderItem à la création de commande, ' +
        'consumeAllocationsForOrder/releaseAllocationsForOrder sur les transitions ' +
        'confirmed/cancelled ; preuve: routes/orders/create.js -> services/local-stock-service.js ; ' +
        'services/order-status-machine.js -> services/local-stock-service.js)',
      'market (F4 — le checkout vérifie lifecycle_status depuis relais.market_id serveur et refuse toute commande hors ACTIVE ; P3 — resolveDisplaySnapshot() résout le contexte marché du client ' +
        'via utils/currency.js ; preuve: services/order-display-snapshot.js -> utils/currency.js)',
      'purchasing (engagement fournisseur + sync annulation via syncPurchaseOrdersOnOrderCancel ; aucun SQL direct orders -> purchase_orders)',
      'loyalty (remise palier au checkout + recalcul apres commande — services/loyalty-service.js getLoyaltyDiscount/recalculateLoyalty, O7.3 provider loyalty)',
      'payments (marque un remboursement — services/payment-service.js markRefunded, O7.3 provider payments)',
      'auth',
      'auth-identity (projection checkout boutique : identité client et téléphone)',
      'customs',
      'documents',
      'notifications (projection idempotente du retrait disponible)',
      'refunds',
      'shared-cart (projection frontend orders-client uniquement : consommation via shared-cart-surface-api.js / shared-cart-library-api.js ; aucun import direct des internes group/* ; côté backend, appelle services/cart-share-service.js markShareConvertedToOrder pour lier une commande à un lien de partage — campagne WRITER-NOT-OWNER 2026-08, plus de SQL direct sur cart_shares)',
    ],
  },

  // ── Autorite ─────────────────────────────────────────────────────────────
  authority: 'backend-core — tout changement de la machine de statut ou du schema order_reference doit etre valide par le proprietaire de order-status-machine.js',

  // ── Invariants propres ───────────────────────────────────────────────────
  invariants: [
    { statement: 'V2 : racine non recyclable par marché/relais, commande 00, unités 01 à 99 réservées atomiquement ; numéro court strictement contextualisé ; QR opaque distinct', test: 'tests/unit/order-reference-v2.test.js' },
    { statement: 'Remise locale : session client x relais obligatoire ; colis historique attesté sans code SKU accepté uniquement pour une ligne unique et dans la quantité disponible ; ambiguïté refusée, V2 exige une unité article prouvée', test: 'tests/unit/pickup-client-session.test.js' },
    { statement: 'les détails, historiques et colis d’une commande sont lus uniquement par son client, un agent du relais lié, un agent Hub central ou un market_operator délégué à operations.read ; les autres lectures échouent sans divulgation',
      test: 'tests/unit/order-read-authorization.test.js' },
    { statement: 'la recette guidée lit d’une commande des comptes et des étapes seulement, sans client ni montant, sous la règle de lecture existante ; le transitaire ne lit que ce qui lui a été remis ; tout refus répond « introuvable »',
      test: 'tests/unit/guided-journey-facts-service.test.js' },
    { statement: 'annulation libre et 100% avant l’achat fournisseur engagé ; ensuite commande ferme, même dans les 24 h, sauf exception motivée de la direction avant rangement en KomBox (DOCTRINE_ANNULATION v1.2)',
      test: 'tests/unit/orders-cancel-route.test.js' },
    'le badge Remboursable/Ferme du suivi EST le contrat : il ne dit jamais autre chose que ce que le code fait',
    { statement: 'orders.total_kmf (numeric depuis la migration 213) reste décodée en number côté JS, jamais en string — sans quoi toute arithmétique bare sur ce champ deviendrait une concaténation de chaînes',
      test: 'tests/e2e-api/orders.total-kmf-numeric.e2e.test.js' },
    { statement: 'les prix LIGNE (order_items/basket_items/product_skus/product_variants) sont numeric depuis la migration 219 : la somme des lignes à centimes égale exactement orders.total_kmf, ce qui était structurellement impossible tant que les lignes restaient integer',
      test: 'tests/e2e-api/orders.line-prices-numeric.e2e.test.js' },
    { statement: 'les 10 colonnes monétaires restantes d\'orders (migration 214) conservent leurs centimes après conversion, et trg_compute_real_margin reste strictement column-specific (BEFORE UPDATE OF cost_real_kmf), vérifié par inspection directe de la définition en base, pas par inférence comportementale',
      test: 'tests/e2e-api/orders.remaining-kmf-numeric.e2e.test.js' },
    { statement: 'tout remboursement retourne au payeur, jamais au destinataire',
      test: 'tests/invariants/orders.refund-to-payer.test.js' },
    { statement: 'le workflow de statut d\'un litige (dispute-mutation-service.js) n\'écrit jamais refund_kmf ni refund_eur, quel que soit le statut atteint — le montant reste une décision distincte, jamais un effet de bord d\'un changement de statut',
      test: 'tests/unit/dispute-mutation-service.test.js' },
    { statement: 'la fermeture financière est une projection read-only et fail-closed : le chemin normal exige HANDOFF_MATCHED + customer payment paid + aucun incident actif + aucun refund en attente + aucun supplier payment ambigu/mismatched/non prouvé ; les terminaux refunded/cancelled exigent leurs faits de remboursement cohérents et un remplacement résolu ne ferme qu après la vraie remise du lot de remplacement',
      test: 'tests/unit/order-financial-closure-reconciliation.test.js' },
    { statement: 'le Golden customer-to-customer PostgreSQL prouve sur une même commande que chaque couture est indépendante : tracking fournisseur ne vaut pas réception Hub, available ne vaut pas handoff, et FINANCIAL_CLOSE_MATCHED n apparaît qu après payment fournisseur prouvé, fulfillment, RECEIVE Hub, Market leg et scan de remise autorisé',
      test: 'tests/e2e-api/customer-to-customer.golden.e2e.test.js' },
    { statement: 'reference de commande lisible et unique',
      test: 'tests/e2e-api/orders.cancellation-doctrine.e2e.test.js' },
    { statement: 'snapshot de cout figure a la creation, jamais recalcule retroactivement',
      test: 'tests/e2e-api/orders.cancellation-doctrine.e2e.test.js' },
    'transition de statut uniquement via order-status-machine.js',
    'annulation libere les achats fournisseurs lies dans la meme transaction via purchasing',
  ],

  // ── Classification ────────────────────────────────────────────────────────
  classification: {
    axis:     'business',
    kind:     'business-feature',
    decision: 'feature-autonome',
    signals: {
      ownsTables:          true,
      ownsLifecycle:       true,
      activeService:       true,
      multiConsumer:       true,
      ownsMigrations:      false,
      externalSideEffect:  'none',
      surface:             'api+service',
    },
    rationale: [
      'possède le cycle de vie et la machine de statut de la commande, ainsi que ses invariants de transition',
      'expose la commande à plusieurs consommateurs métier sans posséder leurs cycles de paiement, document ou logistique',
      'la facture est un effet documentaire consommant la commande confirmée et appartient à documents',
    ],
  },

};
