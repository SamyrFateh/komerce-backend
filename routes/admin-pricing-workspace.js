/**
 * @komerce-arch
 * @role          canonical-pricing-workspace-route
 * @domain        economic-engine
 * @layer         route
 * @criticality   high
 * @inputs        authenticated_pricing_operator, resolved_market_code, business_refs, pricing_payload, governed_market_decision_policy, structure_cost_event, allocation_policies, attribution_reason
 * @outputs       canonical_pricing_projection, market_cost_projection, read_only_p0_cost_audit, market_decision_projection, market_price_decisions, market_corridor_projection, activation_preview, action_results, structure_cost_event_fact, structure_cost_event_history, market_cost_attribution_journal
 * @depends       db.js, middleware/auth.js, middleware/require-pricing-global-authority.js, middleware/require-market-delegated-capability.js, services/pricing-workspace.js, services/cost-component-market-service.js, services/pricing-market-decision-policy.js, services/pricing-market-decision-projection.js, services/pricing-market-corridor.js, services/market-commercial-price-service.js, services/market-local-price-activation-service.js, services/market-timed-promotion-service.js, services/market-feature-switch-service.js, services/pricing-period-structure.js, services/market-cost-attribution-service.js, services/economic-cost-center-read-model.js, services/economic-cost-budget-service.js, services/economic-cost-commitment-service.js, services/economic-cost-post-actual-service.js, services/economic-cost-reference-service.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       markets, products, product_market_exposure, pricing_global_access_grants, market_operating_assignments, assignment_memberships, membership_capabilities, assignment_capability_ceiling, charges, economic_structure_cost_events, users
 * @db-write      none
 * @db-write-via:catalog-market-exposure-service product_market_exposure
 * @db-write-via:market-delegation-service market_delegation_audit
 * @db-txn        catalog_entry_projection_owned_by_market_delegation_service
 * @doctrine      capability_is_the_authority_not_role, global_pricing_authority_or_exact_market_capability, viewer_reads_manager_writes, country_manager_owns_local_strategy_except_verified_central_admin_catalog_price, browser_business_refs_only, simulation_is_read_only, market_decision_policy_is_append_only, one_contribution_many_views, market_corridor_is_observation_not_gate, pricing_market_viability_period_structure_truth, local_active_implies_market_catalog_entry
 * @impact-areas  pricing, economic-engine, admin-dashboard, market-authorization
 * @version       2026-10-d9
 */

'use strict';

const express = require('express');
const db = require('../db');
const { assertMarketOperationAllowed } = require('../services/market-operation-guard');
const router = express.Router();
const { authenticate, requireRole } = require('../middleware/auth');
const { requireMarketDelegatedCapability } = require('../middleware/require-market-delegated-capability');
const { hasPricingGlobalAuthority, requirePricingGlobalAuthority } = require('../middleware/require-pricing-global-authority');
const workspace = require('../services/pricing-workspace');
const marketCostAudit = require('../services/cost-component-market-service');
const marketDecisionPolicy = require('../services/pricing-market-decision-policy');
const ecoJourney = require('../services/economic-eco-journey');
const marketDecisionProjection = require('../services/pricing-market-decision-projection');
const pricingMarketCorridor = require('../services/pricing-market-corridor');
const forecastPreview = require('../services/pricing-floor-forecast-preview');
const marketCommercialPrice = require('../services/market-commercial-price-service');
const marketLocalPriceActivation = require('../services/market-local-price-activation-service');
const timedPromotions = require('../services/market-timed-promotion-service');
const featureSwitches = require('../services/market-feature-switch-service');
const marketDelegationCatalog = require('../services/market-delegation-catalog-service');
const pricingPeriodStructure = require('../services/pricing-period-structure');
const marketChargeReference = require('../services/market-structure-charge-reference');
const marketCostAttribution = require('../services/market-cost-attribution-service');
const { readCostCenters, closeGroupPeriod } = require('../services/economic-cost-center-read-model');
const { reviseBudget } = require('../services/economic-cost-budget-service');
const { openCommitment, moveCommitment } = require('../services/economic-cost-commitment-service');
const { recordPostActual } = require('../services/economic-cost-post-actual-service');
const { createPost, initializeCostReferences, configureReference, renameCostReference, updateCostPost, changeCostReferenceLifecycle } = require('../services/economic-cost-reference-service');
const { decorateMarketDecision, projectPeriodDecisionEvidence } = marketDecisionProjection;

const MARKET_CODE = /^[A-Z]{2}$/;
const FORBIDDEN_KEYS = new Set([
  'market_id', 'marketId', 'market_code', 'marketCode',
  'product_id', 'productId', 'competitor_id', 'competitorId',
  'component_id', 'componentId',
]);

function hasForbiddenAuthority(value) {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(hasForbiddenAuthority);
  return Object.entries(value).some(([key, nested]) => FORBIDDEN_KEYS.has(key) || hasForbiddenAuthority(nested));
}

function rejectBrowserAuthority(req, res, next) {
  if (hasForbiddenAuthority(req.query) || hasForbiddenAuthority(req.body)) {
    return res.status(400).json({
      error: 'Identifiant interne ou dimension marché interdite dans Pricing Canonical',
      code: 'pricing_internal_authority_forbidden',
    });
  }
  next();
}

// Express strips /market/:marketCode in this mounted middleware. Only the
// existing draft editor's endpoints may resolve a PROVISIONING market.
// Only explicitly allowlisted reference and budget planning writes may run in preparation. Actuals and commitments stay closed.
function isPreparationPriceEndpoint(req) {
  const path = req.path;
  if (req.method === 'GET') return path === '/' || path === '/commercial-prices';
  return req.method === 'POST' && /^\/products\/[^/]+\/local-price(?:\/reset)?$/.test(path);
}

function isPreparationReferenceEndpoint(req) {
  const path = req.path;
  // ECO.08 avant ECO.09 : le responsable marche qui detient deja pricing.policy.set approuve sa politique pendant la preparation.
  if(req.method==='GET')return path==='/cost-centers' || path==='/eco-journey' || path==='/decision' || path==='/decision-policy/history';
  return req.method==='POST' && (/^\/cost-centers\/posts\/[^/]+\/reference$/.test(path) || path==='/decision-policy' || path==='/eco-validations' || path==='/decision-policy/preview' || /^\/cost-centers\/(?:initialize|references|reference-labels|reference-lifecycle)$/.test(path) || /^\/cost-centers\/families\/[^/]+\/posts$/.test(path) || /^\/cost-centers\/posts\/[^/]+\/budget-revisions$/.test(path));
}

async function resolveRequestedMarket(req, res, next) {
  const code = String(req.params.marketCode || '').trim().toUpperCase();
  if (!MARKET_CODE.test(code)) {
    return res.status(400).json({ error: 'Code marché invalide', code: 'invalid_market_code' });
  }
  try {
    const preparationReference = isPreparationReferenceEndpoint(req);
    const preparationEndpoint = isPreparationPriceEndpoint(req) || preparationReference;
    const { rows } = await db.query(
      `SELECT id, code, name, currency, lifecycle_status
         FROM markets
        WHERE code = $1 AND ${preparationEndpoint ? "(is_active = TRUE OR (lifecycle_status = 'PROVISIONING' AND EXISTS (SELECT 1 FROM market_operating_assignments a JOIN assignment_memberships am ON am.assignment_id=a.id AND am.status='ACTIVE' AND am.is_operating_lead WHERE a.market_id=markets.id AND a.status='ACTIVE' AND a.central_referent_user_id IS NOT NULL)))" : 'is_active = TRUE'}
        LIMIT 1`,
      [code]
    );
    if (!rows.length) return res.status(404).json({ error: 'Marché introuvable ou inactif', code: 'market_not_found' });
    if (rows[0].lifecycle_status === 'PROVISIONING' && !preparationEndpoint) return res.status(409).json({error:'Ce geste nécessite un marché actif.',code:'MARKET_NOT_ACTIVE'});
    req.workspaceMarket = rows[0];
    req.marketPreparationOnly = rows[0].lifecycle_status === 'PROVISIONING';
    req.marketPreparationReference = req.marketPreparationOnly && preparationReference;
    return next();
  } catch (error) { return next(error); }
}

async function attachPricingAuthorityContext(req, res, next) {
  // Ce middleware n'autorise rien. Il identifie seulement l'autorité Pricing
  // centrale ; chaque endpoint porte ensuite sa capability exacte.
  if (req.user && req.user.role === 'admin') {
    try {
      if (await hasPricingGlobalAuthority(req.user.id)) req.pricingGlobalAuthority = true;
    } catch (error) { return next(error); }
  }
  return next();
}

function marketAccessProjection(req) {
  if (req.pricingGlobalAuthority) {
    return {
      role: 'global_admin',
      read_only: false,
      can_manage_costs: true,
      can_manage_structure_events: true,
      can_manage_decision_policy: true,
      can_draft_local_prices: false,
      can_activate_local_prices: false,
      can_manage_market_observations: false,
      local_strategy_owner: false,
    };
  }

  const capabilities = new Set(
    req.marketDelegatedCapability && Array.isArray(req.marketDelegatedCapability.capabilities)
      ? req.marketDelegatedCapability.capabilities
      : []
  );
  const canManageCosts = capabilities.has('pricing.cost_component.update')
    && capabilities.has('pricing.cost_component.reset');
  const canManageStructureEvents = capabilities.has('structure.event.record');
  const canManageDecisionPolicy = capabilities.has('pricing.policy.set');
  const canDraftLocalPrices = capabilities.has('pricing.decide');
  const canActivateLocalPrices = capabilities.has('pricing.activate') && capabilities.has('catalog.expose');
  const canManageMarketObservations = capabilities.has('market.observation.record');
  const localStrategyOwner = canDraftLocalPrices && canActivateLocalPrices && canManageMarketObservations;
  const canManage = canManageCosts || canManageStructureEvents || canManageDecisionPolicy || canDraftLocalPrices
    || canActivateLocalPrices || canManageMarketObservations;

  return {
    role: canManage ? 'manager' : 'viewer',
    read_only: !canManage,
    can_manage_costs: canManageCosts,
    can_manage_structure_events: canManageStructureEvents,
    can_manage_decision_policy: canManageDecisionPolicy,
    can_draft_local_prices: canDraftLocalPrices,
    can_activate_local_prices: canActivateLocalPrices,
    can_manage_market_observations: canManageMarketObservations,
    local_strategy_owner: localStrategyOwner,
  };
}

// L'autorité Pricing centrale d'un admin (déjà vérifiée par
// attachPricingAuthorityContext → req.pricingGlobalAuthority) reste prioritaire
// et court-circuite la vérification de capability marché : un market_operator
// n'emprunte jamais cette branche, donc aucun bypass n'est ouvert pour lui.
// En dessous de ce bypass, la seule autorité est la capability exacte du
// membre — jamais `req.user.role === 'market_operator'` seul : c'était le
// bypass rôle→capability documenté dans MARKET-DELEGATION-P0B (Gap 1).
// Réservé aux actions où l'autorité centrale a toujours eu un sens (coûts,
// politique de décision, faits de structure) — cf. requireMarketPricingManager
// ci-avant, remplacé ici à l'identique côté bypass central.
function requirePricingCapability(capability, options = {}) {
  const capabilityGuard = requireMarketDelegatedCapability(capability, options);
  return (req, res, next) => {
    if (req.pricingGlobalAuthority) return next();
    return capabilityGuard(req, res, next);
  };
}

// MARKET-DELEGATION LOT B (audit pricing.read/pricing.simulate) : toutes les
// routes GET du workspace + la simulation étaient ouvertes à quiconque avait
// déjà passé le bundle legacy (requireMarketPricingAccess), jamais gardées
// par la capability exacte — pricing.read/pricing.simulate n'avaient encore
// aucun consommateur réel. requires_audit=false au registre pour ces deux
// capabilities (lecture), contrairement aux mutations ci-dessus.
function requirePricingReadCapability(capability) {
  const delegated = requirePricingCapability(capability, { audit: false, allowPreparationPricing: capability === 'pricing.read', allowPreparationReference: capability === 'pricing.read' });
  return (req,res,next) => req.method === 'GET' && req.user?.role === 'admin' ? next() : delegated(req,res,next);
}

// Les observations et politiques locales restent aux mains des membres
// délégués et n'admettent PAS d'autorité Pricing globale implicite.
// Exception explicite plus bas : l'Admin central vérifié peut traiter les
// prix produit du Catalogue pays, mais jamais ces autres actions.
function requireLocalStrategyCapability(capability) {
  return requireMarketDelegatedCapability(capability);
}

// Catalogue pays only: central Admin may enter a local price or publish it
// without becoming a delegated market_operator. This never affects the other
// pricing strategy, cost-policy, or market-delegation routes. Check the live
// database role, not a browser claim (or a stale role in the session cache).
function requireCatalogPriceCapability(capability) {
  const delegatedGuard = requireMarketDelegatedCapability(capability, { audit: capability !== 'pricing.read', allowPreparationPricing: capability === 'pricing.decide' });
  return async (req, res, next) => {
    if (req.user && req.user.role === 'admin') {
      try {
        const { rows } = await db.query('SELECT role FROM users WHERE id=$1::uuid LIMIT 1', [req.user.id]);
        if (rows[0] && rows[0].role === 'admin') return next();
      } catch (error) { return next(error); }
    }
    return delegatedGuard(req, res, next);
  };
}

function sendAction(res, action, result, status = 200) {
  return res.status(status).json({ ok: true, action, result });
}

function requireMarketOperation(operation) {
  return async (req, res, next) => {
    try {
      await assertMarketOperationAllowed(db, req.workspaceMarket.id, operation);
      next();
    } catch (error) { handleError(error, res, next); }
  };
}

function handleError(error, res, next) {
  if (error && error.status) {
    return res.status(error.status).json({ error: error.message, code: error.code || null });
  }
  return next(error);
}

function handleDecisionPolicyError(error, res, next) {
  if (error && error.code === '23505') {
    return res.status(409).json({
      error: 'Version ou date d’effet déjà utilisée pour ce marché',
      code: 'pricing_market_decision_policy_conflict',
    });
  }
  const message = String(error && error.message || '');
  if (message === 'market not found or inactive') {
    return res.status(404).json({ error: 'Marché introuvable ou inactif', code: 'market_not_found' });
  }
  if (message.startsWith('policy.') || message === 'policy actor is required') {
    return res.status(400).json({ error: message, code: 'pricing_market_decision_policy_invalid' });
  }
  return handleError(error, res, next);
}

router.use(
  '/market/:marketCode',
  authenticate,
  rejectBrowserAuthority,
  resolveRequestedMarket,
  attachPricingAuthorityContext
);

// ECO-1f: existing canonical workspace; no alternate economic cockpit or writer.
router.get('/market/:marketCode/cost-centers', requirePricingReadCapability('pricing.read'), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const model = await readCostCenters(req.user, { marketCode: req.workspaceMarket.code, periodStart: req.query.periodStart }, ...(req.marketPreparationReference?[{preparationOnly:true}]:[]));
    if(req.marketPreparationReference)return res.json(model);
    // The existing market gate has its own read context and maturity cohort.
    // Failure of this optional evidence must not remove the primary model.
    let decision = null;
    try {
      decision = decorateMarketDecision(await marketDecisionPolicy.evaluateMarketDecision(req.workspaceMarket.id, { period: model.periodStart.slice(0,7) }));
    } catch (error) {
      console.warn('[economic-cockpit] canonical decision read unavailable', error.code || error.name || 'Error');
    }
    if (model.profitability) model.profitability.periodDecisionEvidence = projectPeriodDecisionEvidence(decision, req.workspaceMarket.id, model.periodStart);
    res.json(model);
  } catch (error) { handleError(error, res, next); }
});

// The existing central writer rechecks its own authority. Never derive scope
// or actor from the request body.
async function reviseCostCenterBudget(req,res,next) {
  try {
    const body=req.body||{};
    const result=await reviseBudget(req.user,{
      marketCode:req.workspaceMarket?.code||null,postId:req.params.postId,
      periodStart:body.periodStart,expectedRevision:body.expectedRevision,
      currency:body.currency,amountNative:body.amountNative,reason:body.reason,requestKey:body.requestKey,forecast:body.forecast
    },...(req.marketPreparationReference?[{preparationOnly:true}]:[]));
    res.set('Cache-Control','private, no-store');
    res.status(result.outcome==='created'?201:200).json(result);
  } catch(error) { handleError(error,res,next); }
}
router.post('/market/:marketCode/cost-centers/posts/:postId/budget-revisions', requirePricingCapability('pricing.cost_component.update',{allowPreparationReference:true}), reviseCostCenterBudget);

async function openCostCommitment(req,res,next){
  try{
    const b=req.body||{};
    const result=await openCommitment(req.user,{marketCode:req.workspaceMarket?.code||null,postId:req.params.postId,periodStart:b.periodStart,currency:b.currency,amountNative:b.amountNative,evidenceRef:b.evidenceRef,requestKey:b.requestKey});
    res.set('Cache-Control','private, no-store');res.status(result.outcome==='created'?201:200).json(result);
  }catch(e){handleError(e,res,next);}
}
async function recordCommitmentMovement(req,res,next){
  try{
    const b=req.body||{};
    const result=await moveCommitment(req.user,{marketCode:req.workspaceMarket?.code||null,commitmentId:req.params.commitmentId,periodStart:b.periodStart,kind:b.kind,amountNative:b.amountNative,structureEventId:b.structureEventId,evidenceRef:b.evidenceRef,requestKey:b.requestKey});
    res.set('Cache-Control','private, no-store');res.status(result.outcome==='created'?201:200).json(result);
  }catch(e){handleError(e,res,next);}
}
router.post('/market/:marketCode/cost-centers/posts/:postId/commitments',requirePricingCapability('pricing.cost_component.update'),openCostCommitment);
router.post('/market/:marketCode/cost-centers/commitments/:commitmentId/movements',requirePricingCapability('pricing.cost_component.update'),recordCommitmentMovement);
async function recordCostPostActual(req,res,next){
  try{
    const b=req.body||{};
    const result=await recordPostActual(req.user,{marketCode:req.workspaceMarket?.code||null,postId:req.params.postId,periodStart:b.periodStart,currency:b.currency,amountNative:b.amountNative,evidenceRef:b.evidenceRef});
    res.set('Cache-Control','private, no-store');res.status(result.outcome==='created'?201:200).json(result);
  }catch(e){handleStructureEventError(e,res,next);}
}
router.post('/market/:marketCode/cost-centers/posts/:postId/actuals',requirePricingCapability('structure.event.record'),recordCostPostActual);
async function createCostReferencePost(req,res,next){
  try{
    const b=req.body||{};
    const result=await createPost(req.user,{marketCode:req.workspaceMarket?.code||null,familyId:req.params.familyId,resourceId:b.resourceId,code:b.code,label:b.label,economicNature:b.economicNature,allocationPerimeter:b.allocationPerimeter,allocationBasis:b.allocationBasis,source:b.source,reason:b.reason},...(req.marketPreparationReference?[{preparationOnly:true}]:[]));
    res.set('Cache-Control','private, no-store');res.status(result.outcome==='created'?201:200).json(result);
  }catch(e){handleError(e,res,next);}
}
router.post('/market/:marketCode/cost-centers/families/:familyId/posts',requirePricingCapability('pricing.cost_component.update',{allowPreparationReference:true}),createCostReferencePost);
async function initializeEconomicReferences(req,res,next){
  try{
    const result=await initializeCostReferences(req.user,req.workspaceMarket?.code||null,...(req.marketPreparationReference?[{preparationOnly:true}]:[]));
    res.set('Cache-Control','private, no-store');res.json(result);
  }catch(e){handleError(e,res,next);}
}
router.post('/market/:marketCode/cost-centers/initialize',requirePricingCapability('pricing.cost_component.update',{allowPreparationReference:true}),initializeEconomicReferences);
async function configureCostReference(req,res,next){
  try{
    const b=req.body||{};
    const result=await configureReference(req.user,{marketCode:req.workspaceMarket?.code||null,kind:b.kind,centerId:b.centerId,code:b.code,label:b.label,resourceKind:b.resourceKind,responsibleUserId:b.responsibleUserId,expectedResponsibleUserId:b.expectedResponsibleUserId,reason:b.reason},...(req.marketPreparationReference?[{preparationOnly:true}]:[]));
    res.set('Cache-Control','private, no-store');res.status(result.outcome==='created'?201:200).json(result);
  }catch(e){handleError(e,res,next);}
}
router.post('/market/:marketCode/cost-centers/references',requirePricingCapability('pricing.cost_component.update',{allowPreparationReference:true}),configureCostReference);
async function renameCostReferenceLabel(req,res,next){
  try{
    const b=req.body||{};
    const result=await renameCostReference(req.user,{marketCode:req.workspaceMarket?.code||null,kind:b.kind,id:b.id,expectedLabel:b.expectedLabel,label:b.label,reason:b.reason},...(req.marketPreparationReference?[{preparationOnly:true}]:[]));
    res.set('Cache-Control','private, no-store');res.json(result);
  }catch(e){handleError(e,res,next);}
}
router.post('/market/:marketCode/cost-centers/reference-labels',requirePricingCapability('pricing.cost_component.update',{allowPreparationReference:true}),renameCostReferenceLabel);
async function updateCostReferencePost(req,res,next){
  try{
    const b=req.body||{};
    const result=await updateCostPost(req.user,{...b,id:req.params.postId,marketCode:req.workspaceMarket?.code||null},...(req.marketPreparationReference?[{preparationOnly:true}]:[]));
    res.set('Cache-Control','private, no-store');res.json(result);
  }catch(e){handleError(e,res,next);}
}
router.post('/market/:marketCode/cost-centers/posts/:postId/reference',requirePricingCapability('pricing.cost_component.update',{allowPreparationReference:true}),updateCostReferencePost);
async function changeCostLifecycle(req,res,next){
  try{
    const b=req.body||{};
    const result=await changeCostReferenceLifecycle(req.user,{marketCode:req.workspaceMarket?.code||null,kind:b.kind,id:b.id,targetCenterId:b.targetCenterId,reason:b.reason},...(req.marketPreparationReference?[{preparationOnly:true}]:[]));
    res.set('Cache-Control','private, no-store');res.json(result);
  }catch(e){handleError(e,res,next);}
}
router.post('/market/:marketCode/cost-centers/reference-lifecycle',requirePricingCapability('pricing.cost_component.update',{allowPreparationReference:true}),changeCostLifecycle);

router.get('/market/:marketCode', requirePricingReadCapability('pricing.read'), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    if (req.marketPreparationOnly) {
      const access = marketAccessProjection(req);
      // Cause racine ECO.08 XR (bac a sable 21/12) : cette lecture est autorisee en mode « preparation pricing »
      // (pricing.read/decide seulement), donc pricing.policy.set n'apparait jamais dans access. On projette
      // l'autorisation EXACTE de POST /decision-policy (meme resolveur, meme option allowPreparationReference).
      let canSetPolicy = false;
      if (req.user?.role !== 'admin') {
        try {
          await require('../services/market-delegation-service').resolveAuthorization(db, { userId: req.user.id, marketCode: req.workspaceMarket.code, requiredCapability: 'pricing.policy.set', allowPreparationReference: true });
          canSetPolicy = true;
        } catch (error) { if (!error || !['MARKET_CAPABILITY_REQUIRED','MARKET_MEMBERSHIP_REQUIRED'].includes(error.code)) throw error; }
      }
      access.can_manage_decision_policy = canSetPolicy;
      return res.json({preparation_only:true, market:{code:req.workspaceMarket.code,name:req.workspaceMarket.name,currency:req.workspaceMarket.currency},
        access:{...access,can_manage_costs:false,can_manage_structure_events:false,can_manage_decision_policy:access.can_manage_decision_policy===true,can_activate_local_prices:false,can_manage_market_observations:false,local_strategy_owner:false},
        capabilities:{local_price_drafts:access.can_draft_local_prices,local_price_activation:false,local_price_buyer_activation:false,
          // decision 20/12/2026 : la politique se fixe AVANT l'ouverture (ECO.08 puis ECO.09) ; le POST /decision-policy l'admet deja en preparation
          manage_decision_policy:access.can_manage_decision_policy===true}});
    }
    const projection = await workspace.buildMarketWorkspace({ market: req.workspaceMarket });
    const access = marketAccessProjection(req);
    res.json({
      ...projection,
      access,
      capabilities: {
        ...(projection.capabilities || {}),
        simulation: true,
        cost_overrides: access.can_manage_costs,
        reset_to_global: access.can_manage_costs,
        can_manage_structure_events: access.can_manage_structure_events,
        market_decision: true,
        market_corridor: true,
        manage_market_price_observations: access.can_manage_market_observations,
        manage_decision_policy: access.can_manage_decision_policy,
        local_price_drafts: access.can_draft_local_prices,
        local_price_activation: access.can_activate_local_prices,
        local_price_activation_preview: true,
        local_strategy_owner: access.local_strategy_owner,
        local_price_buyer_activation: true,
      },
    });
  } catch (error) { handleError(error, res, next); }
});

// #3994 P0 — inventaire de coûts effectifs du marché, strictement en lecture
// seule. Même autorisation pricing.read que le workspace, aucun total simulé
// n'est promu comme facture ou prix publiable.
router.get('/market/:marketCode/economic-p0-audit',
  requirePricingReadCapability('pricing.read'), async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      res.json(await marketCostAudit.buildMarketEconomicP0Audit(req.workspaceMarket));
    } catch (error) { handleError(error, res, next); }
  }
);

// Surface de décision : aucune date n'est fournie par le navigateur. La fenêtre
// est dérivée côté serveur depuis la politique courante du marché.
router.get('/market/:marketCode/decision', requirePricingReadCapability('pricing.read'), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const rawPeriod = typeof req.query.period === 'string' ? req.query.period.trim() : '';
    if (rawPeriod && !marketDecisionPolicy.isValidCalendarMonth(rawPeriod)) {
      return res.status(400).json({ error: 'period must match YYYY-MM', code: 'pricing_market_decision_period_invalid' });
    }
    const decision = rawPeriod
      ? await marketDecisionPolicy.evaluateMarketDecision(req.workspaceMarket.id, { period: rawPeriod })
      : await marketDecisionPolicy.evaluateMarketDecision(req.workspaceMarket.id);
    res.json(decorateMarketDecision(decision));
  } catch (error) { handleError(error, res, next); }
});

router.get('/market/:marketCode/eco-journey', requirePricingReadCapability('pricing.read'), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json({ market_code: req.workspaceMarket.code, ...(await ecoJourney.readEcoJourney(db, req.workspaceMarket)) });
  } catch (error) { handleError(error, res, next); }
});

router.get('/market/:marketCode/decision-policy/history', requirePricingReadCapability('pricing.read'), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json({
      market_code: req.workspaceMarket.code,
      policies: await marketDecisionPolicy.listMarketDecisionPolicyHistory(req.workspaceMarket.id),
    });
  } catch (error) { handleError(error, res, next); }
});

// ECO.03-ECO.07 : validation préparatoire motivée, append-only, indépendante de l'approbation de politique (ECO.08).
router.post('/market/:marketCode/eco-validations', requirePricingCapability('pricing.policy.set',{allowPreparationReference:true}), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    sendAction(res, 'record_eco_step_validation', await ecoJourney.recordStepValidation(db, req.workspaceMarket, req.body || {}, req.user && req.user.id), 201);
  } catch (error) {
    if (error instanceof ecoJourney.EcoValidationError) return res.status(error.status).json({ error: error.message, code: error.code });
    handleError(error, res, next);
  }
});

router.post('/market/:marketCode/decision-policy/preview', requirePricingCapability('pricing.policy.set',{allowPreparationReference:true}), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await marketDecisionPolicy.previewMarketDecisionPolicy(
      req.workspaceMarket.id,
      req.body || {},
      req.user && req.user.id
    ));
  } catch (error) { handleDecisionPolicyError(error, res, next); }
});

router.post('/market/:marketCode/decision-policy', requirePricingCapability('pricing.policy.set',{allowPreparationReference:true}), async (req, res, next) => {
  try {
    sendAction(
      res,
      'record_market_decision_policy',
      await marketDecisionPolicy.recordMarketDecisionPolicy(
        req.workspaceMarket.id,
        req.body || {},
        req.user && req.user.id
      ),
      201
    );
  } catch (error) { handleDecisionPolicyError(error, res, next); }
});

// La simulation n'écrit rien : viewer et manager peuvent explorer un scénario
// tant qu'ils possèdent l'accès serveur au marché.
router.post('/market/:marketCode/simulate-impact', requirePricingReadCapability('pricing.simulate'), async (req, res, next) => {
  try { sendAction(res, 'simulate_impact', await workspace.simulateImpact(req.body || {}, req.workspaceMarket)); }
  catch (error) { handleError(error, res, next); }
});

router.get('/market/:marketCode/commercial-prices', requirePricingReadCapability('pricing.read'), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await marketCommercialPrice.listMarketPriceDrafts(req.workspaceMarket));
  } catch (error) { handleError(error, res, next); }
});

// Corridor de prix observé : la vérité locale est distincte de la référence
// concurrence globale. Aucun fallback global n'est promu silencieusement.
router.get('/market/:marketCode/corridor', requirePricingReadCapability('pricing.read'), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await pricingMarketCorridor.buildMarketCorridor({
      market: req.workspaceMarket,
      productRef: req.query.product_ref,
    }));
  } catch (error) { handleError(error, res, next); }
});

// Simulation prévisionnelle sans mutation ; marché et achat proviennent exclusivement
// du serveur, les montants navigateur restent des HYPOTHÈSES (jamais des devis).
router.post('/market/:marketCode/products/:productRef/forecast-preview',
  requirePricingReadCapability('pricing.simulate'), async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      const productRef = String(req.params.productRef || '').trim().slice(0, 120);
      if (!productRef) return res.status(400).json({ code: 'pricing_forecast_product_required' });
      const { rows } = await db.query(
        `SELECT product_ref, cost_kmf, weight_kg,
                volume_cm3 / 1000000.0 AS volume_m3, is_active
           FROM products WHERE product_ref = $1 LIMIT 1`,
        [productRef]
      );
      if (!rows[0] || rows[0].is_active !== true) {
        return res.status(404).json({ code: 'pricing_forecast_product_not_found',
          error: 'Produit actif introuvable.' });
      }
      return res.json(await forecastPreview.previewForMarket({
        market: req.workspaceMarket,
        product: rows[0],
        payload: req.body,
      }));
    } catch (error) {
      if (error instanceof forecastPreview.ForecastPreviewError) {
        return res.status(422).json({ code: error.code, error: error.message, fields: error.fields });
      }
      return handleError(error, res, next);
    }
  }
);

router.post('/market/:marketCode/price-observations', requireLocalStrategyCapability('market.observation.record'), async (req, res, next) => {
  try {
    sendAction(res, 'record_market_price_observation', await pricingMarketCorridor.recordMarketObservation({
      market: req.workspaceMarket,
      productRef: req.body && req.body.product_ref,
      body: req.body || {},
      actorId: req.user.id,
    }), 201);
  } catch (error) { handleError(error, res, next); }
});

router.post('/market/:marketCode/price-observations/:observationRef/deactivate', requireLocalStrategyCapability('market.observation.record'), async (req, res, next) => {
  try {
    sendAction(res, 'deactivate_market_price_observation', await pricingMarketCorridor.deactivateMarketObservation({
      market: req.workspaceMarket,
      observationRef: req.params.observationRef,
      actorId: req.user.id,
      reason: req.body && req.body.reason,
    }));
  } catch (error) { handleError(error, res, next); }
});

// Read-only preview of the human-entered price. No draft write and no browser market authority.
// Promo datée : même autorité que l’activation d’un prix pays. La lecture du coût reste serveur.
const promo = work => async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await work({ ...(req.body || {}), market: req.workspaceMarket, productRef: req.params.productRef, actor: req.user }));
  } catch (error) { handleError(error, res, next); }
};
router.get('/market/:marketCode/products/:productRef/promotion', requireCatalogPriceCapability('pricing.read'), requireCatalogPriceCapability('catalog.expose'), promo(input => timedPromotions.read(input)));
router.post('/market/:marketCode/products/:productRef/promotion', requireCatalogPriceCapability('pricing.activate'), requireCatalogPriceCapability('catalog.expose'), promo(input => timedPromotions.plan(input)));
router.post('/market/:marketCode/products/:productRef/promotion/cancel', requireCatalogPriceCapability('pricing.activate'), requireCatalogPriceCapability('catalog.expose'), promo(input => timedPromotions.cancel(input)));
router.put('/market/:marketCode/features/dated-promo', requireCatalogPriceCapability('pricing.read'), async (req, res, next) => {
  try {
    res.json(await featureSwitches.set(db, { actor: req.user, market: req.workspaceMarket.code, feature: timedPromotions.FEATURE, enabled: req.body && req.body.enabled }));
  } catch (error) { handleError(error, res, next); }
});

router.post('/market/:marketCode/products/:productRef/local-price/price-preview',
  requireCatalogPriceCapability('pricing.read'), async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      res.json(await pricingMarketCorridor.previewMarketPrice({
        market: req.workspaceMarket,
        productRef: req.params.productRef,
        amount: req.body && req.body.amount,
      }));
    } catch (error) { handleError(error, res, next); }
  }
);

router.get('/market/:marketCode/products/:productRef/local-price/activation-preview', requireCatalogPriceCapability('pricing.read'), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await marketLocalPriceActivation.previewLocalPriceActivation({
      market: req.workspaceMarket,
      productRef: req.params.productRef,
    }));
  } catch (error) { handleError(error, res, next); }
});

router.post('/market/:marketCode/products/:productRef/local-price', requireCatalogPriceCapability('pricing.decide'), requireMarketOperation('local_price_draft'), async (req, res, next) => {
  try {
    sendAction(res, 'set_market_local_price_draft', await marketCommercialPrice.setMarketPriceDraft({
      market: req.workspaceMarket,
      productRef: req.params.productRef,
      amount: req.body && req.body.amount,
      reason: req.body && req.body.reason,
      source: req.body && req.body.source,
      actorId: req.user.id,
    }));
  } catch (error) { handleError(error, res, next); }
});

router.post('/market/:marketCode/products/:productRef/local-price/activate', requireCatalogPriceCapability('pricing.activate'), requireCatalogPriceCapability('catalog.expose'), requireMarketOperation('local_price_activate'), async (req, res, next) => {
    try {
      const activation = await marketLocalPriceActivation.activateLocalPrice({
        market: req.workspaceMarket,
        productRef: req.params.productRef,
        actorId: req.user.id,
        reason: req.body && req.body.reason,
        source: req.body && req.body.source,
      });

      // Doctrine : un prix LOCAL_ACTIVE est le dernier geste commercial normal.
      // Il implique l'entrée au catalogue du marché. L'exposition reste une
      // projection technique distincte afin de permettre ensuite une suspension
      // explicite, mais elle n'est plus une seconde décision humaine.
      const { rows } = await db.query(
        `SELECT p.id,
                COALESCE(pme.commercial_exposure, 'DISABLED') AS commercial_exposure
           FROM products p
           LEFT JOIN product_market_exposure pme
             ON pme.product_id = p.id
            AND pme.market_id = $2::uuid
          WHERE p.product_ref = $1
          LIMIT 1`,
        [req.params.productRef, req.workspaceMarket.id]
      );
      if (!rows[0]) {
        const error = new Error('Produit introuvable après activation du prix local.');
        error.status = 404;
        error.code = 'market_price_product_not_found';
        throw error;
      }

      let catalogEntry = {
        product_id: rows[0].id,
        market_id: req.workspaceMarket.id,
        commercial_exposure: rows[0].commercial_exposure,
        already_catalogued: rows[0].commercial_exposure === 'ENABLED',
      };
      if (rows[0].commercial_exposure !== 'ENABLED') {
        catalogEntry = await marketDelegationCatalog.setExposure(db, {
          marketCode: req.workspaceMarket.code,
          actorUserId: req.user.id,
          actorRole: req.user.role,
          productId: rows[0].id,
          exposure: 'ENABLED',
        });
      }

      sendAction(res, 'activate_market_local_price', {
        ...activation,
        catalog_entry: catalogEntry,
      });
    } catch (error) { handleError(error, res, next); }
  }
);

// Atomic ACTIVE -> ACTIVE repricing: prevents a live product from dropping into
// a transient draft between the pricing decision and checkout cutover.
router.post('/market/:marketCode/products/:productRef/local-price/change-active',
  requireCatalogPriceCapability('pricing.decide'),
  requireCatalogPriceCapability('pricing.activate'),
  requireCatalogPriceCapability('catalog.expose'),
  requireMarketOperation('local_price_activate'),
  async (req, res, next) => {
    try {
      sendAction(res, 'reprice_market_local_active', await marketLocalPriceActivation.repriceActiveLocalPrice({
        market: req.workspaceMarket,
        productRef: req.params.productRef,
        amount: req.body && req.body.amount,
        expectedAmount: req.body && req.body.expected_amount,
        acknowledgedRisk: req.body && req.body.acknowledged_risk === true,
        actorId: req.user.id,
        reason: 'Décision de prix depuis le Catalogue pays',
      }));
    } catch (error) { handleError(error, res, next); }
  }
);

router.post('/market/:marketCode/products/:productRef/local-price/reset', requireCatalogPriceCapability('pricing.decide'), requireMarketOperation('local_price_reset'), async (req, res, next) => {
  try {
    sendAction(res, 'reset_market_local_price_draft', await marketCommercialPrice.resetMarketPriceDraft({
      market: req.workspaceMarket,
      productRef: req.params.productRef,
      reason: req.body && req.body.reason,
      source: req.body && req.body.source,
      actorId: req.user.id,
    }));
  } catch (error) { handleError(error, res, next); }
});

router.post('/market/:marketCode/cost-components/:key/update', requirePricingCapability('pricing.cost_component.update'), async (req, res, next) => {
  try {
    sendAction(res, 'update_market_cost_component', await workspace.updateMarketCostComponent(
      req.workspaceMarket,
      req.params.key,
      req.body || {},
      req.user
    ));
  } catch (error) { handleError(error, res, next); }
});

router.post('/market/:marketCode/cost-components/:key/toggle', requirePricingCapability('pricing.cost_component.update'), async (req, res, next) => {
  try {
    sendAction(res, 'toggle_market_cost_component', await workspace.toggleMarketCostComponent(
      req.workspaceMarket,
      req.params.key,
      req.user
    ));
  } catch (error) { handleError(error, res, next); }
});

router.post('/market/:marketCode/cost-components/:key/reset', requirePricingCapability('pricing.cost_component.reset'), async (req, res, next) => {
  try {
    sendAction(res, 'reset_market_cost_component', await workspace.resetMarketCostComponent(
      req.workspaceMarket,
      req.params.key,
      req.user
    ));
  } catch (error) { handleError(error, res, next); }
});

// Ajustements de charge structurelle (N3) — formulaire séparé côté client,
// jamais un champ éditable inline. Le marché n'est jamais accepté du corps de
// la requête : il vient exclusivement de req.workspaceMarket (résolu par
// resolveRequestedMarket ci-dessus). scope_kind est
// forcé à MARKET_DIRECT ici — un market_operator ne peut jamais écrire un
// fait GROUP (mutualisé), qui affecte tous les marchés.
router.get('/market/:marketCode/charges', requirePricingReadCapability('pricing.read'), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const { rows } = await db.query(
      `SELECT id, family, name, is_active, recurrence_period, notes,
              market_owner_id
         FROM charges
        WHERE is_active = TRUE AND (market_owner_id IS NULL OR market_owner_id = $1)
        ORDER BY market_owner_id NULLS FIRST, family, name`,
      [req.workspaceMarket.id]
    );
    res.json({ charges: rows });
  } catch (error) { handleError(error, res, next); }
});

// Create a market-owned direct reference AND its evidenced first period fact
// atomically. A market manager cannot create a GROUP pool or a fake 0-cost fact.
router.post('/market/:marketCode/structure-charges',
  requirePricingCapability('structure.event.record'), async (req,res,next) => {
    try {
      sendAction(res,'create_market_direct_structure_charge',
        await marketChargeReference.createMarketChargeAndFact(
          req.workspaceMarket,req.body || {},req.user.id),201);
    } catch(error){ handleStructureEventError(error,res,next); }
  });

// Keep the historical /description URL compatible with deployed clients.
// A market-owned reference may now update its label and note together; the
// capability and resolved market scope are identical for both operations.
router.patch('/market/:marketCode/structure-charges/:chargeId/description',
  requirePricingCapability('structure.event.record'), async (req,res,next) => {
    try {
      if (req.body && Object.prototype.hasOwnProperty.call(req.body,'name')) {
        sendAction(res,'update_market_direct_structure_details',
          await marketChargeReference.updateMarketChargeDetails(
            req.workspaceMarket,req.params.chargeId,req.body));
      } else {
        sendAction(res,'update_market_direct_structure_description',
          await marketChargeReference.updateMarketChargeDescription(
            req.workspaceMarket,req.params.chargeId,req.body?.description));
      }
    } catch(error){ handleError(error,res,next); }
  });

router.get('/market/:marketCode/structure-events', requirePricingReadCapability('pricing.read'), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const events = await pricingPeriodStructure.listStructureCostEvents({
      chargeId: req.query.charge_id || null,
      scopeKind: pricingPeriodStructure.SCOPE_KINDS.MARKET_DIRECT,
      marketId: req.workspaceMarket.id,
      limit: req.query.limit,
    });
    res.json({ events });
  } catch (error) { handleStructureEventError(error, res, next); }
});

router.post('/market/:marketCode/structure-events', requirePricingCapability('structure.event.record'), async (req, res, next) => {
  try {
    const body = req.body || {};
    const event = await pricingPeriodStructure.recordStructureCostEvent(
      {
        ...body,
        scope_kind: pricingPeriodStructure.SCOPE_KINDS.MARKET_DIRECT,
        market_id: req.workspaceMarket.id,
      },
      req.user.id
    );
    sendAction(res, 'record_structure_cost_event', event, 201);
  } catch (error) { handleStructureEventError(error, res, next); }
});

function handleStructureEventError(error, res, next) {
  const message = String(error && error.message || '');
  if (message === 'charge not found') {
    return res.status(404).json({ error: 'Charge introuvable', code: 'structure_event_charge_not_found' });
  }
  if (message === 'market not found or inactive') {
    return res.status(404).json({ error: 'Marché introuvable ou inactif', code: 'market_not_found' });
  }
  if (message === 'adjusted event not found') {
    return res.status(404).json({ error: 'Fait à corriger introuvable', code: 'structure_event_not_found' });
  }
  if (
    message.endsWith('is required')
    || message.includes('must be')
    || message.includes('length must be')
    || message.includes('invalid')
    || message.includes('cannot')
    || message.includes('requires')
    || message.includes('inconsistent')
  ) {
    return res.status(400).json({ error: message, code: 'structure_event_invalid' });
  }
  return handleError(error, res, next);
}

// Global Pricing remains a distinct central authority. A market_operator can
// never fall through to these routes because the role guard is admin-only.
router.use(authenticate, requireRole(['admin']), requirePricingGlobalAuthority, rejectBrowserAuthority);

router.get('/cost-centers', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await readCostCenters(req.user, { marketCode: null, periodStart: req.query.periodStart }));
  } catch (error) { handleError(error, res, next); }
});

router.post('/cost-centers/close-period', async (req,res,next) => {
  try {
    const result=await closeGroupPeriod(req.user,req.body);
    res.set('Cache-Control','private, no-store');
    res.status(result.outcome==='closed'?201:200).json(result);
  } catch(error) { handleError(error,res,next); }
});

router.post('/cost-centers/posts/:postId/budget-revisions', reviseCostCenterBudget);
router.post('/cost-centers/posts/:postId/commitments',openCostCommitment);
router.post('/cost-centers/commitments/:commitmentId/movements',recordCommitmentMovement);
router.post('/cost-centers/posts/:postId/actuals',recordCostPostActual);
router.post('/cost-centers/families/:familyId/posts',createCostReferencePost);
router.post('/cost-centers/initialize',initializeEconomicReferences);
router.post('/cost-centers/references',configureCostReference);
router.post('/cost-centers/reference-labels',renameCostReferenceLabel);
router.post('/cost-centers/posts/:postId/reference',updateCostReferencePost);
router.post('/cost-centers/reference-lifecycle',changeCostLifecycle);

// Ajustements de charge structurelle mutualisée (N3, scope GROUP) — admin
// only : un fait GROUP affecte la quote-part de tous les marchés à la fois,
// jamais un seul. market_id est toujours forcé à null ici, quel que soit le
// corps envoyé — server_market_scope_is_authority.
router.get('/structure-events', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const events = await pricingPeriodStructure.listStructureCostEvents({
      chargeId: req.query.charge_id || null,
      scopeKind: pricingPeriodStructure.SCOPE_KINDS.GROUP,
      limit: req.query.limit,
    });
    res.json({ events });
  } catch (error) { handleStructureEventError(error, res, next); }
});

router.post('/structure-events', async (req, res, next) => {
  try {
    const body = req.body || {};
    const event = await pricingPeriodStructure.recordStructureCostEvent(
      {
        ...body,
        scope_kind: pricingPeriodStructure.SCOPE_KINDS.GROUP,
        market_id: null,
      },
      req.user.id
    );
    sendAction(res, 'record_structure_cost_event', event, 201);
  } catch (error) { handleStructureEventError(error, res, next); }
});

// Attribution des faits GROUP aux marchés (journal append-only). Admin à
// autorité globale uniquement : l'acteur vient de la session, l'identifiant du
// fait du chemin, jamais du corps. Les politiques d'allocation sont explicites,
// versionnées et sourcées ; chaque attribution en conserve un snapshot.
const ATTRIBUTION_ERRORS = Object.freeze({
  INVALID_INPUT: [400, 'market_cost_attribution_invalid'],
  EVENT_NOT_FOUND: [404, 'structure_event_not_found'],
  EVENT_NOT_GROUP: [422, 'market_cost_attribution_event_not_attributable'],
  EVENT_NOT_ACCRUAL: [422, 'market_cost_attribution_event_not_attributable'],
  EVENT_ALREADY_ADJUSTED: [409, 'market_cost_attribution_event_adjusted'],
  NO_ACTIVE_ATTRIBUTION: [409, 'market_cost_attribution_none_active'],
  CONSERVATION_FAILURE: [422, 'market_cost_attribution_conservation_failure'],
});

function handleAttributionError(error, res, next) {
  const mapped = error instanceof marketCostAttribution.MarketCostAttributionError
    ? ATTRIBUTION_ERRORS[error.code]
    : null;
  if (mapped) return res.status(mapped[0]).json({ error: error.message, code: mapped[1] });
  return handleStructureEventError(error, res, next);
}

function sendAttributionResult(res, action, result) {
  const { OUTCOMES } = marketCostAttribution;
  if (result.outcome === OUTCOMES.NOT_DECISIONAL) {
    return res.status(422).json({
      ok: false,
      action,
      code: 'market_cost_attribution_not_decisional',
      result,
    });
  }
  const written = result.written && result.written.length > 0;
  return sendAction(res, action, result, written ? 201 : 200);
}

router.get('/structure-events/:eventId/attributions', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json(await marketCostAttribution.listEventAttributions({ eventId: req.params.eventId }));
  } catch (error) { handleAttributionError(error, res, next); }
});

router.post('/structure-events/:eventId/attributions', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const result = await marketCostAttribution.attributeGroupEvent({
      eventId: req.params.eventId,
      actorId: req.user.id,
      policies: (req.body || {}).policies,
    });
    sendAttributionResult(res, 'attribute_group_structure_event', result);
  } catch (error) { handleAttributionError(error, res, next); }
});

router.post('/structure-events/:eventId/attributions/reverse', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const result = await marketCostAttribution.reverseAttributions({
      eventId: req.params.eventId,
      actorId: req.user.id,
      reason: (req.body || {}).reason,
    });
    sendAttributionResult(res, 'reverse_group_structure_event_attributions', result);
  } catch (error) { handleAttributionError(error, res, next); }
});

router.post('/structure-events/:eventId/attributions/correct', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const body = req.body || {};
    const result = await marketCostAttribution.correctGroupEventAttribution({
      eventId: req.params.eventId,
      actorId: req.user.id,
      policies: body.policies,
      reason: body.reason,
    });
    sendAttributionResult(res, 'correct_group_structure_event_attribution', result);
  } catch (error) { handleAttributionError(error, res, next); }
});

router.get('/', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await workspace.buildWorkspace({ focusProductRef: req.query.product_ref || null }));
  } catch (error) { handleError(error, res, next); }
});

router.post('/simulate', async (req, res, next) => {
  try { sendAction(res, 'simulate', await workspace.simulate(req.body || {})); }
  catch (error) { handleError(error, res, next); }
});

router.post('/simulate-impact', async (req, res, next) => {
  try { sendAction(res, 'simulate_impact', await workspace.simulateImpact(req.body || {})); }
  catch (error) { handleError(error, res, next); }
});

router.post('/flow', async (req, res, next) => {
  try { sendAction(res, 'flow', await workspace.flow(req.body || {})); }
  catch (error) { handleError(error, res, next); }
});

router.post('/products/:productRef/apply-price', async (req, res, next) => {
  try { sendAction(res, 'apply_price', await workspace.applyPrice(req.params.productRef, req.body || {}, req.user)); }
  catch (error) { handleError(error, res, next); }
});

router.get('/strategy', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await workspace.getStrategy({ product_ref: req.query.product_ref, category: req.query.category }));
  } catch (error) { handleError(error, res, next); }
});

router.post('/strategy/apply', async (req, res, next) => {
  try { sendAction(res, 'apply_strategy', await workspace.applyStrategy(req.body || {}, req.user)); }
  catch (error) { handleError(error, res, next); }
});

router.post('/competitors', async (req, res, next) => {
  try { sendAction(res, 'create_competitor', await workspace.addCompetitor(req.body || {}), 201); }
  catch (error) { handleError(error, res, next); }
});

router.post('/competitors/:competitorRef/deactivate', async (req, res, next) => {
  try { sendAction(res, 'deactivate_competitor', await workspace.deactivateCompetitor(req.params.competitorRef)); }
  catch (error) { handleError(error, res, next); }
});

router.post('/cost-components', async (req, res, next) => {
  try { sendAction(res, 'create_cost_component', await workspace.createCostComponent(req.body || {}, req.user), 201); }
  catch (error) { handleError(error, res, next); }
});

router.post('/cost-components/:key/update', async (req, res, next) => {
  try { sendAction(res, 'update_cost_component', await workspace.updateCostComponent(req.params.key, req.body || {}, req.user)); }
  catch (error) { handleError(error, res, next); }
});

router.post('/cost-components/:key/toggle', async (req, res, next) => {
  try { sendAction(res, 'toggle_cost_component', await workspace.toggleCostComponent(req.params.key, req.user)); }
  catch (error) { handleError(error, res, next); }
});

router._decorateMarketDecision = decorateMarketDecision;
router._projectedDaysToBreakEven = marketDecisionProjection._projectDays;

module.exports = router;