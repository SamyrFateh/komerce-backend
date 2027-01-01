/**
 * @feature       market-control-plane
 * @type          feature
 * @domain        market-control-plane
 * @status        staging
 * @owner         backend-core
 * @since         2026-10
 * @doctrine      docs/doctrine/FEATURE_DOCTRINE.md
 * @registry      docs/doctrine/APP_FEATURE_REGISTRY.md
 */
'use strict';

module.exports = {
  name: 'market-control-plane',
  type: 'feature',
  domain: 'market-control-plane',
  status: 'staging',
  owner: 'backend-core',
  since: '2026-10',
  doctrine: 'docs/doctrine/FEATURE_DOCTRINE.md',

  classification: {
    axis: 'business',
    kind: 'business-feature',
    decision: 'feature-autonome',
    signals: {
      ownsTables: false,
      ownsLifecycle: false,
      activeService: true,
      multiConsumer: false,
      ownsMigrations: false,
      externalSideEffect: 'none',
      surface: 'service+api',
    },
    rationale: [
      'Vue centrale unique de ce qui existe et de ce qui manque pour un marché : affectation, équipe, plafond, paiement, caisse, relais.',
      'Lecture seule : la carte market reste un référentiel pur et market-delegation reste le seul moteur d’autorisation.',
      'Point d’entrée du chantier Market Control Plane (rapport d’écarts de référence pour les PR suivantes, jusqu’à « Créer un nouveau marché »).',
    ],
  },

  service: 'Montrer à l’administration centrale, pour chaque marché, l’état réel de sa mise en exploitation et la liste explicite des écarts, sans rien écrire ni décider d’autorisation.',

  perimeter: {
    in: [
      'GET /api/admin/markets : liste des marchés avec statut d’affectation et nombre de personnes actives',
      'POST /api/admin/markets : provisionne un marché PROVISIONING en composant les writers canoniques market + market-delegation + payments + logistics ; paiement initial, cash policy et premier relais peuvent rendre la readiness réellement verte avant activation',
      'GET /api/admin/markets/central-authority : titulaires actifs des cinq autorisations centrales explicites (dashboard, catalog, decision_signal, pricing, sourcing) et autorité déclarée de chaque capability de groupe',
      'GET /api/admin/markets/:marketCode/control-plane : affectation, équipe et capacités, plafond, fournisseurs de paiement, politique de caisse, relais actifs, écarts',
      'POST /api/admin/markets/:marketCode/lifecycle : transition lifecycle centrale ; ACTIVE exige readiness plate-forme ET exploitation vertes',
      'PUT /api/admin/markets/:marketCode/storefront : édition des textes boutique par admin central, via market-lifecycle-service et audit',
      'POST /api/admin/markets/:marketCode/reprovision : reconstruit la configuration opérationnelle d’un Market ID historique déjà remis en PROVISIONING, sans recréer son identité ; operation=complete_timezone complète seulement un fuseau manquant, sans toucher au mandat',
      'rapport d’écarts calculé (computeGaps) + deux verdicts readiness indépendants : platform et operations ; MARKET_INACTIVE n’est pas un blocker de readiness pendant PROVISIONING',
    ],
    out: [
      'activation/suspension/fermeture : transitions lifecycle hors POST de provisioning ; toujours via le writer market et une porte readiness',
      'décision d’autorisation : market-delegation reste le seul moteur ; cette vue n’autorise rien',
      'référentiel markets et devise : feature market (référentiel pur)',
      'accès d’un opérateur pays à sa propre vue : hors lot, la vue est centrale',
      'cycle de vie PROVISIONING/ACTIVE/SUSPENDED/CLOSED et responsable opérationnel : lots E et F du chantier (migrations)',
    ],
  },

  files: {
    scripts: [
      'scripts/recette/dj-canonical-activation.js',
      'scripts/cm-cg-market-delegation-audit.js',
    ],
    services: [
      'services/market-control-plane.js',
      'services/central-authority.js',
      'services/market-provisioning-service.js',
      'services/central-market-operation-service.js',
      'services/market-delivery-proof-service.js',
      'services/market-team-mode-service.js',
    ],
    routes: [
      'routes/admin-market-control-plane.js',
    ],
    migrations: [
      'migrations/524_market_team_mode.sql',
    ],
    tests: [
      'tests/unit/central-market-operation-service.test.js',
      'tests/integration/market-team-mode-postgres.test.js',
      'tests/unit/market-team-mode-panel.test.js',
      'tests/unit/dj-canonical-activation.test.js',
      'tests/unit/market-control-plane-service.test.js',
      'tests/unit/admin-market-control-plane-routes.test.js',
      'tests/unit/central-authority.test.js',
      'tests/unit/market-provisioning-service.test.js',
      'tests/unit/market-delivery-proof-service.test.js',
      'tests/unit/order-checkout-delivery-proof.test.js',
      'tests/unit/market-reprovisioning-service.test.js',
      'tests/unit/market-control-plane-readiness.test.js',
      'tests/unit/market-control-plane-lifecycle-gate.test.js',
      'tests/unit/cm-cg-market-delegation-audit.test.js',
      'tests/e2e-api/market-control-plane.provision-to-first-order.e2e.test.js',
    ],
  },

  db: {
    tables: [
      'markets: R',
      'market_operating_assignments: R',
      'assignment_memberships: R',
      'membership_capabilities: R',
      'assignment_capability_ceiling: R',
      'market_payment_providers: R',
      'market_central_collection_modes: R',
      'market_cash_control_policies: R',
      'relais: R',
      'market_delivery_attestations: RW',
      'carriers: R',
      'orders: R',
      'dashboard_global_access_grants: R',
      'catalog_global_access_grants: R',
      'decision_signal_global_access_grants: R',
      'pricing_global_access_grants: R',
      'sourcing_global_access_grants: R',
      'market_team_modes: RW',
      'solo_operation_reviews: RW',
      'v_solo_operations: R',
    ],
  },

  security: {
    status: 'CONFIRMED_PROTECTED',
    authedRoutesDetected: 6,
    totalRoutes: 6,
    note: 'Les 6 routes exigent authenticate + rôle admin déclaré. Les GET sont en lecture seule ; les POST orchestrent uniquement les writers propriétaires et ne peuvent activer un marché qu’après readiness.',
  },

  contract: {
    exposes: [
      "POST /api/admin/markets/:marketCode/assignment/replace-lead",
      "POST /api/admin/markets/:marketCode/assignment/status",
      "POST /api/admin/markets/:marketCode/delivery-attestations",
      "POST /api/admin/markets/:marketCode/delivery-attestations/:attestationId/revoke",
      "GET /api/admin/markets/:marketCode/exit-readiness",
      "GET /api/admin/markets/:marketCode/transport-sale-rates",
      "PUT /api/admin/markets/:marketCode/transport-sale-rates/:rateKey",
      "GET /api/admin/markets/team-modes",
      "PUT /api/admin/markets/:marketCode/team-mode",
      "POST /api/admin/markets/solo-operations/review",
      'POST /api/admin/markets', // admin central — provisionne, n’active pas
      'POST /api/admin/markets/:marketCode/lifecycle', // admin central — ACTIVE gated par readiness
      'PUT /api/admin/markets/:marketCode/storefront', // admin central — éditorial, writer canonique
      'POST /api/admin/markets/:marketCode/reprovision', // admin central — recompose un Market ID historique PROVISIONING
      'GET /api/admin/markets', // admin central
      'GET /api/admin/markets/central-authority', // admin central
      'GET /api/admin/markets/:marketCode/control-plane', // admin central
    ],
    internalApi: [
      'listMarkets()',
      'getControlPlane()',
      'getPreparationChecklist()',
      'computeGaps()',
      'readinessFromGaps()',
      'provisionMarket()',
      'reprovisionMarket()',
      'completeMarketTimezone()',
      'setMarketLifecycle()',
      'central()',
      'overview()',
    ],
    consumes: [
      'orders (commandes réelles collectées lues pour la base HISTORY de la preuve de livrabilité : simulation_scope IS NULL)',
      'market (markets comme référentiel lu)',
      'market-delegation (affectation, équipe, plafond, politique de caisse lus ; normalizeMarketCode)',
      'payments (fournisseurs de paiement du marché lus dans market_payment_providers ; configuration initiale du provider paiement via le writer canonique market-payment-provider-config-service)',
      'logistics (relais lus ; isRelaisRoutable, même autorité de routage que le checkout)',
      'dashboard (dashboard_global_access_grants et require-dashboard-global-authority : autorisation centrale explicite lue)',
      'catalog (catalog_global_access_grants et require-catalog-global-authority : autorisation centrale explicite lue)',
      'decision-signals (decision_signal_global_access_grants et son middleware : autorisation centrale explicite lue)',
      'market-autonomy (lecture canonique du nombre de décisions de prix préparées, sans activation)',
      'economic-engine (référentiels de centres et familles lus via getCostReferenceReadiness ; pricing_global_access_grants et require-pricing-global-authority : autorisation centrale explicite lue)',
      'sourcing (sourcing_global_access_grants et require-sourcing-global-authority : autorisation centrale explicite lue)',
      'auth-identity (création du compte professionnel par createAdminUser, writer canonique users ; contrôle de collisions avant rattachement)',
      'auth (garde des routes centrales)',
      'infrastructure (DB et bootstrap)',
    ],
  },

  authority: 'backend-core — le Control Plane orchestre le provisioning mais n’écrit aucune table métier directement : chaque mutation passe par le service propriétaire (market ou market-delegation).',

  invariants: [
    'les vues restent en lecture seule ; POST /api/admin/markets orchestre uniquement des writers propriétaires et crée toujours PROVISIONING, jamais ACTIVE',
    'la vue n’accorde aucun droit : l’accès central est le rôle admin déclaré, jamais déduit d’un scope ou d’un rôle d’opérateur',
    'un écart est signalé, jamais réparé ni masqué',
    'central(X, domaine) est l’unique porte vers les cinq autorisations centrales explicites : elle délègue aux fonctions existantes des middlewares, sans SQL d’autorisation dupliqué, et le rôle admin n’en implique aucune',
    'chaque capability de groupe ou CENTRAL_ONLY déclare dans le registre son domaine d’autorité centrale ou null ; null est un constat (aucune table ne l’applique aujourd’hui), jamais une autorisation',
    'le code marché est validé côté serveur (deux lettres) ; un code invalide est un 400 et un code inconnu un 404',
  ],
};
