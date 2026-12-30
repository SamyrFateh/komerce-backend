/**
 * @komerce-arch
 * @role          hub-opaque-scan-labels
 * @domain        logistics
 * @layer         service
 * @criticality   critical
 * @inputs        authorized_market_scope, verified_allocation_or_box, actor_id
 * @outputs       immutable_opaque_qr_label, print_document, read_only_scan_resolution
 * @depends       crypto, qrcode, db, services/order-reference-v2.js
 * @used-by       routes/admin-operations-workspace.js, services/hub-physical-identity.js
 * @db-read       hub_scan_labels, hub_scan_label_box_scans, hub_purchase_allocations, hub_physical_unit_placements, hub_physical_units, orders, relais, markets, order_items, purchase_lines, purchase_orders
 * @db-write      hub_scan_labels
 * @db-write-via:order-reference-v2 order_reference_unit_labels
 * @db-txn        issue transaction caller-owned; scan resolution read-only
 * @doctrine      QR_is_identity_not_authorization; no_personal_data_or_commercial_reference_on_paper
 * @impact-areas  hub, relay, logistics, scanning, G6
 * @version       2026-11-v35-qr-at-creation
 */
'use strict';

const { randomBytes, createHash, createHmac, timingSafeEqual } = require('crypto');
const QRCode = require('qrcode');
const referenceV2 = require('./order-reference-v2');
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const OPAQUE = /^KQ1_[A-F0-9]{32}$/;
const ALIAS = /^[A-HJ-NP-Z2-9]{8}$/;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_ARTICLES = 250;

class LabelError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
function validId(value) {
  if (typeof value !== 'string' || !UUID.test(value)) throw new LabelError(400, 'HUB_LABEL_ID_INVALID');
  return value;
}
function validScope(value) { return validId(value); }
function shortAlias() {
  const bytes = randomBytes(8);
  return [...bytes].map(n => ALPHABET[n % ALPHABET.length]).join('');
}
function qrValue() { return 'KQ1_' + randomBytes(16).toString('hex').toUpperCase(); }
/**
 * Étiquette vierge de KomBox : imprimée d'avance, elle ne vit dans aucune table. Sa signature prouve que Komerce l'a émise ;
 * le premier scan l'attache à une seule KomBox, et l'unicité de qr_value interdit de la réutiliser.
 */
function blankSignature(token) {
  const secret=process.env.QR_SECRET||process.env.JWT_SECRET;
  if(!secret) throw new Error('QR_SECRET requis pour les étiquettes vierges');
  return createHmac('sha256',secret).update('komerce-kombox-vierge:'+token).digest('hex').slice(0,12).toUpperCase();
}
function blankAlias(value) {
  return [...createHash('sha256').update('alias:'+value).digest().subarray(0,8)].map(n=>ALPHABET[n%ALPHABET.length]).join('');
}
function newBlankBoxLabel() {
  const token=randomBytes(10).toString('hex').toUpperCase(),qr='KQ1_'+token+blankSignature(token);
  return {qr_value:qr,short_alias:blankAlias(qr)};
}
function readBlankBoxLabel(code) {
  const m=/^KQ1_([A-F0-9]{20})([A-F0-9]{12})$/.exec(String(code||''));
  if(!m||!timingSafeEqual(Buffer.from(m[2]),Buffer.from(blankSignature(m[1])))) return null;
  return {qr_value:code,short_alias:blankAlias(code)};
}
function normalizeScan(input) {
  const code = String(input || '').trim().toUpperCase();
  if (!OPAQUE.test(code) && !ALIAS.test(code)) throw new LabelError(400, 'HUB_LABEL_CODE_INVALID');
  return code;
}
async function loadArticle(q, allocationId, marketId) {
  const { rows:[row] } = await q.query(
    `SELECT a.id,a.market_id,a.order_id,a.order_item_id,a.product_sku_id,o.relais_id,o.reference AS order_reference
       FROM hub_purchase_allocations a JOIN orders o ON o.id=a.order_id
      WHERE a.id=$1 AND a.market_id=$2 AND o.market_id=$2
      FOR UPDATE OF a`, [validId(allocationId), validScope(marketId)]
  );
  if (!row || !row.relais_id) throw new LabelError(404,'HUB_LABEL_ARTICLE_NOT_FOUND');
  const { rows:[received] } = await q.query(
    `SELECT COALESCE(SUM(quantity),0)::integer AS qty
       FROM hub_physical_unit_placements
      WHERE allocation_id=$1 AND operation_type='RECEIVE'`, [row.id]
  );
  const count = Number(received.qty);
  if (!Number.isSafeInteger(count) || count < 1) throw new LabelError(409,'HUB_LABEL_NOT_PHYSICALLY_RECEIVED');
  if (count > MAX_ARTICLES) throw new LabelError(409,'HUB_LABEL_BATCH_TOO_LARGE');
  return { ...row, count };
}
async function insertOpaque(q, {type,allocationId=null,number=null,boxId=null,marketId,relaisId,actorId,blank=null}) {
  for (let attempt=0; attempt<16; attempt++) {
    const token=blank?blank.qr_value:qrValue(), alias=blank?blank.short_alias:shortAlias();
    const {rows} = await q.query(
      `INSERT INTO hub_scan_labels
        (target_type,allocation_id,unit_number,physical_unit_id,market_id,relais_id,qr_value,short_alias,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT DO NOTHING
       RETURNING id,target_type,allocation_id,unit_number,physical_unit_id,market_id,relais_id,qr_value,short_alias`,
      [type,allocationId,number,boxId,marketId,relaisId,token,alias,actorId]
    );
    if (rows.length) return rows[0];
    // For an already issued label, the natural key wins. Return that exact label.
    const {rows:existing} = await q.query(
      type==='ARTICLE'
        ? "SELECT * FROM hub_scan_labels WHERE allocation_id=$1 AND unit_number=$2 AND target_type='ARTICLE'"
        : "SELECT * FROM hub_scan_labels WHERE physical_unit_id=$1 AND target_type='COMBOX'",
      type==='ARTICLE'?[allocationId,number]:[boxId]
    );
    if (existing.length) return existing[0];
    if (blank) throw new LabelError(409,'HUB_LABEL_BLANK_ALREADY_USED');
  }
  throw new LabelError(409,'HUB_LABEL_CODE_COLLISION_RETRY');
}
async function issueArticleLabels(q,{allocationId,marketId,actorId}) {
  const item=await loadArticle(q,allocationId,marketId);
  // Hub Scan First : identités déjà réservées à la PO puis activées pièce par pièce — jamais une seconde série.
  const {rows:activated}=await q.query(
    `SELECT * FROM hub_scan_labels WHERE target_type='ARTICLE' AND allocation_id=$1
       AND purchase_line_id IS NOT NULL AND activated_at IS NOT NULL AND retired_at IS NULL ORDER BY unit_number`,[item.id]);
  if(activated.length){
    const bound=[];
    for(const row of activated) bound.push(referenceV2.isOrderReference(item.order_reference)
      ? {...row,...await referenceV2.bindHubLabel(q,{orderId:item.order_id,orderItemId:item.order_item_id,labelId:row.id,parentReference:item.order_reference})}
      : row);
    return bound;
  }
  const unitReferences = new Map();
  for(let number=1;number<=item.count;number++) {
    const label = await insertOpaque(q,{type:'ARTICLE',allocationId:item.id,number,
      marketId:item.market_id,relaisId:item.relais_id,actorId:validId(actorId)});
    if (referenceV2.isOrderReference(item.order_reference)) {
      unitReferences.set(label.id, await referenceV2.bindHubLabel(q, {
        orderId:item.order_id, orderItemId:item.order_item_id, labelId:label.id,
        parentReference:item.order_reference,
      }));
    }
  }
  const {rows} = await q.query(
    "SELECT * FROM hub_scan_labels WHERE target_type='ARTICLE' AND allocation_id=$1 ORDER BY unit_number",
    [item.id]
  );
  if(rows.length!==item.count) throw new LabelError(409,'HUB_LABEL_RECEIVED_QUANTITY_MISMATCH');
  return rows.map(row=>unitReferences.has(row.id)?{...row,...unitReferences.get(row.id)}:row);
}
async function issueBoxLabel(q,{boxId,marketId,relaisId=null,actorId,blank=null}) {
  const {rows:[box]}=await q.query(
    "SELECT id,market_id,unit_type,state FROM hub_physical_units WHERE id=$1 FOR UPDATE",
    [validId(boxId)]
  );
  if(!box||box.unit_type!=='MARKET_PARCEL'||(box.market_id&&String(box.market_id)!==String(marketId)))
    throw new LabelError(404,'HUB_LABEL_BOX_NOT_IN_MARKET');
  // V35: the QR identity is issued at box creation and never re-issued. The relay
  // destination is only known once an article is placed, then bound exactly once.
  const {rows:destinations}=await q.query(
    `SELECT DISTINCT a.market_id,o.relais_id
       FROM hub_box_effective_placements p
       JOIN hub_purchase_allocations a ON a.id=p.allocation_id
       JOIN orders o ON o.id=a.order_id
      WHERE p.box_unit_id=$1`,[box.id]
  );
  if(destinations.length>1) throw new LabelError(409,'HUB_LABEL_BOX_DESTINATION_MISMATCH');
  let actualRelay=null;
  if(destinations.length===1){
    const destination=destinations[0];
    if(!destination.relais_id) throw new LabelError(409,'HUB_LABEL_BOX_DESTINATION_REQUIRED');
    if(String(destination.market_id)!==String(marketId)||
       (relaisId&&String(destination.relais_id)!==String(relaisId)))
      throw new LabelError(409,'HUB_LABEL_BOX_DESTINATION_MISMATCH');
    actualRelay=validId(String(destination.relais_id));
    const {rows:[relay]}=await q.query(
      'SELECT id FROM relais WHERE id=$1 AND market_id=$2 AND is_active=TRUE',
      [actualRelay,validScope(marketId)]
    );
    if(!relay) throw new LabelError(404,'HUB_LABEL_RELAY_NOT_IN_MARKET');
  } else if(['PACKED','DISPATCHED'].includes(box.state)) {
    // A closed box must carry a destination: an empty closed box is never labelled.
    throw new LabelError(409,'HUB_LABEL_BOX_DESTINATION_REQUIRED');
  }
  const {rows:[existing]}=await q.query(
    "SELECT * FROM hub_scan_labels WHERE physical_unit_id=$1 AND target_type='COMBOX' FOR UPDATE",[box.id]
  );
  if(existing){
    if(String(existing.market_id)!==String(marketId)) throw new LabelError(404,'HUB_LABEL_BOX_NOT_IN_MARKET');
    if(existing.relais_id&&actualRelay&&String(existing.relais_id)!==actualRelay)
      throw new LabelError(409,'HUB_LABEL_BOX_DESTINATION_IMMUTABLE');
    if(!existing.relais_id&&actualRelay){
      const {rows:[bound]}=await q.query(
        "UPDATE hub_scan_labels SET relais_id=$2 WHERE id=$1 AND relais_id IS NULL RETURNING *",
        [existing.id,actualRelay]);
      return bound||existing;
    }
    return existing; // same token before and after closing: no re-issue
  }
  const label=await insertOpaque(q,{type:'COMBOX',boxId:box.id,marketId,
    relaisId:actualRelay,actorId:validId(actorId),blank});
  if(String(label.market_id)!==String(marketId)||
     (actualRelay&&label.relais_id&&String(label.relais_id)!==actualRelay))
    throw new LabelError(409,'HUB_LABEL_BOX_DESTINATION_IMMUTABLE');
  return label;
}

// ── Hub Scan First (#5427) : identité réservée à la PO, activée à la réception conforme ─────────────────────────
// Ordre D1 : date de paiement confirmé. Idempotent : ne crée que les identités manquantes, jamais de remplacement implicite.
async function reservePurchaseOrderLabels(q,{purchaseOrderId,actorId=null}) {
  const {rows:[po]}=await q.query('SELECT id,order_id,status FROM purchase_orders WHERE id=$1 FOR UPDATE',[validId(purchaseOrderId)]);
  if(!po) throw new LabelError(404,'HUB_LABEL_PO_NOT_FOUND');
  if(po.order_id!==null||['draft','pending','cancelled'].includes(po.status)) return {reserved:0};
  const {rows:lines}=await q.query(
    `SELECT pl.id,o.market_id,o.relais_id,
            purchase_line_effective_quantity(pl.cancelled_at,pl.settled_quantity,pl.confirmed_quantity,pl.quantity)::int AS quantity,
            purchase_line_received_quantity(pl.id)::int AS received,
            (SELECT COUNT(*)::int FROM hub_scan_labels l WHERE l.purchase_line_id=pl.id AND l.replaces_label_id IS NULL) AS labelled
       FROM purchase_lines pl JOIN order_items oi ON oi.id=pl.order_item_id JOIN orders o ON o.id=oi.order_id
      WHERE pl.purchase_order_id=$1 AND pl.cancelled_at IS NULL AND pl.product_sku_id IS NOT NULL AND o.relais_id IS NOT NULL
      ORDER BY COALESCE(o.payment_received_at,o.cash_paid_at,o.confirmed_at,o.created_at),pl.id FOR UPDATE OF pl`,[po.id]);
  let reserved=0;
  for(const line of lines) {
    // Pièces reçues avant la bascule : leurs étiquettes existent déjà, on ne réserve que le reste.
    const offset=line.labelled?0:line.received;
    for(let number=offset+line.labelled+1;number<=line.quantity;number++) {
      await insertReserved(q,{lineId:line.id,number,marketId:line.market_id,relaisId:line.relais_id,actorId}); reserved++;
    }
  }
  return {reserved};
}
async function insertReserved(q,{lineId,number,marketId,relaisId,actorId=null,replacesLabelId=null}) {
  for(let attempt=0;attempt<16;attempt++) {
    const {rows:[row]}=await q.query(
      `INSERT INTO hub_scan_labels(target_type,purchase_line_id,unit_number,market_id,relais_id,qr_value,short_alias,created_by,activated_at,replaces_label_id)
       VALUES('ARTICLE',$1,$2,$3,$4,$5,$6,$7,NULL,$8) ON CONFLICT DO NOTHING RETURNING *`,
      [lineId,number,marketId,relaisId,qrValue(),shortAlias(),actorId,replacesLabelId]);
    if(row) return row;
    const {rows:[existing]}=await q.query('SELECT * FROM hub_scan_labels WHERE purchase_line_id=$1 AND unit_number=$2',[lineId,number]);
    if(existing) return existing;
  }
  throw new LabelError(409,'HUB_LABEL_CODE_COLLISION_RETRY');
}
// Pièce contrôlée conforme : l'identité rejoint l'allocation canonique, puis l'ordinal client V2.
async function activateReservedLabel(q,{labelId,allocationId}) {
  const {rows:[row]}=await q.query(
    `UPDATE hub_scan_labels l SET allocation_id=a.id,activated_at=clock_timestamp()
       FROM hub_purchase_allocations a
      WHERE l.id=$1 AND a.id=$2 AND a.purchase_line_id=l.purchase_line_id AND l.activated_at IS NULL AND l.retired_at IS NULL
      RETURNING l.*,a.order_id,a.order_item_id`,[validId(labelId),validId(allocationId)]);
  if(!row) throw new LabelError(409,'HUB_LABEL_NOT_ACTIVABLE');
  const {rows:[order]}=await q.query('SELECT reference FROM orders WHERE id=$1',[row.order_id]);
  if(referenceV2.isOrderReference(order.reference)) await referenceV2.bindHubLabel(q,{
    orderId:row.order_id,orderItemId:row.order_item_id,labelId:row.id,parentReference:order.reference});
  return row;
}
async function deactivateReservedLabel(q,{labelId}) {
  await q.query('UPDATE hub_scan_labels SET activated_at=NULL WHERE id=$1 AND purchase_line_id IS NOT NULL AND retired_at IS NULL',[validId(labelId)]);
}
async function retireLabel(q,{labelId,reason}) {
  await q.query('UPDATE hub_scan_labels SET retired_at=clock_timestamp(),retired_reason=$2 WHERE id=$1 AND retired_at IS NULL',[validId(labelId),reason]);
}
// Remplacement : nouvelle identité, lien conservé avec l'ancienne.
async function reserveReplacementLabel(q,{labelId,actorId}) {
  const {rows:[old]}=await q.query('SELECT * FROM hub_scan_labels WHERE id=$1 AND purchase_line_id IS NOT NULL FOR UPDATE',[validId(labelId)]);
  if(!old) throw new LabelError(404,'HUB_LABEL_NOT_FOUND');
  const {rows:[prior]}=await q.query('SELECT * FROM hub_scan_labels WHERE replaces_label_id=$1',[old.id]);
  if(prior) return prior;
  const {rows:[next]}=await q.query('SELECT MAX(unit_number)::int+1 AS number FROM hub_scan_labels WHERE purchase_line_id=$1',[old.purchase_line_id]);
  return insertReserved(q,{lineId:old.purchase_line_id,number:next.number,marketId:old.market_id,relaisId:old.relais_id,actorId,replacesLabelId:old.id});
}

// Read-only administrator inspection. Caller must authenticate the current
// admin and enforce the dedicated scanner scope; never use this as a writer guard.
async function inspectLabelAcrossActiveMarkets(q,{code}) {
  const scan=normalizeScan(code);
  const {rows}=await q.query(
    `SELECT l.target_type AS type,l.short_alias AS alias,m.code AS market
       FROM hub_scan_labels l JOIN markets m ON m.id=l.market_id
      WHERE (l.qr_value=$1 OR l.short_alias=$1)
        AND m.is_active=TRUE AND m.lifecycle_status='ACTIVE' LIMIT 2`,[scan]);
  if(rows.length!==1)throw new LabelError(rows.length?409:404,rows.length?'HUB_LABEL_AMBIGUOUS':'HUB_LABEL_NOT_FOUND');
  const {type,alias,market}=rows[0];
  if(!['ARTICLE','COMBOX'].includes(type))throw new LabelError(409,'SCAN_TERMINAL_LABEL_TYPE_INVALID');
  return {type,alias,market};
}
async function resolveLabel(q,{code,marketId,relaisId=null}) {
  const scan=normalizeScan(code);
  const {rows:[row]}=await q.query(
    `SELECT l.id,l.target_type,l.allocation_id,l.unit_number,l.physical_unit_id,
            l.market_id,l.relais_id,l.short_alias,l.qr_value,
            a.product_sku_id,a.purchase_order_id,a.order_id,a.order_item_id,o.reference AS order_reference,u.reference AS box_reference
       FROM hub_scan_labels l
       LEFT JOIN hub_purchase_allocations a ON a.id=l.allocation_id
       LEFT JOIN orders o ON o.id=a.order_id
       LEFT JOIN hub_physical_units u ON u.id=l.physical_unit_id
      WHERE (l.qr_value=$1 OR l.short_alias=$1) AND l.market_id=$2
        AND l.activated_at IS NOT NULL AND l.retired_at IS NULL
        AND ($3::uuid IS NULL OR l.relais_id=$3)`, [scan,validScope(marketId),relaisId?validId(relaisId):null]
  );
  if(!row) throw new LabelError(404,'HUB_LABEL_NOT_FOUND');
  const unitReference = row.target_type==='ARTICLE'
    ? await referenceV2.readHubLabelReference(q,{orderId:row.order_id,labelId:row.id,parentReference:row.order_reference})
    : null;
  return {label_id:row.id,target_type:row.target_type,allocation_id:row.allocation_id,
    unit_number:row.unit_number,physical_unit_id:row.physical_unit_id,
    market_id:row.market_id,relais_id:row.relais_id,short_alias:row.short_alias,
    product_sku_id:row.product_sku_id,purchase_order_id:row.purchase_order_id,
    order_id:row.order_id,order_item_id:row.order_item_id||null,box_reference:row.box_reference,
    ...(unitReference||{})};
}
async function listLabels(q,{targetType,targetId,marketId}) {
  const {rows}=await q.query(
    targetType==='ARTICLE'
      ? "SELECT * FROM hub_scan_labels WHERE allocation_id=$1 AND market_id=$2 AND target_type='ARTICLE' ORDER BY unit_number"
      : "SELECT * FROM hub_scan_labels WHERE physical_unit_id=$1 AND market_id=$2 AND target_type='COMBOX'",
    [validId(targetId),validScope(marketId)]
  );
  if(!rows.length) throw new LabelError(404,'HUB_LABEL_NOT_ISSUED');
  return rows;
}
// Restrict an already authorized article print to its physical placement.
async function listArticlePlacementLabels(q,{targetId,marketId,placement}){
  const args=[validId(targetId),validScope(marketId)];
  const available=placement==='available';
  if(!available)args.push(validId(placement));
  const condition=available
    ? "NOT EXISTS (SELECT 1 FROM hub_scan_label_box_scans s WHERE s.label_id=l.id AND s.removed_at IS NULL)"
    : "EXISTS (SELECT 1 FROM hub_scan_label_box_scans s JOIN hub_physical_units b ON b.id=s.box_unit_id WHERE s.label_id=l.id AND s.allocation_id=l.allocation_id AND s.box_unit_id=$3 AND s.removed_at IS NULL AND b.market_id=l.market_id AND b.unit_type='MARKET_PARCEL')";
  const {rows}=await q.query(
    `SELECT l.* FROM hub_scan_labels l WHERE l.target_type='ARTICLE' AND l.allocation_id=$1 AND l.market_id=$2 AND ${condition} ORDER BY l.unit_number`,args);
  if(!rows.length)throw new LabelError(404,'HUB_LABEL_NOT_ISSUED');
  return rows;
}
// Read-only worklist for already issued labels. Neither QR payloads nor
// buyer identities leave this endpoint; PDF bytes remain capability-gated.
async function listMarketLabelGroups(q,{marketId,limit=80}) {
  const id=validScope(marketId);
  const size=Math.max(1,Math.min(100,Number(limit)||80));
  const {rows}=await q.query(
    `SELECT l.target_type,
            CASE WHEN l.target_type='ARTICLE' THEN l.allocation_id ELSE l.physical_unit_id END AS target_id,
            COUNT(*)::integer AS label_count,MAX(l.created_at) AS issued_at,
            MAX(o.reference) AS order_ref,MAX(u.reference) AS box_ref,
            MAX(u.state) AS box_state,
            COALESCE(MAX(r.short_code),'—') AS relay_code
       FROM hub_scan_labels l
       LEFT JOIN hub_purchase_allocations a ON l.target_type='ARTICLE' AND a.id=l.allocation_id
       LEFT JOIN orders o ON o.id=a.order_id
       LEFT JOIN hub_physical_units u ON l.target_type='COMBOX' AND u.id=l.physical_unit_id
       LEFT JOIN relais r ON r.id=l.relais_id
      WHERE l.market_id=$1 AND l.activated_at IS NOT NULL
      GROUP BY l.target_type,l.allocation_id,l.physical_unit_id
      ORDER BY MAX(l.created_at) DESC
      LIMIT $2`,[id,size]
  );
  return rows.map(row=>({
    type:row.target_type,target_id:row.target_id,
    quantity:Number(row.label_count),issued_at:row.issued_at,
    reference:row.target_type==='ARTICLE'?row.order_ref:row.box_ref,
    relay_code:row.relay_code,box_state:row.target_type==='COMBOX'?row.box_state:null,
  }));
}

function escapeHtml(value) {
  return String(value==null?'':value).replace(/[&<>"']/g,c=>({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  })[c]);
}
async function printHtml(q,{labels,marketCode,format='thermal'}) {
  if(!['thermal','a4'].includes(format)) throw new LabelError(400,'HUB_LABEL_PRINT_FORMAT_INVALID');
  if(!Array.isArray(labels)||!labels.length) throw new LabelError(404,'HUB_LABEL_NOT_ISSUED');
  const {rows:relayRows}=await q.query(
    "SELECT id,COALESCE(short_code,'—') AS short_code FROM relais WHERE id=ANY($1::uuid[])",
    [[...new Set(labels.map(l=>l.relais_id))]]
  );
  const relays=new Map(relayRows.map(r=>[String(r.id),String(r.short_code)]));
  const pages=[];
  for(const label of labels) {
    const code=await QRCode.toDataURL(label.qr_value,{errorCorrectionLevel:'M',margin:2,width:270});
    const destination=escapeHtml(marketCode)+' · '+escapeHtml(relays.get(String(label.relais_id))||'—');
    pages.push(`<section class="ticket">
      <header><strong>KOMERCE</strong><small>${label.target_type==='COMBOX'?'COMBOX':'ARTICLE'}</small></header>
      <div class="destination">${destination}</div>
      <img class="qr" alt="QR Komerce" src="${code}">
      <div class="alias">${escapeHtml(label.short_alias)}</div>
    </section>`);
  }
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Étiquettes Komerce</title>
<style>
@page{size:${format==='thermal'?'80mm 105mm':'A4'};margin:4mm}
*{box-sizing:border-box}body{font:16px Arial,sans-serif;margin:0;background:white;color:#111}
.ticket{width:${format==='thermal'?'72mm':'78mm'};min-height:94mm;padding:3mm;border:1px solid #555;break-after:page;
display:flex;align-items:center;flex-direction:column;gap:4mm}
header{width:100%;display:flex;align-items:center;justify-content:space-between}
header strong{font-size:22px}header small{font-weight:bold;font-size:12px}
.destination{font-weight:800;font-size:23px}.qr{width:54mm;height:54mm;image-rendering:pixelated}
.alias{font:700 17px monospace;letter-spacing:2px}
.no-print{padding:12px}button{padding:10px 16px}
@media print{.no-print{display:none}}
</style></head><body><div class="no-print"><button onclick="window.print()">Imprimer les étiquettes</button></div>
${pages.join('\n')}</body></html>`;
}
async function boxRequiresOpaqueQr(db, unitId) {
  // Les COMBOX historiques restent valides. Toute COMBOX déjà étiquetée,
  // ou contenant une commande sur le nouveau moteur de vague, exige un QR.
  const {rows:[qrPolicy]}=await db.query(
    `SELECT (
      EXISTS (SELECT 1 FROM hub_scan_labels l
               WHERE l.physical_unit_id=$1 AND l.target_type='COMBOX')
      OR EXISTS (
        SELECT 1 FROM hub_physical_unit_placements p
        JOIN hub_purchase_allocations a ON a.id=p.allocation_id
        JOIN orders o ON o.id=a.order_id
        WHERE p.physical_unit_id=$1 AND p.removed_at IS NULL
          AND o.reference ~ $2
      )
    ) AS qr_required`,[unitId,'^[A-Z]{2}-[A-Z]{2}[0-9]{2}-[A-Z]([A-Z0-9]{2}[0-9]{2}|[A-HJ-NP-Z2-9]{4}00)$']);
  return qrPolicy?.qr_required === true;
}
module.exports={reservePurchaseOrderLabels,activateReservedLabel,deactivateReservedLabel,retireLabel,reserveReplacementLabel,LabelError,normalizeScan,newBlankBoxLabel,readBlankBoxLabel,issueArticleLabels,issueBoxLabel,resolveLabel,inspectLabelAcrossActiveMarkets,listLabels,listArticlePlacementLabels,listMarketLabelGroups,printHtml,boxRequiresOpaqueQr};
