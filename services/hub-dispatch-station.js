/**
 * @komerce-arch
 * @role          hub-dispatch-station
 * @domain        logistics
 * @layer         service
 * @owner         backend-core
 * @criticality   high
 * @purpose       Postes agent Fermeture (KomBox, pesée, étiquette) et Départ (expédition, chargement, remise au transitaire) à la douchette. Aucun moteur propre : fermeture, rattachement, sortie du Hub et remise passent par les services canoniques.
 * @inputs        poste verrouillé, code scanné, acteur authentifié, marchés autorisés
 * @outputs       signal et instruction ; mêmes enveloppe, journal et idempotence que le poste de tri
 * @depends       services/hub-piece-custody.js, services/hub-physical-identity.js, services/hub-box-shipment-service.js, services/hub-box-custody-scans.js, services/international-shipment-journey.js, services/hub-task-leases.js, services/hub-combox-destination-guard.js
 * @used-by       services/hub-station-service.js, services/hub-station-supervision.js, routes/hub-station.js
 * @db-read       hub_physical_units, hub_physical_unit_placements, hub_scan_stations, hub_scan_labels, hub_custody_events, hub_box_effective_placements, purchase_orders, hub_purchase_allocations, hub_piece_results, purchase_lines, order_items, orders, relais, markets, users, international_shipments, international_shipment_hub_units
 * @db-write      none
 * @db-write-via:hub-physical-identity hub_physical_units, hub_custody_events
 * @db-write-via:hub-box-shipment-service international_shipment_hub_units, international_shipment_events
 * @db-write-via:hub-box-custody-scans hub_box_custody_scans
 * @db-write-via:international-shipment-journey international_shipments, international_shipment_events
 * @db-txn        transaction du scan, ouverte par hub-station-service
 * @doctrine      HUB-001 ; agent_execute_responsable_decide ; poids_facultatif_en_maritime ; badge_plus_confirmation_explicite
 * @impact-areas  hub, transport
 * @version       2026-12
 */
'use strict';

const crypto = require('crypto');
const custody = require('./hub-piece-custody');
const physical = require('./hub-physical-identity');
const boxShipment = require('./hub-box-shipment-service');
const custodyScans = require('./hub-box-custody-scans');
const journey = require('./international-shipment-journey');
const leases = require('./hub-task-leases');
const { effectiveRail } = require('./hub-combox-destination-guard');

const RAIL = { AIR_EXPRESS: 'Aérien', SEA_STANDARD: 'Maritime' };
const MODE = { AIR_EXPRESS: 'air', SEA_STANDARD: 'sea' };
const MAX_KG = 200; // au-delà, une KomBox portée à la main est une erreur de pesée
const OPAQUE = /^(KQ1_[A-F0-9]{32}|[A-HJ-NP-Z2-9]{8})$/;
const WEIGHT = /^(SAISIE )?(?:(?:ST|GS|NT|S|\+|,) ?,? ?)*(\d{1,3}(?:[.,]\d{1,3})?) ?(?:KG)?$/;
const BADGE = /^KT1_([0-9A-F]{32})([0-9A-F]{12})$/;
const kg = (n) => `${String(Number(n)).replace('.', ',')} kg`;

// Les services canoniques ouvrent leur transaction : ici, ils rejoignent celle du scan.
const joined = (q) => ({ query: (...a) => q.query(...a), withTransaction: (work) => work(q) });

// ── KomBox ───────────────────────────────────────────────────────────────────────────────────────────────
const BOX_SQL = `
  SELECT u.id, u.reference, u.state, u.full_at, u.gross_weight_kg, u.outcome_type, l.short_alias, l.qr_value, l.market_id, m.code AS market_code,
         COALESCE(c.pieces, 0)::int AS pieces, c.relay_id, c.relay_code, c.relay_name, c.rails, s.id AS shipment_id, s.reference AS shipment_reference,
         EXISTS (SELECT 1 FROM hub_custody_events e WHERE e.physical_unit_id = u.id AND e.details->>'close_approved' = 'true') AS close_approved
    FROM hub_scan_labels l JOIN hub_physical_units u ON u.id = l.physical_unit_id JOIN markets m ON m.id = l.market_id
    LEFT JOIN LATERAL (
      SELECT SUM(p.quantity) AS pieces, MIN(o.relais_id::text)::uuid AS relay_id, MIN(r.short_code) AS relay_code, MIN(r.name) AS relay_name, array_agg(DISTINCT oi.requested_transport_rail::text) AS rails
        FROM hub_box_effective_placements p JOIN hub_purchase_allocations a ON a.id = p.allocation_id JOIN order_items oi ON oi.id = a.order_item_id
        JOIN orders o ON o.id = a.order_id LEFT JOIN relais r ON r.id = o.relais_id WHERE p.box_unit_id = u.id) c ON TRUE
    LEFT JOIN international_shipment_hub_units h ON h.physical_unit_id = u.id LEFT JOIN international_shipments s ON s.id = h.shipment_id
   WHERE l.target_type = 'COMBOX' AND u.unit_type = 'MARKET_PARCEL'`;
function shape(row) {
  if (!row) return null;
  const rails = [...new Set((row.rails || []).map(effectiveRail))];
  const rail = rails.length === 1 ? rails[0] : null;
  return { ...row, rail, code: `KOMBOX ${row.short_alias}`, place: [row.market_code, row.relay_code, RAIL[rail] || rail].filter(Boolean).join(' · ') };
}
async function boxById(q, id) { return shape((await q.query(`${BOX_SQL} AND u.id = $1`, [id])).rows[0]); }
async function boxByCode(q, code, marketIds) {
  const bare = code.replace(/^KOMBOX /, '');
  if (!OPAQUE.test(bare)) return null;
  return shape((await q.query(`${BOX_SQL} AND (l.qr_value = $1 OR l.short_alias = $1) AND l.market_id = ANY($2::uuid[])`, [bare, marketIds])).rows[0]);
}
const isLabelOf = (code, box) => [box.qr_value, box.short_alias, box.code].includes(code);
const isOpen = (box) => ['RECEIVED', 'IDENTIFIED', 'QUALITY_CHECKED', 'LOCATED', 'ALLOCATED', 'PICKED'].includes(box.state);

/** Pièces d'une commande annulée après rangement : une seule bloquerait la réception de toute la KomBox au relais. */
async function cancelledPieces(q, box) {
  const { rows } = await q.query(
    `SELECT DISTINCT o.reference FROM hub_box_effective_placements p JOIN hub_purchase_allocations a ON a.id = p.allocation_id JOIN orders o ON o.id = a.order_id
      WHERE p.box_unit_id = $1 AND o.status IN ('cancelled','refunded') ORDER BY 1 LIMIT 3`, [box.id]);
  return rows.map((r) => r.reference);
}

/** Pièces encore attendues pour cette destination : PO engagées non reçues, et pièces déjà en voie. */
async function awaited(q, box) {
  const { rows } = await q.query(
    `SELECT oi.requested_transport_rail::text AS rail,
            SUM(GREATEST(purchase_line_effective_quantity(pl.cancelled_at, pl.settled_quantity, pl.confirmed_quantity, pl.quantity) - purchase_line_received_quantity(pl.id), 0))::int AS n
       FROM purchase_lines pl JOIN purchase_orders po ON po.id = pl.purchase_order_id AND po.status::text NOT IN ('draft','pending','cancelled')
       JOIN order_items oi ON oi.id = pl.order_item_id JOIN orders o ON o.id = oi.order_id
      WHERE o.market_id = $1 AND o.relais_id = $2 AND pl.cancelled_at IS NULL AND o.status NOT IN ('cancelled','refunded') GROUP BY 1
     UNION ALL
     SELECT oi.requested_transport_rail::text, SUM(p.quantity)::int
       FROM hub_physical_units u JOIN hub_physical_unit_placements p ON p.physical_unit_id = u.id AND p.removed_at IS NULL
       JOIN hub_purchase_allocations a ON a.id = p.allocation_id JOIN order_items oi ON oi.id = a.order_item_id JOIN orders o ON o.id = a.order_id
      WHERE u.unit_type = 'SUPPLIER_PACKAGE' AND u.state = 'LOCATED' AND o.market_id = $1 AND o.relais_id = $2 GROUP BY 1`, [box.market_id, box.relay_id]);
  return rows.filter((r) => effectiveRail(r.rail) === box.rail).reduce((n, r) => n + (r.n || 0), 0);
}
const lease = (q, { marketId, kind, key, actorId }) => leases.assertLease(q, { marketId, kind, key, actorId, token: null });

// ── Poste Fermeture ──────────────────────────────────────────────────────────────────────────────────────
async function interpretPack(q, ctx, code, refuse) {
  const { station, marketIds, actorId } = ctx; const { pending } = station;
  if (!pending) {
    const box = await boxByCode(q, code, marketIds);
    if (!box) refuse('Scanner une KomBox');
    if (box.outcome_type) refuse('KomBox en anomalie · appeler le responsable');
    if (box.shipment_id) refuse(`Déjà chargée dans ${box.shipment_reference}`);
    if (box.state === 'PACKED') return { signal: 'warn', message: `Déjà fermée · porter au départ`, mode: { done: { code: box.code, place: box.place } } };
    if (!isOpen(box)) refuse('KomBox déjà partie');
    if (box.pieces < 1) refuse('KomBox vide');
    const gone = await cancelledPieces(q, box);
    if (gone.length) refuse(`Commande annulée dans cette KomBox (${gone.join(', ')}) · appeler le responsable pour retirer la pièce`);
    if (!box.rail) refuse('Transports mélangés · appeler le responsable');
    if (!box.full_at && !box.close_approved) {
      const left = await awaited(q, box);
      if (left > 0) refuse(`${left} pièce(s) encore attendue(s) pour ce relais · la garder ouverte, ou autoriser la fermeture dans Entrepôt`);
    }
    await q.query('SELECT 1 FROM hub_physical_units WHERE id = $1 FOR UPDATE', [box.id]);
    const { rows: [other] } = await q.query("SELECT code FROM hub_scan_stations WHERE id <> $1 AND activity = 'PACK' AND pending->>'box_id' = $2 LIMIT 1", [station.id, box.id]);
    if (other) refuse(`KomBox déjà en fermeture au ${other.code}`);
    await lease(q, { marketId: box.market_id, kind: 'packing', key: box.id, actorId });
    const air = box.rail !== 'SEA_STANDARD';
    return { signal: 'good', message: air ? 'KomBox reconnue · la peser' : 'KomBox reconnue', pending: { kind: 'pack', box_id: box.id, step: air ? 'weight' : 'label' } };
  }
  if (code === 'ANNULER') return { signal: 'warn', message: 'Fermeture abandonnée · la KomBox reste ouverte', pending: null, mode: {} };
  const box = await boxById(q, pending.box_id);
  const weight = WEIGHT.exec(code);
  if (weight && !OPAQUE.test(code)) {
    const value = Number(weight[2].replace(',', '.'));
    if (!(value > 0) || value > MAX_KG) refuse(`Poids refusé · entre 0 et ${MAX_KG} kg`);
    return { signal: 'good', message: `${kg(value)} · coller l’étiquette, puis la scanner`, pending: { ...pending, step: 'label', weight_kg: value, weight_source: weight[1] ? 'SAISIE' : 'BALANCE' } };
  }
  if (pending.step === 'weight') refuse('Poids obligatoire en aérien · poser la KomBox sur la balance');
  if (!isLabelOf(code, box)) refuse('Mauvaise étiquette · scanner celle de cette KomBox');
  await lease(q, { marketId: box.market_id, kind: 'packing', key: box.id, actorId });
  await custody.closeBox(q, { boxId: box.id, weightKg: pending.weight_kg ?? null, actorId,
    details: { station: station.code, label_verified_by_scan: true, weight_source: pending.weight_source || null } });
  return { signal: 'good', message: `✓ ${box.code} fermée`, pending: null, mode: { done: { code: box.code, place: box.place, weight: pending.weight_kg ?? null } } };
}

// ── Poste Départ ─────────────────────────────────────────────────────────────────────────────────────────
async function shipmentBoxes(q, shipmentId) {
  return (await q.query(`${BOX_SQL} AND s.id = $1 ORDER BY u.reference`, [shipmentId])).rows.map(shape);
}
/** KomBox fermées et non chargées : ce qui attend au quai. */
async function dock(q, marketIds) {
  return (await q.query(`${BOX_SQL} AND u.state = 'PACKED' AND u.outcome_type IS NULL AND h.physical_unit_id IS NULL AND l.market_id = ANY($1::uuid[]) ORDER BY u.updated_at`, [marketIds])).rows.map(shape);
}
function secret() {
  const value = process.env.QR_SECRET || process.env.JWT_SECRET;
  if (!value) throw new Error('QR_SECRET requis pour les badges');
  return value;
}
const sign = (hex) => crypto.createHmac('sha256', secret()).update(`komerce-badge-transitaire:${hex}`).digest('hex').slice(0, 12).toUpperCase();
function badgeOf(userId) { const hex = String(userId).replace(/-/g, '').toUpperCase(); return `KT1_${hex}${sign(hex)}`; }
async function badgeHolder(q, code) {
  const m = BADGE.exec(code);
  if (!m || !crypto.timingSafeEqual(Buffer.from(m[2]), Buffer.from(sign(m[1])))) return null;
  const { rows: [user] } = await q.query("SELECT id, full_name FROM users WHERE replace(id::text, '-', '') = $1 AND role::text = 'agent_transitaire'", [m[1].toLowerCase()]);
  return user || null;
}
async function openShipment(q, reference, marketIds, lock = false) {
  const { rows: [row] } = await q.query(
    `SELECT s.id, s.reference, s.stage, s.market_id, m.code AS market_code FROM international_shipments s JOIN markets m ON m.id = s.market_id
      WHERE upper(s.reference) = $1 AND s.market_id = ANY($2::uuid[]) ${lock ? 'FOR UPDATE OF s' : ''}`, [String(reference).toUpperCase(), marketIds]);
  return row || null;
}
/** Une KomBox fermée connaît son pays et son transport : la scanner ouvre l'expédition, ou reprend celle qui attend. */
async function shipmentForBox(q, { box, actorId, role }, refuse) {
  if (box.shipment_reference) return { reference: box.shipment_reference, created: false };
  if (box.state !== 'PACKED') refuse(isOpen(box) ? 'KomBox non fermée · la porter au poste Fermeture' : 'KomBox déjà partie');
  if (!box.rail) refuse('Transports mélangés · corriger dans Entrepôt');
  const { rows } = await q.query(
    `SELECT s.id, s.reference FROM international_shipments s WHERE s.market_id = $1 AND s.stage = 'hub_ready' AND s.hub_draft ORDER BY s.created_at FOR UPDATE OF s`, [box.market_id]);
  const same = [];
  for (const row of rows) { const [first] = await shipmentBoxes(q, row.id); if (!first || first.rail === box.rail) same.push(row); }
  if (same.length > 1) refuse(`${same.length} expéditions ouvertes pour ${box.market_code} · scanner la feuille de la bonne`);
  if (same.length) return { reference: same[0].reference, created: false };
  const made = await createShipment(q, { market: { id: box.market_id, code: box.market_code }, actor: { id: actorId, role } });
  return { reference: made.reference, created: true };
}
async function interpretShip(q, ctx, code, refuse) {
  const { station, marketIds, actorId } = ctx; const { pending, mode } = station;
  if (!mode.shipment) {
    const first = await boxByCode(q, code, marketIds);
    if (first) {
      const { reference, created } = await shipmentForBox(q, { ...ctx, box: first }, refuse);
      const start = await openShipment(q, reference, marketIds, true);
      if (!start || start.stage !== 'hub_ready') refuse('Expédition déjà partie');
      await lease(q, { marketId: start.market_id, kind: 'shipping', key: start.reference, actorId });
      const outcome = await interpretShip(q, { ...ctx, station: { ...station, mode: { shipment: start.reference } } }, code, refuse);
      return { ...outcome, mode: { shipment: start.reference }, message: `${created ? 'Expédition ouverte' : 'Expédition reprise'} · ${start.reference} · ${outcome.message}` };
    }
    const shipment = await openShipment(q, code, marketIds, true);
    if (!shipment) refuse('Scanner une KomBox fermée, ou la feuille d’une expédition');
    if (shipment.stage !== 'hub_ready') refuse('Expédition déjà partie');
    await lease(q, { marketId: shipment.market_id, kind: 'shipping', key: shipment.reference, actorId });
    return { signal: 'good', message: 'Expédition ouverte · charger les KomBox', mode: { shipment: shipment.reference } };
  }
  const shipment = await openShipment(q, mode.shipment, marketIds, true);
  if (!shipment || shipment.stage !== 'hub_ready') return { signal: 'warn', message: 'Expédition déjà partie', pending: null, mode: {} };
  const keep = { shipment: shipment.reference };
  const loaded = await shipmentBoxes(q, shipment.id);
  const rail = loaded[0]?.rail || null;

  if (code === 'ANNULER') {
    if (pending) return { signal: 'warn', message: 'Remise annulée · chargement repris', pending: null, mode: keep };
    return { signal: 'warn', message: 'Expédition mise en attente · la scanner pour reprendre', mode: {} };
  }
  if (pending?.kind === 'handover') {
    if (pending.user_id) {
      if (code !== 'PRISE EN CHARGE') refuse('Le transitaire scanne PRISE EN CHARGE pour confirmer');
      return handOver(q, { ...ctx, shipment, loaded, rail, holder: { id: pending.user_id, full_name: pending.name } });
    }
    const holder = await badgeHolder(q, code);
    if (!holder) refuse('Badge transitaire non reconnu');
    return { signal: 'warn', message: 'Badge reconnu · confirmation requise', pending: { ...pending, user_id: holder.id, name: holder.full_name }, mode: keep };
  }
  if (code === 'TERMINE') {
    if (!loaded.length) refuse('Aucune KomBox chargée');
    const waiting = (await dock(q, [shipment.market_id])).filter((b) => b.rail === rail).length;
    if (waiting && !mode.partial) return { signal: 'warn', message: `${waiting} KomBox prête(s) reste(nt) à quai · TERMINE de nouveau pour partir sans elle(s)`, mode: { ...keep, partial: true } };
    return { signal: 'good', message: 'Chargement terminé', pending: { kind: 'handover' }, mode: keep };
  }
  if (code === 'RETIRER') return { signal: 'warn', message: 'Scanner la KomBox à décharger', mode: { ...keep, unload: true } };
  const box = await boxByCode(q, code, marketIds);
  if (!box) refuse('Scanner une KomBox fermée');
  const mine = box.shipment_id && String(box.shipment_id) === String(shipment.id);
  if (mode.unload) {
    if (!mine) refuse('KomBox absente de ce chargement');
    await boxShipment.detachBoxFromShipment({ unitId: box.id, actor: { id: actorId }, database: joined(q) });
    return { signal: 'warn', message: `${box.code} déchargée · la remettre à quai`, mode: keep };
  }
  if (mine) return { signal: 'warn', message: 'Déjà chargée', mode: keep };
  if (box.shipment_id) refuse(`KomBox déjà dans ${box.shipment_reference}`);
  if (String(box.market_id) !== String(shipment.market_id)) refuse(`KomBox pour ${box.market_code} · ne pas charger`);
  if (box.state !== 'PACKED') refuse(isOpen(box) ? 'KomBox non fermée · la porter au poste Fermeture' : 'KomBox déjà partie');
  if (rail && box.rail !== rail) refuse(`KomBox ${RAIL[box.rail] || box.rail} · ce chargement est ${RAIL[rail] || rail}`);
  await boxShipment.attachBoxToShipment({ unitId: box.id, shipmentReference: shipment.reference, actor: { id: actorId }, database: joined(q) });
  return { signal: 'good', message: `✓ ${box.code} chargée`, mode: keep };
}
// Remise : chaque KomBox a été scannée au chargement ; le badge et la confirmation du transitaire closent l'acte. Tout ou rien.
async function handOver(q, { shipment, loaded, rail, holder, station, actorId, role }) {
  const actor = { id: actorId, role }; const market = { id: shipment.market_id, code: shipment.market_code };
  const proof = `${station.code} · badge ${String(holder.id).slice(0, 8)}`;
  for (const box of loaded) {
    if (box.state === 'PACKED') {
      await physical.transitionPhysicalUnit(q, { unitId: box.id, toState: 'DISPATCHED', actorId,
        details: { box_qr_scan: box.qr_value, label_applied_confirmed: true, station: station.code, shipment: shipment.reference } });
    }
    await custodyScans.confirmBoxScan(market, actor, shipment.reference, { event_type: 'HUB_HANDOVER', qr_code: box.qr_value, proof_ref: proof, confirmed: true }, joined(q));
  }
  await journey.transition(market, actor, shipment.reference, { to_stage: 'handed_over', proof_ref: proof, forwarder_name: holder.full_name, transport_mode: MODE[rail],
    notes: `Prise en charge confirmée au poste par ${holder.full_name}` }, joined(q));
  return { signal: 'good', message: `✓ ${loaded.length} KomBox remise(s) à ${holder.full_name}`, pending: null, mode: { departed: { reference: shipment.reference, count: loaded.length, name: holder.full_name } } };
}

/** Un scan de poste Fermeture ou Départ. Les refus canoniques deviennent un refus de scan : aucun effet, instruction conservée. */
async function interpret(q, ctx, code, refuse) {
  try {
    return await (ctx.station.activity === 'PACK' ? interpretPack : interpretShip)(q, ctx, code, refuse);
  } catch (error) {
    if (Number.isInteger(error?.status) && error.status >= 400 && error.status < 500) refuse(error.message);
    throw error;
  }
}

// ── Vue ──────────────────────────────────────────────────────────────────────────────────────────────────
const card = (box, extra) => ({ code: box.code, place: box.place, relay: box.relay_name, pieces: box.pieces, extra });
async function view(q, s) {
  const base = { station: { id: s.id, code: s.code, activity: s.activity }, target: null, awaiting_photo: false, print: null, product: null };
  const { pending, mode } = s;
  if (s.activity === 'PACK') {
    const { rows: [n] } = await q.query(
      `SELECT COUNT(*) FILTER (WHERE u.full_at IS NOT NULL AND u.state <> ALL($1))::int AS full,
              (SELECT COUNT(DISTINCT e.physical_unit_id)::int FROM hub_custody_events e WHERE e.to_state = 'PACKED' AND e.created_at > now() - interval '12 hours' AND e.details->>'station' = $2) AS closed
         FROM hub_physical_units u WHERE u.unit_type = 'MARKET_PARCEL' AND u.outcome_type IS NULL`, [['PACKED', 'DISPATCHED'], s.code]);
    const box = pending ? await boxById(q, pending.box_id) : null;
    const sea = box?.rail === 'SEA_STANDARD';
    return { ...base, context: box ? `${box.code} · ${box.place}` : 'Aucune KomBox en cours', phase: pending ? pending.step : 'box', parcel_open: Boolean(box),
      instruction: !box ? (mode.done ? 'Porter au départ' : 'Scanner une KomBox') : pending.step === 'weight' ? 'Poser sur la balance' : 'Coller puis scanner l’étiquette',
      detail: !box ? (mode.done ? `${mode.done.code} · ${mode.done.place} · puis scanner la suivante` : 'KomBox pleine ou complète')
        : pending.step === 'weight' ? 'Le poids arrive tout seul' : pending.weight_kg ? `${kg(pending.weight_kg)} · l’étiquette sort de l’imprimante` : sea ? 'Maritime : poids facultatif · peser avant si besoin' : '',
      box: box ? card(box, pending.weight_kg ? kg(pending.weight_kg) : sea ? 'Poids facultatif' : 'À peser') : null,
      weigh: Boolean(box), print: pending?.step === 'label' ? { box_id: box.id } : null,
      labels: ['Fermées par ce poste', 'Pleines à fermer', 'Pièces dans la KomBox'], stats: { ok: n.closed, exceptions: n.full, left: box ? box.pieces : 0 } };
  }
  const shipment = mode.shipment ? (await q.query('SELECT s.id, s.reference, s.market_id, m.code AS market_code FROM international_shipments s JOIN markets m ON m.id = s.market_id WHERE s.reference = $1', [mode.shipment])).rows[0] : null;
  const loaded = shipment ? await shipmentBoxes(q, shipment.id) : [];
  const rail = loaded[0]?.rail || null;
  const waiting = shipment ? (await dock(q, [shipment.market_id])).filter((b) => !rail || b.rail === rail) : [];
  const last = loaded.length ? loaded[loaded.length - 1] : null;
  const step = pending?.kind === 'handover' ? (pending.user_id ? 'confirm' : 'badge') : mode.unload ? 'unload' : shipment ? 'load' : 'shipment';
  const text = {
    shipment: mode.departed ? ['Départ remis', `${mode.departed.reference} · ${mode.departed.count} KomBox · ${mode.departed.name}`] : ['Scanner une KomBox', 'La première ouvre l’expédition de son pays'],
    load: ['Scanner une KomBox', waiting.length ? `À charger : ${waiting.slice(0, 4).map((b) => b.short_alias).join(' · ')}${waiting.length > 4 ? ` · +${waiting.length - 4}` : ''}` : loaded.length ? 'Plus rien à quai · scanner TERMINE' : 'Aucune KomBox prête à quai'],
    unload: ['Scanner la KomBox à décharger', 'ANNULER pour continuer le chargement'],
    badge: ['Badge du transitaire', `${loaded.length} KomBox chargée(s) · le transitaire présente son badge`],
    confirm: ['Prise en charge', `${pending?.name} confirme ${loaded.length} KomBox · il scanne PRISE EN CHARGE`],
  }[step];
  return { ...base, phase: step, parcel_open: Boolean(shipment), context: shipment ? [shipment.reference, shipment.market_code, RAIL[rail]].filter(Boolean).join(' · ') : 'Aucune expédition ouverte',
    instruction: text[0], detail: text[1], box: step === 'load' && last ? null : null,
    labels: ['Chargées', 'Restent à quai', 'Pièces chargées'], stats: { ok: loaded.length, exceptions: waiting.length, left: loaded.reduce((n, b) => n + b.pieces, 0) } };
}

// ── Responsable ──────────────────────────────────────────────────────────────────────────────────────────
async function openShipments(q, marketIds) {
  const { rows } = await q.query(
    `SELECT s.id, s.reference, m.code AS market, s.created_at, COUNT(h.physical_unit_id)::int AS boxes FROM international_shipments s JOIN markets m ON m.id = s.market_id
       LEFT JOIN international_shipment_hub_units h ON h.shipment_id = s.id WHERE s.stage = 'hub_ready' AND s.hub_draft AND s.market_id = ANY($1::uuid[])
      GROUP BY s.id, m.code ORDER BY s.created_at DESC LIMIT 30`, [marketIds]);
  return rows;
}
async function createShipment(q, { market, actor }) { return journey.open(market, actor, { hub_unit_ids: [] }, joined(q)); }
async function forwarders(q) {
  return (await q.query("SELECT id, full_name FROM users WHERE role::text = 'agent_transitaire' ORDER BY full_name LIMIT 60")).rows.map((u) => ({ name: u.full_name, badge: badgeOf(u.id) }));
}
/** Fermeture anticipée : un agent l'autorise dans Entrepôt, avec son motif ; l'agent ferme ensuite normalement. */
async function approveClose(q, { boxId, reason, marketIds, actorId }) {
  const box = await boxById(q, boxId);
  if (!box || !marketIds.map(String).includes(String(box.market_id)) || !isOpen(box) || box.pieces < 1) return null;
  await physical.insertCustodyEvent(q, { physicalUnitId: box.id, eventType: 'STATE_TRANSITION', fromState: box.state, toState: box.state, actorId, details: { close_approved: true, reason } });
  return box;
}

module.exports = { interpret, view, dock, openShipments, createShipment, forwarders, approveClose, boxById, badgeOf, WEIGHT, RAIL };
