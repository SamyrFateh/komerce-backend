/**
 * Adaptateur d'ÉCRITURE du Comptoir Relais V43 (lot C) : fonctions pures `W.*` qui construisent la requête d'un writer serveur EXISTANT (aucun nouvel endpoint), à côté des lecteurs `E.*`
 * (relay-reader.js). Le rendu n'appelle que `W.*`. Aucun calcul : garde (rôle, capacité, marché physique, attestation) = serveur ; 2xx -> RELECTURE du module, jamais de mise à jour locale ;
 * refus = statut, `code` et message du serveur tels quels. Routes :
 *   receiveShipment POST /api/admin/workspaces/operations/market/:m/relay-shipments/:ref/receive {scanned_labels | box_reference/confirm_whole_shipment/close_with_gap/declare_unreceived, proof_ref?}
 *   receiveParcel   POST …/operations/market/:m/parcels/:ref/receive {reason, note?}  (confirmation manuelle ; colis local seulement, sinon 409 serveur)
 *   sessionOpen     POST /api/pickup/client-session/open {credential} ; sessionScan POST …/:id/scan {code} ; sessionConfirm POST …/:id/confirm {}
 *   Remise client (geste 23, doctrine V35) = SESSION de retrait uniquement : open, un scan par article, confirm. Le circuit hérité POST /api/scans/collect {pickup_code} n'est plus utilisé.
 *   confirmCash     POST …/operations/market/:m/orders/:ref/confirm-cash {}
 */
(function (root) {
  'use strict';
  const OPS = '/api/admin/workspaces/operations/market/';
  const s = x => (x == null ? '' : String(x).trim());
  const e = encodeURIComponent;
  const ops = (m, kind, ref, verb) => OPS + e(s(m)) + '/' + kind + '/' + e(s(ref)) + '/' + verb;
  const codes = x => (Array.isArray(x) ? x : String(x == null ? '' : x).split(/[\s,;]+/)).map(s).filter(Boolean);
  /** Attestation de réception d'une expédition : seuls les champs renseignés partent ; les booléens ne partent que vrais (le serveur arbitre les combinaisons). */
  function receiveShipment(market, ref, f) {
    const body = {}, labels = codes(f.scanned_labels);
    // Le contrat scan attend [] explicitement pour une non-réception déclarée, sinon il bascule vers lines[].
    if (labels.length || f.declare_unreceived === true) body.scanned_labels = labels;
    if (s(f.box_reference)) body.box_reference = s(f.box_reference);
    for (const k of ['confirm_whole_shipment', 'close_with_gap', 'declare_unreceived']) if (f[k] === true) body[k] = true;
    if (s(f.proof_ref)) body.proof_ref = s(f.proof_ref);
    return { method: 'POST', url: ops(market, 'relay-shipments', ref, 'receive'), body };
  }
  const receiveParcel = (market, ref, f) => ({ method: 'POST', url: ops(market, 'parcels', ref, 'receive'), body: s(f.note) ? { reason: s(f.reason), note: s(f.note) } : { reason: s(f.reason) } });
  const receiveLocalOrder = (id, note) => ({ method: 'POST', url: '/api/orders/' + e(s(id)) + '/local-relay-receipt', body: { physical_received: true, note: s(note) } });
  const sessionOpen = f => ({ method: 'POST', url: '/api/pickup/client-session/open', body: { credential: s(f.credential), ...(s(f.relais_id) ? { relais_id: s(f.relais_id) } : {}) } });
  const sessionScan = (id, f) => ({ method: 'POST', url: '/api/pickup/client-session/' + e(s(id)) + '/scan', body: { code: s(f.code) } });
  const sessionConfirm = id => ({ method: 'POST', url: '/api/pickup/client-session/' + e(s(id)) + '/confirm', body: {} });
  /** Relecture de l'état de session (GET, #5406 : compteurs par commande, aucun identifiant client). */
  const sessionRead = id => ({ method: 'GET', url: '/api/pickup/client-session/' + e(s(id)), body: undefined });
  const sessionCancel = id => ({ method: 'POST', url: '/api/pickup/client-session/' + e(s(id)) + '/cancel', body: {} });
    const confirmCash = (market, ref) => ({ method: 'POST', url: ops(market, 'orders', ref, 'confirm-cash'), body: {} });
  async function run(send, req) {
    let r;
    try { r = await send(req.url, { method: req.method, credentials: 'same-origin', headers: req.method === 'GET' ? { Accept: 'application/json' } : { 'Content-Type': 'application/json', Accept: 'application/json' }, body: req.method === 'GET' ? undefined : JSON.stringify(req.body) }); }
    catch (x) { return { ok: false, status: 0, code: null, message: 'Réseau indisponible : l’opération n’a pas été confirmée.' }; }
    let j = null; try { j = await r.json(); } catch (x) { j = null; }
    if (r.ok) return { ok: true, status: r.status, data: j };
    return { ok: false, status: r.status, code: j && j.code ? j.code : null, ...(j && Number(j.retry_after_min) > 0 ? { retryAfterMin: Number(j.retry_after_min) } : {}), message: j && (j.error || j.message) ? String(j.error || j.message) : 'Refusé par le serveur (' + r.status + ').' };
  }
  const api = { receiveShipment, receiveParcel, receiveLocalOrder, sessionOpen, sessionScan, sessionConfirm, sessionCancel, sessionRead, confirmCash, run };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43RelayWriter = api;
})(typeof window !== 'undefined' ? window : globalThis);
