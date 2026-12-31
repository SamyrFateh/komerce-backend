/**
 * @feature       auth-identity
 * @type          transversal
 * @domain        auth-identity
 * @status        production
 * @owner         backend-core
 * @since         2025-08
 * @doctrine      docs/doctrine/FEATURE_DOCTRINE.md
 * @registry      docs/doctrine/APP_FEATURE_REGISTRY.md
 */
'use strict';

module.exports = {

  // ── Identite ─────────────────────────────────────────────────────────────
  name:     'auth-identity',
  nature:   'feature',   // feature | capability | governance-unit
  type:     'transversal',   // feature | transversal
  domain:   'auth-identity',
  status:   'production',   // draft | staging | production | deprecated
  owner:    'backend-core',

  // ── Classification d'ontologie (arbitrage 2026-07-29) ────────────────────
  // `axis` est la SEULE source de la binarité business/support. `type` est un
  // champ historique de topologie et ne doit jamais servir à la dériver.
  classification: {
    axis:     'business',   // business | support
    kind:     'business-feature',
    rationale: [
      'Propriétaire de `users` et `otp_codes` (arbitrage A, 2026-07-29). Cycle de vie propre : OTP, magic-link, guest-checkout. Expose revokeSessions() comme protocole de mutation.',
      "possède les mutations de profil, révocation de session et autorisation nominative de retrait ; auth fournit les gardes techniques mais ne reprend jamais cette vérité d identité",
    ],
  },
  since:    '2025-08',
  doctrine: 'docs/doctrine/FEATURE_DOCTRINE.md',

  // ── Service rendu ────────────────────────────────────────────────────────
  // Corrigé au Lot O2 (2026-07-12) — était un copié-collé du texte d'auth.
  service: 'Authentifier un utilisateur et gérer son identité active (OTP, login/register, ' +
           'magic-link, guest-checkout, profil) via les routes exposées.',

  // ── Perimetre ────────────────────────────────────────────────────────────
  perimeter: {
    in: [
      'routes actives d\'identité : OTP (request/verify/test-reset), login/register, magic-link, ' +
        'guest-checkout, admin-reset, consultation/édition du profil et des commandes client',
    ],
    out: [
      'logique metier propre a chaque feature consommatrice — auth-identity ne sait rien des commandes, paniers ou paiements',
    ],
  },

  // ── Perimetre fichiers ───────────────────────────────────────────────────
  files: {
    scripts: [
      'scripts/recette/l10-invite-e2e-identities.js',
    ],
    services: [
      'services/otp-test-mode.js',
      'services/g6-staging-buyer-identity-guard.js',
      // LOT12 ? unique persistence boundary for the users lifecycle.
      'services/user-mutation-service.js',
      'services/credential-action-store.js',
      'services/scanner-token-revocation-service.js',
      'services/credential-invitation-email.js',
      'services/credential-link-token.js',
      // Lot 5 — autorisation nominative de retrait exceptionnel. Possède
      // user_pickup_authorizations ; expose getActiveAuthorizationForUpdate/
      // hasActiveAuthorization à logistics (jamais de requête directe côté
      // logistics sur cette table, cf. features/logistics.feature.js contract.consumes).
      'services/pickup-authorization-service.js',
      // services/authkey-client.js retiré (O7.1, REHOME_CONSUMER) — "AuthKey" est
      // le fournisseur tiers d'API WhatsApp (authkey.io), collision de nom avec
      // "auth". Le fichier n'a aucune logique d'authentification/identité ; c'est
      // un adaptateur de notification sortante, 100% consommé par
      // services/notifications/*. Rattaché à features/notifications.feature.js.
      // Voir docs/O7_1_OWNERSHIP_ANALYSIS.md, CAS A.
    ],
    routes: [
      'routes/client-auth.js',
      'routes/auth.js',
      'public/activate-account.html',
      'public/js/activate-account.js',
      'public/forgot-password.html',
      'public/reset-password.html',
      'routes/otp.js',
      'routes/auth-step-up-otp.js',
    ],
    boutique: [
      // Backfill gouvernance globale : header @komerce-arch domain=auth confirmé
      // dans docs/BOUTIQUE_360.json pour les 3 fichiers.
      'js/b-identity.js',
      'js/b-phone.js',
      'css/identity.css',
    ],
    utils: [
      // Lot 5 — partagé avec logistics (comparaison aveugle au retrait),
      // domaine shared, listé ici car c'est auth-identity qui possède la
      // comparaison de noms sur laquelle repose l'autorisation nominative.
      'utils/name-normalize.js',
      'utils/credential-session-guard.js',
    ],
    migrations: [
      'migrations/121_exceptional_pickup_authorization.sql',
      'migrations/158_market_operator_user_role.sql',
      'migrations/367_credential_action_tokens.sql',
      'migrations/368_internal_account_activation.sql',
    ],
      tests: [
      'tests/unit/credential-invitation-email.test.js',
      'tests/unit/g6-staging-buyer-identity-guard-markets.test.js',
      'tests/unit/g6-staging-buyer-scoped-checkout.test.js',
      'tests/unit/l10-invite-e2e-identities.test.js',
      'tests/e2e-api/auth-identity.pickup-authorization-staging.e2e.test.js',
      'tests/integration/admin-authz-probe.test.js',
      'tests/integration/otp-no-guest.test.js',
      // tests/unit/authkey-client.test.js retiré (O7.1) — suit services/authkey-client.js vers notifications.
      'tests/unit/otp-test-mode.test.js',
      'tests/unit/user-mutation-service.test.js',
      'tests/unit/credential-action-store.test.js',
      'tests/unit/scanner-token-revocation-service.test.js',
      'tests/unit/credential-link-token.test.js',
      'tests/unit/credential-session-guard.test.js',
      'tests/unit/client-auth.test.js',
      'tests/unit/pickup-authorization-service.test.js',
      'tests/unit/name-normalize.test.js',
      'tests/unit/auth-step-up-otp-route.test.js',
      'tests/unit/staging-hub-e2e-market-grant.test.js',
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
      'invoices: R',
      'loyalty_tiers: R',
      'order_items: R',
      'orders: R',
      'otp_codes: RW',
      'parcels: R',
      'products: R',
      'relais: R',
      'revoked_tokens: W!',  // OWNER (arbitrage A, 2026-07-29 — campagne WRITER-NOT-OWNER, 2026-08)
      'credential_action_tokens: RW',
      'users: RW!',   // OWNER ? LOT12 canonical users lifecycle persistence boundary
      'user_pickup_authorizations: RW',   // OWNER (Lot 5) — autorisation nominative de retrait exceptionnel
    ],
  },

  security: {
    status: 'CONFIRMED_MIXED',
    authedRoutesDetected: 7,
    totalRoutes: 22,
    note: "7/22 routes protégées. 15 routes publiques par design : OTP (cooldown 5 min/phone + plafond journalier DB, test-reset gaté par isOtpTestMode() → 404 en prod), magic-link (token mono-usage), guest-checkout (route historique 410), login/register/logout, activation par jeton à usage unique à forte entropie (24 h, 5 requêtes/15 min/IP), et récupération de compte avec réponse non énumérante, jeton SHA-256 à usage unique (30 min, 5 requêtes/15 min/IP) ; admin-reset gaté applicativement. AUTH-8e supprime la délégation publique par téléphone : un numéro seul ne délivre plus aucun JWT.",
  },
  contract: {
    exposes: [
      'POST /api/auth/otp/request',
      'POST /api/auth/otp/verify',
      'POST /api/auth/otp/test-reset',
      // Rapatriées depuis le route-registry (audit 2026-07-06, lot interface-inverse)
      // — routes réelles câblées via bootstrap/api-routes.js, jamais déclarées jusqu'ici.
      'POST /api/auth/admin-reset',
      'POST /api/auth/auto-register',
      'POST /api/auth/guest-checkout',
      'GET /api/auth/invoices',
      'POST /api/auth/login',
      'POST /api/auth/logout',
      'POST /api/auth/magic-link',
      'GET /api/auth/magic-link/validate',
      'GET /api/auth/me',
      'PUT /api/auth/me',
      'GET /api/auth/orders',
      'POST /api/auth/register',
      'GET /api/client/invoices',
      'POST /api/client/magic-link',
      'GET /api/client/magic-link/validate',
      'GET /api/client/orders',
      // Lot 5 — autorisation nominative de retrait exceptionnel (propriétaire du compte)
      'GET /api/auth/me/pickup-authorization',
      'PUT /api/auth/me/pickup-authorization',
      'DELETE /api/auth/me/pickup-authorization',
      'PUT /api/auth/me/password',
      'POST /api/auth/activate-account',
      'POST /api/auth/password-reset/request',
      'POST /api/auth/password-reset/confirm',
      'POST /api/auth/step-up/otp/request',
      'POST /api/auth/step-up/otp/verify',
    ],
    // O7.3 (provider auth-identity) : makeIntlPhoneInput (public/boutique/js/b-phone.js)
    // est consommé par shared-cart (b-share-cart.js) — corrigé depuis une
    // couture artificielle via payments/b-checkout.js (simple ré-export
    // historique). Scope boutique/frontend, pas un service backend. Voir
    // docs/O7_3_BOUNDARY_ANALYSIS.md, provider payments (analyse de la paire).
    internalApi: [
      { fn: 'makeIntlPhoneInput', file: 'public/boutique/js/b-phone.js' },
      // LOT12 ? capabilities de mutation users. Aucune API g?n?rique updateUser().
      { fn: 'createAdminUser', file: 'services/user-mutation-service.js' },
      { fn: 'markUserPendingActivation', file: 'services/user-mutation-service.js' },
      { fn: 'setUserRole', file: 'services/user-mutation-service.js' },
      { fn: 'setUserPasswordHash', file: 'services/user-mutation-service.js' },
      { fn: 'anonymizeUser', file: 'services/user-mutation-service.js' },
      { fn: 'deleteUser', file: 'services/user-mutation-service.js' },
      { fn: 'deleteNonAdminUsers', file: 'services/user-mutation-service.js' },
      { fn: 'incrementBigBasketCount', file: 'services/user-mutation-service.js' },
      { fn: 'markBigBasketNotified', file: 'services/user-mutation-service.js' },
      { fn: 'recalculateUserLoyalty', file: 'services/user-mutation-service.js' },
      // Lot 5 — seule API interne autorisée pour logistics : jamais de
      // requête directe sur user_pickup_authorizations hors de ce fichier.
      { fn: 'getActiveAuthorizationForUpdate', file: 'services/pickup-authorization-service.js' },
      { fn: 'hasActiveAuthorization', file: 'services/pickup-authorization-service.js' },
    ],
    consumes: [
      'orders (dépendance data cross-feature observée et gouvernée par O5)',
      'loyalty (dépendance data cross-feature observée et gouvernée par O5)',
      'logistics (dépendance data cross-feature observée et gouvernée par O5)',
      'catalog (dépendance data cross-feature observée et gouvernée par O5)',
      'platform-ops (monitoring/exploitation transverse observé dans le code)',
      'infrastructure (dépendance technique transversale observée : DB, logger, helpers ou bootstrap possédés par infrastructure)',
      // Déclarations FF-C1 (2026-07-29) — arêtes réelles, non des inversions :
      // auth-identity est business (arbitrage A), ces dépendances sont donc
      // des consommations métier→support et métier→métier ordinaires.
      'auth (middleware/auth.js — garde authenticate/requireAdmin utilisée par routes/client-auth.js, routes/auth.js)',
      'auth-passkey (middleware/require-recent-auth.js — preuve récente exigée par les mutations de sécurité du profil)',
      'notifications (services/notification-service.js — envoi OTP/alertes depuis routes/client-auth.js, routes/otp.js)',
      'wallet (projection boutique account : b-komerce.js lit uniquement le solde canonique via GET /api/wallet)',
      'documents (projection boutique account : b-komerce.js liste et télécharge les factures et remboursements privés)',
    ],
  },

  // ── Dette assumée / documentée ────────────────────────────────────────────
  // (audit 2026-07-06, §2c — vérifié empiriquement contre routes/otp.js)
  debt: {
    knownGaps: [
      { gap: 'ancien contrat déclaré "POST /api/auth/otp" (sans sous-chemin) : aucune ' +
             'route ne sert ce chemin exact. Les 3 vraies routes sont sous-chemins de ' +
             'routes/otp.js : /request, /verify, /test-reset. "test-reset" est gardé par ' +
             'isOtpTestMode() (doctrine test_mode_never_prod) — routé en toute condition ' +
             'mais un no-op hors mode test, donc listé ici comme réel plutôt que dans ' +
             'plannedInterfaces.',
        risk: 'aucun — le contrat déclaré était simplement désynchronisé du découpage réel ' +
              'en sous-routes.',
      },
    ],
  },

  // ── Autorite ─────────────────────────────────────────────────────────────
  authority: 'backend-core — tout changement de middleware d\'authentification doit etre valide par le proprietaire de middleware/auth.js',

  // ── Invariants propres ───────────────────────────────────────────────────
  invariants: [
    {
      statement: 'toute route mutante passe par un middleware d\'auth declare — jamais d\'acces direct sans garde',
      test: 'tests/invariants/auth-identity.mutating-routes-guarded.test.js',
    },
    'les routes de ce manifeste s\'appuient sur authenticate (middleware/auth.js, feature auth) — pas de garde ad-hoc',
    'la projection boutique de l identité protège le focus du dialogue et associe chaque erreur de validation au champ concerné',
    { statement: 'une seule autorisation nominative active par utilisateur, consultée au moment exact de la remise — jamais figée par commande',
      test: 'tests/e2e-api/auth-identity.pickup-authorization-staging.e2e.test.js' },
    'le nom autorisé n\'est jamais exposé au relais : logistics ne reçoit que des champs normalisés via getActiveAuthorizationForUpdate, jamais authorized_given_names/authorized_family_name en clair',
  ],

};
