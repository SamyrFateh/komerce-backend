/**
 * @komerce-arch
 * @role          purchasing
 * @domain        purchasing
 * @layer         route
 * @criticality   medium
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       response_or_domain_result, side_effects
 * @depends       db.js, middleware/auth.js, services/g6-recipe-po-cancel-service.js, services/global-task-leases.js, services/hub-authorization-service.js, services/purchasing-admin-service.js, services/purchasing-canonical-money.js, services/purchasing-engagement-service.js, services/purchasing-grouped-service.js, services/purchasing-line-anomaly.js, services/purchasing-order-detail.js, services/purchasing-stage-notes.js, services/purchasing-trigger-service.js, services/supplier-payment-settlement-service.js
 * @used-by       bootstrap/api-routes.js
 * @db-read       orders, product_suppliers, purchase_orders, suppliers, supplier_execution_payments, supplier_payment_settlements
 * @db-write      product_suppliers, suppliers, supplier_payment_settlements
 * @db-txn        resolve_before_behavior_change
 * @doctrine      resolve_before_behavior_change
 * @impact-areas  unknown
 * @version       2026-06
 */

/**
 * KOMERCE — Purchasing Routes v8.2
 *
 * Routes HTTP admin uniquement — logique métier déléguée aux services :
 *   • triggerPurchasing   → services/purchasing-trigger-service.js
 *
 * module.exports.triggerPurchasing est ré-exporté pour la compatibilité
 * avec payments.js, pickup-secret.js, repair-ordered-without-purchase-orders.js.
 *
 * Routes exposées :
 *   GET  /api/purchasing                              → pipeline sourcing en cours
 *   GET  /api/purchasing/suppliers                    → liste fournisseurs actifs
 *   POST /api/purchasing/suppliers                    → créer un fournisseur
 *   POST /api/purchasing/suppliers/:id/map            → mapper un produit → fournisseur
 *   DELETE /api/purchasing/suppliers/:id              → supprimer un fournisseur
 *   GET  /api/purchasing/order/:order_id/completeness → état de réception d'une commande [v8.2]
 *   GET  /api/purchasing/:order_id                    → achats liés à une commande
 *   POST /api/purchasing/:order_id/confirm            → confirmer manuellement un achat
 *   POST /api/purchasing/:id/receive                  → 410 DECLARATIVE_RECEIVE_CLOSED (réception = POST /api/scans/hub/receive)
 *   DELETE /api/purchasing/po/:po_id                  → annuler une purchase order
 *
 * Forme regroupée (modèle unique) :
 *   GET  /api/purchasing/open-lines[?market_id=]      → lignes ouvertes par (fournisseur, hub, marché), filtre opérateur
 *   GET  /api/purchasing/po/:po_id                    → lecture d'une PO regroupée (lignes + marchés)
 *   POST /api/purchasing/po/prepare                   → PO regroupée draft + rattachement des lignes
 *   POST /api/purchasing/po/:po_id/attach             → ajouter des lignes ouvertes à une PO draft (même marché)
 *   POST /api/purchasing/po/:po_id/detach             → détacher des lignes d'une PO draft
 *   POST /api/purchasing/po/:po_id/discard            → abandonner une PO draft
 *   POST /api/purchasing/lines/:id/cancel             → annuler une ligne ouverte ou en brouillon
 * Engagement (PR 5) :
 *   POST /api/purchasing/po/:po_id/submit             → soumettre une PO draft (préparation par groupe, message agrégé)
 *   POST /api/purchasing/po/:po_id/sent               → enregistrer l'envoi réellement effectué (canal, auteur, heure ; immuable)
 *   POST /api/purchasing/po/:po_id/confirm            → confirmer une PO notified ligne par ligne (reliquat en ligne ouverte)
 *   POST /api/purchasing/lines                        → créer une ligne ouverte manuellement (ex. reliquat chez un autre fournisseur)
 *   POST /api/purchasing/lines/:id/settle             → clôturer une ligne confirmée (reliquat en ligne ouverte)
 * Coût d'achat réel (migration 294) :
 *   POST /api/purchasing/supplier-payments/:payment_id/finance-settlements → Finance uniquement, débit natif, preuve, B4
 *   POST /api/purchasing/supplier-payments/:payment_id/settlements → alias historique, même garde Finance B4, aucun writer Achats
 *   GET  /api/purchasing/supplier-payments/:payment_id/settlements → lister les règlements du paiement
 */

'use strict';

const express  = require('express');
const router   = express.Router();
const { isRecipeSupplierName } = require('../utils/recipe-data');
const db       = require('../db');
const { authenticate, requireRole } = require('../middleware/auth');
const log = require('../utils/logger').child({ module: 'purchasing' });

const { triggerPurchasing } = require('../services/purchasing-trigger-service');
const { resolveCanonicalMappingMoney } = require('../services/purchasing-canonical-money');
const { deleteSupplier, confirmPurchaseOrder, cancelPurchaseOrder } = require('../services/purchasing-admin-service');
const grouped = require('../services/purchasing-grouped-service');
const { getPurchaseOrderDetail } = require('../services/purchasing-order-detail');
const engagement = require('../services/purchasing-engagement-service');
const g6RecipePo = require('../services/g6-recipe-po-cancel-service');
const settlements = require('../services/supplier-payment-settlement-service');
const hubAuth = require('../services/hub-authorization-service');
const poNotes = require('../services/purchasing-stage-notes');
const lineAnomaly = require('../services/purchasing-line-anomaly');
const {hasDashboardGlobalAuthority}=require('../middleware/require-dashboard-global-authority');

const guard = [authenticate, requireRole(['admin'])];
// Le Hub constitue et suit ses PO regroupées (mission #3247) ; le reste des achats reste réservé à l'admin.
const groupedGuard = [authenticate, requireRole(['admin', 'agent_hub'])];
// Le grant d'engagement existant identifie le responsable des achats Hub.
// Administration centrale: conserver la voie de maintenance existante.
async function requireHubPurchaseOwner(req,res,next) {
  try {
    if (req.user?.role === 'admin') return next();
    if (req.user?.role !== 'agent_hub' || !req.user.id ||
        !await hubAuth.hasGrant(db, req.user.id, 'purchase_commitment')) {
      return res.status(403).json({code:'HUB_PURCHASE_OWNER_REQUIRED',error:'Achat reserve au responsable Hub.'});
    }
    return next();
  } catch (error) { return next(error); }
}
const purchaseOwnerGuard = [...groupedGuard, requireHubPurchaseOwner];

// ─── GET /api/purchasing — pipeline sourcing en cours ────────────────────────

router.get('/', ...guard, async (req, res, next) => {
  try {
    const { status } = req.query;
    const conditions = ['1=1'];
    const params     = [];
    if (status) { conditions.push(`po.status = $${params.length + 1}`); params.push(status); }

    const { rows } = await db.query(`
      SELECT
        po.*,
        o.reference AS order_ref,
        o.status    AS order_status,
        s.name      AS supplier_name,
        s.platform,
        s.auto_order,
        s.contact_phone
      FROM purchase_orders po
      LEFT JOIN orders o ON o.id  = po.order_id
      JOIN suppliers s ON s.id  = po.supplier_id
      WHERE ${conditions.join(' AND ')}
      ORDER BY po.created_at DESC
      LIMIT 100
    `, params);

    res.json({ purchase_orders: rows, total: rows.length });
  } catch(err) { next(err); }
});

// ═══════════════════════════════════════════════════════════════════════════════
//   FORME REGROUPÉE (PR 4) — déclarées avant /:order_id pour éviter conflit Express
// ═══════════════════════════════════════════════════════════════════════════════

// Champs de diagnostic relayés tels quels (verdicts de soumission, écarts de lignes de confirmation…).
const GROUPED_ERROR_EXTRAS = ['cap_currency', 'already_settled_currency', 'settled_currency', 'fees_kmf', 'verdicts', 'missing', 'extra', 'received_quantity', 'confirmed_quantity', 'quantity', 'purchase_line_id', 'provider', 'details', 'requested', 'attached', 'detached'];

function groupedError(err, res, next) {
  if (err && err.status) {
    const body = { error: err.message, code: err.code, current_status: err.current_status };
    for (const key of GROUPED_ERROR_EXTRAS) if (err[key] !== undefined) body[key] = err[key];
    return res.status(err.status).json(body);
  }
  return next(err);
}

router.get('/open-lines', ...groupedGuard, async (req, res, next) => {
  try { res.json(await grouped.listOpenLines({ market_id: req.query.market_id })); } catch (err) { groupedError(err, res, next); }
});

router.get('/po/:po_id', ...groupedGuard, async (req, res, next) => {
  try { res.json(await getPurchaseOrderDetail(req.params.po_id)); } catch (err) { groupedError(err, res, next); }
});

router.get('/po/:po_id/stage-notes/:stage', ...groupedGuard, async (req,res,next)=>{
  try {
    const notes=await poNotes.list(req.params.po_id,req.params.stage,req.user);
    res.set('Cache-Control','private, no-store').json({notes});
  } catch(err){groupedError(err,res,next);}
});
router.post('/po/:po_id/stage-notes/:stage', ...groupedGuard, async (req,res,next)=>{
  try {
    const note=await poNotes.add(req.params.po_id,req.params.stage,req.user,req.body?.content);
    res.set('Cache-Control','private, no-store').status(201).json({note});
  } catch(err){groupedError(err,res,next);}
});

// V42 (C3) : anomalie fournisseur par ligne = incident canonique (aucune quantité, annulation ni remboursement automatique).
router.get('/po/:po_id/anomalies', ...groupedGuard, async (req, res, next) => {
  try {
    const data = await lineAnomaly.listPoAnomalies(req.params.po_id);
    const canResolve = await hubAuth.holdsAuthorization(db, req.user, 'purchase_commitment');
    res.set('Cache-Control', 'private, no-store').json({ ...data, can_resolve: canResolve });
  } catch (err) { groupedError(err, res, next); }
});
router.post('/po/:po_id/anomalies/:incident_id/resolve', ...groupedGuard, async (req, res, next) => {
  try {
    if (!await hubAuth.holdsAuthorization(db, req.user, 'purchase_commitment')) {
      return res.status(403).json({ code: 'ANOMALY_RESOLUTION_FORBIDDEN', error: 'Décision réservée à la Responsable Hub' });
    }
    const incident = await lineAnomaly.resolvePoAnomaly({
      poId: req.params.po_id, incidentId: req.params.incident_id, actorId: req.user.id,
      reference: req.body?.reference, action: req.body?.action,
    });
    res.json({ incident });
  } catch (err) { groupedError(err, res, next); }
});
router.post('/po/:po_id/lines/:line_id/anomaly', ...groupedGuard, async (req, res, next) => {
  try {
    const out = await lineAnomaly.reportLineAnomaly({ poId: req.params.po_id, lineId: req.params.line_id, actor: req.user, body: req.body || {} });
    res.status(out.created ? 201 : 200).json(out);
  } catch (err) { groupedError(err, res, next); }
});

router.get('/po/:po_id/commitment-pdf', ...groupedGuard, async (req, res, next) => {
  try {
    const pdf = await hubAuth.getCommitmentPdf(req.params.po_id);
    res.set('Cache-Control', 'private, no-store');
    res.attachment(`bon-commande-${req.params.po_id}.pdf`).send(pdf);
  } catch (err) { groupedError(err, res, next); }
});

router.post('/po/prepare', ...purchaseOwnerGuard, async (req, res, next) => {
  try {
    res.status(201).json(await grouped.preparePurchaseOrder(req.body || {}, { actor: req.user }));
  } catch (err) { groupedError(err, res, next); }
});

router.post('/po/:po_id/attach', ...purchaseOwnerGuard, async (req, res, next) => {
  try { res.json(await grouped.attachDraftLines(req.params.po_id, (req.body || {}).line_ids)); }
  catch (err) { groupedError(err, res, next); }
});

router.post('/po/:po_id/detach', ...purchaseOwnerGuard, async (req, res, next) => {
  try { res.json(await grouped.detachLines(req.params.po_id, (req.body || {}).line_ids)); } catch (err) { groupedError(err, res, next); }
});

// G6-CLEANUP : admin seulement, aucun fournisseur ni PSP contacté.
router.post('/po/:po_id/cancel-g6-recipe', ...guard, async (req,res,next)=>{
  try{res.json(await g6RecipePo.cancelRecipePo(req.params.po_id,{actor:req.user,reason:(req.body||{}).reason}));}
  catch(err){next(err);} // error-handler journalise code métier, SQLSTATE et contrainte.
});

router.post('/po/:po_id/discard', ...purchaseOwnerGuard, async (req, res, next) => {
  try { res.json(await grouped.discardPurchaseOrder(req.params.po_id)); } catch (err) { groupedError(err, res, next); }
});

router.post('/lines/:id/cancel', ...purchaseOwnerGuard, async (req, res, next) => {
  try { res.json(await grouped.cancelLine(req.params.id, (req.body || {}).reason)); } catch (err) { groupedError(err, res, next); }
});

// PR 5 — engagement : soumission, confirmation par PO (reliquat), clôture de ligne, création manuelle de ligne.
router.post('/po/:po_id/submit', ...purchaseOwnerGuard, async (req, res, next) => {
  try { res.json(await engagement.submitPurchaseOrder(req.params.po_id, { actor: req.user, taskSession: req.get('X-Hub-Task-Session'), ...(req.body?.simulated === true ? { body: { simulated: true } } : {}) })); } catch (err) { groupedError(err, res, next); }
});

router.post('/po/:po_id/sent', ...purchaseOwnerGuard, async (req, res, next) => {
  try {
    res.json(await engagement.recordPurchaseOrderSent(req.params.po_id, req.body || {}, { actor: req.user, taskSession: req.get('X-Hub-Task-Session') }));
  } catch (err) { groupedError(err, res, next); }
});

router.post('/po/:po_id/confirm', ...purchaseOwnerGuard, async (req, res, next) => {
  try {
    res.json(await engagement.confirmGroupedPurchaseOrder(req.params.po_id, req.body || {}, { actor: req.user, taskSession: req.get('X-Hub-Task-Session') }));
  } catch (err) { groupedError(err, res, next); }
});

router.get('/po/:po_id/reconciliation', ...groupedGuard, async (req, res, next) => {
  try { res.json(await engagement.getPurchaseReconciliation(req.params.po_id)); } catch (err) { groupedError(err, res, next); }
});

// P04 — autorisations de la directrice : grants (Admin central) et décisions tracées sur la PO (détenteur du grant actif).
router.get('/authorizations/grants', ...guard, async (req, res, next) => {
  try { res.json({ grants: await hubAuth.listGrants({ userId: req.query.user_id || null, activeOnly: req.query.all !== '1' }) }); } catch (err) { groupedError(err, res, next); }
});
router.post('/authorizations/grants', ...guard, async (req, res, next) => {
  try {
    const out = await hubAuth.grant({ userId: req.body && req.body.user_id, authorizationType: req.body && req.body.authorization_type, actor: req.user });
    res.status(out.idempotent_replay ? 200 : 201).json(out);
  } catch (err) { groupedError(err, res, next); }
});
router.post('/authorizations/grants/:grant_id/revoke', ...guard, async (req, res, next) => {
  try { res.json(await hubAuth.revoke({ grantId: req.params.grant_id, reason: req.body && req.body.reason, actor: req.user })); } catch (err) { groupedError(err, res, next); }
});
router.post('/po/:po_id/authorize-commitment', ...groupedGuard, async (req, res, next) => {
  try {
    const out = await hubAuth.decide({ purchaseOrderId: req.params.po_id, authorizationType: 'purchase_commitment', actor: req.user, body: req.body || {}, taskSession: req.get('X-Hub-Task-Session') });
    res.status(out.idempotent_replay ? 200 : 201).json(out);
  } catch (err) { groupedError(err, res, next); }
});
router.post('/po/:po_id/authorize-payment', ...groupedGuard, async (req, res, next) => {
  try {
    const out = await hubAuth.decide({ purchaseOrderId: req.params.po_id, authorizationType: 'supplier_payment', actor: req.user, body: req.body || {}, taskSession: req.get('X-Hub-Task-Session') });
    res.status(out.idempotent_replay ? 200 : 201).json(out);
  } catch (err) { groupedError(err, res, next); }
});

// L5 — décision séparée, append-only, du plafond d'écart vendeur/paiement.
router.post('/po/:po_id/variance-decision', ...groupedGuard, async (req, res, next) => {
  try {
    const out = await hubAuth.decideVariance({ purchaseOrderId: req.params.po_id, actor: req.user, body: req.body || {}, taskSession: req.get('X-Hub-Task-Session') });
    res.status(out.idempotent_replay ? 200 : 201).json(out);
  } catch (err) { groupedError(err, res, next); }
});

router.post('/lines', ...purchaseOwnerGuard, async (req, res, next) => {
  try { res.status(201).json(await engagement.createManualLine(req.body || {}, { actor: req.user })); } catch (err) { groupedError(err, res, next); }
});

router.post('/lines/:id/change-supplier', ...purchaseOwnerGuard, async (req, res, next) => {
  try { res.status(201).json(await engagement.changeLineSupplier(req.params.id, req.body || {}, { actor: req.user })); } catch (err) { groupedError(err, res, next); }
});

router.post('/lines/:id/settle', ...purchaseOwnerGuard, async (req, res, next) => {
  try { res.json(await engagement.settleLine(req.params.id, req.body || {}, { actor: req.user })); } catch (err) { groupedError(err, res, next); }
});

// B4: central Finance only. This is a second entry to the SAME persistence
// boundary, not a second writer. Admin's global READ is not ACT. The old
// purchasing endpoint remains during the migration/parity gate.
async function financePostingAuthority(req,res,next) {
  try {
    if(req.user?.role!=='finance'||!(await hasDashboardGlobalAuthority(req.user.id)))return res.status(403).json({code:'FINANCE_CENTRAL_AUTHORITY_REQUIRED',error:'Autorité Finance centrale explicite requise'});
    if(['market_id','marketId','market','actor_id','user_id','recorded_by'].some(k=>Object.hasOwn(req.body||{},k)||Object.hasOwn(req.query||{},k)))return res.status(400).json({code:'CLIENT_AUTHORITY_FORBIDDEN',error:'Le périmètre et l’identité sont résolus côté serveur'});
    return next();
  } catch(err){return next(err);}
}
const globalTasks=require('../services/global-task-leases');
function financeTaskInput(req){return {actor:req.user,paymentId:req.params.payment_id,token:req.get('X-Hub-Task-Session'),operation:req.body?.operation};}
router.get('/supplier-payments/:payment_id/task-lease',authenticate,financePostingAuthority,async(req,res,next)=>{try{res.set('Cache-Control','private, no-store');res.json(await globalTasks.read(db,globalTasks.financeScope,financeTaskInput(req)));}catch(e){groupedError(e,res,next);}});
router.post('/supplier-payments/:payment_id/task-lease',authenticate,financePostingAuthority,async(req,res,next)=>{try{res.set('Cache-Control','private, no-store');res.json(await globalTasks.change(db,globalTasks.financeScope,financeTaskInput(req)));}catch(e){groupedError(e,res,next);}});
router.get('/supplier-payments/finance-queue',authenticate,financePostingAuthority,async(req,res,next)=>{
  try{
    res.set('Cache-Control','private, no-store');
    res.json(await settlements.listFinanceQueue(db,req.user.id,{limit:req.query.limit,offset:req.query.offset}));
  }catch(err){groupedError(err,res,next);}
});
async function recordFinanceSettlement(req,res,next){
  try{
    const expectedActor=req.get('X-Finance-Actor');
    const out=await settlements.recordSettlement(db,req.params.payment_id,req.body||{},req.user.id,{requireB4:true,taskLeaseToken:req.get('X-Hub-Task-Session'),...(expectedActor===undefined?{}:{expectedActor})});
    res.status(out.idempotent_replay?200:201).json(out);
  }catch(err){groupedError(err,res,next);}
}
router.get('/supplier-payments/:payment_id/finance-settlements/:settlement_id',authenticate,financePostingAuthority,async(req,res,next)=>{
  try{
    res.set('Cache-Control','private, no-store');
    return res.json(await settlements.readFinanceSettlement(db,req.params.payment_id,req.params.settlement_id,req.user.id));
  }catch(err){groupedError(err,res,next);}
});
router.post('/supplier-payments/:payment_id/finance-settlements/close',authenticate,financePostingAuthority,async(req,res,next)=>{
  try{
    res.set('Cache-Control','private, no-store');
    return res.json(await settlements.closeFinanceOperation(db,req.params.payment_id,req.body,req.user.id,req.get('X-Finance-Actor')));
  }catch(err){groupedError(err,res,next);}
});
router.post('/supplier-payments/:payment_id/finance-settlements',authenticate,financePostingAuthority,recordFinanceSettlement);
// Historical URI retained solely as an alias of the same guarded Finance handler.
// An admin/Purchasing session can no longer invoke a settlement writer.
router.post('/supplier-payments/:payment_id/settlements',authenticate,financePostingAuthority,recordFinanceSettlement);

router.get('/supplier-payments/:payment_id/settlements', ...guard, async (req, res, next) => {
  try { res.json(await settlements.listSettlements(db, req.params.payment_id)); } catch (err) { groupedError(err, res, next); }
});

// ═══════════════════════════════════════════════════════════════════════════════
//   GESTION FOURNISSEURS — déclarées avant /:order_id pour éviter conflit Express
// ═══════════════════════════════════════════════════════════════════════════════

// ─── GET /api/purchasing/suppliers ───────────────────────────────────────────

router.get('/suppliers', ...groupedGuard, async (req, res, next) => {
  try {
    const { platform, active } = req.query;
    const productId = typeof req.query.product_id === 'string' ? req.query.product_id.trim() : null;
    if (productId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productId)) {
      return res.status(400).json({ error: 'product_id invalide' });
    }
    const conditions = ['1=1'];
    const params     = [];

    if (platform) { conditions.push('s.platform = $' + (params.length + 1)); params.push(platform); }
    if (active !== undefined) { conditions.push('s.is_active = $' + (params.length + 1)); params.push(active === 'true'); }
    conditions.push('s.deleted_at IS NULL');
    // Le paramètre produit est ajouté uniquement si demandé (compatibilité ancienne API).
    const productPlaceholder = productId ? '$' + (params.length + 1) : null;
    if (productId) params.push(productId);
    const matchingProductSql = productPlaceholder
      ? 'MAX(CASE WHEN ps.product_id = ' + productPlaceholder + '::uuid THEN ps.id::text END)::uuid'
      : 'NULL::uuid';

    const { rows } = await db.query(`
      SELECT
        s.*,
        ${matchingProductSql} AS matching_product_supplier_id,
        ${productPlaceholder ? 'MAX(ps.supplier_price_aed) FILTER (WHERE ps.product_id = ' + productPlaceholder + '::uuid)' : 'NULL::numeric'} AS matching_price_aed,
        COUNT(DISTINCT ps.product_id) AS products_mapped,
        COUNT(DISTINCT po.id)         AS purchase_orders_total
      FROM suppliers s
      LEFT JOIN product_suppliers ps ON ps.supplier_id = s.id AND ps.is_active = TRUE AND ps.deleted_at IS NULL
      LEFT JOIN purchase_orders   po ON po.supplier_id = s.id
      WHERE ${conditions.join(' AND ')}
      GROUP BY s.id
      ORDER BY s.name
    `, params);

    const safe = rows.map(({ api_key_enc, api_secret_enc, ...s }) => ({
      ...s,
      recipe: isRecipeSupplierName(s.name),
      has_api_key: !!api_key_enc,
    }));

    res.json(safe);
  } catch(err) { next(err); }
});

// ─── POST /api/purchasing/suppliers — créer un fournisseur ───────────────────

// Le Hub crée ses fournisseurs locaux (local/whatsapp) dans son périmètre ; le catalogue global reste à l'admin.
function hubSupplierScope(req) { return req.user && req.user.role === 'agent_hub'; }

router.post('/suppliers', ...groupedGuard, async (req, res, next) => {
  try {
    const hubScoped = hubSupplierScope(req);
    const {
      name, platform, contact_name, contact_phone, contact_email,
      api_key_enc, api_secret_enc, account_id,
      auto_order = false, lead_time_days = 2, notes,
    } = req.body;

    if (!name || !platform) {
      return res.status(400).json({ error: 'name et platform obligatoires' });
    }
    if (hubScoped && (!['local', 'whatsapp'].includes(platform) || auto_order || api_key_enc || api_secret_enc || account_id)) {
      return res.status(403).json({ error: 'Le Hub ne crée que des fournisseurs locaux ou WhatsApp, sans accès API', code: 'HUB_SUPPLIER_SCOPE' });
    }

    const { rows: [supplier] } = await db.query(`
      INSERT INTO suppliers
        (name, platform, contact_name, contact_phone, contact_email,
         api_key_enc, api_secret_enc, account_id,
         auto_order, lead_time_days, notes, owner_scope, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
      RETURNING id, name, platform, auto_order, lead_time_days, is_active, created_at, owner_scope
    `, [name, platform, contact_name, contact_phone, contact_email,
        api_key_enc, api_secret_enc, account_id,
        auto_order, lead_time_days, notes, hubScoped ? 'hub' : null, req.user && req.user.id ? req.user.id : null]);

    res.status(201).json(supplier);
  } catch(err) { next(err); }
});

// ─── POST /api/purchasing/suppliers/:id/map — mapper produit → fournisseur ───

router.post('/suppliers/:id/map', ...groupedGuard, async (req, res, next) => {
  try {
    if (hubSupplierScope(req)) {
      const { rows: [own] } = await db.query(
        `SELECT 1 FROM suppliers WHERE id = $1 AND owner_scope = 'hub' AND deleted_at IS NULL`, [req.params.id]
      );
      if (!own) return res.status(403).json({ error: 'Le Hub ne mappe que ses propres fournisseurs locaux', code: 'HUB_SUPPLIER_SCOPE' });
      if (!(Number((req.body || {}).supplier_price_aed) > 0)) {
        return res.status(400).json({ error: 'supplier_price_aed obligatoire (prix réel du fournisseur local)' });
      }
    }
    const {
      product_id,
      supplier_sku,
      supplier_url,
      supplier_price_aed = null,
      min_order_qty = 1,
      priority = null,
      notes,
    } = req.body;

    // Priorité unique par produit parmi les associations actives (ux_product_suppliers_active_priority) :
    // explicite (conflit = 409) ou attribuée automatiquement à la première priorité libre après la plus haute.
    if (priority !== null && !(Number.isInteger(Number(priority)) && Number(priority) > 0)) {
      return res.status(400).json({ error: 'priority doit être un entier strictement positif' });
    }

    if (!product_id || !supplier_sku) {
      return res.status(400).json({ error: 'product_id et supplier_sku obligatoires' });
    }

    if (supplier_price_aed !== null && !(Number(supplier_price_aed) > 0)) {
      return res.status(400).json({ error: 'supplier_price_aed doit être strictement positif lorsqu’il est fourni' });
    }

    if (supplier_price_aed === null) {
      const canonicalMoney = await resolveCanonicalMappingMoney(db, product_id, supplier_sku);
      if (!canonicalMoney) {
        return res.status(400).json({
          error: 'supplier_price_aed obligatoire pour un mapping legacy sans prix canonique SKU/SOI résolu',
        });
      }
    }

    const { rows: [{ next_priority: nextPriority }] } = await db.query(
      `SELECT COALESCE(MAX(priority), 0) + 1 AS next_priority FROM product_suppliers
        WHERE product_id = $1 AND is_active = TRUE AND deleted_at IS NULL`, [product_id]);
    const explicitPriority = priority === null ? null : Number(priority);

    const { rows: [mapping] } = await db.query(`
      INSERT INTO product_suppliers
        (product_id, supplier_id, supplier_sku, supplier_url,
         supplier_price_aed, min_order_qty, priority, notes)
      VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7::int, $9::int),$8)
      ON CONFLICT (product_id, supplier_id) DO UPDATE SET
        supplier_sku       = EXCLUDED.supplier_sku,
        supplier_url       = EXCLUDED.supplier_url,
        supplier_price_aed = EXCLUDED.supplier_price_aed,
        min_order_qty      = EXCLUDED.min_order_qty,
        priority           = CASE
          WHEN $7::int IS NOT NULL THEN $7::int
          WHEN product_suppliers.is_active AND product_suppliers.deleted_at IS NULL THEN product_suppliers.priority
          ELSE $9::int END,
        notes              = EXCLUDED.notes,
        is_active          = TRUE,
        updated_at         = NOW()
      RETURNING *
    `, [product_id, req.params.id, supplier_sku, supplier_url,
        supplier_price_aed, min_order_qty, explicitPriority, notes, nextPriority]);

    res.status(201).json(mapping);
  } catch(err) {
    // Priorité unique par produit parmi les associations actives (ux_product_suppliers_active_priority).
    if (err.code === '23505' && /ux_product_suppliers_active_priority/.test(err.constraint || err.message || '')) {
      return res.status(409).json({ error: 'Priorité déjà utilisée par une autre association active de ce produit', code: 'PRODUCT_SUPPLIER_PRIORITY_CONFLICT' });
    }
    next(err);
  }
});

// ─── DELETE /api/purchasing/suppliers/:id — supprimer un fournisseur ──────────

router.delete('/suppliers/:id', ...guard, async (req, res, next) => {
  try {
    const forceDelete = req.headers['x-force-delete'] === 'true';
    const result = await deleteSupplier(req.params.id, forceDelete);
    res.json(result);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message, code: err.code, details: err.details });
    next(err);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
//   COMMANDES PAR ORDER_ID — déclaré après /suppliers pour éviter conflit Express
// ═══════════════════════════════════════════════════════════════════════════════

// ─── GET /api/purchasing/order/:order_id/completeness [v8.2] ─────────────────

router.get('/order/:order_id/completeness', ...guard, async (req, res, next) => {
  try {
    const { order_id } = req.params;

    // Lecture par la vue de progression : l'engagé et le reçu viennent des lignes, pas de purchase_orders.qty.
    const { rows: pos } = await db.query(`
      SELECT
        po.id, po.status, po.supplier_id,
        SUM(v.quantity)::int          AS qty,
        SUM(v.received_quantity)::int AS received_qty,
        s.name AS supplier_name,
        SUM(v.received_quantity)::int AS received,
        SUM(v.quantity)::int          AS ordered,
        (SUM(v.quantity) - SUM(v.received_quantity))::int AS remaining
      FROM v_purchase_line_progress v
      JOIN purchase_orders po ON po.id = v.purchase_order_id
      JOIN suppliers s ON s.id = po.supplier_id
      WHERE v.order_id = $1
      GROUP BY po.id, po.status, po.supplier_id, s.name
      ORDER BY MIN(po.created_at) ASC
    `, [order_id]);

    if (!pos.length) {
      return res.status(404).json({ error: 'Aucune purchase order pour cette commande' });
    }

    const totalOrdered  = pos.reduce((s, p) => s + (p.ordered  || 0), 0);
    const totalReceived = pos.reduce((s, p) => s + (p.received || 0), 0);
    const allReceived   = pos.every(p => p.status === 'hub_received' || p.status === 'cancelled');
    const anyPending    = pos.some(p => ['pending', 'notified', 'confirmed', 'shipped'].includes(p.status));

    res.json({
      order_id,
      complete:        allReceived,
      any_pending:     anyPending,
      total_ordered:   totalOrdered,
      total_received:  totalReceived,
      total_remaining: totalOrdered - totalReceived,
      purchase_orders: pos,
    });
  } catch (err) { next(err); }
});

// ─── GET /api/purchasing/:order_id ───────────────────────────────────────────

router.get('/:order_id', ...guard, async (req, res, next) => {
  try {
    const { rows } = await db.query(`
      SELECT po.*, s.name AS supplier_name, s.platform, s.contact_phone, s.auto_order
      FROM purchase_orders po
      JOIN suppliers s ON s.id = po.supplier_id
      WHERE po.id IN (SELECT v.purchase_order_id FROM v_purchase_line_progress v
                       WHERE v.order_id = $1 AND v.purchase_order_id IS NOT NULL)
      ORDER BY po.created_at ASC
    `, [req.params.order_id]);

    res.json(rows);
  } catch(err) { next(err); }
});

// ─── POST /api/purchasing/:order_id/confirm ───────────────────────────────────

router.post('/:order_id/confirm', ...guard, async (req, res, next) => {
  try {
    if (!req.body.purchase_order_id) {
      return res.status(400).json({ error: 'purchase_order_id obligatoire' });
    }
    const result = await confirmPurchaseOrder(
      req.body.purchase_order_id,
      req.params.order_id,
      req.body
    );
    res.json(result);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message, current_status: err.current_status, ...(err.code ? { code: err.code } : {}) });
    next(err);
  }
});

// ─── POST /api/purchasing/:id/receive — FERMÉ (C2) ───────────────────────────
// La réception déclarative (incrément de purchase_orders.received_qty) n'est plus une preuve : la seule
// réception valable est physique (POST /api/scans/hub/receive → placement RECEIVE, quarantaine, idempotence).
// Aucune écriture received_qty de remplacement : 410 contrôlé avec le chemin canonique.
router.post('/:id/receive', ...guard, (req, res) => {
  res.status(410).json({
    error: 'Réception déclarative fermée : réceptionner le colis fournisseur via le parcours hub physique.',
    code: 'DECLARATIVE_RECEIVE_CLOSED',
    canonical: 'POST /api/scans/hub/receive',
  });
});

// ─── DELETE /api/purchasing/po/:po_id — annuler une purchase order ────────────

router.delete('/po/:po_id', ...guard, async (req, res, next) => {
  try {
    const forceDelete = req.headers['x-force-delete'] === 'true';
    const result = await cancelPurchaseOrder(req.params.po_id, forceDelete);
    res.json(result);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message, current_status: err.current_status, ...(err.code ? { code: err.code } : {}) });
    next(err);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
//   EXPORTS — façade publique inchangée (compatibilité payments.js, pickup-secret.js)
// ═══════════════════════════════════════════════════════════════════════════════

module.exports = router;
module.exports.triggerPurchasing = triggerPurchasing;
