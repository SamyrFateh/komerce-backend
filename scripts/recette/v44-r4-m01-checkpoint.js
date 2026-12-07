/** @komerce-arch-lite
 * @role v44-r4-m01-checkpoint
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Qualify the exact R1 M01 checkpoint and attest Hub handover and maritime continuation through V44.
 * @db-read orders, order_items, markets, purchase_orders, purchase_lines, hub_purchase_allocations, hub_box_effective_placements, hub_physical_units, international_shipments, international_shipment_hub_units, parcels, parcel_items, parcel_events, international_shipment_events, hub_box_custody_scans, international_shipment_relay_receipts, hub_scan_labels, cash_collections, cash_confirmation_controls, e2e_test_accounts, scans, pickup_client_sessions, pickup_client_session_items
 * @db-write none
 * @impact-areas logistics, staging-only
 */
'use strict';

const { isDeepStrictEqual } = require('node:util');
const { readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { confirmTarget } = require('./target-guard');
const { attestHealthVersion } = require('./canonical/health-read-only-retry');
const { resolveOrderItemTransportRail } = require('../../services/transport-pricing');
const { goldenQuantity } = require('./v44-r1-browser-controls');

const BASE = 'https://komerce-backend-production.up.railway.app';
const REFERENCE = 'KZSJS56';
const ORDER = '7051eb1c-1949-497e-85df-ad5e00b5dbc4';
const PO = '030d87e1-ff8d-499d-9242-1def598a659c';
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const SHA = /^[a-f0-9]{40}$/i;
const REF = /^[A-Za-z0-9_-]{1,96}$/;

function requireProof(condition, message) {
  if (!condition) throw new Error(message);
}

// Playwright returns null for a same-document fragment navigation after login.
// Reload only that document to obtain the real HTTP generation attestation.
async function navigateNative(page,href,code){
 const target=new URL(href);
 requireProof(target.origin===BASE&&target.pathname==='/admin',code);
 let response=await page.goto(target.href,{waitUntil:'domcontentloaded'});
 requireProof(page.url()===target.href,code+'_URL_DRIFT');
 if(response===null)response=await page.reload({waitUntil:'domcontentloaded'});
 requireProof(page.url()===target.href,code+'_URL_DRIFT');
 requireProof(response?.status()===200&&response.headers()['x-admin-generation']==='v44-r0',code);
 return response;
}
// Reconcile the exact marked order without issuing a credential or modifying stock.
async function reconcilePickup(db,c){
 const rows=(await db.query(
  "SELECT o.status::text AS order_status,p.status::text AS parcel_status,pi.qty_shipped,pi.qty_received,pi.qty_collected,"+
  "(SELECT count(*)::int FROM scans sc WHERE sc.order_id=o.id AND sc.step='collected') AS collected_scans,"+
  "(SELECT count(*)::int FROM pickup_client_session_items i WHERE i.order_id=o.id) AS session_items,"+
  "(SELECT count(*)::int FROM pickup_client_session_items i JOIN pickup_client_sessions ps ON ps.id=i.session_id WHERE i.order_id=o.id AND ps.status='CONSUMED') AS consumed_items,"+
  "(SELECT count(*)::int FROM pickup_client_sessions ps WHERE ps.user_id=o.user_id AND ps.relais_id=o.relais_id AND ps.status='ISSUED') AS issued_sessions,"+
  "(SELECT count(*)::int FROM pickup_client_sessions ps WHERE ps.user_id=o.user_id AND ps.relais_id=o.relais_id AND ps.status='OPEN') AS open_sessions "+
  "FROM orders o JOIN markets m ON m.id=o.market_id JOIN e2e_test_accounts t ON t.user_id=o.user_id "+
  "JOIN parcels p ON p.order_id=o.id AND p.id=$2 JOIN parcel_items pi ON pi.parcel_id=p.id "+
  "JOIN hub_purchase_allocations a ON a.id=$3 AND a.order_id=o.id AND a.order_item_id=pi.order_item_id "+
  "JOIN international_shipments sh ON sh.id=$4 AND sh.market_id=m.id AND sh.stage='relay_received' "+
  "WHERE o.id=$1 AND o.reference=$5 AND o.simulation_scope='G6-BUYER' AND o.payment_status='paid' AND m.code='KM'",
  [c.order_id,c.parcel_id,c.allocation_id,c.shipment_id,c.order_reference])).rows;
 requireProof(rows.length===1,'V44_R4_PICKUP_RECONCILE_SCOPE');
 const row=rows[0];
 const quantity=goldenQuantity(c);
 requireProof(Number(row.qty_shipped)===quantity&&Number(row.qty_received)===quantity,'V44_R4_PICKUP_RECONCILE_STOCK');
 const state=classifyPickupState(row,quantity);
 return {state,physical:row};
}
function classifyPickupState(row,quantity=1){
 requireProof([1,3].includes(quantity),'V44_R4_PICKUP_QUANTITY_INVALID');
 const handed=Number(row.qty_collected);
 if(row.order_status==='collected'&&row.parcel_status==='collected'&&handed===quantity&&row.collected_scans===1&&row.consumed_items===quantity)return 'COLLECTED_DO_NOT_REPLAY';
 if(row.order_status==='available'&&row.parcel_status==='available'&&handed===0&&row.collected_scans===0&&row.consumed_items===0){
  if(row.issued_sessions||row.open_sessions||row.session_items)return 'AVAILABLE_WITH_SESSION_RECONCILE';
  return 'AVAILABLE_NO_SESSION';
 }
 return 'INCONSISTENT_DO_NOT_REPLAY';
}
function safePickupError(message,credentialReturned){
 if(/^V44_R4_PICKUP_[A-Z_]+$/.test(message))return message;
 if(/^V44_R4_RELAY_[A-Z_]+$/.test(message))return 'V44_R4_PICKUP_RELAY_SNAPSHOT_'+message.slice('V44_R4_RELAY_'.length);
 return credentialReturned?'V44_R4_PICKUP_AFTER_CREDENTIAL_RECONCILE':'V44_R4_PICKUP_BEFORE_CREDENTIAL_RECONCILE';
}
function checkpointFromR1(report) {
  const checkpoint = report?.checkpoint;
  requireProof(report?.schema === 'komerce-v44-r1-proof/1' &&
    report.verdict === 'V44_R1_M01_HUB_CHROMIUM_API_PG_PASS_NOT_R4' &&
    report.db_write === false && report.external_effects === false && report.production_permitted === false &&
    SHA.test(report.sha || '') && /^[a-f0-9]{24}$/i.test(report.db_fingerprint || '') &&
    checkpoint?.order_id === ORDER && checkpoint.po_id === PO &&
    ['box_id', 'parcel_id', 'allocation_id', 'shipment_id'].every(key => UUID.test(checkpoint[key] || '')) &&
    REF.test(checkpoint.box_ref || '') && REF.test(checkpoint.shipment_ref || '') &&
    checkpoint.stage === 'hub_ready' && checkpoint.box_state === 'DISPATCHED', 'V44_R4_R1_CHECKPOINT_INVALID');
  return checkpoint;
}

function checkpointFromFreshHub(record, expected) {
  const checkpoint = record?.r4_checkpoint;
  requireProof(['M01','M06'].includes(record?.scenario_id) && record.market === 'KM' && record.environment === 'staging' &&
    record.stage_id === 'HUB_SHIPMENT' && record.verdict === 'PASS' && (record.scenario_id==='M01' ? checkpoint?.scenario_id===undefined||checkpoint.scenario_id==='M01' : checkpoint?.scenario_id==='M06'&&checkpoint.quantity===3) && (!expected?.scenario_id||record.scenario_id===expected.scenario_id) && record.production_permitted === false &&
    record.attestation_origin === 'INDEPENDENT_CHROMIUM_POSTGRESQL' &&
    SHA.test(record.staging_sha || '') && record.staging_sha === expected?.sha &&
    /^[a-f0-9]{24}$/i.test(record.db_fingerprint || '') && record.db_fingerprint === expected.db_fingerprint &&
    /^[0-9]+$/.test(record.source_run_id || '') && record.source_run_id === expected.run_id &&
    /^[a-f0-9]{64}$/.test(record.evidence_sha256 || '') && record.evidence_sha256 === expected.evidence_sha256 &&
    checkpoint?.order_id === record.order_id && checkpoint.order_reference === record.order_reference &&
    REF.test(checkpoint.order_reference || '') && checkpoint.order_reference !== REFERENCE &&
    checkpoint.order_id !== ORDER && checkpoint.po_id !== PO &&
    ['order_id', 'po_id', 'box_id', 'parcel_id', 'allocation_id', 'shipment_id'].every(key => UUID.test(checkpoint[key] || '')) &&
    REF.test(checkpoint.box_ref || '') && REF.test(checkpoint.shipment_ref || '') &&
    checkpoint.stage === 'hub_ready' && checkpoint.box_state === 'DISPATCHED',
  'V44_R4_FRESH_HUB_CHECKPOINT_INVALID');
  goldenQuantity(checkpoint);
  return checkpoint;
}

async function qualifyPostgres(db, checkpoint, scan = null, transportMode = null, custodyCount = scan ? 1 : 0) {
  const handed = checkpoint.stage !== 'hub_ready';
  const quantity=goldenQuantity(checkpoint);
  const { rows } = await db.query(
    `SELECT p.status::text AS parcel_status, place.quantity, oi.requested_transport_rail
       FROM orders o
       JOIN markets m ON m.id = o.market_id
       JOIN order_items oi ON oi.order_id = o.id
       JOIN purchase_lines pl ON pl.order_item_id = oi.id AND pl.cancelled_at IS NULL
       JOIN purchase_orders po ON po.id = pl.purchase_order_id AND po.market_id = m.id
       JOIN hub_purchase_allocations a ON a.purchase_line_id = pl.id AND a.order_id = o.id
       JOIN hub_box_effective_placements place ON place.allocation_id = a.id
       JOIN hub_physical_units b ON b.id = place.box_unit_id AND b.market_id = m.id
       JOIN international_shipment_hub_units link ON link.physical_unit_id = b.id
       JOIN international_shipments s ON s.id = link.shipment_id AND s.market_id = m.id
       JOIN parcels p ON p.order_id = o.id AND p.id = $6
       JOIN parcel_items pi ON pi.parcel_id = p.id AND pi.order_item_id = oi.id
      WHERE o.id = $1 AND po.id = $2 AND b.id = $3 AND s.id = $4 AND a.id = $5
        AND o.reference = $7 AND b.reference = $8 AND s.reference = $9
        AND m.code = 'KM' AND o.simulation_scope = 'G6-BUYER' AND o.payment_status = 'paid'
        AND oi.fulfillment_source = 'IMPORT' AND oi.quantity = $16 AND po.status = 'hub_received'
        AND b.unit_type = 'MARKET_PARCEL' AND b.state = 'DISPATCHED' AND s.stage = $12 AND s.hub_draft IS TRUE
        AND p.status = $13 AND pi.qty_shipped = $14
        AND (SELECT count(*) FROM international_shipment_hub_units l WHERE l.shipment_id = s.id) = 1
        AND (SELECT count(*) FROM hub_box_effective_placements e WHERE e.box_unit_id = b.id) = $16
        AND place.bag_unit_id IS NULL
        AND (SELECT count(*) FROM order_items i WHERE i.order_id = o.id) = 1
        AND (SELECT count(*) FROM cash_collections c WHERE c.order_id = o.id) = 1
        AND (SELECT count(*) FROM cash_confirmation_controls c WHERE c.order_id = o.id AND c.state = 'CONFIRMED') = 1
        AND (SELECT count(*) FROM hub_box_custody_scans c WHERE c.shipment_id = s.id OR c.box_unit_id = b.id)
          = $15::int
        AND ($10::text IS NULL OR EXISTS (
          SELECT 1 FROM hub_box_custody_scans c WHERE c.shipment_id = s.id AND c.box_unit_id = b.id
            AND c.event_type = 'HUB_HANDOVER' AND c.proof_ref = $10 AND c.actor_id = $11::uuid
        ))
        AND NOT EXISTS (SELECT 1 FROM international_shipment_relay_receipts r WHERE r.shipment_id = s.id)`,
    [checkpoint.order_id, checkpoint.po_id, checkpoint.box_id, checkpoint.shipment_id, checkpoint.allocation_id,
      checkpoint.parcel_id, checkpoint.order_reference || REFERENCE, checkpoint.box_ref, checkpoint.shipment_ref, scan?.proof_ref ?? null, scan?.actor_id ?? null, checkpoint.stage, handed ? 'shipped' : 'preparation', handed ? quantity : 0, custodyCount,quantity],
  );
  requireProof(rows.length === quantity && rows.every(row=>Number(row.quantity)===1&&row.requested_transport_rail===rows[0].requested_transport_rail), 'V44_R4_PG_CHECKPOINT_DRIFT');
  if (transportMode) requireProof(({ SEA_STANDARD: 'sea', AIR_EXPRESS: 'air' })[resolveOrderItemTransportRail(rows[0].requested_transport_rail || null)] === transportMode, 'V44_R4_EFFECTIVE_RAIL_DRIFT');
}

function qualifyApi(result, checkpoint, scan, accepted) {
  const quantity=goldenQuantity(checkpoint);
  const shipment = result?.shipment;
  const boxes = result?.box_journey?.boxes;
  const units = result?.hub_units;
  const contents = units?.[0]?.contents;
  requireProof(shipment?.id === checkpoint.shipment_id && shipment.reference === checkpoint.shipment_ref &&
    shipment.stage === checkpoint.stage && Array.isArray(units) && units.length === 1 &&
    units[0].unit_id === checkpoint.box_id && units[0].reference === checkpoint.box_ref &&
    units[0].state === checkpoint.box_state && Array.isArray(contents) && contents.length === quantity &&
    contents.every(row=>row.order_ref === (checkpoint.order_reference || REFERENCE) && row.purchase_order_id === checkpoint.po_id && row.quantity === 1 && row.purchase_line_id === contents[0].purchase_line_id && row.product_sku_id === contents[0].product_sku_id) && Array.isArray(boxes) && boxes.length === 1 &&
    boxes[0].unit_id === checkpoint.box_id && boxes[0].reference === checkpoint.box_ref &&
    boxes[0].status?.key === (accepted ? 'carrier_accepted' : scan ? 'hub_handed_over' : 'not_started') && Array.isArray(boxes[0].proofs) &&
    boxes[0].proofs.length === (accepted ? 2 : scan ? 1 : 0), 'V44_R4_API_CHECKPOINT_DRIFT');
  if (scan) {
    const [proof] = boxes[0].proofs;
    requireProof(proof.event_type === 'HUB_HANDOVER' && proof.actor_id === scan.actor_id &&
      proof.proof_ref === scan.proof_ref, 'V44_R4_API_SCAN_PROOF_DRIFT');
  }
  if (accepted) {
    const [, proof] = boxes[0].proofs;
    requireProof(proof.event_type === 'CARRIER_ACCEPTED' && proof.actor_id === accepted.actor_id &&
      proof.proof_ref === accepted.proof_ref && proof.actor_id !== scan.actor_id, 'V44_R4_API_CARRIER_PROOF_DRIFT');
  }
}

function acceptHandoverPost(request, body, alreadySent) {
  if (alreadySent || request.method() !== 'POST') return false;
  try { return isDeepStrictEqual(request.postDataJSON(), body); }
  catch { return false; }
}

async function exactHandoverPost({ page, endpoint, button, body, blocked }) {
  const { humanClick } = require('./canonical/actors/human-gestures');
  let sent = false;
  const handler = async route => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    if (!acceptHandoverPost(request, body, sent)) {
      blocked.push({ method: request.method(), path: new URL(request.url()).pathname });
      return route.abort('blockedbyclient');
    }
    sent = true;
    return route.continue();
  };
  await page.route(endpoint, handler);
  try {
    const responsePromise = page.waitForResponse(response => response.url() === endpoint &&
      response.request().method() === 'POST', { timeout: 30000 });
    const [response] = await Promise.all([responsePromise, humanClick(page, button)]);
    const json = await response.json();
    requireProof(sent && response.ok() && json.ok === true && blocked.length === 0, 'V44_R4_HANDOVER_HTTP_UNCONFIRMED');
    return { status: response.status(), result: json.result };
  } finally { await page.unroute(endpoint, handler); }
}

async function scanHandover({ page, form, db, checkpoint, url, runtime, blocked, proofRef, scan = null, actorId }) {
  const { humanFill, humanCheck } = require('./canonical/actors/human-gestures');
  const { rows: labels } = await db.query(
    "SELECT id, short_alias FROM hub_scan_labels WHERE physical_unit_id = $1 AND target_type = 'COMBOX'",
    [checkpoint.box_id],
  );
  requireProof(labels.length === 1 && /^[A-HJ-NP-Z2-9]{8}$/.test(labels[0].short_alias), 'V44_R4_BOX_LABEL_SCOPE');
  const body = { event_type: scan ? 'CARRIER_ACCEPTED' : 'HUB_HANDOVER', qr_code: labels[0].short_alias, confirmed: true, proof_ref: proofRef };
  await humanFill(page, form.locator('[name="qr_code"]'), body.qr_code);
  await humanFill(page, form.locator('[name="proof_ref"]'), proofRef);
  await humanCheck(page, form.locator('[name="confirmed"]'));
  await qualifyPostgres(db, checkpoint, scan);
  await runtime();
  requireProof(blocked.length === 0, 'V44_R4_UNEXPECTED_UI_WRITE');

  const { status, result } = await exactHandoverPost({
    page, endpoint: BASE + url + '/box-scan', button: form.locator('[data-w="boxScan"]'), body, blocked,
  });
  requireProof(status === 201 && result?.confirmed === true && result.event_type === body.event_type &&
    result.box_unit_id === checkpoint.box_id && result.shipment_reference === checkpoint.shipment_ref,
  'V44_R4_SCAN_HTTP_UNCONFIRMED');

  const { rows } = await db.query(
    `SELECT scan.actor_id, scan.proof_ref, scan.label_id, scan.event_type, shipment.stage
       FROM hub_box_custody_scans scan JOIN international_shipments shipment ON shipment.id = scan.shipment_id
      WHERE scan.shipment_id = $1 AND scan.box_unit_id = $2 AND scan.event_type = $3`, [checkpoint.shipment_id, checkpoint.box_id, body.event_type],
  );
  requireProof(rows.length === 1 && UUID.test(rows[0].actor_id || '') && rows[0].proof_ref === proofRef &&
    rows[0].label_id === labels[0].id && rows[0].event_type === body.event_type && rows[0].stage === checkpoint.stage && (!scan || (rows[0].actor_id === actorId && actorId !== scan.actor_id)),
  'V44_R4_SCAN_PG_PROOF_DRIFT');
  const response = await page.request.get(url, { maxRedirects: 0 });
  requireProof(response.status() === 200 && blocked.length === 0, 'V44_R4_SCAN_API_REREAD_REFUSED');
  qualifyApi(await response.json(), checkpoint, scan || rows[0], scan ? rows[0] : null);
  return { event_type: rows[0].event_type, actor_id: rows[0].actor_id, proof_ref: proofRef };
}

async function priorScan(db, checkpoint, proofRef) {
  const { rows } = await db.query(
    `SELECT scan.actor_id, scan.proof_ref, scan.event_type
       FROM hub_box_custody_scans scan JOIN hub_scan_labels label ON label.id = scan.label_id
      WHERE scan.shipment_id = $1 AND scan.box_unit_id = $2 AND label.physical_unit_id = $2
        AND label.target_type = 'COMBOX' AND scan.event_type = 'HUB_HANDOVER' AND scan.proof_ref = $3`,
    [checkpoint.shipment_id, checkpoint.box_id, proofRef],
  );
  requireProof(rows.length === 1 && UUID.test(rows[0].actor_id || ''), 'V44_R4_PRIOR_SCAN_REQUIRED');
  return rows[0];
}

async function transitionHandover({ page, db, checkpoint, url, runtime, blocked, scan, body }) {
  const { humanFill, humanSelect } = require('./canonical/actors/human-gestures');
  const form = page.locator('[data-wform="transition"]');
  requireProof(await form.locator('[name="reference"]').inputValue() === checkpoint.shipment_ref,
    'V44_R4_TRANSITION_SCOPE_DRIFT');
  await humanSelect(page, form.locator('[name="to_stage"]'), body.to_stage);
  await humanFill(page, form.locator('[name="forwarder_name"]'), body.forwarder_name);
  await humanSelect(page, form.locator('[name="transport_mode"]'), body.transport_mode);
  await humanFill(page, form.locator('[name="proof_ref"]'), body.proof_ref);
  await qualifyPostgres(db, checkpoint, scan, body.transport_mode);
  await runtime();
  requireProof(blocked.length === 0, 'V44_R4_UNEXPECTED_UI_WRITE');

  const { result } = await exactHandoverPost({
    page, endpoint: BASE + url + '/transition', button: form.locator('[data-w="transition"]'), body, blocked,
  });
  requireProof(result?.reference === checkpoint.shipment_ref && result.from_stage === 'hub_ready' &&
    result.stage === 'handed_over' && result.client_parcels_shipped?.length === 1, 'V44_R4_TRANSITION_HTTP_UNCONFIRMED');

  const { rows } = await db.query(
    `SELECT shipment.stage, shipment.forwarder_name, shipment.transport_mode,
            parcel.reference AS parcel_reference, parcel.status AS parcel_status, item.qty_shipped,
            shipment_event.actor_id, parcel_event.actor_id AS parcel_actor
       FROM international_shipments shipment
       JOIN international_shipment_events shipment_event ON shipment_event.shipment_id = shipment.id
       JOIN parcels parcel ON parcel.id = $2 AND parcel.order_id = $3
       JOIN parcel_items item ON item.parcel_id = parcel.id
       JOIN parcel_events parcel_event ON parcel_event.parcel_id = parcel.id
      WHERE shipment.id = $1 AND shipment_event.event_type = 'stage_changed'
        AND shipment_event.from_stage = 'hub_ready' AND shipment_event.to_stage = 'handed_over'
        AND shipment_event.proof_ref = $4 AND parcel_event.event_type = 'shipped'
        AND parcel_event.metadata->>'shipment_id' = shipment.id::text
        AND parcel_event.metadata->>'proof_ref' = $4`,
    [checkpoint.shipment_id, checkpoint.parcel_id, checkpoint.order_id, body.proof_ref],
  );
  const row = rows[0];
  requireProof(rows.length === 1 && row.stage === 'handed_over' && row.forwarder_name === body.forwarder_name &&
    row.transport_mode === body.transport_mode && row.parcel_status === 'shipped' && Number(row.qty_shipped) === goldenQuantity(checkpoint) &&
    row.parcel_reference === result.client_parcels_shipped[0] &&
    UUID.test(row.actor_id || '') && row.actor_id === row.parcel_actor, 'V44_R4_TRANSITION_PG_PROOF_DRIFT');

  const response = await page.request.get(url, { maxRedirects: 0 });
  requireProof(response.status() === 200 && blocked.length === 0, 'V44_R4_TRANSITION_API_REREAD_REFUSED');
  const api = await response.json();
  qualifyApi(api, { ...checkpoint, stage: 'handed_over' }, scan);
  requireProof(api.shipment.forwarder_name === body.forwarder_name && api.shipment.transport_mode === body.transport_mode &&
    api.events?.some(event => event.event_type === 'stage_changed' && event.from_stage === 'hub_ready' &&
      event.to_stage === 'handed_over' && event.actor_id === row.actor_id && event.proof_ref === body.proof_ref),
  'V44_R4_TRANSITION_API_PROOF_DRIFT');
  return { stage: 'handed_over', parcel_ref: row.parcel_reference, actor_id: row.actor_id, proof_ref: body.proof_ref };
}

async function openProofPanel(page) {
  const { humanClick } = require('./canonical/actors/human-gestures');
  const tab = page.getByRole('button', { name: 'Manifestes & preuves', exact: true });
  await tab.waitFor({ state: 'visible', timeout: 25000 });
  requireProof(await tab.count() === 1, 'V44_R4_PROOF_TAB_AMBIGUOUS');
  await humanClick(page, tab);
  await page.getByRole('heading', { name: 'Manifestes & preuves', exact: true }).waitFor({ state: 'visible', timeout: 25000 });
  await page.locator('[data-wform="readJourney"]').waitFor({ state: 'visible', timeout: 25000 });
}

async function openCarrier(page, checkpoint) {
  const { humanFill, humanSelect, humanClick } = require('./canonical/actors/human-gestures');
  const market = page.locator('#market');
  await market.locator('option[value="KM"]').waitFor({ state: 'attached' });
  if (await market.isVisible()) {
    if (await market.inputValue() !== 'KM') await humanSelect(page, market, 'KM');
  } else {
    const res = await page.request.get('/api/market-delegation/session/capabilities');
    const caps = await res.json();
    const scopes = [...new Set((caps.markets || []).map(x => x.market_code).filter(x => x && x !== 'ALL'))];
    requireProof(res.ok() && caps.role === 'agent_transitaire' && caps.destinations?.includes('shipping') &&
      scopes.length === 1 && scopes[0] === 'KM' && await market.inputValue() === 'KM', 'V44_R4_IMPLICIT_MARKET_NOT_UNIQUE');
  }
  await openProofPanel(page);
  const reader = page.locator('[data-wform="readJourney"]');
  await humanFill(page, reader.locator('[name="reference"]'), checkpoint.shipment_ref);
  await humanClick(page, reader.locator('[data-w="readJourney"]'));
  const box = page.locator('[data-carrier-box=' + JSON.stringify(checkpoint.box_ref) + ']');
  await box.waitFor({ timeout: 25000 });
  const form = page.locator('[data-wform="boxScan"]');
  requireProof(await form.locator('[name="reference"]').inputValue() === checkpoint.shipment_ref &&
    await market.inputValue() === 'KM', 'V44_R4_CARRIER_SCOPE_DRIFT');
  await humanSelect(page, form.locator('[name="event_type"]'), 'CARRIER_ACCEPTED');
  return form;
}


const TRANSPORT_STEPS = Object.freeze([
  { key: 'forwarder-received', from: 'handed_over', to: 'forwarder_received', verb: 'transition', type: 'stage_changed', scans: 2 },
  { key: 'tracking', from: 'forwarder_received', to: 'forwarder_received', verb: 'tracking', type: 'tracking_updated', scans: 2 },
  { key: 'carrier-loaded', from: 'forwarder_received', to: 'forwarder_received', verb: 'box-scan', type: 'CARRIER_LOADED', scans: 2 },
  { key: 'carrier-departed', from: 'forwarder_received', to: 'forwarder_received', verb: 'box-scan', type: 'CARRIER_DEPARTED', scans: 3 },
  { key: 'in-transit', from: 'forwarder_received', to: 'in_transit', verb: 'transition', type: 'stage_changed', scans: 4 },
  { key: 'arrived', from: 'in_transit', to: 'arrived', verb: 'transition', type: 'stage_changed', scans: 4 },
]);
const orderReference = checkpoint => checkpoint?.order_reference || REFERENCE;
const trackingFor = reference => ({ tracking_reference: 'SIM-STAGING-TRK-' + reference,
  container_reference: 'SIM-STAGING-CONT-' + reference, bill_of_lading_ref: 'SIM-STAGING-BL-' + reference });
const transportProof = (step, reference) => 'SIM-STAGING-R4-' + reference + '-' + step.key;
function transportBody(step, alias, reference = REFERENCE) {
  requireProof(TRANSPORT_STEPS.includes(step), 'V44_R4_UNKNOWN_TRANSPORT_STEP');
  const proof_ref = transportProof(step, reference);
  if (step.verb === 'transition') return { to_stage: step.to, proof_ref };
  if (step.verb === 'tracking') return { ...trackingFor(reference), proof_ref };
  requireProof(/^[A-HJ-NP-Z2-9]{8}$/.test(alias || ''), 'V44_R4_BOX_ALIAS_INVALID');
  return { event_type: step.type, qr_code: alias, confirmed: true, proof_ref,
    ...(step.type === 'CARRIER_DEPARTED' ? { container_sealed: true } : {}) };
}

async function transportSnapshot({ db, checkpoint, page, url, actorId, hubProof, acceptedProof, handoffProof, completed, extension = null }) {
  const reference = orderReference(checkpoint);
  const tracking = trackingFor(reference);
  const prior = TRANSPORT_STEPS.slice(0, completed);
  const stage = extension?.stage || prior.at(-1)?.to || 'handed_over';
  const expectedScans = [
    { event_type: 'HUB_HANDOVER', proof_ref: hubProof },
    { event_type: 'CARRIER_ACCEPTED', proof_ref: acceptedProof },
    ...prior.filter(s => s.verb === 'box-scan').map(s => ({ event_type: s.type, proof_ref: transportProof(s, reference) })),
  ];
  const custody = (await db.query(
    'SELECT c.event_type,c.actor_id,c.proof_ref,c.box_unit_id,c.transport_evidence,l.short_alias,l.target_type,l.physical_unit_id ' +
    'FROM hub_box_custody_scans c JOIN hub_scan_labels l ON l.id=c.label_id WHERE c.shipment_id=$1 ORDER BY c.occurred_at,c.id',
    [checkpoint.shipment_id])).rows;
  requireProof(custody.length === expectedScans.length && custody.every((c,i) =>
    c.event_type === expectedScans[i].event_type && c.proof_ref === expectedScans[i].proof_ref &&
    c.box_unit_id === checkpoint.box_id && c.physical_unit_id === checkpoint.box_id &&
    c.target_type === 'COMBOX' && c.short_alias === custody[0].short_alias &&
    UUID.test(c.actor_id || '') && (i === 0 ? c.actor_id !== actorId : c.actor_id === actorId)),
  'V44_R4_TRANSPORT_CUSTODY_DRIFT');
  requireProof(/^[A-HJ-NP-Z2-9]{8}$/.test(custody[0].short_alias), 'V44_R4_TRANSPORT_ALIAS_DRIFT');
  await qualifyPostgres(db, { ...checkpoint, stage }, custody[0], 'sea', custody.length);
  const rows = (await db.query(
    'SELECT stage,transport_mode,tracking_reference,container_reference,bill_of_lading_ref,departed_at,arrived_at,customs_shipment_id FROM international_shipments WHERE id=$1',
    [checkpoint.shipment_id])).rows;
  const shipment = rows[0], tracked = completed >= 2;
  requireProof(rows.length === 1 && shipment.stage === stage && shipment.transport_mode === 'sea' &&
    (shipment.customs_shipment_id ?? null) === (extension?.customsId ?? null) &&
    Object.keys(tracking).every(k => tracked ? shipment[k] === tracking[k] : shipment[k] == null) &&
    Boolean(shipment.departed_at) === (completed >= 5) && Boolean(shipment.arrived_at) === (completed >= 6),
  'V44_R4_TRANSPORT_SHIPMENT_DRIFT');
  if (completed >= 4) requireProof(isDeepStrictEqual(custody.at(-1).transport_evidence,
    { transport_mode: 'sea', ...tracking, container_sealed: true }), 'V44_R4_TRANSPORT_SEAL_DRIFT');
  const events = (await db.query(
    "SELECT event_type,from_stage,to_stage,proof_ref,actor_id FROM international_shipment_events WHERE shipment_id=$1 AND event_type IN ('stage_changed','tracking_updated','customs_linked','customs_amount_confirmed') ORDER BY occurred_at,id",
    [checkpoint.shipment_id])).rows;
  const expectedEvents = [{ type: 'stage_changed', from: 'hub_ready', to: 'handed_over', proof: handoffProof, actor: custody[0].actor_id },
    ...prior.filter(s => s.verb !== 'box-scan').map(s => ({ ...s, proof: transportProof(s, reference), actor: actorId })), ...(extension?.events || [])];
  requireProof(events.length === expectedEvents.length && events.every((e,i) => {
    const x = expectedEvents[i]; return e.event_type === x.type && e.from_stage === x.from &&
      e.to_stage === x.to && e.proof_ref === x.proof && e.actor_id === x.actor;
  }), 'V44_R4_TRANSPORT_EVENT_DRIFT');
  const response = await page.request.get(url, { maxRedirects: 0 });
  requireProof(response.status() === 200, 'V44_R4_TRANSPORT_API_REFUSED');
  const api = await response.json(), box = api.box_journey?.boxes?.[0], unit = api.hub_units?.[0];
  const status = completed >= 6 ? 'arrived_awaiting_relay' : completed >= 4 ? 'in_transit'
    : completed >= 3 ? 'loaded_awaiting_departure' : 'carrier_accepted';
  requireProof(api.shipment?.id === checkpoint.shipment_id && api.shipment.reference === checkpoint.shipment_ref &&
    api.shipment.stage === stage && api.shipment.transport_mode === 'sea' &&
    (api.shipment.customs_shipment_id ?? null) === (extension?.customsId ?? null) &&
    Object.keys(tracking).every(k => api.shipment[k] === shipment[k]) &&
    api.hub_units?.length === 1 && unit.unit_id === checkpoint.box_id && unit.reference === checkpoint.box_ref &&
    unit.state === 'DISPATCHED' && unit.contents?.length === goldenQuantity(checkpoint) && unit.contents.every(line=>line.order_ref===reference&&line.purchase_order_id===checkpoint.po_id&&line.quantity===1&&line.purchase_line_id===unit.contents[0].purchase_line_id&&line.product_sku_id===unit.contents[0].product_sku_id) &&
    api.box_journey.boxes.length === 1 && box.unit_id === checkpoint.box_id && box.reference === checkpoint.box_ref &&
    box.status?.key === status && box.proofs?.length === custody.length &&
    box.proofs.every((p,i) => p.event_type === custody[i].event_type && p.actor_id === custody[i].actor_id &&
      p.proof_ref === custody[i].proof_ref && (p.event_type !== 'CARRIER_DEPARTED' ||
      isDeepStrictEqual(p.transport,custody[i].transport_evidence))) &&
    isDeepStrictEqual((api.events || []).filter(e => ['stage_changed','tracking_updated','customs_linked','customs_amount_confirmed'].includes(e.event_type))
      .map(({event_type,from_stage,to_stage,proof_ref,actor_id}) => ({event_type,from_stage,to_stage,proof_ref,actor_id})),events),
  'V44_R4_TRANSPORT_API_PG_DRIFT');
  return { stage, custody, events, shipment, customsProjection: { reference: api.shipment.customs_reference ?? null,
    paid: api.shipment.customs_paid_kmf ?? null, status: api.shipment.customs_status ?? null } };
}

async function continueTransport({ env, page, blocked, db, checkpoint, runtime, url }) {
  const { humanFill, humanSelect, humanCheck } = require('./canonical/actors/human-gestures');
  const step = TRANSPORT_STEPS.find(s => s.key === env.G6_V44_R4_MODE);
  requireProof(step && env.GITHUB_EVENT_NAME === 'issues', 'V44_R4_TRANSPORT_MODE_INVALID');
  const hubProof = env.G6_V44_R4_SCAN_PROOF_REF, acceptedProof = env.G6_V44_R4_ACCEPTED_PROOF_REF,
    handoffProof = env.G6_V44_R4_HANDOFF_PROOF_REF;
  requireProof([hubProof,acceptedProof,handoffProof].every(p => REF.test(p || '') && p.length >= 3) &&
    new Set([hubProof,acceptedProof,handoffProof]).size === 3, 'V44_R4_TRANSPORT_PRIOR_PROOFS_REQUIRED');
  const me = await page.request.get('/api/auth/me', { maxRedirects: 0 }), actor = await me.json();
  requireProof(me.ok() && actor.role === 'agent_transitaire' && UUID.test(actor.id || ''), 'V44_R4_TRANSPORT_ACTOR_INVALID');
  const completed = TRANSPORT_STEPS.indexOf(step);
  const state = { db, checkpoint, page, url, actorId: actor.id, hubProof, acceptedProof, handoffProof };
  const before = await transportSnapshot({ ...state, completed });
  await openCarrier(page, checkpoint);
  const kind = step.verb === 'box-scan' ? 'boxScan' : step.verb;
  const form = page.locator('[data-wform="' + kind + '"]');
  requireProof(await form.count() === 1 && await form.locator('[name="reference"]').inputValue() === checkpoint.shipment_ref,
    'V44_R4_TRANSPORT_FORM_SCOPE');
  const body = transportBody(step, before.custody[0].short_alias, orderReference(checkpoint));
  for (const [field,value] of Object.entries(body)) {
    const input = form.locator('[name="' + field + '"]');
    if (typeof value === 'boolean') await humanCheck(page,input);
    else if (['event_type','to_stage'].includes(field)) await humanSelect(page,input,value);
    else await humanFill(page,input,value);
  }
  await runtime();
  requireProof(blocked.length === 0 && isDeepStrictEqual(await transportSnapshot({ ...state, completed }),before),
    'V44_R4_TRANSPORT_PREWRITE_DRIFT');
  const result = await exactHandoverPost({ page, endpoint: BASE + url + '/' + step.verb,
    button: form.locator('[data-w="' + kind + '"]'), body, blocked });
  requireProof(result.status === (step.verb === 'box-scan' ? 201 : 200) &&
    (step.verb === 'box-scan' ? result.result?.box_unit_id === checkpoint.box_id &&
      result.result?.event_type === step.type && result.result?.confirmed === true &&
      result.result?.shipment_reference === checkpoint.shipment_ref : result.result?.reference === checkpoint.shipment_ref),
    'V44_R4_TRANSPORT_HTTP_DRIFT');
  const after = await transportSnapshot({ ...state, completed: completed + 1 });
  requireProof(isDeepStrictEqual(after.custody.slice(0,before.custody.length),before.custody) &&
    isDeepStrictEqual(after.events.slice(0,before.events.length),before.events) && blocked.length === 0,
    'V44_R4_TRANSPORT_HISTORY_DRIFT');
  await runtime();
  return { verdict: 'V44_R4_M01_TRANSPORT_STEP_API_PG_PASS', step: step.key, proof_ref: body.proof_ref,
    stage: after.stage, actor_id: actor.id, checkpoint, custody: after.custody, events: after.events };
}


const customsReference = reference => 'SIM-STAGING-DOU-' + reference;
const CUSTOMS_STEPS = Object.freeze([
  { key: 'customs-create', kind: 'createCustoms', verb: 'create', from: 'arrived', to: 'arrived', role: 'admin' },
  { key: 'customs-link', kind: 'linkCustoms', verb: 'link-customs', type: 'customs_linked', from: 'arrived', to: 'arrived', role: 'admin' },
  { key: 'customs-amount', kind: 'customsAmount', verb: 'customs-amount', type: 'customs_amount_confirmed', from: 'arrived', to: 'arrived', role: 'admin' },
  { key: 'customs-release', kind: 'transition', verb: 'transition', type: 'stage_changed', from: 'arrived', to: 'customs_released', role: 'admin' },
  { key: 'local-delivery', kind: 'transition', verb: 'transition', type: 'stage_changed', from: 'customs_released', to: 'local_delivery', role: 'agent_hub' },
]);
function customsBody(step, date, reference = REFERENCE) {
  requireProof(CUSTOMS_STEPS.includes(step), 'V44_R4_UNKNOWN_CUSTOMS_STEP');
  if (step.verb === 'create') {
    requireProof(/^\d{4}-\d{2}-\d{2}$/.test(date || ''), 'V44_R4_CUSTOMS_DATE_REQUIRED');
    return { reference: customsReference(reference), shipment_date: date, cif_value_kmf: 1000, parcel_refs: [] };
  }
  const proof_ref = transportProof(step, reference);
  if (step.verb === 'link-customs') return { customs_reference: customsReference(reference), proof_ref };
  if (step.verb === 'customs-amount') return { amount_kmf: '0', proof_ref };
  return { to_stage: step.to, proof_ref };
}

async function customsSnapshot({ db, checkpoint, page, url, env, actor, completed, date }) {
  const carrierRows = (await db.query(
    "SELECT actor_id FROM hub_box_custody_scans WHERE shipment_id=$1 AND box_unit_id=$2 AND event_type='CARRIER_ACCEPTED'",
    [checkpoint.shipment_id,checkpoint.box_id])).rows;
  requireProof(carrierRows.length === 1 && UUID.test(carrierRows[0].actor_id || ''), 'V44_R4_CUSTOMS_CARRIER_MISSING');
  const records = (await db.query(
    "SELECT c.id,c.reference,c.status,c.is_active,c.shipment_date::text AS shipment_date,c.cif_value_kmf,c.customs_paid_kmf,c.created_by,c.declared_by," +
    "(SELECT count(*)::int FROM customs_shipment_parcels p WHERE p.shipment_id=c.id) AS legacy_count," +
    "(SELECT count(*)::int FROM international_shipments s WHERE s.customs_shipment_id=c.id) AS link_count " +
    "FROM customs_shipments c JOIN markets m ON m.id=c.market_id WHERE c.reference=$1 AND m.code='KM'",
    [customsReference(orderReference(checkpoint))])).rows;
  requireProof(records.length === (completed >= 1 ? 1 : 0), 'V44_R4_CUSTOMS_RECORD_COUNT');
  const record = records[0], paid = completed >= 3;
  if (record) requireProof(UUID.test(record.id || '') && UUID.test(record.created_by || '') &&
    record.is_active === true && record.shipment_date === date && Number(record.cif_value_kmf) === 1000 &&
    record.legacy_count === 0 && record.link_count === (completed >= 2 ? 1 : 0) &&
    (paid ? record.status === 'declared' && record.customs_paid_kmf != null &&
      Number(record.customs_paid_kmf) === 0 && record.declared_by === record.created_by
      : record.status === 'pending' && record.customs_paid_kmf == null && record.declared_by == null) &&
    (actor.role !== 'admin' || record.created_by === actor.id),
  'V44_R4_CUSTOMS_RECORD_DRIFT');
  const prior = CUSTOMS_STEPS.slice(0,completed);
  const hubRows = (await db.query(
    "SELECT actor_id FROM hub_box_custody_scans WHERE shipment_id=$1 AND box_unit_id=$2 AND event_type='HUB_HANDOVER'",
    [checkpoint.shipment_id,checkpoint.box_id])).rows;
  requireProof(hubRows.length === 1 && UUID.test(hubRows[0].actor_id || '') &&
    (actor.role !== 'agent_hub' || actor.id === hubRows[0].actor_id), 'V44_R4_CUSTOMS_HUB_ACTOR_DRIFT');
  const extension = { stage: prior.at(-1)?.to || 'arrived', customsId: completed >= 2 ? record.id : null,
    events: prior.filter(s => s.type).map(s => ({ ...s, proof: transportProof(s, orderReference(checkpoint)),
      actor: s.role === 'admin' ? record.created_by : hubRows[0].actor_id })) };
  const physical = await transportSnapshot({ db, checkpoint, page, url, actorId: carrierRows[0].actor_id,
    hubProof: env.G6_V44_R4_SCAN_PROOF_REF, acceptedProof: env.G6_V44_R4_ACCEPTED_PROOF_REF,
    handoffProof: env.G6_V44_R4_HANDOFF_PROOF_REF, completed: TRANSPORT_STEPS.length, extension });
  const expected = completed >= 2 ? customsReference(orderReference(checkpoint)) : null;
  requireProof(physical.customsProjection.reference === expected &&
    physical.customsProjection.status === (completed >= 2 ? record.status : null) &&
    (paid ? physical.customsProjection.paid != null && Number(physical.customsProjection.paid) === 0
      : physical.customsProjection.paid == null), 'V44_R4_CUSTOMS_API_PG_DRIFT');
  return { physical, record: record || null };
}

async function continueCustoms({ env, page, blocked, db, checkpoint, runtime, url }) {
  const { humanFill, humanSelect, humanClick } = require('./canonical/actors/human-gestures');
  const step = CUSTOMS_STEPS.find(s => s.key === env.G6_V44_R4_MODE);
  requireProof(step && env.GITHUB_EVENT_NAME === 'issues', 'V44_R4_CUSTOMS_MODE_INVALID');
  const proofs = [env.G6_V44_R4_SCAN_PROOF_REF,env.G6_V44_R4_ACCEPTED_PROOF_REF,env.G6_V44_R4_HANDOFF_PROOF_REF];
  requireProof(proofs.every(p => REF.test(p || '') && p.length >= 3) && new Set(proofs).size === 3,
    'V44_R4_CUSTOMS_PRIOR_PROOFS_REQUIRED');
  const date = env.G6_V44_R4_CUSTOMS_DATE;
  requireProof(/^\d{4}-\d{2}-\d{2}$/.test(date || ''), 'V44_R4_CUSTOMS_DATE_REQUIRED');
  const me = await page.request.get('/api/auth/me', { maxRedirects: 0 }), actor = await me.json();
  requireProof(me.ok() && actor.role === step.role && UUID.test(actor.id || ''), 'V44_R4_CUSTOMS_ACTOR_INVALID');
  const completed = CUSTOMS_STEPS.indexOf(step);
  const context = { db, checkpoint, page, url, env, actor, date };
  const before = await customsSnapshot({ ...context, completed });
  if (step.role === 'admin') {
    const market = page.locator('#market');
    await market.locator('option[value="KM"]').waitFor({ state: 'attached' });
    if (await market.inputValue() !== 'KM') await humanSelect(page,market,'KM');
    const domain=page.getByRole('navigation',{name:'Domaines',exact:true}).getByRole('button',{name:'Opérations',exact:true});
    await domain.waitFor({state:'visible',timeout:25000});
    requireProof(await domain.count()===1,'V44_R4_CUSTOMS_DOMAIN_AMBIGUOUS');
    if(await domain.getAttribute('aria-current')!=='true')await humanClick(page,domain);
    const nav=page.getByRole('navigation',{name:'Rubriques du domaine',exact:true}).getByRole('button',{name:'Expéditions & douane',exact:true});
    await nav.waitFor({state:'visible',timeout:25000});
    requireProof(await nav.count()===1,'V44_R4_CUSTOMS_NAV_AMBIGUOUS');
    if(await nav.getAttribute('aria-current')!=='page')await humanClick(page,nav);
    await humanClick(page,page.getByRole('button',{name:'En douane',exact:true}));
    await page.getByRole('heading',{name:'En douane',exact:true}).waitFor();
    const reader = page.locator('[data-wform="readJourney"]');
    await humanFill(page,reader.locator('[name="reference"]'),checkpoint.shipment_ref);
    await humanClick(page,reader.locator('[data-w="readJourney"]'));
  } else await openProofPanel(page);
  await page.locator('[data-carrier-box=' + JSON.stringify(checkpoint.box_ref) + ']').waitFor({timeout:25000});
  const form = page.locator('[data-wform="' + step.kind + '"]');
  requireProof(await form.count() === 1 && (step.verb === 'create' ||
    await form.locator('[name="reference"]').inputValue() === checkpoint.shipment_ref),
    'V44_R4_CUSTOMS_FORM_SCOPE');
  const body = customsBody(step,date,orderReference(checkpoint));
  const fields = step.verb === 'create' ? {customs_reference:body.reference,shipment_date:date,cif_value_kmf:String(body.cif_value_kmf)} : body;
  for (const [field,value] of Object.entries(fields)) {
    const control = form.locator('[name="' + field + '"]');
    if (field === 'to_stage' && step.role === 'admin') requireProof(await control.inputValue() === value, 'V44_R4_CUSTOMS_RELEASE_STAGE');
    else if (field === 'to_stage') await humanSelect(page,control,value);
    else await humanFill(page,control,value);
  }
  await runtime();
  requireProof(blocked.length === 0 && isDeepStrictEqual(await customsSnapshot({...context,completed}),before),
    'V44_R4_CUSTOMS_PREWRITE_DRIFT');
  const endpoint = step.verb === 'create' ? '/api/admin/workspaces/shipping-customs/market/KM/customs/shipments' : url + '/' + step.verb;
  const response = await exactHandoverPost({ page, endpoint: BASE + endpoint,
    button:form.locator('[data-w="' + step.kind + '"]'),body,blocked });
  requireProof(response.status === (step.verb === 'create' ? 201 : 200) &&
    (step.verb === 'create' ? response.result?.shipment?.reference === body.reference
      : response.result?.reference === checkpoint.shipment_ref), 'V44_R4_CUSTOMS_HTTP_DRIFT');
  const after = await customsSnapshot({...context,completed:completed+1});
  requireProof(isDeepStrictEqual(after.physical.custody,before.physical.custody) &&
    isDeepStrictEqual(after.physical.events.slice(0,before.physical.events.length),before.physical.events) &&
    (!before.record || after.record.id === before.record.id) && blocked.length === 0, 'V44_R4_CUSTOMS_HISTORY_DRIFT');
  await runtime();
  return { verdict:'V44_R4_M01_CUSTOMS_STEP_API_PG_PASS',step:step.key,stage:after.physical.stage,
    actor_id:actor.id,checkpoint,customs:after.record,events:after.physical.events };
}

async function main(env = process.env) {
  const fresh = env.G6_V44_R4_FRESH_CHECKPOINT;
  const mode = env.G6_V44_R4_MODE || 'qualify';
  requireProof(env.GITHUB_REPOSITORY === 'SamyrFateh/komerce-backend' && env.GITHUB_ACTOR === env.GITHUB_REPOSITORY_OWNER &&
    env.NODE_ENV === 'test' && env.KOMERCE_ENV === 'staging' && env.KOMERCE_TARGET_ENV === 'staging' &&
    env.EXPECTED_RAILWAY_ENVIRONMENT === 'staging' && env.STAGING_BASE_URL === BASE &&
    ['M01','M06'].includes(env.G6_CANONICAL_SCENARIO) && env.G6_TARGET_MARKET === 'KM' && SHA.test(env.E2E_EXPECTED_DEPLOY_SHA || '') &&
    (fresh && env.GITHUB_EVENT_NAME === 'issues' && env.GITHUB_RUN_ATTEMPT === '1' &&
      (env.GITHUB_SHA === env.E2E_EXPECTED_DEPLOY_SHA || env.G6_V44_R4_RUNTIME_EQUIVALENT === '1') && (env.G6_CANONICAL_SCENARIO==='M06'&&env.R4_ISSUE_TITLE===require('./canonical/m06-staging-rehearsal-inputs').NATIVE_TITLE
        ? require('./v44-r4-run-phase').nativeM06Mode(env,mode)
        : env.R4_ISSUE_TITLE?.startsWith('[staging-op] v44-r4-fresh-'+env.G6_CANONICAL_SCENARIO+'-KM ') && require('./v44-r4-run-phase').plan(env.R4_ISSUE_TITLE).includes(mode))),
    'V44_R4_OWNER_STAGING_GUARD');
  const proofRef = env.G6_V44_R4_PROOF_REF;
  const transfer = mode === 'transition-handover';
  const carrier = mode === 'carrier-accept';
  const transport = TRANSPORT_STEPS.some(s => s.key === mode);
  const customs = CUSTOMS_STEPS.find(s => s.key === mode);
  const relayReceipt = mode === 'relay-receipt';
  const pickup = mode === 'pickup';
  const pickupReconcile = mode === 'pickup-reconcile';
  const cashStep = require('./v44-r4-cash').STEPS.find(s=>s.key===mode);
  const prequalCash = mode === 'prequalify-cash';
  requireProof(mode === 'qualify' || prequalCash || pickupReconcile || ((transport || customs || relayReceipt || pickup || cashStep) && env.GITHUB_EVENT_NAME === 'issues') || (['scan-handover', 'transition-handover', 'carrier-accept'].includes(mode) && env.GITHUB_EVENT_NAME === 'issues' &&
    REF.test(proofRef || '') && proofRef.length >= 3), 'V44_R4_MODE_OR_PROOF_INVALID');
  const forwarder = env.G6_V44_R4_FORWARDER?.trim() || '';
  const transportMode = env.G6_V44_R4_TRANSPORT_MODE;
  const scanProof = env.G6_V44_R4_SCAN_PROOF_REF;
  requireProof(!transfer || (forwarder.length >= 2 && forwarder.length <= 180 &&
    ['sea', 'air'].includes(transportMode) && REF.test(scanProof || '') && scanProof.length >= 3),
  'V44_R4_TRANSITION_INPUT_INVALID');
  requireProof(!carrier || (REF.test(scanProof || '') && scanProof.length >= 3), 'V44_R4_CARRIER_INPUT_INVALID');
  const report = JSON.parse(readFileSync(fresh || env.G6_V44_R1_REPORT, 'utf8'));
  const r1 = fresh ? checkpointFromFreshHub(report, {
    scenario_id:env.G6_CANONICAL_SCENARIO,sha: env.E2E_EXPECTED_DEPLOY_SHA, db_fingerprint: env.G6_CANONICAL_DB_FINGERPRINT,
    run_id: env.G6_V44_R4_FRESH_SOURCE_RUN,
    evidence_sha256: createHash('sha256').update(readFileSync(env.G6_V44_R4_FRESH_DEPARTURE_REPORT)).digest('hex'),
  }) : checkpointFromR1(report);
  requireProof(r1.order_id === env.G6_CANONICAL_ORDER_ID && r1.po_id === env.G6_CANONICAL_PO_ID &&
    r1.order_reference === env.G6_CANONICAL_ORDER_REFERENCE, 'V44_R4_FRESH_SCOPE_DRIFT');
  requireProof(env.G6_CANONICAL_SCENARIO!=='M06'||(!cashStep&&!prequalCash&&!pickupReconcile&&fresh&&r1.scenario_id==='M06'&&r1.quantity===3),'V44_R4_M06_MODE_SCOPE');
  const checkpoint = carrier ? { ...r1, stage: 'handed_over' } : r1;
  const db = require('../../db');
  const { chromium } = require('playwright');
  const { login } = require('./g6-hub-commitment-chromium');
  const runtime = () => attestHealthVersion({ fetchImpl: fetch, url: BASE + '/health/version', expectedSha: env.E2E_EXPECTED_DEPLOY_SHA });
  let browser;
  try {
    await runtime();
    const target = await confirmTarget({ db, env });
    requireProof(target.confirmed && target.fingerprint === report.db_fingerprint, 'V44_R4_DB_TARGET_DRIFT');
    const { rows } = await db.query('SHOW default_transaction_read_only');
    requireProof(rows[0]?.default_transaction_read_only === 'on', 'V44_R4_SQL_NOT_READ_ONLY');
    if (prequalCash) {
      // Imported Hub identity and target guard remain pinned; cash has no shipment-stage gate.
      browser=await chromium.launch({headless:true});
      const result=await require('./v44-r4-cash').prequalifyCash({db,browser,checkpoint:r1,runtime,
        destination:env.G6_V44_R4_CASH_TEST_DESTINATION_ID,login:require('./g6-canonical-forwarder-chromium').login,navigateNative});
      console.log(JSON.stringify({...result,sha:env.E2E_EXPECTED_DEPLOY_SHA,db_fingerprint:target.fingerprint,order_reference:orderReference(r1)}));
      return;
    }
    if (cashStep) {
      // Only a pre-existing, explicitly selected test destination and isolated M01
      // cash balance can be used. This records simulated staging custody facts,
      // never calls a bank, PSP or supplier and never confirms customer payment.
      const destination=env.G6_V44_R4_CASH_TEST_DESTINATION_ID;
      requireProof(UUID.test(destination||''),'V44_R4_CASH_TEST_DESTINATION_REQUIRED');
      browser=await chromium.launch({headless:true});
      const cashPilot=require('./v44-r4-cash');
      const selectedActor=cashStep.authority==='declare'?await cashPilot.selectCashActor(db,cashStep,env):
        (await cashPilot.selectCashPair(db,env))[cashStep.authority];
      const actor=await require('./g6-canonical-forwarder-chromium').login(browser,selectedActor.prefix,selectedActor.role);
      await navigateNative(actor.page,BASE+'/admin#cash','V44_R4_NATIVE_CASH_UNAVAILABLE');
      const result=await require('./v44-r4-cash').cash({...actor,db,checkpoint:r1,runtime,destination,step:cashStep,selectedActor});
      console.log(JSON.stringify({...result,sha:env.E2E_EXPECTED_DEPLOY_SHA,db_fingerprint:target.fingerprint,order_reference:orderReference(r1)}));
      return;
    }
    if (pickupReconcile) {
      const result=await reconcilePickup(db,r1);
      await runtime();
      console.log(JSON.stringify({verdict:'V44_R4_M01_PICKUP_RECONCILE_READ_ONLY',step:mode,checkpoint:r1,
        ...result,sha:env.E2E_EXPECTED_DEPLOY_SHA,db_fingerprint:target.fingerprint,order_reference:orderReference(r1),db_write:false,business_write:false}));
      return;
    }
    if (pickup) {
      const reconciled=await reconcilePickup(db,r1);
      const recovery=require('./v44-r4-pickup-credential').recoveryAllowed(env,r1);
      requireProof(recovery?require('./v44-r4-pickup-credential').recoverablePhysical(reconciled.physical):reconciled.state==='AVAILABLE_NO_SESSION','V44_R4_PICKUP_RECONCILE_REQUIRED');
      // Generate the test customer's credential in-memory via the real boutique.
      requireProof(require('./v44-r4-pickup-credential').fixtureAllowed(env,r1),'V44_R4_PICKUP_OTP_FIXTURE_GUARD');
      browser=await chromium.launch({headless:true});
      const actor=await require('./g6-canonical-forwarder-chromium').login(browser,'E2E_AGENT_RELAIS_','agent_relais');
      // Stop and discard tracing before the credential can enter the browser.
      await actor.ctx.tracing.stop().catch(()=>{});
      await navigateNative(actor.page,BASE+'/admin','V44_R4_NATIVE_PICKUP_UNAVAILABLE');
      let result,credentialReturned=false;
      try {
        result=await require('./v44-r4-pickup').pickup({...actor,db,checkpoint:r1,runtime,
          issueCredential: async row=>{
            const code=await require('./v44-r4-pickup-credential').issue({env,db,browser,row,checkpoint:r1,runtime});
            credentialReturned=true;
            return code;
          }});
      } catch(error) {
        const message=String(error?.message||'');
        throw Error(safePickupError(message,credentialReturned));
      }
      console.log(JSON.stringify({...result,sha:env.E2E_EXPECTED_DEPLOY_SHA,db_fingerprint:target.fingerprint,order_reference:orderReference(r1)}));
      return;
    }
    if (relayReceipt) {
      const proofs=[env.G6_V44_R4_SCAN_PROOF_REF,env.G6_V44_R4_ACCEPTED_PROOF_REF,env.G6_V44_R4_HANDOFF_PROOF_REF];
      const date=env.G6_V44_R4_CUSTOMS_DATE;
      requireProof(proofs.every(p=>REF.test(p||'')&&p.length>=3)&&new Set(proofs).size===3&&/^\d{4}-\d{2}-\d{2}$/.test(date||''),'V44_R4_RELAY_PRIOR_PROOFS_REQUIRED');
      browser=await chromium.launch({headless:true});
      const loginStaff=require('./g6-canonical-forwarder-chromium').login;
      const actor=await loginStaff(browser,'E2E_AGENT_RELAIS_','agent_relais');
      const admin=await loginStaff(browser,'E2E_ADMIN_','admin');
      const adminMe=await admin.page.request.get('/api/auth/me'), adminProfile=await adminMe.json();
      requireProof(adminMe.ok()&&adminProfile.role==='admin'&&UUID.test(adminProfile.id||''),'V44_R4_RELAY_ADMIN_READ_INVALID');
      await navigateNative(actor.page,BASE+'/admin','V44_R4_NATIVE_RELAY_UNAVAILABLE');
      const url='/api/admin/workspaces/shipping-customs/market/KM/international/'+encodeURIComponent(r1.shipment_ref);
      const verifyPrior=async()=>{
        requireProof(admin.blocked.length===0,'V44_R4_RELAY_ADMIN_UNEXPECTED_WRITE');
        return customsSnapshot({db,checkpoint:r1,page:admin.page,url,env,actor:adminProfile,completed:CUSTOMS_STEPS.length,date});
      };
      const result=await require('./v44-r4-relay-receipt').receipt({...actor,db,checkpoint:r1,runtime,verifyPrior,exactPost:exactHandoverPost});
      requireProof(admin.blocked.length===0,'V44_R4_RELAY_ADMIN_UNEXPECTED_WRITE');
      console.log(JSON.stringify({...result,sha:env.E2E_EXPECTED_DEPLOY_SHA,db_fingerprint:target.fingerprint,order_reference:orderReference(r1)}));
      return;
    }
    if (customs) {
      browser = await chromium.launch({ headless: true });
      const actor = customs.role === 'admin' ? await require('./g6-canonical-forwarder-chromium').login(browser,'E2E_ADMIN_','admin') : await login(browser,'E2E_AGENT_HUB_', {readOnly:true});
      const entry = new URL('/admin', BASE);
      if (customs.role === 'agent_hub') entry.hash = new URLSearchParams({shippingMarket:'KM',shipment:r1.shipment_ref}).toString();
      await navigateNative(actor.page,entry.href,'V44_R4_NATIVE_CUSTOMS_UNAVAILABLE');
      const url = '/api/admin/workspaces/shipping-customs/market/KM/international/' + encodeURIComponent(r1.shipment_ref);
      const result = await continueCustoms({env,...actor,db,checkpoint:r1,runtime,url});
      console.log(JSON.stringify({...result,sha:env.E2E_EXPECTED_DEPLOY_SHA,db_fingerprint:target.fingerprint,order_reference:orderReference(r1)}));
      return;
    }
    if (transport) {
      browser = await chromium.launch({ headless: true });
      const { page, blocked } = await require('./g6-canonical-forwarder-chromium').login(browser);
      const url = '/api/admin/workspaces/shipping-customs/market/KM/international/' + encodeURIComponent(r1.shipment_ref);
      await navigateNative(page,BASE+'/admin','V44_R4_NATIVE_TRANSPORT_UNAVAILABLE');
      const result = await continueTransport({ env, page, blocked, db, checkpoint: r1, runtime, url });
      console.log(JSON.stringify({ ...result, sha: env.E2E_EXPECTED_DEPLOY_SHA, db_fingerprint: target.fingerprint, order_reference: orderReference(r1) }));
      return;
    }
    const previousScan = transfer || carrier ? await priorScan(db, checkpoint, scanProof) : null;
    await qualifyPostgres(db, checkpoint, previousScan, transfer ? transportMode : null);
    browser = await chromium.launch({ headless: true });
    const { page, blocked } = carrier
      ? await require('./g6-canonical-forwarder-chromium').login(browser)
      : await login(browser, 'E2E_AGENT_HUB_', { readOnly: true });
    const url = '/api/admin/workspaces/shipping-customs/market/KM/international/' + encodeURIComponent(checkpoint.shipment_ref);
    const response = await page.request.get(url, { maxRedirects: 0 });
    requireProof(response.status() === 200 && blocked.length === 0, 'V44_R4_API_READ_REFUSED');
    qualifyApi(await response.json(), checkpoint, previousScan);
    const entry = new URL('/admin', BASE);
    if (!carrier) entry.hash = new URLSearchParams({ shippingMarket: 'KM', shipment: checkpoint.shipment_ref }).toString();
    await navigateNative(page,entry.href,'V44_R4_NATIVE_TRANSPORT_UNAVAILABLE');
    if (carrier) {
      const me = await page.request.get('/api/auth/me', { maxRedirects: 0 });
      const actor = await me.json();
      requireProof(me.ok() && actor.role === 'agent_transitaire' && UUID.test(actor.id || '') &&
        actor.id !== previousScan.actor_id, 'V44_R4_CARRIER_IDENTITY_INVALID');
      const form = await openCarrier(page, checkpoint);
      const accepted = await scanHandover({
        page, form, db, checkpoint, url, runtime, blocked, proofRef, scan: previousScan, actorId: actor.id,
      });
      await runtime();
      console.log(JSON.stringify({ verdict: 'V44_R4_M01_CARRIER_ACCEPTED_API_PG_PASS', accepted,
        sha: env.E2E_EXPECTED_DEPLOY_SHA, db_fingerprint: target.fingerprint, order_reference: orderReference(r1), checkpoint }));
      return;
    }
    await openProofPanel(page);
    const handover = page.locator('[data-wform="boxScan"]');
    await handover.waitFor({ timeout: 25000 });
    requireProof(await handover.locator('[name="reference"]').inputValue() === checkpoint.shipment_ref &&
      await handover.locator('[name="event_type"]').inputValue() === 'HUB_HANDOVER',
    'V44_R4_NATIVE_HANDOVER_SCOPE_DRIFT');
    await page.locator('[data-carrier-box=' + JSON.stringify(checkpoint.box_ref) + ']').waitFor({ timeout: 25000 });
    requireProof(blocked.length === 0, 'V44_R4_UNEXPECTED_UI_WRITE');
    const scan = mode === 'scan-handover'
      ? await scanHandover({ page, form: handover, db, checkpoint, url, runtime, blocked, proofRef })
      : previousScan;
    const handoff = transfer ? await transitionHandover({
      page, db, checkpoint, url, runtime, blocked, scan,
      body: { to_stage: 'handed_over', forwarder_name: forwarder, transport_mode: transportMode, proof_ref: proofRef },
    }) : null;
    if (!scan) await qualifyPostgres(db, checkpoint);
    await runtime();
    console.log(JSON.stringify({
      verdict: handoff ? 'V44_R4_M01_HUB_HANDOVER_API_PG_PASS'
        : scan ? 'V44_R4_M01_HUB_HANDOVER_SCAN_API_PG_PASS' : 'V44_R4_M01_CHECKPOINT_API_PG_READ_ONLY',
      scan, handoff, sha: env.E2E_EXPECTED_DEPLOY_SHA,
      db_fingerprint: target.fingerprint, order_reference: checkpoint.order_reference || REFERENCE, checkpoint,
    }));
  } finally {
    try { await browser?.close(); } finally { await db.pool.end(); }
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { safePickupError, reconcilePickup, classifyPickupState, navigateNative, checkpointFromR1, checkpointFromFreshHub, qualifyPostgres, qualifyApi, acceptHandoverPost, TRANSPORT_STEPS, transportBody, CUSTOMS_STEPS, customsBody };
