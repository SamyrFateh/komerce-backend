/**
 * @komerce-arch
 * @role          canonical-shipping-customs-workspace-route
 * @domain        admin-dashboard
 * @layer         route
 * @criticality   high
 * @inputs        authenticated_operator, requested_market_code, workspace_action
 * @outputs       authorized_shipping_customs_projection, authorized_domain_mutations
 * @depends       db, middleware/auth, middleware/require-market-delegated-capability, middleware/require-dashboard-global-authority, services/shipping-customs-workspace
 * @used-by       bootstrap/api-routes.js
 * @db-read       markets, market_operating_assignments, assignment_memberships, membership_capabilities, assignment_capability_ceiling, dashboard_global_access_grants, international_shipments
 * @db-write      none
 * @db-txn        none
 * @doctrine      workspace_single_market_action_context, capability_is_the_authority_not_role, client_market_id_forbidden, workspace_role_least_privilege
 * @impact-areas  admin-dashboard, logistics, customs, market-authorization
 * @version       2026-10-d1
 */

'use strict';

const express = require('express');
const db = require('../db');
const { authenticate, requireRole } = require('../middleware/auth');
const { hasDashboardGlobalAuthority } = require('../middleware/require-dashboard-global-authority');
const { requireMarketDelegatedCapability } = require('../middleware/require-market-delegated-capability');
const { resolveAuthorization } = require('../services/market-delegation-service');
const { resolveReadAuthority } = require('../services/market-delegation-read-authority');
const workspace = require('../services/shipping-customs-workspace');
const journey = require('../services/international-shipment-journey');
const taskLeases = require('../services/hub-task-leases');
const custodyScans = require('../services/hub-box-custody-scans');
const internationalN1 = require('../services/international-n1-reconciliation');
const log = require('../utils/logger').child({ module: 'admin-shipping-customs-workspace' });

const router = express.Router();
const MARKET_CODE = /^[A-Z]{2}$/;
// Responsable pays : lecture/supervision strictement market-scoped.
// Le transit ne lui est pas accordé ; la douane l'est par capability déléguée, jamais implicitement.
const requireWorkspaceReadRole = requireRole(['admin', 'agent_hub', 'agent_transitaire', 'market_operator']);
const requireTransitAction = requireRole(['admin', 'agent_hub', 'agent_transitaire']);
const requireCustomsAction = requireRole(['admin']);
// Dédouanement : admin, ou responsable de CE marché avec customs.clear (dossier, droits, mainlevée, livraison locale).
const requireCustomsClearRole = requireRole(['admin', 'market_operator']);
const requireStageRole = requireRole(['admin', 'agent_hub', 'agent_transitaire', 'market_operator']);

// D1 Market Control Plane : operator_market_scopes n'est plus une autorité
// de ce workspace. Hors autorité dashboard globale explicite, toute lecture
// prouve logistics.read sur le marketCode serveur. agent_transitaire doit en
// plus prouver execution.transit.confirm pour confirmer un transit.
const requireLogisticsRead = requireMarketDelegatedCapability('logistics.read', { audit: false });
const requireTransitExecution = requireMarketDelegatedCapability('execution.transit.confirm');
const requireCustomsClearCapability = requireMarketDelegatedCapability('customs.clear');
function requireClearForOperator(req, res, next) {
  if (req.user && req.user.role === 'market_operator') return requireCustomsClearCapability(req, res, next);
  return next();
}

// Doctrine « Hub central multi-marchés sans attribution manuelle des marchés » (cf. admin-operations-workspace) :
// agent_hub et agent_transitaire accèdent à ce workspace sur tout marché ACTIF sans membership. Cette garde ne donne
// QUE la lecture du workspace et les gestes de transit (requireTransitAction + ordre des étapes du journey) ; les gestes
// coûts/clôture restent requireCustomsAction (admin).
const { CENTRAL_TRANSIT_ROLES } = require('../config/central-transit-roles');
function isCentralTransitAccess(req) {
  return Boolean(req.user && CENTRAL_TRANSIT_ROLES.includes(req.user.role)
    && req.workspaceMarket && req.workspaceMarket.lifecycle_status === 'ACTIVE');
}

async function requireMarketOperatorLogisticsRead(req, res, next) {
  try {
    const authz = await resolveReadAuthority(resolveAuthorization, db, {
      userId: req.user.id, marketCode: req.workspaceMarket.code,
      primaryCapability: 'logistics.read', fallbackCapability: 'operations.read',
    });
    if (String(authz.market_id) !== String(req.workspaceMarket.id)) {
      return res.status(403).json({ error: 'Marché hors périmètre.', code: 'MARKET_SCOPE_DENIED' });
    }
    return next();
  } catch (error) {
    if (error && error.status) return res.status(error.status).json({ error: error.message, code: error.code });
    return next(error);
  }
}

function requireWorkspaceMarketAccess(req, res, next) {
  if (isCentralTransitAccess(req)) {
    req.workspaceCentralTransit = true;
    return next();
  }
  // A1 applies to reads only; the existing write gate below is unchanged.
  if (req.method === 'GET' && req.user?.role === 'admin') { req.workspaceGlobalAuthority = true; return next(); }
  if (req.method === 'GET' && req.user?.role === 'market_operator') return requireMarketOperatorLogisticsRead(req, res, next);
  return hasDashboardGlobalAuthority(req.user && req.user.id)
    .then(globalAllowed => {
      if (globalAllowed) {
        req.workspaceGlobalAuthority = true;
        return next();
      }
      return req.user.role === 'market_operator'
        ? requireMarketOperatorLogisticsRead(req, res, next)
        : requireLogisticsRead(req, res, next);
    })
    .catch(next);
}

function requireTransitExecutionForTransitaire(req, res, next) {
  if (!req.user || req.user.role !== 'agent_transitaire') return next();
  if (req.workspaceCentralTransit) return next();
  return requireTransitExecution(req, res, next);
}

function rejectClientMarketAuthority(req, res, next) {
  const query = req.query || {};
  const body = req.body || {};
  if (
    Object.prototype.hasOwnProperty.call(query, 'market_id') ||
    Object.prototype.hasOwnProperty.call(query, 'marketId') ||
    Object.prototype.hasOwnProperty.call(body, 'market_id') ||
    Object.prototype.hasOwnProperty.call(body, 'marketId')
  ) {
    return res.status(400).json({
      error: 'market_id client interdit — le marché est résolu depuis la route et les grants serveur',
      code: 'client_market_id_forbidden',
    });
  }
  return next();
}

async function resolveRequestedMarket(req, res, next) {
  const code = String(req.params.marketCode || '').trim().toUpperCase();
  if (!MARKET_CODE.test(code)) {
    return res.status(400).json({ error: 'Code marché invalide', code: 'invalid_market_code' });
  }

  try {
    const { rows } = await db.query(
      `SELECT id, code, name, currency, lifecycle_status
         FROM markets
        WHERE code = $1
          AND is_active = TRUE
        LIMIT 1`,
      [code]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Marché introuvable ou inactif', code: 'market_not_found' });
    }
    req.workspaceMarket = rows[0];
    return next();
  } catch (err) {
    return next(err);
  }
}


function actionActor(req) {
  return {
    id: req.user && req.user.id,
    role: req.user && req.user.role,
    full_name: req.user && req.user.full_name,
    email: req.user && req.user.email,
  };
}

function leaseActor(req) {return {...actionActor(req),taskSession:req.get('X-Hub-Task-Session')};}

function sendWorkspaceError(err, res, next) {
  if (err instanceof workspace.ShippingCustomsWorkspaceError) {
    return res.status(err.status || 400).json({ error: err.message, code: err.code });
  }
  if (err && Number.isInteger(err.status) && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: err.message, code: err.code || 'workspace_action_rejected' });
  }
  return next(err);
}

router.use(
  '/market/:marketCode',
  authenticate,
  requireWorkspaceReadRole,
  rejectClientMarketAuthority,
  resolveRequestedMarket,
  requireWorkspaceMarketAccess
);

router.get('/market/:marketCode', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    const payload = await workspace.buildWorkspace({ market: req.workspaceMarket });
    return res.json(payload);
  } catch (err) {
    log.error({ err, market: req.workspaceMarket && req.workspaceMarket.code }, '[shipping-customs-workspace] read failed');
    return sendWorkspaceError(err, res, next);
  }
});

router.post('/market/:marketCode/parcels/:reference/confirm-transit', requireTransitAction, requireTransitExecutionForTransitaire, async (req, res, next) => {
  try {
    const result = await workspace.confirmTransit(
      req.params.reference,
      req.workspaceMarket,
      actionActor(req),
      req.body && req.body.notes,
      req.body
    );
    return res.json({ ok: true, action: 'confirm_transit', result });
  } catch (err) {
    return sendWorkspaceError(err, res, next);
  }
});

/** L'opérateur saisit dans la monnaie de son marché ; le grand livre garde des KMF, convertis par l'autorité de change (parité fixe KMF/XAF). */
async function inLedger(body, field, ledgerField, market) {
  if (body[field] === undefined) return body;
  const currency = String(body.currency || '').trim().toUpperCase(), amount = String(body[field] ?? '').trim();
  if (currency !== market?.currency) throw new journey.JourneyError(400, 'CUSTOMS_CURRENCY_INVALID', 'Le montant se saisit dans la monnaie du marché.');
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(amount)) throw new journey.JourneyError(400, 'CUSTOMS_AMOUNT_INVALID', 'Montant invalide.');
  const { [field]: _amount, currency: _currency, ...rest } = body;
  const ledger = currency === 'KMF' ? amount : (await require('../services/fx-authority').convert({ amount, from: currency, to: 'KMF' })).amount_text;
  return { ...rest, [ledgerField]: field === 'cif_value' ? Number(ledger) : ledger, ...(currency === 'KMF' ? {} : { native: { amount, currency } }) };
}

router.post('/market/:marketCode/customs/shipments', requireCustomsClearRole, requireClearForOperator, async (req, res, next) => {
  try {
    const result = await workspace.createCustomsShipment(await inLedger(req.body || {}, 'cif_value', 'cif_value_kmf', req.workspaceMarket), req.workspaceMarket, actionActor(req));
    return res.status(201).json({ ok: true, action: 'create_customs_shipment', result });
  } catch (err) {
    return sendWorkspaceError(err, res, next);
  }
});

router.post('/market/:marketCode/customs/shipments/:reference/update', requireCustomsAction, async (req, res, next) => {
  try {
    const result = await workspace.updateCustomsShipment(req.params.reference, req.body || {}, req.workspaceMarket, actionActor(req));
    return res.json({ ok: true, action: 'update_customs_shipment', result });
  } catch (err) {
    return sendWorkspaceError(err, res, next);
  }
});

router.post('/market/:marketCode/customs/shipments/:reference/declare', requireCustomsAction, async (req, res, next) => {
  try {
    const result = await workspace.declareCustomsShipment(
      req.params.reference,
      req.body || {},
      req.workspaceMarket,
      actionActor(req)
    );
    return res.json({ ok: true, action: 'declare_customs_shipment', result });
  } catch (err) {
    return sendWorkspaceError(err, res, next);
  }
});

// G6-E « retenu en douane » : déclaré par transitaire (central), responsable marché de CE marché (hub.supervise) ou admin.
const requireHoldDeclareRole = requireRole(['admin', 'agent_transitaire', 'market_operator']);
// Mainlevée : responsable marché de CE marché (hub.supervise prouvé sur le marché de la route) ou admin ; jamais le transitaire.
const requireHoldReleaseRole = requireRole(['admin', 'market_operator']);
const requireMarketSupervise = requireMarketDelegatedCapability('hub.supervise');
function requireSuperviseForOperator(req, res, next) {
  if (req.user && req.user.role === 'market_operator') return requireMarketSupervise(req, res, next);
  return next();
}

router.post('/market/:marketCode/customs/shipments/:reference/hold', requireHoldDeclareRole, requireSuperviseForOperator, async (req, res, next) => {
  try {
    const result = await workspace.holdCustomsShipment(req.params.reference, req.body || {}, req.workspaceMarket, actionActor(req));
    return res.status(201).json({ ok: true, action: 'hold_customs_shipment', result });
  } catch (err) {
    return sendWorkspaceError(err, res, next);
  }
});

router.post('/market/:marketCode/customs/shipments/:reference/release', requireHoldReleaseRole, requireSuperviseForOperator, async (req, res, next) => {
  try {
    const result = await workspace.releaseCustomsShipment(req.params.reference, req.body || {}, req.workspaceMarket, actionActor(req));
    return res.json({ ok: true, action: 'release_customs_shipment', result });
  } catch (err) {
    return sendWorkspaceError(err, res, next);
  }
});

router.post('/market/:marketCode/customs/shipments/:reference/deactivate', requireCustomsAction, async (req, res, next) => {
  try {
    const result = await workspace.deactivateCustomsShipment(req.params.reference, req.body || {}, req.workspaceMarket);
    return res.json({ ok: true, action: 'deactivate_customs_shipment', result });
  } catch (err) {
    return sendWorkspaceError(err, res, next);
  }
});

router.post('/market/:marketCode/customs/shipments/:reference/activate', requireCustomsAction, async (req, res, next) => {
  try {
    const result = await workspace.activateCustomsShipment(req.params.reference, req.body || {}, req.workspaceMarket);
    return res.json({ ok: true, action: 'activate_customs_shipment', result });
  } catch (err) {
    return sendWorkspaceError(err, res, next);
  }
});

// Transport réel (distinct du dossier de déclaration douanière).
// All requests pass authenticate, explicit market resolution and logistics.read.
// Financial writes remain Admin-only. No client market_id authority.
function journeyError(err,res,next){
  if(err instanceof journey.JourneyError || (err?.code?.startsWith('HUB_TASK_') && Number.isInteger(err.status))) return res.status(err.status).json({error:err.message,code:err.code});
  return next(err);
}
// V44 shared shipping lease: same persisted key as Hub departure, no additional lock table.
const requireInternationalLeaseRole = requireRole(['admin','agent_transitaire','market_operator']);
const internationalLeaseRef = req => String(req.params.reference || '').trim();
function internationalLeaseStage(role,stage) {
  if(['arrived','customs_released'].includes(stage))return ['admin','market_operator'].includes(role);
  return role!=='market_operator' && ['handed_over','forwarder_received','in_transit'].includes(stage);
}
router.get('/market/:marketCode/international/:reference/task-lease',requireInternationalLeaseRole,requireClearForOperator,requireTransitExecutionForTransitaire,async(req,res,next)=>{
  try {
    const reference=internationalLeaseRef(req),token=req.get('X-Hub-Task-Session');
    taskLeases.validate('shipping',reference,token);
    const {rows}=await db.query('SELECT id FROM international_shipments WHERE market_id=$1 AND reference=$2',[req.workspaceMarket.id,reference]);
    if(rows.length!==1)return res.status(404).json({code:'HUB_TASK_NOT_FOUND',error:'Dossier hors périmètre ou indisponible.'});
    const leases=await taskLeases.list(db,[req.workspaceMarket.id],req.user.id,token);
    res.set('Cache-Control','private, no-store');
    return res.json({lease:leases.find(row=>row.kind==='shipping'&&row.resource===reference)||null});
  }catch(err){return sendWorkspaceError(err,res,next);}
});
router.post('/market/:marketCode/international/:reference/task-lease',requireInternationalLeaseRole,requireClearForOperator,requireTransitExecutionForTransitaire,async(req,res,next)=>{
  try {
    const reference=internationalLeaseRef(req),token=req.get('X-Hub-Task-Session'),operation=req.body?.operation;
    taskLeases.validate('shipping',reference,token);
    if(!['claim','renew','release'].includes(operation))return res.status(400).json({code:'HUB_TASK_INVALID',error:'Commande de réservation invalide.'});
    const result=await db.withTransaction(async client=>{
      // Same lock order as canonical shipment writes: shipment row, then shared lease.
      const {rows:[shipment]}=await client.query('SELECT stage FROM international_shipments WHERE market_id=$1 AND reference=$2 FOR UPDATE',[req.workspaceMarket.id,reference]);
      if(!shipment)throw Object.assign(Error('Dossier hors périmètre ou indisponible.'),{status:404,code:'HUB_TASK_NOT_FOUND'});
      if(operation!=='release'&&!internationalLeaseStage(req.user.role,shipment.stage))throw Object.assign(Error('Tâche hors du poste courant.'),{status:409,code:'HUB_TASK_STAGE_FORBIDDEN'});
      return taskLeases.change(client,{marketId:req.workspaceMarket.id,kind:'shipping',key:reference,actorId:req.user.id,token,operation});
    });
    res.set('Cache-Control','private, no-store');
    return res.json(result);
  }catch(err){return sendWorkspaceError(err,res,next);}
});
router.get('/market/:marketCode/international',async(req,res,next)=>{
  try{
    res.set('Cache-Control','private, no-store');
    return res.json({shipments:await journey.list(req.workspaceMarket)});
  }catch(err){return journeyError(err,res,next);}
});
router.get('/market/:marketCode/international/:reference',async(req,res,next)=>{
  try{
    res.set('Cache-Control','private, no-store');
    return res.json(await journey.detail(req.workspaceMarket,req.params.reference));
  }catch(err){return journeyError(err,res,next);}
});
// Read a QR, then explicitly confirm the physical custody event. No shipment stage change here.
router.post('/market/:marketCode/international/:reference/box-scan',
  requireTransitAction,requireTransitExecutionForTransitaire,async(req,res,next)=>{
    try {
      const result=await custodyScans.confirmBoxScan(
        req.workspaceMarket,leaseActor(req),req.params.reference,req.body||{});
      res.set('Cache-Control','no-store');
      return res.status(201).json({ok:true,result});
    } catch(err) {
      if(err instanceof custodyScans.CustodyError || (err?.code?.startsWith('HUB_TASK_') && Number.isInteger(err.status)))
        return res.status(err.status).json({error:err.message,code:err.code});
      return next(err);
    }
  });

router.post('/market/:marketCode/international/:reference/transition',
  requireStageRole,requireClearForOperator,requireTransitExecutionForTransitaire,async(req,res,next)=>{
    try{
      return res.json({ok:true,result:await journey.transition(req.workspaceMarket,leaseActor(req),req.params.reference,req.body||{})});
    }catch(err){return journeyError(err,res,next);}
  });
router.post('/market/:marketCode/international/:reference/tracking',
  requireRole(['admin','agent_transitaire']),requireTransitExecutionForTransitaire,async(req,res,next)=>{
    try{
      return res.json({ok:true,result:await journey.updateTracking(req.workspaceMarket,leaseActor(req),req.params.reference,req.body||{})});
    }catch(err){return journeyError(err,res,next);}
  });
function requireSuperviseUnlessAdmin(req, res, next) {
  if (req.user && req.user.role === 'admin') return next();
  return requireMarketSupervise(req, res, next);
}
// Depart previsionnel : Direction Hub (capacite hub.supervise prouvee sur le marche) ou admin, stage hub_ready, date future, audite (evenement).
router.post('/market/:marketCode/international/:reference/planned-departure',
  requireRole(['admin','agent_hub','market_operator']),requireSuperviseUnlessAdmin,async(req,res,next)=>{
    try{
      return res.json({ok:true,result:await journey.setPlannedDeparture(req.workspaceMarket,leaseActor(req),req.params.reference,req.body||{})});
    }catch(err){return journeyError(err,res,next);}
  });
router.post('/market/:marketCode/international/:reference/freight',requireCustomsAction,async(req,res,next)=>{
  try{
    return res.json({ok:true,result:await journey.recordFreight(req.workspaceMarket,leaseActor(req),req.params.reference,req.body||{})});
  }catch(err){return journeyError(err,res,next);}
});
router.post('/market/:marketCode/international/:reference/link-customs',requireCustomsClearRole,requireClearForOperator,async(req,res,next)=>{
  try{
    return res.json({ok:true,result:await journey.linkCustoms(req.workspaceMarket,leaseActor(req),req.params.reference,req.body||{})});
  }catch(err){return journeyError(err,res,next);}
});
// Customs amount belongs to the shipment dossier, not to article allocations.
router.post('/market/:marketCode/international/:reference/customs-amount',requireCustomsClearRole,requireClearForOperator,async(req,res,next)=>{
  try{return res.json({ok:true,result:await journey.declareCustoms(req.workspaceMarket,leaseActor(req),req.params.reference,await inLedger(req.body||{},'amount','amount_kmf',req.workspaceMarket))});}
  catch(err){return journeyError(err,res,next);}
});
router.post('/market/:marketCode/international/:reference/costs',requireCustomsAction,async(req,res,next)=>{
  try{
    return res.status(201).json({ok:true,result:await journey.recordCost(req.workspaceMarket,leaseActor(req),req.params.reference,req.body||{})});
  }catch(err){return journeyError(err,res,next);}
});

// Décision économique explicite Admin : la lecture responsable marché reste seule autorisée.
router.post('/market/:marketCode/international/:reference/reconcile-costs',requireCustomsAction,async(req,res,next)=>{
  try{
    const result=await internationalN1.reconcile(req.workspaceMarket,actionActor(req),req.params.reference,undefined,req.body||{});
    return res.json({ok:true,result});
  }catch(err){
    if(err instanceof internationalN1.ReconciliationError){
      return res.status(err.status).json({error:err.message,code:err.code});
    }
    return next(err);
  }
});

module.exports = router;
module.exports._test = {
  rejectClientMarketAuthority,
  resolveRequestedMarket,
  requireWorkspaceMarketAccess,
  isCentralTransitAccess,
  requireTransitExecutionForTransitaire,
  actionActor,
  sendWorkspaceError,
};
