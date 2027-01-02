/**
 * @komerce-arch
 * @role          staging-reset-classification
 * @domain        infrastructure
 * @layer         script
 * @criticality   critical
 * @inputs        docs/db/railway-live-schema.sql, migrations/*.sql, governance/golden-staging-clean-policy.json
 * @outputs       classification de chaque table du schema (purge_root | purge_via_fk | foundation | fixture_scoped), regles fixtures
 * @depends       governance/golden-staging-clean-policy.json
 * @used-by       scripts/controlled-business-purge.js, scripts/recette/staging-reset.js, scripts/recette/staging-reset-fixtures.js, scripts/recette/staging-verify-empty.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      single_source_of_truth_staging_reset_classification_exhaustive_fail_closed
 * @impact-areas  database, staging, recette
 * @version       2026-11
 */
'use strict';

/**
 * Source unique de verite du reset Staging : CHAQUE table du schema est classee.
 *  - purge_root     : fait metier/test, racine de TRUNCATE (ou DELETE si mode:'delete').
 *  - purge_via_fk   : vidée par la fermeture FK calculee par PostgreSQL depuis les racines.
 *  - foundation     : referentiel / configuration / securite / audit de configuration : JAMAIS modifiee.
 *  - fixture_scoped : table dont certaines lignes sont des comptes/structures de test (retrait cible, voir fixtures).
 * Une table non classee fait echouer tests/unit/staging-reset-classification.test.js (garde anti-derive) et
 * bloque le plan de purge a l'execution (fail-closed). `uncertain: true` = classement conservateur a arbitrer.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

const R = (name, why, extra) => [name, 'purge_root', why, extra || {}];
const V = (name, why) => [name, 'purge_via_fk', why, {}];
const F = (name, why, uncertain) => [name, 'foundation', why, uncertain ? { uncertain: true } : {}];
const S = (name, why) => [name, 'fixture_scoped', why, {}];

const ENTRIES = [
  // ── purge_root : racines metier (reprises de l'ancien ROOT_CANDIDATES) ──
  R('orders', 'commandes'), R('purchase_orders', 'achats fournisseur'),
  R('provider_health_hourly', 'compteurs horaires de telemetrie prestataires (trafic de recette), sans FK'), R('provider_health_state', 'etat de sante prestataires derive du trafic de recette, sans FK'),
  R('client_requests', 'dossiers On Demand de recette, activité client indépendante des commandes'),
  V('client_request_consultations', 'consultations fournisseur des dossiers On Demand, enfants FK de client_requests'),
  V('client_request_proposals', 'propositions envoyées au client, enfants FK de client_requests'),
  V('conversation_messages', 'messages des dossiers On Demand de recette, enfants FK de client_requests'),
  V('conversation_attachments', 'photos privées de recette, enfants FK de conversation_messages'), 
  
  R('refunds', 'remboursements'), R('invoices', 'factures'), R('transaction_documents', 'documents de transaction'),
  R('notification_log', 'journal notifications'), R('sms_log', 'journal SMS'),
  R('parcels', 'colis'), R('scan_events', 'scans'),
  R('customs_history', 'historique douane'), R('inventory_items', 'stock'), R('incidents', 'incidents'),
  R('outbox_events', 'outbox'), R('physical_outcome_receipts', 'recus physiques'),
  R('supplier_execution_orders', 'execution fournisseur'), R('supplier_execution_order_lines', 'execution fournisseur'),
  R('supplier_execution_payments', 'execution fournisseur'), R('supplier_execution_events', 'execution fournisseur'),
  R('supplier_execution_group_members', 'execution fournisseur'), R('supplier_execution_fulfillments', 'execution fournisseur'),
  R('supplier_execution_payment_proofs', 'execution fournisseur'),
  R('hub_physical_units', 'unites Hub'), R('hub_physical_unit_placements', 'unites Hub'), R('hub_custody_events', 'garde Hub'),
  R('hub_purchase_allocations', 'allocations Hub'),
  R('cash_collections', 'cash'), R('cash_deposits', 'cash'), R('cash_deposit_allocations', 'cash'),
  R('cash_custody_receipts', 'cash'), R('solo_operation_reviews', 'relectures des gestes menés seul'), R('cash_custody_losses', 'cash'), 
  R('market_settlements', 'reglements marche'), R('market_settlement_events', 'reglements marche'),
  R('signals', 'signaux de decision'), R('baskets', 'paniers'), R('recipients', 'destinataires'), R('cart_shares', 'partages panier'),
  R('shared_carts', 'paniers partages'), R('shared_cart_items', 'paniers partages'), 
  
  R('supplier_catalog_imports', 'imports catalogue'), R('supplier_catalog_sync_checkpoints', 'imports catalogue'),
  R('sourcing_candidates', 'sourcing'), R('sourcing_observations', 'sourcing'), R('sourcing_candidate_events', 'sourcing'),
  R('sourcing_canonical_entities', 'sourcing'),
  V('supplier_offer_continuity_approvals', 'preuves de qualification liées aux SKU et observations sourcing ; conservées en activity'),
  R('sourcing_canonical_entity_refs', 'sourcing'), R('product_skus', 'SKU catalogue : DELETE protege les liens LOC', { mode: 'delete' }), R('products', 'catalogue produits : DELETE protege les liens LOC', { mode: 'delete' }),
  R('catalog_product_quality_notes', 'observations SAV et qualité historisées, purgées avec les produits de recette'),
  V('catalog_sheet_revisions', 'historique et brouillons des fiches, enfants des produits de recette, conservés en activity'),
  V('catalog_sheet_revision_media', 'médias privés des révisions catalogue, conservés en activity'),
  R('product_sheet_drafts', 'fiches produit commencées, conservées en activity avec le catalogue'),
  R('creator_profiles', 'rattachement des créateurs à leur marché, conservé avec les comptes'),
  V('creator_supplier_qualifications', 'visa des fournisseurs de créateurs, lié aux produits et conservé en activity'),
  R('product_destination_eligibility', 'autorisations de livraison France, conservées en activity avec le catalogue'),
  R('product_kits', 'kits composés dans l’Atelier, conservés en activity avec le catalogue'),
  V('product_kit_items', 'articles des kits, conservés en activity avec leur kit'),
  V('product_kit_markets', 'marchés de vente des kits, conservés en activity avec leur kit'),
  V('product_sheet_draft_files', 'photos et justificatifs privés des fiches commencées, conservés en activity'),
  V('economic_sku_rail_selection_events', 'retraits versionnes des variantes de recette, purges avec leurs SKU hors mode activity'),
  R('catalog_product_sale_holds', 'gel qualité de produits de recette, purgé sans toucher les référentiels globaux'),
  R('relay_product_return_receipts', 'preuves de retour SAV des commandes de recette, purgeables avec les litiges de test'),
  R('relay_return_compensations', 'compensations SAV, purgées avec les dossiers de retour de recette'),
  // sourcing_captures : sourcing_sources.production_certified_capture_id y pointe ; TRUNCATE tronquerait le registre protege.
  R('sourcing_captures', 'captures sourcing : DELETE (FK retour sourcing_sources) et non TRUNCATE', { mode: 'delete' }),
  // ── purge_root : ajouts LOT 1 (constat Opus, ecrivains verifies) ──
  R('shipments', 'expeditions'), R('shipment_batches', 'lots d expedition'),
  R('international_shipments', 'expeditions internationales'), R('international_shipment_charges', 'frais d expedition internationale'),
  R('international_shipment_events', 'evenements expedition internationale'), R('international_n1_reconciliations', 'reconciliation N1 (fait calcule)'),
  R('customs_shipments', 'dossiers douane'), R('customs_shipment_fees', 'frais douane'), R('customs_shipment_holds', 'retenues en douane (G6-E)'),
  R('pickup_collect_failures', 'compteur anti-bruteforce retrait par agent (exploitation, sans FK)'),   R('customs_shipment_financial_audit', 'audit financier douane (fait metier)'), R('customs_shipment_parcel_events', 'evenements colis douane'),
  R('cash_reconciliation', 'rapprochement cash agent'), R('order_cost_entry_events', 'evenements de cout commande'),
  R('wallets', 'portefeuilles clients (reset d environnement, pas une transaction metier)'),
  R('wallet_transactions', 'ledger wallet'), R('wallet_credit_lots', 'lots de credit wallet'), R('wallet_consumptions', 'consommations wallet'),
  R('stripe_events_processed', 'idempotence webhooks Stripe'), R('paypal_events_processed', 'idempotence webhooks PayPal'),
  R('alerts', 'alertes radar derivees de donnees metier'), R('client_notifications', 'notifications client'),
  R('otp_codes', 'codes OTP ephemeres'), R('pickup_verify_attempts', 'tentatives de verification retrait'), R('pickup_client_sessions', 'sessions de retrait V35 : FK vers users et relais (non purges), aucun parent purge ne les atteint ; les items suivent par fermeture FK'),
  R('user_pickup_authorizations', 'autorisations de retrait par client'), R('webauthn_challenges', 'challenges ephemeres'),
  R('economic_snapshots', 'instantanes economiques calcules'), R('risk_provisions', 'provisions de risque (fait financier)'),
  R('financial_movements', 'journal financier'), R('financial_movement_documents', 'documents du journal financier'),
  R('market_cost_attributions', 'attribution de couts marche (fait metier)'), R('inquiries', 'demandes de contact discovery'),
  R('catalog_field_sync_state', 'etat de synchro par produit (orphelin apres purge produits)'),
  // Arbitrage utilisateur 2026-11-01 : sauvegardes ponctuelles de demo, suppression validee (vidage des lignes, pas de DROP).
  R('demo_kpr_backup_20261024', 'sauvegarde de demo du 2026-10-24 : vidage valide par l utilisateur'),
  R('demo_kpr_exposure_backup_20261024', 'sauvegarde de demo du 2026-10-24 : vidage valide par l utilisateur'),
  R('economic_risk_watermark_events', 'jalons de risque calcules sur commandes (FK RESTRICT users)', { uncertain: true }),

  // ── purge_via_fk : fermeture FK (verifiee contre PostgreSQL par le test d integration) ──
  V('hub_scan_stations', 'postes Hub : le colis ouvert suit les unites Hub purgees ; recrees par le responsable'),
  V('hub_station_parcels', 'colis ouverts au poste, enfants FK des unites Hub et des PO purgees'),
  V('hub_piece_results', 'resultats de controle par piece, enfants FK des PO et etiquettes purgees'),
  V('hub_piece_reassignments', 'reaffectations de recette, enfants FK des commandes purgees'),
  V('hub_unit_supplier_aliases', 'alias unitaires, enfants FK des PO et etiquettes purgees'),
  V('hub_station_scans', 'journal des scans, enfant FK des postes et resultats purges'),
  V('hub_supplier_receipt_checks', 'constats qualité des PO de recette, enfants FK des achats purgeables'),
  V('hub_supplier_receipt_check_lines', 'lignes des constats qualité, enfants FK des constats purgeables'),
  V('hub_supplier_return_attestations', 'preuves de retours fournisseur de recette, enfants FK des lignes de constat purgeables'),
  V('order_reference_units', 'ordinaux V2 des commandes de recette, enfants FK des commandes et lignes purgees'),
  V('order_reference_unit_labels', 'liaisons V2 des etiquettes physiques de recette, enfants FK des unites et etiquettes purgees'),
  V('order_reference_unit_receipts', 'preuves V2 de reception de recette, enfants FK des unites et receptions purgees'),
  V('hub_box_custody_scans', 'preuves de garde de recette, enfants FK des expeditions et unites Hub purgees'),
  ...`basket_items cash_confirmation_controls cash_custody_provenance_edges catalog_enrichment_runs catalog_field_overrides catalog_media
catalog_media_recovery_audit catalog_media_visual_fr_reviews catalog_publication_decision_audit catalog_stock_sync_state competitor_prices
customs_shipment_parcels disputes economic_risk_cost_events import_runtime_item_events import_runtime_runs
hub_box_bags hub_scan_labels hub_scan_label_box_scans international_shipment_hub_units international_shipment_relay_receipts local_stock local_stock_allocations local_stock_variants supplier_local_offers local_stock_economic_lots local_stock_economic_lot_lines loyalty_rewards
market_price_observation_events market_price_observations mobile_money_transactions order_checkout_idempotency order_delivery_waves order_comments order_incidents
order_item_cost_imputations order_item_real_cost_allocations order_items order_status_history parcel_events parcel_items
pickup_client_session_items pickup_code_generations pickup_print_tokens pickup_reveal_codes price_history pricing_maturity_disposition_events pricing_strategies pricing_strategy_history
product_attributes product_content_profile product_content_sections product_market_exposure product_market_price_draft_events
market_timed_promotions product_market_price_drafts product_sku_media product_sku_physical_codes product_suppliers product_variants purchase_lines purchasing_retry_state purchase_order_authorizations purchase_order_stage_notes manual_purchase_executions purchase_variance_decisions refund_execution_intents order_item_refund_reservations local_item_refund_reservations local_cash_refund_authorizations local_cash_refund_payouts local_mobile_refund_handoffs
scans shared_cart_events shared_cart_saved_access sourcing_candidate_observations sourcing_identity_constraints sourcing_match_proposals
sourcing_observation_evidence sourcing_resolution_bindings sourcing_resolution_decisions store_credits supplier_catalog_import_rejections
supplier_execution_groups supplier_payment_settlements unsold_items`.split(/\s+/).map((t) => V(t, 'enfant FK d une racine purgee')),

  // ── foundation : referentiels / configuration / securite (jamais modifiee) ──
  F('schema_migrations', 'historique de migrations'), F('markets', 'marches (KM/YT/CM/CG/DJ + marches crees)'),
  F('market_feature_switches', 'interrupteurs d’activation par marche, configuration conservee'),
  F('finance_config', 'singleton de configuration financiere'), F('currency_parities', 'parites EUR pivot'),
  F('fx_pegs', 'pegs FX officiels (append-only)'), F('fx_rate_observations', 'observations FX approuvees (reference)'),
  F('fx_public_reference_quotes', 'cotations publiques de reference FX'), F('exchange_rates', 'taux de change de reference'),
  F('capability_registry', 'registre de capacites'), F('ceiling_templates', 'plafonds delegation'),
  F('ceiling_template_capabilities', 'plafonds delegation'), F('assignment_capability_ceiling', 'plafonds par affectation'),
  F('market_operating_assignments', 'affectations operateur/marche (structure de delegation)'),
  F('market_delegation_audit', 'audit de delegation (configuration)', true),
  // Retention non arbitree : les nouvelles tables de coordination et leurs preuves restent protegees,
  // y compris en full. Un acteur encore reference bloque sa suppression, jamais une purge implicite.
  F('hub_task_leases', 'reservations de travail a duree limitee ; conservation jusqu a revue de retention', true),
  F('hub_task_lease_events', 'historique de reservation et reattribution ; conservation jusqu a revue de retention', true),
  F('hub_station_settings', 'reglages du responsable Hub ; configuration', true),
  S('hub_sort_lanes', 'voies de tri : celle d un relais de test part avec lui (FK CASCADE), les autres sont conservees'),
  F('market_eco_step_validations', 'preuves ECO append-only par marche ; conservation dans tous les modes'),
  F('market_cash_control_policies', 'politiques de controle cash'), F('market_team_modes', 'reglage seul ou en equipe'), F('market_cash_destinations', 'destinations cash'),
  F('market_central_collection_modes', 'modes de collecte centrale'), F('market_payment_providers', 'fournisseurs de paiement par marche'),
  F('market_payment_accounts', 'comptes de paiement par marche (configuration)', true),
  F('market_transport_sale_rates', 'tarifs de transport marche'),
  F('market_delivery_attestations', 'attestations de tarif de livraison transporteur (config tarifaire; Opus: purge)', true),
  F('business_rules', 'regles metier'), F('business_rules_history', 'historique des regles metier'),
  F('economic_variables', 'variables economiques'), F('charges', 'charges'), F('loyalty_tiers', 'paliers fidelite'),
  F('cost_components', 'composantes de cout (config pricing)'), F('cost_component_events', 'evenements config cout', true),
  F('cost_component_market_overrides', 'surcharges marche (config)'), F('cost_component_market_override_events', 'evenements config cout marche', true),
  F('cost_benchmarks', 'references de cout'), F('pricing_benchmarks', 'references pricing'), F('pricing_components', 'composantes de prix'),
  F('pricing_category_dims', 'dimensions pricing par categorie'), F('pricing_category_taxes', 'taxes pricing par categorie'),
  F('pricing_matrices_audit', 'audit matrices pricing'), F('pricing_market_decision_policy_events', 'politique de decision pricing', true),
  F('economic_structure_cost_events', 'structure de couts par periode (saisie admin)', true),
  F('economic_group_period_closures', 'historique append-only des clotures groupe'),
  F('hub_internal_invoices', 'factures internes Hub figees et preuve du reglement'),
  F('order_reference_v2_cursors', 'compteurs de racines commerciales V2 non recyclables : conserver dans tous les modes de reset, y compris si un relais fixture est encore reference (blocage FK explicite)'),
  F('finance_operation_closures', 'registre terminal append-only de reprise Finance; conserver les clés closes et enregistrées pour interdire les écritures tardives, notamment sur les factures Hub préservées'),
  F('economic_cost_centers', 'referentiel des centres de couts'),
  F('economic_cost_families', 'familles de postes du referentiel'),
  F('economic_cost_resources', 'ressources du referentiel'),
  F('economic_cost_posts', 'postes de couts et liens aux charges canoniques'),
  F('economic_cost_budget_revisions', 'historique budgetaire versionne protege; fixtures identifiees hors purge globale'),
  F('economic_cost_commitments', 'engagements economiques et preuves proteges'),
  F('economic_cost_commitment_movements', 'historique de consommation et liberation protege'),
  F('customs_categories', 'categories douane'), F('carriers', 'transporteurs'), F('suppliers', 'fournisseurs (achats)', true), F('supplier_market_scopes', 'marches locaux autorises des fournisseurs', true),
  F('boutique_categories', 'taxonomie boutique'), F('boutique_subcategories', 'taxonomie boutique'),
  F('catalog_exclusions', 'exclusions catalogue'), F('catalog_glossary', 'glossaire catalogue'),
  F('catalog_terminology_reference', 'terminologie de reference', true), F('catalog_taxonomy_audit', 'audit taxonomie'),
  F('supplier_commercial_category_mappings', 'mappings categories fournisseur'),
  F('fabrics', 'modules couture : tissus', true), F('garment_models', 'modules couture : modeles', true),
  F('sourcing_sources', 'registre des sources'), F('sourcing_source_provides', 'capacites des sources'),
  F('supplier_offer_continuity_policies', 'conditions de continuité négociées par fournisseur, configuration protégée'),
  F('sourcing_source_execution_modes', 'modes d execution des sources'), F('sourcing_commercial_principals', 'principaux commerciaux'),
  F('sourcing_source_principal_refs', 'references principaux'), F('sourcing_merge_policies', 'politiques de fusion'),
  F('sourcing_provider_control_events', 'controle fournisseur sourcing'), F('sourcing_source_requests', 'demandes de sources', true),
  F('supplier_oauth_connections', 'connexions OAuth fournisseurs'),
  F('providers', 'prestataires discovery locale (chantier staging en cours)', true),
  F('provider_credentials', 'identifiants prestataires'), F('services', 'services discovery (chantier en cours)', true),
  F('physical_offers', 'offres locales discovery (chantier en cours)', true),
  F('revoked_tokens', 'jetons revoques (securite : purger reactiverait des jetons)', true),

  // ── fixture_scoped : lignes retirees uniquement si rattachees a un compte/une structure de test ──
  S('users', 'comptes : fixtures retirees, admin/technique en allowlist'), S('relais', 'relais : fixtures retirees'),
  S('partners', 'partenaires : fixtures retirees'),
  S('assignment_memberships', 'adhesions des comptes (owner user_id)'), S('membership_capabilities', 'capacites d adhesion (enfant FK)'),
  S('operator_market_scopes', 'portees operateur (owner user_id)'), S('market_team_invitations', 'invitations equipe (owner invited_by/accepted_by)'),
  S('catalog_global_access_grants', 'acces globaux (owner user_id)'), S('dashboard_global_access_grants', 'acces globaux (owner user_id)'),
  S('pricing_global_access_grants', 'acces globaux (owner user_id)'), S('sourcing_global_access_grants', 'acces globaux (owner user_id)'),
  S('decision_signal_global_access_grants', 'acces globaux (owner user_id)'), S('webauthn_credentials', 'passkeys (owner user_id)'),
  S('credential_action_tokens', 'jetons activation/reset par utilisateur (retrait pour comptes test uniquement)'),
  S('hub_authorization_grants', 'droits d autorisation Hub (owner user_id) : conserves pour les comptes conserves'),
  S('e2e_test_accounts', 'marqueur des comptes de test E2E (owner user_id) : conserve avec les comptes conserves'),
];

const TABLES = new Map();
for (const [name, cls, why, extra] of ENTRIES) {
  if (TABLES.has(name)) throw new Error(`STAGING_RESET_CLASSIFICATION_DUPLICATE:${name}`);
  TABLES.set(name, Object.freeze({ name, class: cls, why, ...extra }));
}

/** Colonnes dont la reference a un compte/relais/partenaire de test designe la LIGNE comme fixture (les autres colonnes sont des acteurs). */
const FIXTURE_OWNER_COLUMNS = Object.freeze({
  assignment_memberships: ['user_id'],
  operator_market_scopes: ['user_id'],
  market_team_invitations: ['invited_by_user_id', 'accepted_by_user_id'],
  catalog_global_access_grants: ['user_id'],
  dashboard_global_access_grants: ['user_id'],
  pricing_global_access_grants: ['user_id'],
  sourcing_global_access_grants: ['user_id'],
  decision_signal_global_access_grants: ['user_id'],
  webauthn_credentials: ['user_id'],
  hub_authorization_grants: ['user_id'],
  hub_sort_lanes: ['relais_id'],
  e2e_test_accounts: ['user_id'],
  credential_action_tokens: ['user_id'],
});
/** Racines de ciblage : leurs lignes sont designees par les regles ci-dessous. */
const FIXTURE_ROOT_TABLES = Object.freeze(['users', 'relais', 'partners']);

// ── Portee ACTIVITY (arbitrage proprietaire 2026-11-19 « garder le catalogue et le sourcing ») ──
// KOMERCE_STAGING_RESET_MODE=activity : seule l'ACTIVITE est videe (commandes, paniers, achats, Hub, expeditions, douane, relais,
// colis, retraits, cash, paiements, remboursements, ecritures financieres, alertes, notifications, reservations, SAV, invendus).
// Catalogue, sourcing, prix et medias passent en « preserves » : ils restent classes purge_* pour les portees prudent/full
// (comportement inchange) mais sont retires des racines ET ajoutes aux tables PROTEGEES, donc couverts par la garde « fondation »
// (la fermeture FK du TRUNCATE ... CASCADE ne doit en toucher aucune, sinon PURGE_ABORTED_PROTECTED_CASCADE).
// Fixtures (comptes E2E) : retirees comme en prudent ; un compte de test qui a signe une ligne preservee est CONSERVE (rapporte).
// Arbitrages FK (verifies contre le schema PostgreSQL) : catalog_product_quality_notes (-> order_items) et
// pricing_maturity_disposition_events (-> orders) referencent l'activite : classes ACTIVITE (purgees), pas preservees.
// local_stock (quantites physiques locales) est preserve ; ses allocations (-> orders) sont purgees et qty_physical est remis en etat
// (voir staging-reset-stock.js).
const ACTIVITY_PRESERVED_GROUPS = Object.freeze({
  catalogue: `products product_skus product_variants product_attributes product_suppliers product_content_profile product_content_sections
    product_sku_physical_codes catalog_field_overrides catalog_field_sync_state catalog_enrichment_runs catalog_publication_decision_audit
    catalog_stock_sync_state catalog_product_sale_holds catalog_sheet_revisions product_sheet_drafts creator_profiles creator_supplier_qualifications product_destination_eligibility product_kits product_kit_items product_kit_markets local_stock local_stock_variants supplier_local_offers local_stock_economic_lots`,
  medias: 'catalog_sheet_revision_media product_sheet_draft_files catalog_media catalog_media_recovery_audit catalog_media_visual_fr_reviews product_sku_media',
  prix: `market_timed_promotions product_market_exposure product_market_price_drafts product_market_price_draft_events economic_sku_rail_selection_events pricing_strategies pricing_strategy_history
    price_history competitor_prices market_price_observations market_price_observation_events`,
  sourcing: `supplier_catalog_imports supplier_catalog_sync_checkpoints supplier_catalog_import_rejections import_runtime_runs
    import_runtime_item_events sourcing_candidates sourcing_observations sourcing_candidate_events sourcing_canonical_entities
    sourcing_canonical_entity_refs sourcing_captures sourcing_candidate_observations sourcing_identity_constraints sourcing_match_proposals
    sourcing_observation_evidence sourcing_resolution_bindings sourcing_resolution_decisions supplier_offer_continuity_approvals`,
  divers: 'inquiries demo_kpr_backup_20261024 demo_kpr_exposure_backup_20261024',
});
const ACTIVITY_PRESERVED = Object.freeze(new Set(
  Object.values(ACTIVITY_PRESERVED_GROUPS).flatMap((g) => g.split(/\s+/).filter(Boolean))
));

const classOf = (t) => (TABLES.has(t) ? TABLES.get(t).class : null);
const namesOf = (cls) => [...TABLES.values()].filter((e) => e.class === cls).map((e) => e.name);
/** Scope 'activity' : les tables preservees ne sont plus des tables a purger. */
const isPurgeClass = (t, scope = 'prudent') => ['purge_root', 'purge_via_fk'].includes(classOf(t)) && !(scope === 'activity' && ACTIVITY_PRESERVED.has(t));
const isProtectedClass = (t) => ['foundation', 'fixture_scoped'].includes(classOf(t));

const ROOTS_TRUNCATE = Object.freeze(namesOf('purge_root').filter((t) => TABLES.get(t).mode !== 'delete'));
const ROOTS_DELETE = Object.freeze(namesOf('purge_root').filter((t) => TABLES.get(t).mode === 'delete'));
const PROTECTED = Object.freeze(new Set([...namesOf('foundation'), ...namesOf('fixture_scoped')]));
/** Racines/protegees selon la portee (prudent et full : identiques a ROOTS_*, PROTECTED). */
const rootsTruncate = (scope = 'prudent') => (scope === 'activity' ? ROOTS_TRUNCATE.filter((t) => !ACTIVITY_PRESERVED.has(t)) : ROOTS_TRUNCATE);
const rootsDelete = (scope = 'prudent') => (scope === 'activity' ? ROOTS_DELETE.filter((t) => !ACTIVITY_PRESERVED.has(t)) : ROOTS_DELETE);
const protectedSet = (scope = 'prudent') => (scope === 'activity' ? new Set([...PROTECTED, ...ACTIVITY_PRESERVED]) : PROTECTED);
const UNCERTAIN_FOUNDATION = Object.freeze(namesOf('foundation').filter((t) => TABLES.get(t).uncertain).sort());
const UNCERTAIN_PURGE = Object.freeze(namesOf('purge_root').filter((t) => TABLES.get(t).uncertain).sort());

/** Tables du schema reconstruites statiquement (snapshot + migrations, CREATE/DROP dans l ordre). Egale pg_tables apres ci-db-bootstrap. */
function listSchemaTablesStatic(root = ROOT) {
  const strip = (s) => s.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const re = /\b(CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?|DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?)(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gi;
  const migrations = fs.readdirSync(path.join(root, 'migrations')).filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  const files = [path.join(root, 'docs', 'db', 'railway-live-schema.sql'), ...migrations.map((f) => path.join(root, 'migrations', f))];
  const names = new Set();
  for (const file of files) {
    const text = strip(fs.readFileSync(file, 'utf8'));
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(text))) {
      if (/^create/i.test(m[1])) names.add(m[2]); else names.delete(m[2]);
    }
  }
  return [...names].sort();
}

/** { unclassified: tables du schema sans classe, stale: classes absentes du schema }. */
function diffAgainstSchema(existing) {
  const set = new Set(existing);
  return {
    unclassified: existing.filter((t) => !TABLES.has(t)).sort(),
    stale: [...TABLES.keys()].filter((t) => !set.has(t)).sort(),
  };
}

// ───────────────────────── Regles fixtures (deterministes, sans heuristique de role) ─────────────────────────
// Motifs e-mail : socle commun = governance/golden-staging-clean-policy.json (users.test_email_patterns, deja relu),
// complete par les marqueurs reellement utilises dans scripts/ et tests/ (RCT1, e2e, audit, a8-recette).
const EXTRA_EMAIL_PATTERNS = Object.freeze([
  '^rct1[._+-]', // scripts/recette/rct1/data.js : rct1.<cle>@<domaine>
  '^e2e([._+-]|@)', // e2e@komerce.km, e2e.chromium.agent@recette.komerce.invalid
  '^audit[._+-]', // comptes d audit
  '@e2e[.-]', // @e2e.invalid, @e2e-cash.test
  '@recette\\.', // @recette.komerce.invalid
]);
function loadPolicyEmailPatterns() {
  const policy = JSON.parse(fs.readFileSync(path.join(ROOT, 'governance', 'golden-staging-clean-policy.json'), 'utf8'));
  return policy.users.test_email_patterns;
}
const USER_EMAIL_REGEXES = Object.freeze([...loadPolicyEmailPatterns(), ...EXTRA_EMAIL_PATTERNS].map((p) => new RegExp(p, 'i')));
// Noms (full_name relais/partenaire/utilisateur) : prefixes des jeux de donnees de test (RCT1-REL-KM, A8-RECETTE-..., E2E-CASH Relais, e2e<runtag>-label).
const NAME_FIXTURE_REGEX = /^(rct1|a8|e2e|audit|golden)([-_ ]|$)|^e2e[0-9a-z]{6,}-/i;
/** Comptes techniques/admin conserves meme s ils ressemblent a un fixture. Extensible par KOMERCE_STAGING_RESET_KEEP_EMAILS (liste e-mails). */
const ALLOWLIST_EMAILS = Object.freeze(['admin@komerce.km', 'transitaire@komerce.km']);

function allowlistFrom(env = process.env) {
  const extra = String(env.KOMERCE_STAGING_RESET_KEEP_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return new Set([...ALLOWLIST_EMAILS, ...extra]);
}
function userFixtureReason(user, allow = allowlistFrom()) {
  const email = String(user.email || '').toLowerCase();
  if (email && allow.has(email)) return null;
  const i = USER_EMAIL_REGEXES.findIndex((re) => re.test(email));
  if (i >= 0) return `email_pattern_${i}`;
  if (NAME_FIXTURE_REGEX.test(String(user.full_name || ''))) return 'name_prefix';
  return null;
}
// ── Mode FULL (arbitrage utilisateur 2026-11-02 « on purge tout ») ──
// KOMERCE_STAGING_RESET_MODE=full : tout compte hors allowlist est retire, et les lignes de FONDATION dont l'auteur est retire
// sont purgees, UNIQUEMENT pour les colonnes nominatives ci-dessous (table.colonne). Toute autre reference reste un BLOCAGE.
// Defaut (absent ou 'prudent') = comportement prudent. Les 5 premieres colonnes viennent de l'arbitrage ; la derniere est
// la consequence FK directe (RESTRICT) de la suppression de market_operating_assignments.
const RESET_SCOPES = Object.freeze(['prudent', 'full', 'activity']);
const FULL_MODE_PURGE_COLUMNS = Object.freeze([
  'assignment_capability_ceiling.granted_by',
  'market_delegation_audit.actor_user_id',
  'market_operating_assignments.granted_by',
  'market_cash_destinations.activated_by',
  'market_cash_destinations.proposed_by',
  'market_cash_control_policies.assignment_id',
  // Decision proprietaire 2026-12-26 (« nettoyer tout le staging ») : traces laissees par les comptes de test retires.
  'supplier_offer_continuity_policies.configured_by',
  'hub_task_leases.actor_id',
  'hub_task_lease_events.actor_id',
  'hub_task_lease_events.previous_actor_id',
]);
function resetScope(env = process.env) {
  const v = String(env.KOMERCE_STAGING_RESET_MODE || 'prudent').toLowerCase();
  if (!RESET_SCOPES.includes(v)) throw new Error(`STAGING_RESET_SCOPE_INVALID:${v}`);
  return v;
}

function relaisFixtureReason(r) {
  if (NAME_FIXTURE_REGEX.test(String(r.name || ''))) return 'name_prefix';
  if (/adresse recette|moroni test|recette rct1/i.test(String(r.address || ''))) return 'address_marker';
  return null;
}
function partnerFixtureReason(p) {
  if (NAME_FIXTURE_REGEX.test(String(p.name || ''))) return 'name_prefix';
  if (p.email && USER_EMAIL_REGEXES.some((re) => re.test(String(p.email)))) return 'email_pattern';
  return null;
}

module.exports = {
  TABLES, ENTRIES, FIXTURE_OWNER_COLUMNS, FIXTURE_ROOT_TABLES, ROOTS_TRUNCATE, ROOTS_DELETE, PROTECTED, UNCERTAIN_FOUNDATION, UNCERTAIN_PURGE,
  RESET_SCOPES, FULL_MODE_PURGE_COLUMNS, resetScope, ACTIVITY_PRESERVED, ACTIVITY_PRESERVED_GROUPS, rootsTruncate, rootsDelete, protectedSet,
  ALLOWLIST_EMAILS, USER_EMAIL_REGEXES, NAME_FIXTURE_REGEX,
  classOf, namesOf, isPurgeClass, isProtectedClass, listSchemaTablesStatic, diffAgainstSchema, allowlistFrom,
  userFixtureReason, relaisFixtureReason, partnerFixtureReason,
};
