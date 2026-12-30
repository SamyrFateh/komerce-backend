/**
 * @komerce-arch
 * @role          hub-station-scan-interpreter
 * @domain        logistics
 * @layer         service
 * @owner         backend-core
 * @criticality   high
 * @purpose       Poste agent Hub à la douchette (maquette V6) : un code scanné → une instruction. L'état du poste est persistant ; chaque effet physique est délégué à la boundary HUB-001 et aux étiquettes opaques.
 * @inputs        poste, code scanné, clé de requête, acteur authentifié et marchés autorisés
 * @outputs       signal (accepté, déjà compté, refusé) et état affichable du poste
 * @depends       services/hub-physical-identity.js, services/hub-piece-custody.js, services/hub-opaque-labels.js, services/hub-physical-codes.js, services/hub-box-article-removal.js, services/hub-dispatch-station.js, services/hub-supplier-receipt-quality.js, services/hub-reference.js
 * @used-by       routes/hub-station.js, services/hub-station-supervision.js
 * @db-read       hub_scan_labels, hub_scan_stations, hub_station_parcels, hub_piece_results, hub_station_settings, hub_sort_lanes, hub_physical_units, hub_physical_unit_placements, hub_custody_events, hub_unit_supplier_aliases, purchase_orders, purchase_lines, order_items, orders, products, product_skus, product_sku_media, catalog_media, relais, markets, hub_purchase_allocations, hub_scan_label_box_scans
 * @db-write      hub_scan_stations, hub_station_parcels, hub_piece_results, hub_station_scans, hub_sort_lanes
 * @db-write-via:hub-physical-identity hub_purchase_allocations, hub_physical_units, hub_physical_unit_placements, hub_custody_events, hub_scan_label_box_scans
 * @db-write-via:hub-opaque-labels hub_scan_labels
 * @db-write-via:hub-supplier-receipt-quality hub_supplier_receipt_checks, hub_supplier_receipt_check_lines
 * @db-txn        un scan = une transaction ; poste puis PO verrouillés
 * @doctrine      HUB-001 ; Hub Scan First D1–D7 (#5427) ; scan_de_destination_vaut_controle_pas_preuve_de_depot
 * @impact-areas  hub, purchasing, dashboard
 * @version       2026-12
 */
'use strict';

const physical = require('./hub-physical-identity');
const custody = require('./hub-piece-custody');
const labels = require('./hub-opaque-labels');
const physicalCodes = require('./hub-physical-codes');
const { effectiveRail } = require('./hub-combox-destination-guard');
const { parseInboundTag, generatePhysicalReference } = require('./hub-reference');
const dispatch = require('./hub-dispatch-station');

const RED = 'BAC ROUGE';
const YELLOW = 'BAC JAUNE';
const VARIANT_CODE = /^KL1_([0-9A-F]{32})$/;
const OPAQUE = /^(KQ1_[A-F0-9]{32}|[A-HJ-NP-Z2-9]{8})$/;
const DEFECT = /^DEFAUT(?: ([A-Z]{3,20}))?$/;
const OPEN_BOX_STATES = ['RECEIVED', 'IDENTIFIED', 'QUALITY_CHECKED', 'LOCATED', 'ALLOCATED', 'PICKED'];
const RAIL_LABELS = { AIR_EXPRESS: 'Aérien', SEA_STANDARD: 'Maritime' };
const BIN_KIND = { unknown: 'UNKNOWN', excess: 'EXCESS', duplicate: 'DUPLICATE', litige: 'DISPUTE' };
const BIN_TEXT = { unknown: 'article inconnu', excess: 'excédent', duplicate: 'déjà compté', litige: 'litige', defect: 'défaut' };

class StationError extends Error {
  constructor(status, code, message) { super(message); this.name = 'StationError'; this.status = status; this.code = code; }
}
// Refus de scan : la transaction annule tout effet, le poste garde son instruction.
class ScanRefused extends Error {}
const refuse = (message) => { throw new ScanRefused(message); };

const normalize = (raw) => String(raw || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase().replace(/\s+/g, ' ');
const poRef = (id) => `PO-${String(id).slice(0, 4).toUpperCase()}`;
const railLabel = (rail) => RAIL_LABELS[rail] || rail || 'Rail à confirmer';
const variantText = (combo) => {
  const values = combo && typeof combo === 'object' ? Object.values(combo).filter((v) => ['string', 'number'].includes(typeof v)) : [];
  return values.join(' · ');
};

const LABEL_SQL = `
  SELECT l.id, l.qr_value, l.short_alias, l.unit_number, l.activated_at, l.retired_at, l.purchase_line_id, l.allocation_id,
         l.market_id, l.relais_id, pl.purchase_order_id, pl.product_sku_id, oi.order_id, o.status::text AS order_status, oi.requested_transport_rail,
         r.short_code AS relay_code, r.name AS relay_name, m.code AS market_code,
         p.name AS product_name, sku.variant_combo,
         COALESCE(NULLIF(p.image_url, ''), p.images->>0) AS product_image,
         EXISTS (SELECT 1 FROM product_skus other WHERE other.product_id = p.id AND other.id <> sku.id) AS has_other_variants,
         ARRAY(SELECT cm.url FROM catalog_media cm
                 LEFT JOIN product_sku_media sm ON sm.media_id = cm.id AND sm.sku_id = sku.id
                WHERE cm.product_id = p.id AND cm.is_active AND NULLIF(BTRIM(cm.url), '') IS NOT NULL
                  AND (sm.sku_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM product_skus other WHERE other.product_id = p.id AND other.id <> sku.id))
                ORDER BY sm.sku_id IS NULL, sm.display_order NULLS LAST, cm.display_order NULLS LAST, cm.created_at LIMIT 8) AS photos
    FROM hub_scan_labels l
    JOIN purchase_lines pl ON pl.id = l.purchase_line_id
    JOIN order_items oi ON oi.id = pl.order_item_id
    JOIN orders o ON o.id = oi.order_id
    JOIN product_skus sku ON sku.id = pl.product_sku_id
    JOIN products p ON p.id = sku.product_id
    JOIN relais r ON r.id = l.relais_id
    JOIN markets m ON m.id = l.market_id`;

// Photos de contrôle : celles de la variante attendue, ou toutes si le produit n'en a qu'une. Jamais celles d'une autre
// variante ; à défaut, la photo générale du produit est montrée et annoncée comme telle.
function controlPhotos({ photos, product_image: general, has_other_variants: variants, ...row }) {
  const urls = [...new Set(photos || [])];
  if (urls.length) return { ...row, image_url: urls[0], image_urls: urls, image_general: false };
  return { ...row, image_url: general || null, image_urls: general ? [general] : [], image_general: Boolean(general && variants) };
}
function shapeLabel(raw) {
  if (!raw) return null;
  const row = controlPhotos(raw);
  const rail = effectiveRail(row.requested_transport_rail);
  return { ...row, rail, destination: `${row.relay_name || row.relay_code || row.market_code} · ${railLabel(rail)}` };
}
async function labelById(q, id) {
  const { rows: [row] } = await q.query(`${LABEL_SQL} WHERE l.id = $1`, [id]);
  return shapeLabel(row);
}
// Une identité est libre si elle n'a produit aucun résultat encore ouvert, et si sa ligne attend toujours une pièce.
const FREE = `l.retired_at IS NULL AND l.activated_at IS NULL AND pl.cancelled_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM hub_piece_results h WHERE h.label_id = l.id AND h.voided_at IS NULL AND h.kind <> 'DUPLICATE'
                   AND (h.resolved_at IS NULL OR h.resolution <> 'BACK_TO_SORT'))
  AND purchase_line_effective_quantity(pl.cancelled_at, pl.settled_quantity, pl.confirmed_quantity, pl.quantity) > purchase_line_received_quantity(pl.id)`;
const SERVICE_ORDER = `(o.status IN ('cancelled','refunded')), COALESCE(o.payment_received_at, o.cash_paid_at, o.confirmed_at, o.created_at), pl.id, l.unit_number`;

async function isFree(q, labelId) {
  const { rows } = await q.query(`SELECT 1 FROM hub_scan_labels l JOIN purchase_lines pl ON pl.id = l.purchase_line_id WHERE l.id = $1 AND ${FREE}`, [labelId]);
  return rows.length === 1;
}
// D1 : première identité libre par date de paiement confirmé ; une identité présentée à un autre poste est laissée de côté.
async function nextFreeLabel(q, { poId, skuId, stationId }) {
  const { rows: [row] } = await q.query(
    `${LABEL_SQL} WHERE pl.purchase_order_id = $1 AND pl.product_sku_id = $2 AND ${FREE}
       AND NOT EXISTS (SELECT 1 FROM hub_scan_stations s WHERE s.id <> $3 AND s.pending->>'label_id' = l.id::text)
     ORDER BY ${SERVICE_ORDER} LIMIT 1`, [poId, skuId, stationId]);
  return shapeLabel(row);
}

async function settingsOf(q) {
  const { rows: [row] } = await q.query('SELECT direct_box_allowed, lanes_allowed, printer_available FROM hub_station_settings WHERE id = 1');
  // Base reconstruite depuis le schéma : la ligne unique n'existe pas encore, les valeurs par défaut de la table s'appliquent.
  return row || { direct_box_allowed: true, lanes_allowed: true, printer_available: true };
}

// Destination d'une KOMBOX : son contenu réel, sinon l'atelier déclaré à sa création.
const BOX_SQL = `
  SELECT u.id, u.reference, u.state, u.full_at, u.created_at, l.short_alias, l.qr_value, l.market_id AS label_market_id,
         COALESCE(content.market_id, NULLIF(creation.workshop->>'market_id','')::uuid) AS market_id,
         COALESCE(content.relay_code, creation.workshop->>'relay') AS relay_code,
         CASE WHEN content.market_id IS NOT NULL THEN content.rail ELSE creation.workshop->>'rail' END AS raw_rail,
         COALESCE(content.pieces, 0)::int AS pieces
    FROM hub_physical_units u
    JOIN hub_scan_labels l ON l.physical_unit_id = u.id AND l.target_type = 'COMBOX'
    LEFT JOIN LATERAL (
      SELECT MIN(a.market_id::text)::uuid AS market_id, MIN(r.short_code) AS relay_code, MIN(oi.requested_transport_rail) AS rail, SUM(p.quantity) AS pieces
        FROM hub_box_effective_placements p JOIN hub_purchase_allocations a ON a.id = p.allocation_id
        JOIN orders o ON o.id = a.order_id JOIN order_items oi ON oi.id = a.order_item_id LEFT JOIN relais r ON r.id = o.relais_id
       WHERE p.box_unit_id = u.id) content ON TRUE
    LEFT JOIN LATERAL (
      SELECT e.details->'workshop' AS workshop FROM hub_custody_events e
       WHERE e.physical_unit_id = u.id AND e.event_type = 'STATE_TRANSITION' AND e.from_state IS NULL ORDER BY e.created_at LIMIT 1) creation ON TRUE
   WHERE u.unit_type = 'MARKET_PARCEL' AND u.outcome_type IS NULL AND u.state = ANY($1::text[])`;
function shapeBox(row) {
  const rail = row.raw_rail || row.pieces ? effectiveRail(row.raw_rail) : null;
  return { ...row, kind: 'BOX', code: `KOMBOX ${row.short_alias}`, rail };
}
async function openBoxes(q, marketIds) {
  const { rows } = await q.query(`${BOX_SQL} AND l.market_id = ANY($2::uuid[]) ORDER BY u.created_at, u.id`, [OPEN_BOX_STATES, marketIds]);
  return rows.map(shapeBox);
}
async function lanes(q, marketIds) {
  const { rows } = await q.query(
    `SELECT v.*, r.short_code AS relay_code, r.name AS relay_name, m.code AS market_code FROM hub_sort_lanes v
       JOIN relais r ON r.id = v.relais_id JOIN markets m ON m.id = v.market_id
      WHERE v.is_active AND v.market_id = ANY($1::uuid[]) ORDER BY v.code`, [marketIds]);
  return rows.map((row) => ({ ...row, kind: 'LANE', rail: row.transport_rail }));
}
const compatible = (c, label) => !c.full_at && String(c.market_id) === String(label.market_id) && c.relay_code === label.relay_code && c.rail === label.rail;

// Deux paramètres seulement : KOMBOX directe autorisée, sinon ou à défaut une voie. Rien de disponible = attendre.
async function destinationFor(q, label) {
  const settings = await settingsOf(q);
  if (settings.direct_box_allowed) {
    const box = (await openBoxes(q, [label.market_id])).filter((b) => compatible(b, label)).sort((a, b) => (b.pieces > 0) - (a.pieces > 0))[0];
    if (box) return box;
  }
  if (settings.lanes_allowed) return (await lanes(q, [label.market_id])).find((l) => compatible(l, label)) || null;
  return null;
}
async function targetOf(q, pending) {
  if (!pending || pending.kind === 'label') return null;
  if (pending.kind === 'defect') return { kind: 'BIN', code: RED };
  if (pending.kind !== 'normal') return { kind: 'BIN', code: YELLOW };
  return destinationFor(q, await labelById(q, pending.label_id));
}

// Le contenant scanné : voie par son code, KOMBOX par son QR ou son code de secours (avec ou sans le mot KOMBOX).
async function findContainer(q, code, marketIds) {
  const lane = (await lanes(q, marketIds)).find((l) => l.code === code);
  if (lane) return lane;
  const bare = code.replace(/^KOMBOX /, '');
  return (await openBoxes(q, marketIds)).find((b) => b.qr_value === bare || b.short_alias === bare) || null;
}
const matchesTarget = (code, target) => target && (code === target.code || (target.kind === 'BOX' && [target.qr_value, target.short_alias].includes(code)));

async function progress(q, poId) {
  const { rows: [row] } = await q.query(
    `SELECT COALESCE((SELECT SUM(purchase_line_effective_quantity(pl.cancelled_at, pl.settled_quantity, pl.confirmed_quantity, pl.quantity))
                        FROM purchase_lines pl WHERE pl.purchase_order_id = $1 AND pl.cancelled_at IS NULL), 0)::int AS expected,
            COALESCE((SELECT SUM(purchase_line_received_quantity(pl.id)) FROM purchase_lines pl
                       WHERE pl.purchase_order_id = $1 AND pl.cancelled_at IS NULL), 0)::int AS conforming,
            (SELECT COUNT(*)::int FROM hub_piece_results WHERE purchase_order_id = $1 AND kind = 'DEFECT' AND voided_at IS NULL
                AND (resolved_at IS NULL OR resolution IN ('SUPPLIER_RETURN','KEPT_ASIDE'))) AS defects,
            (SELECT COUNT(*)::int FROM hub_piece_results WHERE purchase_order_id = $1 AND bin IS NOT NULL
                AND voided_at IS NULL AND resolved_at IS NULL) AS exceptions`, [poId]);
  const treated = Math.min(row.expected, row.conforming + row.defects);
  return { ...row, treated, remaining: row.expected - treated };
}

async function loadStation(q, stationId, { lock = false } = {}) {
  const { rows: [station] } = await q.query(
    `SELECT s.*, p.purchase_order_id, p.market_id, u.reference AS parcel_ref FROM hub_scan_stations s
       LEFT JOIN hub_station_parcels p ON p.unit_id = s.parcel_unit_id LEFT JOIN hub_physical_units u ON u.id = s.parcel_unit_id
      WHERE s.id = $1 ${lock ? 'FOR UPDATE OF s' : ''}`, [stationId]);
  if (!station) throw new StationError(404, 'HUB_STATION_NOT_FOUND', 'Poste introuvable');
  return station;
}

// Vue affichée : mêmes états et mêmes phrases que la maquette V6.
async function stationView(q, stationId) {
  const s = await loadStation(q, stationId);
  if (s.activity !== 'SORT') return dispatch.view(q, s);
  const settings = await settingsOf(q);
  const pending = s.pending;
  const transfer = s.mode.transfer || null;
  const label = pending?.label_id ? await labelById(q, pending.label_id) : null;
  const target = await targetOf(q, pending);
  const stats = s.purchase_order_id ? await progress(q, s.purchase_order_id) : null;
  const closed = s.parcel_unit_id ? null : s.mode.closed || null;
  let instruction; let detail;
  if (pending) {
    instruction = pending.kind === 'label' ? `Poser une étiquette ${label.product_name} · ${variantText(label.variant_combo)}` : target ? target.code : settings.direct_box_allowed ? 'Prendre un carton vide' : 'Attendre une destination';
    detail = pending.kind === 'normal'
      ? (target ? 'Contrôler le produit et la variante, puis scanner la destination' : `Aucun contenant ouvert pour ${label.destination} · ${settings.direct_box_allowed ? 'scanner l’étiquette d’un carton vide' : 'garder la pièce, ajouter une voie dans Entrepôt'}`)
      : pending.kind === 'label'
        ? (pending.printed ? `Étiquette imprimée : ${label.short_alias} · scanner le QR posé` : 'Planche préimprimée : choisir un QR libre de cette variante · ou IMPRIMER')
        : `Isoler la pièce · ${BIN_TEXT[pending.kind]}`;
  } else if (transfer) {
    instruction = transfer.code ? 'Scanner une pièce de la voie' : 'Scanner la KOMBOX de destination'; detail = transfer.code || 'Transfert voie → KOMBOX';
  } else {
    instruction = s.parcel_unit_id ? 'Scanner l’article' : closed ? 'Colis terminé' : 'Scanner le colis'; detail = closed ? 'Scanner le colis suivant' : 'Une pièce à la fois';
  }
  return {
    station: { id: s.id, code: s.code, activity: s.activity },
    context: s.parcel_unit_id ? `${s.parcel_ref.slice(0, 14)} · ${poRef(s.purchase_order_id)}` : closed ? `${closed} · TERMINÉ` : 'Aucun colis ouvert',
    parcel_open: Boolean(s.parcel_unit_id),
    instruction, detail,
    phase: pending ? pending.kind : transfer ? 'transfer' : s.parcel_unit_id ? 'article' : 'parcel',
    target: target ? { code: target.code, kind: target.kind } : null,
    // Destination déduite de la pièce : l'agent confirme, il ne choisit ni relais ni transport.
    open_box: settings.direct_box_allowed && pending?.kind === 'normal' && !target && label?.relais_id && label.rail ? { relais_id: label.relais_id, rail: label.rail, place: label.destination } : null,
    awaiting_photo: pending?.kind === 'defect' && !pending.photo_url,
    photo_attached: Boolean(pending?.photo_url),
    print: pending?.kind === 'label' && pending.printed ? { label_id: label.id } : null,
    printer_available: settings.printer_available,
    product: label && !(pending.kind === 'litige' && pending.hidden) ? {
      name: label.product_name, variant: variantText(label.variant_combo), image_url: label.image_url,
      image_urls: label.image_urls, image_general: label.image_general,
      identity: pending.kind === 'label' ? null : label.short_alias, destination: label.destination,
      market: label.market_code, relay: label.relay_code,
    } : null,
    stats: stats ? { ok: stats.conforming, exceptions: stats.exceptions, left: stats.remaining, treated: stats.treated, expected: stats.expected } : null,
  };
}

// ── Colis fournisseur ───────────────────────────────────────────────────────────────────────────────────────
async function resolveParcel(q, code, marketIds) {
  const taggedPo = parseInboundTag(code);
  const { rows: arrivals } = await q.query(
    `SELECT u.id, u.reference, sp.status, COALESCE(sp.purchase_order_id::text, creation.details->>'expected_purchase_order_id') AS po_id
       FROM hub_physical_units u
       LEFT JOIN hub_station_parcels sp ON sp.unit_id = u.id
       JOIN LATERAL (SELECT e.details FROM hub_custody_events e WHERE e.physical_unit_id = u.id AND e.from_state IS NULL AND e.event_type = 'STATE_TRANSITION'
                      ORDER BY e.created_at LIMIT 1) creation ON creation.details->>'inbound_arrival_only' = 'true'
      WHERE u.unit_type = 'SUPPLIER_PACKAGE' AND u.state IN ('RECEIVED','IDENTIFIED')
        AND (upper(u.reference) = $1 OR upper(u.external_ref) = $1 OR ($2::text IS NOT NULL AND creation.details->>'expected_purchase_order_id' = $2))
      ORDER BY (sp.status IS NULL) DESC, (sp.status = 'OPEN') DESC, u.created_at`, [code, taggedPo]);
  let po = taggedPo || arrivals[0]?.po_id || null;
  if (!po) {
    const { rows } = await q.query("SELECT id FROM purchase_orders WHERE upper(btrim(tracking_number)) = $1 AND status NOT IN ('draft','pending','cancelled') LIMIT 2", [code]);
    if (rows.length === 1) po = rows[0].id;
  }
  if (!po) return null;
  const { rows: [row] } = await q.query('SELECT id, order_id, status, market_id FROM purchase_orders WHERE id = $1', [po]);
  if (!row || !marketIds.map(String).includes(String(row.market_id))) return null;
  return { po: row, exact: !taggedPo && Boolean(arrivals.length), arrivals };
}
async function openParcel(q, ctx, code) {
  const { station, actorId, marketIds } = ctx;
  const found = await resolveParcel(q, code, marketIds);
  if (!found) return null;
  if (station.pending || station.parcel_unit_id) refuse('Colis déjà ouvert');
  const { po, arrivals } = found;
  if (po.order_id !== null || ['draft', 'pending', 'cancelled'].includes(po.status)) refuse('PO non recevable au poste · appeler le responsable');
  const elsewhere = arrivals.some((a) => a.status === 'OPEN');
  if (elsewhere && found.exact) refuse('Colis déjà ouvert à un autre poste');
  await labels.reservePurchaseOrderLabels(q, { purchaseOrderId: po.id, actorId });
  let unit = arrivals.find((a) => !a.status);
  if (!unit) {
    if (arrivals.length) {
      if (found.exact) refuse('Colis déjà terminé');
      // Même KOM-IN sur plusieurs colis d'une PO : un second scan confirme qu'il s'agit bien d'un autre colis.
      if ((await progress(q, po.id)).remaining === 0) refuse('Colis déjà terminé');
      if (station.mode.again !== code) {
        return { signal: 'warn', message: `Un colis de cette PO est ${elsewhere ? 'ouvert à un autre poste' : 'déjà terminé'} · autre colis : le scanner de nouveau`, flags: { again: code } };
      }
    }
    unit = (await physical.receiveSupplierPackageArrival(q, {
      reference: generatePhysicalReference('SUPPLIER_PACKAGE'), externalRef: code, actorId, locationRef: station.code,
      expectedPurchaseOrderId: po.id, inboundTag: parseInboundTag(code) ? code : null,
    })).unit;
  }
  await q.query('INSERT INTO hub_station_parcels(unit_id, purchase_order_id, market_id, opened_by) VALUES ($1,$2,$3,$4)', [unit.id, po.id, po.market_id, actorId]);
  return { signal: 'good', message: 'Colis ouvert', parcel: unit.id, pending: null, mode: {}, last: null };
}

// TERMINÉ : le constat canonique (reçu, refusé, manquant) est écrit une fois, à partir des pièces scannées.
async function closeParcel(q, ctx) {
  const { station, actorId } = ctx;
  if (station.pending) refuse('Pièce en cours');
  if (!station.parcel_unit_id) refuse('Aucun colis ouvert');
  await closeParcelRecord(q, { unitId: station.parcel_unit_id, actorId });
  return { signal: 'good', message: 'Colis terminé', parcel: null, mode: { closed: station.parcel_ref.slice(0, 14) }, last: null, completed: station.parcel_unit_id };
}
async function closeParcelRecord(q, { unitId, actorId }) {
  const { rows: [parcel] } = await q.query('SELECT * FROM hub_station_parcels WHERE unit_id = $1 FOR UPDATE', [unitId]);
  const { rows: pieces } = await q.query(
    'SELECT id, kind, label_id, product_sku_id FROM hub_piece_results WHERE parcel_unit_id = $1 AND counted AND voided_at IS NULL AND check_id IS NULL', [unitId]);
  if (pieces.length) {
    const checkId = await require('./hub-supplier-receipt-quality').recordStationCheck(q, {
      purchaseOrderId: parcel.purchase_order_id, marketId: parcel.market_id, actorId,
      reference: `POSTE-${unitId}-${parcel.closings + 1}`, pieces,
    });
    await q.query('UPDATE hub_piece_results SET check_id = $2 WHERE id = ANY($1::uuid[])', [pieces.map((p) => p.id), checkId]);
    for (const piece of pieces) if (piece.kind === 'DEFECT') await labels.retireLabel(q, { labelId: piece.label_id, reason: 'DEFECT' });
  }
  const { rows: [unit] } = await q.query('SELECT state FROM hub_physical_units WHERE id = $1', [unitId]);
  if (unit.state === 'RECEIVED') await physical.transitionPhysicalUnit(q, { unitId, toState: 'IDENTIFIED', actorId, details: { station_parcel_closed: true } });
  await q.query("UPDATE hub_station_parcels SET status='CLOSED', closed_by=$2, closed_at=clock_timestamp(), closings=closings+1 WHERE unit_id=$1", [unitId, actorId]);
}

// ── Pièce ───────────────────────────────────────────────────────────────────────────────────────────────────
// Commande annulée ou remboursée : la pièce ne part jamais vers le client, le responsable décide (stock, autre client, retour).
const isCancelled = (label) => ['cancelled', 'refunded'].includes(label.order_status);
const CANCELLED_PIECE = (label) => ({ signal: 'warn', message: 'Commande annulée · isoler', pending: { kind: 'litige', label_id: label.id } });
async function presentLabel(q, ctx, label) {
  if (String(label.purchase_order_id) !== String(ctx.station.purchase_order_id)) {
    return { signal: 'warn', message: 'Étiquette d’une autre PO · isoler', pending: { kind: 'litige', label_id: label.id, foreign: true } };
  }
  if (label.retired_at || !await isFree(q, label.id)) {
    return { signal: 'warn', message: 'Déjà compté · isoler', pending: { kind: 'duplicate', label_id: label.id } };
  }
  if (isCancelled(label)) return CANCELLED_PIECE(label);
  return { signal: 'warn', message: 'Contrôle requis', pending: { kind: 'normal', label_id: label.id } };
}
async function findLabel(q, code, station) {
  if (OPAQUE.test(code)) {
    const { rows: [row] } = await q.query(`${LABEL_SQL} WHERE l.qr_value = $1 OR l.short_alias = $1`, [code]);
    if (row) return shapeLabel(row);
  }
  const { rows: [alias] } = await q.query('SELECT label_id FROM hub_unit_supplier_aliases WHERE purchase_order_id = $1 AND code = $2', [station.purchase_order_id, code]);
  return alias ? labelById(q, alias.label_id) : null;
}
// EAN/UPC : 12, 13 ou 14 chiffres désignent la même référence. Un code fournisseur désigne une variante, jamais une pièce.
async function resolveSku(q, code, station) {
  const line = VARIANT_CODE.exec(code);
  if (line) return line[1].toLowerCase().replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  const digits = /^\d{12,14}$/.test(code) ? code.replace(/^0+/, '') : null;
  const forms = digits ? [...new Set([code, digits, digits.padStart(12, '0'), digits.padStart(13, '0'), digits.padStart(14, '0')])] : [code];
  const found = new Set();
  for (const form of forms) {
    try { found.add((await physicalCodes.resolvePhysicalCode(q, { purchaseOrderId: station.purchase_order_id, code: form })).product_sku_id); } catch (error) {
      if (!(error instanceof physicalCodes.PhysicalCodeError)) throw error;
      if (error.code === 'HUB_PHYSICAL_CODE_AMBIGUOUS') refuse('Code partagé par plusieurs variantes · scanner la ligne du bon');
      if (error.code === 'HUB_PHYSICAL_SKU_NOT_ON_PO') refuse('Produit absent de cette PO · scanner INCONNU pour isoler');
    }
  }
  if (found.size > 1) refuse('Code partagé par plusieurs variantes · scanner la ligne du bon');
  return [...found][0] || null;
}
async function presentVariant(q, ctx, skuId) {
  const { station } = ctx;
  const { rows: [expected] } = await q.query('SELECT 1 FROM purchase_lines WHERE purchase_order_id = $1 AND product_sku_id = $2 AND cancelled_at IS NULL', [station.purchase_order_id, skuId]);
  if (!expected) refuse('Ligne absente de cette PO · scanner INCONNU pour isoler');
  const label = await nextFreeLabel(q, { poId: station.purchase_order_id, skuId, stationId: station.id });
  if (!label) return { signal: 'warn', message: 'Excédent · isoler', pending: { kind: 'excess', sku_id: skuId } };
  if (isCancelled(label)) return CANCELLED_PIECE(label);
  return { signal: 'warn', message: 'Variante reconnue · contrôler puis poser une étiquette', pending: { kind: 'label', label_id: label.id } };
}
async function presentPiece(q, ctx, code) {
  const { station } = ctx;
  if (code === 'INCONNU') return { signal: 'warn', message: 'Isoler la pièce', pending: { kind: 'unknown' } };
  if (code === 'EXCEDENT') return { signal: 'warn', message: 'Excédent · isoler', pending: { kind: 'excess' } };
  if (code === 'SANS ETIQUETTE') {
    const { rows } = await q.query(
      `SELECT DISTINCT pl.product_sku_id FROM hub_scan_labels l JOIN purchase_lines pl ON pl.id = l.purchase_line_id WHERE pl.purchase_order_id = $1 AND ${FREE}`, [station.purchase_order_id]);
    if (!rows.length) refuse('Aucune identité disponible');
    if (rows.length > 1) refuse('Scanner le code produit ou la ligne du bon');
    return presentVariant(q, ctx, rows[0].product_sku_id);
  }
  const label = await findLabel(q, code, station);
  if (label) return presentLabel(q, ctx, label);
  const skuId = await resolveSku(q, code, station);
  if (skuId) return presentVariant(q, ctx, skuId);
  return refuse(/^\d{12,14}$/.test(code) ? 'EAN inconnu ou ligne absente · scanner une ligne du bon ou INCONNU' : 'Code inconnu · scanner INCONNU pour isoler');
}
async function stickLabel(q, ctx, code) {
  const { station } = ctx; const { pending } = station;
  if (code === 'LITIGE') return { signal: 'warn', message: 'Litige · isoler', pending: { kind: 'litige', hidden: true, sku_id: (await labelById(q, pending.label_id)).product_sku_id } };
  if (code === 'IMPRIMER') {
    if (!(await settingsOf(q)).printer_available) refuse('Imprimante indisponible · utiliser la planche ou ANNULER');
    return { signal: 'warn', message: 'Étiquette envoyée à l’imprimante', pending: { ...pending, printed: true } };
  }
  const expected = await labelById(q, pending.label_id);
  const label = await findLabel(q, code, station);
  const ok = label && String(label.purchase_order_id) === String(station.purchase_order_id) && String(label.product_sku_id) === String(expected.product_sku_id)
    && (!pending.printed || label.id === expected.id) && await isFree(q, label.id);
  if (!ok) refuse('QR incompatible, déjà utilisé ou différent du QR imprimé');
  return { signal: 'warn', message: 'QR associé · contrôler puis scanner la destination', pending: { kind: 'normal', label_id: label.id } };
}

async function insertResult(q, ctx, fields) {
  const { station, actorId } = ctx;
  const row = {
    station_id: station.id, parcel_unit_id: station.parcel_unit_id, purchase_order_id: station.purchase_order_id, market_id: station.market_id,
    accepted_by: actorId, label_id: null, product_sku_id: null, physical_unit_id: null, bin: null, defect_reason: null, photo_url: null, ...fields,
  };
  const { rows: [saved] } = await q.query(
    `INSERT INTO hub_piece_results(station_id,parcel_unit_id,purchase_order_id,market_id,piece_ref,kind,label_id,product_sku_id,counted,physical_unit_id,bin,destination_code,defect_reason,photo_url,photo_by,photo_at,accepted_by)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,CASE WHEN $14::text IS NULL THEN NULL ELSE $15::uuid END,CASE WHEN $14::text IS NULL THEN NULL ELSE clock_timestamp() END,$15) RETURNING *`,
    [row.station_id, row.parcel_unit_id, row.purchase_order_id, row.market_id, row.piece_ref, row.kind, row.label_id, row.product_sku_id,
      ['CONFORMING', 'DEFECT'].includes(row.kind), row.physical_unit_id, row.bin, row.destination_code, row.defect_reason, row.photo_url, row.accepted_by]);
  return saved;
}

// Réception canonique d'UNE pièce conforme, puis dépôt : voie (LOCATED) ou KOMBOX (REPACK avec son QR).
async function receiveConformingPiece(q, { label, target, actorId }) {
  const received = await physical.receiveSupplierPackage(q, {
    reference: generatePhysicalReference('SUPPLIER_PACKAGE'), actorId, locationRef: target.kind === 'LANE' ? target.code : null,
    contents: [{ purchase_order_id: label.purchase_order_id, product_sku_id: label.product_sku_id, quantity: 1 }],
    unitReceipt: { purchaseLineId: label.purchase_line_id, labelAlias: label.short_alias },
  });
  if (received.quarantined || !received.unit) refuse('Quantité attendue modifiée ou identité d’achat incomplète · appeler le responsable');
  const unitId = received.unit.id;
  const allocationId = received.allocations[0].allocation.id;
  await labels.activateReservedLabel(q, { labelId: label.id, allocationId });
  const details = { hub_station_piece: true, label_alias: label.short_alias };
  await physical.transitionPhysicalUnit(q, { unitId, toState: 'IDENTIFIED', actorId, details });
  await physical.transitionPhysicalUnit(q, { unitId, toState: 'QUALITY_CHECKED', actorId, details });
  if (target.kind === 'LANE') {
    await physical.transitionPhysicalUnit(q, { unitId, toState: 'LOCATED', actorId, locationRef: target.code, details });
  } else await moveIntoBox(q, { fromUnitId: unitId, box: target, allocationId, qr: label.qr_value, marketId: label.market_id, actorId });
  return { unitId, allocationId };
}
async function moveIntoBox(q, { fromUnitId, box, allocationId, qr, marketId, actorId }) {
  await physical.moveAllocationQuantity(q, {
    fromUnitId, toUnitId: box.id, allocationId, quantity: 1, operationType: 'REPACK', evidenceMethod: 'SCAN', evidenceCode: qr, actorId,
  });
  await labels.issueBoxLabel(q, { boxId: box.id, marketId, actorId }); // lie le relais au premier article, sans nouvelle étiquette
}

/** Carton vide déjà étiqueté : son premier scan l'ouvre pour la destination de la pièce en main, puis la pièce y est déposée. */
async function openBlankBox(q, { actorId }, label, blank) {
  const { rows: [used] } = await q.query('SELECT 1 FROM hub_scan_labels WHERE qr_value = $1', [blank.qr_value]);
  if (used) refuse('Étiquette déjà utilisée · prendre un autre carton');
  const box = await physical.createPhysicalUnit(q, { reference: generatePhysicalReference('MARKET_PARCEL'), unitType: 'MARKET_PARCEL', marketId: label.market_id, actorId, initialState: 'RECEIVED',
    details: { operator_created: true, blank_label: true, workshop: { market_id: label.market_id, relay: label.relay_code, rail: label.rail } } });
  await labels.issueBoxLabel(q, { boxId: box.id, marketId: label.market_id, actorId, blank });
}

async function deposit(q, ctx, code) {
  const { station, actorId } = ctx; const { pending } = station;
  let target = await targetOf(q, pending);
  const blank = pending.kind === 'normal' && target?.kind !== 'BOX' ? labels.readBlankBoxLabel(code) : null;
  if (blank && (await settingsOf(q)).direct_box_allowed) {
    const label = await labelById(q, pending.label_id);
    if (await isFree(q, label.id)) { await openBlankBox(q, ctx, label, blank); target = await targetOf(q, pending); }
  } else if (target?.kind === 'BOX' && !matchesTarget(code, target) && labels.readBlankBoxLabel(code)) refuse(`${target.code} est déjà ouverte pour cette destination · la scanner, ou PLEIN si elle est pleine`);
  if (!target) refuse('Aucune KomBox ouverte · prendre un carton vide et scanner son étiquette');
  if (!matchesTarget(code, target)) refuse('Scan refusé · conserver la pièce et suivre la destination');
  const label = pending.label_id ? await labelById(q, pending.label_id) : null;
  const base = { destination_code: target.code, product_sku_id: label?.product_sku_id || pending.sku_id || null };
  let saved;
  if (pending.kind === 'normal') {
    if (!await isFree(q, label.id)) return { signal: 'warn', message: 'Déjà compté · isoler', pending: { kind: 'duplicate', label_id: label.id } };
    const { unitId } = await receiveConformingPiece(q, { label, target, actorId });
    saved = await insertResult(q, ctx, { ...base, kind: 'CONFORMING', label_id: label.id, piece_ref: label.short_alias, physical_unit_id: unitId });
  } else if (pending.kind === 'defect') {
    if (!await isFree(q, label.id)) return { signal: 'warn', message: 'Déjà compté · isoler', pending: { kind: 'duplicate', label_id: label.id } };
    saved = await insertResult(q, ctx, { ...base, kind: 'DEFECT', label_id: label.id, piece_ref: label.short_alias, bin: RED, defect_reason: pending.reason || null, photo_url: pending.photo_url || null });
  } else {
    const { rows: [n] } = await q.query("SELECT COUNT(*)::int + 1 AS seq FROM hub_piece_results WHERE purchase_order_id = $1 AND bin = 'BAC JAUNE'", [station.purchase_order_id]);
    saved = await insertResult(q, ctx, { ...base, kind: BIN_KIND[pending.kind], label_id: label?.id || null, piece_ref: label?.short_alias || `EX-${poRef(station.purchase_order_id)}-${n.seq}`, bin: YELLOW });
  }
  return { signal: 'good', message: `✓ Résultat accepté · ${target.code}`, pending: null, last: saved.id, result: saved.id };
}

// Pièce conforme encore à son premier dépôt ? Sinon seul le responsable corrige.
async function pieceLocation(q, result) {
  const { rows: [row] } = await q.query(
    `SELECT l.allocation_id, l.qr_value, x.box_unit_id, v.short_alias AS box_alias, u.state, u.current_location_ref
       FROM hub_scan_labels l LEFT JOIN hub_scan_label_box_scans x ON x.label_id = l.id AND x.removed_at IS NULL
       LEFT JOIN hub_scan_labels v ON v.physical_unit_id = x.box_unit_id LEFT JOIN hub_physical_units u ON u.id = $2
      WHERE l.id = $1`, [result.label_id, result.physical_unit_id]);
  return { ...row, code: row.box_unit_id ? `KOMBOX ${row.box_alias}` : row.state === 'LOCATED' ? row.current_location_ref : null };
}
async function voidResult(q, { result, actorId, reason }) {
  if (result.kind === 'CONFORMING') {
    const at = await pieceLocation(q, result);
    if (!at.code) refuse('Pièce déjà sortie du tri · correction responsable requise');
    let unitId = result.physical_unit_id;
    if (at.box_unit_id) {
      unitId = (await require('./hub-box-article-removal').removeAllocationFromBox(q, {
        boxUnitId: at.box_unit_id, allocationId: at.allocation_id, evidenceMethod: 'SCAN', evidenceCode: at.qr_value, actorId })).destination_unit_id;
    }
    await custody.voidPieceReceipt(q, { unitId, allocationId: at.allocation_id, actorId, reason });
    await labels.deactivateReservedLabel(q, { labelId: result.label_id });
  }
  await q.query('UPDATE hub_piece_results SET voided_at = clock_timestamp(), voided_by = $2, void_reason = $3 WHERE id = $1', [result.id, actorId, reason]);
}
async function undoLast(q, ctx) {
  const { station, actorId } = ctx;
  if (station.pending) return { signal: 'warn', message: 'Présentation annulée', pending: null };
  const { rows: [last] } = station.last_result_id && station.parcel_unit_id
    ? await q.query('SELECT * FROM hub_piece_results WHERE id = $1 AND voided_at IS NULL AND resolved_at IS NULL AND check_id IS NULL', [station.last_result_id]) : { rows: [] };
  if (!last || (last.kind === 'CONFORMING' && (await pieceLocation(q, last)).code !== last.destination_code)) refuse('Correction responsable requise');
  await voidResult(q, { result: last, actorId, reason: 'ANNULER au poste' });
  return { signal: 'warn', message: 'Dernier résultat annulé · vérifier la pièce physiquement', last: null, result: last.id };
}

// ── Transfert voie → KOMBOX, pièce par pièce ────────────────────────────────────────────────────────────────
async function transferPiece(q, ctx, code) {
  const { station, actorId, marketIds } = ctx;
  const box = await findContainer(q, `KOMBOX ${station.mode.transfer.alias}`, marketIds);
  const { rows: [row] } = OPAQUE.test(code) ? await q.query(`${LABEL_SQL} WHERE l.qr_value = $1 OR l.short_alias = $1`, [code]) : { rows: [] };
  const label = shapeLabel(row);
  const { rows: [result] } = label ? await q.query("SELECT * FROM hub_piece_results WHERE label_id = $1 AND kind = 'CONFORMING' AND voided_at IS NULL", [label.id]) : { rows: [] };
  const at = result ? await pieceLocation(q, result) : null;
  if (!box || !label || !at?.code || at.box_unit_id || !compatible(box, label)) refuse('Transfert incompatible');
  if (isCancelled(label)) refuse('Commande annulée · remettre la pièce au responsable');
  await moveIntoBox(q, { fromUnitId: result.physical_unit_id, box, allocationId: label.allocation_id, qr: label.qr_value, marketId: label.market_id, actorId });
  return { signal: 'good', message: 'Transfert accepté', result: result.id };
}

async function markFull(q, container, full, actorId) {
  if (container.kind === 'BOX') await custody.setBoxFull(q, { unitId: container.id, full, actorId });
  else await q.query('UPDATE hub_sort_lanes SET full_at = CASE WHEN $2 THEN COALESCE(full_at, now()) END, updated_at = now() WHERE id = $1', [container.id, full]);
}

// Ordre d'interprétation identique à la V6.
async function interpret(q, ctx, code) {
  const { station, marketIds, actorId } = ctx; const { mode, pending } = station;
  if (mode.full) {
    if (code === 'ANNULER') return { signal: 'warn', message: 'Fermeture abandonnée' };
    const container = await findContainer(q, code, marketIds);
    if (!container) refuse('Scanner le contenant à fermer');
    await markFull(q, container, true, actorId);
    return { signal: 'warn', message: 'Contenant plein' };
  }
  if (code === 'PLEIN') return { signal: 'warn', message: 'Scanner le contenant plein', flags: { full: true } };
  if (code === 'ANNULER') {
    if (!mode.undo) return { signal: 'warn', message: 'Scanner ANNULER pour confirmer', flags: { undo: true } };
    return undoLast(q, ctx);
  }
  if (code === 'TERMINE') return closeParcel(q, ctx);
  if (!pending && code === 'TRANSFERT') {
    if (station.parcel_unit_id) refuse('Terminer le colis avant transfert');
    return { signal: 'warn', message: 'Scanner la KOMBOX de destination', mode: { transfer: {} } };
  }
  if (!pending && code === 'FIN TRANSFERT') return { signal: 'warn', message: 'Transfert terminé', mode: {} };
  if (mode.transfer && !pending) {
    if (mode.transfer.alias) return transferPiece(q, ctx, code);
    const box = await findContainer(q, code, marketIds);
    if (!box || box.kind !== 'BOX' || box.full_at) refuse('KOMBOX indisponible');
    return { signal: 'warn', message: 'Scanner les pièces de la voie', mode: { transfer: { alias: box.short_alias, code: box.code } } };
  }
  const looksLikeParcel = /^KOM-(IN|RCV)-/.test(code);
  if (!station.parcel_unit_id || looksLikeParcel) {
    const opened = await openParcel(q, ctx, code);
    if (opened) return opened;
    refuse(looksLikeParcel ? 'Colis inconnu ou hors de vos marchés' : 'Scanner le colis');
  }
  if (!pending && labels.readBlankBoxLabel(code) && !(await findContainer(q, code, marketIds))) refuse('Scanner d’abord un article : il donne la destination du carton');
  if (!pending) return presentPiece(q, ctx, code);
  if (pending.kind === 'label') return stickLabel(q, ctx, code);
  if (pending.kind === 'normal') {
    const defect = DEFECT.exec(code);
    if (defect) return { signal: 'warn', message: 'Défaut · photographier la pièce puis BAC ROUGE', pending: { ...pending, kind: 'defect', reason: defect[1] || null } };
    if (code === 'LITIGE') return { signal: 'warn', message: 'Litige · isoler', pending: { ...pending, kind: 'litige' } };
  }
  if (code === 'PHOTO' && pending.kind === 'defect') return { signal: 'warn', message: 'Placer la pièce devant la caméra', capture: true };
  return deposit(q, ctx, code);
}

async function saveScan(q, { station, requestKey, actorId, code, outcome }) {
  const has = (k) => Object.prototype.hasOwnProperty.call(outcome, k);
  // Le transfert en cours et le dernier colis clos restent affichés ; les confirmations ne valent que pour le scan suivant.
  const kept = Object.fromEntries(['transfer', 'closed'].filter((k) => station.mode[k]).map((k) => [k, station.mode[k]]));
  // Fermeture et Départ : un refus garde l'expédition ouverte ; seule la confirmation d'un départ partiel doit être refaite.
  const nextMode = has('mode') ? outcome.mode : station.activity !== 'SORT' ? { ...station.mode, partial: undefined } : { ...kept, ...(outcome.flags || {}), ...(outcome.signal === 'bad' && station.mode.full ? { full: true } : {}) };
  const pending = has('pending') ? outcome.pending : station.pending;
  await q.query(
    `UPDATE hub_scan_stations SET parcel_unit_id=$2, pending=$3::jsonb, mode=$4::jsonb, last_result_id=$5, actor_id=$6, last_scan_at=clock_timestamp() WHERE id=$1`,
    [station.id, has('parcel') ? outcome.parcel : station.parcel_unit_id, pending ? JSON.stringify(pending) : null, // NULL SQL, jamais le JSON null : sinon le poste paraît occupé
      JSON.stringify(nextMode), has('last') ? outcome.last : station.last_result_id, actorId]);
  await q.query('INSERT INTO hub_station_scans(request_key,station_id,actor_id,code,signal,message,result_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [requestKey, station.id, actorId, code.slice(0, 200), outcome.signal, outcome.message, outcome.result || null]);
}

/** Un scan. `transaction` ouvre une transaction ; un refus annule tout effet puis est journalisé. */
async function scan({ stationId, code: raw, requestKey, actorId, role, marketIds }, { transaction }) {
  const code = normalize(raw);
  if (!code || code.length > 200) throw new StationError(400, 'HUB_STATION_CODE_REQUIRED', 'Code vide');
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(String(requestKey || ''))) throw new StationError(400, 'HUB_STATION_REQUEST_KEY_REQUIRED', 'Clé de scan requise');
  const run = (work) => transaction(async (q) => {
    const station = await loadStation(q, stationId, { lock: true });
    const { rows: [prior] } = await q.query('SELECT * FROM hub_station_scans WHERE request_key = $1', [requestKey]);
    if (prior) {
      if (prior.station_id !== station.id || prior.code !== code.slice(0, 200)) throw new StationError(409, 'HUB_STATION_REQUEST_KEY_REUSED', 'Clé de scan déjà utilisée');
      return { signal: prior.signal, message: prior.message, replayed: true };
    }
    if (station.market_id && !marketIds.map(String).includes(String(station.market_id))) throw new StationError(403, 'HUB_STATION_MARKET_FORBIDDEN', 'Colis hors de vos marchés');
    const outcome = await work(q, station);
    await saveScan(q, { station, requestKey, actorId, code, outcome });
    return outcome;
  });
  let outcome;
  try {
    outcome = await run(async (q, station) => {
      if (station.activity !== 'SORT') return dispatch.interpret(q, { station, actorId, role, marketIds }, code, refuse);
      // Tous les postes d'une même PO passent l'un après l'autre : jamais deux réceptions pour une identité.
      if (station.purchase_order_id) await q.query('SELECT id FROM purchase_orders WHERE id = $1 FOR UPDATE', [station.purchase_order_id]);
      return interpret(q, { station, actorId, marketIds }, code);
    });
  } catch (error) {
    const refused = error instanceof ScanRefused ? error.message
      : error instanceof physical.HubPhysicalError ? `Scan refusé · ${error.message}` : null;
    if (!refused) throw error;
    outcome = await run(async () => ({ signal: 'bad', message: refused }));
  }
  return outcome;
}

async function attachPhoto(q, { stationId, photoUrl, actorId }) {
  const station = await loadStation(q, stationId, { lock: true });
  if (station.pending?.kind !== 'defect') throw new StationError(409, 'HUB_STATION_NO_DEFECT', 'Aucun défaut en cours');
  await q.query('UPDATE hub_scan_stations SET pending = $2::jsonb, actor_id = $3 WHERE id = $1', [stationId, JSON.stringify({ ...station.pending, photo_url: photoUrl }), actorId]);
  return { signal: 'warn', message: 'Photo associée' };
}

module.exports = {
  RED, YELLOW, StationError, ScanRefused, normalize, poRef, railLabel, variantText, scan, stationView, attachPhoto, settingsOf, openBoxes, lanes, progress,
  labelById, isFree, voidResult, pieceLocation, receiveConformingPiece, destinationFor, findContainer, markFull, closeParcelRecord, loadStation,
};
