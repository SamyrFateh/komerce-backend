/**
 * @komerce-arch
 * @role          hub-station-supervision
 * @domain        logistics
 * @layer         service
 * @owner         backend-core
 * @criticality   high
 * @purpose       Kanban géant (projection en lecture seule) et gestes du responsable Hub : réglages, voies, contenants, réouverture, photos, exceptions, réaffectation explicite, planches.
 * @inputs        marchés autorisés, acteur authentifié, décision motivée
 * @outputs       projection murale, dossier de supervision, traces de décision
 * @depends       services/hub-station-service.js, services/hub-opaque-labels.js, services/hub-label-pdf.js
 * @used-by       routes/hub-station.js
 * @db-read       hub_station_parcels, hub_piece_results, hub_scan_stations, hub_scan_labels, hub_sort_lanes, hub_station_settings, hub_station_scans, hub_physical_units, purchase_orders, purchase_lines, order_items, orders, relais, markets, users, product_skus, products, hub_purchase_allocations, hub_physical_unit_placements, product_sku_physical_codes
 * @db-write      hub_station_settings, hub_sort_lanes, hub_station_parcels, hub_scan_stations, hub_piece_results, hub_piece_reassignments, hub_unit_supplier_aliases
 * @db-write-via:hub-opaque-labels hub_scan_labels
 * @db-write-via:hub-physical-identity hub_physical_units, hub_physical_unit_placements, hub_custody_events
 * @db-txn        chaque geste dans la transaction du routeur
 * @doctrine      kanban_projection_only ; Hub Scan First D5–D7 (#5427) ; aucune_reaffectation_silencieuse
 * @impact-areas  hub, dashboard, purchasing
 * @version       2026-12
 */
'use strict';

const QRCode = require('qrcode');
const station = require('./hub-station-service');
const dispatch = require('./hub-dispatch-station');
const labels = require('./hub-opaque-labels');
const { effectiveRail } = require('./hub-combox-destination-guard');

const { RED, YELLOW, StationError, poRef, railLabel, variantText } = station;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const LATE_HOURS = 48; // ancienneté à partir de laquelle un blocage est signalé en retard (règle Hub du 13/11/2026)
const fail = (status, code, message) => { throw new StationError(status, code, message); };
const uuid = (value, name) => { if (!UUID.test(String(value || ''))) fail(400, 'HUB_STATION_ID_INVALID', `${name} invalide`); return String(value).toLowerCase(); };
const note = (value) => { const t = String(value || '').trim(); if (t.length < 6 || t.length > 500) fail(400, 'HUB_STATION_REASON_REQUIRED', 'Motif de 6 à 500 caractères obligatoire'); return t; };

const OPEN_BIN = 'h.bin IS NOT NULL AND h.voided_at IS NULL AND h.resolved_at IS NULL';

async function lanePieces(q, marketIds) {
  const { rows } = await q.query(
    `SELECT u.current_location_ref AS code, COUNT(*)::int AS n FROM hub_physical_units u
       JOIN hub_physical_unit_placements p ON p.physical_unit_id = u.id AND p.removed_at IS NULL JOIN hub_purchase_allocations a ON a.id = p.allocation_id
      WHERE u.state = 'LOCATED' AND u.unit_type = 'SUPPLIER_PACKAGE' AND a.market_id = ANY($1::uuid[]) GROUP BY 1`, [marketIds]);
  return new Map(rows.map((r) => [r.code, r.n]));
}

/** Projection murale : aucun clic, aucune donnée client, aucune performance individuelle. */
async function wall(q, { marketIds, now = new Date() }) {
  // PO en cours : colis ouvert au poste, ou PO entamée et pas encore complète, ou terminée depuis moins de 12 h.
  const { rows: pos } = await q.query(
    `SELECT purchase_order_id AS id, bool_or(status = 'OPEN') AS open, MAX(closed_at) AS closed_at FROM hub_station_parcels
      WHERE market_id = ANY($1::uuid[]) GROUP BY 1 ORDER BY MIN(opened_at)`, [marketIds]);
  const docked = await dispatch.dock(q, marketIds);
  const shipments = await dispatch.openShipments(q, marketIds);
  const orders = [];
  for (const po of pos) {
    const p = await station.progress(q, po.id);
    if (po.open || p.remaining > 0 || p.exceptions > 0 || now - new Date(po.closed_at) < 12 * 3600e3) orders.push({ ...po, ref: poRef(po.id), ...p });
  }
  const { rows: bins } = await q.query(
    `SELECT h.id, h.piece_ref, h.bin, h.kind, h.accepted_at, h.photo_url IS NULL AND h.kind = 'DEFECT' AS photo_missing, h.purchase_order_id
       FROM hub_piece_results h WHERE ${OPEN_BIN} AND h.market_id = ANY($1::uuid[]) ORDER BY h.accepted_at`, [marketIds]);
  const boxes = await station.openBoxes(q, marketIds);
  const lanes = await station.lanes(q, marketIds);
  const inLane = await lanePieces(q, marketIds);
  const sum = (key) => orders.reduce((n, o) => n + o[key], 0);
  const photos = bins.filter((b) => b.photo_missing).length;
  const age = (d) => { const min = Math.max(0, Math.floor((now - new Date(d)) / 60000)); return min < 120 ? `${min} min` : min < 2880 ? `${Math.floor(min / 60)} h` : `${Math.floor(min / 1440)} j`; };
  const late = (d) => now - new Date(d) > LATE_HOURS * 3600e3;
  const place = (c) => `${c.market_code ? `${c.market_code} ` : ''}${c.relay_code || 'relais à définir'} · ${c.rail ? railLabel(c.rail) : 'vide'}`;
  const containers = [
    ...boxes.map((b) => ({ code: b.code, kind: 'BOX', place: place(b), pieces: b.pieces, full: Boolean(b.full_at) })),
    ...lanes.map((l) => ({ code: l.code, kind: 'LANE', place: place(l), pieces: inLane.get(l.code) || 0, full: Boolean(l.full_at) })),
    { code: RED, kind: 'BIN', pieces: bins.filter((b) => b.bin === RED).length }, { code: YELLOW, kind: 'BIN', pieces: bins.filter((b) => b.bin === YELLOW).length },
  ];
  const { rows: waiting } = await q.query("SELECT s.code, s.pending->>'label_id' AS label_id FROM hub_scan_stations s JOIN hub_station_parcels p ON p.unit_id = s.parcel_unit_id WHERE s.pending->>'kind' = 'normal' AND p.market_id = ANY($1::uuid[]) ORDER BY s.code", [marketIds]);
  const blocked = [];
  for (const w of waiting) {
    const label = await station.labelById(q, w.label_id);
    if (!await station.destinationFor(q, label)) blocked.push(`${w.code} en attente : ouvrir une KOMBOX ${label.market_code} ${label.relay_code} · ${railLabel(label.rail)}`);
  }
  const alerts = [
    ...blocked.map((text) => ({ text, late: true })),
    ...(photos ? [{ text: `${photos} photo(s) manquante(s)`, late: false }] : []),
    ...(!boxes.some((b) => !b.full_at) ? [{ text: 'Aucune KOMBOX ouverte', late: false }] : []),
    ...orders.filter((o) => !o.open && o.remaining > 0).map((o) => ({ text: `${o.ref} : ${o.remaining} attendus non reçus · ${age(o.closed_at)}`, late: late(o.closed_at) })),
    ...bins.map((b) => ({ text: `${b.piece_ref} · ${b.bin} · ${age(b.accepted_at)}`, late: late(b.accepted_at) })),
  ].sort((a, b) => b.late - a.late);
  return {
    at: now.toISOString(),
    metrics: { expected: sum('expected'), received: sum('treated'), remaining: sum('remaining'), photos, unknown: bins.filter((b) => ['UNKNOWN', 'EXCESS'].includes(b.kind)).length },
    dispatch: { to_close: boxes.filter((b) => b.full_at).length, dock: docked.length, loading: shipments.reduce((n, s) => n + s.boxes, 0) },
    containers, alerts, purchase_orders: orders.map((o) => ({ ref: o.ref, treated: o.treated, expected: o.expected, open: o.open })),
  };
}

/** Dossier du responsable : réglages, contenants, exceptions, réaffectations possibles, charge. */
async function supervision(q, { marketIds }) {
  const board = await wall(q, { marketIds });
  const settings = await station.settingsOf(q);
  const boxes = (await station.openBoxes(q, marketIds)).map((b) => ({ id: b.id, kind: 'BOX', code: b.code, relay: b.relay_code, rail: b.rail ? railLabel(b.rail) : null, pieces: b.pieces, full: Boolean(b.full_at) }));
  const inLane = await lanePieces(q, marketIds);
  const { rows: laneRows } = await q.query(
    `SELECT v.id, v.code, v.is_active, v.full_at, v.transport_rail, r.short_code AS relay, m.code AS market FROM hub_sort_lanes v JOIN relais r ON r.id = v.relais_id JOIN markets m ON m.id = v.market_id
      WHERE v.market_id = ANY($1::uuid[]) ORDER BY v.code`, [marketIds]);
  const { rows: exceptions } = await q.query(
    `SELECT h.id, h.piece_ref, h.bin, h.kind, h.defect_reason, h.photo_url, h.accepted_at, h.purchase_order_id, h.label_id, h.check_id IS NOT NULL AS closed,
            p.name AS product, sku.variant_combo, s.code AS station, m.code AS market
       FROM hub_piece_results h JOIN hub_scan_stations s ON s.id = h.station_id JOIN markets m ON m.id = h.market_id
       LEFT JOIN product_skus sku ON sku.id = h.product_sku_id LEFT JOIN products p ON p.id = sku.product_id
      WHERE ${OPEN_BIN} AND h.market_id = ANY($1::uuid[]) ORDER BY h.accepted_at`, [marketIds]);
  const { rows: parcels } = await q.query(
    `SELECT p.unit_id, u.reference, p.purchase_order_id, p.status, p.opened_at, p.closed_at, s.code AS station, s.id AS station_id, m.code AS market
       FROM hub_station_parcels p JOIN hub_physical_units u ON u.id = p.unit_id JOIN markets m ON m.id = p.market_id LEFT JOIN hub_scan_stations s ON s.parcel_unit_id = p.unit_id
      WHERE p.market_id = ANY($1::uuid[]) ORDER BY p.status DESC, COALESCE(p.closed_at, p.opened_at) DESC LIMIT 30`, [marketIds]);
  const { rows: stations } = await q.query(
    `SELECT s.id, s.code, s.activity, s.mode->>'shipment' AS shipment, s.last_scan_at, s.pending->>'kind' AS pending, u.reference AS parcel,
            (SELECT COUNT(*)::int FROM hub_piece_results h WHERE h.station_id = s.id AND h.voided_at IS NULL AND h.accepted_at > now() - interval '1 hour') AS pieces_last_hour
       FROM hub_scan_stations s LEFT JOIN hub_station_parcels p ON p.unit_id = s.parcel_unit_id LEFT JOIN hub_physical_units u ON u.id = p.unit_id
      WHERE p.market_id IS NULL OR p.market_id = ANY($1::uuid[]) ORDER BY s.code`, [marketIds]);
  const { rows: relays } = await q.query(
    `SELECT r.id, r.short_code, r.name, m.code AS market FROM relais r JOIN markets m ON m.id = r.market_id
      WHERE r.is_active AND r.short_code IS NOT NULL AND r.market_id = ANY($1::uuid[]) ORDER BY m.code, r.short_code`, [marketIds]);
  const { rows: purchaseOrders } = await q.query(
    `SELECT DISTINCT po.id, m.code AS market, po.created_at FROM purchase_orders po JOIN markets m ON m.id = po.market_id
       JOIN purchase_lines pl ON pl.purchase_order_id = po.id JOIN hub_scan_labels l ON l.purchase_line_id = pl.id
      WHERE po.market_id = ANY($1::uuid[]) AND po.status NOT IN ('draft','pending','cancelled') ORDER BY po.created_at DESC LIMIT 40`, [marketIds]);
  const reassignable = [];
  for (const po of [...new Set(exceptions.filter((e) => e.kind === 'DEFECT' && e.closed).map((e) => e.purchase_order_id))]) reassignable.push(...await reassignmentOptions(q, po));
  return {
    at: board.at, settings, boxes,
    lanes: laneRows.map((l) => ({ id: l.id, kind: 'LANE', code: l.code, active: l.is_active, full: Boolean(l.full_at), market: l.market, relay: l.relay, rail: railLabel(l.transport_rail), pieces: inLane.get(l.code) || 0 })),
    exceptions: exceptions.map((e) => ({ ...e, po: poRef(e.purchase_order_id), variant: variantText(e.variant_combo), variant_combo: undefined })),
    parcels: parcels.map((p) => ({ ...p, po: poRef(p.purchase_order_id) })), stations, relays,
    purchase_orders: purchaseOrders.map((p) => ({ id: p.id, market: p.market, ref: poRef(p.id) })),
    shipments: await dispatch.openShipments(q, marketIds), forwarders: await dispatch.forwarders(q),
    reassignments: reassignable, load: board.purchase_orders, metrics: board.metrics, alerts: board.alerts,
  };
}

// ── Réglages, voies, contenants, postes ─────────────────────────────────────────────────────────────────────
async function updateSettings(q, { patch, actorId }) {
  const current = await station.settingsOf(q);
  const next = { ...current };
  for (const key of ['direct_box_allowed', 'lanes_allowed', 'printer_available']) if (typeof patch?.[key] === 'boolean') next[key] = patch[key];
  if (next.direct_box_allowed !== current.direct_box_allowed || next.lanes_allowed !== current.lanes_allowed) {
    const { rows: [busy] } = await q.query("SELECT code FROM hub_scan_stations WHERE parcel_unit_id IS NOT NULL OR pending IS NOT NULL LIMIT 1");
    if (busy) fail(409, 'HUB_STATION_SETTINGS_BUSY', `Réglage entre deux colis seulement : ${busy.code} travaille`);
  }
  await q.query('UPDATE hub_station_settings SET direct_box_allowed=$1, lanes_allowed=$2, printer_available=$3, updated_by=$4, updated_at=now() WHERE id=1',
    [next.direct_box_allowed, next.lanes_allowed, next.printer_available, actorId]);
  return next;
}
async function createLane(q, { relaisId, rail, marketIds, actorId }) {
  if (!['AIR_EXPRESS', 'SEA_STANDARD'].includes(rail)) fail(400, 'HUB_LANE_RAIL_INVALID', 'Rail de transport invalide');
  const { rows: [relay] } = await q.query('SELECT id, market_id FROM relais WHERE id = $1 AND is_active AND market_id = ANY($2::uuid[])', [uuid(relaisId, 'Relais'), marketIds]);
  if (!relay) fail(404, 'HUB_LANE_RELAY_UNKNOWN', 'Relais absent de vos marchés');
  await q.query("SELECT pg_advisory_xact_lock(hashtext('hub_sort_lanes'))");
  const { rows: [n] } = await q.query("SELECT COALESCE(MAX(substring(code from 6)::int),0)+1 AS next FROM hub_sort_lanes");
  const { rows: [lane] } = await q.query('INSERT INTO hub_sort_lanes(code,market_id,relais_id,transport_rail,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id, code',
    [`VOIE ${String(n.next).padStart(2, '0')}`, relay.market_id, relay.id, rail, actorId]);
  return lane;
}
async function updateContainer(q, { kind, id, full, active, marketIds, actorId }) {
  const target = uuid(id, 'Contenant');
  if (kind === 'BOX') {
    const box = (await station.openBoxes(q, marketIds)).find((b) => b.id === target);
    if (!box || typeof full !== 'boolean') fail(404, 'HUB_CONTAINER_NOT_FOUND', 'KOMBOX introuvable ou fermée');
    return station.markFull(q, box, full, actorId);
  }
  const { rows: [lane] } = await q.query('SELECT * FROM hub_sort_lanes WHERE id = $1 AND market_id = ANY($2::uuid[]) FOR UPDATE', [target, marketIds]);
  if (!lane) fail(404, 'HUB_CONTAINER_NOT_FOUND', 'Voie introuvable');
  if (typeof active === 'boolean') {
    if (!active && (await lanePieces(q, marketIds)).get(lane.code)) fail(409, 'HUB_LANE_OCCUPIED', 'Voie occupée : la vider avant de la fermer');
    await q.query('UPDATE hub_sort_lanes SET is_active = $2, updated_at = now() WHERE id = $1', [target, active]);
  }
  if (typeof full === 'boolean') await station.markFull(q, { ...lane, kind: 'LANE' }, full, actorId);
  return null;
}
const ACTIVITIES = ['SORT', 'PACK', 'SHIP'];
const activityOf = (value) => { if (!ACTIVITIES.includes(value)) fail(400, 'HUB_STATION_ACTIVITY_INVALID', 'Activité invalide'); return value; };
/** L'activité appartient au poste, jamais à l'agent : le responsable la change quand le poste est libre. */
async function setActivity(q, { stationId, activity }) {
  const s = await station.loadStation(q, uuid(stationId, 'Poste'), { lock: true });
  if (s.parcel_unit_id || s.pending) fail(409, 'HUB_STATION_BUSY', `${s.code} a un travail en cours`);
  await q.query("UPDATE hub_scan_stations SET activity=$2, mode='{}'::jsonb, last_result_id=NULL WHERE id=$1", [s.id, activityOf(activity)]);
}
async function createStation(q, activity = 'SORT') {
  await q.query("SELECT pg_advisory_xact_lock(hashtext('hub_scan_stations'))");
  const { rows: [n] } = await q.query("SELECT COALESCE(MAX(substring(code from 7)::int),0)+1 AS next FROM hub_scan_stations");
  if (n.next > 99) fail(409, 'HUB_STATION_LIMIT', '99 postes au maximum');
  return (await q.query('INSERT INTO hub_scan_stations(code, activity) VALUES($1, $2) RETURNING id, code, activity', [`POSTE ${String(n.next).padStart(2, '0')}`, activityOf(activity)])).rows[0];
}
// Poste abandonné : la pièce présentée n'a rien produit, elle sera rescannée. Le colis redevient disponible.
async function releaseStation(q, { stationId, reason, marketIds, actorId }) {
  const s = await station.loadStation(q, uuid(stationId, 'Poste'), { lock: true });
  if (s.market_id && !marketIds.map(String).includes(String(s.market_id))) fail(404, 'HUB_STATION_NOT_FOUND', 'Poste introuvable');
  const why = note(reason);
  if (s.parcel_unit_id) await station.closeParcelRecord(q, { unitId: s.parcel_unit_id, actorId });
  if (s.parcel_unit_id) await q.query('UPDATE hub_station_parcels SET reopen_reason = $2 WHERE unit_id = $1', [s.parcel_unit_id, `Poste libéré : ${why}`]);
  await q.query("UPDATE hub_scan_stations SET parcel_unit_id=NULL, pending=NULL, mode='{}'::jsonb, last_result_id=NULL WHERE id=$1", [s.id]);
  return { completed: s.parcel_unit_id };
}
async function reopenParcel(q, { unitId, stationId, reason, marketIds, actorId }) {
  const { rows: [parcel] } = await q.query('SELECT * FROM hub_station_parcels WHERE unit_id = $1 AND market_id = ANY($2::uuid[]) FOR UPDATE', [uuid(unitId, 'Colis'), marketIds]);
  if (!parcel) fail(404, 'HUB_PARCEL_NOT_FOUND', 'Colis introuvable');
  if (parcel.status !== 'CLOSED') fail(409, 'HUB_PARCEL_ALREADY_OPEN', 'Colis déjà ouvert');
  const s = await station.loadStation(q, uuid(stationId, 'Poste'), { lock: true });
  if (s.parcel_unit_id || s.pending) fail(409, 'HUB_STATION_BUSY', `${s.code} a déjà un colis ouvert`);
  await q.query("UPDATE hub_station_parcels SET status='OPEN', closed_at=NULL, closed_by=NULL, reopened_by=$2, reopen_reason=$3 WHERE unit_id=$1", [parcel.unit_id, actorId, note(reason)]);
  await q.query("UPDATE hub_scan_stations SET parcel_unit_id=$2, mode='{}'::jsonb, last_result_id=NULL WHERE id=$1", [s.id, parcel.unit_id]);
}

// ── Exceptions ──────────────────────────────────────────────────────────────────────────────────────────────
async function loadResult(q, id, marketIds) {
  const { rows: [row] } = await q.query('SELECT * FROM hub_piece_results WHERE id = $1 AND market_id = ANY($2::uuid[]) FOR UPDATE', [uuid(id, 'Pièce'), marketIds]);
  if (!row) fail(404, 'HUB_PIECE_NOT_FOUND', 'Pièce introuvable');
  if (row.voided_at || row.resolved_at) fail(409, 'HUB_PIECE_ALREADY_SETTLED', 'Pièce déjà traitée');
  return row;
}
async function completePhoto(q, { resultId, photoUrl, reason, marketIds, actorId }) {
  const row = await loadResult(q, resultId, marketIds);
  if (row.kind !== 'DEFECT') fail(409, 'HUB_PIECE_NOT_DEFECT', 'Photo réservée aux défauts');
  await q.query('UPDATE hub_piece_results SET photo_url = $2, photo_by = $3, photo_at = clock_timestamp(), defect_reason = COALESCE($4, defect_reason) WHERE id = $1',
    [row.id, photoUrl, actorId, String(reason || '').trim().slice(0, 200) || null]);
}
const RESOLUTIONS = {
  DEFECT: ['REPLACEMENT_EXPECTED', 'SUPPLIER_RETURN', 'KEPT_ASIDE'],
  DISPUTE: ['BACK_TO_SORT', 'RELABELLED', 'SUPPLIER_RETURN', 'KEPT_ASIDE'],
  DUPLICATE: ['BACK_TO_SORT', 'RELABELLED', 'SUPPLIER_RETURN', 'KEPT_ASIDE'],
  UNKNOWN: ['BACK_TO_SORT', 'SUPPLIER_RETURN', 'KEPT_ASIDE'], EXCESS: ['BACK_TO_SORT', 'SUPPLIER_RETURN', 'KEPT_ASIDE'],
};
async function resolvePiece(q, { resultId, resolution, reason, marketIds, actorId }) {
  const row = await loadResult(q, resultId, marketIds);
  if (!RESOLUTIONS[row.kind]?.includes(resolution)) fail(409, 'HUB_PIECE_RESOLUTION_INVALID', 'Décision impossible pour ce cas');
  const why = note(reason);
  if (row.kind === 'DEFECT') {
    if (!row.photo_url) fail(409, 'HUB_PIECE_PHOTO_REQUIRED', 'Photo obligatoire avant toute décision');
    if (!row.check_id) fail(409, 'HUB_PIECE_PARCEL_OPEN', 'Terminer le colis avant de décider');
  }
  let replacement = null;
  if (resolution === 'REPLACEMENT_EXPECTED') replacement = await labels.reserveReplacementLabel(q, { labelId: row.label_id, actorId });
  if (resolution === 'RELABELLED') {
    // Étiquette fautive sur une pièce jamais activée : elle est annulée et remplacée. Une identité déjà active n'est pas touchée.
    if (row.kind === 'DISPUTE' && row.label_id && !(await station.labelById(q, row.label_id)).activated_at) {
      replacement = await labels.reserveReplacementLabel(q, { labelId: row.label_id, actorId });
      await labels.retireLabel(q, { labelId: row.label_id, reason: 'MISLABELLED' });
    }
  }
  await q.query('UPDATE hub_piece_results SET resolved_at = clock_timestamp(), resolved_by = $2, resolution = $3, resolution_note = $4 WHERE id = $1', [row.id, actorId, resolution, why]);
  return { resolution, replacement_alias: replacement?.short_alias || null };
}

// ── D6 : réaffectation explicite ────────────────────────────────────────────────────────────────────────────
// Même PO, même variante, même prix d'achat, pièce encore en voie : aucun coût ni document ne bouge, seule la matière change de client.
async function reassignmentOptions(q, poId) {
  const { rows } = await q.query(
    `SELECT victim.id AS defect_id, victim.piece_ref AS defect_ref, vo.id AS to_order_id, vo.reference AS to_order, vpl.id AS to_line_id, vr.short_code AS to_relay,
            COALESCE(vo.payment_received_at, vo.cash_paid_at, vo.confirmed_at, vo.created_at) AS to_paid_at,
            h.id AS result_id, h.piece_ref, fo.id AS from_order_id, fo.reference AS from_order, fr.short_code AS from_relay,
            COALESCE(fo.payment_received_at, fo.cash_paid_at, fo.confirmed_at, fo.created_at) AS from_paid_at, h.purchase_order_id,
            COALESCE(vpl.confirmed_unit_price, vpl.supplier_unit_price) AS to_price, COALESCE(fpl.confirmed_unit_price, fpl.supplier_unit_price) AS from_price,
            COALESCE(vpl.confirmed_currency, vpl.supplier_currency) AS to_currency, COALESCE(fpl.confirmed_currency, fpl.supplier_currency) AS from_currency,
            voi.requested_transport_rail AS to_rail, foi.requested_transport_rail AS from_rail
       FROM hub_piece_results victim
       JOIN hub_scan_labels vl ON vl.id = victim.label_id JOIN purchase_lines vpl ON vpl.id = vl.purchase_line_id
       JOIN order_items voi ON voi.id = vpl.order_item_id JOIN orders vo ON vo.id = voi.order_id JOIN relais vr ON vr.id = vo.relais_id
       JOIN hub_piece_results h ON h.purchase_order_id = victim.purchase_order_id AND h.product_sku_id = victim.product_sku_id AND h.kind = 'CONFORMING' AND h.voided_at IS NULL
       JOIN hub_physical_units u ON u.id = h.physical_unit_id AND u.state = 'LOCATED'
       JOIN hub_scan_labels fl ON fl.id = h.label_id JOIN purchase_lines fpl ON fpl.id = fl.purchase_line_id
       JOIN order_items foi ON foi.id = fpl.order_item_id JOIN orders fo ON fo.id = foi.order_id JOIN relais fr ON fr.id = fo.relais_id
      WHERE victim.purchase_order_id = $1 AND victim.kind = 'DEFECT' AND victim.check_id IS NOT NULL AND victim.voided_at IS NULL AND victim.resolved_at IS NULL
        AND fo.id <> vo.id
      ORDER BY victim.accepted_at, from_paid_at DESC, h.accepted_at DESC`, [poId]);
  const seen = new Set();
  return rows.filter((r) => { // la proposition : le client payé le plus tard cède sa pièce au client payé le plus tôt
    if (seen.has(r.defect_id) || new Date(r.from_paid_at) <= new Date(r.to_paid_at)) return false;
    if (r.to_price == null || Number(r.to_price) !== Number(r.from_price) || r.to_currency !== r.from_currency) return false;
    seen.add(r.defect_id); return true;
  }).map((r) => ({
    defect_id: r.defect_id, result_id: r.result_id, piece: r.piece_ref, po: poRef(r.purchase_order_id),
    from: { order_id: r.from_order_id, order: r.from_order, relay: r.from_relay, paid_at: r.from_paid_at, rail: effectiveRail(r.from_rail) },
    to: { order_id: r.to_order_id, order: r.to_order, relay: r.to_relay, paid_at: r.to_paid_at, rail: effectiveRail(r.to_rail) },
    consequences: {
      purchase_cost: 'inchangé (même PO, même prix)', unit_price: `${Number(r.to_price)} ${r.to_currency}`,
      customer_waiting: r.from_order, documents: 'aucun document émis : pièce encore en voie',
      transport: effectiveRail(r.from_rail) === effectiveRail(r.to_rail) ? 'même rail' : `rail ${railLabel(effectiveRail(r.from_rail))} → ${railLabel(effectiveRail(r.to_rail))}`,
      destination: r.from_relay === r.to_relay ? 'même relais' : `relais ${r.from_relay} → ${r.to_relay}`,
    },
  }));
}
async function reassign(q, { defectId, resultId, reason, marketIds, actorId }) {
  const defect = await loadResult(q, defectId, marketIds);
  await q.query('SELECT id FROM purchase_orders WHERE id = $1 FOR UPDATE', [defect.purchase_order_id]);
  const option = (await reassignmentOptions(q, defect.purchase_order_id)).find((o) => o.defect_id === defect.id && o.result_id === resultId);
  if (!option) fail(409, 'HUB_REASSIGN_NOT_ALLOWED', 'Réaffectation impossible sans arbitrage : pièce déplacée, prix différent ou client déjà servi');
  if (!defect.photo_url) fail(409, 'HUB_PIECE_PHOTO_REQUIRED', 'Photo obligatoire avant toute décision');
  const why = note(reason);
  const { rows: [given] } = await q.query('SELECT * FROM hub_piece_results WHERE id = $1 FOR UPDATE', [resultId]);
  const served = await labels.reserveReplacementLabel(q, { labelId: defect.label_id, actorId });
  // 1. la pièce quitte l'ancien client ; son étiquette est annulée et une identité de remplacement attend la prochaine pièce
  await station.voidResult(q, { result: given, actorId, reason: `Réaffectation : ${why}`.slice(0, 500) });
  await labels.reserveReplacementLabel(q, { labelId: given.label_id, actorId });
  await labels.retireLabel(q, { labelId: given.label_id, reason: 'REASSIGNED' });
  // 2. la même pièce est reçue pour le nouveau client, dans la voie de sa destination ou en attente de tri
  const label = await station.labelById(q, served.id);
  const lane = (await station.lanes(q, marketIds)).find((l) => !l.full_at && String(l.market_id) === String(label.market_id) && l.relay_code === label.relay_code && l.rail === label.rail);
  if (!lane) fail(409, 'HUB_REASSIGN_LANE_REQUIRED', `Ouvrir d’abord une voie ${label.relay_code} · ${railLabel(label.rail)}`);
  const { unitId } = await station.receiveConformingPiece(q, { label, target: lane, actorId });
  const { rows: [created] } = await q.query(
    `INSERT INTO hub_piece_results(station_id,parcel_unit_id,purchase_order_id,market_id,piece_ref,kind,label_id,product_sku_id,counted,physical_unit_id,destination_code,accepted_by,check_id)
     VALUES($1,$2,$3,$4,$5,'CONFORMING',$6,$7,true,$8,$9,$10,$11) RETURNING id`,
    [given.station_id, given.parcel_unit_id, given.purchase_order_id, given.market_id, label.short_alias, label.id, given.product_sku_id, unitId, lane.code, actorId, given.check_id]);
  await q.query("UPDATE hub_piece_results SET resolved_at=clock_timestamp(), resolved_by=$2, resolution='REPLACEMENT_EXPECTED', resolution_note=$3 WHERE id=$1", [defect.id, actorId, why]);
  await q.query(
    `INSERT INTO hub_piece_reassignments(result_id,new_result_id,from_label_id,to_label_id,from_order_id,to_order_id,reason,consequences,decided_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)`,
    [given.id, created.id, given.label_id, label.id, option.from.order_id, option.to.order_id, why, JSON.stringify(option.consequences), actorId]);
  return { new_label_id: label.id, new_label_alias: label.short_alias, lane: lane.code, unit_id: unitId, waiting_order: option.from.order };
}

// ── Alias unitaire fournisseur, planches et codes ───────────────────────────────────────────────────────────
async function linkSupplierAlias(q, { poId, supplierCode, labelCode, marketIds, actorId }) {
  const code = station.normalize(supplierCode);
  if (code.length < 3 || code.length > 128 || /^(KQ1_|KL1_|KOM-)/.test(code)) fail(400, 'HUB_UNIT_ALIAS_INVALID', 'Numéro de pièce fournisseur invalide');
  const { rows: [label] } = await q.query(
    `SELECT l.id FROM hub_scan_labels l JOIN purchase_lines pl ON pl.id = l.purchase_line_id
      WHERE pl.purchase_order_id = $1 AND l.market_id = ANY($2::uuid[]) AND (l.qr_value = $3 OR l.short_alias = $3)`, [uuid(poId, 'PO'), marketIds, station.normalize(labelCode)]);
  if (!label || !await station.isFree(q, label.id)) fail(409, 'HUB_UNIT_ALIAS_LABEL', 'Identité KOMERCE absente de cette PO ou déjà utilisée');
  const { rows: sku } = await q.query('SELECT 1 FROM product_sku_physical_codes WHERE code = $1 LIMIT 1', [code]);
  if (sku.length) fail(409, 'HUB_UNIT_ALIAS_IS_SKU', 'Ce code désigne une référence, pas une pièce : il ne peut pas être unitaire');
  const { rows } = await q.query('INSERT INTO hub_unit_supplier_aliases(purchase_order_id,code,label_id,created_by) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id', [poId, code, label.id, actorId]);
  if (!rows.length) fail(409, 'HUB_UNIT_ALIAS_TAKEN', 'Numéro ou identité déjà rattaché');
  return { code };
}

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const qr = (value) => QRCode.toDataURL(value, { errorCorrectionLevel: 'M', margin: 2, width: 270 });
const page = (title, body) => `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page{size:A4;margin:10mm}*{box-sizing:border-box}body{font:14px Arial,sans-serif;margin:0;color:#111;background:#fff}h1{font-size:20px}h2{font-size:16px;margin:14px 0 6px;break-after:avoid}
.grid{display:flex;flex-wrap:wrap;gap:4mm}.c{border:1px solid #555;padding:2mm;text-align:center;break-inside:avoid;width:44mm}.c img{width:34mm;height:34mm;image-rendering:pixelated}
.c b{display:block;font-size:15px}.c code{font:700 13px monospace;letter-spacing:1px}.line{display:flex;gap:6mm;align-items:center;break-inside:avoid;margin-top:6mm}.line img.p{width:24mm;height:24mm;object-fit:cover}
</style></head><body><h1>${esc(title)}</h1>${body}</body></html>`;

// Planche de la PO : produit et variante à côté de l'étiquette, jamais dessus. Relais imprimé seulement s'il est unique (D2).
async function purchaseOrderSheet(q, { poId, marketIds, actorId }) {
  const { rows: [po] } = await q.query('SELECT po.id, m.code AS market FROM purchase_orders po JOIN markets m ON m.id = po.market_id WHERE po.id = $1 AND po.market_id = ANY($2::uuid[])', [uuid(poId, 'PO'), marketIds]);
  if (!po) fail(404, 'HUB_STATION_PO_NOT_FOUND', 'PO introuvable');
  await labels.reservePurchaseOrderLabels(q, { purchaseOrderId: po.id, actorId });
  const { rows } = await q.query(
    `SELECT l.id FROM hub_scan_labels l JOIN purchase_lines pl ON pl.id = l.purchase_line_id JOIN order_items oi ON oi.id = pl.order_item_id JOIN orders o ON o.id = oi.order_id
      WHERE pl.purchase_order_id = $1 AND l.retired_at IS NULL AND l.activated_at IS NULL
      ORDER BY pl.product_sku_id, COALESCE(o.payment_received_at, o.cash_paid_at, o.confirmed_at, o.created_at), l.unit_number`, [po.id]);
  const all = []; for (const r of rows) all.push(await station.labelById(q, r.id));
  const single = new Set(all.map((l) => l.relay_code)).size === 1;
  const groups = new Map(); all.forEach((l) => groups.set(l.product_sku_id, [...(groups.get(l.product_sku_id) || []), l]));
  let body = `<p>Colis : <b>KOM-IN-${po.id.replace(/-/g, '').toUpperCase()}</b></p><div class="grid"><div class="c"><b>COLIS</b><img src="${await qr(`KOM-IN-${po.id.replace(/-/g, '').toUpperCase()}`)}" alt=""></div></div>`;
  for (const [sku, list] of groups) {
    const cards = []; for (const l of list) cards.push(`<div class="c"><b>KOMERCE</b>${esc(l.market_code)}${single ? ` · ${esc(l.relay_code)}` : ''}<br><img src="${await qr(l.qr_value)}" alt=""><br><code>${esc(l.short_alias)}</code></div>`);
    body += `<div class="line">${list[0].image_url ? `<img class="p" src="${esc(list[0].image_url)}" alt="">` : ''}<div><h2>${esc(list[0].product_name)} · ${esc(variantText(list[0].variant_combo))}</h2>${list.length} étiquette(s)</div>
      <div class="c"><b>LIGNE DU BON</b><img src="${await qr(`KL1_${sku.replace(/-/g, '').toUpperCase()}`)}" alt=""></div></div><div class="grid">${cards.join('')}</div>`;
  }
  return page(`Planche ${po.market}-${poRef(po.id)}`, body);
}
const COMMANDS = ['TERMINE', 'ANNULER', 'PLEIN', 'SANS ETIQUETTE', 'IMPRIMER', 'LITIGE', 'INCONNU', 'EXCEDENT', 'DEFAUT', 'DEFAUT CASSE', 'DEFAUT TACHE', 'DEFAUT COUTURE', 'DEFAUT INCOMPLET', 'PHOTO', RED, YELLOW, 'TRANSFERT', 'FIN TRANSFERT', 'RETIRER', 'PRISE EN CHARGE'];
async function commandSheet(q, { marketIds }) {
  const cells = []; for (const c of [...COMMANDS, ...(await station.lanes(q, marketIds)).map((l) => l.code)]) cells.push(`<div class="c"><b>${esc(c)}</b><img src="${await qr(c)}" alt=""></div>`);
  return page('Codes du poste Hub', `<div class="grid">${cells.join('')}</div>`);
}

async function approveClose(q, { boxId, reason, marketIds, actorId }) {
  const box = await dispatch.approveClose(q, { boxId: uuid(boxId, 'KomBox'), reason: note(reason), marketIds, actorId });
  if (!box) fail(409, 'HUB_BOX_CLOSE_NOT_APPROVABLE', 'KomBox vide, fermée ou hors de vos marchés');
  return { code: box.code };
}
async function createShipment(q, { marketId, marketIds, actor }) {
  const { rows: [market] } = await q.query('SELECT id, code FROM markets WHERE id = ANY($1::uuid[]) AND code = $2', [marketIds, String(marketId || '')]);
  if (!market) fail(404, 'HUB_MARKET_NOT_FOUND', 'Marché introuvable');
  return dispatch.createShipment(q, { market, actor });
}
/** Codes à imprimer : une expédition ouverte par feuille, et les badges des transitaires. */
async function shipmentSheet(q, { marketIds }) {
  const cells = []; for (const s of await dispatch.openShipments(q, marketIds)) cells.push(`<div class="c"><b>${esc(s.reference)}<br>${esc(s.market)}</b><img src="${await qr(s.reference)}" alt=""></div>`);
  return page('Expéditions à charger', `<div class="grid">${cells.join('') || 'Aucune expédition ouverte.'}</div>`);
}
async function boxSheet(q, { marketIds }) {
  const cells = []; for (const b of (await station.openBoxes(q, marketIds)).filter((x) => !x.full_at)) cells.push(`<div class="c"><b>${esc(b.code)}<br>${esc([b.market_code, b.relay_code, b.rail ? railLabel(b.rail) : ''].filter(Boolean).join(' · '))}</b><img src="${await qr(b.qr_value)}" alt=""></div>`);
  return page('KomBox ouvertes', `<div class="grid">${cells.join('') || 'Aucune KomBox ouverte.'}</div>`);
}
/** Planche d'étiquettes vierges : à coller d'avance sur les cartons vides. Rien n'est écrit en base. */
async function blankBoxSheet(count = 24) {
  const cells = []; for (let i = 0; i < count; i += 1) { const blank = labels.newBlankBoxLabel(); cells.push(`<div class="c"><b>KOMBOX</b><img src="${await qr(blank.qr_value)}" alt=""><br><code>${esc(blank.short_alias)}</code></div>`); }
  return page('Étiquettes de KomBox vierges', `<p>Coller une étiquette par carton vide. Le premier scan au poste de tri ouvre la KomBox.</p><div class="grid">${cells.join('')}</div>`);
}
async function badgeSheet(q) {
  const cells = []; for (const f of await dispatch.forwarders(q)) cells.push(`<div class="c"><b>${esc(f.name)}<br>TRANSITAIRE</b><img src="${await qr(f.badge)}" alt=""></div>`);
  return page('Badges transitaires', `<div class="grid">${cells.join('') || 'Aucun compte transitaire.'}</div>`);
}

module.exports = {
  setActivity, approveClose, createShipment, shipmentSheet, boxSheet, blankBoxSheet, badgeSheet, wall, supervision, updateSettings, createLane, updateContainer, createStation, releaseStation, reopenParcel, completePhoto, resolvePiece, reassignmentOptions, reassign,
  linkSupplierAlias, purchaseOrderSheet, commandSheet, COMMANDS,
};
