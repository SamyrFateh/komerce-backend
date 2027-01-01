/**
 * @feature       refunds
 * @type          feature
 * @domain        refunds
 * @status        production
 * @owner         backend-core
 * @since         2025-11
 * @doctrine      docs/doctrine/FEATURE_DOCTRINE.md
 * @registry      docs/doctrine/APP_FEATURE_REGISTRY.md
 */
'use strict';

module.exports = {

  // ── Identite ─────────────────────────────────────────────────────────────
  name:     'refunds',
  type:     'feature',   // feature | transversal
  domain:   'refunds',
  status:   'production',   // draft | staging | production | deprecated
  owner:    'backend-core',
  since:    '2025-11',
  doctrine: 'docs/doctrine/FEATURE_DOCTRINE.md',

  classification: {
    "axis": "business",
    "kind": "business-transversal",
    "decision": "feature-transverse",
    "signals": {
      "ownsTables": true,
      "ownsLifecycle": true,
      "activeService": true,
      "multiConsumer": true,
      "ownsMigrations": false,
      "externalSideEffect": "refund",
      "surface": "service"
    },
    "rationale": [
      "orchestre transversalement le remboursement entre paiement, wallet et documents tout en conservant la trace refunds du flux compensatoire",
      "ne constitue pas un domaine métier isolé : il coordonne les frontières propriétaires des features sources et garantit l idempotence par événement"
    ]
  },

  // ── Service rendu ────────────────────────────────────────────────────────
  service: 'Rembourser un client de facon tracable et sans double remboursement, quel que soit le flux appelant.',

  // ── Perimetre ────────────────────────────────────────────────────────────
  perimeter: {
    in: [
      'service de remboursement transverse et son orchestration',
    ],
    out: [
      'credit wallet lui-meme (feature wallet, consommee ici)',
      'reçu de remboursement document (feature documents, consommee ici)',
    ],
  },

  // ── Perimetre fichiers ───────────────────────────────────────────────────
  files: {
    // G8 UI opérateur F1/F2 : formulaire staging, aucun déclencheur de virement.
    utils: [
      'public/g8-remboursements.html',
      'public/css/g8-remboursements.css',
      'public/js/refund-desk.js',
      'public/css/refund-desk.css',
      'public/g6-sav-compensation.html',
      'public/js/g6-sav-compensation.js',
    ],
    migrations: [
      'migrations/416_fable_local_item_refund_reservations.sql',
      'migrations/417_fable_cash_refund_custody_handoff.sql',
      'migrations/418_fable_manual_mobile_money_refund.sql',
      'migrations/525_cash_refund_market_currency.sql',
    ],
    services: [
      'services/refund-service.js',
      'services/refund-desk-service.js',
      'services/item-refund-reservation-service.js',
      'services/n27-remnant-cancellation-service.js',
      'services/local-item-refund-reservation.js',
      'services/local-mobile-refund-handoff.js',
      'services/local-cash-refund-handoff.js',
      'services/item-refund-psp-orchestrator.js',
      'services/refund-intent-ledger.js',
      'services/paypal-refund-authority.js',
      'services/stripe-refund-authority.js',
      'services/sav-ledger-refund.js',
      'services/refund-evidence-verifier.js',
      'services/refund-intent-reconciliation.js',
    ],
    routes: [
      'routes/refund-desk.js',
    ],
    tests: [
      'tests/unit/local-mobile-refund-handoff.test.js',
      'tests/unit/local-cash-refund-handoff.test.js',
      // E2E fonctionnel Feature First — refunds est PROPRIETAIRE du scenario ;
      // orders, payments, wallet, catalog et logistics sont traversees.
      'tests/e2e-api/refunds.no-double-application.e2e.test.js',
      // E2E fonctionnel — chantier currency debt, LOT 7. Les 4 colonnes de
      // flux financier (refunds/store_credits/cash_collections/cash_deposits),
      // 43 fichiers chacune. Montants réellement remis à une personne :
      // les arrondir à l'unité lui faisait perdre des centimes.
      'tests/e2e-api/refunds.credits-cash-numeric.e2e.test.js',
      'tests/unit/refund-service.test.js',
      'tests/unit/item-refund-reservation-service.test.js',
      'tests/unit/local-item-refund-reservation.test.js',
      'tests/e2e-api/refunds.local-shortage-reservation.e2e.test.js',
      'tests/integration/fable-cash-refund-handoff-postgres.test.js',
      'tests/unit/g8-remboursements.test.js',
      'tests/unit/refund-desk-service.test.js',
      'tests/integration/refund-desk-postgres.test.js',
      'tests/e2e/refund-desk.spec.js',
      'tests/unit/n27-remnant-cancellation-service.test.js',
      'tests/unit/g6-negative-scenarios.test.js',
      'tests/unit/g6-n26b-compensation-screen.test.js',
      'tests/staging-canonical/g8-refunds-readonly.spec.js',
      'tests/unit/item-refund-psp-orchestrator.test.js',
      'tests/e2e-api/refunds.item-partial-physical.e2e.test.js',
      'tests/unit/refund-intent-ledger.test.js',
      'tests/unit/paypal-refund-authority.test.js',
      'tests/unit/stripe-refund-authority.test.js',
      'tests/e2e-api/refunds.stripe-business-intent-concurrency.e2e.test.js',
      'tests/e2e-api/refunds.stripe-crash-boundaries.e2e.test.js',
      'tests/unit/sav-ledger-refund.test.js',
      'tests/unit/refund-evidence-verifier.test.js',
      'tests/unit/refund-intent-reconciliation.test.js',
      'tests/e2e-api/refunds.intents-reconciliation.e2e.test.js',
      'tests/e2e-api/refunds.intents-physical-concurrency.e2e.test.js',
      'tests/e2e-api/refunds.intent-provider-reference-unique.e2e.test.js',
      'tests/e2e-api/refunds.durable-intent-ledger.e2e.test.js',
      'tests/unit/refund-stripe-txn-known-risk.test.js',
      'tests/unit/refund-receipt-html.test.js',
    ],
  },

  // ── Contrat d'interface ──────────────────────────────────────────────────
  docs: [],

  // ── Tables DB (inféré, audit 2026-07-06, §axe2) ─────────────────────────
  // Généré par parsing réel des appels .query() (pas un grep de mots) :
  // R = lu par cette feature, W = écrit par cette feature, RW = les deux.
  // Une table listée ici pour PLUSIEURS features est une vraie propriété
  // partagée détectée dans le code, pas un artefact de méthode — à
  // documenter explicitement si volontaire, ou à re-scoper sinon.
  // Champ auto-généré : à corriger à la main si une requête dynamique
  // (nom de table construit par variable) a échappé au scan.
  db: {
    tables: [
      'orders: R',
      'refunds: RW',
      'refund_execution_intents: RW',
      'order_item_refund_reservations: RW',
      'local_item_refund_reservations: RW',
      'local_cash_refund_authorizations: RW',
      'local_cash_refund_payouts: RW',
      'local_mobile_refund_handoffs: RW',
      'order_items: R',
      'products: R',
      'incidents: R',
      'international_shipment_relay_receipts: R',
      'purchase_lines: R',
      'purchase_orders: R',
      'parcels: R',
      'parcel_items: R',
      'wallets: R',
    ],
  },

  security: {
    status: 'CONFIRMED_PROTECTED',
    authedRoutesDetected: 0,
    totalRoutes: 0,
    note: "Feature sans routes HTTP directes. Le remboursement est déclenché exclusivement via services internes (refund-service.js) appelés par d'autres features protégées (orders, payments). Aucune surface d'attaque externe.",
  },
  contract: {
    exposes: [],
    // Migré depuis exposes (audit 2026-07-06, lot UNPARSEABLE) : pas de route
    // HTTP propre — remboursement déclenché exclusivement par appel de
    // fonction interne depuis les features consommatrices (orders, shared-cart).
    internalApi: [
      'processRefund(orderOrCartId, reason)',
    ],
    consumes: [
      'market-control-plane (réglage « Seul » ou « En équipe » du marché, lu avant d’exiger une deuxième personne)',
      'auth (garde de route et contexte identité du poste de remboursement)',
      'market (prorata SAV dans les devises figées via fx-authority)',
      'infrastructure (dépendance technique transversale observée : DB, logger, helpers ou bootstrap possédés par infrastructure)',
      'orders (commande source)',
      'logistics (attestation physique du manquant au relais ; source incident immuable)',
      'payments (capture PSP, intention durable et réconciliation du remboursement en EUR)',
      'wallet (credit)',
      'documents (reçu)',
      'notifications (alerte critique de rapprochement de remboursement PSP incertain)',
      'economic-engine (A8 : rafraîchissement transactionnel de la marge réelle canonique via canonical-margin-writer ; no-op si la règle CANONICAL_MARGIN_WRITER_ENABLED vaut 0)',
      'catalog (lecture du produit et vérification de sa source fournisseur pour borner le remboursement au manque physique attesté)',
      'incident-management (lecture de l’incident source immuable associé à la preuve de manque)',
      'purchasing (lecture seule de l’engagement fournisseur et du progrès des lignes pour bloquer N27 tant que le reliquat est engagé)',
    ],
  },

  // ── Autorite ─────────────────────────────────────────────────────────────
  authority: 'backend-core — tout changement de logique de remboursement doit etre valide par le proprietaire de refund-service.js',

  // ── Invariants propres ───────────────────────────────────────────────────
  invariants: [
    {statement: 'Fable F1 cash : admin et détenteur distincts ; aucune sortie avant remise explicitement engagée, quittance signée et identité du payeur attestée ; mouvements de garde, refunds.completed et qty_refunded transactionnels et non rejouables', test:'tests/integration/fable-cash-refund-handoff-postgres.test.js'},
    { statement: 'Fable F1/F2: le paiement cash ou Mobile Money attesté ouvre une obligation locale en devise d origine, sans marquer paid ni écrire refunds ou wallet avant preuve de sortie ; les rails PSP restent exclus',
      test: 'tests/e2e-api/refunds.local-shortage-reservation.e2e.test.js' },
    { statement: 'Fable F1/F2: l opération UUID est rejouable à l identique, mais refusée en divergence ; quantités et sommes réservées restent plafonnées à la preuve physique et à la capture, même avec une autre route de remboursement',
      test: 'tests/unit/local-item-refund-reservation.test.js' },
    { statement: 'N27 : les unités déjà retirées restent exclues ; une dette locale n’est réservable que pour un manque attesté au palier F1, les engagements fournisseur F2 et colis transport F3 restent bloqués, sans crédit wallet ni paiement prétendu',
      test: 'tests/unit/n27-remnant-cancellation-service.test.js' },
    { statement: 'FA-04/08 F3 : annulation Stripe reserve l intention avant COMMIT metier, jamais de POST fournisseur sous transaction, un resultat inconnu ne declenche aucun fallback wallet et reste a rapprocher',
      test: 'tests/unit/stripe-refund-authority.test.js' },
    { statement: 'FA-08 : annulation Stripe en deux transactions PostgreSQL physiques, une seule intention, rollback avant COMMIT sans trace PSP ni annulation perdue', test: 'tests/e2e-api/refunds.stripe-business-intent-concurrency.e2e.test.js' },
    { statement: 'FA-04/08 F3 certification : quatre frontieres de crash (avant reservation, avant appel PSP, apres PSP avant COMMIT, apres COMMIT avant marquage) sur PostgreSQL reel avec transport Stripe bouchonne, une seule intention, aucun double remboursement, reprise avec la meme cle fournisseur, I4/I8 tenus', test: 'tests/e2e-api/refunds.stripe-crash-boundaries.e2e.test.js' },
    { statement: 'RC-9 deux connexions PostgreSQL reelles serialisent reserve et claim sans double intention ni double execution', test: 'tests/e2e-api/refunds.intents-physical-concurrency.e2e.test.js' },
    { statement: 'FA-05/21 F3 : PayPal admin reserve et claim une intention durable avant POST, rejeu/timeout inconnus sont sans nouveau POST, settlement partiel confirme sans clore la commande, activation sandbox explicite',
      test: 'tests/unit/paypal-refund-authority.test.js' },
    { statement: 'RC-9 : reference externe unique par fournisseur et intention, prouvee en PostgreSQL',
      test: 'tests/e2e-api/refunds.intent-provider-reference-unique.e2e.test.js' },
    { statement: 'RC-5/RC-9 : le rapprochement PSP relit la preuve hors transaction, verrouille ensuite commande puis intention, interdit changement de marché/capture/montant, ne marque confirmed que si preuve complète et ne modifie ni refunds ni orders',
      test: 'tests/e2e-api/refunds.intents-reconciliation.e2e.test.js' },
    { statement: 'RC-5/RC-9 : timeout PSP reste unknown, refus de capture/montant contradictoires, rejeu confirmed sans double effet et rollback en cas de conflit',
      test: 'tests/unit/refund-intent-reconciliation.test.js' },
    { statement: 'RC-5/RC-9 : vérification GET seule de la référence externe, capture, montant EUR et statut PSP. Toute preuve absente ou contradictoire interdit un succès implicite. Aucun writer financier nouveau.',
      test: 'tests/unit/refund-evidence-verifier.test.js' },
    { statement: 'RC-5/RC-9 fondation : réservation durable avant PSP, clé de rejeu stable par UUID, refus des lignes refunds historiques, plafond de montant et exclusion des intentions non résolues — sans activer de paiement',
      test: 'tests/e2e-api/refunds.durable-intent-ledger.e2e.test.js' },
    { statement: 'RC-5/RC-9 : aucun remboursement externe ne sort du ledger de réservation, rollback et refus si paramètres de rejeu discordants ; statut processing/unknown non relançable',
      test: 'tests/unit/refund-intent-ledger.test.js' },
    { statement: 'RC-5 — toute sortie PSP requiert une intention de remboursement committee avant appel externe ; le vrai service et le faux Stripe documentent provisoirement cette rupture sans prétendre la corriger',
      test: 'tests/unit/refund-stripe-txn-known-risk.test.js' },
    { statement: 'FA-04 : un POST Stripe sans verdict (timeout, panne, erreur) ou une capture absente bloque la mutation colis et ne crédite jamais le wallet par repli', test: 'tests/unit/refund-service.test.js' },
    'un remboursement n\'est jamais applique deux fois pour le meme evenement source',
    "tout refund externe ou crédit compensatoire est idempotent par événement source ; un rejeu ne déclenche jamais un second remboursement",
  ],

};
