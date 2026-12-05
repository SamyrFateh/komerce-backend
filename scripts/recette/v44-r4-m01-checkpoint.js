/** @komerce-arch-lite
 * @role v44-r4-m01-checkpoint
 * @domain logistics
 * @layer test
 * @owner backend-core
 * @purpose Qualify the exact R1 M01 checkpoint and attest the Hub scan and handover through V44.
 * @db-read orders, order_items, markets, purchase_orders, purchase_lines, hub_purchase_allocations, hub_box_effective_placements, hub_physical_units, international_shipments, international_shipment_hub_units, parcels, parcel_items, parcel_events, international_shipment_events, hub_box_custody_scans, international_shipment_relay_receipts, hub_scan_labels, cash_collections, cash_confirmation_controls
 * @db-write none
 * @impact-areas logistics, staging-only
 */
'use strict';

const { isDeepStrictEqual } = require('node:util');
const { readFileSync } = require('node:fs');
const { confirmTarget } = require('./target-guard');
const { attestHealthVersion } = require('./canonical/health-read-only-retry');
const { resolveOrderItemTransportRail } = require('../../services/transport-pricing');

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

async function qualifyPostgres(db, checkpoint, scan = null, transportMode = null) {
  const handed = checkpoint.stage === 'handed_over';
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
        AND oi.fulfillment_source = 'IMPORT' AND oi.quantity = 1 AND po.status = 'hub_received'
        AND b.unit_type = 'MARKET_PARCEL' AND b.state = 'DISPATCHED' AND s.stage = $12 AND s.hub_draft IS TRUE
        AND p.status = $13 AND pi.qty_shipped = $14
        AND (SELECT count(*) FROM international_shipment_hub_units l WHERE l.shipment_id = s.id) = 1
        AND (SELECT count(*) FROM hub_box_effective_placements e WHERE e.box_unit_id = b.id) = 1
        AND (SELECT count(*) FROM order_items i WHERE i.order_id = o.id) = 1
        AND (SELECT count(*) FROM cash_collections c WHERE c.order_id = o.id) = 1
        AND (SELECT count(*) FROM cash_confirmation_controls c WHERE c.order_id = o.id AND c.state = 'CONFIRMED') = 1
        AND (SELECT count(*) FROM hub_box_custody_scans c WHERE c.shipment_id = s.id OR c.box_unit_id = b.id)
          = CASE WHEN $10::text IS NULL THEN 0 ELSE 1 END
        AND ($10::text IS NULL OR EXISTS (
          SELECT 1 FROM hub_box_custody_scans c WHERE c.shipment_id = s.id AND c.box_unit_id = b.id
            AND c.event_type = 'HUB_HANDOVER' AND c.proof_ref = $10 AND c.actor_id = $11::uuid
        ))
        AND NOT EXISTS (SELECT 1 FROM international_shipment_relay_receipts r WHERE r.shipment_id = s.id)`,
    [checkpoint.order_id, checkpoint.po_id, checkpoint.box_id, checkpoint.shipment_id, checkpoint.allocation_id,
      checkpoint.parcel_id, REFERENCE, checkpoint.box_ref, checkpoint.shipment_ref, scan?.proof_ref ?? null, scan?.actor_id ?? null, checkpoint.stage, handed ? 'shipped' : 'preparation', handed ? 1 : 0],
  );
  requireProof(rows.length === 1 && Number(rows[0].quantity) === 1, 'V44_R4_PG_CHECKPOINT_DRIFT');
  if (transportMode) requireProof(({ SEA_STANDARD: 'sea', AIR_EXPRESS: 'air' })[resolveOrderItemTransportRail(rows[0].requested_transport_rail || null)] === transportMode, 'V44_R4_EFFECTIVE_RAIL_DRIFT');
}

function qualifyApi(result, checkpoint, scan, accepted) {
  const shipment = result?.shipment;
  const boxes = result?.box_journey?.boxes;
  const units = result?.hub_units;
  const contents = units?.[0]?.contents;
  requireProof(shipment?.id === checkpoint.shipment_id && shipment.reference === checkpoint.shipment_ref &&
    shipment.stage === checkpoint.stage && Array.isArray(units) && units.length === 1 &&
    units[0].unit_id === checkpoint.box_id && units[0].reference === checkpoint.box_ref &&
    units[0].state === checkpoint.box_state && Array.isArray(contents) && contents.length === 1 &&
    contents[0].order_ref === REFERENCE && contents[0].purchase_order_id === checkpoint.po_id &&
    contents[0].quantity === 1 && Array.isArray(boxes) && boxes.length === 1 &&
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
    row.transport_mode === body.transport_mode && row.parcel_status === 'shipped' && Number(row.qty_shipped) === 1 &&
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

async function main(env = process.env) {
  requireProof(env.GITHUB_REPOSITORY === 'SamyrFateh/komerce-backend' && env.GITHUB_ACTOR === env.GITHUB_REPOSITORY_OWNER &&
    env.NODE_ENV === 'test' && env.KOMERCE_ENV === 'staging' && env.KOMERCE_TARGET_ENV === 'staging' &&
    env.EXPECTED_RAILWAY_ENVIRONMENT === 'staging' && env.STAGING_BASE_URL === BASE &&
    env.G6_CANONICAL_SCENARIO === 'M01' && env.G6_TARGET_MARKET === 'KM' && SHA.test(env.E2E_EXPECTED_DEPLOY_SHA || '') &&
    env.G6_CANONICAL_ORDER_ID === ORDER && env.G6_CANONICAL_PO_ID === PO, 'V44_R4_OWNER_STAGING_GUARD');
  const mode = env.G6_V44_R4_MODE || 'qualify';
  const proofRef = env.G6_V44_R4_PROOF_REF;
  const transfer = mode === 'transition-handover';
  const carrier = mode === 'carrier-accept';
  requireProof(mode === 'qualify' || (['scan-handover', 'transition-handover', 'carrier-accept'].includes(mode) && env.GITHUB_EVENT_NAME === 'issues' &&
    REF.test(proofRef || '') && proofRef.length >= 3), 'V44_R4_MODE_OR_PROOF_INVALID');
  const forwarder = env.G6_V44_R4_FORWARDER?.trim() || '';
  const transportMode = env.G6_V44_R4_TRANSPORT_MODE;
  const scanProof = env.G6_V44_R4_SCAN_PROOF_REF;
  requireProof(!transfer || (forwarder.length >= 2 && forwarder.length <= 180 &&
    ['sea', 'air'].includes(transportMode) && REF.test(scanProof || '') && scanProof.length >= 3),
  'V44_R4_TRANSITION_INPUT_INVALID');
  requireProof(!carrier || (REF.test(scanProof || '') && scanProof.length >= 3), 'V44_R4_CARRIER_INPUT_INVALID');
  const report = JSON.parse(readFileSync(env.G6_V44_R1_REPORT, 'utf8'));
  const r1 = checkpointFromR1(report);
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
    const navigation = await page.goto(entry.href, { waitUntil: 'domcontentloaded' });
    requireProof(navigation?.status() === 200 && navigation.headers()['x-admin-generation'] === 'v44-r0',
      'V44_R4_NATIVE_TRANSPORT_UNAVAILABLE');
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
        sha: env.E2E_EXPECTED_DEPLOY_SHA, db_fingerprint: target.fingerprint, order_reference: REFERENCE, checkpoint }));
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
      db_fingerprint: target.fingerprint, order_reference: REFERENCE, checkpoint,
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

module.exports = { checkpointFromR1, qualifyPostgres, qualifyApi, acceptHandoverPost };
