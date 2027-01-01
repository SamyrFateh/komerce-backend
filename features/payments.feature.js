/**
 * @feature       payments
 * @type          feature
 * @domain        payment
 * @status        production
 * @owner         backend-core
 * @since         2025-09
 * @doctrine      docs/doctrine/FEATURE_DOCTRINE.md
 * @registry      docs/doctrine/APP_FEATURE_REGISTRY.md
 */
'use strict';

module.exports = {

  // ── Identite ─────────────────────────────────────────────────────────────
  name:     'payments',
  type:     'feature',
  domain:   'payment',
  status:   'production',
  owner:    'backend-core',
  since:    '2025-09',
  doctrine: 'docs/doctrine/FEATURE_DOCTRINE.md',

  classification: {
    "axis": "business",
    "kind": "business-feature",
    "decision": "feature-autonome",
    "signals": {
      "ownsTables": true,
      "ownsLifecycle": true,
      "activeService": true,
      "multiConsumer": true,
      "ownsMigrations": true,
      "externalSideEffect": "payment",
      "surface": "api+webhook+service"
    },
    "rationale": [
      "possède confirmation et idempotence des encaissements Stripe, PayPal, Mobile Money et cash ainsi que les journaux/transactions externes",
      "borne l effet externe de paiement par provider, montant, devise et anti-double-confirmation ; orders ne possède que la commande à payer"
    ]
  },

  // ── Service rendu ────────────────────────────────────────────────────────
  service: 'Encaisser un paiement (carte, PayPal, Mobile Money, especes au retrait) et confirmer son etat de facon idempotente.',

  // ── Perimetre ────────────────────────────────────────────────────────────
  perimeter: {
    in: [
      'integration Stripe et PayPal (intent, capture, webhook, evenements)',
      'Mobile Money multi-provider par marché (Orange Money CM, MTN MoMo CG, KartaPay KM vers MVola/Holo)',
      'réconciliation périodique des paiements Mobile Money pending si callback perdu',
      'paiement cash au retrait et relances cash',
      'contrôle partagé de toute confirmation cash, avec option partenaire de double approbation par acteurs distincts',
      'confirmation de paiement et idempotence webhook/callback',
    ],
    out: [
      'creation de la commande elle-meme (feature orders)',
      'orchestration du checkout boutique (projection frontend de orders)',
      'remboursement (feature refunds, qui consomme payments en lecture)',
      'credit wallet (feature wallet-loyalty)',
    ],
  },

  // ── Perimetre fichiers ───────────────────────────────────────────────────
  files: {
    ci: [
      // Debt Zero D5 (2026-12) — workflows rattachés d’après les scripts et tests qu’ils exécutent.
      '.github/workflows/golden-l4-isolated.yml',
      '.github/workflows/staging-g6-a-cash-relay-eligibility-issue.yml',
      '.github/workflows/staging-g6-a-relay-cash-real-chromium-issue.yml',
      '.github/workflows/staging-g6-canonical-buyer-cash.yml',
      '.github/workflows/staging-g6-dynamic-fresh-buyer-cash.yml',
      '.github/workflows/staging-v44-dashboard-d1-confirm-cash.yml',
      '.github/workflows/staging-v44-r4-m01-cash-fixture.yml',
    ],
    scripts: [
      'scripts/stripe-golden-p4.js',
    ],
    services: [
      'services/payment-qualified-supplier-guard.js',
      'services/payment-status-validator.js',
      'services/cash-reminder-service.js',
      'services/paypal-client.js',
      'services/payment-paypal.js',
      'services/payment-cash-confirm.js',
      'services/payment-stripe.js',
      'services/market-payment-collection-gate.js',
      'services/confirm-pickup-cash-payment.js',
      'services/payment-paypal-events.js',
      'services/cash-operations.js',
      'services/cash-confirmation-control-service.js',
      'services/cash-native-amounts.js',
      'services/cash-deposit-service.js',
      'services/cash-custody-service.js',
      'services/cash-operation-closure.js',
      'services/cash-order-provenance-readonly.js',
      'services/reconciliation-service.js',
      'services/payment-mobile-money.js',
      'services/market-payment-provider-config-service.js',
      'services/market-payment-account-service.js',
      'services/mobile-money-reconciliation.js',
      'services/mobile-money/registry.js',
      'services/mobile-money/orange-money-cm.js',
      'services/mobile-money/mtn-momo-cg.js',
      'services/mobile-money/kartapay-km.js',
    ],
    routes: [
      'routes/cash.js',
      'routes/payments.js',
      'routes/pickup-pay-cash.js',
      'routes/payments-paypal.js',
      'routes/payments-mobile-money.js',
      'routes/admin-market-payment-accounts.js',
      'routes/market-delegation-payment-accounts.js',
    ],
    migrations: [
      'migrations/079_paypal_payment_mode.sql',
      'migrations/148_cash_deposit_business_reference.sql',
      'migrations/285_market_payment_accounts.sql',
      'migrations/287_cash_custody_ledger.sql',
      'migrations/288_cash_custody_recipients.sql',
      'migrations/304_cash_custody_provenance_edges.sql',
      'migrations/307_market_central_collection_modes.sql',
      'migrations/169_mobile_money_foundation.sql',
      'migrations/171_kartapay_km_mobile_money.sql',
      'migrations/467_mobile_money_uncertain_status.sql',
      'migrations/199_cash_confirmation_control.sql',
    ],
    boutique: [
      // Payment-specific uniquement. Le tunnel général b-checkout* appartient
      // désormais à la projection frontend de orders.
      'js/b-paypal.js',
      'js/b-mobile-money.js',
      'css/paypal.css',
      'css/mobile-money.css',
    ],
    tests: [
      'tests/unit/cash-custody-service.test.js',
      'tests/unit/market-payment-account-service.test.js',
      'tests/unit/stripe-golden-p4.test.js',
      'tests/unit/admin-market-payment-accounts.test.js',
      'tests/unit/market-payment-collection-gate.test.js',
      'tests/unit/market-delegation-payment-accounts.test.js',
      'tests/unit/isweep-transactional-flows.test.js',
      'tests/unit/payment-fx-authority.test.js',
      'tests/unit/paypal-webhook.test.js',
      'tests/integration/post-o8-payments-seams.test.js',
      'tests/integration/stripe-payment-seams.test.js',
      'tests/e2e-api/payments.stripe-pipeline-p3.e2e.test.js',
      'tests/e2e-api/payments.paypal-webhook-contract.e2e.test.js',
      'tests/e2e-api/payments.paypal-amount-currency.e2e.test.js',
      'tests/unit/payment-cash-confirm.test.js',
      'tests/unit/payment-qualified-supplier-guard.test.js',
      'tests/unit/payment-paypal.test.js',
      'tests/unit/payment-paypal-known-logic-bugs.test.js',
      'tests/unit/payment-status-validator.test.js',
      'tests/unit/payment-stripe.test.js',
      'tests/unit/payments-webhook.test.js',
      'tests/unit/paypal-client.test.js',
      'tests/unit/cash-operations-service.test.js',
      'tests/unit/cash-confirmation-control-service.test.js',
      'tests/unit/cash-deposit-service.test.js',
      'tests/unit/cash-operation-closure.test.js',
      'tests/unit/cash-custody-loss-retry.test.js',
      'tests/unit/cash-custody-receipt-retry.test.js',
      'tests/unit/cash-custody-reversal-read.test.js',
      'tests/unit/cash-custody-reversal-retry.test.js',
      'tests/unit/cash-deposit-creation-retry.test.js',
      'tests/unit/cash-deposit-review-retry.test.js',
      'tests/unit/cash-order-provenance-readonly.test.js',
      'tests/unit/cash-reminder-service.test.js',
      'tests/unit/cash-route.test.js',
      'tests/unit/confirm-pickup-cash-payment.test.js',
      'tests/unit/payment-paypal-events.test.js',
      'tests/unit/payments-paypal.test.js',
      'tests/unit/payments-route.test.js',
      'tests/unit/pickup-pay-cash.test.js',
      'tests/unit/reconciliation-service.test.js',
      'tests/unit/mobile-money-providers.test.js',
      'tests/unit/payment-mobile-money.test.js',
      'tests/unit/market-payment-provider-config-service.test.js',
      'tests/unit/mobile-money-reconciliation.test.js',
      'tests/unit/kartapay-webhook.test.js',
      'public/boutique/tests/unit/b-mobile-money.test.js',
    ],
  },

  // ── Dépôts ───────────────────────────────────────────────────────────────
  repos: {
    backend: 'services/ + routes/ ci-dessus',
    boutique: 'js/b-paypal.js + js/b-mobile-money.js + css/paypal.css + css/mobile-money.css — dépôt "bout", checkout général rattaché à orders',
  },

  // ── Contrat d'interface ──────────────────────────────────────────────────
  docs: [
    'docs/PAYPAL_IMPLEMENTATION_GUIDE.md',
    'docs/contract/MOBILE_MONEY_PAYMENT.md',
    'docs/chantier/FLOW_AUDIT_CASH_G1.md',
    'docs/chantier/FLOW_AUDIT_STRIPE_G2.md',
    'docs/chantier/I_SWEEP_1_PICKUP_CASH_PATCH.md',
    'docs/chantier/STRIPE_WEBHOOK_AUDIT_D2.md',
    'docs/ops/PAYPAL_POSITIONNEMENT.md',
  ],

  // ── Tables DB ─────────────────────────────────────────────────────────────
  db: {
    tables: [
      'cash_collections: RW',
      'cash_deposit_allocations: RW',
      'cash_deposits: RW',
      'market_cash_destinations: RW',
      'cash_confirmation_controls: RW',
      'finance_operation_closures: RW~', // Journal technique de non-exécution, namespace cash uniquement ; lifecycle owner settlement (migration 466).
      'market_cash_control_policies: R',
      'market_operating_assignments: R',
      'incidents: R',
      'market_payment_providers: RW!',
      'market_central_collection_modes: RW!',
      'mobile_money_transactions: RW',
      'order_items: R',
      'orders: R',
      'parcel_items: R',
      'parcels: R',
      'paypal_events_processed: RW',
      'scan_events: R',
      'stripe_events_processed: RW',
      'users: R',
      'cash_custody_losses: RW!',
      'cash_custody_receipts: RW!',
      'market_payment_accounts: RW!',
    ],
  },

  security: {
    status: 'CONFIRMED_MIXED',
    authedRoutesDetected: 13,
    totalRoutes: 19,
    note: "Stripe/PayPal conservent leurs gardes existantes. Mobile Money ajoute des routes utilisateur protégées, des callbacks publics qui relisent le statut serveur-à-serveur, et pour KartaPay un webhook HMAC vérifié avant cette relecture. Les secrets providers restent exclusivement en environnement.",
  },
  contract: {
    exposes: [
      "POST /api/admin/market-payment-accounts/:accountId/status",
      "POST /api/admin/market-payment-accounts/:accountId/verify",
      "GET /api/admin/market-payment-accounts/markets/:marketCode",
      "POST /api/admin/market-payment-accounts/markets/:marketCode",
      "GET /api/market-delegation/markets/:marketCode/payment-accounts",
      'POST /api/payments/stripe/intent',
      'POST /api/payments/paypal/webhook',
      'POST /api/payments/cash/confirm',
      'GET /api/payments/mobile-money/availability',
      'POST /api/payments/mobile-money/initiate',
      'GET /api/payments/mobile-money/transactions/:transactionId',
      'POST /api/payments/mobile-money/transactions/:transactionId/refresh',
      'POST /api/payments/mobile-money/callback/:provider/:transactionId',
      'POST /api/payments/mobile-money/webhook/:provider',
      'GET /api/payments/mobile-money/admin/pending',
      'POST /api/cash/collect/:orderId',
      'GET /api/cash/collections',
      'POST /api/cash/deposit',
      'GET /api/cash/deposits',
      'POST /api/cash/deposits/:id/dispute',
      'POST /api/cash/deposits/:id/verify',
      'GET /api/cash/reconciliation',
      'GET /api/cash/reconciliation/agents',
      'GET /api/cash/uncollected',
      'GET /api/payments/config',
      'POST /api/payments/paypal/capture/:paypalOrderId',
      'POST /api/payments/paypal/create-order',
      'POST /api/payments/paypal/refund/:orderId',
      'GET /api/payments/rates',
      'POST /api/payments/stripe/webhook',
    ],
    internalApi: [],
    consumes: [
      'market-control-plane (réglage « Seul » ou « En équipe » du marché, lu avant d’exiger une deuxième personne)',
      'auth-identity (dépendance data cross-feature observée et gouvernée par O5)',
      'incident-management (incident persistence via incident-write-service)',
      'infrastructure (DB, logger, Currency Boundary et bootstrap)',
      'platform-ops (monitoring et exploitation technique)',
      'auth (garde de route et contexte identité)',
      'refunds (orchestration du remboursement)',
      'documents (émission facture/reçu)',
      'notifications (émission de message)',
      'business-rules (lecture du référentiel de règles métier)',
      'orders (commande a payer et point d entrée unique payment -> stock)',
      'market (market_id et devise native du rail)',
      'logistics (generation du code retrait pickup au moment du paiement)',
      'loyalty (recalcul de palier apres paiement confirme)',
      'purchasing (verification/reapprovisionnement apres encaissement)',
      'market-delegation (politique de contrôle cash du partenaire ; payments reste propriétaire de la vérité d’encaissement)',
    ],
  },

  // ── Autorite ─────────────────────────────────────────────────────────────
  authority: 'backend-core — tout changement de provider, callback, webhook ou logique d idempotence paiement doit etre valide par le propriétaire payments.',

  // ── Invariants propres ───────────────────────────────────────────────────
  invariants: [
    { statement: 'FA-13/24 : un succès Mobile Money exige une preuve de montant et devise, et une nouvelle capture sur une commande déjà payée laisse une alerte dans la même transaction.',
      test: 'tests/unit/payment-mobile-money.test.js' },
    { statement: 'FA-12 : un encaissement Stripe hors cycle laisse une alerte et un événement atomiques, même si la confirmation est rejetée ou que la commande est déjà payée.',
      test: 'tests/unit/payment-stripe.test.js' },
    { statement: 'RC-9 : getRefund lit PayPal par GET sans exécuter un refund, rejette tout ID douteux et fournit seulement une preuve à confronter au ledger.',
      test: 'tests/unit/paypal-client.test.js' },
    { statement: 'RC-9 préparation : le client PayPal relaie une clé providerRequestKey validée issue de refund_execution_intents, stable au rejeu, tout en laissant les anciennes routes inchangées tant que la réconciliation est incomplète',
      test: 'tests/unit/paypal-client.test.js' },
    { statement: 'RC-9 — une requête de remboursement PayPal rejouée exige une clé persistante identique ; test témoin du client PayPal courant avec échec attendu sur la clé temporelle',
      test: 'tests/unit/paypal-client.test.js' },
    { statement: 'idempotence stricte sur tout webhook/callback externe',
      test: 'tests/invariants/payments.webhook-idempotency.test.js' },
    { statement: 'une capture PayPal ne confirme la commande que si elle est COMPLETED, en EUR et conforme au montant figé de la commande',
      test: 'tests/e2e-api/payments.paypal-amount-currency.e2e.test.js' },
    { statement: 'Mobile Money ne confirme jamais sur le body callback : le statut est relu chez le provider et montant/devise sont comparés au snapshot transactionnel',
      test: 'tests/unit/payment-mobile-money.test.js' },
    { statement: 'un webhook KartaPay doit être signé, rapproché à la tentative locale, puis relu par API authentifiée avant confirmation',
      test: 'tests/unit/kartapay-webhook.test.js' },
    { statement: 'un callback Mobile Money perdu est repris par une réconciliation périodique bornée et idempotente',
      test: 'tests/unit/mobile-money-reconciliation.test.js' },
    'aucun secret de paiement en dur dans le code',
    { statement: 'un paiement confirme ne peut etre confirme deux fois',
      test: 'tests/invariants/payments.no-double-confirm.test.js' },
    'un provider activé en DB mais non configuré runtime reste indisponible (fail-closed, aucun fallback silencieux)',
    { statement: 'tous les chemins cash passent par un contrôle partagé avant de créer la vérité paiement/stock', test: 'tests/unit/cash-confirmation-control-service.test.js' },
    { statement: 'en DUAL_ALWAYS le premier acteur ne peut jamais être son propre second approbateur', test: 'tests/unit/cash-confirmation-control-service.test.js' },
    { statement: 'le montant cash confirmé reste dérivé de la commande et n’est jamais saisi librement dans le contrôle', test: 'tests/unit/cash-confirmation-control-service.test.js' },
  ],

};