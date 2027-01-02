/**
 * @komerce-arch
 * @role          api-route-manifest
 * @domain        infrastructure
 * @layer         route-manifest
 * @criticality   critical
 * @inputs        express_app
 * @outputs       mounted_api_routes
 * @depends       routes/orders.js, routes/guided-journey.js, routes/payments.js, routes/payments-mobile-money.js, routes/otp.js, routes/meta-whatsapp.js, routes/boutique-suggestions.js, routes/catalog-product-detail.js, routes/shared-cart-saved.js, routes/integrations-aliexpress.js, routes/market-delegation-team.js, routes/market-delegation-cash-control.js, routes/market-delegation-network.js, routes/market-delegation-provider.js, routes/market-delegation-catalog.js, routes/market-delegation-session.js, routes/market-delegation-local-offer.js, routes/market-local-stock.js, routes/market-delegation-client-case.js, routes/market-delegation-settlement.js, routes/market-delegation-structure-event.js, routes/market-delegation-performance.js, routes/market-delegation-market-config.js, routes/admin-market-settlement.js, routes/admin-market-control-plane.js, routes/admin-order-360.js, routes/admin-client-360.js, routes/admin-product-360.js, routes/admin-supplier-360.js, routes/admin-providers-capabilities.js, routes/admin-operations-workspace.js, routes/admin-shipping-customs-workspace.js, routes/admin-catalog-workspace.js, routes/admin-finance-accounting-workspace.js, routes/admin-sourcing-workspace.js, routes/admin-pricing-workspace.js, routes/admin-action-center.js, routes/agent-action-center.js, routes/scan-terminal.js
 * @depends-note  routes/economic-engine.js
 * @db-write      none
 * @db-read       none
 * @used-by       server.js
 * @doctrine      routes_canoniques, stripe_raw_body_preserve, alias_historiques_limites
 * @impact-areas  all-api, checkout, shared-cart, payment, dashboard, economic-engine, boutique, product-detail, market-delegation
 * @version       2026-09
 */

'use strict';

/**
 * H1A — Manifest routes API.
 *
 * Ce module extrait les imports et montages API standards depuis server.js.
 * Les blocs Stripe-owned `shared-carts` et `collective-payments` restent dans
 * server.js pour préserver les handlers webhooks raw body et le cron collectif.
 */

function mountApiRoutesBeforeStripeOwnedBlocks(app) {
  const authRouter       = require('../routes/auth');
  const productsRouter   = require('../routes/products');
  const ordersRouter     = require('../routes/orders');
  const relaisRouter     = require('../routes/relais');
  // ZG-4: dashboardRouter retiré du bloc Before — monté uniquement via /api/dashboard dans le bloc After
  const financeRouter    = require('../routes/finance');
  const transitDashRouter = require('../routes/transit-dashboard');
  const adminCustomsShipmentsRouter = require('../routes/admin-customs-shipments');
  const adminCustomsCategoriesRouter = require('../routes/admin-customs-categories');
  const adminPricingComponentsRouter = require('../routes/admin-pricing-components');
  const adminCostComponentsRouter    = require('../routes/admin-cost-components');
  const categoriesRouter = require('../routes/categories');
  const adminBoutiqueCategoriesRouter = require('../routes/admin-boutique-categories');
  const boutiqueSuggestionsRouter = require('../routes/boutique-suggestions');

  app.use('/api/transit-dashboard', transitDashRouter);
  app.use('/api/auth',       authRouter);
  app.use('/api/products',   productsRouter);
  app.use('/api/orders',     ordersRouter);
  app.use('/api/relais',     relaisRouter);
  app.use('/api/admin/finance',  financeRouter);
  // ZG-4: /api/admin/pilotage et /api/admin/stats supprimés — alias historiques de /api/dashboard.
  // Path canonique unique : /api/dashboard (ligne ~110, chargé dans le bloc After).
  // Les clients qui appellent encore /api/admin/pilotage recevront un 404 — ils doivent migrer.
  app.use('/api/admin/customs-shipments', adminCustomsShipmentsRouter);
  app.use('/api/admin/customs-categories', adminCustomsCategoriesRouter);
  app.use('/api/categories', categoriesRouter);
  app.use('/api/admin/boutique-categories', adminBoutiqueCategoriesRouter);
  app.use('/api/boutique/suggestions', boutiqueSuggestionsRouter);
  app.use('/api/admin/pricing-components', adminPricingComponentsRouter);
  app.use('/api/admin/cost-components',    adminCostComponentsRouter);
}

function mountApiRoutesAfterStripeOwnedBlocks(app) {
  const adminRouter      = require('../routes/admin');
  // O7.3 (provider catalog) : mounté directement ici, plus via routes/admin/index.js
  // (dashboard). routes/admin/index.js ne faisait que router.use('/', require('./catalog-approval'))
  // — un montage de router, pas une consommation de service. Le composition
  // root (ici, pas dashboard) doit posséder ce câblage. Chemins HTTP finaux
  // inchangés (/api/admin + /catalog/approval-queue*). Voir
  // docs/O7_3_BOUNDARY_ANALYSIS.md, provider catalog.
  const catalogApprovalRouter = require('../routes/admin/catalog-approval');
  const adminRulesRouter = require('../routes/admin-rules');
  const adminPricingMatricesRouter = require('../routes/admin-pricing-matrices');
  const dashboardRouter  = require('../routes/dashboard');
  const pricingRouter    = require('../routes/pricing');
  const pricingStrategyRouter = require('../routes/pricing-strategy');
  const modulesRouter    = require('../routes/modules');
  const basketsRouter    = require('../routes/baskets');
  const logisticsRouter  = require('../routes/logistics');
  const paymentsRouter   = require('../routes/payments');
  const paymentsPaypalRouter = require('../routes/payments-paypal'); // Migration 079
  const paymentsMobileMoneyRouter = require('../routes/payments-mobile-money'); // Migration 169
  const scansRouter      = require('../routes/scans');
  const scanTerminalRouter = require('../routes/scan-terminal');
  const financeRouter    = require('../routes/finance');
  const purchasingRouter = require('../routes/purchasing');
  const loyaltyRouter    = require('../routes/loyalty');
  const unsoldRouter     = require('../routes/unsold');
  const healthRouter     = require('../routes/health');
  const parcelsRouter    = require('../routes/parcels');
  const hubRouter        = require('../routes/hub');
  const hubStationRouter = require('../routes/hub-station');
  const productSheetDraftsRouter = require('../routes/product-sheet-drafts');
  const productKitsRouter = require('../routes/product-kits');
  const carriersRouter   = require('../routes/carriers');
  const walletRouter     = require('../routes/wallet');
  const relayDashRouter  = require('../routes/relay-dashboard');
  const refundDeskRouter = require('../routes/refund-desk');
  const hubDashRouter    = require('../routes/hub-dashboard');
  const transitDashRouter = require('../routes/transit-dashboard');
  const invoicesRouter   = require('../routes/invoices');
  const documentsRouter  = require('../routes/documents');
  const opsApiRouter = require('../routes/ops-api');
  const trackingRouter   = require('../routes/tracking');
  const clientAuthRouter = require('../routes/client-auth');
  const adminRadarRouter = require('../routes/admin-radar');
  const parcelApiV2Router = require('../routes/parcel-api-v2');
  const parcelLabelRouter = require('../routes/parcel-label');
  const orderApiV2Router = require('../routes/order-api-v2');
  const notificationApiRouter = require('../routes/notification-api');
  const clientNotificationsRouter = require('../routes/client-notifications');
  const clientRequestsRouter = require('../routes/client-requests');
  const orderReportsRouter = require('../routes/order-reports');
  const otpRouter = require('../routes/otp');
  const authPasskeyRouter = require('../routes/auth-passkey');
  const authStepUpOtpRouter = require('../routes/auth-step-up-otp');
  const clientTrackingRouter = require('../routes/client-tracking');
  const simulatorRouter = require('../routes/simulator');
  const pickupRouter    = require('../routes/pickup-secret');
  const cashRouter = require('../routes/cash');
  const inventoryApiRouter = require('../routes/inventory-api');
  const transitaireApiRouter = require('../routes/transitaire-api');
  const autoDistributeRouter = require('../routes/auto-distribute-api');
  const sharesRouter = require('../routes/shares');
  const localStockRouter = require('../routes/local-stock');
  const providersServicesRouter = require('../routes/providers-services');
  const marketDelegationTeamRouter = require('../routes/market-delegation-team');
  const marketDelegationManagementRecoveryRouter = require('../routes/market-delegation-management-recovery');
  const marketDelegationCashControlRouter = require('../routes/market-delegation-cash-control');
  const marketDelegationNetworkRouter = require('../routes/market-delegation-network');
  const marketDelegationProviderRouter = require('../routes/market-delegation-provider');
  const marketDelegationSupplierRouter = require('../routes/market-delegation-supplier');
  const marketDelegationCatalogRouter = require('../routes/market-delegation-catalog');
  const marketDelegationSessionRouter = require('../routes/market-delegation-session');
  const marketDelegationLocalOfferRouter = require('../routes/market-delegation-local-offer');
  const marketLocalStockRouter = require('../routes/market-local-stock');
  const guidedJourneyRouter = require('../routes/guided-journey');
  const marketDelegationClientRouter = require('../routes/market-delegation-client');
  const marketDelegationClientCaseRouter = require('../routes/market-delegation-client-case');
  const marketDelegationSettlementRouter = require('../routes/market-delegation-settlement');
  const marketDelegationStructureEventRouter = require('../routes/market-delegation-structure-event');
  const marketDelegationPerformanceRouter = require('../routes/market-delegation-performance');
  const marketDelegationCostStatementRouter = require('../routes/market-delegation-cost-statement');
  const marketDelegationCustomsRouter = require('../routes/market-delegation-customs');
  const marketDelegationPaymentAccountsRouter = require('../routes/market-delegation-payment-accounts');
  const adminMarketPaymentAccountsRouter = require('../routes/admin-market-payment-accounts');
  const marketDelegationMarketConfigRouter = require('../routes/market-delegation-market-config');
  const sharedCartSavedRouter = require('../routes/shared-cart-saved');
  const metaWhatsAppRoutes = require('../routes/meta-whatsapp');
  const economicEngineRouter  = require('../routes/economic');
  const adminFinanceConfig    = require('../routes/admin-finance-config');
  const adminLoyaltyRouter    = require('../routes/admin-loyalty');
  const sourcingEngineRouter  = require('../routes/sourcing');
  const sourcingScannerRouter = require('../routes/sourcing-scanner');
  const aliexpressIntegrationRouter = require('../routes/integrations-aliexpress');
  const signalsRouter         = require('../routes/signals');
  const adminRiskProvisionsRouter = require('../routes/admin-risk-provisions');
  const adminOrder360Router = require('../routes/admin-order-360');
  const adminClientIndexRouter = require('../routes/admin-client-index');
  const adminClient360Router = require('../routes/admin-client-360');
  const adminProduct360Router = require('../routes/admin-product-360');
  const adminSupplier360Router = require('../routes/admin-supplier-360');
  const adminProvidersCapabilitiesRouter = require('../routes/admin-providers-capabilities');
  const adminOperationsWorkspaceRouter = require('../routes/admin-operations-workspace');
  const adminShippingCustomsWorkspaceRouter = require('../routes/admin-shipping-customs-workspace');
  const adminCatalogWorkspaceRouter = require('../routes/admin-catalog-workspace');
  const adminFinanceAccountingWorkspaceRouter = require('../routes/admin-finance-accounting-workspace');
  const adminMarketSettlementRouter = require('../routes/admin-market-settlement');
  const adminMarketControlPlaneRouter = require('../routes/admin-market-control-plane');
  const adminSourcingWorkspaceRouter = require('../routes/admin-sourcing-workspace');
  const adminPricingWorkspaceRouter = require('../routes/admin-pricing-workspace');
  const adminActionCenterRouter = require('../routes/admin-action-center');
  const agentActionCenterRouter = require('../routes/agent-action-center');
  const adminDashboardMarketRouter = require('../routes/admin-dashboard-market');
  const adminDashboardLegacyRouter = require('../routes/admin-dashboard');
  const adminDashboardEventsRouter = require('../routes/admin-dashboard-events');
  // ZG-3: adminCollectiveRepairsRouter supprimé — system collective_workspaces démonté (2026-05-30)
  // Les services repair-collective-*.js et la route /api/admin/collective ne sont plus montés.

  app.use('/api/admin/risk-provisions',    adminRiskProvisionsRouter);
  // LOT 2C — route Pilotage market-scoped montée avant l'agrégateur global historique.
  // Variables explicites : le route-registry suit les routers montés par identifiant.
  // Flux SSE opaque : auth et permissions propres, avant les routes de lecture.
  app.use('/api/admin/dashboard',   adminDashboardEventsRouter);
  app.use('/api/admin/dashboard',   adminDashboardMarketRouter);
  app.use('/api/admin/dashboard',   adminDashboardLegacyRouter);
  app.use('/api/admin/entities',    adminOrder360Router);
  // LOT 4I — l'index doit précéder /clients/:clientPhone pour que /clients/market/:code ne soit jamais capturé comme téléphone.
  app.use('/api/admin/entities',    adminClientIndexRouter);
  app.use('/api/admin/entities',    adminClient360Router);
  app.use('/api/admin/entities',    adminProduct360Router);
  app.use('/api/admin/entities',    adminSupplier360Router);
  app.use('/api/admin/providers',   adminProvidersCapabilitiesRouter);
  app.use('/api/admin/workspaces/operations', adminOperationsWorkspaceRouter);
  app.use('/api/admin/workspaces/shipping-customs', adminShippingCustomsWorkspaceRouter);
  app.use('/api/admin/workspaces/catalog', adminCatalogWorkspaceRouter);
  app.use('/api/admin/workspaces/accounting', adminFinanceAccountingWorkspaceRouter);
  app.use('/api/admin/market-settlements', adminMarketSettlementRouter);
  app.use('/api/admin/markets', adminMarketControlPlaneRouter);
  app.use('/api/admin/workspaces/sourcing', adminSourcingWorkspaceRouter);
  app.use('/api/admin/workspaces/pricing', adminPricingWorkspaceRouter);
  app.use('/api/admin/action-center', adminActionCenterRouter);
  app.use('/api/agent/action-center', agentActionCenterRouter);
  const adminCostingRoutes = require('../routes/admin-costing');
  app.use('/api/admin/costing', adminCostingRoutes);
  app.use('/api/admin',      catalogApprovalRouter);
  app.use('/api/admin',      adminRouter);
  app.use('/api/admin/rules', adminRulesRouter);
  app.use('/api/admin/radar', adminRadarRouter);
  app.use('/api/admin/economic', economicEngineRouter);
  app.use('/api/admin/finance-config', adminFinanceConfig);
  app.use('/api/admin/loyalty', adminLoyaltyRouter);
  app.use('/api/admin/sourcing', sourcingEngineRouter);
  app.use('/api/admin/sourcing', sourcingScannerRouter);
  app.use('/api/integrations/aliexpress', aliexpressIntegrationRouter);
  app.use('/api/admin/signals', signalsRouter);
  app.use('/api/admin/pricing-matrices', adminPricingMatricesRouter);
  app.use('/api/dashboard',  dashboardRouter);
  app.use('/api/relay',      relayDashRouter);
  app.use('/api/refund-desk', refundDeskRouter);
  app.use('/api/hub-dash',   hubDashRouter);
  app.use('/api/transit',    transitDashRouter);

  // Parcel-First API MUST be mounted BEFORE generic /api/v2.
  app.use('/api/v2/parcels', parcelApiV2Router);
  app.use('/api/v2/parcels', parcelLabelRouter);
  app.use('/api/v2/orders', orderApiV2Router);
  app.use('/api/v2/notifications', notificationApiRouter);
  app.use('/api/v2', opsApiRouter);

  app.use('/api/tracking', trackingRouter);
  app.use('/api/auth/otp', otpRouter);
  app.use('/api/auth/passkey', authPasskeyRouter); // AUTH-2 — feature auth-passkey
  app.use('/api/auth/step-up/otp', authStepUpOtpRouter); // AUTH-7b — step-up OTP (complète le step-up passkey)
  app.use('/api/client/tracking', clientTrackingRouter);
  app.use('/api/simulator', simulatorRouter);
  // FIX: alias /api/admin/simulator → frontend appelait le mauvais préfixe → 404 sur /status
  app.use('/api/admin/simulator', simulatorRouter);
  app.use('/api/pickup',   pickupRouter);
  app.use('/api/cash', cashRouter);
  app.use('/api/auth', clientAuthRouter);
  app.use('/api/client', clientAuthRouter);
  app.use('/api/auth/me/documents', documentsRouter);
  app.use('/api/auth/me/notifications', clientNotificationsRouter);
  app.use('/api', clientRequestsRouter);
  app.use('/api/order-reports', orderReportsRouter);
  app.use('/api/invoices',   invoicesRouter);
  app.use('/api/pricing/strategy', pricingStrategyRouter);
  app.use('/api/pricing',    pricingRouter);
  app.use('/api/modules',    modulesRouter);
  app.use('/api/baskets',    basketsRouter);
  app.use('/api/logistics',  logisticsRouter);
  app.use('/api/parcels',    parcelsRouter);
  app.use('/api/hub',        hubRouter);
  app.use('/api/hub-station', hubStationRouter);
  app.use('/api/product-sheet-drafts', productSheetDraftsRouter);
  app.use('/api/product-kits', productKitsRouter);
  app.use('/api/hub/inventory', inventoryApiRouter);
  app.use('/api/transitaire', transitaireApiRouter);
  app.use('/api/hub', autoDistributeRouter);
  app.use('/api/carriers',   carriersRouter);
  app.use('/api/wallet',     walletRouter);
  app.use('/api/payments/paypal', paymentsPaypalRouter); // Migration 079 — DOIT être avant /api/payments générique
  app.use('/api/payments/mobile-money', paymentsMobileMoneyRouter); // Migration 169 — avant /api/payments générique
  app.use('/api/payments',   paymentsRouter);
  app.use('/api/scans',      scansRouter);
  app.use('/api/scan-terminal', scanTerminalRouter);
  app.use('/api/finance', (req, res) => {
    res.status(301).json({
      error:    'Endpoint déplacé',
      redirect: `/api/admin/finance${req.path}`,
      message:  'Utilisez /api/admin/finance à la place',
    });
  });
  app.use('/api/purchasing', purchasingRouter);
  app.use('/api/admin/provider-health', require('../routes/admin-provider-health'));
  app.use('/api/loyalty',    loyaltyRouter);
  app.use('/api/unsold',     unsoldRouter);
  app.use('/api/shared-carts/saved', sharedCartSavedRouter);
  app.use('/api/shares',     sharesRouter);
  // LOT 1A Market Delegation — auth identifie, membership/capability autorise.
  // Le code marché est résolu serveur ; aucun market_id client n'est une preuve d'autorité.
  app.use('/api/market-delegation', marketDelegationTeamRouter);
  app.use('/api/market-delegation', marketDelegationManagementRecoveryRouter);
  app.use('/api/market-delegation', marketDelegationCashControlRouter);
  app.use('/api/market-delegation', marketDelegationNetworkRouter);
  app.use('/api/market-delegation', marketDelegationProviderRouter);
  app.use('/api/market-delegation', marketDelegationSupplierRouter);
  app.use('/api/market-delegation', marketDelegationCatalogRouter);
  app.use('/api/market-delegation', marketDelegationSessionRouter);
  app.use('/api/market-delegation', marketDelegationLocalOfferRouter);
  app.use('/api/markets', marketLocalStockRouter);
  app.use('/api/guided-journey', guidedJourneyRouter);
  app.use('/api/market-delegation', marketDelegationClientRouter);
  app.use('/api/market-delegation', marketDelegationClientCaseRouter);
  app.use('/api/market-delegation', marketDelegationSettlementRouter);
  app.use('/api/market-delegation', marketDelegationStructureEventRouter);
  app.use('/api/market-delegation', marketDelegationPerformanceRouter);
  app.use('/api/market-delegation', marketDelegationCostStatementRouter);
  app.use('/api/market-delegation', marketDelegationCustomsRouter);
  app.use('/api/market-delegation', marketDelegationPaymentAccountsRouter);
  app.use('/api/admin/market-payment-accounts', adminMarketPaymentAccountsRouter);
  app.use('/api/market-delegation', marketDelegationMarketConfigRouter);
  // Vague 2 D6 — GET read-only, aucune mutation, jamais de champ interne
  // (téléphone, provider_id, pourquoi d'une indisponibilité). commercial_
  // exposure reste DISABLED partout : monté = joignable, pas = visible.
  // Voir features/local-stock.feature.js et features/providers-services.
  // feature.js pour la doctrine complète (résolution market par code,
  // jamais un UUID brut confié au client).
  app.use('/api/local-stock', localStockRouter);
  app.use('/api/providers-services', providersServicesRouter);
  app.use('/health',         healthRouter);
  app.use(metaWhatsAppRoutes);
}

module.exports = {
  mountApiRoutesBeforeStripeOwnedBlocks,
  mountApiRoutesAfterStripeOwnedBlocks,
};