/**
 * @komerce-arch
 * @role          relay-shipment-receipt-owner
 * @domain        logistics
 * @layer         service
 * @criticality   high
 * @inputs        authenticated_relay_actor, server_resolved_market, shipment_reference, per_item_received_quantities
 * @outputs       shipment_content_tree, immutable_relay_receipts, traceable_incidents
 * @depends       db, services/incident-write-service.js, services/order-reference-v2.js
 * @used-by       routes/admin-operations-workspace.js
 * @db-read       order_reference_unit_labels, international_shipments, international_shipment_hub_units, international_shipment_relay_receipts, hub_physical_units, hub_physical_unit_placements, hub_box_effective_placements, hub_purchase_allocations, order_items, orders, products, relais, parcel_items, parcels, order_delivery_waves, hub_scan_labels, hub_scan_label_box_scans, users
 * @db-write      international_shipment_relay_receipts, international_shipments, international_shipment_events, incidents
 * @db-write-via:order-reference-v2 order_reference_unit_receipts
 * @db-txn        withTransaction
 * @doctrine      relay_reception_attested_by_relay, no_status_deduced_from_hub_or_admin, market_scope_server_owned
 * @impact-areas  logistics, relay
 * @version       2026-11
 *
 * Contenu réellement expédié (Expédition → KOM-BOX → commandes → articles → quantités) et réception relais.
 * Attendu = ce qui est placé (actif) dans les KOM-BOX rattachées à l'expédition. Le reçu n'existe que par attestation
 * du relais (une ligne immuable par expédition et article) ; un écart ouvre un incident. L'étape relay_received découle
 * des attestations de tous les articles attendus : ni Hub ni admin ne la posent.
 */
'use strict';
const db = require('../db');
const referenceV2 = require('./order-reference-v2');
const receiptTaskLeases = require('./hub-task-leases');
const { createScanIncident } = require('./incident-write-service');
const { projectRelayReceiptToClientParcels, makeAttestedQuantitiesAvailable } = require('./relay-parcel-item-reconciliation');

class RelayReceiptError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const fail = (status, code, message) => { throw new RelayReceiptError(status, code, message); };

const RELAY_VISIBLE_STAGES = ['arrived', 'customs_released', 'local_delivery', 'relay_received'];

/** Lignes attendues par KOM-BOX et article pour une expédition (lecture). */
async function loadExpected(q, shipmentId, relaisId = null) {
  const { rows } = await q.query(`
    SELECT u.id AS unit_id, u.reference AS unit_ref, u.state AS unit_state,
           a.order_id, o.reference AS order_ref, o.relais_id, a.order_item_id,
           COALESCE(p.name, 'Article') AS product_name, oi.quantity AS ordered,
           SUM(pl.quantity)::int AS in_box
      FROM international_shipment_hub_units h
      JOIN hub_physical_units u ON u.id = h.physical_unit_id AND u.unit_type = 'MARKET_PARCEL'
      JOIN hub_box_effective_placements pl ON pl.box_unit_id = u.id
      JOIN hub_purchase_allocations a ON a.id = pl.allocation_id
      JOIN order_items oi ON oi.id = a.order_item_id
      JOIN orders o ON o.id = a.order_id
      LEFT JOIN products p ON p.id = oi.product_id
     WHERE h.shipment_id = $1 AND ($2::uuid IS NULL OR o.relais_id = $2::uuid)
     GROUP BY u.id, u.reference, u.state, a.order_id, o.reference, o.relais_id, a.order_item_id, p.name, oi.quantity
     ORDER BY u.reference, o.reference, p.name`, [shipmentId, relaisId]);
  return rows;
}

/** Arbre lisible : expéditions → KOM-BOX → commandes → articles, avec attendu / manquant / reçu / remis par article. */
async function listRelayShipments({ market, relaisId = null }, q = db) {
  if (!market || !market.id) fail(400, 'RELAY_MARKET_REQUIRED', 'Marché serveur requis');
  const { rows: shipments } = await q.query(
    `SELECT id, reference, stage, forwarder_name, transport_mode, arrived_at
       FROM international_shipments WHERE market_id = $1 AND stage = ANY($2::text[]) ORDER BY updated_at DESC LIMIT 50`,
    [market.id, RELAY_VISIBLE_STAGES]);
  const out = [];
  for (const s of shipments) {
    const expected = await loadExpected(q, s.id, relaisId);
    // V35 : plus de jointure sur le sac client ; le contenu attendu vient du placement article -> KOMBOX.
    const bagsByBox = new Map();
    if (relaisId && !expected.length) continue;
    const itemIds = [...new Set(expected.map((e) => e.order_item_id))];
    const { rows: receipts } = itemIds.length ? await q.query(
      `SELECT order_item_id, box_unit_id, expected_qty, received_qty, proof_ref, received_at, incident_id
         FROM international_shipment_relay_receipts WHERE shipment_id = $1 AND order_item_id = ANY($2::uuid[])`,
      [s.id, itemIds]) : { rows: [] };
    const { rows: handed } = itemIds.length ? await q.query(
      `SELECT pi.order_item_id, COALESCE(SUM(pi.qty_collected), 0)::int AS handed
         FROM parcel_items pi JOIN parcels pa ON pa.id = pi.parcel_id
        WHERE pi.order_item_id = ANY($1::uuid[]) AND pa.cancelled_at IS NULL GROUP BY pi.order_item_id`, [itemIds]) : { rows: [] };
    // Une attestation par (article, KOMBOX) ; une attestation d'article historique (box NULL) couvre toutes les KOMBOX.
    const receiptBy = new Map(receipts.map((r) => [`${r.box_unit_id || '*'}|${r.order_item_id}`, r]));
    const handedBy = new Map(handed.map((r) => [r.order_item_id, Number(r.handed)]));
    const shippedBy = new Map();
    expected.forEach((e) => shippedBy.set(e.order_item_id, (shippedBy.get(e.order_item_id) || 0) + Number(e.in_box)));

    const boxes = new Map();
    for (const e of expected) {
      if (!boxes.has(e.unit_id)) boxes.set(e.unit_id, { unit_id: e.unit_id, reference: e.unit_ref, state: e.unit_state,
        bags: bagsByBox.get(e.unit_id) || [], orders: new Map() });
      const box = boxes.get(e.unit_id);
      if (!box.orders.has(e.order_id)) box.orders.set(e.order_id, { order_id: e.order_id, reference: e.order_ref, items: [] });
      const receipt = receiptBy.get(`${e.unit_id}|${e.order_item_id}`) || receiptBy.get(`*|${e.order_item_id}`);
      const shipped = shippedBy.get(e.order_item_id);
      box.orders.get(e.order_id).items.push({
        order_item_id: e.order_item_id, product: e.product_name, ordered: Number(e.ordered),
        expected: Number(e.in_box), shipped,
        missing: Math.max(0, Number(e.ordered) - shipped),            // reliquat : commandé non expédié dans ce dossier
        received: receipt ? Number(receipt.received_qty) : null,       // null = non encore attesté par le relais
        received_gap: receipt ? Number(receipt.expected_qty) - Number(receipt.received_qty) : null,
        incident_id: receipt ? receipt.incident_id : null,
        handed: handedBy.get(e.order_item_id) || 0,
      });
    }
    out.push({
      reference: s.reference, stage: s.stage, forwarder_name: s.forwarder_name, transport_mode: s.transport_mode,
      receivable: s.stage === 'local_delivery',
      boxes: [...boxes.values()].map((b) => ({ ...b, orders: [...b.orders.values()] })),
    });
  }
  return { market: { id: market.id, code: market.code }, shipments: out };
}

/**
 * V35 R2 : le scan d'une KOMBOX au relais est une LECTURE. Contenu attendu (placements article -> box) et repère
 * de regroupement (moteur de vagues) sont affichés AVANT le scan article ; aucune écriture, aucun nouveau schéma.
 * L'attestation reste par article (receiveShipment) ; la disponibilité se calcule par unité attestée.
 */
async function readBoxExpectation({ marketId, relaisId, label }, q = db) {
  if (!marketId || !relaisId || !label || label.target_type !== 'COMBOX' || !label.physical_unit_id) {
    fail(404, 'RELAY_BOX_NOT_FOUND', 'KOMBOX introuvable pour ce relais');
  }
  const { rows: [h] } = await q.query(
    `SELECT h.shipment_id, s.reference AS shipment_reference, s.stage
       FROM international_shipment_hub_units h JOIN international_shipments s ON s.id = h.shipment_id
      WHERE h.physical_unit_id = $1 AND s.market_id = $2 ORDER BY h.attached_at DESC LIMIT 1`,
    [label.physical_unit_id, marketId]);
  if (!h) fail(404, 'RELAY_BOX_NOT_IN_SHIPMENT', 'Cette KOMBOX n’est dans aucune expédition');
  const expected = (await loadExpected(q, h.shipment_id, relaisId)).filter((e) => e.unit_id === label.physical_unit_id);
  const itemIds = [...new Set(expected.map((e) => e.order_item_id))];
  const { rows: receipts } = itemIds.length ? await q.query(
    `SELECT order_item_id, received_qty FROM international_shipment_relay_receipts
      WHERE shipment_id = $1 AND order_item_id = ANY($2::uuid[]) AND (box_unit_id IS NULL OR box_unit_id = $3::uuid)`, [h.shipment_id, itemIds, label.physical_unit_id]) : { rows: [] };
  const receiptBy = new Map(receipts.map((r) => [r.order_item_id, Number(r.received_qty)]));
  const orderIds = [...new Set(expected.map((e) => e.order_id))];
  const { rows: waves } = orderIds.length ? await q.query(
    `SELECT o.id AS order_id, w.client_code FROM orders o
       LEFT JOIN order_delivery_waves w ON w.id = o.delivery_wave_id WHERE o.id = ANY($1::uuid[])`, [orderIds]) : { rows: [] };
  const codeBy = new Map(waves.map((w) => [w.order_id, referenceV2.waveDisplayCode(w.client_code)]));
  const unitByItem = new Map();
  const v2Expected = expected.filter(e => referenceV2.isOrderReference(e.order_ref));
  if (v2Expected.length) {
    // Only physical labels actually associated with this box, never all
    // commercial units of the line (which may be split across other boxes).
    const { rows: labels } = await q.query(
      `SELECT b.order_id,b.order_item_id,b.ordinal,o.reference AS order_ref
         FROM hub_scan_label_box_scans s
         JOIN hub_scan_labels l ON l.id=s.label_id AND l.allocation_id=s.allocation_id
         JOIN order_reference_unit_labels b ON b.label_id=l.id
         JOIN orders o ON o.id=b.order_id
        WHERE s.box_unit_id=$1 AND s.removed_at IS NULL
          AND l.market_id=$2 AND l.relais_id=$3 AND o.market_id=$2 AND o.relais_id=$3
          AND b.order_item_id=ANY($4::uuid[])
        ORDER BY b.ordinal`,
      [label.physical_unit_id,marketId,relaisId,v2Expected.map(e=>e.order_item_id)]);
    for (const unit of labels) {
      if (!unitByItem.has(unit.order_item_id)) unitByItem.set(unit.order_item_id, []);
      unitByItem.get(unit.order_item_id).push(referenceV2.projectUnit(unit.order_ref,unit.ordinal));
    }
  }
  return {
    shipment_reference: h.shipment_reference, stage: h.stage, box_reference: expected[0] ? expected[0].unit_ref : null,
    items: expected.map((e) => ({
      order_item_id: e.order_item_id, product: e.product_name, expected_in_box: Number(e.in_box),
      repere: codeBy.get(e.order_id) || null, // repère du moteur ; jamais le jeton interne
      ...(referenceV2.isOrderReference(e.order_ref) ? {
        order_reference: e.order_ref,
        order_short_reference: referenceV2.parseReference(e.order_ref).shortReference,
        article_references: unitByItem.get(e.order_item_id) || [],
        article_references_complete: (unitByItem.get(e.order_item_id) || []).length === Number(e.in_box),
      } : {}),
      attested: receiptBy.has(e.order_item_id),
      received: receiptBy.has(e.order_item_id) ? receiptBy.get(e.order_item_id) : null,
    })),
  };
}

// The label has already been resolved under the authenticated relay and market.
// Return only the active box association for the counter; no label data is added.
async function readArticleBoxAssociation({marketId,relaisId,label},q=db) {
  if(!marketId||!relaisId||label?.target_type!=='ARTICLE'||!label.label_id||!label.allocation_id)
    return null;
  const {rows}=await q.query(
    `SELECT bs.box_unit_id
       FROM hub_scan_label_box_scans bs
       JOIN hub_purchase_allocations a ON a.id=bs.allocation_id
       JOIN orders o ON o.id=a.order_id
       JOIN hub_physical_units b ON b.id=bs.box_unit_id
      WHERE bs.label_id=$1 AND bs.allocation_id=$2 AND bs.removed_at IS NULL
        AND a.market_id=$3 AND o.market_id=$3 AND b.market_id=$3
        AND o.relais_id=$4 AND b.unit_type='MARKET_PARCEL'`,
    [label.label_id,label.allocation_id,marketId,relaisId]);
  return rows.length===1?rows[0].box_unit_id:null;
}

function parseLines(body) {
  const raw = body && body.lines;
  if (!Array.isArray(raw) || !raw.length) fail(400, 'RELAY_RECEIPT_LINES_REQUIRED', 'lines[] obligatoire (une entrée par article reçu)');
  const seen = new Set();
  return raw.map((l) => {
    const itemId = l && l.order_item_id;
    const qty = l && l.received_qty;
    if (typeof itemId !== 'string' || !/^[0-9a-f-]{36}$/i.test(itemId)) fail(400, 'RELAY_RECEIPT_INVALID', 'order_item_id invalide');
    if (!Number.isSafeInteger(qty) || qty < 0) fail(400, 'RELAY_RECEIPT_INVALID', 'received_qty doit être un entier >= 0');
    if (seen.has(itemId)) fail(400, 'RELAY_RECEIPT_INVALID', 'article dupliqué');
    seen.add(itemId);
    return { itemId, qty };
  });
}

/**
 * V35 : réception par scan des étiquettes ARTICLE de la KOMBOX. Les quantités par article d'expédition sont DÉRIVÉES des étiquettes
 * scannées dans la même transaction (une étiquette = une unité). Refus : étiquette inconnue, d'un autre relais, absente des KOMBOX de
 * cette expédition, ou scannée deux fois (code ou alias). Aucun nouvel écrivain : les lignes alimentent l'attestation existante.
 */
async function deriveLinesFromScannedLabels(client, shipmentId, relaisId, codes) {
  const normalized = codes.map((c) => String(c || '').trim().toUpperCase());
  if (normalized.some((c) => !c || c.length > 128)) fail(400, 'RELAY_RECEIPT_LABEL_INVALID', 'Code étiquette illisible');
  const { rows } = await client.query(
    `SELECT l.id AS label_id, l.qr_value, l.short_alias, l.relais_id, a.order_item_id, bs.box_unit_id,
            EXISTS (SELECT 1 FROM international_shipment_hub_units h WHERE h.shipment_id = $2 AND h.physical_unit_id = bs.box_unit_id) AS in_shipment
       FROM hub_scan_labels l
       JOIN hub_purchase_allocations a ON a.id = l.allocation_id
       LEFT JOIN hub_scan_label_box_scans bs ON bs.label_id = l.id AND bs.removed_at IS NULL
      WHERE l.target_type = 'ARTICLE' AND (l.qr_value = ANY($1::text[]) OR l.short_alias = ANY($1::text[]))`,
    [normalized, shipmentId]);
  const byCode = new Map();
  rows.forEach((r) => { byCode.set(r.qr_value, r); byCode.set(r.short_alias, r); });
  const seenLabels = new Set();
  const labelsByItem = new Map();
  const perItem = new Map(); // clé `${box}|${article}` : une attestation par (article, KOMBOX)
  for (const code of normalized) {
    const label = byCode.get(code);
    if (!label) fail(404, 'RELAY_RECEIPT_LABEL_UNKNOWN', 'Étiquette inconnue');
    if (String(label.relais_id) !== String(relaisId)) fail(409, 'RELAY_RECEIPT_LABEL_OTHER_RELAY', 'Étiquette destinée à un autre relais');
    if (!label.box_unit_id || !label.in_shipment) fail(409, 'RELAY_RECEIPT_LABEL_NOT_IN_BOX', 'Étiquette absente des KOMBOX de cette expédition');
    if (seenLabels.has(label.label_id)) fail(409, 'RELAY_RECEIPT_LABEL_DUPLICATE', 'Étiquette déjà scannée');
    seenLabels.add(label.label_id);
    const key = `${label.box_unit_id}|${label.order_item_id}`;
    perItem.set(key, (perItem.get(key) || 0) + 1);
    if (!labelsByItem.has(key)) labelsByItem.set(key, []);
    labelsByItem.get(key).push(label.label_id);
  }
  return { perItem, labelsByItem, boxIds: new Set(normalized.map((c) => byCode.get(c).box_unit_id)) };
}

// The immutable key is the shipment UUID + the server-bound relay UUID, never the entire market or a free-form client relay.
async function receiptTaskScope(q,{market,actor,reference},lock=false){
  if(!market?.id||!actor?.id||actor.role!=='agent_relais'||!actor.relais_id)fail(403,'RELAY_RECEIPT_ROLE_FORBIDDEN','Agent relais requis');
  const {rows:[s]}=await q.query('SELECT id,reference,stage FROM international_shipments WHERE market_id=$1 AND reference=$2'+(lock?' FOR UPDATE':''),[market.id,String(reference||'')]);
  if(!s)fail(404,'RELAY_SHIPMENT_NOT_FOUND','Expédition introuvable sur ce marché');
  const {rows}=await q.query("SELECT u.id FROM users u JOIN relais r ON r.id=u.relais_id WHERE u.id=$1 AND u.role='agent_relais' AND r.id=$2 AND r.market_id=$3",[actor.id,actor.relais_id,market.id]);
  if(rows.length!==1)fail(403,'HUB_TASK_RELAY_FORBIDDEN','Relais hors du périmètre de cet agent.');
  if(!(await loadExpected(q,s.id,actor.relais_id)).length)fail(404,'HUB_TASK_NOT_FOUND','Aucun article destiné à ce relais.');
  return {stage:s.stage,marketId:market.id,key:s.id+':'+actor.relais_id,actorId:actor.id};
}
async function readReceiptTask(input,database=db){
  const scope=await receiptTaskScope(database,input);
  return {lease:await receiptTaskLeases.listRelayReceipt(database,{...scope,token:input.token})};
}
async function changeReceiptTask(input,database=db){
  if(!['claim','renew','release'].includes(input.operation))fail(400,'HUB_TASK_INVALID','Commande de réservation invalide.');
  return database.withTransaction(async client=>{
    const scope=await receiptTaskScope(client,input,true);
    if(input.operation!=='release'&&scope.stage!=='local_delivery')fail(409,'RELAY_SHIPMENT_NOT_AT_RELAY','Expédition non réceptionnable.');
    return receiptTaskLeases.change(client,{...scope,kind:'relay_receipt',token:input.token,operation:input.operation});
  });
}

/** Attestation de réception par le relais (agent_relais rattaché à un relais) pour une expédition arrivée en local. */
async function receiveShipment({ market, actor, reference, body = {} }, database = db) {
  if (!market || !market.id) fail(400, 'RELAY_MARKET_REQUIRED', 'Marché serveur requis');
  if (!actor || !actor.id || actor.role !== 'agent_relais' || !actor.relais_id) {
    fail(403, 'RELAY_RECEIPT_ROLE_FORBIDDEN', 'Seul un agent relais rattaché à un relais atteste une réception');
  }
  const proof = typeof body.proof_ref === 'string' ? body.proof_ref.trim() : '';
  if (!proof || proof.length > 240) fail(400, 'RELAY_RECEIPT_PROOF_REQUIRED', 'proof_ref obligatoire (bordereau, photo, référence)');
  const scanned = Array.isArray(body.scanned_labels) ? body.scanned_labels : null;
  const declareUnreceived = body.declare_unreceived === true;
  const boxReference = typeof body.box_reference === 'string' ? body.box_reference.trim() : '';
  const closeWithGap = body.close_with_gap === true;
  const wholeShipment = body.confirm_whole_shipment === true;
  if (scanned && (body.lines !== undefined || scanned.length > 500 || (!scanned.length && !declareUnreceived) || (scanned.length && (declareUnreceived || boxReference || wholeShipment)))) {
    fail(400, 'RELAY_RECEIPT_INVALID', 'scanned_labels : 1 à 500 codes, ou declare_unreceived sans code (avec box_reference ou confirm_whole_shipment), sans lines[]');
  }
  if (scanned && !scanned.length && !boxReference && !wholeShipment) {
    fail(400, 'RELAY_RECEIPT_SCOPE_REQUIRED', 'Non-reçu : indiquer la KOMBOX (box_reference) ou confirmer explicitement toute l’expédition');
  }
  const parsedLines = scanned ? null : parseLines(body);

  let newlyAvailable = [];
  const outcome = await database.withTransaction(async (client) => {
    const { rows: [s] } = await client.query(
      'SELECT id, reference, stage FROM international_shipments WHERE market_id = $1 AND reference = $2 FOR UPDATE',
      [market.id, String(reference || '')]);
    if (!s) fail(404, 'RELAY_SHIPMENT_NOT_FOUND', 'Expédition introuvable sur ce marché');
    if (s.stage !== 'local_delivery') fail(409, 'RELAY_SHIPMENT_NOT_AT_RELAY', `Expédition à l'étape "${s.stage}" : la réception relais s'atteste au transport local`);

    const mine = await loadExpected(client, s.id, actor.relais_id);
    await receiptTaskLeases.assertLease(client,{marketId:market.id,kind:'relay_receipt',key:s.id+':'+actor.relais_id,actorId:actor.id,token:actor.taskSession});
    // Attestation additive par (article, KOMBOX). Mode scan : la portée est UNIQUEMENT le contenu des KOMBOX scannées (ou désignées) ;
    // les autres KOMBOX gardent leur état. Un écart se déclare explicitement (close_with_gap / declare_unreceived), jamais implicitement.
    // Mode lines[] (historique) : une attestation d'article (box NULL) pour toutes les KOMBOX de l'expédition.
    let lines;
    if (scanned) {
      let boxIds;
      let counted = new Map();
      let labelIds = new Map();
      if (scanned.length) {
        const derived = await deriveLinesFromScannedLabels(client, s.id, actor.relais_id, scanned);
        counted = derived.perItem;
        labelIds = derived.labelsByItem;
        boxIds = derived.boxIds;
      } else if (boxReference) {
        boxIds = new Set(mine.filter((e) => e.unit_ref === boxReference).map((e) => e.unit_id));
        if (!boxIds.size) fail(404, 'RELAY_RECEIPT_BOX_NOT_IN_SHIPMENT', 'KOMBOX absente de cette expédition pour ce relais');
      } else {
        boxIds = new Set(mine.map((e) => e.unit_id));
      }
      const scope = mine.filter((e) => boxIds.has(e.unit_id));
      const scopeKeys = new Set(scope.map((e) => `${e.unit_id}|${e.order_item_id}`));
      for (const key of counted.keys()) if (!scopeKeys.has(key)) fail(409, 'RELAY_RECEIPT_ITEM_NOT_EXPECTED', 'Article non attendu par ce relais dans cette KOMBOX');
      lines = scope.map((e) => ({ itemId: e.order_item_id, boxId: e.unit_id, expected: Number(e.in_box), info: e, qty: counted.get(`${e.unit_id}|${e.order_item_id}`) || 0, labelIds: labelIds.get(`${e.unit_id}|${e.order_item_id}`) || [] }));
      if (scanned.length && !closeWithGap && lines.some((l) => l.qty < l.expected)) {
        fail(409, 'RELAY_RECEIPT_BOX_INCOMPLETE', 'Scan incomplet : scanner tous les articles de la KOMBOX ou clôturer explicitement avec écart');
      }
    } else {
      const expectedByItem = new Map();
      mine.forEach((e) => expectedByItem.set(e.order_item_id, (expectedByItem.get(e.order_item_id) || 0) + Number(e.in_box)));
      lines = parsedLines.map((l) => {
        if (!expectedByItem.has(l.itemId)) fail(409, 'RELAY_RECEIPT_ITEM_NOT_EXPECTED', 'Article non attendu par ce relais dans cette expédition');
        return { itemId: l.itemId, boxId: null, expected: expectedByItem.get(l.itemId), info: mine.find((e) => e.order_item_id === l.itemId), qty: l.qty };
      });
    }
    // A partial manual quantity cannot identify which V2 physical labels arrived.
    for (const l of lines) {
      if (referenceV2.isOrderReference(l.info.order_ref) && !scanned && l.qty>0 && l.qty<l.expected) {
        fail(409, 'RELAY_RECEIPT_V2_EXACT_UNITS_REQUIRED', 'Réception partielle V2 : saisir les alias ou scanner les étiquettes des unités réellement reçues.');
      }
    }
    const results = [];
    for (const l of lines) {
      const { expected, info } = l;
      // Un relais ne peut pas attester plus que ce qui a été expédié vers lui (dans cette KOMBOX) : refus avant toute écriture.
      if (l.qty > expected) fail(409, 'RELAY_RECEIPT_EXCEEDS_SHIPPED', `Quantité reçue (${l.qty}) supérieure à la quantité expédiée (${expected})`);
      let incidentId = null;
      if (l.qty !== expected) {
        const missing = l.qty < expected;
        const inc = await createScanIncident(client, {
          order_id: info.order_id, order_item_id: l.itemId,
          incident_type: missing ? 'missing_item' : 'quantity_mismatch', severity: missing && l.qty === 0 ? 'high' : 'medium',
          title: `Écart de réception relais · ${info.order_ref} · ${info.product_name}`,
          description: `Expédition ${s.reference}${l.boxId ? ` · KOMBOX ${info.unit_ref}` : ''} : attendu ${expected}, reçu ${l.qty}.`,
          details: { shipment_reference: s.reference, box_reference: l.boxId ? info.unit_ref : null, expected, received: l.qty, relais_id: actor.relais_id, proof_ref: proof },
          client_impact: missing ? 'partial_delivery' : 'delayed', detected_by: actor.id, detected_source: 'relay_agent',
        });
        incidentId = inc.id;
      }
      let receipt;
      try {
        const inserted = await client.query(`
          INSERT INTO international_shipment_relay_receipts (shipment_id, order_item_id, box_unit_id, relais_id, expected_qty, received_qty, received_by, proof_ref, incident_id)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [s.id, l.itemId, l.boxId, actor.relais_id, expected, l.qty, actor.id, proof, incidentId]);
        receipt = inserted.rows[0];
      } catch (error) {
        if (error && (error.code === '23505' || error.code === '23514')) fail(409, 'RELAY_RECEIPT_ALREADY_ATTESTED', 'Réception déjà attestée pour cet article dans cette KOMBOX');
        throw error;
      }
      const isV2 = referenceV2.isOrderReference(info.order_ref);
      let articleReferences;
      if (isV2 && l.qty>0) {
        articleReferences = await referenceV2.bindImportReceiptUnits(client, {
          orderId:info.order_id,orderItemId:l.itemId,parentReference:info.order_ref,
          receiptId:receipt?.id,quantity:l.qty,labelIds:scanned ? l.labelIds : null,
        });
      }
      const projection = await projectRelayReceiptToClientParcels(client, l.itemId);
      results.push({ order_item_id: l.itemId, box_unit_id: l.boxId, expected, received: l.qty, incident_id: incidentId, ...projection, ...(isV2 ? {article_references:articleReferences || []} : {}) });
    }

    // L'attestation devient effective : colis puis commande disponibles pour les quantités attestées.
    newlyAvailable = await makeAttestedQuantitiesAvailable(client, [...new Set(lines.map((l) => l.itemId))], actor, proof);

    // L'étape relay_received découle des attestations : chaque (article, KOMBOX) attendu (tous relais) est couvert par une attestation
    // de sa KOMBOX ou une attestation d'article historique (box NULL).
    const all = await loadExpected(client, s.id, null);
    const { rows: attestedRows } = await client.query(
      'SELECT order_item_id, box_unit_id FROM international_shipment_relay_receipts WHERE shipment_id = $1', [s.id]);
    const covered = new Set(attestedRows.map((r) => `${r.box_unit_id || '*'}|${r.order_item_id}`));
    const n = attestedRows.length;
    const complete = all.length > 0 && all.every((e) => covered.has(`${e.unit_id}|${e.order_item_id}`) || covered.has(`*|${e.order_item_id}`));
    if (complete) {
      await client.query("UPDATE international_shipments SET stage = 'relay_received', updated_at = now() WHERE id = $1", [s.id]);
      await client.query(
        `INSERT INTO international_shipment_events (shipment_id, event_type, from_stage, to_stage, proof_ref, actor_id, payload)
         VALUES ($1,'stage_changed','local_delivery','relay_received',$2,$3,$4::jsonb)`,
        [s.id, proof, String(actor.id), JSON.stringify({ physical_step: 'relay_received', attested_by: 'relay', receipts: n })]);
    }
    return { reference: s.reference, receipts: results, stage: complete ? 'relay_received' : s.stage, complete };
  });
  if (newlyAvailable.length) {
    const clientNotifications = require('./client-notification-service');
    for (const orderId of newlyAvailable) {
      try {
        const { rows: [o] } = await database.query(
          'SELECT o.user_id, o.reference, r.name AS relais_name FROM orders o LEFT JOIN relais r ON r.id = o.relais_id WHERE o.id = $1', [orderId]);
        if (o) await clientNotifications.emitPickupReady({ dbClient: database, userId: o.user_id, orderId, orderReference: o.reference, relaisName: o.relais_name });
      } catch (err) {
        require('../utils/logger').child({ module: 'relay-shipment-receipt' }).warn({ err, order_id: orderId }, 'Pickup notification projection failed; reconciliation will retry');
      }
    }
  }
  return outcome;
}

module.exports = { readReceiptTask, changeReceiptTask, listRelayShipments, receiveShipment, readBoxExpectation, readArticleBoxAssociation, projectRelayReceiptToClientParcels, RelayReceiptError, RELAY_VISIBLE_STAGES };
