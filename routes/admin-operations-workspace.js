/**
 * @komerce-arch
 * @role          canonical-operations-workspace-route
 * @domain        admin-dashboard
 * @layer         route
 * @criticality   high
 * @inputs        authenticated_operator, requested_market_code, workspace_action
 * @outputs       authorized_operations_workspace_projection, authorized_domain_mutations
 * @depends       db, middleware/auth, middleware/require-market-execution-capability, middleware/require-market-delegated-capability, middleware/require-dashboard-global-authority, services/operations-workspace, services/hub-global-board, services/hub-supplier-receipt-quality, services/purchasing-completion-service
 * @used-by       bootstrap/api-routes.js
 * @db-read       markets, users, relais, market_operating_assignments, assignment_memberships, membership_capabilities, assignment_capability_ceiling, dashboard_global_access_grants, hub_physical_units, hub_physical_unit_placements, hub_purchase_allocations, hub_box_bags, orders, purchase_orders, hub_scan_labels
 * @db-write      none
 * @db-txn        none
 * @doctrine      workspace_single_market_action_context, capability_is_market_authority, relay_binding_is_server_authority, client_market_id_forbidden, workspace_role_least_privilege
 * @impact-areas  admin-dashboard, logistics, inventory, orders, payments, market-authorization
 * @version       2026-10-d3
 */

'use strict';

const express = require('express');
const db = require('../db');
const { authenticate, requireRole } = require('../middleware/auth');
const { attachMarketExecutionRoleFor } = require('../middleware/require-market-execution-capability');
const { requireMarketDelegatedCapability } = require('../middleware/require-market-delegated-capability');
const { hasDashboardGlobalAuthority } = require('../middleware/require-dashboard-global-authority');
const workspace = require('../services/operations-workspace');
const supply = require('../services/hub-procurement-dossier');
const { summarizeMarket } = require('../services/hub-global-board');
const boxShipment = require('../services/hub-box-shipment-service');
const bagBox = require('../services/hub-bag-box-service');
const { checkBoxRail } = require('../services/hub-combox-destination-guard');
const physicalIdentity = require('../services/hub-physical-identity');
const hubOps = require('../services/hub-operations');
const shipmentJourney = require('../services/international-shipment-journey');
const relayReceipts = require('../services/relay-shipment-receipt');
const log = require('../utils/logger').child({ module: 'admin-operations-workspace' });

const router = express.Router();
const MARKET_CODE = /^[A-Z]{2}$/;
// D3 : la capability borne la surface et le Market ID. La lecture est portée
// par operations.read ou par l'autorité dashboard globale explicite ; un
// agent_relais peut lire son propre marché via son rattachement relais serveur.
// users.role n'accorde aucun droit marché : les execution.* projettent ensuite
// un rôle de compatibilité request-local pour les moteurs historiques.
const requireHubWorkspaceAction = requireRole(['admin', 'agent_hub']);
const requireRelayWorkspaceAction = requireRole(['admin', 'agent_relais']);

function attachHubExecutionCapability(capability) {
  return attachMarketExecutionRoleFor({
    capability,
    compatibilityRole: 'agent_hub',
    forceCapability: true,
    centralRoles: ['agent_hub'],
  });
}

function attachRelayExecutionCapability(capability) {
  return attachMarketExecutionRoleFor({
    capability,
    compatibilityRole: 'agent_relais',
    forceCapability: true,
  });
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
      return res.status(404).json({
        error: 'Marché introuvable ou inactif',
        code: 'market_not_found',
      });
    }
    req.workspaceMarket = rows[0];
    return next();
  } catch (err) {
    return next(err);
  }
}

async function requireRelayMarketBinding(req, res, next) {
  try {
    const actorId = req.user && req.user.id;
    const marketId = req.workspaceMarket && req.workspaceMarket.id;
    const { rows } = await db.query(
      `SELECT u.id AS user_id, r.id AS relais_id, r.market_id
         FROM users u
         JOIN relais r ON r.id = u.relais_id
        WHERE u.id = $1
          AND r.market_id = $2
        LIMIT 1`,
      [actorId, marketId]
    );
    if (!rows.length) {
      return res.status(403).json({
        error: 'Le relais de l’agent ne correspond pas au marché sélectionné.',
        code: 'relay_actor_market_mismatch',
      });
    }
    req.relayMarketAuthority = rows[0];
    return next();
  } catch (err) {
    return next(err);
  }
}

function requireWorkspaceReadAccess(req, res, next) {
  if (req.user && req.user.role === 'agent_relais') {
    return requireRelayMarketBinding(req, res, next);
  }
  // Hub central : lecture de tout marché ACTIVE sans membership (le rôle ne confère aucun droit Admin ni marché).
  if (req.user && req.user.role === 'agent_hub' && req.workspaceMarket && req.workspaceMarket.lifecycle_status === 'ACTIVE') {
    req.workspaceCentralHub = true;
    return next();
  }
  if (req.user?.role === 'admin') { req.workspaceGlobalAuthority = true; return next(); }
  if (req.user?.role === 'market_operator') return requireMarketDelegatedCapability('operations.read', { audit: false })(req, res, next);
  return hasDashboardGlobalAuthority(req.user && req.user.id)
    .then(globalAllowed => {
      if (globalAllowed) {
        req.workspaceGlobalAuthority = true;
        return next();
      }
      return requireMarketDelegatedCapability('operations.read', { audit: false })(req, res, next);
    })
    .catch(next);
}

// Le Hub reste consultable en supervision via sa projection publique /api/hub/board.
 // Les détails achats/PO/fournisseurs et leurs traces ne sont pas une donnée
 // terrain du relais, même quand le relais appartient au même marché.
function requireHubSupplyReadAccess(req, res, next) {
  if (req.user && req.user.role === 'agent_relais') {
    return res.status(403).json({
      code: 'relay_hub_private_dossier_forbidden',
      error: 'Les dossiers achats du Hub ne sont pas accessibles à un relais',
    });
  }
  return requireWorkspaceReadAccess(req, res, next);
}

function requireRelayPhysicalMarket(req, res, next) {
  const persistedRole = req.user && (req.user.persisted_role || req.user.role);
  if (persistedRole !== 'agent_relais') return next();
  return requireRelayMarketBinding(req, res, next);
}

function actionActor(req) {
  return {
    id: req.user && req.user.id,
    role: req.user && req.user.role,
    full_name: req.user && req.user.full_name,
    email: req.user && req.user.email,
  };
}

function sendCashConfirmationResult(res, result) {
  return res.status(result.pending_second_approval ? 202 : 200).json({
    ok: !result.pending_second_approval,
    action: 'confirm_cash',
    result,
  });
}

function sendWorkspaceError(err, res, next) {
  if (err && err.code === '23514' && /^HUB_ORDER_BAG_[A-Z_]+/.test(String(err.message || ''))) {
    return res.status(409).json({error:'Contenu du sac non conforme',
      code:String(err.message).match(/^HUB_ORDER_BAG_[A-Z_]+/)[0]});
  }
  if (err instanceof workspace.OperationsWorkspaceError) {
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
  rejectClientMarketAuthority,
  resolveRequestedMarket
);

// Les requireRole restent volontairement visibles dans les chaînes de routes :
// Security360 peut ainsi prouver statiquement la frontière admin/terrain, tandis
// que le middleware execution placé juste avant peut fournir le rôle compatible
// uniquement après preuve de la capability exacte.
router.get(
  '/market/:marketCode',
  requireWorkspaceReadAccess,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      const payload = await workspace.buildWorkspace({ market: req.workspaceMarket, viewer: req.user });
      return res.json(payload);
    } catch (err) {
      log.error({ err, market: req.workspaceMarket && req.workspaceMarket.code }, '[operations-workspace] read failed');
      return sendWorkspaceError(err, res, next);
    }
  }
);

// Hub P0 (#3247) — Approvisionnement : projection serveur du dossier du marché de la route (lecture seule) et
// rattachement d'un carton à une expédition. Même services que /api/hub/*, une seule autorité.
router.get(
  '/market/:marketCode/supply',
  requireHubSupplyReadAccess,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      const dossier = await supply.getDossier({
        marketId: req.workspaceMarket.id, viewer: req.user || null,
        page: { fillable: { limit: req.query.fillable_limit, offset: req.query.fillable_offset }, empty_boxes: { limit: req.query.boxes_limit, offset: req.query.boxes_offset } },
      });
      const market = { id: req.workspaceMarket.id, code: req.workspaceMarket.code, name: req.workspaceMarket.name };
      // Exactement la même projection que le Kanban, sur le dossier déjà lu.
      const hub_journeys = summarizeMarket(market, dossier).map(row => ({
        id: row.id, reference: row.reference, current_key: row.current_key,
        current_phase: row.current_phase, current_status: row.current_status,
        current_expected: row.current_expected, next_action: row.next_action,
        stage_states: row.stage_states, stage_notes: row.stage_notes, physical_focus: row.physical_focus,
      }));
      return res.json({ market: { id: market.id, code: market.code }, ...dossier, hub_journeys,
        supplier_quality_v3_enabled:process.env.HUB_SUPPLIER_QUALITY_V3_ENABLED==='true'&&['admin','agent_hub'].includes(req.user?.role) });
    } catch (err) {
      return sendWorkspaceError(err, res, next);
    }
  }
);

router.get(
  '/market/:marketCode/supply/trace',
  requireHubSupplyReadAccess,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      return res.json(await supply.getTrace({
        orderId: req.query.order_id || null,
        purchaseOrderId: req.query.po_id || null,
        allowedMarketIds: [req.workspaceMarket.id],
      }));
    } catch (err) {
      return sendWorkspaceError(err, res, next);
    }
  }
);

// Scanner une référence fournisseur dans le poste de réception du marché.
// Aucun rattachement client ici : le code identifie seulement la variante exacte de la PO.
router.get(
  '/market/:marketCode/supply/physical-code',
  attachHubExecutionCapability('execution.parcel.receive'),
  requireHubWorkspaceAction,
  async (req, res, next) => {
    try {
      const purchaseOrderId = String(req.query.purchase_order_id || '');
      if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(purchaseOrderId)) {
        return res.status(400).json({ error: 'PO invalide', code: 'HUB_PHYSICAL_PO_INVALID' });
      }
      const { rows } = await db.query(
        'SELECT id FROM purchase_orders WHERE id=$1 AND market_id=$2 LIMIT 1',
        [purchaseOrderId, req.workspaceMarket.id]
      );
      if (!rows.length) return res.status(404).json({ error: 'PO absente de ce marché', code: 'HUB_PHYSICAL_PO_NOT_IN_MARKET' });
      // Import tardif : ce poste d'écran ne peut être activé qu'après le lot mapping #3330.
      const physicalCodes = require('../services/hub-physical-codes');
      const match = await physicalCodes.resolvePhysicalCode(db, {
        purchaseOrderId, code: req.query.code,
      });
      res.set('Cache-Control', 'private, no-store');
      return res.json(match);
    } catch (err) { return sendWorkspaceError(err, res, next); }
  }
);

// V3: activation explicite seulement après migration et certification.
const supplierReceiptQuality = require('../services/hub-supplier-receipt-quality');
const hubTaskLeases = require('../services/hub-task-leases');
const guardTask=(client,req,kind,key)=>hubTaskLeases.assertLease(client,{
  marketId:req.workspaceMarket.id,kind,key,actorId:req.user.id,token:req.get('X-Hub-Task-Session')
});
const {completeOrdersForPhysicalUnit} = require('../services/purchasing-completion-service');
function requireSupplierQualityV3(req,res,next){
  if(process.env.HUB_SUPPLIER_QUALITY_V3_ENABLED!=='true')
    return res.status(404).json({code:'HUB_QUALITY_V3_DISABLED',error:'Réception V3 non activée'});
  if(!['admin','agent_hub'].includes(req.user?.persisted_role||req.user?.role))
    return res.status(403).json({code:'HUB_QUALITY_HUB_ROLE_REQUIRED',error:'Action réservée au Hub'});
  return next();
}
router.get(
  '/market/:marketCode/supply/receipt-checks',
  requireHubSupplyReadAccess,
  requireSupplierQualityV3,
  async(req,res,next)=>{
    try{
      const result=await supplierReceiptQuality.listSupplierReceiptChecks(db,{
        purchaseOrderId:req.query.purchase_order_id,marketId:req.workspaceMarket.id
      });
      res.set('Cache-Control','private, no-store');
      return res.json(result);
    }catch(err){return sendWorkspaceError(err,res,next);}
  }
);
router.post(
  '/market/:marketCode/supply/receipt-checks',
  attachHubExecutionCapability('execution.parcel.receive'),
  requireHubWorkspaceAction,
  requireSupplierQualityV3,
  async(req,res,next)=>{
    try{
      const body=req.body||{};
      const result=await db.withTransaction(async client=>{
        await guardTask(client,req,'receipt',body.purchase_order_id);
        return supplierReceiptQuality.observeSupplierReceipt(client,{
        purchaseOrderId:body.purchase_order_id,marketId:req.workspaceMarket.id,actorId:req.user.id,
        reference:body.reference,observations:body.observations,physicalConfirmed:body.physical_confirmed
        });
      });
      // After commit, including replay after a network interruption.
      if(result.check.conforming_unit_id)await completeOrdersForPhysicalUnit(result.check.conforming_unit_id,{actor:{id:req.user.id}});
      return res.status(result.replayed?200:201).json({ok:true,check:result.check,replayed:result.replayed});
    }catch(err){
      if(err instanceof physicalIdentity.HubPhysicalError)return res.status(409).json({code:err.code,error:err.message});
      return sendWorkspaceError(err,res,next);
    }
  }
);
router.post(
  '/market/:marketCode/supply/receipt-check-lines/:lineId/returns',
  attachHubExecutionCapability('execution.parcel.receive'),
  requireHubWorkspaceAction,
  requireSupplierQualityV3,
  async(req,res,next)=>{
    try{
      const body=req.body||{};
      const result=await db.withTransaction(client=>supplierReceiptQuality.attestSupplierReturn(client,{
        checkLineId:req.params.lineId,marketId:req.workspaceMarket.id,actorId:req.user.id,
        reference:body.reference,quantity:body.quantity,physicalConfirmed:body.physical_confirmed
      }));
      return res.status(result.replayed?200:201).json({ok:true,...result});
    }catch(err){return sendWorkspaceError(err,res,next);}
  }
);
// Confirmation de l'identification ou du contrôle qualité du colis reçu.
// Le marché et la PO exacte sont vérifiés sur toutes ses allocations sous verrou.
router.post(
  '/market/:marketCode/supply/receipts/:unitId/quality',
  attachHubExecutionCapability('execution.parcel.receive'),
  requireHubWorkspaceAction,
  async (req,res,next)=>{
    try{
      const unitId=req.params.unitId, poId=String(req.body?.purchase_order_id||'');
      const toState=String(req.body?.to_state||'');
      const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
      if(!uuid.test(unitId)||!uuid.test(poId)||!['IDENTIFIED','QUALITY_CHECKED'].includes(toState)){
        return res.status(400).json({code:'HUB_RECEIPT_QUALITY_INVALID',error:'Réception, PO ou étape invalide'});
      }
      const result=await db.withTransaction(async client=>{
        await guardTask(client,req,'receipt',poId);
        const {rows:[unit]}=await client.query(
          "SELECT id,state FROM hub_physical_units WHERE id=$1 AND unit_type='SUPPLIER_PACKAGE' FOR UPDATE",[unitId]);
        const {rows:[scope]}=await client.query(
          `SELECT COUNT(*)::int AS total,
                  COUNT(*) FILTER (WHERE a.market_id=$2 AND a.purchase_order_id=$3)::int AS matching
             FROM hub_physical_unit_placements p
             JOIN hub_purchase_allocations a ON a.id=p.allocation_id
            WHERE p.physical_unit_id=$1 AND p.operation_type='RECEIVE'`,
          [unitId,req.workspaceMarket.id,poId]);
        if(!unit||!scope||Number(scope.total)<1||Number(scope.total)!==Number(scope.matching)){
          throw Object.assign(new Error('Réception hors périmètre de cette PO'),{status:404,code:'HUB_RECEIPT_PO_SCOPE'});
        }
        const expected={RECEIVED:'IDENTIFIED',IDENTIFIED:'QUALITY_CHECKED'}[unit.state];
        if(toState!==expected)throw Object.assign(new Error('Étape qualité non autorisée'),{status:409,code:'HUB_RECEIPT_QUALITY_STATE'});
        return physicalIdentity.transitionPhysicalUnit(client,{
          unitId,toState,actorId:req.user.id,
          details:{operator_action:toState==='IDENTIFIED'?'identify_received_contents':'physical_quality_checked'},
        });
      });
      return res.json(result);
    }catch(err){return sendWorkspaceError(err,res,next);}
  }
);

// Identités QR opaques : la génération ne mute jamais réception, allocation ou custody.
// POST explicite pour l'émission stable ; GET d'impression/relecture strictement read-only.
const hubLabels = require('../services/hub-opaque-labels');
const {renderHubLabelPdf}=require('../services/hub-label-pdf');
// FIND an already issued label directly: no stock mutation, no secret QR payload,
// and no client PII. Useful even after COMBOX is DISPATCHED / order collected.
router.get(
  '/market/:marketCode/labels/index',
  attachHubExecutionCapability('execution.parcel.receive'),
  requireHubWorkspaceAction,
  async(req,res,next)=>{
    try{
      const labels=await hubLabels.listMarketLabelGroups(db,{
        marketId:req.workspaceMarket.id,limit:80,
      });
      res.set('Cache-Control','private, no-store');
      res.set('X-Content-Type-Options','nosniff');
      return res.status(200).json({ok:true,market:req.workspaceMarket.code,labels});
    }catch(err){return sendWorkspaceError(err,res,next);}
  }
);
router.post(
  '/market/:marketCode/labels/articles/:allocationId/issue',
  attachHubExecutionCapability('execution.parcel.receive'),
  requireHubWorkspaceAction,
  async (req,res,next)=>{
    try{
      const labels=await db.withTransaction(async client=>{
        const {rows:[allocation]}=await client.query('SELECT purchase_order_id FROM hub_purchase_allocations WHERE id=$1 AND market_id=$2',[req.params.allocationId,req.workspaceMarket.id]);
        if(allocation)await guardTask(client,req,'labels',allocation.purchase_order_id);
        return hubLabels.issueArticleLabels(client,{allocationId:req.params.allocationId,marketId:req.workspaceMarket.id,actorId:req.user.id});
      });
      res.set('Cache-Control','private, no-store');
      return res.status(201).json({ok:true,type:'ARTICLE',count:labels.length,
        labels:labels.map(l=>({alias:l.short_alias,unit_number:l.unit_number}))});
    }catch(err){return sendWorkspaceError(err,res,next);}
  }
);
router.post(
  '/market/:marketCode/labels/boxes/:unitId/issue',
  attachHubExecutionCapability('execution.parcel.ship'),
  requireHubWorkspaceAction,
  async(req,res,next)=>{
    try{
      const label=await db.withTransaction(async client=>{
        await guardTask(client,req,'packing',req.params.unitId);
        return hubLabels.issueBoxLabel(client,{boxId:req.params.unitId,marketId:req.workspaceMarket.id,
          relaisId:req.body&&req.body.relais_id,actorId:req.user.id});
      });
      res.set('Cache-Control','private, no-store');
      return res.status(201).json({ok:true,type:'COMBOX',alias:label.short_alias});
    }catch(err){return sendWorkspaceError(err,res,next);}
  }
);
async function renderProtectedHubLabels(req,res,next,type) {
  try {
    const placement=req.query.placement;
    if(placement!==undefined&&(type!=='ARTICLE'||typeof placement!=='string'))
      throw new hubLabels.LabelError(400,'HUB_LABEL_PLACEMENT_FILTER_INVALID');
    const scope={targetType:type,targetId:req.params.id,marketId:req.workspaceMarket.id};
    const labels=placement===undefined?await hubLabels.listLabels(db,scope):
      await hubLabels.listArticlePlacementLabels(db,{...scope,placement});
    const html=await hubLabels.printHtml(db,{labels,
      marketCode:req.workspaceMarket.code,format:req.query.format||'thermal'});
    res.set('Cache-Control','private, no-store');
    res.set('X-Content-Type-Options','nosniff');
    res.set('Content-Security-Policy',"default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
    return res.type('html').send(html);
  }catch(err){return sendWorkspaceError(err,res,next);}
}
router.get(
  '/market/:marketCode/labels/articles/:id/print',
  attachHubExecutionCapability('execution.parcel.receive'),
  requireHubWorkspaceAction,
  async(req,res,next)=>renderProtectedHubLabels(req,res,next,'ARTICLE')
);
router.get(
  '/market/:marketCode/labels/boxes/:id/print',
  attachHubExecutionCapability('execution.parcel.ship'),
  requireHubWorkspaceAction,
  async(req,res,next)=>renderProtectedHubLabels(req,res,next,'COMBOX')
);
// Secure binary PDF for test printing or on-screen camera scans.
// The identity has already been issued; downloading never mutates Hub state.
async function renderProtectedHubLabelsPdf(req,res,next,type){
 try{
  const labels=await hubLabels.listLabels(db,{
   targetType:type,targetId:req.params.id,marketId:req.workspaceMarket.id,
  });
  const format=req.query.format||'a4';
  const data=await renderHubLabelPdf(db,{
   labels,marketCode:req.workspaceMarket.code,format,
  });
  res.set('Cache-Control','private, no-store');
  res.set('X-Content-Type-Options','nosniff');
  res.set('Content-Security-Policy',"default-src 'none'; base-uri 'none'; sandbox");
  res.set('Content-Disposition','attachment; filename="KOMERCE-'+type+'-'+req.workspaceMarket.code+'-'+format+'.pdf"');
  return res.status(200).type('pdf').send(data);
 }catch(err){return sendWorkspaceError(err,res,next);}
}
router.get(
 '/market/:marketCode/labels/articles/:id/pdf',
 attachHubExecutionCapability('execution.parcel.receive'),
 requireHubWorkspaceAction,
 async(req,res,next)=>renderProtectedHubLabelsPdf(req,res,next,'ARTICLE')
);
router.get(
 '/market/:marketCode/labels/boxes/:id/pdf',
 attachHubExecutionCapability('execution.parcel.ship'),
 requireHubWorkspaceAction,
 async(req,res,next)=>renderProtectedHubLabelsPdf(req,res,next,'COMBOX')
);
router.get(
  '/market/:marketCode/labels/resolve',
  attachHubExecutionCapability('execution.parcel.receive'),
  requireHubWorkspaceAction,
  async(req,res,next)=>{
    try{
      const result=await hubLabels.resolveLabel(db,{
        code:req.query.code,marketId:req.workspaceMarket.id,
      });
      res.set('Cache-Control','private, no-store');
      return res.json({ok:true,label:result});
    }catch(err){return sendWorkspaceError(err,res,next);}
  }
);
// Relais : résolution sous authentification + identité du relais du compte.
// Aucune entrée client ne peut sélectionner le relais d'un autre agent.
router.get(
  '/market/:marketCode/relay/labels/resolve',
  attachRelayExecutionCapability('execution.parcel.receive'),
  requireRole(['agent_relais']),
  async(req,res,next)=>{
    try{
      if(!req.user||!req.user.relais_id) return res.status(403).json({code:'HUB_LABEL_RELAY_SCOPE_REQUIRED'});
      const result=await hubLabels.resolveLabel(db,{
        code:req.query.code,marketId:req.workspaceMarket.id,relaisId:req.user.relais_id,
      });
      const box_unit_id=await require('../services/relay-shipment-receipt').readArticleBoxAssociation({
        marketId:req.workspaceMarket.id,relaisId:req.user.relais_id,label:result,
      });
      res.set('Cache-Control','private, no-store');
      return res.json({ok:true,label:{...result,box_unit_id}});
    }catch(err){return sendWorkspaceError(err,res,next);}
  }
);

// V35 R2 : scan d'une KOMBOX au relais = lecture seule (contenu attendu + repère), avant tout scan article.
router.get(
  '/market/:marketCode/relay/boxes/scan',
  attachRelayExecutionCapability('execution.parcel.receive'),
  requireRole(['agent_relais']),
  async(req,res,next)=>{
    try{
      if(!req.user||!req.user.relais_id) return res.status(403).json({code:'HUB_LABEL_RELAY_SCOPE_REQUIRED'});
      const label=await hubLabels.resolveLabel(db,{
        code:req.query.code,marketId:req.workspaceMarket.id,relaisId:req.user.relais_id,
      });
      const expectation=await require('../services/relay-shipment-receipt').readBoxExpectation({
        marketId:req.workspaceMarket.id,relaisId:req.user.relais_id,label,
      });
      res.set('Cache-Control','private, no-store');
      return res.json({ok:true,...expectation});
    }catch(err){return sendWorkspaceError(err,res,next);}
  }
);

// Composition des KOM-BOX depuis Hub Live : mêmes commandes canoniques que /api/hub/* (hub-operations), avec le marché
// du Workspace imposé côté serveur (allocation et contenu du carton doivent appartenir au marché).
async function boxScanMatches(q, scannedValue, box, marketId) {
  const scanned=String(scannedValue||'').trim().toUpperCase();
  if(scanned===String(box.reference).toUpperCase()) return true; // historical scanner compatibility
  if(!/^KQ1_[A-F0-9]{32}$/.test(scanned) && !/^[A-HJ-NP-Z2-9]{8}$/.test(scanned)) return false;
  try {
    const label=await hubLabels.resolveLabel(q,{code:scanned,marketId});
    return label.target_type==='COMBOX' && String(label.physical_unit_id)===String(box.id);
  } catch(error) {
    if(error instanceof hubLabels.LabelError) return false;
    throw error;
  }
}
async function boxMarketGuard(unitId, marketId, allocationId) {
  const { rows: [unit] } = await db.query(`SELECT unit_type, reference FROM hub_physical_units WHERE id = $1`, [unitId]);
  if (!unit || unit.unit_type !== 'MARKET_PARCEL') return { status: 404, body: { error: 'KOM-BOX introuvable', code: 'BOX_NOT_FOUND' } };
  const { rows: foreign } = await db.query(
    `SELECT 1 FROM hub_physical_unit_placements p JOIN hub_purchase_allocations a ON a.id = p.allocation_id
      WHERE p.physical_unit_id = $1 AND p.removed_at IS NULL AND a.market_id <> $2 LIMIT 1`, [unitId, marketId]);
  if (foreign.length) return { status: 403, body: { error: 'KOM-BOX d’un autre marché', code: 'BOX_MARKET_MISMATCH' } };
  if (allocationId) {
    const { rows: own } = await db.query(
      `SELECT 1 FROM hub_purchase_allocations WHERE id = $1 AND market_id = $2`, [allocationId, marketId]);
    if (!own.length) return { status: 403, body: { error: 'Allocation d’un autre marché', code: 'ALLOCATION_MARKET_MISMATCH' } };
    const { rows: mismatch } = await db.query(
      `SELECT 1 FROM hub_scan_labels l
       JOIN hub_purchase_allocations a ON a.id=$2
       JOIN orders o ON o.id=a.order_id
       WHERE l.physical_unit_id=$1 AND l.target_type='COMBOX'
         AND (l.market_id<>a.market_id OR l.relais_id<>o.relais_id) LIMIT 1`,
      [unitId, allocationId]
    );
    if (mismatch.length) return { status: 409, body: {
      error:'Article destiné à un autre relais',code:'HUB_LABEL_BOX_RELAY_MISMATCH'
    }};
    // V42 (C8) : même rail de transport que le contenu déjà placé (contrôle serveur, pas seulement l'écran).
    const { rows: [allocation] } = await db.query('SELECT * FROM hub_purchase_allocations WHERE id = $1', [allocationId]);
    const rail = await checkBoxRail(db, unitId, allocation);
    if (rail) return { status: 409, body: { error: rail.message, code: rail.code } };
  }
  return null;
}

function ensureBoxLabel(boxId, req) {
  return db.withTransaction(client => hubLabels.issueBoxLabel(client, {
    boxId, marketId: req.workspaceMarket.id, actorId: req.user.id,
  }));
}

router.post(
  '/market/:marketCode/boxes',
  attachHubExecutionCapability('execution.parcel.ship'),
  requireHubWorkspaceAction,
  async (req, res, next) => {
    try {
      const body = req.body || {};
      let workshop = null;
      if (body.workshop != null) {
        const { relay, rail } = body.workshop;
        if (typeof relay !== 'string' || !relay || relay.length > 32 || !['SEA_STANDARD', 'AIR_EXPRESS'].includes(rail)) {
          return res.status(400).json({ code: 'BOX_WORKSHOP_INVALID', error: 'Atelier KOMBOX invalide' });
        }
        const { rows: [destination] } = await db.query(
          'SELECT short_code FROM relais WHERE market_id = $1 AND short_code = $2 AND is_active = TRUE',
          [req.workspaceMarket.id, relay]
        );
        if (!destination) return res.status(422).json({ code: 'BOX_WORKSHOP_RELAY_UNKNOWN', error: 'Relais absent du marché' });
        workshop = { market_id: req.workspaceMarket.id, relay: destination.short_code, rail };
      }
      // A2 : un rejeu après coupure renvoie la même KOM-BOX ; la clé est portée par le marché.
      const out = await hubOps.createOperatorUnitCommand({
        unit_type: 'MARKET_PARCEL', ...(body.reference ? { reference: body.reference } : {}),
      }, req.user.id, {
        idempotencyKey: req.get('Idempotency-Key') || '',
        idempotencyScope: req.workspaceMarket.id, marketId: req.workspaceMarket.id, workshop,
      });
      // V35 : l'identité QR de la KOMBOX naît avec elle ; un rejeu idempotent renvoie le même jeton.
      if (out.status >= 200 && out.status < 300 && out.body && out.body.physical_unit) {
        const label = await ensureBoxLabel(out.body.physical_unit.id, req);
        out.body.qr_alias = label.short_alias;
      }
      return res.status(out.status).json(out.body);
    } catch (err) { return sendWorkspaceError(err, res, next); }
  }
);

router.post(
  '/market/:marketCode/boxes/:unitId/fill',
  attachHubExecutionCapability('execution.parcel.ship'),
  requireHubWorkspaceAction,
  async (req, res, next) => {
    try {
      const body = req.body || {};
      const refused = await boxMarketGuard(req.params.unitId, req.workspaceMarket.id, body.allocation_id);
      if (refused) return res.status(refused.status).json(refused.body);
      const { rows: [box] } = await db.query('SELECT id,reference FROM hub_physical_units WHERE id=$1', [req.params.unitId]);
      if (!await boxScanMatches(db,body.box_reference_scan,box,req.workspaceMarket.id)) {
        return res.status(409).json({ error: 'Scannez la référence ou le QR de la COMBOX cible', code: 'HUB_BOX_SCAN_MISMATCH' });
      }
      if (!['SCAN','MANUAL'].includes(String(body.evidence_method || '').trim().toUpperCase())) {
        return res.status(400).json({ error: 'Le scan article ou sa preuve manuelle est obligatoire', code: 'HUB_BOX_ITEM_EVIDENCE_REQUIRED' });
      }
      const out = await hubOps.moveAllocationCommand({
        from_unit_id: body.from_unit_id, to_unit_id: req.params.unitId, allocation_id: body.allocation_id,
        quantity: body.quantity, operation_type: 'REPACK',
        evidence_method: body.evidence_method, evidence_code: body.evidence_code, evidence_ref: body.evidence_ref,
      }, req.user.id, {taskSession:req.get('X-Hub-Task-Session')});
      // Premier remplissage : la destination relais devient connue, liée une seule fois au même QR.
      if (out.status >= 200 && out.status < 300) await ensureBoxLabel(req.params.unitId, req);
      return res.status(out.status).json(out.body);
    } catch (err) { return sendWorkspaceError(err, res, next); }
  }
);

router.post(
  '/market/:marketCode/boxes/:unitId/unfill',
  attachHubExecutionCapability('execution.parcel.ship'),
  requireHubWorkspaceAction,
  async (req, res, next) => {
    try {
      const body = req.body || {};
      const refused = await boxMarketGuard(req.params.unitId, req.workspaceMarket.id, null);
      if (refused) return res.status(refused.status).json(refused.body);
      const { rows: [box] } = await db.query('SELECT id,reference FROM hub_physical_units WHERE id=$1', [req.params.unitId]);
      if (!await boxScanMatches(db, body.box_reference_scan, box, req.workspaceMarket.id)) {
        return res.status(409).json({ error: 'Scannez la référence ou le QR de la COMBOX concernée', code: 'HUB_BOX_SCAN_MISMATCH' });
      }
      const out = await hubOps.removeFromBoxCommand({
        box_unit_id: req.params.unitId, allocation_id: body.allocation_id, quantity: body.quantity,
        evidence_method: body.evidence_method, evidence_code: body.evidence_code, evidence_ref: body.evidence_ref,
      }, req.user.id, {taskSession:req.get('X-Hub-Task-Session')});
      return res.status(out.status).json(out.body);
    } catch (err) { return sendWorkspaceError(err, res, next); }
  }
);

router.post(
  '/market/:marketCode/boxes/:unitId/close',
  attachHubExecutionCapability('execution.parcel.ship'),
  requireHubWorkspaceAction,
  async (req, res, next) => {
    try {
      const body = req.body || {};
      // V35 : poids positif obligatoire à la fermeture (refus si absent, nul, négatif ou non numérique).
      const weightKg = typeof body.weight_kg === 'number' || /^\d{1,6}(?:[.,]\d{1,3})?$/.test(String(body.weight_kg || ''))
        ? Number(String(body.weight_kg).replace(',', '.')) : NaN;
      if (!Number.isFinite(weightKg) || weightKg <= 0 || weightKg > 100000) {
        return res.status(400).json({ error: 'Poids de la COMBOX positif obligatoire', code: 'HUB_BOX_WEIGHT_REQUIRED' });
      }
      const refused = await boxMarketGuard(req.params.unitId, req.workspaceMarket.id, null);
      if (refused) return res.status(refused.status).json(refused.body);
      const result = await db.withTransaction(async client => {
        await guardTask(client,req,'packing',req.params.unitId.toLowerCase());
        const { rows: [box] } = await client.query(
          "SELECT id, reference, state FROM hub_physical_units WHERE id=$1 AND unit_type='MARKET_PARCEL' FOR UPDATE",
          [req.params.unitId]
        );
        if (!box) throw Object.assign(new Error('COMBOX introuvable'), { status: 404, code: 'BOX_NOT_FOUND' });
        if (!await boxScanMatches(client,body.box_reference_scan,box,req.workspaceMarket.id)) {
          throw Object.assign(new Error('Scannez la référence ou le QR de la COMBOX'), { status: 409, code: 'HUB_BOX_SCAN_MISMATCH' });
        }
        if (box.state === 'PACKED') return { id: box.id, state: box.state, already_closed: true };
        const sequence = ['RECEIVED','IDENTIFIED','QUALITY_CHECKED','LOCATED','ALLOCATED','PICKED','PACKED'];
        if (!sequence.includes(box.state)) throw Object.assign(new Error('COMBOX non fermable'), { status: 409, code: 'HUB_BOX_NOT_CLOSABLE' });
        const { rows: [contents] } = await client.query(
          'SELECT COUNT(*)::integer AS count FROM hub_physical_unit_placements WHERE physical_unit_id=$1 AND removed_at IS NULL',
          [box.id]
        );
        if (Number(contents.count) < 1) throw Object.assign(new Error('COMBOX vide'), { status: 409, code: 'HUB_BOX_EMPTY' });
        for (let i = sequence.indexOf(box.state) + 1; i < sequence.length; i++) {
          await physicalIdentity.transitionPhysicalUnit(client, {
            unitId: box.id, toState: sequence[i], actorId: req.user.id,
            details: { operator_action: 'close_combox' },
          });
        }
        await physicalIdentity.recordBoxGrossWeight(client, { unitId: box.id, weightKg });
        return { id: box.id, state: 'PACKED', already_closed: false };
      });
      return res.json(result);
    } catch (err) { return sendWorkspaceError(err, res, next); }
  }
);

// Doctrine COMBOX directe : la surface d'écriture de sac client est RETIRÉE.
// Les URL historiques restent reconnues avec refus 410 explicite pour éviter
// qu'un ancien client/scripteur réactive une entité logistique abandonnée.
// Les lectures authentifiées des anciens sacs sont conservées en aval pour audit.
function refuseRetiredCustomerBag(_req, res) {
  res.set('Cache-Control', 'private, no-store');
  return res.status(410).json({
    code: 'HUB_CUSTOMER_BAG_RETIRED',
    error: 'Les sacs clients numériques sont supprimés : utiliser directement une COMBOX.',
  });
}

router.post(
  '/market/:marketCode/bags',
  attachHubExecutionCapability('execution.parcel.ship'),
  requireHubWorkspaceAction,
  async (req, res) => refuseRetiredCustomerBag(req, res)
);

router.post(
  '/market/:marketCode/bags/:unitId/deposit',
  attachHubExecutionCapability('execution.parcel.ship'),
  requireHubWorkspaceAction,
  async (req, res) => refuseRetiredCustomerBag(req, res)
);

router.post(
  '/market/:marketCode/bags/:unitId/close',
  attachHubExecutionCapability('execution.parcel.ship'),
  requireHubWorkspaceAction,
  async (req, res) => refuseRetiredCustomerBag(req, res)
);

router.post(
  '/market/:marketCode/boxes/:unitId/bags',
  attachHubExecutionCapability('execution.parcel.ship'),
  requireHubWorkspaceAction,
  async (req, res) => refuseRetiredCustomerBag(req, res)
);

router.post(
  '/market/:marketCode/boxes/:unitId/advance',
  attachHubExecutionCapability('execution.parcel.ship'),
  requireHubWorkspaceAction,
  async (req, res, next) => {
    try {
      const refused = await boxMarketGuard(req.params.unitId, req.workspaceMarket.id, null);
      if (refused) return res.status(refused.status).json(refused.body);
      const body=req.body||{};
      const out = await hubOps.transitionOperatorUnitCommand({
        unit_id:req.params.unitId,to_state:body.to_state,
        details:{box_qr_scan:body.box_qr_scan,label_applied_confirmed:body.label_applied_confirmed},
      }, req.user.id, {taskSession:req.get('X-Hub-Task-Session')});
      return res.status(out.status).json(out.body);
    } catch (err) { return sendWorkspaceError(err, res, next); }
  }
);

// Création d'un dossier d'expédition internationale directement depuis des KOM-BOX (service métier unique :
// international-shipment-journey) ; la préparation est possible pour un agent Hub habilité sur son marché.
router.post(
  '/market/:marketCode/boxes/shipment',
  attachHubExecutionCapability('execution.parcel.ship'),
  requireHubWorkspaceAction,
  async (req, res, next) => {
    try {
      const body = req.body || {};
      const result = await shipmentJourney.open(req.workspaceMarket, actionActor(req), {
        reference: body.reference,
        hub_unit_ids: body.hub_unit_ids,
      });
      return res.status(201).json({ ok: true, result });
    } catch (err) {
      return sendWorkspaceError(err, res, next);
    }
  }
);

router.post(
  '/market/:marketCode/boxes/:unitId/shipment',
  attachHubExecutionCapability('execution.parcel.ship'),
  requireHubWorkspaceAction,
  async (req, res, next) => {
    try {
      const result = await boxShipment.attachBoxToShipment({
        unitId: req.params.unitId,
        shipmentReference: (req.body || {}).shipment_reference,
        expectedMarketId: req.workspaceMarket.id,
        actor: actionActor(req),
        taskSession:req.get('X-Hub-Task-Session'),
      });
      return res.status(201).json(result);
    } catch (err) {
      return sendWorkspaceError(err, res, next);
    }
  }
);

// Retrait autorisé jusqu'à remise physique, avec marché serveur et audit acteur.
router.post(
  '/market/:marketCode/boxes/:unitId/detach',
  attachHubExecutionCapability('execution.parcel.ship'),
  requireHubWorkspaceAction,
  async (req, res, next) => {
    try {
      const result = await boxShipment.detachBoxFromShipment({
        unitId: req.params.unitId, expectedMarketId: req.workspaceMarket.id, actor: actionActor(req), taskSession:req.get('X-Hub-Task-Session'),
      });
      return res.json({ ok: true, result });
    } catch (err) { return sendWorkspaceError(err, res, next); }
  }
);

router.post(
  '/market/:marketCode/distribution/run',
  attachHubExecutionCapability('execution.distribution.run'),
  requireHubWorkspaceAction,
  async (req, res, next) => {
    try {
      const result = await workspace.runDistribution(req.workspaceMarket);
      return res.json({ ok: true, action: 'run_distribution', result });
    } catch (err) {
      return sendWorkspaceError(err, res, next);
    }
  }
);

router.post(
  '/market/:marketCode/orders/:reference/distribute',
  attachHubExecutionCapability('execution.distribution.run'),
  requireHubWorkspaceAction,
  async (req, res, next) => {
    try {
      const result = await workspace.distributeSingleOrder(req.params.reference, req.workspaceMarket);
      return res.json({ ok: true, action: 'distribute_order', result });
    } catch (err) {
      return sendWorkspaceError(err, res, next);
    }
  }
);

router.post(
  '/market/:marketCode/parcels/:reference/ship',
  attachHubExecutionCapability('execution.parcel.ship'),
  requireHubWorkspaceAction,
  async (req, res, next) => {
    try {
      const result = await workspace.scanParcel(
        req.params.reference,
        'ship',
        req.workspaceMarket,
        actionActor(req),
        req.body
      );
      return res.json({ ok: true, action: 'ship', result });
    } catch (err) {
      return sendWorkspaceError(err, res, next);
    }
  }
);

router.post(
  '/market/:marketCode/orders/:reference/confirm-cash',
  attachRelayExecutionCapability('execution.cash.confirm'),
  requireRelayWorkspaceAction,
  requireRelayPhysicalMarket,
  async (req, res, next) => {
    try {
      const result = await workspace.confirmCash(
        req.params.reference,
        req.workspaceMarket,
        {...actionActor(req),taskLeaseToken:req.get('X-Hub-Task-Session'),
          // Marché prouvé par la capability, jamais fourni par le client.
          ...(req.marketExecution?.persisted_role === 'market_operator' ? {delegatedMarketId:req.marketExecution.market_id} : {})}
      );
      return sendCashConfirmationResult(res, result);
    } catch (err) {
      return sendWorkspaceError(err, res, next);
    }
  }
);

// Relais live — contenu réellement expédié (Expédition → KOM-BOX → commandes → articles) et réception attestée PAR LE RELAIS.
router.get(
  '/market/:marketCode/relay-shipments',
  requireWorkspaceReadAccess,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      const relaisId = req.user && req.user.role === 'agent_relais' ? req.user.relais_id || null : null;
      return res.json(await relayReceipts.listRelayShipments({ market: req.workspaceMarket, relaisId }));
    } catch (err) {
      return sendWorkspaceError(err, res, next);
    }
  }
);

// Scan du sac au relais : seul le colis de cette expédition et de ce relais est visible.
router.get(
  '/market/:marketCode/relay-shipments/:reference/bags/:bagRef',
  attachRelayExecutionCapability('execution.parcel.receive'),
  requireRole(['admin', 'agent_relais']),
  requireRelayPhysicalMarket,
  async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      const result = await bagBox.getBagAtRelay({
        bagReference: req.params.bagRef, shipmentReference: req.params.reference,
        expectedMarketId: req.workspaceMarket.id,
        relaisId: req.relayMarketAuthority ? req.relayMarketAuthority.relais_id : null,
      });
      return res.json(result);
    } catch (err) { return sendWorkspaceError(err, res, next); }
  }
);

// V44 receipt coordination uses exactly the same execution and physical-relay binding as the canonical receipt writer.
function relayReceiptTaskInput(req){
  const role=req.user?.persisted_role||req.user?.role;
  if(role!=='agent_relais'||!req.relayMarketAuthority?.relais_id)throw Object.assign(Error('Agent relais rattaché requis.'),{status:403,code:'HUB_TASK_RELAY_FORBIDDEN'});
  return {market:req.workspaceMarket,actor:{id:req.user.id,role,relais_id:req.relayMarketAuthority.relais_id},reference:req.params.reference,token:req.get('X-Hub-Task-Session'),operation:req.body?.operation};
}
router.get('/market/:marketCode/relay-shipments/:reference/task-lease',
  attachRelayExecutionCapability('execution.parcel.receive'),requireRole(['agent_relais']),requireRelayPhysicalMarket,
  async(req,res,next)=>{try{res.set('Cache-Control','private, no-store');return res.json(await relayReceipts.readReceiptTask(relayReceiptTaskInput(req)));}catch(err){return sendWorkspaceError(err,res,next);}});
router.post('/market/:marketCode/relay-shipments/:reference/task-lease',
  attachRelayExecutionCapability('execution.parcel.receive'),requireRole(['agent_relais']),requireRelayPhysicalMarket,
  async(req,res,next)=>{try{res.set('Cache-Control','private, no-store');return res.json(await relayReceipts.changeReceiptTask(relayReceiptTaskInput(req)));}catch(err){return sendWorkspaceError(err,res,next);}});

router.post(
  '/market/:marketCode/relay-shipments/:reference/receive',
  attachRelayExecutionCapability('execution.parcel.receive'),
  requireRole(['agent_relais']),
  requireRelayPhysicalMarket,
  async (req, res, next) => {
    try {
      const result = await relayReceipts.receiveShipment({
        market: req.workspaceMarket,
        actor: { ...actionActor(req), relais_id: req.user && req.user.relais_id, taskSession: req.get('X-Hub-Task-Session') },
        reference: req.params.reference,
        body: req.body || {},
      });
      return res.status(201).json({ ok: true, action: 'relay_shipment_receive', result });
    } catch (err) {
      return sendWorkspaceError(err, res, next);
    }
  }
);

router.post(
  '/market/:marketCode/parcels/:reference/receive',
  attachRelayExecutionCapability('execution.parcel.receive'),
  requireRelayWorkspaceAction,
  requireRelayPhysicalMarket,
  async (req, res, next) => {
    try {
      const result = await workspace.scanParcel(
        req.params.reference,
        'receive',
        req.workspaceMarket,
        actionActor(req),
        req.body
      );
      return res.json({ ok: true, action: 'receive', result });
    } catch (err) {
      return sendWorkspaceError(err, res, next);
    }
  }
);

router.post(
  '/market/:marketCode/parcels/:reference/collect',
  attachRelayExecutionCapability('execution.parcel.collect'),
  requireRelayWorkspaceAction,
  requireRelayPhysicalMarket,
  async (req, res, next) => {
    try {
      const result = await workspace.scanParcel(
        req.params.reference,
        'collect',
        req.workspaceMarket,
        actionActor(req),
        req.body
      );
      return res.json({ ok: true, action: 'collect', result });
    } catch (err) {
      return sendWorkspaceError(err, res, next);
    }
  }
);

router.post(
  '/market/:marketCode/inventory/items/:itemId/assign',
  attachHubExecutionCapability('execution.inventory.assign'),
  requireHubWorkspaceAction,
  async (req, res, next) => {
    try {
      const parcelReference = req.body && req.body.parcel_ref;
      const result = await workspace.assignInventory(
        req.params.itemId,
        parcelReference,
        req.workspaceMarket
      );
      return res.json({ ok: true, action: 'assign_inventory', result });
    } catch (err) {
      return sendWorkspaceError(err, res, next);
    }
  }
);

module.exports = router;
module.exports._test = {
  rejectClientMarketAuthority,
  resolveRequestedMarket,
  requireRelayMarketBinding,
  requireWorkspaceReadAccess,
  requireRelayPhysicalMarket,
  actionActor,
  sendCashConfirmationResult,
  sendWorkspaceError,
};
