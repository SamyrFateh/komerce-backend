# Schéma DB Komerce

> **Statut** : schéma canonique de la base de production
> **Source** : `pg_dump` PostgreSQL 18 — Railway — rafraîchi automatiquement par `schema-refresh.yml` à chaque merge de migration
> **Méthode** : `node scripts/db-snapshot.js` — dump Railway nettoyé des artefacts PG18, écrit dans `docs/db/railway-live-schema.sql`, committé via PR automatique.
> **Rappel** : `db/schema.sql` est supprimé depuis juin 2026. La source unique est `docs/db/railway-live-schema.sql`.

---

## 0. Gouvernance DB obligatoire

Toute modification de schéma DB doit respecter :

```txt
docs/KOMERCE_DB_SCHEMA_DOCTRINE.md
```

Une migration, une modification de table/colonne/enum/index/trigger/fonction/contrainte, ou un nouvel accès DB depuis le code est incomplète tant que :

- `docs/SCHEMA.md` décrit le schéma live vérifié ou le schéma visé par migration ;
- le mode est explicite : `verified_live_schema` ou `intended_migration_schema` ;
- **`intended_migration_schema` ne s'utilise QUE pour une colonne/enum ajoutée à une table déjà documentée** (ligne de tableau existante, ex. migrations 095/096/098 ci-dessous) — le gate de drift ne tokenise pas les colonnes, ce marqueur ne le déclenche donc jamais. **Pour un nouvel objet (table ou vue) pas encore en live, jamais de ligne de tableau directe** : utiliser un bloc `<!-- schema-pending -->` (format documenté en tête de `scripts/schema-promote.js`). Le gate tokenise la 1ère cellule de chaque ligne — une ligne directe pour un objet absent du dump live est un FANTÔME bloquant. `npm run schema:promote:write` convertit le bloc en ligne dès que l'objet est confirmé dans le dump live ;
- les headers `@db-read`, `@db-write`, `@db-txn` des fichiers lecteurs/écrivains sont à jour ;
- `docs/KOMERCE_ARCH_HEADER_GRAPH.md` et `docs/komerce-arch-header-graph.json` sont régénérés si les headers changent ;
- l'ordre migration/deploy/rollback est documenté si la production est impactée.

Règle stricte : un agent peut mettre à jour ce document depuis une migration comme schéma visé, mais il ne doit pas présenter ce changement comme vérifié en production tant qu'un extract ou une requête DB live ne l'a pas confirmé.

---

## 1. Règle d'usage

Ce document est la **réponse unique** à la question : *"qu'est-ce qui existe vraiment en base aujourd'hui ?"*.

Avant toute modification DB :

1. ouvrir ce document ;
2. localiser la table concernée dans le domaine correspondant ;
3. vérifier les colonnes, ENUMs, contraintes CHECK, triggers ;
4. ouvrir ZONE_IMPACT pour les invariants applicables ;
5. décider si la modification passe par `services/order-status-machine.js` ou un autre point d'entrée.

En cas de divergence détectée entre ce document et la DB, voir §10.

---

## 2. Vue d'ensemble

| Objet | Compte | Note |
|---|---|---|
| Tables | 307 | Vérifié sur le dump live Railway. |
| Vues | 22 | Vérifié sur le dump live Railway. |
| ENUMs | 17 | Types métier présents dans le dump live Railway. |
| Index | 605 | Performance + contraintes uniques |
| Foreign keys | 709 | Cohérence relationnelle |
| Fonctions | 190 | Fonctions présentes dans le dump live Railway. |
| Triggers | 263 | Triggers présents dans le dump live Railway. |
| Extensions | `pgcrypto`, `uuid-ossp` | UUID + chiffrement |

---

## 3. ENUMs critiques

| ENUM | Valeurs | Source de vérité |
|---|---|---|
| `order_status` | `pending`, `confirmed`, `ordered`, `preparation`, `shipped`, `in_transit`, `available`, `collected`, `cancelled`, `refunded` | `services/order-status-machine.js` |
| `parcel_status` | `draft`, `preparation`, `shipped`, `in_transit`, `arrived`, `available`, `collected`, `cancelled` | `routes/parcel-api-v2.js` + `services/parcel-service.js` |
| `payment_status` | `pending`, `paid`, `failed`, `refunded`, `partially_paid` | `routes/payments.js` |
| `payment_mode` | `stripe_eur`, `cash_relais`, `mixed_shared_cart_cash`; **Migration 169 (2026-09-07, `intended_migration_schema`)** : + `mobile_money`, rail Komerce distinct du provider opérateur. | `routes/orders/create.js` + `services/payment-mobile-money.js` |
| `scan_step` | `preparation`, `hub_preparation`, `shipped`, `in_transit`, `relais_received`, `collected` | `routes/scans.js` + `services/scan-engine.js` |
| `user_role` | définit les rôles auth | `middleware/auth.js` |
| `basket_type` | type de panier (boutique / partagé / collectif) | `routes/baskets.js` |
| `ceremony_order_type` | type de commande module cérémonie | `routes/modules.js` |
| `shared_cart_status` | `open`, `closed`, `cancelled` | `services/shared-cart-engine.js` |
| `shared_cart_contribution_status` | statut contribution panier partagé | `services/shared-cart-engine.js` |

**Règle absolue** : aucune valeur d’ENUM ne se modifie hors migration SQL. `pending_group_payment` a été retiré de `order_status` par la migration 124 ; `shared_cart_status` a été réduit à `open` / `closed` / `cancelled` par la migration 125.

---

## 4. Tables par domaine

| Objet | Rôle |
|---|---|
| `catalog_product_quality_notes` | Remarques qualité traçables (acteur, provenance Catalogue ou Relais, article remis, commentaire daté et immuable) ; migration 400 non encore vérifiée live. **Migration 400 — promue le 2026-11-08 (schema-promote, dump live verifie).** |
| `catalog_product_sale_holds` | Décisions Catalogue centrales gel/dégel global d'une référence avec justification, acteur et historique ; garde des nouvelles commandes, migration 400 non encore vérifiée live. **Migration 400 — promue le 2026-11-08 (schema-promote, dump live verifie).** |
| `relay_product_return_receipts` | Preuve immuable de reprise physique d un dossier de retour article au relais ; une attestation par dossier, quantite exacte, zone A-Z facultative et non exclusive, sans stock ni mouvement wallet. Non verifiee live. **Migration 401 — promue le 2026-11-08 (schema-promote, dump live verifie).** |


### 4.1 Logistique commande (7 tables)






| Table | Rôle |
|---|---|
| `orders` | Commande client (table maîtresse, 60+ colonnes). **Migration 315 (2026-10-22, `intended_migration_schema`)** : + `fx_snapshot` JSONB nullable (vérité monétaire figée de la transaction : montant d'origine, montant confirmé dans la devise du marché du relais, montant EUR encaissé, jambes FX sourcées ; immuable une fois posé, lu par paiements et remboursements, jamais reconverti). **Migration 313 (2026-10-22, `intended_migration_schema`)** : + `transport_pricing_snapshot` JSONB nullable (preuve figée du tarif de vente transport appliqué : devise du marché, pivot EUR, ids de ligne de tarif, jambes FX ; distinct de `display_parity_snapshot`, réservé à l'affichage). **Migration 303 (2026-10-19, `intended_migration_schema`)** : + `simulation_scope` TEXT nullable (NULL = activité réelle ; sinon périmètre de recette, ex. `RCT1`, format contrôlé, immuable une fois posé par trigger). Exclu par défaut des agrégats d'activité réelle ; inclus seulement quand le périmètre est demandé. |
| `order_items` | Lignes de commande. **Migration 091 (2026-06-25)** : 6 colonnes de classification douanière figées à la création — `customs_category_key`, `sh_code`, `douane_pct`, `tva_pct`, `taxe_add_pct`, `classification_defaulted`. Immuables comme `price_kmf`. Doctrine : `docs/doctrine/DOUANE_DECLARATION_PIVOT.md`. Invariant I-DOUANE-1. **Migration 104 (2026-07-12, `verified_live_schema` — vérifié live Railway)** : + `sku_id` UUID nullable, FK vers `product_skus(id)` avec `ON DELETE SET NULL`. `variant_combo` reste snapshot d'affichage/historique ; le pilotage stock cible passe par `sku_id`. Doctrine : `docs/specs/DECISION_MODELE_STOCK_SKU.md`. **Migration 162 (2026-09-04, `intended_migration_schema`)** : + `fulfillment_source` TEXT nullable, snapshot immuable du verdict transactionnel `LOCAL_STOCK | IMPORT` pour les nouvelles lignes ; `NULL` reste réservé aux lignes historiques/synthétiques sans provenance fiable et ne vaut jamais `IMPORT`. Doctrine : `docs/doctrine/DOCTRINE_FULFILLMENT_MIXTE.md`.  **Migration 424 (2026-11-21, `intended_migration_schema`)** : + `procure_on_order` BOOLEAN NOT NULL DEFAULT FALSE, snapshot immuable d'un produit manuel du Fournisseur central Hub vendu sur commande et rattaché à une ligne `IMPORT` avec SKU exact ; trigger d'éligibilité fournisseur/source certifiée, interdiction des écritures rétroactives ; aucune décrémentation ni restitution de stock physique pour cette ligne. Doctrine : `docs/doctrine/DOCTRINE_INTERNAL_MANAGED_CATALOG.md`. |
| `order_status_history` | Trace immutable des transitions (invariant I-04). |
| `order_comments` | Commentaires opérationnels. **Migration 398 (intended_migration_schema, non encore promue live)** : colonne nullable `hub_stage_key` (po, supplier, reception, cartons, departure, remaining) pour les notes internes Hub rattachées aux étapes d’une commande ; index ciblé et trigger SQL interdisant UPDATE et DELETE directs des notes d’étape tant que la commande existe. Les commentaires historiques restent inchangés ; la cascade de suppression de la commande demeure possible. |
| `order_incidents` | Incidents commande. |
| `order_cost_entry_events` | Journal append-only des saisies/corrections manuelles de coûts (L1) et des affectations de périmètre de recette (L3) : ancienne/nouvelle valeur, provenance, motif, auteur, clé d'idempotence. **Migration 303 — promue le 2026-10-19 (schema-promote, dump live verifie).** |
| `purchase_variance_decisions` | Autorisation distincte et immuable de la directrice Hub pour dépasser le total vendeur justifié, plafonnée par l'autorisation de paiement initiale, avec motif et pièce. **Migration 407 — promue le 2026-11-13 (schema-promote, dump live verifie).** |
| `manual_purchase_executions` | Allocations vendeur réel append-only par ligne PO manuelle, quantité et montant justifiés, canal et preuve. Ne pas interpréter comme un paiement fournisseur. **Migration 404 — promue le 2026-11-13 (schema-promote, dump live verifie).** |
| `order_checkout_idempotency` | Réservation transactionnelle UNIQUE(user_id, idempotency_key) et snapshot immuable du résultat du checkout ; réémission sans double création, stock ni débit wallet. Ne pas confondre avec une table live tant que le dump Railway ne confirme pas la migration. **Migration 408 — promue le 2026-11-13 (schema-promote, dump live verifie).** |
| `pickup_collect_failures` | Compteur append-only des échecs de retrait par code (code inconnu ou incorrect) par agent et relais ; au-delà de 5 échecs en 15 minutes glissantes, collectByPickupCode répond 429. Colonnes agent_id, relais_id, created_at. Aucun code stocké. **Migration 413 — promue le 2026-11-13 (schema-promote, dump live verifie).** |
| `pickup_code_generations` | Audit append-only des codes de retrait regénérés par le client propriétaire (POST /api/pickup/customer-regenerate/:orderId) ; sert aussi de quota 5 par commande et par 24 h. Colonnes order_id, user_id, created_at. Aucun code ni hash stocké. **Migration 412 — promue le 2026-11-13 (schema-promote, dump live verifie).** |
| `hub_supplier_receipt_checks` | En-tête du constat qualité fournisseur, référence idempotente, acteur et lien unité conforme. **Migration 450 — promue le 2026-11-29 (schema-promote, dump live verifie).** |
| `hub_supplier_receipt_check_lines` | Ventilation par SKU attendu/reçu/refusé, conforme et manquant calculés. **Migration 450 — promue le 2026-11-29 (schema-promote, dump live verifie).** |
| `hub_supplier_return_attestations` | Preuves physiques de remise fournisseur, cumul borné au refusé, sans effet financier. **Migration 450 — promue le 2026-11-29 (schema-promote, dump live verifie).** |

> **Ajouté** : migration 071 (A-BE-18, 26 mai 2026). Ces tables étaient auparavant créées au runtime par `ensureRelayTables()` dans `routes/relay-dashboard.js`. Elles sont désormais versionnées dans `migrations/071_relay_dashboard_tables.sql` (idempotent). Colonnes : voir migration pour le DDL complet (types incidents, priorités, statuts, résolution). Index : `idx_incidents_order`, `idx_incidents_status`, `idx_comments_order`.
| `order_item_cost_imputations` | Imputations de coûts par item (audit). **Migration 164 (2026-09-06, `intended_migration_schema`)** : + `estimated_business_variable_cost_kmf` NUMERIC(12,2) nullable pour figer les coûts variables business (paiement + provision risque) et + `estimated_fixed_overhead_kmf` NUMERIC(12,2) nullable comme allocation analytique historique des charges fixes. `estimated_business_complete_cost_kmf` est conservé pour compatibilité legacy. Cette allocation fixe n'est jamais une dette intrinsèque du SKU ni une autorité de prix. Le backfill reste NULL lorsqu'un snapshot historique ne permet pas une reconstruction fiable ; aucune valeur 0 n'est inventée. |
| `order_item_real_cost_allocations` | Allocations coût réel (post-livraison). **Migration 303 (2026-10-19, `intended_migration_schema`)** : + `provenance` TEXT nullable — provenance déclarée du coût (ex. `FICTIF recette`, pièce) ; NULL = non déclarée (historique). Saisie manuelle L1 : `source='manual_entry'`, `allocation_method='manual'`. |


### 4.2 Logistique colis (5 tables)

| Table | Rôle |
|---|---|
| `parcels` | Colis (unité opérationnelle autonome — invariant I-09). |
| `parcel_items` | Lignes colis (FK vers `order_items`, contrainte de quantité via trigger). |
| `parcel_events` | Événements colis (création, modification, etc.). |
| `shipments` | Expéditions (groupes de colis). |
| `shipment_batches` | Lots logistiques. |
| `hub_purchase_allocations` | Snapshot economique immuable Purchase Order exacte (historique) ou ligne d achat exacte (colonne `purchase_line_id` ajoutee par la migration 265, PO regroupee) vers order item/SKU/Supplier Order Identity, Market et destination ; aucune reassignation Hub. **Migration 233,265 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `hub_physical_units` | Identite physique HUB-001 ; inbound potentiellement multi-market, outbound PACKED/DISPATCHED force mono-market depuis les allocations actives. **Migration 233 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `hub_physical_unit_placements` | Historique des placements physiques d allocations immuables ; SPLIT/MERGE/REPACK ferment les anciens placements et ajoutent les nouveaux sans reassignation economique. **Migration 233 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `hub_custody_events` | Journal append-only de custody, transitions physiques, lineage SPLIT/MERGE/REPACK et constats physiques HUB-001. **Migration 233 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `product_sku_physical_codes` | Code physique EAN/GTIN ou fournisseur identifié par SKU Komerce. Un code identifie une variante, jamais une unité ni une commande. Portée fournisseur nullable pour EAN universel, confiance DECLARED/CONFIRMED et preuve d'observation. **Migration 391 — promue le 2026-11-04 (schema-promote, dump live verifie).** |
| `hub_box_bags` | Contenance immuable sac client scellé dans KOM-BOX, avec référence scannée et identifiant du colis canonique. **Migration 394 — promue le 2026-11-04 (schema-promote, dump live verifie).** |
| `hub_box_effective_placements` | Projection des placements directs de KOM-BOX plus contenu des sacs clients physiquement rattachés, sans double comptage. **Migration 394 — promue le 2026-11-04 (schema-promote, dump live verifie).** |

**Triggers de protection** : `trg_no_delete_parcels` (DELETE bloqué) + `trg_parcel_ship_guard` (transitions contrôlées) + `trg_check_parcel_item_qty` (cohérence quantités).

### 4.2 bis — Sécurité pickup — tokens éphémères (3 tables)

> **Ajouté** : migration 070 (SEC-1, 24 mai 2026). Remplace les deux Maps in-memory de `routes/pickup-secret.js` pour survivre aux redémarrages et fonctionner en multi-instance Railway.

| Table | Rôle |
|---|---|
| `pickup_print_tokens` | Token one-shot (TTL 2 min) pour accès au HTML imprimable du reçu cash après encaissement. PK = token hex 48 bytes. FK → `orders(id)` ON DELETE CASCADE. Supprimé à la première lecture. |
| `pickup_reveal_codes` | Code pickup en clair (8 chars), stocké max 30 min pour révélation one-shot après paiement Stripe/Wallet/MM. PK = `order_id`. Supprimé immédiatement après `GET /reveal-once`. |
| `pickup_verify_attempts` | Anti-bruteforce de la vérification pickup : compteur par (`attempt_key`, `token`, `ip_hash`) avec fenêtre `reset_at`. Rate-limit multi-instance (remplace un compteur in-memory). |

**Nettoyage** : `startPickupTokenCleanupCron()` toutes les 5 min dans `bootstrap/crons.js`. Multi-instance safe — aucune Map in-memory résiduelle pour ces deux flows.

**Invariant I-10** : les codes sont en clair uniquement pendant leur fenêtre TTL, avec le même niveau de confiance que `DATABASE_URL`. Voir **SEC-1** dans `STATUS.md`.

> **N4 — État vérifié code (2026-06-15)** : `migrations/072_jwt_revocation.sql` crée la table `revoked_tokens` et doit être appliquée sur Railway si la table est absente. Le câblage applicatif est présent : `routes/auth.js` génère un `jti`, insère le token au logout, `middleware/auth.js` vérifie, et `bootstrap/crons.js` purge les lignes expirées via `startJwtRevocationCleanupCron()`. **Action DB live restante** : vérifier `SELECT 1 FROM revoked_tokens LIMIT 1`; appliquer la migration si absente.

### 4.3 Wallet (5 tables)

| Table | Rôle |
|---|---|
| `wallets` | Wallet client (1 par (user, devise) depuis la migration 405 : colonne `currency` NOT NULL défaut `'KMF'`, unique `(user_id, currency)` ; les colonnes `*_kmf` portent des unités de la devise du wallet, aucune conversion implicite entre soldes ; création lazy). **Contrainte DB** `chk_balance_non_negative CHECK (balance_kmf >= 0)` ajoutée en migration 068 — filet de sécurité contre un solde négatif même en cas de requête SQL directe. **Validée en prod** (confirmé dump Railway 26 mai 2026 : contrainte sans `NOT VALID`). |
| `wallet_transactions` | Transactions immutables. |
| `wallet_credit_lots` | Lots de crédits (consommation FIFO). |
| `wallet_consumptions` | Consommations de lots (audit). **Append-only depuis migration 066** : suppression physique remplacée par marquage `reversed_at = NOW()` + `reversal_reason`. Index partiel `idx_wcons_active WHERE reversed_at IS NULL` pour filtrer les consommations actives. `wallet-service.removeFromOrder()` fait `UPDATE` et non `DELETE`. |
| `store_credits` | Crédits magasin (legacy/compat). |

Voir invariants I-05 et I-06 dans `ZONE_IMPACT.md`. Source de vérité : `services/wallet-service.js`.

### 4.4 Paiements et finance (9 tables live + 2 visées)

| Table | Rôle |
|---|---|
| `cash_collections` | Encaissements cash relais. |
| `cash_deposits` | Dépôts agents. **Migration 286 (`intended_migration_schema`)** : + `declared_amount` NUMERIC(18,2), `declared_currency` TEXT, `fx_rate_to_kmf` NUMERIC(18,6), `fx_source` TEXT, tous nullables et liés par un CHECK « tout ou rien » (KMF ⇒ taux 1) ; `amount_kmf` reste la valeur canonique KMF, NULL = saisie historique en KMF. **Migration 289 (`intended_migration_schema`)** : + `recipient_user_id` (personne habilitée destinataire d'un transfert), `destination_id` (destination finale d'une réception finale), `regularizes_deposit_id` (remise historique vérifiée que la nouvelle remise régularise) ; exactement une cible hors historique (CHECK `cash_deposits_custody_target_chk`), cible et origine immuables, statut non historique dérivé des seuls reçus. |
| `cash_reconciliation` | Réconciliation cash. |
| `invoices` | Factures / mini-factures. Contrainte UNIQUE(order_id) — une seule facture par commande. **Migration 169 (2026-09-07, `intended_migration_schema`)** : + `payment_total_amount` NUMERIC(18,4), `payment_currency` TEXT et `payment_minor_unit` INTEGER pour figer la devise réellement encaissée par les rails natifs comme Mobile Money XAF, sans réinterpréter `display_total_amount`. |
| `refunds` | Remboursements. Contraintes UNIQUE(order_id, refund_type) et UNIQUE(stripe_refund_id) pour idempotence ON CONFLICT. |
| `disputes` | Litiges. **Migration 399 (`intended_migration_schema`, non vérifiée live)** : + `return_order_item_id` UUID FK `order_items(id)`, `return_quantity` INTEGER positif, `return_reason` TEXT contrôlé ; toute demande `product_return` doit référencer un article et sa quantité, un seul dossier actif par ligne. Ce n’est ni une réception physique ni une autorisation wallet. |
| `stripe_events_processed` | Idempotence webhooks Stripe (anti-double-traitement). |
| `paypal_events_processed` | Idempotence webhooks PayPal (PK `event_id`, `status` ∈ processed/ignored/rejected/noop). Pendant PayPal de `stripe_events_processed`. |
| `transaction_documents` | Documents transactionnels hors facture : reçu remboursement (`refund_receipt`), reçu contribution panier partagé (`contribution_receipt`), reçu wallet (`wallet_receipt`), preuve retrait (`pickup_proof`), bon fournisseur (`purchase_order`), **facture douane classifiée** (`customs_invoice` — migration 093, Lot B keystone douane). Idempotence UNIQUE(document_type, subject_type, subject_id). Séquences dédiées : `refund_receipt_seq`, `wallet_receipt_seq`, `pickup_proof_seq`, `customs_invoice_seq`. |
| `market_payment_providers` | Providers Mobile Money autorisés par marché, sans credential persistée ; l'activation métier reste distincte de la configuration secrète runtime. **Migration 169 — promue le 2026-09-07 (schema-promote, dump live verifie).** |
| `mobile_money_transactions` | Tentatives et transactions Mobile Money idempotentes ; snapshot provider, marché, MSISDN, devise/montant et statut externe avant confirmation canonique paiement→stock. **Migration 169 — promue le 2026-09-07 (schema-promote, dump live verifie).** |
| `cash_confirmation_controls` | État transactionnel partagé des confirmations cash ; snapshot 1/2 approbations, acteurs distincts, finalisation atomique avec la vérité de paiement. **Migration 199 — promue le 2026-09-10 (schema-promote, dump live verifie).** |
| `market_settlements` | Vérité de règlement du Market Operating Assignment ; snapshot amount + currency immuable et cycle READY -> (REQUESTED) -> PAID -> RECEIVED, sans payout implicite ; depuis la migration 526 (`intended_migration_schema`) la demande du pays est facultative : READY peut passer à PAID, jamais à RECEIVED. **Migration 208 — promue le 2026-09-10 (schema-promote, dump live verifie).** |
| `market_settlement_events` | Journal financier append-only du lifecycle settlement ; UPDATE et DELETE interdits, distinct de market_delegation_audit. **Migration 208 — promue le 2026-09-10 (schema-promote, dump live verifie).** |
| `cash_custody_receipts` | Faits append-only de réception d'une remise non historique : RECEIVED/REFUSED par le destinataire désigné, CONTROL par un acteur indépendant (clôture), REVERSAL en contre-écriture motivée. Montant annoncé distinct du montant reçu, devise et taux figés ; un transfert accepté déplace la responsabilité sur le seul montant reçu, une réception finale ne clôt qu'après contrôle. **Migration 289 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `cash_custody_losses` | Décisions centrales de perte (LOSS) et leurs contre-écritures (LOSS_REVERSAL), append-only : décideur distinct du détenteur, motif obligatoire, jamais déduites d'un montant reçu ; le détenteur ne peut pas devenir négatif. **Migration 289 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `cash_custody_movements` | Vue unique des mouvements de garde cash (COLLECTION, TRANSFER_OUT, TRANSFER_IN, FINAL_CLOSURE, LOSS) dont la somme par détenteur et Market est le solde canonique ; aucune seconde vérité, lecture seule. **Migration 289 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `market_cash_destinations` | Destinations finales autorisées des espèces par Market (BANK, MOBILE_MONEY) : proposée par un acteur, activée par un second acteur distinct (contrainte en base), suspendue/clôturée avec motif, jamais supprimée ; peut référencer un compte de paiement du même Market et de même devise sans jamais le modifier. **Migration 288 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `cash_deposit_allocations` | Grand livre de garde cash append-only : part de chaque encaissement couverte par une remise (cash_deposits reste l'autorité des remises). Allocation RECONSTRUCTED (FIFO serveur/historique) ou CONFIRMED (PR 4) ; Σ lignes vivantes ≤ encaissement, Σ lignes ≤ remise, même Market et même agent, verrous de lignes. Ne décharge jamais l'agent : la couverture reste provisoire jusqu'à la réception finale prouvée. **Migration 287 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `market_payment_accounts` | Configuration de paiement par Market indépendante du prestataire : titulaire du compte, vendeur juridique, opérateur et entité supportant les remboursements distingués ; credentials_ref est une référence de coffre, jamais un secret ; ACTIVE exige référence, base juridique et une vérification administrative préalable tracée (acteur, date, verification_ref), acte distinct de l'activation ; la validité effective du secret relève de D4b. **Migration 285 — promue le 2026-10-16 (schema-promote, dump live verifie).** |


### 4.5 Paniers et catalogue


| Table | Rôle |
|---|---|
| `products` | Catalogue produit. **Migration 095 (2026-07-02, `verified_live_schema` — vérifié live Railway)** : + `repack_volume_cm3` (NUMERIC, nullable — volume constaté après repack hub) et `repack_exempt` (BOOLEAN NOT NULL DEFAULT FALSE — exclusion doctrinale posée par admin). Doctrine : `docs/doctrine/DOCTRINE_DENSITE_VALEUR.md`. Aucune contrainte bloquante. **Migration 096 (2026-07-02, `verified_live_schema` — vérifié live Railway)** : `fragility` (texte) devient la SOURCE UNIQUE du tag manipulation (valeurs conseillées : fragile, electronique, sensible_chaleur, sensible_humidite) ; `is_fragile` DÉPRÉCIÉE, backfillée, drop planifié `migrations/scheduled/097` (exécutable 2026-07-16). Doctrine : `docs/doctrine/DOCTRINE_NON_CONFORMITE.md` §3. **Migration 098 (2026-07-03, `verified_live_schema`)** : + 5 colonnes de cuisine raffinerie, invisibles boutique — `name_source`, `description_source`, `source_locale`, `content_source` (connector_raw | ai_enriched | manual, backfill legacy = manual), `enrichment_version`. Doctrine : `docs/doctrine/DOCTRINE_CATALOGUE.md` §4-5. **Migration 104 (2026-07-12, `verified_live_schema`)** : + `inventory_model` TEXT NOT NULL DEFAULT `LEGACY_VARIANTS`, CHECK (`LEGACY_VARIANTS` | `SKU`). La bascule vers SKU est explicite et atomique ; jamais déduite de l’existence de lignes dans `product_skus`. **Migration 245 (2026-09-26, `intended_migration_schema`)** : + `boutique_category_key` et `boutique_subcategory_key` TEXT nullable. Ces deux champs portent uniquement la taxonomie de merchandising/navigation ; `products.category` conserve sa responsabilité économique/douanière historique. La lecture publique préfère les champs boutique lorsqu’ils sont présents et retombe sur `category/subcategory` pour les produits historiques. **Migration 301 (2026-10-17, `intended_migration_schema`)** : + `target_margin_pct` NUMERIC(5,2) nullable, CHECK 0 ≤ x < 100 — marge cible commerciale du produit ; NULL = marge par défaut de la catégorie puis `finance_config.target_marge_brute_pct`. Référence d’écart du pilotage par la marge ; aucun prix existant modifié ; la marge cible du moment est figée dans `order_item_cost_imputations.cost_breakdown`. **Migration 403** : `procurement_supplier_id` nullable vers l’identité fournisseur/Hub d’approvisionnement ; distincte du vendeur externe, du provider et de Supplier Order Identity, héritée en lecture par variantes et SKU.  **Migration 533 (2027-01-02, `intended_migration_schema`)** : + `reserved_request_id` UUID unique nullable (identifiant d’une `client_requests`, sans FK), fiche réservée à la demande d’un client, jamais listée en boutique. |
| `product_variants` | Variantes (taille, couleur). |
| `product_suppliers` | Lien produit ↔ fournisseurs. **Migration 239 (2026-09-17, `intended_migration_schema`)** : `supplier_price_aed` devient nullable et explicitement legacy pour les routes SKU/SOI ; le mapping conserve l'autorité sur le fournisseur opérationnel, pas sur le prix natif de la Canonical Unit. **Migration 395 (`intended_migration_schema`)** : index unique partiel `ux_product_suppliers_active_priority (product_id, priority) WHERE is_active AND deleted_at IS NULL` — une priorité par produit parmi les associations actives, donc résolution du fournisseur d'achat jamais ambiguë (`services/supplier-source-resolution.js`) ; la migration échoue explicitement si des doublons existent. |
| `baskets` | Paniers (différents `basket_type`). |
| `basket_items` | Items panier. |
| `boutique_categories` | Catégories boutique. |
| `boutique_subcategories` | Sous-catégories boutique. |
| `catalog_publication_decision_audit` | Journal append-only des décisions humaines de curation globale Catalogue ; product_ref et snapshots conservent la preuve même si le produit est supprimé, product_id devenant alors NULL. L'audit n'accorde aucune autorité de publication ni d'exposition marché. **Migration 283 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `catalog_glossary` | Glossaire EN→FR autoritaire Komerce (doctrine catalogue §4). `term_fr='='` signifie ne pas traduire. Mémoire des corrections validées : une décision Komerce gagne toujours sur une référence externe. Migration 098, confirmée live. |
| `catalog_taxonomy_audit` | Journal append-only des mutations de taxonomie admin avec acteur, surface source et snapshots avant/après ; l'audit reste observationnel et ne confère aucune autorité. **Migration 282 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `catalog_exclusions` | Éligibilité « ce que Komerce peut recevoir » (doctrine catalogue §3). Deux couches : `absolute` (douane/loi, définitif) et `restricted` (contrainte transport, ex. batteries lithium = maritime uniquement). Matching mots-clés sur la donnée source EN, étage ③ de la raffinerie. Migration 098, confirmée live. |
| `catalog_field_overrides` | Retouches manuelles par champ, réappliquées après chaque re-raffinage (doctrine catalogue §5 — rejouabilité). UNIQUE(product_id, field_name) : dernier override par champ gagne. Le CRUD admin édite cette table, jamais la fiche générée. FK `products` ON DELETE CASCADE. Migration 098, confirmée live. |
| `catalog_global_access_grants` | Grants explicites autorisant les surfaces Catalogue globales ; vérité d’autorisation résolue côté serveur. Vérifiée live Railway. |
| `product_skus` | Unités vendables canoniques en Mode SKU : une combinaison exacte d'options = un SKU, stock unique par SKU, prix SKU optionnel, SKU par défaut si variant_combo est NULL. Source de vérité stock cible selon DECISION_MODELE_STOCK_SKU. **Migration 104 — promue le 2026-07-14 (schema-promote, dump live verifie).** **Migration 224 (2026-09-12, `intended_migration_schema`)** : + `supplier_unit_ref` TEXT nullable et + `supplier_order_identity` JSONB nullable pour persister l’unité fournisseur commandable exacte. `NULL` signifie honnêtement non Supplier-Mapped ; aucun backfill heuristique n’est autorisé. Une identité persistée ne peut pas être remappée silencieusement ; doctrine : `docs/doctrine/DOCTRINE_SUPPLIER_ORDER_IDENTITY.md`. |
| `catalog_media` | Média canonique catalogue (PDC-8 Lot 2). Cible de promotion depuis `normalized_source_contract.media[]`. Identité stable : `product_id` + `source_media_id` lorsque connu (NULL = source pauvre, aucune identité fournisseur fabriquée, pas d'unicité applicable, ré-promotion peut dupliquer honnêtement). Legacy (`products.images` / `product_variants.images`) reste le fallback pour les produits non promus. Documentée le 2026-07-14 (drift live confirmé, aucun bloc `schema-pending` n'avait été posé). |
| `product_sku_media` | Association explicite SKU ↔ média canonique (PDC-8 Lot 5), source : `sellable_units[].media_refs` (V2). Les références explicites gagnent toujours sur un matching `option_values` heuristique. Table neuve au 2026-07-14, aucun writer avant le service de promotion (Lot 6). Documentée le 2026-07-14 (drift live confirmé, aucun bloc `schema-pending` n'avait été posé). |
| `catalog_enrichment_runs` | Trace de chaque appel d'enrichissement IA (doctrine catalogue §8 : échecs tracés, coût par produit suivi en tokens). `status` : `ok` (appliqué), `low_confidence` (appliqué + needs_review), `invalid_output` (JSON hors schéma, rien appliqué), `failed` (erreur réseau/modèle, rien appliqué). Documentée le 2026-07-14 (drift live confirmé, aucun bloc `schema-pending` n'avait été posé). |
| `product_content_profile` | Profil éditorial 1:1 par produit (fiche produit enrichie). brand, short_description, provenance globale (source/enrichment_version/reviewed) exposée par product_detail_v1.content.provenance. Cible de promotion depuis normalized_source_contract V2, jamais servi depuis le raw_payload. **Migration 111 — promue le 2026-08-12 (schema-promote, dump live verifie).** |
| `product_content_sections` | Sections éditoriales structurées + materials/care/warnings via section_key réservés (MATERIALS/CARE/WARNINGS, toujours BULLETS). UNIQUE(product_id, section_key) pour ré-promotion idempotente. content_json validé par le service de projection avant de traverser le contrat public. **Migration 111 — promue le 2026-08-12 (schema-promote, dump live verifie).** |
| `product_attributes` | Attributs structurés clé/label/valeur. kind=HIGHLIGHT alimente content.highlights, kind=SPECIFICATION alimente content.specifications (group/key/label/value/unit). UNIQUE(product_id, kind, group_key, attribute_key) pour idempotence. **Migration 111 — promue le 2026-08-12 (schema-promote, dump live verifie).** |
| `product_market_exposure` | Exposition commerciale d'un produit du catalogue global sur un Market ID donné (partenaire pays, capability catalog.expose). Le catalogue (products) reste unique ; cette table n'est qu'une projection d'exposition, même patron que commercial_exposure sur physical_offers/services. Absence de ligne = DISABLED (fail-closed). Écrite exclusivement via services/catalog-market-exposure-service.js (catalog, lifecycle owner) ; market-delegation délègue, jamais de SQL direct. **Migration 202 — promue le 2026-09-10 (schema-promote, dump live verifie).** |
| `catalog_terminology_reference` | Mémoire terminologique externe sourcée EN→FR (TERMIUM Plus en premier), multi-contextes et multi-traductions. Import filtré par corpus réel, provenance/licence conservées. Référence uniquement : n'écrase jamais catalog_glossary. **Migration 243 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `catalog_stock_sync_state` | État courant (non-journal) de la dernière observation de stock fournisseur effectivement APPLIQUÉE par product_skus.id (Mission 1, KOMERCE_AUDIT_ABSTRACTIONS_CATALOG_CHANGE_INTAKE, docs/doctrine/DOCTRINE_CATALOG_CHANGE_INTAKE.md). Alimentée exclusivement par services/catalog-stock-sync-application.js — jamais par order-payment-confirmation.js ni order-status-machine.js, qui continuent d'écrire product_skus.stock uniquement via product-stock-service.js#adjustStock (mouvement relatif). Une observation plus récente REMPLACE la ligne existante en une transaction verrouillée (FOR UPDATE sur product_skus), jamais un second insert à réconcilier. **Migration 241 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `catalog_field_sync_state` | Généralise catalog_stock_sync_state (migration 241) à tout champ du contrat Catalog Change Intake au-delà du stock (Mission 2, KOMERCE_AUDIT_ABSTRACTIONS_CATALOG_CHANGE_INTAKE). État courant (non-journal) de la dernière observation effectivement APPLIQUÉE, par (subject_type, subject_id, field_name). Les champs texte/médias sont suivis au grain product ; `purchase_price` est suivi au grain sku sous la forme native `{amount,currency}`, les deux faits devant provenir de la même capture, sans conversion implicite. Alimentée exclusivement par services/catalog-field-sync-application.js. N'écrit jamais products.cost_kmf (alimente le moteur économique actif, services/pricing-output.js) ni offer_status/is_active/option_axes/sellable_units (lié à la publication, services/catalog-promotion/*) — decision-only pour ces champs, cette table n'en porte donc jamais de ligne applied. **Migration 242 — promue le 2026-10-16 (schema-promote, dump live verifie).** |








### 4.6 Paniers partagés (5 tables)

| Table | Rôle |
|---|---|
| `shared_carts` | Panier partagé MVP. |
| `shared_cart_items` | Items panier partagé. |
| `shared_cart_events` | Événements panier partagé. |
| `cart_shares` | Partage de panier (token public). |
| `shared_cart_saved_access` | Bibliothèque « Mes listes » : listes reçues qu’un utilisateur a explicitement choisi de sauvegarder. UNIQUE(user_id, shared_cart_id). Migration 127. |

### 4.8 Pricing et économie (tables live + 2 objets visés)



**Migration 432 — intention uniquement :** aucun fait réel créé par un engagement. Premier lien limité aux ACCRUAL de structure non corrigés, même poste/devise/période. Projection décisionnelle et corrections, autres sources, FX et autorisations à raccorder avant activation. Aucune donnée live attestée.



**Migration 431 — intention uniquement :** aucun budget initial, aucune conversion autonome ni écriture dans le journal réel. Service et habilitations restent à raccorder à l'autorité FX existante. Validation CI sur PostgreSQL jetable avant PR ; live non attesté.






**Migration 430 — intention uniquement :** référentiel administratif ECO-1a. Aucune donnée insérée, aucun fait réel créé. Validation PostgreSQL CI avant fusion, déploiement et vérification live séparés. Le retrait éventuel nécessite une migration compensatrice gouvernée, jamais la suppression de faits.


| Table | Rôle |
|---|---|
| `finance_config` | **Singleton (id=1)** — source de vérité unique post-ADR-009. Intention migration 235 (non attestée live) : `taux_pln_kmf` (`NUMERIC(18,6)`) nullable, strictement positif lorsque renseigné, aucun taux par défaut. Colonne `provision_risque_pct NUMERIC(6,4) DEFAULT 0.01` ajoutée en migration 067 : taux de provision risque mensuel. **Migration 316 (2026-10-22, `intended_migration_schema`)** : `taux_change_eur_kmf` et `taux_aed_kmf` DÉPRÉCIÉES (plus de NOT NULL ni de valeur par défaut, COMMENT DEPRECATED) : jamais lues ni écrites, l'autorité FX est `services/fx-authority.js` (`currency_parities`, `fx_rate_observations`, `fx_pegs`). DROP dans une PR séparée. Les paramètres économiques de la table sont inchangés. |
| `economic_variables` | Variables économiques (legacy, voir ADR-009). |
| `exchange_rates` | Taux de change historisés. |
| `pricing_components` | Composantes de pricing. |
| `pricing_strategies` | Stratégies pricing. |
| `pricing_strategy_history` | Historique stratégies. |
| `pricing_benchmarks` | Benchmarks. |
| `pricing_category_dims` | Dimensions catégorie. |
| `pricing_category_taxes` | Taxes par catégorie. |
| `pricing_matrices_audit` | Audit matrices. |
| `cost_components` | Composantes de coûts. **Migration 191 (2026-09-08, `intended_migration_schema`)** : + `economic_nature` pour distinguer `VARIABLE` / `FIXED`, et + `allocation_perimeter` pour distinguer `DIRECT` / `MUTUALIZED`. Ces deux axes sont indépendants de la base d'allocation ; `MUTUALIZED` n'est ni une nature économique ni un synonyme de commande/colis. **Migration 303 (2026-10-19, `intended_migration_schema`)** : + `provenance` TEXT nullable — provenance déclarée de la valeur saisie ; un coût réel dérivé (commission relais) exige auteur ET provenance ; changer la valeur sans nouvelle provenance l'efface. |
| `cost_component_events` | Événements composantes coût. |
| `cost_component_market_overrides` | Overrides market-scoped de valeur/activation sur le modèle global `cost_components`; absence de ligne = héritage global. **Migration 159 — `verified_live_schema` (confirmé par dump Railway 2026-09-04).** |
| `cost_component_market_override_events` | Journal append-only des créations, mises à jour et resets d'overrides de composantes de coûts par marché. **Migration 159 — `verified_live_schema` (confirmé par dump Railway 2026-09-04).** |
| `risk_provisions` | Provisions risques. |
| `cost_benchmarks` | Seuils de part de coût attendue par famille/catégorie (`expected_share_pct`, `warn_ratio` 1.30, `alert_ratio` 1.60). Alimente les alertes d'écart coût. |
| `charges` | Charges fixes (référentiel de structure, non une preuve de période). **Migration 353 (`intended_migration_schema`)** : + `market_owner_id` UUID nullable, FK `markets(id)`, pour les références privées d'un marché ; NULL = référence partagée. Index partiel (marché, nom actif) pour empêcher les doublons. Seuls les événements de période append-only alimentent les montants réels ; une référence marché ne peut jamais recevoir un fait GROUP ou d'un autre marché. |
| `competitor_prices` | Prix concurrents globaux/informatifs ; ils ne constituent pas le corridor local d'un marché. |
| `price_history` | Historique prix. |
| `pricing_maturity_disposition_events` | Journal append-only des décisions humaines de disposition de maturité économique ; le dernier événement fait foi sans promouvoir une disposition en maturité réelle. **Migration 165 — promue le 2026-09-06 (schema-promote, dump live verifie).** |
| `economic_structure_cost_events` | Journal append-only des charges structurelles de période avec preuve, devise/FX, périmètre GROUP ou MARKET_DIRECT et corrections par événements sans mutation historique. Ces charges sont couvertes collectivement par la contribution du portefeuille ; elles ne constituent pas une dette SKU. **Migration 166 — promue le 2026-09-07 (schema-promote, dump live verifie).** |
| `economic_risk_cost_events` | Journal append-only des coûts de risque réellement constatés par marché, datés économiquement, avec preuve, devise/FX et corrections par événements ; l'absence de ligne ne vaut jamais zéro. **Migration 167 — promue le 2026-09-07 (schema-promote, dump live verifie).** |
| `economic_risk_watermark_events` | Certifications append-only de revue du risque par marché ; closed_through permet de prouver une période revue à zéro et devient stale si un fait backdaté est enregistré après certification. **Migration 167 — promue le 2026-09-07 (schema-promote, dump live verifie).** |
| `pricing_market_decision_policy_events` | Journal append-only de la politique canonique de décision par marché : largeur de fenêtre, seuil de maturité, seuil de couverture, plafond de dispositions, source, preuve, justification et date d'effet ; aucune valeur numérique implicite. **Migration 168 — promue le 2026-09-07 (schema-promote, dump live verifie).** Migration 433 ajoute `selection_by_family` pour les seuils de contribution et d’observation versionnés par famille. |
| `product_market_price_drafts` | Décision commerciale de prix locale par market_id + product_id ; devise issue du marché serveur ; états DRAFT_PENDING_GATE, LOCAL_AUTHORIZED_PENDING_CUTOVER et LOCAL_ACTIVE. **Migration 170 — promue le 2026-09-07 (schema-promote, dump live verifie).** |
| `product_market_price_draft_events` | Journal append-only des décisions prix pays SET, RESET, AUTHORIZE et ACTIVATE avec acteur, raison et snapshot économique. **Migration 170 — promue le 2026-09-07 (schema-promote, dump live verifie).** |
| `market_price_observations` | Observations de prix locales market-scoped par produit, devise du marché, source, preuve et date d'observation ; source du corridor pays distincte de competitor_prices global. **Migration 192 — promue le 2026-09-08 (schema-promote, dump live verifie).** |
| `market_price_observation_events` | Journal append-only des créations et désactivations d'observations de prix marché avec acteur, raison et snapshot ; aucune réécriture historique. **Migration 192 — promue le 2026-09-08 (schema-promote, dump live verifie).** |
| `market_cost_attributions` | Journal append-only d'attribution des charges de structure mutualisées (economic_structure_cost_events scope_kind GROUP) aux marchés. Événements ATTRIBUTION/REVERSAL, FK source_event_id, gardes immutabilité et validation reversal. **Migration 267 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `economic_cost_commitments` | Engagement administratif par poste et mois, montant natif et EUR figés, preuve et auteur. **Migration 432 — promue le 2026-11-29 (schema-promote, dump live verifie).** |
| `economic_cost_commitment_movements` | Mouvements append-only de libération ou consommation partielle liée au fait canonique, plafonds de conservation. **Migration 432 — promue le 2026-11-29 (schema-promote, dump live verifie).** |
| `economic_cost_budget_revisions` | Versions append-only du budget mensuel par poste ; devise native et snapshot EUR sourcé, dernière révision seulement ; distinct des charges réelles et engagements. **Migration 431 — promue le 2026-11-29 (schema-promote, dump live verifie).** |
| `economic_cost_centers` | Référentiel de centres groupe ou marché, responsable explicite avant activation. **Migration 430 — promue le 2026-11-29 (schema-promote, dump live verifie).** |
| `economic_cost_families` | Familles extensibles par centre, sans source de dépenses. **Migration 430 — promue le 2026-11-29 (schema-promote, dump live verifie).** |
| `economic_cost_resources` | Ressources identifiées par centre, sans écriture de coût. **Migration 430 — promue le 2026-11-29 (schema-promote, dump live verifie).** |
| `economic_cost_posts` | Postes classés nature/périmètre/base causale, liens structure existants à scope identique, aucun journal de réel. **Migration 430 — promue le 2026-11-29 (schema-promote, dump live verifie).** |
| `economic_sku_rail_selection_events` | Retrait et réouverture versionnés, pour une variante, un marché et un rail, avec décision et preuve. Migration 435 ajoute `decision_source`. Une décision `MANUAL` exige un acteur humain. Une décision `POLICY_AUTOMATION` autorise uniquement un retrait et conserve `actor_id` à NULL. **Migration 434 — promue le 2026-11-29 (schema-promote, dump live verifie).** |
| `hub_internal_invoices` | Factures internes du Hub, montants KMF et équivalents EUR/XAF figés dans le relevé source, avec attestation unique du règlement reçu. **Migration 452 — promue le 2026-11-29 (schema-promote, dump live verifie).** |
| `economic_group_period_closures` | Validation Direction append-only du mois groupe, avec empreinte des preuves, justificatif et acteur. Un changement de preuve rend la validation précédente obsolète. **Migration 451 — promue le 2026-11-29 (schema-promote, dump live verifie).** |
| `local_stock_economic_lots` | Clôture financière d'une réception W3 attestée par SKU et marché, quantité, coût d'achat réglé en KMF, justificatif et acteur. Non live avant déploiement. **Migration 453 — promue le 2026-11-29 (schema-promote, dump live verifie).** |
| `local_stock_economic_lot_lines` | Rattachement explicite de la vente locale au lot clôturé, quantité et coût ventilé au centime ; preuve et acteur. Non live avant déploiement. **Migration 453 — promue le 2026-11-29 (schema-promote, dump live verifie).** |



### 4.9 Douane (4 tables)

| Table | Rôle |
|---|---|
| `customs_categories` | Catégories douane. **Migration 248 (2026-09-27, `intended_migration_schema`)** : + `classification_terms` JSONB (objet de termes/phrases pondérés utilisés par la classification fournisseur dynamique) et + `default_weight_kg` NUMERIC(8,3). La Raffinerie ne doit connaître aucune clé de catégorie métier en dur ; seules les catégories actives et leur configuration DB pilotent le classement. |
| `customs_shipments` | Expéditions douane. **Migration 092 (2026-06-25)** : workflow déclaration en deux étapes. Enum `customs_shipment_status` (`pending` → `declared` → `confirmed`). Colonne `status` (NOT NULL DEFAULT pending). `customs_paid_kmf` devient nullable (saisi lors de la déclaration, pas à la création). Colonnes `declared_at`, `declared_by` pour traçabilité. Gate : impossible de passer une commande en `available` si l'expédition liée est `pending`. Doctrine : `docs/doctrine/DOUANE_DECLARATION_PIVOT.md`. **Migration 095 (2026-07-02, `verified_live_schema` — vérifié live Railway)** : + `total_volume_m3` (NUMERIC(8,4), nullable — volume facturé transitaire, sert W/M et remplissage). Doctrine : `DOCTRINE_DENSITE_VALEUR.md`. |
| `customs_shipment_parcels` | Lien shipment ↔ colis. **Migration 095 (2026-07-02, `verified_live_schema` — vérifié live Railway)** : + `parcel_volume_cm3` (NUMERIC(12,2), nullable — volume facturé transitaire, sert W/M et remplissage). Doctrine : `DOCTRINE_DENSITE_VALEUR.md`. |
| `customs_history` | Historique taux effectifs. Migration 221 (chantier currency debt) : `customs_estimated_kmf` et `customs_real_kmf` passent de `integer` à `numeric(14,2)`. Les deux colonnes GÉNÉRÉES qui en dérivent — `customs_delta_kmf` (`customs_real_kmf - customs_estimated_kmf`) et `customs_delta_pct` — sont supprimées puis recréées à l'identique dans la même migration : Postgres refuse d'altérer le type d'une colonne dont dépend une generated column. Recréation, pas création — aucune colonne nouvelle, aucun changement de contrat pour les consommateurs. |

Trigger `trg_customs_anomaly` détecte les anomalies de taux.

### 4.10 Sourcing et fournisseurs

| Table | Rôle |
|---|---|
| `suppliers` | Fournisseurs. Migration 403 : `system_key` identifie une fiche système stable ; `central_hub` est créée et protégée contre modification, suppression et TRUNCATE. Elle représente l’équipe Hub responsable d’approvisionnement manuel, pas un vendeur tiers ni un provider. |
| `partners` | Partenaires (élargi vs suppliers, voir ADR-005). |
| `purchase_lines` **Migration 425 (2026-11-22, `intended_migration_schema`, non live avant merge)** : + `purchase_lines.confirmed_currency` TEXT NULL pour la devise du **prix confirmé** de l’achat manuel dont le devis initial était absent. `supplier_unit_price` et `supplier_currency` du devis fournisseur initial restent immuables et peuvent rester tous deux NULL. Devise confirmée ISO à 3 lettres, uniquement créée avec quantité confirmée positive, prix confirmé et horodatage lors de la première confirmation d’une PO `notified` manuelle/WhatsApp, jamais modifiée ensuite (trigger additif append-only). Aucune reprise automatique historique, aucune déduction depuis le prix boutique ou le budget indicatif Sourcing ; aucun droit de paiement fournisseur nouveau. Les projections et le shadow financier lisent la devise confirmée avec repli sur la devise initiale seulement lorsqu'elle existe. | Ligne d'achat canonique ORDER_ITEM → PURCHASE_LINE → PURCHASE_ORDER (MISSION_PURCHASE_LINES, PR 1 fondation). Snapshot figé de ce qu'on achète (fournisseur, SKU/SOI, prix, Procurement Hub). Quantité effective = 0 si annulée, sinon COALESCE(settled_quantity, confirmed_quantity, quantity) ; garde anti-double-achat I1 (FOR UPDATE sur order_items) ; ligne confirmée/réglée/annulée figée ; suppression directe interdite. Backfill 1:1 depuis purchase_orders ; écriture double avec purchase_orders, aucune lecture métier en PR 1. **Migration 263 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `v_purchase_line_progress` | Vue unique de progression d'achat par ligne (MISSION_PURCHASE_LINES, PR 2) : quantité engagée brute et effective, reçu, annulée, PO et forme de PO (historical, grouped, historical_no_line). Seule définition du reçu par ligne pour les lecteurs (signaux, routes purchasing, scans Hub, complétude de réception, stock-sync) ; is_order_complete(uuid) la consomme. Les PO historiques sans ligne (avant la migration 225) y figurent avec line_id NULL. Reçu d'une PO regroupée : 0 jusqu'à la PR 3 (placements RECEIVE). **Migration 264 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `supplier_execution_orders` | Sous-ordres natifs provider liés à une Purchase Order Komerce ; porte l'identifiant canonique supplier_order_id, un code secondaire éventuel, le statut provider et des faits bornés sans secret. **Migration 279 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `supplier_execution_order_lines` | Rattachement explicite entre un sous-ordre provider et les purchase_lines Komerce couvertes, avec quantité positive ; permet de reprendre le dialogue sans dénaturer la PO métier. **Migration 279 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `supplier_execution_groups` | Parent ou groupe natif provider d'une Purchase Order Komerce ; porte supplier_parent_order_id, payment_ref, statuts et faits bornés nécessaires à la reprise. **Migration 279 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `supplier_execution_group_members` | Membership parent ↔ sous-ordre provider ; garde DB imposant la même Purchase Order Komerce et le même provider des deux côtés. **Migration 279 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `supplier_execution_events` | Journal append-only du dialogue fournisseur : opération, outcome canonique, request id et faits sanitisés pour diagnostic et reprise crash-safe, sans credentials ni payload brut. **Migration 279 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `supplier_execution_fulfillments` | Fait canonique provider-side de fulfillment lié à un supplier_execution_order ; porte quantité attendue/observée, statut provider, tracking/carrier éventuels, preuve bornée et verdict de réconciliation. Ne prouve ni réception Hub ni remise client. **Migration 284 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `supplier_execution_payments` | Fait canonique de paiement fournisseur : cible exacte ordre ou parent provider, clé idempotente locale, montant attendu/observé, devise, statut de tentative, verdict de rapprochement et preuve explicite de débit réel. Aucun appel provider ni débit n est déclenché par la table. **Migration 280 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `supplier_execution_payment_proofs` | Preuves monétaires provider liées à supplier_execution_payments ; unicité native par provider/proof_source/proof_ref ; faits bornés uniquement, sans payload brut ni secret. **Migration 281 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `purchase_orders` | Bons de commande fournisseur. **Migration 225 (2026-09-13, `intended_migration_schema`)** : + `order_item_id` UUID nullable (FK `order_items(id)` ON DELETE SET NULL), + `product_sku_id` UUID nullable (FK `product_skus(id)` ON DELETE SET NULL), + `supplier_unit_ref` TEXT nullable et + `supplier_order_identity` JSONB nullable. Ces colonnes snapshotent l’unité fournisseur exacte décidée au moment de créer la PO ; aucun backfill historique heuristique. Pour une ligne SKU, `product_suppliers` choisit le fournisseur mais ne peut pas remplacer la Supplier Order Identity du SKU vendu. Index partiel unique `(order_item_id, product_supplier_id)` pour les PO actives. **Migration 239 (2026-09-17, `intended_migration_schema`)** : + `supplier_unit_price` NUMERIC(18,4) nullable, + `supplier_currency` TEXT nullable et + `supplier_total_price` NUMERIC(18,4) généré (`supplier_unit_price × qty`) pour snapshotter la monnaie native du fournisseur sans conversion implicite vers AED. Les PO historiques portant `unit_price_aed` sont backfillées comme devise `AED`; pour une ligne SKU/SOI exacte, la Canonical Unit est l'autorité du prix/devise et `unit_price_aed` reste NULL lorsque la devise native n'est pas AED. Doctrine : `docs/doctrine/DOCTRINE_SUPPLIER_ORDER_IDENTITY.md`, `docs/doctrine/DOCTRINE_PROCUREMENT_FULFILLMENT.md` et `docs/doctrine/DOCTRINE_CANONICAL_UNIT_PURCHASING.md`. **Migration 266 (2026-10-02, `intended_migration_schema`, forme regroupée)** : + statut `draft` au CHECK `purchase_orders_status_check` ; `order_id`, `supplier_sku` et `qty` deviennent nullables ; `chk_purchase_orders_qty` devient `qty IS NULL OR qty > 0` ; + `procurement_hub_ref` TEXT NOT NULL DEFAULT `'DXB'` (hub destinataire, recopié sur l'existant) ; + `chk_purchase_orders_header_shape` : une PO est soit historique (`order_id`, `qty`, `supplier_sku` renseignés) soit regroupée (`order_id`, `order_item_id`, `product_sku_id`, `supplier_unit_ref`, `supplier_order_identity`, `qty`, `supplier_sku`, `supplier_unit_price`, `supplier_currency` tous NULL ; le détail vit sur `purchase_lines`). Trigger `trg_purchase_lines_a_groupable` (garde I4) sur `purchase_lines`. Écrite uniquement derrière `KOMERCE_GROUPED_PURCHASING`. **Migration 357 (`intended_migration_schema`)** : + `market_id` UUID nullable (FK `markets`), marché unique de toute nouvelle PO regroupée, immuable. **Migration 358 (`intended_migration_schema`)** : + `sent_at` TIMESTAMPTZ, + `sent_channel` TEXT (`email`, `whatsapp`, `phone`, `api`, `other`), + `sent_by` UUID (FK `users`), + `sent_note` TEXT nullables : preuve de l'envoi réellement effectué au fournisseur, immuable une fois posée, seulement sur une PO soumise ; `NULL` = bon émis ou préparé, transmission non prouvée. |
| `sourcing_candidates` | Candidats sourcing. **Migration 105 (2026-07-12, `verified_live_schema` — vérifié live Railway)** : + `normalized_source_contract` JSONB nullable, snapshot du `NormalizedSupplierProduct V2` validé sans dupliquer `raw_payload`. Préserve `media`, `option_axes` et `sellable_units` source ; ne constitue ni le catalogue canonique ni la vérité de stock. **Migration 403** : `supplier_id` nullable conserve le fournisseur réel ou le responsable Hub transmis par l’import, sans créer une identité provider. |
| `sourcing_candidate_events` | Événements candidats. |
| `supplier_catalog_imports` | Imports catalogues et audit de batch JSON : profil, hash source, version connecteur, statut, compteurs et findings. Migration 110, vérifiée lors du pilote production ING-6 du 2026-07-16. **Migration 403** : `supplier_id` nullable conserve l’identité fournisseur/Hub de l’import. |
| `supplier_catalog_import_rejections` | Rejets de lignes ou contrats non représentables, séparés des candidats promouvables. Conserve le payload brut, les findings et la cause automatisable ; unicité `(import_id, source_index)`. Migration 110. |
| `sourcing_candidate_observations` | Historique immuable des observations fournisseur par batch et profil, avec hash de ligne et snapshot du contrat normalisé. Migration 110. |
| `fabrics` | Tissus (module cérémonie). |
| `garment_models` | Modèles vêtements (module cérémonie). |
| `supplier_catalog_sync_checkpoints` | Checkpoints reprenables par fournisseur, synchronisation et catégorie pour alimenter le pool CJ propre plafonné à 1000 références sans publication automatique. **Migration 163 — promue le 2026-09-05 (schema-promote, dump live verifie).** |
| `supplier_oauth_connections` | Connexion OAuth fournisseur persistée côté serveur ; access/refresh tokens chiffrés AES-256-GCM, expirations et rotation, sans secret exposé au navigateur. **Migration 218 — promue le 2026-09-12 (schema-promote, dump live verifie).** |
| `sourcing_sources` | Instances de sources de sourcing avec adapter, acquisition/continuity et reference externe de credential ; aucune autorite runtime en PR 1A. **Migration 226 — promue le 2026-09-14 (schema-promote, dump live verifie).** **Migration 238 (2026-09-16, `intended_migration_schema`)** : + `autopilot_enabled` BOOLEAN NOT NULL DEFAULT false, autorisation explicite de collecte automatique récurrente ; `false` garantit qu’aucune source historique ne démarre sans action opérateur. |
| `sourcing_source_provides` | Capabilities relationnelles catalog/offers/units d'une source ; invariant api => units en base. **Migration 226 — promue le 2026-09-14 (schema-promote, dump live verifie).** |
| `sourcing_source_execution_modes` | Modes d'execution supportes human/api, distincts de la readiness instantanee. **Migration 226 — promue le 2026-09-14 (schema-promote, dump live verifie).** |
| `sourcing_captures` | Runs/lots d'acquisition d'une source ; lifecycle operationnel mutable, sans verite produit. **Migration 226 — promue le 2026-09-14 (schema-promote, dump live verifie).** |
| `sourcing_observations` | Observations immuables product/offer/unit ; source unique via capture. Migration 226 vise aussi l'enum sourcing_observation_grain. **Migration 226 — promue le 2026-09-14 (schema-promote, dump live verifie).** |
| `sourcing_observation_evidence` | Index d'evidence derive, namespaced et reconstructible pour le futur Candidate Retrieval ; non autoritatif. **Migration 226 — promue le 2026-09-14 (schema-promote, dump live verifie).** |
| `supplier_payment_settlements` | Faits append-only de règlement fournisseur en KMF réellement débités (payment hors frais ; goods_refund, fee_refund, other_refund typés) rattachés à un supplier_execution_payment, avec preuve et clé idempotente ; frais d'opération portés à part ; taux effectif calculé (Σ KMF / Σ devise), jamais stocké ni dérivé d'un taux de référence. **Migration 294 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `sourcing_commercial_principals` | Identite commerciale canonique shadow partageable entre plusieurs sources. **Migration 227 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `sourcing_source_principal_refs` | Mapping source-scoped principal_ref vers un commercial principal Komerce commun. **Migration 227 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `sourcing_canonical_entities` | Supertype shadow des identites canoniques Product Offer Unit avec lifecycle ACTIVE/SUPERSEDED. **Migration 227 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `sourcing_canonical_entity_refs` | References externes namespaced par source et ref_kind. **Migration 227 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `sourcing_match_proposals` | Propositions append-only de comparaison Observation/candidat avec evidence. **Migration 227 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `sourcing_resolution_decisions` | Decisions append-only LINK DISTINCT REVIEW_REQUIRED MERGE SPLIT. **Migration 227 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `sourcing_resolution_bindings` | Projection courante Observation vers identite canonique. **Migration 227 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `sourcing_identity_constraints` | Contraintes MUST_LINK et CANNOT_LINK reversibles par decision auditee. **Migration 227 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `sourcing_merge_policies` | Politique de projection de champs par grain sans selection d'offre. **Migration 227 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `v_purchase_line_market` | Marche d origine de chaque ligne d achat (order_item vers order vers market_id), lecture seule ; le marche n est ni porte par l en-tete de PO ni cle de regroupement, et ne se reassigne jamais via Purchasing. **Migration 266 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `sourcing_source_requests` | Fournisseurs demandés par l'opérateur sans connecteur Komerce (statut unique `connector_required`). Jamais une source : aucun autopilot, aucune capacité, aucune capture, aucun lien avec sourcing_sources. Unicité sur lower(btrim(provider_name)). Écrite exclusivement par services/sourcing-source-registry.js. **Migration 260 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `provider_credentials` | Coffre applicatif des credentials fournisseurs (Provider Credential Authority). Une ligne = un credential versionné ; l'enveloppe est un JSON chiffré AES-256-GCM (IV aléatoire, tag, AAD = provider + credential_ref + version + auth_type) sous la clé maître serveur KOMERCE_PROVIDER_CREDENTIALS_MASTER_KEY, jamais en base. Statuts pending/active/superseded/revoked/failed ; seuls pending et active peuvent porter une enveloppe (crypto-shredding des autres, imposé par CHECK). Les credentials oauth ne portent aucun token : ils référencent la session chiffrée de supplier_oauth_connections via oauth_session_key. Écrite exclusivement par services/provider-credential-service.js ; jamais relue par le navigateur. **Migration 262 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `sourcing_provider_control_events` | Journal append-only des changements Discovery Sync Import Production avec avant/après, opérateur, motif et horodatage. **Migration 255 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `import_runtime_runs` | Identite et chronologie d'un run d'import reel Sourcing vers Catalogue, avec business ref KIR et projection live fail-closed. **Migration 257 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `import_runtime_item_events` | Evenement par produit d'un run d'import (debut, fin, issue, prix source) pour le cockpit live, telemetrie best-effort sans autorite metier. **Migration 258 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `supplier_offer_continuity_policies` | Politique explicite de fraîcheur par fournisseur ; supplier_id UUID PK/FK suppliers, max_age_ms bigint positif borné à MAX_SAFE_INTEGER, renew_before_ms bigint entre zéro inclus et max_age_ms exclu, configured_by FK users et configured_at timestamptz. **Migration 469 — promue le 2026-12-12 (schema-promote, dump live verifie).** | Sourcing, qualification checkout/paiement/achats. |
| `supplier_offer_continuity_approvals` | Approbations explicites rattachées au SKU, fournisseur, unité canonique et observation via FK ; id UUID PK, approved_by FK users, approved_at timestamptz ; index (product_sku_id, supplier_id, approved_at DESC, id DESC). **Migration 469 — promue le 2026-12-12 (schema-promote, dump live verifie).** | Sourcing, qualification checkout/paiement/achats. |


### 4.11 Scans et opérations terrain (5 tables)

| Table | Rôle |
|---|---|
| `scans` | Scans terrain (legacy/compat). |
| `scan_events` | Événements scan (modèle moderne, protégé par `prevent_scan_event_delete`). **Migration 096 (2026-07-02, `verified_live_schema` — vérifié live Railway)** : + `photo_urls` (text[], DEFAULT '{}', miroir de disputes.photo_urls). Usage doctrinal : event_type=seal_photo au scellé Dubaï = borne 1 des fenêtres de responsabilité (avant : fournisseur ; après : transport). Alimenté par POST /api/hub/photo. Doctrine : `docs/doctrine/DOCTRINE_NON_CONFORMITE.md` §2. **Migration 381 (2026-11-03, `intended_migration_schema`)** : + `entry_mode` TEXT généré (stocké) depuis `metadata->>'entry_mode'`, défaut `scan` ; valeurs fermées `scan` | `manual_confirmation` ; une confirmation manuelle exige `metadata.manual_reason` (CHECK). Trace du mode dégradé : confirmation depuis l'interface via le même scan-engine, jamais un second writer. |
| `relais` | Points relais. |
| `inventory_items` | Inventaire hub. |
| `carriers` | Transporteurs. |

### 4.12 Utilisateurs et fidélité (7 tables)

| Table | Rôle |
|---|---|
| `users` | Utilisateurs (rôle via ENUM `user_role`). **Migration 320 (`intended_migration_schema`)** : ajoute la valeur `finance` à `public.user_role` pour le portail interne, sans créer d'utilisateur ni accorder de membership ou de capability. `sourcing` provient de la migration 148a ; `agent_transitaire` existe dans l'ENUM historique. **Migration 368 (`intended_migration_schema`)** : + `account_activation_required` BOOLEAN NOT NULL DEFAULT FALSE (nouveaux comptes collaborateurs invités bloqués avant consommation du lien) et + `credentials_changed_at` TIMESTAMPTZ nullable (borne serveur de révocation de tous les JWT antérieurs à un changement/récupération de mot de passe) ; les utilisateurs existants restent activés à l'application de la migration. |
| `otp_codes` | Codes OTP. |
| `user_pickup_authorizations` | Autorisation nominative courante de retrait exceptionnel, propriété auth-identity. Une ligne par utilisateur ; aucun numéro, copie ou donnée de pièce d’identité conservé. Migration 121. |
| `revoked_tokens` | Révocation JWT (logout) : `jti` révoqué, `expires_at` pour purge. Câblage : `routes/auth.js` insère au logout, `middleware/auth.js` vérifie, cron de purge dans `bootstrap/crons.js`. Migration 072. |
| `recipients` | Destinataires (peuvent être ≠ user). |
| `loyalty_tiers` | Niveaux fidélité. |
| `loyalty_rewards` | Récompenses. |
| `credential_action_tokens` | Jetons d'activation et de récupération à usage unique (empreinte SHA-256 seulement, finalité et expiration, consommation atomique), propriété auth-identity. Migration 367, intended_migration_schema. **Migration 367 — promue le 2026-11-04 (schema-promote, dump live verifie).** |

### 4.12 bis — Marchés, autorisations globales, délégation et Passkeys

| Table | Rôle |
|---|---|
| `markets` | Référentiel canonique des marchés/pays opérés par Komerce. Vérifiée live Railway. **Migration 278 (`intended_migration_schema`)** : + `lifecycle_status` TEXT NOT NULL, cycle canonique `PROVISIONING | ACTIVE | SUSPENDED | CLOSED` ; `is_active` reste une projection de compatibilité contrainte à TRUE pour `ACTIVE`/`SUSPENDED` et FALSE sinon. + `storefront_texts` JSONB objet pour le contenu/configuration storefront, sans autorité implicite. |
| `operator_market_scopes` | Projection de compatibilité des autorisations marché. Vérifiée live Railway. **Migration 195** : + `projected_from_membership_id` UUID nullable, FK vers `assignment_memberships(id)`. **Migration 271 (schema-pending)** : toute nouvelle ligne active doit avoir `projected_from_membership_id`; `NULL` n’est toléré que pour une ligne legacy déjà révoquée (`revoked_at IS NOT NULL`), via CHECK `NOT VALID` pour ne pas invalider l’historique existant. |
| `currency_parities` | Parités de devise par marché utilisées par la Currency Boundary. Vérifiée live Railway. |
| `dashboard_global_access_grants` | Grants explicites pour les surfaces Dashboard globales ; aucune élévation globale implicite. Vérifiée live Railway. |
| `webauthn_credentials` | Credentials Passkey/WebAuthn persistés pour l’authentification et leur révocation. Vérifiée live Railway. |
| `webauthn_challenges` | Challenges WebAuthn éphémères persistés pour garantir single-use et séparation des cérémonies. Vérifiée live Railway. |
| `sourcing_global_access_grants` | Grants persistés autorisant explicitement les surfaces Sourcing globales ; aucune autorité globale implicite. **Migration 149 — promue le 2026-08-29 (schema-promote, dump live verifie).** |
| `pricing_global_access_grants` | Grants persistés autorisant explicitement le Pricing Workspace global ; aucune élévation implicite depuis le navigateur. **Migration 152 — promue le 2026-08-29 (schema-promote, dump live verifie).** |
| `decision_signal_global_access_grants` | Grants persistés autorisant explicitement l’Action Center global et les signaux de décision transverses. **Migration 153 — promue le 2026-08-29 (schema-promote, dump live verifie).** |
| `capability_registry` | Registre exécutable des capabilities DELEGATION / EXECUTION / BOUNDARY, de leur portée et de leur statut ; le KPI d’autonomie ne prend que DELEGATION au dénominateur. **Migration 193 — promue le 2026-09-09 (schema-promote, dump live verifie).** **Migration 270 (2026-10-03, `intended_migration_schema`)** : + `effect` TEXT NOT NULL DEFAULT 'ACT' (CHECK READ|ACT ; effet déclaré une par une) et + `amount_bearing` BOOLEAN NOT NULL DEFAULT FALSE (`execution.cash.confirm`, `settlement.receive`, `finance.act`). **Migration 272 (`intended_migration_schema`)** : ajoute `execution.transit.confirm` (EXECUTION / MARKET / DELEGABLE / ACT), l’inscrit dans le template et les ceilings actifs sans l’auto-accorder à aucune membership. |
| `market_operating_assignments` | Mandat d’exploitation économique d’un Market ID ; au plus une ligne ACTIVE par marché. **Migration 194 — promue le 2026-09-09 (schema-promote, dump live verifie).** **Migration 276 (`intended_migration_schema`)** : + `central_referent_user_id` UUID nullable, désignation du référent central uniquement ; ce champ ne confère aucun droit ni capability implicite. |
| `assignment_capability_ceiling` | Plafond effectif des capabilities MARKET/DELEGABLE concédées par le central à un assignment. **Migration 194 — promue le 2026-09-09 (schema-promote, dump live verifie).** **Migration 276 (`intended_migration_schema`)** : + `limit_amount` NUMERIC(20,6) nullable ; uniquement pour une capability `amount_bearing=true`, valeur >= 0, `NULL` = plafond illimité legacy/explicite. |
| `assignment_memberships` | Membres agissant sous un Market Operating Assignment, avec historique explicite de révocation. **Migration 194 — promue le 2026-09-09 (schema-promote, dump live verifie).** **Migration 276 (`intended_migration_schema`)** : + `is_operating_lead` BOOLEAN (désignation seulement, aucun droit implicite ; un seul lead ACTIVE par assignment) et + `effective_until` TIMESTAMPTZ nullable, strictement postérieur à `granted_at` lorsqu’il est renseigné. |
| `membership_capabilities` | Capabilities actives de chaque membership, structurellement bornées par le ceiling de l’assignment. **Migration 194 — promue le 2026-09-09 (schema-promote, dump live verifie).** **Migration 276 (`intended_migration_schema`)** : + `limit_amount` NUMERIC(20,6) nullable ; uniquement pour une capability amount-bearing, ne peut pas dépasser un ceiling fini et devient obligatoire lorsqu’un ceiling fini existe. |
| `ceiling_templates` | Templates versionnés de plafond central ; un seul template peut être courant. **Migration 194 — promue le 2026-09-09 (schema-promote, dump live verifie).** |
| `ceiling_template_capabilities` | Association entre un template de ceiling et ses capabilities autorisées. **Migration 194 — promue le 2026-09-09 (schema-promote, dump live verifie).** |
| `market_delegation_audit` | Journal append-only des mutations de délégation, distinct des faits économiques. **Migration 194 — promue le 2026-09-09 (schema-promote, dump live verifie).** |
| `market_team_invitations` | Invitations d’équipe expirantes pour un Market Operating Assignment ; seul le hash SHA-256 du token est persisté et les capabilities demandées sont revalidées à l’acceptation. **Migration 196 — promue le 2026-09-09 (schema-promote, dump live verifie).** **Migration 277 (`intended_migration_schema`)** : + `phone_e164` TEXT nullable pour le destinataire WhatsApp au format E.164, + `channel` EMAIL|WHATSAPP, + `invited_by_user_id` pour tracer l’invitant central ou membre, + `grants_operating_lead` pour porter explicitement l’intention de désignation sans créer de capability implicite ; email peut être nullable lorsque le canal est WHATSAPP. |
| `market_cash_control_policies` | Politique de contrôle cash définie par le partenaire pour son assignment ; cash activé/désactivé et mode SINGLE ou DUAL_ALWAYS. **Migration 198 — promue le 2026-09-10 (schema-promote, dump live verifie).** **Migration 288 (2026-10-11, `intended_migration_schema`)** : + `custody_max_days` INTEGER nullable (1–365), délai de garde des espèces du Market ; `NULL` = défaut central ; toujours borné par la limite centrale côté service. |
| `client_requests` | Dossier privé client-marché, état, motif et partage explicite Hub. **migration 530 (intended_migration_schema)** : + `qualification` (`pending`, `more`, `sufficient`) et `handling` (`manual`, `supplier`, NULL avant prise en charge). **Migration 457 — promue le 2026-11-29 (schema-promote, dump live verifie).** |
| `conversation_messages` | Messages et événements internes ou visibles client, rattachés au dossier. **Migration 457 — promue le 2026-11-29 (schema-promote, dump live verifie).** |
| `conversation_attachments` | Photos privées, empreinte, type MIME, taille et échéance de purge. **Migration 457 — promue le 2026-11-29 (schema-promote, dump live verifie).** |

### 4.13 Monitoring et alertes (10 tables)

| Table | Rôle |
|---|---|
| `notification_log` | Log notifications (email, push). |
| `client_notifications` | Notifications in-app essentielles rattachées à une commande, acquittables, sans canal externe ni contenu sensible. Unicité `(user_id, event_key, entity_type, entity_id)` ; statuts `open` / `acknowledged` / `resolved`. Migration 132, vérifiée live sur Railway le 2026-08-16. |
| `sms_log` | Log SMS. |
| `signals` | Signaux opérationnels et décisionnels. **Migration 222 (2026-09-12, `intended_migration_schema`)** : + `market_id` UUID nullable, FK `markets(id)` ; `NULL` signifie explicitement signal global, une valeur non NULL borne le lifecycle au Market ID canonique résolu côté serveur. L’identité active devient `(signal_type, market_id, entity_type, entity_id)` pour éviter tout écrasement cross-market. |
| `alerts` | Alertes. |
| `incidents` | Incidents. **Migration 230 (2026-09-15, `intended_migration_schema`)** : + `origin_domain`, `resolver_domain` et `resolution_class` pour persister dès la création le domaine d'origine, l'autorité capable de fournir la prochaine vérité/preuve valide et la classe de résolution (`PHYSICAL_PROOF` / `UPSTREAM_TRUTH`). Les historiques `reconciliation_error` ambigus restent explicitement `UNCLASSIFIED` plutôt que d'inventer une autorité. **Migration 231 (2026-09-15, `intended_migration_schema`)** : + `due_at` TIMESTAMPTZ nullable pour persister l'échéance SLA des nouveaux incidents gouvernés sans inventer d'échéance historique, et + `escalation_level` INTEGER NOT NULL DEFAULT 0 comme marqueur durable/idempotent d'escalade ; une échéance dépassée augmente l'urgence mais ne crée jamais la vérité nécessaire à une résolution. |
| `unsold_items` | Items invendus. |
| `business_rules` | Règles métier. |
| `business_rules_history` | Historique règles. |
| `economic_snapshots` | Snapshots économiques. |

### 4.14 Discovery locale — stock Komerce local & offres tierces (Vague 2)

> **État Railway** : migrations 154–157 confirmées live dans le dump Railway ; les objets `local_stock`, `providers`, `services`, `inquiries`, `physical_offers` et `local_stock_allocations` sont des vérités de schéma vérifiées, plus des intentions `schema-pending`.

| Table | Rôle |
|---|---|
| `local_stock` | Stock physique vendable détenu par Komerce par marché et localisation ; distinct du stock import/SKU et de l’inventaire de transit. Migration 157 ajoute commercial_exposure et le cycle d’allocation. **Migration 154 — promue le 2026-08-29 (schema-promote, dump live verifie).** |
| `providers` | Tiers local payable portant l’exécution d’un service ou d’une offre physique ; identité distincte de users. **Migration 155 — promue le 2026-08-29 (schema-promote, dump live verifie).** |
| `services` | Prestations de travail proposées par un provider ; exposition commerciale désactivée par défaut. **Migration 155 — promue le 2026-08-29 (schema-promote, dump live verifie).** |
| `inquiries` | Demandes adressées à un provider, sans réservation de ressource ; migration 156 ajoute la cible physical_offer. **Migration 155 — promue le 2026-08-29 (schema-promote, dump live verifie).** |
| `physical_offers` | Produits physiques proposés par un tiers local, séparés des prestations de service. **Migration 429 (`intended_migration_schema`)** : `offer_options` JSONB optionnel, liste bornée de configurations informatives (pas de stock, SKU de checkout ou réservation). **Migration 156 — promue le 2026-08-29 (schema-promote, dump live verifie).** |
| `local_stock_allocations` | Engagements de commandes sur local_stock avant paiement, avec cycle allocate/consume/release anti-survente. **Migration 157 — promue le 2026-08-29 (schema-promote, dump live verifie).** |


---

### 4.15 Infrastructure technique — Outbox transactionnel (HUB-000 F0)

| Objet | Rôle |
|---|---|
| `outbox_events` | Primitive outbox transactionnelle. Un fait métier et son événement (physical_outcome_reported) écrits dans la même transaction côté appelant (services/outbox-producer.js) ; livraison at-least-once, retry durable (attempts/last_error), append-only. **Migration 228 — promue le 2026-10-16 (schema-promote, dump live verifie).** |
| `physical_outcome_receipts` | Reçu d'audit durable du consumer minimal réel F0 (services/outbox-worker.js), sans effet métier. Idempotence garantie par UNIQUE(event_id, consumer_key). **Migration 228 — promue le 2026-10-16 (schema-promote, dump live verifie).** |




---

### 4.16 Tables promues depuis les blocs schema-pending (lot C, dump live vérifié)

| Table | Rôle |
|---|---|
| `cash_custody_provenance_edges` | Revendications de provenance explicites (portions de collecte cash rattachées aux réceptions de garde), append-only ; ne certifie pas la clôture financière. Migration 304. |
| `catalog_media_recovery_audit` | Preuve append-only de la restauration explicite de médias fournisseur sur un ensemble `catalog_media` vide ; ni décision de publication ni autorisation marché. Migration 351. |
| `demo_kpr_backup_20261024` | Sauvegarde ponctuelle de démo du 2026-10-24 ; vidage validé par l'utilisateur (classification staging-reset), pas de DROP. Hors flux applicatif. |
| `demo_kpr_exposure_backup_20261024` | Sauvegarde ponctuelle de démo du 2026-10-24 (exposition) ; vidage validé par l'utilisateur (classification staging-reset), pas de DROP. Hors flux applicatif. |
| `e2e_test_accounts` | Comptes de test E2E marqués ; écrit uniquement par `scripts/recette/staging-e2e-provision.js`, lu par `services/simulation-visibility.js`. Migration 397. |
| `financial_movement_documents` | Pièces justificatives d'un mouvement financier (plusieurs par mouvement, sans doublon). Migration 360. |
| `financial_movements` | Journal financier canonique : projection idempotente des faits métier (natif + EUR + taux figés + état + provenance), pas de partie double. Migration 360. |
| `fx_pegs` | Seul peg admis USD→DJF (Banque centrale de Djibouti), append-only, daté (`valid_from`). Migration 311. |
| `fx_public_reference_quotes` | Cotations EUR/XXX BCE datées, sourcées, ingérées automatiquement et immuables ; distinctes des observations manuelles. Migration 319. |
| `fx_rate_observations` | EUR→USD flottant sourcé, daté, approuvé par une 2e personne ; distinct de `currency_parities`. Migration 311. |
| `hub_authorization_grants` | Grants d'autorisation directrice Hub (`purchase_commitment`, `supplier_payment`) attribués/révoqués par l'Admin central ; aucun rôle ajouté. Migration 380. |
| `international_n1_reconciliations` | Snapshot idempotent du N1 international réel par expédition ; ne prévoit ni N3 ni prévision. Migration 355. |
| `international_shipment_charges` | Faits de frais documentaires d'expédition internationale, non ventilés au N1 tant que le rapprochement douane n'est pas certifié. Migration 354. |
| `international_shipment_events` | Journal d'événements/preuves de l'expédition internationale. Migration 354. |
| `international_shipment_hub_units` | Lien carton KOM-BOX (`hub_physical_units`) → expédition internationale du même marché. Migration 358. |
| `international_shipment_relay_receipts` | Attestations de réception relais par article d'expédition (attendu/reçu), écart traçable via `incidents`. Migration 364. |
| `international_shipments` | Transport international réel séparé des déclarations douanières ; progression par preuves et frais de fret facturés. Migration 354. |
| `market_central_collection_modes` | Moyens d'encaissement central (`stripe_eur`, `paypal_eur`) autorisés par marché ; absence ou `revoked_at` = refus. Migration 307. |
| `market_delivery_attestations` | Preuve centrale, vérifiable et révocable, qu'une liaison de transport et un tarif applicable existent pour un marché. Migration 305. |
| `market_transport_sale_rates` | Tarif de vente transport par Market (devise du marché, par kg) ; absent = refus hors KMF ; distinct du coût de fret attesté. Migration 313. |
| `order_item_refund_reservations` | Réservations partielles de remboursement par article adossées à une attestation relais et à une intention PSP durable ; aucune sortie de fonds automatique. Migration 365. |
| `purchase_order_authorizations` | Décisions append-only de la directrice Hub sur un bon de commande (`purchase_commitment` ou `supplier_payment`) ; UPDATE/DELETE refusés. Migration 380. La migration 408 ajoute `commitment_pdf`, document privé figé à la validation des nouveaux engagements. Les décisions historiques conservent une valeur NULL. |
| `refund_execution_intents` | Intention de remboursement durable avant appel Stripe/PayPal ; aucun backfill legacy automatique. Migration 317. |

## 5. Vues critiques

| Vue | Rôle | Consommée par |
|---|---|---|
| `v_order_margins` | Marges par commande (estimée + réelle). | Pilotage / dashboards admin |
| `v_order_fulfillment` | Statut fulfillment agrégé. | Control Tower |
| `v_parcel_trace` | Trace complète colis. | Suivi client + relais |
| `v_hub_transit` | Vue transit hub. | Dashboard hub |
| `v_sourcing_pipeline` | Pipeline sourcing. | Admin sourcing |
| `v_unsold_pipeline` | Pipeline invendus. | Admin / alertes |
| `v_loyalty_summary` | Synthèse fidélité par user. | Admin loyalty |
| `v_ceremony_orders` | Vue agrégée commandes cérémonie. | Admin modules |
| `v_customs_analysis` | Analyse douane. | Admin douane |
| `v_active_product_suppliers` | Fournisseurs actifs par produit. | Sourcing |
| `customs_effective_rates` | Taux douane effectifs. | Pricing |
| `customs_taux_actuel` | Taux douane actuel. | Pricing |
| `customs_taux_mensuel` | Évolution mensuelle. | Admin |
| `suppliers_stats` | Stats fournisseurs. | Admin |
| `product_variants_ordered` | Variantes commandées. | Admin |
| `v_parcel_reconciliation` | Réconciliation colis (dernier event, poids, écarts). Détectée non documentée et non déployée par gate:migration-doc le 2026-07-03. **Migration 094 — promue le 2026-07-14 (schema-promote, dump live verifie).** | Admin logistique |
| `v_shipment_density` | Densité par shipment : poids, volume, tonnage taxable W/M, fill_rate_pct, margin_kmf_per_m3 (KPI doctrinal). Lecture seule, tolère les volumes NULL. Doctrine : DOCTRINE_DENSITE_VALEUR. **Migration 095 — promue le 2026-07-14 (schema-promote, dump live verifie).** | Admin logistique / calibration V-5 (docs/ops/NOTE_OPS_CALIBRATION_DENSITE_V5.md) |


---

## 6. Triggers et garde-fous DB

Au-delà du code applicatif, la DB enforce elle-même plusieurs invariants :

| Trigger | Table | Rôle |
|---|---|---|
| `trg_no_delete_parcels` | `parcels` | Bloque DELETE direct. |
| `trg_parcel_ship_guard` | `parcels` | Contrôle transitions colis. |
| `trg_check_parcel_item_qty` | `parcel_items` | Vérifie cohérence quantité colis vs commande. |
| `trg_compute_real_margin` | `orders` | Recalcule marge réelle. |
| `trg_customs_anomaly` | `customs_history` | Flag anomalies taux douane. |
| `prevent_incident_delete` | `incidents` | Anti-suppression incidents. |
| `prevent_scan_event_delete` | `scan_events` | Anti-suppression scans. |
| `auto_unsold` | déclenché | Bascule auto en `unsold_items`. |
| `set_updated_at` × 17 tables | divers | Maintien `updated_at` automatique. |
| `sync_has_variants` | `products` | Synchronise flag variantes. |

---

## 7. Contraintes CHECK notables

| Contrainte | Garantie |
|---|---|
| `cost_components_family_category_consistency` | Cohérence `family` ↔ `category` du composant coût. |
| `cost_components_allocation_check` | Méthode d'allocation valide. |
| `cost_components_island_check` | Île valide. |
| `competitor_target_check` | Prix concurrent : produit OU catégorie obligatoire. |
| `parcels_type_check` | Type de colis valide. |

---

## 8. Conventions transverses

- **Identifiants** : `uuid` partout.
- **Timestamps** : `created_at`, `updated_at`, timestamps d'événement nommés `<step>_at`.
- **Devises** : suffixe explicite `_kmf`, `_eur`, `_aed`; les snapshots fournisseur multi-devise utilisent le couple explicite `supplier_unit_price` + `supplier_currency`, sans conversion implicite.
- **Statuts** : ENUMs typés, pas de string libre.
- **Soft-delete** : pas de DELETE pour `parcels`, `incidents`, `scan_events`.
- **Idempotence** : `idempotency_key` pour wallet, `stripe_events_processed` pour webhooks Stripe.

---

## 9. Liens avec les autres documents socle

- **`KOMERCE_DB_SCHEMA_DOCTRINE.md`** — gouvernance obligatoire des migrations et du schéma vivant.
- **`KOMERCE_ARCH_GRAPH_DOCTRINE.md`** — synchronisation obligatoire avec headers et graphe.
- **`CARTOGRAPHY_360.md`** — domaines API et points de vérité.
- **`ZONE_IMPACT.md`** — invariants I-01 à I-10 qui protègent ce schéma au niveau code.
- **`CONTRACTS.md`** — services qui consomment et mutent ces tables.
- **`SCHEMA_GAP_KOMERCE.md`** — analyse historique des divergences `schema.sql` / migrations / runtime.
- **`ADR-009-source-verite-unifiee.md`** — `finance_config` comme singleton.

---




## 10. Règle de divergence schéma ↔ code ↔ doc

Voir `AGENTS.md` § "Règle de divergence". En résumé :

1. La **DB live** fait foi.
2. Ce document doit être régénéré contre la DB à chaque fin de session qui modifie le schéma.
3. Si un développeur trouve une divergence : signaler dans `docs/chantier/STATUS.md` section "Pièges critiques", ne pas modifier silencieusement.

---

## 11. Pipeline de régénération du dump (depuis juin 2026)

Le dump Railway n'est plus jamais généré à la main. Le pipeline est entièrement automatisé.

### Déclenchement automatique

À chaque merge d'une migration sur `main`, GitHub Actions lance `schema-refresh.yml` :

1. `node scripts/db-snapshot.js` — se connecte à Railway via `RAILWAY_DATABASE_URL` (secret GitHub), exécute `pg_dump --schema-only`, neutralise les artefacts PG18 (`\\restrict`, `transaction_timeout`), écrit atomiquement dans `docs/db/railway-live-schema.sql`.
2. `node scripts/check-schema-freshness.js` — vérifie que toutes les colonnes, tables et vues déclarées dans `migrations/*.sql` sont présentes dans le dump lorsqu'elles doivent déjà être live. Bloque si le dump est partiel.
3. PR automatique `chore/schema-refresh-auto` créée si le dump a changé — à merger sans délai.

### Déclenchement manuel

```bash
# Depuis GitHub Actions → schema-refresh.yml → Run workflow
# ou en local si RAILWAY_DATABASE_URL est disponible :
npm run db:snapshot
node scripts/check-schema-freshness.js
```

### Ce qui NE doit plus jamais être fait

```bash
# ❌ SUPPRIMÉ — ne plus utiliser
pg_dump "$DATABASE_URL_PROD" > db/schema.sql
scripts/refresh-schema.sh
```

`db/schema.sql` est supprimé du repo. `docs/db/railway-live-schema.sql` est la seule source.

### Utilisation en CI (ci.yml)

Le job `integration` charge le dump committé et applique les migrations post-snapshot :

```bash
psql "$DATABASE_URL" -f docs/db/railway-live-schema.sql
node scripts/ci-migrate.js   # baseline git dynamique + migrations nouvelles
```

`ci-migrate.js` calcule via `git log/ls-tree` les migrations déjà présentes dans le dump au moment de son dernier commit — il ne rejoue jamais une migration déjà dans le dump.

---

## 12. Dette schéma connue

1. **2 dossiers de migrations** (`db/migrations/` legacy + `migrations/` actif) — non bloquant mais à clarifier.
2. **Collisions de numéros** dans `migrations/` : `060.sql` + `060_add_pending_at_confirmed_at.sql` ; `061.sql` + `061_boutique_categories.sql`.
3. **`db/schema.sql`** est obsolète (mars 2026, v1.3). Ce document le remplace comme référence d'état réel.
4. **Présence DB live de `revoked_tokens`** : à vérifier sur Railway. Le code et la migration sont prêts ; la DB live reste la source de vérité finale.
5. **Trou apparent** dans la numérotation migrations entre 025 et 033 — vérifier l'historique git si nécessaire.















### boutique_subcategories canonical imagery

The canonical boutique taxonomy owns stable navigation imagery at subcategory level.

- `boutique_subcategories.image_url`: versioned canonical visual used by boutique subcategory navigation; independent from supplier/product ingestion.
- `boutique_subcategories.image_alt`: descriptive alternative text for the canonical subcategory visual.
- Source migration: `252_boutique_subcategory_canonical_images.sql`.
- These fields are presentation metadata only; they do not change product taxonomy matching or sourcing identity.


### Registre opérateur des sources (migration 260)

- `sourcing_sources.connection_test_status`: dernier test de connexion opérateur (`ok` / `failed`), nullable ; informatif, jamais une certification runtime.
- `sourcing_sources.connection_test_code`: code métier court du dernier échec (jamais de message fournisseur brut ni de secret).
- `sourcing_sources.connection_tested_at`: horodatage du dernier test de connexion.


### Cycle de vie des sources (migration 261)

- `sourcing_sources.display_name`: libellé opérateur (affichage uniquement, NULL = libellé du connecteur, 1 à 80 caractères) ; jamais un identifiant.
- `sourcing_provider_control_events.capability`: accepte désormais `lifecycle` (archivage / restauration d'une source ; `old_value`/`new_value` = « source active »). Une source archivée garde `status='disabled'` : captures, observations, KIR, capacités et certification restent intacts ; aucune ligne n'est supprimée.

### Coffre des identifiants fournisseur (migration 262)

- `sourcing_sources.credential_ref`: colonne existante depuis la migration 226, désormais liée par clé étrangère (`sourcing_sources_credential_ref_fk`, `NOT VALID` : aucune valeur historique n'est imposée, toute nouvelle écriture est protégée) au credential actif de la source. Jamais un secret : seulement une référence `cred_<32 hex>`.
- `sourcing_provider_control_events.capability`: accepte désormais `credentials` (configuration, remplacement, révocation, liaison OAuth ; `old_value`/`new_value` = « credential valide avant / après »). Aucun secret n'est tracé.


### Provider control policy (migration 255)

- `sourcing_sources.discovery_enabled`: autorisation opérateur explicite de découverte automatique; défaut OFF.
- `sourcing_sources.sync_enabled`: autorisation opérateur explicite de synchronisation fournisseur; défaut OFF.
- `sourcing_sources.import_enabled`: autorisation opérateur explicite de passage automatique vers l'import canonique; défaut OFF.
- `sourcing_sources.production_enabled`: autorisation opérateur de production; défaut OFF et activation fail-closed tant qu'une preuve runtime par fournisseur n'existe pas.


### Provider runtime certification (migration 256)

- `sourcing_sources.production_certified_capture_id`: référence la capture `complete` exacte ayant produit une preuve runtime fournisseur `CANONICAL_RESOLVED`; NULL tant qu'aucune preuve réelle n'existe.
- `sourcing_sources.production_certified_at`: horodatage durable de cette certification runtime; NULL par défaut.
- La certification n'est jamais saisie manuellement : elle est écrite uniquement après un import API dont la comptabilité sourcing est équilibrée, dont toutes les identités shadow sont résolues et dont aucun produit n'a échoué.
- `production_enabled=true` reste impossible sans ces deux champs.

### Import runtime runs (migration 257)

Projection opérationnelle d'un import réel pour l'écran live `/admin/import-runtime`. La table ne duplique pas la comptabilité métier : elle conserve seulement l'identité du run, son rattachement à l'import, les horodatages des jalons et un snapshot d'intake ; les compteurs sont recalculés depuis les autorités Sourcing/Certification existantes.


### Import runtime item events (migration 258)

Télémétrie best-effort d'un import réel : un événement par produit traité (début, fin, issue, prix source affiché). Ce n'est pas une autorité métier : le cockpit `/admin/import-runtime` l'affiche pour montrer le produit en cours et les durées, et retombe sur la projection historique quand le run n'a aucun événement.





### Boutique commercial object matching (migration 290)

`boutique_subcategories.object_classification_terms` (`jsonb`, non-null, default `{}`) stores administrator-editable weighted object phrases for boutique routing, independent from `customs_categories.classification_terms`. Active boutique categories/subcategories are eligible; only product-title evidence may be used. A unique match can propose a boutique subcategory; ambiguous/no matches remain unresolved. Migration 290 also adds `Auto / Accessoires` when `Auto` is active, without customs affinity. No supplier import, catalogue publication or customs reclassification is performed by this migration.

### Supplier commercial category correspondence (migration 292)

| Objet | Rôle |
|---|---|
| `supplier_commercial_category_mappings` | Mapping commercial fournisseur + chemin source normalisé vers paire boutique active, statut de validation et proposition de libellé français ; aucune autorité douanière ou publication. **Migration 292 — promue le 2026-10-16 (schema-promote, dump live verifie).** |


`supplier_commercial_category_mappings` records source provider and normalized original path, optional source ID, source locale, optional French proposal label, and an active Komerce boutique category/subcategory pair. `status` is `PROPOSED`, `REVIEW_REQUIRED` or `CONFIRMED`; only confirmed mappings targeting active boutique taxonomy are eligible for automatic routing. This mapping is independent from customs, tax, economic margins, publication and supplier KIR certification. Missing categories must be kept for review rather than rejected.


## Sourcing candidate independent boutique attachment (migration 293)

`sourcing_candidates.commercial_taxonomy_review` (`jsonb`, nullable, `intended_migration_schema`) stores a confirmed active boutique category/subcategory from supplier-path mapping independently of `komerce_category`, scan outcome and customs qualification. Existing candidate rows remain unchanged until the explicit audited batch attachment; journal entries are added to `sourcing_candidate_events` only for newly attached candidates. No KIR historical mutation or catalogue publication is implied.


### Customs financial correction audit (migration 295)

| Objet | Rôle |
|---|---|
| `customs_shipment_financial_audit` | Append-only evidence of customs shipment financial corrections with old/new JSONB snapshots, optional actor and reason, and same-transaction trigger. **Migration 295 — promue le 2026-10-16 (schema-promote, dump live verifie).** |


`customs_shipment_financial_audit` records a transactionally captured immutable before/after snapshot when a shipment's customs amount, freight or allocation method/configuration changes. Actor and reason are copied only from explicit transaction context; absent context stays NULL. The audit is evidence, not a replacement for the customs allocation engine, estimated customs rates, or the real-margin shadow calculator.



### Visual French media review evidence (migration 296)

| Objet | Rôle |
|---|---|
| `catalog_media_visual_fr_reviews` | Preuve de relecture visuelle francaise associee a une image, sa variante, son auteur et sa date ; aucune publication automatique. **Migration 296 — promue le 2026-10-16 (schema-promote, dump live verifie).** |


`catalog_media_visual_fr_reviews` records human review of source image text linked to `catalog_media`, keeping source URL, variant, author and review date. An image or variant change invalidates its review at reading time. No automatic backfill or publication authority.



### Customs typed shipment fees (migration 297)

| Objet | Rôle |
|---|---|
| `customs_shipment_fees` | Append-only typed customs fee journal (charge/credit, proof and idempotency required, currency traced, KMF borne is authoritative) feeding conserved port_transitaire allocations. **Migration 297 — promue le 2026-10-16 (schema-promote, dump live verifie).** |


`customs_shipment_fees` is an append-only journal of real, justified customs-side fees per shipment (`handling`, `storage`, `forwarder`, `local_tax`, `exceptional`, `other`). No row for a type means unknown; a `charge` at 0 means confirmed zero; `credit` rows correct downwards. Global customs duties stay in `customs_shipments.customs_paid_kmf` and freight in `freight_kmf` (no double count). Fees are allocated to order items as `port_transitaire` (source `customs_shipment_fees`) by the existing conserving allocator; estimates, customer prices and margin writers are untouched.


Migration 300 ajoute `customs_shipment_fees.post_closure` (boolean, défaut false) : marque les lignes de frais enregistrées après clôture de l'expédition (status confirmed) ; correction tracée par nouvelle ligne avec motif obligatoire, le montant d'origine n'est jamais réécrit.

### Customs shipment parcel membership events (migration 299)

| Objet | Rôle |
|---|---|
| `customs_shipment_parcel_events` | Append-only attach/detach journal for parcels of an open customs shipment (actor, reason required), supporting traceable groupage composition changes. **Migration 299 — promue le 2026-10-16 (schema-promote, dump live verifie).** |


`customs_shipment_parcel_events` is an append-only journal of parcel attach/detach events on an open customs shipment (groupage). Every event carries actor, date and a mandatory reason; UPDATE/DELETE are refused. It deliberately has no foreign key (like `customs_shipment_financial_audit`) so the evidence survives deactivation. Cost lines are re-allocated by the existing conserving allocator in the same transaction; prices and margin writers are untouched.


<!-- schema-pending: market_timed_promotions (migration 532) -->
| Table | Intention |
|---|---|
| `market_timed_promotions` | Prix de promo par pays et produit, avec début et fin. Lu seulement si l'interrupteur `dated_promo` du pays est allumé ; jamais sous le coût variable. |
<!-- /schema-pending -->

<!-- schema-pending: market_feature_switches (migration 531) -->
| Table | Intention |
|---|---|
| `market_feature_switches` | Interrupteurs d'activation d'une fonction par marché. Aucune ligne = fonction éteinte. Réglé par l'administrateur central seul. |
<!-- /schema-pending -->

<!-- schema-pending: client_request_proposals (migration 531) -->
| Table | Intention |
|---|---|
| `client_request_proposals` | Propositions commerciales envoyées au client sur sa demande : version, montant, délai, validité, décision. Une proposition envoyée ne se réécrit pas ; seule la décision s'inscrit, une fois. Coûts et planchers restent internes. |
<!-- /schema-pending -->

<!-- schema-pending: client_request_consultations (migration 530) -->
| Table | Intention |
|---|---|
| `client_request_consultations` | Une consultation par transmission à un fournisseur, ou par article trouvé directement par l'agent (`channel='manual'`, sans fournisseur). Porte la réponse : issue, article, coût et monnaie, poids, délai, validité, sécurité, message interne et ses photos. Une réponse notée ne se modifie plus ; une correction passe par une nouvelle consultation. Jamais projetée vers le client. |
<!-- /schema-pending -->

<!-- schema-pending: customs_shipment_holds (migration 421) -->
### Customs shipment holds (migration 421 — intended_migration_schema)

`customs_shipment_holds` is a new additive table proposed by migration 421. It records the « retenu en douane » state of a `customs_shipments` row: mandatory `reason`, `held_by`/`held_by_role` (forwarder or the market manager of that market), then release (mainlevée) by the market manager of that market or the Admin (`released_by`, `released_at`, `release_note`). At most one active (`status='held'`) hold per shipment. While a hold is active the linked international shipment cannot change stage and the customs declaration is refused. No existing table or enum is altered.
<!-- /schema-pending -->

<!-- schema-pending: guard_relay_product_return_receipt (migration 422) -->
### Garde de reprise SAV et commandes de recette (migration 422 — intended_migration_schema)

Migration 422 remplace uniquement la fonction `guard_relay_product_return_receipt()` (trigger de `relay_product_return_receipts`, créé en 401) : elle n'exclut plus les commandes portant `orders.simulation_scope`, afin de permettre la certification de la reprise SAV au comptoir sur le staging. Aucune table ni colonne modifiée ; aucune décision d'environnement en base (en production, les commandes de recette sont impossibles grâce à la garde acheteur). Les autres contrôles (type, statut, relais, quantité, collecte) sont inchangés.
<!-- /schema-pending -->

<!-- schema-pending: cash_custody_provenance_edges (migration 304, now live) -->
### Cash custody provenance edges (migration 304 — intended_migration_schema)

`cash_custody_provenance_edges` is a new append-only table proposed by migration 304. It associates explicit collection-level cash portions with custody receipt events, with optional parent edges for multi-hop transfers, conservation ceilings and Market consistency. It is not a second custody balance authority and does not establish final financial closure. Migration remains draft and requires isolated PostgreSQL verification for reversals, losses, concurrency and end-to-end traceability before merge.
<!-- /schema-pending -->

<!-- schema-pending: hub_authorization_grants (migration 380, now live) -->
### Hub authorization grants (migration 380 — intended_migration_schema)

`hub_authorization_grants` is a new table proposed by migration 380. It records which Hub account holds which directrice authorization (`purchase_commitment` or `supplier_payment`), granted and revoked by the central Admin (`granted_by`, `revoked_by`, `revoke_reason`). At most one active grant per user and type. It adds no role: it only states who may take the two distinct decisions recorded in `purchase_order_authorizations`.
<!-- /schema-pending -->

<!-- schema-pending: e2e_test_accounts (migration 397, now live) -->
### E2E test accounts (migration 397 — intended_migration_schema)

`e2e_test_accounts` is a new table proposed by migration 397. It marks the test accounts provisioned for E2E recette (`user_id` primary key referencing `users`, `created_by`, `created_at`). It is written only by `scripts/recette/staging-e2e-provision.js` (idempotent, staging guards); no route or screen writes to it. It is read by `services/simulation-visibility.js` (`isE2eTestAccount`): only a marked account sees `orders.simulation_scope` orders in the operations workspace queues. Empty table = nobody sees simulation.
<!-- /schema-pending -->

<!-- schema-pending: purchase_order_authorizations (migration 380, now live) -->
### Purchase order authorizations (migration 380 — intended_migration_schema)

`purchase_order_authorizations` is a new append-only table proposed by migration 380. Each row is one directrice decision on a purchase order (`purchase_commitment` or `supplier_payment`) with decider, timestamp, amount, currency and proof reference. One decision per type and PO; UPDATE and DELETE are refused. A submitted PO is never an implicit commitment, and a payment is never implicitly authorized.
<!-- /schema-pending -->

<!-- schema-pending: market_delivery_attestations (migration 305, now live) -->
### Market delivery attestations (migration 305 — intended_migration_schema)

`market_delivery_attestations` is a new table proposed by migration 305 (Lot B, audit P1–P7). It carries the central proof that a Market is deliverable: a referenced carrier (`carriers`), mode, origin, strictly positive freight rate with currency/unit, transit days, documentary evidence reference, bounded validity and the central attestor; revocation is explicit (`revoked_at/by/reason`). It is not a boolean flag and has no backfill. Checkout refuses a Market without a valid attestation (or, for Markets with real collected-order history, the HISTORY basis). Writers: `services/market-delivery-proof-service.js` via central-admin routes only.
<!-- /schema-pending -->

<!-- schema-pending: market_central_collection_modes (migration 307, now live) -->
### Market central collection modes (migration 307 — intended_migration_schema)

`market_central_collection_modes` is a new table proposed by migration 307 (lot 3, stabilisation multi-pays). It states, per Market, which central collection mode (`stripe_eur`, `paypal_eur`) is authorised, with a mandatory `evidence_ref`, the authoriser and an explicit `revoked_at`. Absence of a row means refusal (fail-closed). Backfill: KM only, to preserve current behaviour; CM/CG/DJ receive no authorisation until the owner defines the fund holder. Reader: `services/market-payment-collection-gate.js` (checkout, Stripe intent, PayPal create-order).
<!-- /schema-pending -->

<!-- schema-pending: fx_rate_observations (migration 311, now live) -->
### Taux EUR→USD observés (migration 311 — intended_migration_schema)

`fx_rate_observations` est une nouvelle table **not yet live** : EUR→USD flottant, sourcé, daté, approuvé par une deuxième personne, append-only, aucune valeur pré-remplie. Lecteur : `services/fx-chain-service.js` (fail-closed `fx_rate_unavailable`). Doctrine : `docs/doctrine/FX_CHAIN_DJF.md`.
<!-- /schema-pending -->

<!-- schema-pending: fx_pegs (migration 311, now live) -->
### Pegs de change (migration 311 — intended_migration_schema)

`fx_pegs` est une nouvelle table **not yet live** : seul peg admis USD→DJF (Banque centrale de Djibouti), daté, append-only. Lecteur : `services/fx-chain-service.js`. Migration 312 : bande 100–300, TRUNCATE interdit. Migration 314 : 2e peg USD→AED (3,6725, bande 3–4,5), unicité (devise, valid_from).
<!-- /schema-pending -->

<!-- schema-pending: market_transport_sale_rates (migration 313, now live) -->
### Tarifs de vente transport par Market (migration 313 — intended_migration_schema)

`market_transport_sale_rates` est une nouvelle table **not yet live** : tarif de vente du transport par Market (clés `SEA_KMF_PER_KG_COMMERCIAL` / `AIR_KMF_PER_KG_TAXABLE` de `business_rules`, par kg dans la devise du marché, convertis en KMF de base par la voie gouvernée : parités fixes ou chaîne FX DJF), avec pièce justificative obligatoire, un seul tarif actif par (Market, clé), révocable. Absence de tarif = refus fail-closed hors marché KMF ; le coût de fret attesté n'est jamais un prix. Lecteur : `services/market-transport-sale-rates.js` (checkout).
<!-- /schema-pending -->


<!-- schema-pending: refund_execution_intents (migration 317, now live) -->
### Intentions de remboursement (migration 317 — intended_migration_schema)

`refund_execution_intents` est une nouvelle table **not yet live**. Elle conserve l'intention avant tout appel PSP Stripe/PayPal : commande, marché, capture, événement stable, montant EUR et statut. Les anciennes lignes `refunds` sont à rapprocher avant activation. Service propriétaire : `services/refund-intent-ledger.js` (non activé). Contrat : `docs/architecture/REFUND_EXECUTION_AUTHORITY.md`.
<!-- /schema-pending -->


<!-- schema-pending: fx_public_reference_quotes (migration 319, now live) -->
### Cotations officielles EUR/XXX — migration 319 (`intended_migration_schema`)

`fx_public_reference_quotes` est une nouvelle table **not yet live**, déclarée par `migrations/319_fx_public_reference_quotes.sql`. Cotations publiques BCE EUR/XXX ingérées automatiquement, identifiées par `(base_ccy, quote_ccy, as_of)` ; champs `id`, `rate`, `source_label`, `source_ref`, `ingested_at`. Seules les cotations BCE officielles datées sont acceptées, sans imposer de validation humaine fictive. Invariants : append-only, pas de DELETE/TRUNCATE, pas de réécriture rétroactive, horodatage de collecte ; parités fixes KMF/XAF maintenues exclusivement dans `currency_parities`. Écrivain : `services/fx-public-reference-feed.js` ; lecteur : `services/fx-chain-service.js` ; snapshot transactionnel via `services/fx-authority.js`. Le bloc doit être promu par `schema-promote` lorsque la migration est réellement attestée dans le dump live Railway.
<!-- /schema-pending -->


<!-- schema-pending: catalog_media_recovery_audit (migration 351, now live) -->
### Catalogue — audit de réintégration des médias (migration 351, en attente de promotion)

`catalog_media_recovery_audit` conserve l'identité produit, la référence candidat fournisseur, l'acteur, la liste des identités médias fournisseur et l'empreinte SHA-256 du sous-ensemble média, avec les comptages avant/après. Le service `catalog-media-recovery` n'ajoute des médias à un brouillon inactif précédemment vide qu'après preuve source V2, sous autorisation Catalogue + Sourcing et transaction commune avec la ligne d'audit. Aucune publication ni exposition marché. Migration en PR, **non appliquée au staging** à ce stade.
<!-- /schema-pending -->

### Expéditions internationales — migration 354 (intended_migration_schema)

<!-- schema-pending: international_shipments (migration 354, now live) -->

`international_shipments` — Transport international réel : transitaire, mode, étape prouvée, volume, facture fret, suivi conteneur/BL et ETA ; dossier douane distinct.

<!-- /schema-pending -->

<!-- schema-pending: international_shipment_parcels (migration 354, not yet live) -->

`international_shipment_parcels` — Composition physique : un colis par dossier, volume Hub et identité conservée.

<!-- /schema-pending -->

<!-- schema-pending: international_shipment_events (migration 354, now live) -->

`international_shipment_events` — Preuves append-only de transitions, acteur et horodatage ; ETA révisable avec historique.

<!-- /schema-pending -->

<!-- schema-pending: international_shipment_charges (migration 354, now live) -->

`international_shipment_charges` — Frais réels d'arrivée et de transport local, documentés, idempotents et append-only ; non ventilés en N1 sans rapprochement.

<!-- /schema-pending -->

### Rapprochement économique N1 international — migration 355 (pending live)

<!-- schema-pending: international_n1_reconciliations (migration 355, now live) -->

`international_n1_reconciliations` — Dernière empreinte documentaire réconciliée par expédition internationale, conservation du fret, frais d'arrivée et transport local ; reprise idempotente, jamais estimation N3.

<!-- /schema-pending -->

<!-- schema-pending: international_n1_allocation_links (migration 355, not yet live) -->

`international_n1_allocation_links` — Provenance exclusive des allocations N1 `order_item_real_cost_allocations` depuis un transport international ; isolation des écritures douane existantes, liens de colis et de lignes de commande.

<!-- /schema-pending -->

### Libellés de coûts par marché — migration 356 (intended_migration_schema)

<!-- schema-pending: cost_component_market_overrides.label_override (migration 356, not yet live) -->
<!-- schema-pending: cost_component_market_overrides.description_override (migration 356, not yet live) -->

La migration 356 ajoute des libellés et descriptions spécifiques aux marchés, historisés et sans mutation du référentiel global.

<!-- schema-pending: international_shipment_hub_units (migration 358, now live) -->
### Hub P0 — lien carton KOM-BOX → expédition (migration 358 — intended_migration_schema)

`international_shipment_hub_units` is a new table proposed by migration 358 (#3247). It links a packed single-market KOM-BOX (`hub_physical_units`, `unit_type = MARKET_PARCEL`) to at most one `international_shipments` row of the same market while the shipment is still `hub_ready`. Columns: `shipment_id`, `physical_unit_id` (UNIQUE), `attached_by`, `attached_at`. Triggers refuse a non-packed unit, a cross-market link, a closed shipment, any UPDATE, and a DELETE after handover.
<!-- /schema-pending -->


### Ouverture des dossiers Hub et remise attestée — migration 359 (intended_migration_schema)

La migration 359 ajoute **`international_shipments.hub_draft`** (booléen, défaut `false`) et autorise `forwarder_name` / `transport_mode` nuls uniquement avant la remise (`hub_ready`). Un brouillon Hub peut être créé sans carton et sans transitaire, sur un marché résolu côté serveur. Les anciens dossiers de transport (`hub_draft=false`) conservent leurs références `parcel_refs`.

Le journal `international_shipment_events` accepte les événements `opened`, `box_attached` et `box_detached` avec preuve documentaire NULL (faits opérateur), sans jamais confondre ces événements avec le transfert de garde. La transition `handed_over` exige toujours une **preuve réelle** ; pour un brouillon Hub elle exige aussi un transitaire, un mode et au moins un KOM-BOX `DISPATCHED` sans anomalie (garde du service **et** trigger PostgreSQL). Les liens carton deviennent immuables après la remise (migration 358). La douane et N1 restent la suite #3250, hors du scope 359.

### Fournisseurs locaux du Hub — migration 362 (intended_migration_schema)

La migration 362 ajoute **`suppliers.owner_scope`** (`NULL` = catalogue global géré par l'admin ; `hub` = fournisseur local créé par le Hub, plateforme `local`/`whatsapp`, sans `auto_order`) et **`suppliers.created_by`** (utilisateur créateur). Le périmètre Hub ne modifie jamais le catalogue global et le déclencheur d'achat automatique ignore les fournisseurs `owner_scope = 'hub'`.

<!-- schema-pending: financial_movements (migration 360, now live) -->
<!-- schema-pending: financial_movement_documents (migration 360, now live) -->
### Journal financier canonique — migration 360 (intended_migration_schema)

`financial_movements` is a new append-only journal (migration 360, Lot 5). One row per projected business fact, idempotent on `movement_key = source_kind:source_id:facet`. It keeps the **native amount and currency**, the EUR amount (`amount_eur`, `fx_status` ∈ snapshot / converted / native_eur / unavailable) with the frozen FX `fx_legs`, the business `state` (planned → committed → observed → settled → reversed, forward-only), the `provenance` and the links (market, order, purchase order, shipment, parcel, supplier, relay). A trigger freezes identity, native amounts, EUR and rates, forbids DELETE and any state regression. It is **not a double-entry ledger** (no debit/credit accounts). `financial_movement_documents` stores the supporting documents (proof references) of a movement, unique per (movement, kind, reference).
<!-- /schema-pending -->


### Migration 361 — intention de schéma : coûts documentés par expédition (staging)

La **migration 361** harmonise le transport canonique KOM-BOX et la projection économique :
- `international_n1_reconciliations.total_customs_kmf` : droits/taxes de douane **réellement documentés** pour l'expédition, pas une allocation par article.
- `international_n1_reconciliations.total_customs_fees_kmf` : coûts annexes facturés dans le dossier douane, consolidés sans doublon.
- `international_n1_reconciliations.documented_total_kmf` : somme des **postes documentés** du dossier. Ne pas assimiler à un total définitif si des postes sont inconnus.
- `international_n1_reconciliations.financial_closed_at`, `financial_closed_by`, `financial_close_proof_ref` : clôture économique datée, avec acteur et justificatif, séparée de la réception physique au relais.
- `international_shipment_events.event_type = customs_amount_confirmed` : événement audité portant la preuve de déclaration des droits d'expédition, distinct des changements d'état physiques.
- `international_shipment_parcels` et `international_n1_allocation_links` : anciennes tables de jointure **retirées uniquement si vides** ; abort explicite de migration sinon. Le modèle canonique physique est `international_shipment_hub_units`. Toute imputation automatique de fret/douane aux lignes de commande est supprimée pour les expéditions internationales.
La projection N1 prévisionnelle du pricing reste intacte ; l'ajustement prévision/réel se lit au niveau expédition/marché/période sans doubler les charges.

<!-- schema-pending: international_shipment_relay_receipts (migration 364, now live) -->
### Attestations de réception relais (migration 364 — intended_migration_schema)

`international_shipment_relay_receipts` est une nouvelle table (migration 364, Relais live). Une ligne = l'attestation immuable d'un agent relais pour un article d'une expédition internationale : `expected_qty` (placé en KOM-BOX de l'expédition), `received_qty`, `proof_ref` obligatoire, `incident_id` en cas d'écart. Unicité `(shipment_id, order_item_id)` ; UPDATE/DELETE refusés par trigger. L'étape `relay_received` du parcours en découle ; elle n'est posée ni par l'admin ni par l'agent Hub.
<!-- /schema-pending -->

### Migration 366 — intention de schéma : réception locale sans expédition fictive

Mode : `intended_migration_schema` (pas encore vérifié dans le dump live). La migration 366 remplace **la fonction existante** `public.check_parcel_item_quantities()` (déclencheur `trg_check_parcel_item_qty`, migration 022) sans créer de table ou de colonne. Elle conserve les contraintes quantités de l'import. Exception stricte : `parcel_items.qty_received > qty_shipped` est autorisée seulement si la ligne `order_items.fulfillment_source='LOCAL_STOCK'` et si un scan `relais_received` de ce même colis/commande, avec acteur identifié, existe dans la transaction. Les colis locaux restent à `qty_shipped=0` ; aucun passage fictif par Hub/transitaire/douane. Rollback : remettre la définition exacte de `check_parcel_item_quantities()` de la migration 022 après arrêt du flux local.


### Migration 390 — retrait de la capacité `execution.order.mark_ordered`

Le writer `mark-ordered` a été retiré par L1 : la commande import payée génère une ligne de besoin et la PO reste un objet distinct.
La capability obsolète est supprimée de `capability_registry`, `membership_capabilities`, `assignment_capability_ceiling` et `ceiling_template_capabilities`. Les anciens audits conservent un snapshot `market_delegation_audit.retired_capability` (lecture historique uniquement, aucune autorité). La FK historique utilise `ON DELETE SET NULL` ; les grants actifs ne peuvent plus référencer cette capability.


<!-- schema-pending: order_item_refund_reservations (migration 365, now live) -->
### E7 — réservations de remboursement par article (migration 365 — intended_migration_schema)

Une réservation pour une quantité d'article réellement manquante au relais, reliée à une attestation immuable `international_shipment_relay_receipts.incident_id` et à une intention PSP déjà enregistrée, avec `operation_key` UUID stable et unique par commande. Les montants KMF/EUR dérivent de l'encaissement d'origine ; aucune nouvelle conversion. Un verrou de commande sérialise les décisions concurrentes et interdit de dépasser la quantité manquante ou le montant capturé. `status=reserved` **ne signifie pas remboursé** ; paiement, preuve PSP et journal `refunds` doivent suivre un circuit distinct avant `confirmed`. La colonne `order_items.qty_refunded` est créée par la même migration, avec contrainte `qty_refunded + qty_collected <= quantity` ; elle n'augmente qu'au même COMMIT que la preuve PSP confirmée et l'écriture du journal financier. Un reliquat manquant peut être remboursé lorsque d'autres quantités ont déjà été remises.
<!-- /schema-pending -->



### Migration 391 — correspondance physique code/SKU (appliquée Railway staging 2026-11-04)

`product_sku_physical_codes` est appliquée sur Railway staging (`schema_migrations`, 2026-11-04 13:09 UTC). Elle conserve le lien code physique → variante Komerce, éventuellement sous fournisseur. Les référentiels commerciaux SKU fournisseur déjà présents restent autoritaires, et une validation manuelle est nécessaire avant d'utiliser un code déclaré comme constat physique. Les commandes clientes restent affectées via les allocations Hub.

### Migration 392 — sac client mono-commande (appliquée Railway staging 2026-11-04)

`hub_physical_units.order_id` (UUID nullable, FK orders) ne s'applique qu'aux `HANDLING_UNIT` utilisés comme sacs clients. L'identifiant de commande est immuable après affectation ; le trigger de placement refuse une quantité réservée à une autre commande. Ce contrôle opère dans PostgreSQL, même si l'appelant contourne l'interface.

### Migration 393 — preuve de dépôt et plan figé du sac (appliquée Railway staging 2026-11-04)

`hub_physical_units.bag_plan` (JSONB nullable) décrit les couples `order_item_id` / `quantity` destinés à cette préparation, y compris partielle. Le plan est immuable après création.

`hub_physical_unit_placements` ajoute `evidence_method` (SCAN, MANUAL, COUNT_ON_MANIFEST), `evidence_code`, `evidence_ref` : toute insertion de quantité dans un sac client exige un code confirmé et conforme au SKU/fournisseur ou une preuve manuelle référencée. La preuve est immuable. Avant PACKED, PostgreSQL vérifie que le contenu actif correspond exactement au plan du sac. Les KOM-BOX restent soumises à leurs invariants existants ; le transport du sac fermé et son lien au relais constituent un jalon distinct à certifier.


### Migration 394 — sac client physiquement contenu dans une KOM-BOX (appliquée Railway staging 2026-11-04)

`hub_box_bags` matérialise le lien immuable entre `HANDLING_UNIT` sac client déjà PACKED, `MARKET_PARCEL` KOM-BOX, et `parcels` colis client. Le scan des références des deux contenants est exigé et vérifié, de même que la mono-commande, le marché, la destination et la correspondance des `parcel_items`.

`hub_box_effective_placements` est une projection SQL de tous les articles physiquement présents dans un carton : placements directs de la KOM-BOX ou placements encore actifs dans les sacs réellement liés. Les allocations ne sont jamais dupliquées ou déplacées fictivement. Les calculs `hub_item_physical_proof`, `hub_item_handed_over`, `sync_parcel_items_from_physical`, la composition de l'expédition et la réception relais utilisent cette projection.

Migrations 391–394 appliquées sur Railway staging le 2026-11-04 à 13:09 UTC (vérifié dans `public.schema_migrations`) ; ne pas les rejouer. Certification E2E staging (marché, réception relais, cas d'erreur) en cours.


<!-- schema-pending: order_comments.hub_stage_key (migration 398, intended_migration_schema; not yet live) -->


<!-- schema-pending: relay_return_compensations (migration 406) -->
### relay_return_compensations (migration 406 — intended_migration_schema)

`relay_return_compensations` is a new append-only table proposed by migration 406. It records one admin-motivated after-handover compensation decision per product-return dispute. Wallet credits commit with the decision. Migration 409 links a PSP decision to its durable `refund_intent_id` and `refund_amount_kmf`; settlement is read from the refund ledger. Migration 410 links a no-charge replacement via `replacement_order_id` and records `order_items.replacement_source_item_id` for the exact original item. The `sav_replacement` payment mode has no client capture.
<!-- /schema-pending -->

### purchase_line_received_quantity (migration 414)

`purchase_line_received_quantity(line_id)` est l'unique définition SQL de la quantité reçue d'une ligne d'achat : placements actifs hors unités `QUARANTINED`/`SUPERSEDED` et hors `outcome_type`. `v_purchase_line_progress.received_quantity` (branche ligne), la répartition de réception d'une PO regroupée et le refus de confirmation sous le reçu l'utilisent. La garde `purchase_lines_guard_groupable` refuse désormais toute ligne sans `product_sku_id`, cas manuel `central_hub` compris (code `purchase_line_variant_required`).


<!-- schema-pending: local_item_refund_reservations (migration 416, intended_migration_schema; not yet live) -->
### Réservations locales de remboursement F1/F2 (migration 416 — intended_migration_schema)

`local_item_refund_reservations` est une nouvelle table **non live**, proposée par la migration 416 (#4114 / PR #4117). Chaque ligne représente une obligation financière réservée et non un paiement : commande et article, preuve d'incident, marché, encaissement cash ou Mobile Money d'origine, montant KMF de base et montant en unités mineures de la devise payée, quantité, clé d'événement et auteur admin. Une réservation est immuable en état `reserved` : aucun statut `confirmed`, aucune écriture `refunds`, crédit wallet ni modification de `qty_refunded`. La garde PostgreSQL bloque la remise physique concurrente et l'ouverture d'un second circuit PSP ou legacy. Le décaissement réel nécessite une future procédure séparée : identité du payeur, caisse / opérateur, rapprochement indépendant et autorisations ; cette migration ne déclenche aucun remboursement. Activation de l'endpoint admin limitée au staging et au flag explicite `FABLE_LOCAL_REFUND_RESERVATIONS_ENABLED=1` ; ce flag n'est pas activé par la migration. À intégrer après migration 415 de la PR F3 #4116, puis PostgreSQL / Chromium / finance à certifier avant tout GO.
<!-- /schema-pending -->


<!-- schema-pending: local_cash_refund_authorizations (migration 417, intended_migration_schema; not yet live) -->
### F1 cash — autorisations contradictoires (migration 417 — intended_migration_schema)

`local_cash_refund_authorizations` (non live) porte la dette `local_item_refund_reservations` réservée, son marché, le détenteur d'espèces, le validateur admin distinct, et **deux références de preuves papier contrôlées hors ligne** : encaissement par le payeur original et contrôle d'identité indépendant. Le rôle `agent_relais` doit correspondre au marché. L'identité du payeur ne peut **jamais** être inférée depuis `orders.user_id` ou `cash_collections.collected_by`.

États : `approved` (aucun argent remis), `handoff_pending` (remise physique engagée, montant réservé dans le solde disponible du détenteur, rejeu automatique interdit), `settled` (preuve de quittance enregistrée). Les preuves et les acteurs sont immuables. Cette table n'est pas une preuve machine de la validité des pièces d'identité.
<!-- /schema-pending -->

<!-- schema-pending: local_cash_refund_payouts (migration 417, intended_migration_schema; not yet live) -->
### F1 cash — sortie de caisse prouvée et unique (migration 417 — intended_migration_schema)

`local_cash_refund_payouts` (non live) enregistre **une** remise physique avec preuve de quittance signée, signature du payeur et attestation témoin. Une sortie n'est possible qu'après approbation distincte et engagement de remise, sous verrou de détenteur `cash_custody_lock` et plafond de la vue autoritaire `cash_custody_movements`. Les transferts et pertes de caisse tiennent compte du montant réservé via `cash_custody_assert_nonnegative`. La réservation apparaît uniquement dans le solde disponible. Le nouveau mouvement `CUSTOMER_REFUND` retranche le montant KMF au détenteur, sans aucun crédit wallet. Le trigger SQL insère dans la même transaction la ligne `refunds.completed`, augmente `order_items.qty_refunded` et clôt l'autorisation. Tout refus de garde ou contradiction annule l'intégralité des écritures. La quittance **papier signée** est l'autorité immédiate ; le reçu numérique est réconciliable après COMMIT et ne peut jamais annuler un décaissement physique confirmé.
<!-- /schema-pending -->

### refunds.local_cash_refund_payout_id (migration 417 — intended_migration_schema)

Nouvelle colonne UUID nullable, FK restrictive et index UNIQUE sur `refunds.local_cash_refund_payout_id`, **non live** avant déploiement. Seuls les remboursements `cash_shortage:<reservation_id>` avec `refund_method='cash'`, montant exact et quittance de garde ont le droit d'utiliser cette colonne. Le trigger interdit un faux `completed`, toute modification ultérieure du remboursement local et tout chevauchement PSP/wallet. L'ancien schéma PSP reste intact.

Migration 417 est uniquement un schéma visé. Ne pas lancer en production ni activer `FABLE_LOCAL_CASH_REFUND_HANDOFF_ENABLED` avant revue d'identité, preuve PG16/HTTP/Chromium et décision opérateur. Le parcours F2 Mobile Money reste distinct et non implémenté faute de remboursement opérateur vérifiable.

<!-- schema-pending: local_mobile_refund_handoffs (migration 418, intended_migration_schema; not yet live) -->
### G8 F2 Mobile Money manuel (migration 418)

`local_mobile_refund_handoffs` porte une autorisation immuable liée à la capture réussie et à la dette native. Un opérateur distinct engage une seule fois son virement hors Komerce. Une fois engagé, le reversement reste en `transfer_pending` jusqu’au rapprochement humain, sans nouvelle autorisation d’envoi. Un admin distinct de l’opérateur rapproche les pièces et compare le montant, la devise et l’empreinte du payeur attesté. Une référence de virement normalisée est unique par opérateur Mobile Money.

Le lien `refunds.local_mobile_refund_handoff_id` est restrictif et unique. La clôture, l’augmentation de `qty_refunded` et `refunds.completed` sont atomiques. Le reçu numérique suit le COMMIT. Aucune pièce d’identité, aucun numéro de téléphone et aucune empreinte ne sont publiés dans le reçu. Le flux est borné au staging derrière des flags désactivés par défaut.
<!-- /schema-pending -->


<!-- schema-pending: order_delivery_waves (migration 426, intended_migration_schema; non live avant déploiement) -->
### Référence unique structurée et vagues de tri temporaires (migration 426 — intended_migration_schema)

La table `order_delivery_waves` n'est **pas encore confirmée live sur Railway**. Elle porte un groupe de distribution éphémère et invisible à l'utilisateur, indexé par la **fiche destinataire vérifiée** (`subject_recipient_id`), le marché et le relais, et jamais par une identité civile exposée. Un seul groupe ouvert existe par destinataire/marché/relais ; `client_code` est composé de trois caractères (lettre de tri équilibrée + deux caractères non ambigus), unique par marché/relais même après clôture. La fermeture d'admission est historisée par `closed_at` et `close_reason` ; les références déjà attribuées sont immuables.

`relais.short_code` (migration 426) : colonne texte nullable, deux lettres normalisées issues du nom **réel** du relais et suffixe numérique local sur deux chiffres (01 à 99), UNIQUE par marché. Attribuée et persistée en transaction à la première commande structurée ; le renommage du relais ne change pas les références commerciales émises. `orders.delivery_wave_id` (migration 426) : FK UUID nullable vers `order_delivery_waves(id)`, permettant à la commande commerciale de conserver la preuve du regroupement temporaire sans deuxième référence de commande.

**État du schéma et du code V1 (migration 426 ; conservé pour compatibilité historique).** La seule référence commerciale V1 suit `MARCHÉ-RELAIS-GROUPE+N°COMMANDE` : `CM-YA01-B7Q01` pour la première commande du groupe temporaire `B7Q` au relais `YA01` du marché `CM` ; la suivante devient `CM-YA01-B7Q02`. Les unités physiques reçues se distinguent par `-01`, `-02`, etc. sans altérer `orders.reference`. La lettre initiale est attribuée **par relais**, en rotation A→Z avec équilibrage selon les quantités d'articles attendues ; elle n'est pas tirée au hasard. Le groupe garde sa lettre tant que sa vague est ouverte. `order_delivery_waves.next_order_number` (1..100) assure la réservation atomique des numéros 01..99 ; `planned_units` contribue à l'équilibrage des lettres. À 99 commandes, une nouvelle vague est ouverte, sans renuméroter les références existantes. Le marché/relais cloisonne l'unicité des groupes, qui ne sont jamais recyclés dans ce périmètre.

**Cible normative V2 — amendement du 10/12/2026, non implémenté et non certifié :** voir [DOCTRINE_HUB_PHYSICAL_IDENTITY.md §12](doctrine/DOCTRINE_HUB_PHYSICAL_IDENTITY.md#12-hubrelais--doctrine-canonique-complémentaire-23112026-amendée-le-10122026). Une racine par commande, par exemple `KM-MO01-B7Q4X` ; suffixe `00` pour la commande, `01` à `99` pour les unités. Le numéro court `B7Q4X00` ou `B7Q4X01` est une projection exacte, contextualisée au marché et au relais. Les vagues restent internes. Les références K+6, V1 et G6 déjà émises restent immuables. La réservation atomique et le rattachement unitaire devront être implémentés par évolution additive/versionnée, sans réécriture de la migration 426. Ce paragraphe ne décrit pas de nouvelles colonnes existantes et ne constitue aucune activation de V2.

Ni le groupe ni la référence ne constituent une preuve de retrait : les secrets de remise restent séparés. Les COMBOX et manifestes physiques ont leurs propres identités, sans création de sac client numérique. Aucun appariement de destinataires entre acheteurs diaspora par nom ou téléphone seul.

**Activation** : code sous `KOMERCE_ORDER_WAVES_ENABLED=1`, accepté avec `KOMERCE_ENV=staging`, OFF par défaut. Pour la seule recette locale isolée, un second opt-in serveur `KOMERCE_LOCAL_ORDER_WAVES_ENABLED=1` est nécessaire, en `NODE_ENV=test` et `KOMERCE_ENV=test`, sans Railway, crons ni migrations/ensure de démarrage, avec front et PostgreSQL en boucle locale et base dédiée `komerce_*_test`. La transaction vérifie le nom, l'adresse et le port réellement atteints par PostgreSQL et l'inscription de l'acheteur dans `e2e_test_accounts` avant toute réservation ; la fermeture locale est également bornée aux acheteurs marqués. L'isolation réseau et l'empreinte PostgreSQL restent vérifiées par le lanceur. Aucun élargissement à la production, aucune modification rétroactive des références. Migration à appliquer, puis PostgreSQL, HTTP, Chromium et dashboards à certifier avant GO. Les références des commandes G6 dédiées restent sous leur contrôle de recette ; la persistance de schéma ne signifie pas mise en service commerciale.
<!-- /schema-pending -->


<!-- schema-pending: order_reference_v2_cursors, order_reference_units, order_reference_unit_labels (migration 472, intended_migration_schema; non live avant déploiement) -->
### Nomenclature de commande et d'unité V2 (migration 472 — intended_migration_schema)

Candidat technique #5741 ; non activé, non certifié. Doctrine propriétaire #5740. Migration additive sans backfill. Les commandes K+6, V1 et G6 conservent leurs valeurs.

| Table | Autorité / invariant |
|---|---|
| `order_reference_v2_cursors` | Owner Orders, curseur par marché/relais/lettre. Offset immuable et bijection historique sur 32⁴ positions ; incrément atomique d'une seule position, aucun reset/recyclage. Amendement du 11/12 : les nouvelles émissions filtrent exactement deux lettres et deux chiffres dans le suffixe de permutation restant (221 184 candidats nominaux par lettre), sans changer la lecture historique ni la structure SQL. |
| `order_reference_units` | Owner Orders, réservation immuable d'un ordinal global 1..99 par unité vendue, lié à `order_items.id` et à son ordinal local. Aucune réception physique présumée. |
| `order_reference_unit_labels` | Owner Orders, lien immuable unitaire vers une étiquette opaque ARTICLE réellement émise par le writer Hub ; FK et garde de l'allocation/commande/ligne/marché/relais. |
| `order_reference_unit_receipts` | Migration 473, Owner Orders, liaison immuable d'un ordinal à l'attestation relais import ou au scan local réel. Réception import : couverture exacte vérifiée en fin de transaction, réception partielle manuelle sans identité refusée. |
<!-- schema-pending: order_reference_unit_receipts (migration 473, intended_migration_schema; non live avant déploiement) -->
Migration 474 : `pickup_client_session_items.reference_ordinal` référence une unité reçue V2 ; index unique par commande/ordinal, `collection_scan_id` lié au scan canonique de remise, gardes de session consommée et de quantités. Anciens retraits inchangés (colonnes NULL).

Le format V2 est `KM-MO01-B7Q4X00` et `KM-MO01-B7Q4X01`, numéro court `B7Q4X00` ou `B7Q4X01` dérivé de la référence pleine sans deuxième identifiant généré. `orders.reference_v2_unit_count` est NULL pour les références historiques et fixe le total d'unités vendues (1..99) pour V2. La DB refuse les réaffectations de référence/portée, les réservations d'unités hors commande/quantité, les ordinaux doublés, les liaisons QR étrangères et une commande V2 sans couverture exacte ; le contrôle différé couvre aussi les ajouts tardifs de lignes. Le code interne des nouvelles vagues peut être lettre + ':' + jeton UUID hexadécimal (sans valeur commerciale) ; les codes V1 restent valides. Une vague déjà ouverte conserve sa lettre. Les QR et secrets de remise restent distincts.

Le nouveau flag `KOMERCE_ORDER_REFERENCE_V2_ENABLED=1` est OFF par défaut ; le gate V1 `KOMERCE_ORDER_WAVES_ENABLED` et son isolation locale/staging restent nécessaires. Aucune activation automatique, aucun déploiement/migration live ni preuve métier revendiqués. Les raccordements lecteurs et écrans doivent être achevés, puis validés avant activation M06.
<!-- /schema-pending -->

<!-- schema-pending: hub_scan_labels (migration 427, intended_migration_schema; non live avant déploiement) -->
### Identités d'étiquettes QR opaques Hub–Relais (migration 427 — intended_migration_schema)

La table `hub_scan_labels` est **prévue, non confirmée live sur Railway**. Elle stocke un QR opaque non prédictible (`KQ1_` suivi de 32 caractères hexadécimaux) et un alias de secours à huit caractères, tous deux uniques. Le ticket papier n'expose que KOMERCE, ARTICLE/COMBOX, le marché, le relais, le QR opaque et l'alias : **jamais le nom, le téléphone, le secret de retrait ni la référence commerciale**.

Chaque étiquette `ARTICLE` correspond à un couple unique (allocation d'achat, ordinal d'unité reçue physiquement), et chaque étiquette `COMBOX` à une unité physique `MARKET_PARCEL` unique ; les FKs vers allocation, unité physique, marché et relais sont restrictives. L'émission d'étiquettes d'articles dépend d'une preuve préalable de réception physique canonique, et l'impression/réimpression ne modifie aucune quantité. La résolution exige un acteur authentifié dans le périmètre marché/relais et ne vaut pas preuve d'une remise.
<!-- /schema-pending -->


<!-- schema-pending: hub_scan_label_box_scans (migration 427, intended_migration_schema; non live avant déploiement) -->
### Preuve de placement QR article dans une COMBOX (migration 427 — intended_migration_schema)

La table `hub_scan_label_box_scans` est **prévue, non confirmée live sur Railway**. Sa clé primaire `label_id` ne permet qu'une preuve de premier placement par identité article et interdit de réutiliser un même QR pour deux mouvements COMBOX. Elle conserve l'allocation physique, l'unité source, la COMBOX cible, l'acteur et l'horodatage. L'écriture est dans la transaction du writer de déplacement Hub (REPACK) ; un QR n'est qu'une preuve d'identité, jamais un droit de mutation autonome. Le moteur maintient les gardes de quantité, d'autorisation et de destination. Les événements de custody existants restent l'autorité de traçabilité.
<!-- /schema-pending -->


<!-- schema-pending: hub_box_custody_scans (migration 428, intended_migration_schema; non live avant déploiement) -->
### Preuves de scans de garde des COMBOX (migration 428 — intended_migration_schema)

La table `hub_box_custody_scans` est **prévue, non confirmée live sur Railway**. Elle associe chaque COMBOX d'un manifeste d'expédition et son étiquette QR opaque à trois attestations physiques **distinctes et append-only** : `HUB_HANDOVER` (remise Hub), `CARRIER_ACCEPTED` (réception transitaire) et `CARRIER_LOADED` (second scan de chargement par le transitaire). La contrainte UNIQUE `(shipment_id, box_unit_id, event_type)` refuse une double confirmation. Acteur, justificatif et horodatage sont conservés ; le QR ne contient aucune donnée personnelle.

Ces événements n'avancent **jamais** un statut d'expédition au simple scan : la transition reste un acte explicite. Pour un dossier Hub nouvellement préparé, le serveur exige la couverture **de toutes les COMBOX du manifeste** avant les transitions `handed_over`, `forwarder_received` et `in_transit` ; le départ maritime exige aussi la référence conteneur et l'attestation de fermeture. Le parcours historique reste sujet à sa migration de données et à ses propres vérifications de compatibilité. UI, PostgreSQL, vraie recette Chromium et preuve matériel requises avant GO.
<!-- /schema-pending -->


### Hub — réception qualité et retour fournisseur V3 (migration 450 — schéma visé, non appliqué)

Les constats de réception et les attestations de retour sont append-only. Le lot conforme seul emprunte le writer physique canonique ; les refusés sont journalisés séparément et ne créent ni allocation client ni droit à compensation. La remise physique au fournisseur est un fait distinct, éventuellement partiel, plafonné par la quantité refusée. Le reliquat physique au constat ne vaut pas clôture de l'obligation fournisseur.


Déploiement prévu : migration additive avant activation du routeur V3 ; vérifier numéro disponible et graphe architecture avant fusion. Repli : désactiver le nouveau parcours sans effacer le journal ni les faits physiques déjà attestés. Aucun déploiement ou schéma live vérifié à ce stade.






La migration 454 (schéma visé, non live vérifié) étend la clé primaire de `local_stock_economic_lot_lines` à `(order_item_id, receipt_id)` pour permettre plusieurs lots par vente. Les sommes de quantités par lot et par vente sont plafonnées dans la transaction du writer.

<!-- schema-pending: markets.business_timezone (migration 455, intended_migration_schema; not yet live) -->
### Fuseau horaire métier du marché (migration 455 — intended_migration_schema)

`markets.business_timezone` (TEXT, nullable) conserve le fuseau IANA explicitement choisi lors de l'initialisation du marché. Le writer canonique `services/market-lifecycle-service.js` valide le fuseau ; aucun droit ni prix n'en découle. Le backfill reprend seulement les décisions existantes KM, CM, CG et DJ. NULL signale une décision encore absente, pas un choix UTC implicite. La première ouverture d'un marché préparé est bloquée si la valeur manque. `services/market-business-day.js` demeure l'autorité de calcul des jours civils pour Commerce, Finance et les dossiers ; le contexte groupe reste UTC. Migration additive, aucune réécriture des commandes, dates ou droits historiques. État live non attesté avant déploiement et recette staging.

### B4 — débit fournisseur en devise native (migration 456 — intended_migration_schema)

La migration 456 étend `supplier_payment_settlements` sans réécriture des faits historiques. Schéma visé, non confirmé live sur Railway : `supplier_payment_settlements.debit_amount` (montant positif du débit constaté), `supplier_payment_settlements.debit_currency` (devise effective du compte), `supplier_payment_settlements.fee_amount` (frais non négatifs, nuls hors payment), `supplier_payment_settlements.fee_currency` (devise des frais), `supplier_payment_settlements.debit_at` (date du débit), `supplier_payment_settlements.debit_fx_snapshot` (objet de conversion historique). La contrainte `chk_sps_native_debit_complete` impose soit six champs NULL (historique), soit six champs renseignés et conformes. `amount_kmf` demeure le fait KMF historique pour les anciennes lignes et une projection FX historique pour les nouveaux débits natifs, jamais un second débit bancaire. La migration n'active aucun paiement ; preuve du schéma live après déploiement.

### On Demand V1 — migration 457 (intended_migration_schema)

Ces objets sont prévus, non confirmés live sur Railway. Les dossiers sont bornés au client et au marché ; les messages distinguent canal client et interne. Les photos privées sont limitées en taille, contrôlées par dossier et purgées après clôture. Les contraintes de `client_notifications` permettent les réponses On Demand sans modifier le circuit commande. Aucun paiement, commande ou rail express activé.

<!-- schema-pending: purchase_order_stage_notes (migration 458, intended_migration_schema; non live avant déploiement) -->
### Notes internes par étape de PO (migration 458)

Notes facultatives horodatées, auteur authentifié, rattachées à la PO regroupée et à une étape métier. Insertion seule, aucune transition ni preuve physique ou financière. FK PO avec suppression en cascade lors de la purge autorisée du parent, FK auteur restrictive, corps de 3 à 1 500 caractères. Lecture et publication réservées aux rôles centraux Hub autorisés ; schéma non confirmé live.
<!-- /schema-pending -->
## V35 #5239 : schémas visés (non vérifiés live)

<!-- schema-pending: pickup_client_sessions, pickup_client_session_items (migration 460, session de retrait client x relais, hashes seulement, mode intended_migration_schema) -->

Migration 459 (`intended_migration_schema`) : `hub_physical_units.gross_weight_kg` numeric(9,3) nullable, strictement positif, posé à la fermeture de la KOMBOX ; `hub_scan_labels.relais_id` devient nullable pour les étiquettes COMBOX (lié une seule fois au premier remplissage). Migration 461 : `order_delivery_waves.close_reason` accepte `ALL_HANDED_OFF`.

Migration 462 (`intended_migration_schema`) : `international_shipment_relay_receipts.box_unit_id` uuid nullable (FK `hub_physical_units`) rend l'attestation de réception relais additive par (expédition, article, KOMBOX), pour qu'une même ligne répartie sur deux KOMBOX arrivant à des moments différents se reçoive box par box. Unicité `(shipment_id, order_item_id, COALESCE(box_unit_id, nil))` ; `NULL` = attestation d'article historique couvrant toutes les KOMBOX ; une attestation d'article et une attestation par KOMBOX ne coexistent jamais pour le même article (trigger de portée) ; `box_unit_id` ne change plus une fois posé. Les lecteurs somment par article.

Migration 463 (`intended_migration_schema`) : `hub_scan_label_box_scans` devient append-only. `id` uuid (nouvelle clé primaire), `removed_at` timestamptz nullable et `removed_by` uuid nullable (FK `users`) tracent le retrait canonique d'un article d'une KOMBOX ouverte (V42 C9) : la ligne est conservée et la preuve n'est plus active. Un index unique partiel `(label_id) WHERE removed_at IS NULL` garde la règle « une étiquette = un seul placement actif » tout en permettant de replacer l'article après un retrait tracé. Les lignes existantes restent actives ; aucun comportement ne change avant l'usage du retrait.

<!-- schema-pending: finance_operation_closures (migration 466, intended_migration_schema; non live avant déploiement) -->
### Clôture durable des opérations Finance V43 (migration 466)

`finance_operation_closures` conserve la clé terminale d’une opération, sans mutation monétaire : clé primaire `(namespace, operation_key)`, acteur `actor_id` (FK `users`), marché `market_id` (FK `markets`), affectation `assignment_id` (FK `market_operating_assignments`), action, requête JSON objet, `closed_at` et `outcome` (`CLOSED` ou `RECORDED`, ce dernier réservé aux factures Hub). Les contraintes bornent les combinaisons namespace/action, les clés et leur périmètre ; les FK sont restrictives. Le trigger `guard_finance_operation_closure` interdit UPDATE et DELETE. Schéma additif visé, non attesté live ; vérifier après déploiement. Aucun nouveau mouvement financier créé par cette migration.
<!-- /schema-pending -->

<!-- schema-pending: purchasing_retry_state (migration 468, intended_migration_schema; non live avant déploiement) -->
### Relances d'achat bornées (migration 468)

`purchasing_retry_state` porte, par article de commande (`order_item_id`, clé primaire, FK `order_items` ON DELETE CASCADE), l'état de relance d'un achat en échec : `first_failed_at`, `attempts`, `next_retry_at`, `last_outcome` (`retry` / `definitive`), `last_error_class`, `deadline_at` (min(premier échec + 72 h, départ prévu − délai fournisseur − marge Hub)), `stopped_at`, `fallback_alerted_at` et `blocked_alerted_at` (alertes émises une seule fois). Ligne supprimée dès que l'article est couvert. Aucune donnée métier modifiée.

Colonnes ajoutées (intended_migration_schema, nullables) : `international_shipments.planned_departure_at` (départ prévu saisi par Direction Hub/admin au stade `hub_ready`, audité par l'événement `planned_departure_set`) et `suppliers.hub_transit_hours` (délai fournisseur→Hub propre au fournisseur ; défaut dans `business_rules` PURCHASING_SUPPLIER_TO_HUB_DEFAULT_HOURS, marge Hub PURCHASING_HUB_MARGIN_HOURS). La migration étend aussi les contraintes `international_shipment_events` avec l'événement `planned_departure_set` (sans preuve exigée).
<!-- /schema-pending -->

<!-- schema-pending: provider_health_hourly, provider_health_state (migration 470, intended_migration_schema; non live avant déploiement) -->
### Santé des prestataires externes (migration 470)

`provider_health_hourly` : compteurs agrégés par heure, clé `(provider, operation, hour)`, colonnes `success_count`, `retry_count`, `definitive_count`, `refused_count` (refus métier 4xx, hors santé), `latency_ms_sum`, `call_count`. Jamais de corps, d'en-tête, d'URL ni de donnée personnelle ; `provider` et `operation` sont des noms courts `[a-z0-9_]`. `provider_health_state` : une ligne par prestataire, `status` (`green` / `orange` / `red`), `since` (change uniquement au changement d'état), `last_success_at`, `last_error_kind`, `recent` (derniers appels, horodatage et code d'issue seulement) et `red_alerted_at` (alerte unique par épisode rouge). Seuils dans `business_rules` (`PROVIDER_HEALTH_*`). Aucune FK, aucune donnée métier modifiée.
<!-- /schema-pending -->


### Continuité des offres fournisseurs (migration 469, schéma visé non attesté live)


Migration additive : appliquer avant activation des lecteurs/écrivains de continuité. Vérifier les objets sur le dump live avant promotion ; aucune donnée historique requalifiée par la migration. Pour un rollback applicatif, conserver ces preuves et tables, sans DROP automatique.


### Restitution explicite du stock local (migration 477)

`local_stock_allocations.restored_at` (timestamptz nullable) trace la restitution d'une allocation déjà consommée lors d'une annulation commerciale antérieure à la preuve physique. Pas de backfill : `consumed_at` reste la preuve historique. La contrainte impose `consumed_at IS NOT NULL`, `released_at IS NULL` et un horodatage de restitution au moins égal à celui de consommation.

<!-- schema-pending: hub_task_leases, hub_task_lease_events (migrations 499, 501–503, intended_migration_schema ; présence live à vérifier) -->
### Réservations de tâches opérationnelles (499, 501–503)

`hub_task_leases` coordonne les dossiers par `(market_id, task_kind, resource_key)`, identité de l'acteur et de la session, `acquired_at` et `expires_at`. Clé UNIQUE NULLS NOT DISTINCT à partir de 503 ; marché nul uniquement pour les ressources globales `finance_payment` et `sourcing_supplier`. Les autres tâches (achat, réception, étiquettes, packing, expédition, réception/cash/SAV relais) exigent un marché. FKs vers marchés et utilisateurs, index d'expiration. Une réservation n'est ni autorité métier ni preuve physique.

`hub_task_lease_events` journalise `claim`, `release`, `takeover` avec ressource, acteur, précédent acteur éventuel et horodatage ; même règle de périmètre global à partir de 503. Aucun mouvement métier ajouté par ces migrations.
<!-- /schema-pending -->

### Attestations de politique économique (migration 506)

`pricing_market_decision_policy_events.eco_attestations` (jsonb nullable, objet si non nul) contient les validations versionnées du diagnostic ECO.03–ECO.07. Les événements historiques restent nuls et ne sont pas réécrits.

<!-- schema-pending: market_eco_step_validations (migration 507, intended_migration_schema ; présence live à vérifier) -->
### Validations préparatoires ECO (migration 507)

`market_eco_step_validations` : identifiant UUID, marché, étape (`charges`, `coefficient`, `floor`, `margin`, `simulation`), justification, référence probante, observations serveur JSON, auteur et date. FKs marchés/utilisateurs RESTRICT, index par marché/étape/date, déclencheur interdisant UPDATE et DELETE. Journal append-only distinct de l'approbation ECO.08.
<!-- /schema-pending -->

<!-- schema-pending: hub_station_settings, hub_sort_lanes, hub_station_parcels, hub_scan_stations, hub_piece_results, hub_unit_supplier_aliases, hub_piece_reassignments, hub_station_scans (migration 511, intended_migration_schema ; présence live à vérifier) -->
### Hub Scan First (migration 511)

Additif, #5427 D1–D7. Allocations, placements, custody et réceptions restent les seules vérités de quantité.

- `hub_scan_labels` : + `purchase_line_id` (identité réservée à la PO), `activated_at` (NULL = réservée, pièce pas encore reçue conforme ; les étiquettes antérieures sont actives), `retired_at` et `retired_reason` (jamais réutilisable), `replaces_label_id`. `allocation_id` peut passer une seule fois de NULL à une valeur.
- `hub_physical_units.full_at` timestamptz nullable : KOMBOX constatée pleine au scan ; l'état canonique ne change pas.
- `hub_station_settings` : ligne unique, dépôt direct, voies, imprimante.
- `hub_sort_lanes` : voie scannable avec marché, relais et rail de transport.
- `hub_station_parcels` : unité physique du colis ouvert au poste et sa PO ; ouverture, clôture, réouverture.
- `hub_scan_stations` : poste, colis ouvert, pièce présentée (`pending`), confirmations en cours (`mode`). Migration 512 : `activity` (`SORT` tri, `PACK` fermeture, `SHIP` départ), portée par le poste et non par l'agent ; `pending` est NULL quand rien n'est en main.
- `hub_piece_results` : un résultat par pièce (`CONFORMING`, `DEFECT`, `DISPUTE`, `UNKNOWN`, `EXCESS`, `DUPLICATE`), append-only par déclencheur ; annulation, photo et décision s'ajoutent. Index unique partiel : une identité comptée une seule fois.
- `hub_unit_supplier_aliases` : numéro de pièce fournisseur → une identité, dans une PO.
- `hub_piece_reassignments` : changement de client décidé, motif et conséquences figées.
- `hub_station_scans` : journal, clé primaire = clé de requête (rejeu sans second effet).
- `order_reference_unit_labels` : `label_id` ne peut changer que si l'ancienne étiquette est retirée.
<!-- /schema-pending -->

<!-- schema-pending: catalog_media.video_url, catalog_media.video_state, catalog_media.video_reviewed_by, catalog_media.video_reviewed_at (migration 513) -->
### Vidéo fournisseur (`catalog_media`, migration 513)

- `catalog_media.video_url` : adresse directe de la vidéo fournie avec le produit ; `url` garde l'image de couverture et la ligne reste inactive comme image. Une vidéo au plus par produit.
- `catalog_media.video_state` : `PENDING`, `APPROVED` ou `REJECTED`. Seule une vidéo `APPROVED` est rendue publique ; aucune valeur ne retient le produit.
- `catalog_media.video_reviewed_by` : auteur de la décision humaine, vide tant que la vidéo est à valider.
- `catalog_media.video_reviewed_at` : date de cette décision ; une adresse qui change remet la vidéo à `PENDING`.
<!-- /schema-pending -->

<!-- schema-pending: product_content_profile.demonstration_url, product_content_profile.demonstration_confirmed_by, product_content_profile.demonstration_confirmed_at (migration 514) -->
### Lien de démonstration (`product_content_profile`, migration 514)

- `product_content_profile.demonstration_url` : adresse https externe choisie à la main ; montrée au client seulement sans vidéo fournisseur validée.
- `product_content_profile.demonstration_confirmed_by` : personne qui a ouvert et confirmé ce lien.
- `product_content_profile.demonstration_confirmed_at` : date de cette confirmation.
<!-- /schema-pending -->

<!-- schema-pending: local_stock_variants, local_stock_allocations.sku_id (migration 515) ; supplier_market_scopes, supplier_local_offers, suppliers.owner_market_id (migration 516) -->
### `local_stock_variants`

Migration 515. Répartition du stock local par SKU (`local_stock_id`, `sku_id`, `qty_physical`) ; `local_stock` reste le total du produit. Un produit à plusieurs variantes ne réserve que des pièces reçues dans la variante commandée. `local_stock_allocations.sku_id` : variante réservée.

### `supplier_market_scopes`

Migration 516. Marchés (`supplier_id`, `market_id`) où un fournisseur central manuel peut aussi vendre en circuit local.

### `supplier_local_offers`

Migration 516. Offre d'achat locale : un fournisseur, une variante, un marché, avec prix, devise, quantité, preuve et approbation. Distincte de `product_suppliers`, qui porte l'achat via le Hub.

`suppliers.owner_market_id` (migration 516) : marché du responsable qui gère ce fournisseur local, avec `owner_scope = 'market'`.
<!-- /schema-pending -->

<!-- schema-pending: catalog_glossary.kind, catalog_glossary.icon, catalog_glossary.is_generic (migration 517) -->

Colonnes ajoutées au glossaire Catalogue (migration 517, intended_migration_schema ; présence live à vérifier) :

- `catalog_glossary.kind` : `TERM` terminologie historique, `OBJECT` nom court pour le client, `FACT` phrase courte avec dessin. Traduction commerciale, jamais une preuve de classement douanier.
- `catalog_glossary.icon` : clé du dessin (`config/catalog-fact-icons.js`), obligatoire pour `FACT`.
- `catalog_glossary.is_generic` : nom utilisé seulement si aucune expression plus précise ne correspond.

<!-- /schema-pending -->

### Migration 518 - Previsions budgetaires (intended_migration_schema)

- `economic_cost_budget_revisions.forecast` : JSONB nullable, hypotheses de prevision et montant natif dans la devise du budget. Aucun cout reel modifie.

### Migration 519 - Cycle de vie des references economiques (intended_migration_schema)

- `economic_cost_centers.archived_at` : archivage du centre inactif.
- `economic_cost_centers.successor_center_id` : centre successeur du meme perimetre marche.
- `economic_cost_posts.archived_at` : archivage sans suppression historique.

<!-- schema-pending: catalog_sheet_revisions (migration 520) -->
### Revisions privees des fiches catalogue (intended_migration_schema)

`catalog_sheet_revisions` conserve les propositions de revision, leur version, snapshot initial, contenu propose, auteur et dates. Aucun changement implicite de publication ou de stock.

<!-- /schema-pending -->

<!-- schema-pending: catalog_sheet_revision_media (migration 521) -->
### Medias prives des revisions catalogue (intended_migration_schema)

`catalog_sheet_revision_media` conserve les images privees des revisions, leur empreinte SHA-256 et leur auteur. Publication canonique uniquement lors de la requalification.

<!-- /schema-pending -->

<!-- schema-pending: product_sheet_drafts (migration 527) -->
### Fiches produit commencees (intended_migration_schema)

`product_sheet_drafts` garde une saisie incomplete hors du catalogue : contenu, version, auteur et sortie (`destination_market_id` NULL = Hub). Supprimee une fois la fiche creee.

<!-- /schema-pending -->

<!-- schema-pending: product_sheet_draft_files (migration 527) -->
### Fichiers des fiches commencees (intended_migration_schema)

`product_sheet_draft_files` garde photos et justificatifs en base, prives ; la video va au stockage media.

<!-- /schema-pending -->

<!-- schema-pending: product_kits (migration 529) -->
### Kits (intended_migration_schema)

`product_kits` garde le nom, la description, la version et l auteur d un assemblage de produits (`owner_market_id` NULL = Direction). Ni stock ni prix propre.

<!-- /schema-pending -->

<!-- schema-pending: product_kit_items (migration 529) -->
### Articles des kits (intended_migration_schema)

`product_kit_items` liste les produits du kit, leur quantite et s ils sont coches d avance.

<!-- /schema-pending -->

<!-- schema-pending: product_kit_markets (migration 529) -->
### Marches de vente des kits (intended_migration_schema)

`product_kit_markets` une ligne = kit en vente dans ce marche, avec son auteur.

<!-- /schema-pending -->

Migrations 518 a 521 : verification PostgreSQL en CI puis staging. Appliquer avant activation du code dependant. Rollback applicatif sans suppression automatique des donnees.

<!-- schema-pending: markets.legal_seller, invoices.seller_snapshot (migration 522, intended_migration_schema; not yet live) -->
### Vendeur légal par marché (intended_migration_schema)

`markets.legal_seller` (JSONB, nullable) porte l'identité légale du vendeur du marché : `name`, `legal_form`, `registration_number`, `tax_number`, `address`, `phone`, `email`. NULL = non décidé ; aucune valeur n'est inventée.

`invoices.seller_snapshot` (JSONB, nullable) fige à l'émission ce vendeur et le nom du marché. NULL pour les factures antérieures : aucun rattrapage, une facture émise reste immuable.

<!-- /schema-pending -->

<!-- schema-pending: order_items.market_unit_price, order_items.market_currency, invoices.payment_breakdown (migration 523, intended_migration_schema; not yet live) -->
### Montants de facture dans la monnaie du client (intended_migration_schema)

`order_items.market_unit_price` (NUMERIC(14,3), nullable) et `order_items.market_currency` (TEXT, nullable) gardent le prix unitaire effectif accepté à la commande, promotion incluse. `price_kmf` reste le grand livre.

`invoices.payment_breakdown` (JSONB, nullable) fige chaque paiement réel : `method`, `amount`, `currency`, `minor_unit`. NULL pour l'existant : aucune conversion après coup.

<!-- /schema-pending -->

### « Seul » ou « En équipe » par marché (intended_migration_schema)




La règle « validateur distinct » de `local_cash_refund_authorizations`, `local_mobile_refund_handoffs`, `cash_custody_receipts` et `market_cash_destinations` passe des contraintes aux déclencheurs : inchangée en `TEAM`, levée en `SOLO`. Montants, devises, preuves et soldes restent contrôlés dans les deux cas.

| Objet | Rôle |
|---|---|
| `market_team_modes` | (ajout seul) garde chaque réglage : `market_id`, `mode` (`SOLO` ou `TEAM`), `set_by`, `set_at`. La dernière ligne d'un marché fait foi ; aucune ligne = `TEAM`. `market_solo(market_id)` est la seule lecture à utiliser avant d'exiger une deuxième personne. |
| `v_solo_operations` | lit dans les faits les gestes sensibles menés par une seule personne : remboursement en espèces ou Mobile Money, contrôle d'un dépôt, activation d'un compte de dépôt, remise d'une KomBox. |
| `solo_operation_reviews` | (ajout seul, clé `kind` + `ref_id`) note qui a relu une opération et quand. Une relecture n'efface ni ne valide l'opération. |

<!-- schema-pending: order_incidents.handler, order_incidents.taken_by, order_incidents.taken_at, order_incidents.due_at, order_incidents.last_contact_at, order_incidents.contact_count (migration 534, intended_migration_schema; not yet live) -->
Signalements sur commande (`order_incidents`) : `handler` (market, hub, relay), `taken_by`/`taken_at`, `due_at` (24 h si urgent, 72 h sinon, NULL pour un client pas encore venu),
`last_contact_at`/`contact_count` (relances du client). Un seul suivi « client pas encore venu » ouvert par commande. Écrivain unique : `services/order-report-service.js`.
<!-- /schema-pending -->

<!-- schema-pending: notification_log.receipt_status, notification_log.receipt_at (migration 535, intended_migration_schema; not yet live) -->
Accusés de réception WhatsApp (`notification_log`) : `receipt_status` (delivered, read, failed) et `receipt_at`, écrits par `services/notifications/receipts.js` à l'appel du webhook AuthKey.
`status` reste le résultat de l'envoi. Un mot inconnu du prestataire est gardé dans `detail.receipt_raw`, sans valoir preuve.
<!-- /schema-pending -->

<!-- schema-pending: creator_supplier_qualifications (migration 538) -->
### Visa des fournisseurs de créateurs (intended_migration_schema)

`creator_supplier_qualifications` : un créateur, un fournisseur, un marché, un premier produit ; PENDING, ACTIVE, REVOKED, historique conservé.

<!-- schema-pending: creator_profiles (migration 536) -->
### Profils Créateur (intended_migration_schema)

`creator_profiles` rattache un compte existant à un seul marché (attribué par, le, révocation). Aucune autorité ni rémunération.

<!-- schema-pending: product_destination_eligibility (migration 537) -->
| Objet | Rôle |
|---|---|
| `product_destination_eligibility` | « Livraison France » : autorisation d'un produit par destination (`FR`), variantes exclues, auteur et date. Aucune ligne = non autorisé. Ni prix ni vente. |
<!-- /schema-pending -->
