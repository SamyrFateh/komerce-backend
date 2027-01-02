/**
 * Adaptateur d'ÉCRITURE d'Expéditions & douane V43 (lot C) : fonctions pures `W.*` qui construisent la requête d'un writer serveur EXISTANT (aucun nouvel endpoint),
 * à côté des lecteurs `E.*` (shipping-reader.js). Le rendu n'appelle que `W.*`. Aucun calcul, aucune règle métier côté front : la garde (rôle, capacité, étape) est celle du serveur ;
 * une réponse 2xx est suivie d'une RELECTURE (GET du module), jamais d'une mise à jour locale ; un refus rend le statut, le `code` et le message du serveur tels quels.
 * Routes (routes/admin-shipping-customs-workspace.js) :
 *   boxScan        POST …/market/:m/international/:ref/box-scan   {event_type, qr_code, confirmed:true, proof_ref}  (hub-box-custody-scans.confirmBoxScan)
 *   transition     POST …/market/:m/international/:ref/transition {to_stage, proof_ref?, forwarder_name?, transport_mode?, container_sealed?}
 *   tracking       POST …/market/:m/international/:ref/tracking   {proof_ref?, tracking_reference?, container_reference?, bill_of_lading_ref?}
 *   confirmTransit POST …/market/:m/parcels/:ref/confirm-transit  {notes?}
 */
(function (root) {
  'use strict';
  const WS = '/api/admin/workspaces/shipping-customs/market/';
  const s = x => (x == null ? '' : String(x).trim());
  const url = (market, kind, ref, verb) => WS + encodeURIComponent(s(market)) + '/' + kind + '/' + encodeURIComponent(s(ref)) + '/' + verb;
  const withProof = (body, f) => { if (s(f.proof_ref)) body.proof_ref = s(f.proof_ref); return body; };
  /** Scan d'un carton (HUB_HANDOVER, CARRIER_ACCEPTED, CARRIER_LOADED) ; `confirmed` n'est vrai que si la case a été cochée. */
  function boxScan(market, ref, f) {
    const body = withProof({ event_type: s(f.event_type).toUpperCase(), qr_code: s(f.qr_code), confirmed: f.confirmed === true }, f);
    if (body.event_type === 'CARRIER_DEPARTED' && f.container_sealed === true) body.container_sealed = true;
    return { method: 'POST', url: url(market, 'international', ref, 'box-scan'), body };
  }
  function transition(market, ref, f) {
    const body = withProof({ to_stage: s(f.to_stage) }, f);
    if (body.to_stage === 'handed_over') {
      if (s(f.forwarder_name)) body.forwarder_name = s(f.forwarder_name);
      if (s(f.transport_mode)) body.transport_mode = s(f.transport_mode);
    }
    if (body.to_stage === 'in_transit' && f.container_sealed === true) body.container_sealed = true;
    return { method: 'POST', url: url(market, 'international', ref, 'transition'), body };
  }
  function tracking(market, ref, f) {
    const body = withProof({}, f);
    for (const field of ['tracking_reference', 'container_reference', 'bill_of_lading_ref']) {
      if (s(f[field])) body[field] = s(f[field]);
    }
    return { method: 'POST', url: url(market, 'international', ref, 'tracking'), body };
  }
  const confirmTransit = (market, ref, f) => ({ method: 'POST', url: url(market, 'parcels', ref, 'confirm-transit'), body: s(f && f.notes) ? { notes: s(f.notes) } : {} });
  /** Retenue / mainlevée douane : routes serveur existantes (hub.supervise prouvée sur le marché pour le responsable de marché). */
  const holdCustoms = (market, ref, f) => ({ method: 'POST', url: WS + encodeURIComponent(s(market)) + '/customs/shipments/' + encodeURIComponent(s(ref)) + '/hold', body: { reason: s(f.reason) } });
  const releaseCustoms = (market, ref, f) => ({ method: 'POST', url: WS + encodeURIComponent(s(market)) + '/customs/shipments/' + encodeURIComponent(s(ref)) + '/release', body: s(f && f.note) ? { note: s(f.note) } : {} });
  const createCustoms = (market, f) => ({
    method: 'POST', url: WS + encodeURIComponent(s(market)) + '/customs/shipments',
    body: { ...(s(f.customs_reference) ? { reference: s(f.customs_reference) } : {}), shipment_date: s(f.shipment_date), ...(f.cif ? { cif_value: s(f.cif.amount), currency: s(f.cif.currency) } : { cif_value_kmf: Number(f.cif_value_kmf) }), parcel_refs: [] },
  });
  const linkCustoms = (market, ref, f) => ({
    method: 'POST', url: url(market, 'international', ref, 'link-customs'),
    body: withProof({ customs_reference: s(f.customs_reference) }, f),
  });
  const customsAmount = (market, ref, f) => ({
    method: 'POST', url: url(market, 'international', ref, 'customs-amount'),
    body: withProof(f.duties ? { amount: s(f.duties.amount), currency: s(f.duties.currency) } : { amount_kmf: s(f.amount_kmf) }, f),
  });
  /** Envoi : `send(url, init)` = fetch. Aucun effet local ; refus = { ok:false, status, code, message } du serveur. */
  async function run(send, req) {
    let r;
    try { r = await send(req.url, { method: req.method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(req.body) }); }
    catch (e) { return { ok: false, status: 0, code: null, message: 'Réseau indisponible : l’opération n’a pas été confirmée.' }; }
    let j = null; try { j = await r.json(); } catch (e) { j = null; }
    if (r.ok) return { ok: true, status: r.status, data: j };
    return { ok: false, status: r.status, code: j && j.code ? j.code : null, message: j && (j.error || j.message) ? String(j.error || j.message) : 'Refusé par le serveur (' + r.status + ').' };
  }
  const api = { boxScan, transition, tracking, confirmTransit, holdCustoms, releaseCustoms, createCustoms, linkCustoms, customsAmount, run };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43ShippingWriter = api;
})(typeof window !== 'undefined' ? window : globalThis);
