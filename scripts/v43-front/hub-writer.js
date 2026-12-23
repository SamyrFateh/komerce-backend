/**
 * Adaptateur d'ÉCRITURE du Hub V43 (lot C, groupe 2) : fonctions pures `W.*` qui construisent la requête d'un writer serveur EXISTANT (aucun nouvel endpoint).
 * Aucun calcul : garde (rôle, capacité, marché, grant) = serveur ; 2xx -> RELECTURE (V43HubApi.refresh), jamais de mise à jour locale ; refus = statut, `code` et message
 * du serveur tels quels. PUR = /api/purchasing ; SCAN = /api/scans ; OPS = /api/admin/workspaces/operations/market/:m.
 *   1 preparePo POST PUR/po/prepare {supplier_id, procurement_hub_ref, line_ids}   2 submitPo POST PUR/po/:id/submit {}   3 sentPo POST PUR/po/:id/sent {channel, supplier_order_id?, note?}
 *   4 authorize POST PUR/po/:id/authorize-commitment|authorize-payment {proof_ref, amount, currency}   5 confirmPo POST PUR/po/:id/confirm {supplier_order_id?, tracking_url?, tracking_number?, notes?, purchase_proof_ref?, seller_label?}
 *   6 receivePackage POST SCAN/hub/receive {reference, tracking_ref?, komerce_inbound_tag?, location_ref?}   7 receiptCheck POST OPS/supply/receipt-checks {purchase_order_id, reference, physical_confirmed, observations?} ; receiptQuality POST OPS/supply/receipts/:unit/quality {purchase_order_id, to_state}
 *   9 physicalCode POST /api/hub/physical-codes/confirm {code, code_type, product_sku_id, purchase_order_id, proof_ref}   10 issueArticleLabels POST OPS/labels/articles/:allocation/issue ; issueBoxLabel POST OPS/labels/boxes/:unit/issue {relais_id} ; printUrl = GET (ouverture de document, pas un writer)
 *   11 createBox POST OPS/boxes {reference?, workshop?}   12 boxFill|boxUnfill POST OPS/boxes/:unit/fill|unfill {allocation_id, box_reference_scan, evidence_method, evidence_code?, evidence_ref?, quantity, from_unit_id (fill)}
 *   13 boxClose POST OPS/boxes/:unit/close {box_reference_scan, weight_kg} ; boxAdvance POST …/advance {box_qr_scan, label_applied_confirmed, to_state}   14 shipmentOpen POST OPS/boxes/shipment {hub_unit_ids, reference} ; boxAttach POST …/:unit/shipment {shipment_reference} ; boxDetach POST …/:unit/detach {}
 * Sans writer, FERMÉS : réception déclarative (POST /api/purchasing/:id/receive répond 410 DECLARATIVE_RECEIVE_CLOSED, canonique = geste 6).
 */
(function (root) {
  'use strict';
  const PUR = '/api/purchasing/po/', OPS = '/api/admin/workspaces/operations/market/';
  const s = x => (x == null ? '' : String(x).trim());
  const e = encodeURIComponent;
  const list = x => (Array.isArray(x) ? x : String(x == null ? '' : x).split(/[\s,;]+/)).map(s).filter(Boolean);
  const only = (body, f, keys) => { for (const k of keys) if (s(f[k])) body[k] = s(f[k]); return body; };
  const post = (url, body) => ({ method: 'POST', url, body });
  const ops = (m, path) => OPS + e(s(m)) + '/' + path;
  const po = (id, verb) => PUR + e(s(id)) + '/' + verb;
  const preparePo = f => post(PUR + 'prepare', { supplier_id: s(f.supplier_id), procurement_hub_ref: s(f.procurement_hub_ref), line_ids: list(f.line_ids) });
  const submitPo = id => post(po(id, 'submit'), {});
  const sentPo = (id, f) => post(po(id, 'sent'), only({ channel: s(f.channel) }, f, ['supplier_order_id', 'note']));
  /** Corps connus (hub-authorization-service.decide) : {proof_ref, amount, currency}. Le montant part tel que saisi (nombre si numérique) : le serveur le valide. */
  const authorize = (id, kind, f) => post(po(id, kind === 'payment' ? 'authorize-payment' : 'authorize-commitment'),
    { proof_ref: s(f.proof_ref), amount: s(f.amount) !== '' && Number.isFinite(Number(s(f.amount).replace(',', '.'))) ? Number(s(f.amount).replace(',', '.')) : s(f.amount), currency: s(f.currency) });
  const confirmPo = (id, f) => post(po(id, 'confirm'), only({}, f, ['supplier_order_id', 'tracking_url', 'tracking_number', 'notes', 'purchase_proof_ref', 'seller_label']));
  const simulateVendor = (id, lines, scope, qualifiedSeller = null) => {
    if(scope!==undefined&&scope!=='G6-LOCAL')throw new Error('LOCAL_VENDOR_SCOPE_INVALID');
    if(qualifiedSeller!==null&&(!lines||!lines.length||!/^[a-f0-9-]{36}$/i.test(qualifiedSeller)))throw new Error('LOCAL_VENDOR_SCOPE_INVALID');
    if(qualifiedSeller!==null&&scope==='G6-LOCAL'&&(lines.length!==1||lines[0].confirmed_quantity!==1||!(lines[0].confirmed_unit_price>0)||!/^[A-Z]{3}$/.test(lines[0].confirmed_currency||'')))throw new Error('LOCAL_C04_VENDOR_CONFIRMATION_INVALID');
    const prefix=scope==='G6-LOCAL'?'LOCAL':'STAGING';
    return lines
      ? post(po(id, 'confirm'), { simulated: true, supplier_order_id: 'SIM-'+prefix+'-' + id,
        purchase_proof_ref: 'SIM-'+prefix+'-ACHAT-' + id, seller_label: 'SIMULATED-'+prefix+'-FOURNISSEUR-' + id, lines, ...(qualifiedSeller?{seller_supplier_id:qualifiedSeller,channel:scope==='G6-LOCAL'?'in_person':'other'}:{}) })
      : post(po(id, 'sent'), { simulated: true, channel: 'other', supplier_order_id: 'SIM-'+prefix+'-' + id });
  };
  const readAnomalies = id => ({method:'GET',url:po(id,'anomalies')});
  const reportAnomaly = (id,line,reason) => post(po(id,'lines/'+e(s(line))+'/anomaly'),{reason:s(reason),notify_clients:false});
  const resolveAnomaly = (id,incident,f) => post(po(id,'anomalies/'+e(s(incident))+'/resolve'),{reference:s(f.reference),action:s(f.action)});
  const receivePackage = f => post('/api/scans/hub/receive', {
    ...only({ reference: s(f.reference) }, f, ['tracking_ref', 'komerce_inbound_tag', 'location_ref']),
    ...(Array.isArray(f.contents) ? { contents: f.contents } : {}),
  });
  const readReceivable = () => ({ method: 'GET', url: '/api/scans/hub/receivable' });
  const readSupply = m => ({method:'GET',url:ops(m,'supply')});
  const readReceiptChecks = (m,id) => ({method:'GET',url:ops(m,'supply/receipt-checks')+'?'+new URLSearchParams({purchase_order_id:s(id)})});
  const receiptCheck = (m,f) => {
    if(!Array.isArray(f.observations))throw Error('Observations physiques structurées requises.');
    return post(ops(m,'supply/receipt-checks'),{purchase_order_id:s(f.purchase_order_id),reference:s(f.reference),physical_confirmed:f.physical_confirmed===true,observations:f.observations});
  };
  const supplierReturn = (m,line,f) => post(ops(m,'supply/receipt-check-lines/'+e(s(line))+'/returns'),{reference:s(f.reference),quantity:Number(f.quantity),physical_confirmed:f.physical_confirmed===true});
  const receiptQuality = (m, unit, f) => post(ops(m, 'supply/receipts/' + e(s(unit)) + '/quality'), { purchase_order_id: s(f.purchase_order_id), to_state: s(f.to_state) });
  const physicalCode = f => post('/api/hub/physical-codes/confirm', { code: s(f.code), code_type: s(f.code_type), product_sku_id: s(f.product_sku_id), purchase_order_id: s(f.purchase_order_id), proof_ref: s(f.proof_ref) });
  const issueArticleLabels = (m, allocation) => post(ops(m, 'labels/articles/' + e(s(allocation)) + '/issue'), {});
  const issueBoxLabel = (m, unit, f) => post(ops(m, 'labels/boxes/' + e(s(unit)) + '/issue'), only({}, f, ['relais_id']));
  /** Impression d'étiquettes = GET : ouverture d'un document, jamais un writer. */
  const printUrl = (m, kind, id) => ops(m, 'labels/' + (kind === 'boxes' ? 'boxes' : 'articles') + '/' + e(s(id)) + '/print');
  const resolveLabel = (m, code) => ({ method: 'GET', url: ops(m, 'labels/resolve') + '?' + new URLSearchParams({ code: s(code) }), body: undefined });
  const createBox = (m, f) => post(ops(m, 'boxes'), {
    ...only({}, f, ['reference']), ...(f?.workshop ? { workshop: only({}, f.workshop, ['relay', 'rail']) } : {}),
  });
  const moveBody = (f, withSource) => {
    const b = { allocation_id: s(f.allocation_id), box_reference_scan: s(f.box_reference_scan), evidence_method: s(f.evidence_method).toUpperCase(), quantity: s(f.quantity) === '' ? undefined : Number(s(f.quantity)) };
    if (b.quantity === undefined) delete b.quantity;
    if (withSource) b.from_unit_id = s(f.from_unit_id);
    return only(b, f, ['evidence_code', 'evidence_ref']);
  };
  const boxFill = (m, unit, f) => post(ops(m, 'boxes/' + e(s(unit)) + '/fill'), moveBody(f, true));
  const boxUnfill = (m, unit, f) => post(ops(m, 'boxes/' + e(s(unit)) + '/unfill'), moveBody(f, false));
  const boxClose = (m, unit, f) => post(ops(m, 'boxes/' + e(s(unit)) + '/close'), { box_reference_scan: s(f.box_reference_scan), weight_kg: s(f.weight_kg) === '' ? s(f.weight_kg) : Number(s(f.weight_kg).replace(',', '.')) });
  const boxAdvance = (m, unit, f) => post(ops(m, 'boxes/' + e(s(unit)) + '/advance'), { box_qr_scan: s(f.box_qr_scan), label_applied_confirmed: f.label_applied_confirmed === true, to_state: s(f.to_state) });
  const shipmentOpen = (m, f) => post(ops(m, 'boxes/shipment'), { hub_unit_ids: list(f.hub_unit_ids), ...(s(f.reference) ? { reference: s(f.reference) } : {}) });
  const boxAttach = (m, unit, f) => post(ops(m, 'boxes/' + e(s(unit)) + '/shipment'), { shipment_reference: s(f.shipment_reference) });
  const boxDetach = (m, unit) => post(ops(m, 'boxes/' + e(s(unit)) + '/detach'), {});
  /** Routes serveur existantes (garde execution.distribution.run / execution.inventory.assign) ; aucune nouvelle route. */
  const runDistribution = m => post(ops(m, 'distribution/run'), {});
  const distributeOrder = (m, reference) => post(ops(m, 'orders/' + e(s(reference)) + '/distribute'), {});
  const assignInventory = (m, itemId, parcelRef) => post(ops(m, 'inventory/items/' + e(s(itemId)) + '/assign'), { parcel_ref: s(parcelRef) });
  const boxKeys = new WeakMap();
  async function run(send, req) {
    let r;
    try {
      const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
      if (req.method === 'POST' && /^\/api\/admin\/workspaces\/operations\/market\/[^/]+\/boxes$/.test(req.url)) {
        if (!boxKeys.has(req)) boxKeys.set(req, root.crypto.randomUUID());
        headers['Idempotency-Key'] = boxKeys.get(req);
      }
      r = await send(req.url, { method: req.method, credentials: 'same-origin', headers, body: JSON.stringify(req.body) });
    }
    catch (x) { return { ok: false, status: 0, code: null, message: 'Réseau indisponible : l’opération n’a pas été confirmée.' }; }
    let j = null; try { j = await r.json(); } catch (x) { j = null; }
    if (r.ok) return { ok: true, status: r.status, data: j };
    return { ok: false, status: r.status, code: j && j.code ? j.code : null, message: j && (j.error || j.message) ? String(j.error || j.message) : 'Refusé par le serveur (' + r.status + ').' };
  }
  const api = { runDistribution, distributeOrder, assignInventory, preparePo, submitPo, sentPo, authorize, confirmPo, simulateVendor, readAnomalies, reportAnomaly, resolveAnomaly, receivePackage, readReceivable, readSupply, readReceiptChecks, receiptCheck, supplierReturn, receiptQuality, physicalCode, issueArticleLabels, issueBoxLabel, printUrl, resolveLabel, createBox, boxFill, boxUnfill, boxClose, boxAdvance, shipmentOpen, boxAttach, boxDetach, run };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43HubWriter = api;
})(typeof window !== 'undefined' ? window : globalThis);
