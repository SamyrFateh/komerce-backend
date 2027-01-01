/**
 * @komerce-arch
 * @role          admin-market-control-plane-api
 * @domain        market-control-plane
 * @layer         route
 * @criticality   medium
 * @inputs        central admin actor, canonical market code in path
 * @outputs       market list/control view, provisioning/reprovisioning/lifecycle and assignment-status mutations, exit-readiness read, central authority overview
 * @depends       services/fx-authority.js, services/market-payment-provider-config-service.js, db.js, middleware/auth.js, services/market-control-plane.js, services/market-delivery-proof-service.js, services/central-authority.js, services/market-team-mode-service.js
 * @used-by       bootstrap/api-routes.js
 * @used-by-note  central admin workspace
 * @db-read       none
 * @db-write      none
 * @db-write-via:market-delivery-proof-service market_delivery_attestations, market_delegation_audit
 * @db-write-via:market-transport-sale-rate-command market_transport_sale_rates, market_delegation_audit
 * @db-write-via:market-provisioning-service markets, market_operating_assignments, assignment_capability_ceiling, assignment_memberships, membership_capabilities, market_cash_control_policies, market_payment_providers, relais
 * @db-write-via:market-lifecycle-service markets
 * @db-write-via:market-team-mode-service market_team_modes, solo_operation_reviews, market_delegation_audit
 * @db-write-via:market-delegation-service market_delegation_audit, assignment_memberships, membership_capabilities
 * @db-write-via:market-scope-projector operator_market_scopes
 * @db-read-via:market-control-plane markets, market_operating_assignments, assignment_memberships, membership_capabilities, assignment_capability_ceiling, market_payment_providers, market_cash_control_policies, relais, market_delivery_attestations, orders
 * @db-read-via:market-transport-sale-rate-command market_transport_sale_rates, markets
 * @db-txn        explicit for mutation routes
 * @doctrine      control_plane_orchestrates_owned_writers, central_by_role_declared, no_second_authorization_engine
 * @impact-areas  market-delegation, market, authorization
 * @version       2026-10-v1
 */
'use strict';

const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticate, requireRole } = require('../middleware/auth');
const controlPlane = require('../services/market-control-plane');
const deliveryProof = require('../services/market-delivery-proof-service');
const transportSale = require('../services/market-transport-sale-rate-command');
const centralAuthority = require('../services/central-authority');
const teamMode = require('../services/market-team-mode-service');
const { paymentOptions } = require('../services/market-payment-provider-config-service');
const { MINOR_UNITS } = require('../services/fx-authority');
const delegation = require('../services/market-delegation-service');
const {requestArgs:centralMarketArgs,executeCentralMarketOperation,readCentralMarketOperation}=require('../services/central-market-operation-service');
const { updateMarketStorefront } = require('../services/market-lifecycle-service');
const { provisionMarket, reprovisionMarket, completeMarketTimezone, setMarketLifecycle, setAssignmentLifecycle, leadTransferOptions, readOperatingLeadRecovery, replaceOperatingLead } = require('../services/market-provisioning-service');

// Vue centrale par rôle (Q4 du chantier) : déclarée ici, jamais implicite.
function checkManagementActor(req, res, next) {
  const expected = req.get('X-Delegation-Actor');
  if (expected !== undefined && expected !== String(req.user.id)) {
    return res.status(403).json({ error: 'Acteur de gestion modifié.', code: 'MANAGEMENT_ACTOR_CHANGED' });
  }
  return next();
}
const centralAdmin = [authenticate, requireRole(['admin']), checkManagementActor];

const {guardPreparedWrite}=require('../services/management-preparation-fence');
async function withTransaction(work,preparedRequest) {
  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    if(preparedRequest)await guardPreparedWrite(client,preparedRequest);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) { /* preserve original */ }
    throw error;
  } finally {
    client.release();
  }
}

function sendKnownError(res, error) {
  if (!error || !error.code || !error.status) return false;
  res.status(error.status).json({ error: error.message, code: error.code });
  return true;
}

router.post('/', ...centralAdmin, async (req, res, next) => {
  try {
    const body = req.body || {};
    const result = await withTransaction(client=>executeCentralMarketOperation(client,centralMarketArgs(req,'provision',body.central_referent_user_id,body.code),()=>provisionMarket(client, {
      actorUserId: req.user.id,
      code: body.code,
      name: body.name,
      currency: body.currency,
      minorUnit: body.minor_unit,
      businessTimezone: body.business_timezone ?? null,
      storefrontTexts: body.storefront_texts || {},
      centralReferentUserId: body.central_referent_user_id,
      financialLimits: body.financial_limits || {},
      lead: body.lead || {},
      paymentProvider: body.payment_provider || null,
      centralCollectionModes: body.central_collection_modes ?? null,
      cashPolicy: body.cash_policy || null,
      initialRelais: body.initial_relais || null,
      correlationId: req.headers['x-correlation-id'] ? String(req.headers['x-correlation-id']).slice(0, 200) : null,
    })),req);
    res.status(201).json(result);
  } catch (error) {
    if (!sendKnownError(res, error)) next(error);
  }
});

router.post('/:marketCode/reprovision', ...centralAdmin, async (req, res, next) => {
  try {
    const body = req.body || {};
    // An explicit, closed operation reuses the guarded preparation command.
    // Default behavior is unchanged for historical reprovision callers.
    if (Object.prototype.hasOwnProperty.call(body,'operation')) {
      if (body.operation !== 'complete_timezone' ||
          Object.keys(body).some(key=>!['operation','business_timezone'].includes(key))) {
        return res.status(400).json({code:'MARKET_PREPARATION_OPERATION_INVALID',error:'Opération de préparation invalide.'});
      }
      const result=await withTransaction(client=>executeCentralMarketOperation(client,centralMarketArgs(req,'timezone',body.business_timezone),()=>completeMarketTimezone(client,{
        marketCode:req.params.marketCode,businessTimezone:body.business_timezone,actorUserId:req.user.id,
        correlationId:req.headers['x-correlation-id'] ? String(req.headers['x-correlation-id']).slice(0,200) : null,
      })),req);
      return res.json(result);
    }
    const result = await withTransaction(client=>executeCentralMarketOperation(client,centralMarketArgs(req,'reprovision',body.central_referent_user_id),()=>reprovisionMarket(client, {
      actorUserId: req.user.id,
      marketCode: req.params.marketCode,
      businessTimezone: body.business_timezone ?? null,
      centralReferentUserId: body.central_referent_user_id,
      financialLimits: body.financial_limits || {},
      lead: body.lead || {},
      paymentProvider: body.payment_provider || null,
      centralCollectionModes: body.central_collection_modes ?? null,
      cashPolicy: body.cash_policy || null,
      initialRelais: body.initial_relais || null,
      correlationId: req.headers['x-correlation-id'] ? String(req.headers['x-correlation-id']).slice(0, 200) : null,
    })),req);
    res.status(201).json(result);
  } catch (error) {
    if (!sendKnownError(res, error)) next(error);
  }
});

// Central admin edits only public editorial fields; the canonical market
// writer owns markets.storefront_texts, delegation audit owns the evidence.
router.put('/:marketCode/storefront', ...centralAdmin, async (req, res, next) => {
  try {
    const result = await withTransaction(async client => {
      const edit = await updateMarketStorefront(client, {
        marketCode: req.params.marketCode,
        storefrontTexts: req.body && req.body.storefront_texts,
      });
      if (edit.changed) {
        await delegation.audit(client, {
          actorUserId: req.user.id,
          marketId: edit.before.id,
          action: 'MARKET_STOREFRONT_UPDATED',
          before: edit.before.storefront_texts,
          after: edit.after.storefront_texts,
          correlationId: req.headers['x-correlation-id']
            ? String(req.headers['x-correlation-id']).slice(0, 200) : null,
        });
      }
      return { changed: edit.changed, market: { code: edit.after.code, storefront_texts: edit.after.storefront_texts } };
    });
    res.json(result);
  } catch (error) {
    if (!sendKnownError(res, error)) next(error);
  }
});

router.post('/:marketCode/lifecycle', ...centralAdmin, async (req, res, next) => {
  try {
    const result = await withTransaction(client=>executeCentralMarketOperation(client,centralMarketArgs(req,'lifecycle',req.body?.status),()=>setMarketLifecycle(client, {
      actorUserId: req.user.id,
      marketCode: req.params.marketCode,
      targetStatus: req.body && req.body.status,
      correlationId: req.headers['x-correlation-id'] ? String(req.headers['x-correlation-id']).slice(0, 200) : null,
    })),req);
    res.json(result);
  } catch (error) {
    if (!sendKnownError(res, error)) next(error);
  }
});

// Attestation centrale de livrabilité (liaison + tarif + preuve documentaire), révocable, auditée.
router.post('/:marketCode/delivery-attestations', ...centralAdmin, async (req, res, next) => {
  try {
    const body = req.body || {};
    const result = await withTransaction(client=>executeCentralMarketOperation(client,centralMarketArgs(req,'attest',body.carrier_id),()=>deliveryProof.attestDelivery(client, {
      actorUserId: req.user.id,
      marketCode: req.params.marketCode,
      carrierId: body.carrier_id,
      mode: body.mode,
      originRef: body.origin_ref,
      freightRate: body.freight_rate,
      rateCurrency: body.rate_currency,
      rateUnit: body.rate_unit,
      transitDays: body.transit_days,
      evidenceRef: body.evidence_ref,
      validUntil: body.valid_until,
      correlationId: req.headers['x-correlation-id'] ? String(req.headers['x-correlation-id']).slice(0, 200) : null,
    })),req);
    res.status(201).json(result);
  } catch (error) {
    if (!sendKnownError(res, error)) next(error);
  }
});

router.post('/:marketCode/delivery-attestations/:attestationId/revoke', ...centralAdmin, async (req, res, next) => {
  try {
    const result = await withTransaction(client=>executeCentralMarketOperation(client,centralMarketArgs(req,'revoke',req.params.attestationId),()=>deliveryProof.revokeDeliveryAttestation(client, {
      actorUserId: req.user.id,
      attestationId: req.params.attestationId,
      marketCode: req.params.marketCode,
      reason: req.body && req.body.reason,
      correlationId: req.headers['x-correlation-id'] ? String(req.headers['x-correlation-id']).slice(0, 200) : null,
    })),req);
    res.json(result);
  } catch (error) {
    if (!sendKnownError(res, error)) next(error);
  }
});

router.post('/:marketCode/assignment/status', ...centralAdmin, async (req, res, next) => {
  try {
    const result = await withTransaction(client=>executeCentralMarketOperation(client,centralMarketArgs(req,'assignment',req.body?.status),()=>setAssignmentLifecycle(client, {
      actorUserId: req.user.id,
      marketCode: req.params.marketCode,
      targetStatus: req.body && req.body.status,
      reason: req.body && req.body.reason,
      correlationId: req.headers['x-correlation-id'] ? String(req.headers['x-correlation-id']).slice(0, 200) : null,
    })),req);
    res.json(result);
  } catch (error) {
    if (!sendKnownError(res, error)) next(error);
  }
});

router.get('/:marketCode/exit-readiness', ...centralAdmin, async (req, res, next) => {
  try {
    res.json(await controlPlane.getExitReadiness(db, req.params.marketCode));
  } catch (error) {
    if (!sendKnownError(res, error)) next(error);
  }
});

router.get('/', ...centralAdmin, async (req, res, next) => {
  try {
    res.json({ markets: await controlPlane.listMarkets(db) });
  } catch (error) {
    if (!sendKnownError(res, error)) next(error);
  }
});

// « Seul » ou « En équipe » : réglage par marché, et gestes sensibles menés par une seule personne.
router.get('/team-modes', ...centralAdmin, async (req, res, next) => {
  try { res.set('Cache-Control', 'private, no-store').json(await teamMode.overview(db)); }
  catch (error) { if (!sendKnownError(res, error)) next(error); }
});
router.put('/:marketCode/team-mode', ...centralAdmin, async (req, res, next) => {
  try { res.json(await withTransaction(client => teamMode.setMode(client, { marketCode: req.params.marketCode, mode: req.body?.mode, actor: req.user }))); }
  catch (error) { if (!sendKnownError(res, error)) next(error); }
});
router.post('/solo-operations/review', ...centralAdmin, async (req, res, next) => {
  try { res.json(await teamMode.review(db, { kind: req.body?.kind, refId: req.body?.ref_id, actor: req.user })); }
  catch (error) { if (!sendKnownError(res, error)) next(error); }
});

// Autorité centrale (lecture seule) : qui détient une autorisation explicite active, par domaine.
router.get('/central-authority', ...centralAdmin, async (req, res, next) => {
  try {
    res.json({ ...(await centralAuthority.overview(db)), payment_options: paymentOptions(), currency_options: Object.entries(MINOR_UNITS).map(([code,minor_unit])=>({code,minor_unit})) });
  } catch (error) {
    if (!sendKnownError(res, error)) next(error);
  }
});

// Tarifs commerciaux de transport (prix client, jamais coût du corridor), lisibles avec historique.
router.get('/:marketCode/transport-sale-rates', ...centralAdmin, async (req, res, next) => {
  try {
    const includeHistory = req.query.history === '1';
    res.json(await transportSale.listSaleRates(db, { marketCode: req.params.marketCode, includeHistory }));
  } catch (error) {
    if (!sendKnownError(res, error)) next(error);
  }
});

// Une modification crée une nouvelle version ; l'ancienne est révoquée et l'audit
// est écrit dans la MÊME transaction. Seul l'admin central peut l'effectuer.
router.put('/:marketCode/transport-sale-rates/:rateKey', ...centralAdmin, async (req, res, next) => {
  try {
    const body = req.body || {};
    const result = await withTransaction(client => transportSale.setSaleRate(client, {
      marketCode: req.params.marketCode,
      rateKey: req.params.rateKey,
      ratePerKg: body.rate_per_kg,
      currency: body.currency,
      evidenceRef: body.evidence_ref,
      reason: body.reason,
      actorUserId: req.user.id,
      correlationId: req.headers['x-correlation-id'],
    }));
    res.status(result.changed ? 201 : 200).json(result);
  } catch (error) {
    if (!sendKnownError(res, error)) next(error);
  }
});

router.get('/:marketCode/control-plane', ...centralAdmin, async (req, res, next) => {
  try {
    if(req.get('X-Recovery-Market-Operation')!==undefined){
      const recovery=await withTransaction(client=>readCentralMarketOperation(client,centralMarketArgs(req,req.get('X-Recovery-Market-Operation'),req.get('X-Recovery-Market-Selection'))));
      res.set('Cache-Control','private, no-store');return res.json(recovery);
    }
    if(req.get('X-Recovery-Lead-From')!==undefined||req.get('X-Recovery-Lead-To')!==undefined){
      const recovery=await withTransaction(client=>readOperatingLeadRecovery(client,{marketCode:req.params.marketCode,actorUserId:req.user.id,actorRole:req.user.role,expectedActor:req.get('X-Delegation-Actor'),correlationId:req.get('X-Correlation-Id'),expectedAssignment:req.get('X-Delegation-Assignment'),fromMembershipId:req.get('X-Recovery-Lead-From'),toMembershipId:req.get('X-Recovery-Lead-To')}));
      res.set('Cache-Control','private, no-store');
      return res.json(recovery);
    }
    if(req.get('X-Delegation-Actor')!==undefined){
      const control=await controlPlane.getControlPlane(db,req.params.marketCode);
      const leadTransfer=await leadTransferOptions(db,{marketCode:req.params.marketCode,actorUserId:req.user.id,actorRole:req.user.role});
      res.set('Cache-Control','private, no-store');
      return res.json({...control,lead_transfer:leadTransfer});
    }
    res.json(await controlPlane.getControlPlane(db, req.params.marketCode));
  } catch (error) {
    if (!sendKnownError(res, error)) next(error);
  }
});

router.post('/:marketCode/assignment/replace-lead', ...centralAdmin, async (req, res, next) => {
  try {
    const result=await withTransaction(client=>replaceOperatingLead(client,{marketCode:req.params.marketCode,actorUserId:req.user.id,actorRole:req.user.role,
      expectedActor:req.get('X-Delegation-Actor'),correlationId:req.get('X-Correlation-Id'),body:req.body}),req);
    res.set('Cache-Control','private, no-store');
    res.json(result);
  }catch(error){if(!sendKnownError(res,error))next(error);}
});

module.exports = router;
