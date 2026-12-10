/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Lot C V43 : adaptateurs d'écriture purs W.* d'Expéditions & douane et du Comptoir Relais. Payload EXACT envoyé (méthode, route, corps), refus du serveur rendu tel quel,
 * réseau coupé = opération non confirmée ; aucun calcul, aucun champ non saisi. Les formulaires n'existent que dans « Autres actions » et sans balise form (CSP).
 * @komerce-arch v43-front
 */
'use strict';
const S = require('../../scripts/v43-front/shipping-writer.js');
const R = require('../../scripts/v43-front/relay-writer.js');
const SH = '/api/admin/workspaces/shipping-customs/market/KM';
const OP = '/api/admin/workspaces/operations/market/KM';
const reply = (status, json) => jest.fn(async () => ({ ok: status < 400, status, json: async () => json }));

describe('W expéditions', () => {
  test('boxScan : corps exact, confirmed vrai seulement si coché, preuve omise si vide', () => {
    expect(S.boxScan('KM', 'INT 1', { event_type: 'hub_handover', qr_code: ' KB-1 ', confirmed: true, proof_ref: 'P1' }))
      .toEqual({ method: 'POST', url: SH + '/international/INT%201/box-scan', body: { event_type: 'HUB_HANDOVER', qr_code: 'KB-1', confirmed: true, proof_ref: 'P1' } });
    expect(S.boxScan('KM', 'I', { event_type: 'CARRIER_LOADED', qr_code: 'x' }).body).toEqual({ event_type: 'CARRIER_LOADED', qr_code: 'x', confirmed: false });
  });
  test('C15 et C17 transmettent uniquement les champs du geste', () => {
    const fields = { forwarder_name: ' Transit Pro ', transport_mode: 'sea', container_sealed: true, proof_ref: 'P1' };
    expect(S.transition('KM', 'I', { ...fields, to_stage: 'handed_over' }).body).toEqual({
      to_stage: 'handed_over', forwarder_name: 'Transit Pro', transport_mode: 'sea', proof_ref: 'P1'
    });
    expect(S.transition('KM', 'I', { ...fields, to_stage: 'in_transit' }).body).toEqual({
      to_stage: 'in_transit', container_sealed: true, proof_ref: 'P1'
    });
    expect(S.tracking('KM', 'I / 1', { ...fields, tracking_reference: ' T1 ', container_reference: '', bill_of_lading_ref: ' B1 ' })).toEqual({
      method: 'POST', url: SH + '/international/I%20%2F%201/tracking',
      body: { tracking_reference: 'T1', bill_of_lading_ref: 'B1', proof_ref: 'P1' }
    });
  });
  test('transition et confirmTransit', () => {
    expect(S.transition('KM', 'I', { to_stage: 'in_transit', proof_ref: '' })).toEqual({ method: 'POST', url: SH + '/international/I/transition', body: { to_stage: 'in_transit' } });
    expect(S.transition('KM', 'I', { to_stage: 'arrived', proof_ref: 'Q' }).body).toEqual({ to_stage: 'arrived', proof_ref: 'Q' });
    expect(S.confirmTransit('KM', 'P-1', { notes: 'RAS' })).toEqual({ method: 'POST', url: SH + '/parcels/P-1/confirm-transit', body: { notes: 'RAS' } });
    expect(S.confirmTransit('KM', 'P-1', {}).body).toEqual({});
  });
  test('run : 2xx -> ok ; refus -> statut, code et message du serveur ; réseau -> non confirmé', async () => {
    const req = S.confirmTransit('KM', 'P-1', {});
    const send = reply(201, { ok: true });
    expect(await S.run(send, req)).toEqual({ ok: true, status: 201, data: { ok: true } });
    expect(send).toHaveBeenCalledWith(req.url, expect.objectContaining({ method: 'POST', body: '{}', credentials: 'same-origin' }));
    expect(await S.run(reply(409, { error: 'Étape non scannée', code: 'CUSTODY_PREREQUISITE_MISSING' }), req)).toEqual({ ok: false, status: 409, code: 'CUSTODY_PREREQUISITE_MISSING', message: 'Étape non scannée' });
    expect((await S.run(jest.fn(async () => { throw new Error('x'); }), req)).ok).toBe(false);
  });
});

describe('W relais', () => {
  test('receiveShipment : champs renseignés seulement, booléens vrais seulement, étiquettes découpées', () => {
    expect(R.receiveShipment('KM', 'EXP-1', { scanned_labels: 'A1\nB2, C3', box_reference: '', confirm_whole_shipment: false, close_with_gap: true, proof_ref: ' PR ' }))
      .toEqual({ method: 'POST', url: OP + '/relay-shipments/EXP-1/receive', body: { scanned_labels: ['A1', 'B2', 'C3'], close_with_gap: true, proof_ref: 'PR' } });
    expect(R.receiveShipment('KM', 'EXP-1', { box_reference: 'KB-1', declare_unreceived: true }).body).toEqual({ scanned_labels: [], box_reference: 'KB-1', declare_unreceived: true });
    expect(R.receiveShipment('KM', 'EXP-1', { confirm_whole_shipment: true, declare_unreceived: true, proof_ref: 'PR' }).body).toEqual({ scanned_labels: [], confirm_whole_shipment: true, declare_unreceived: true, proof_ref: 'PR' });
    expect(R.receiveShipment('KM', 'EXP-1', { confirm_whole_shipment: true }).body).toEqual({ confirm_whole_shipment: true });
  });
  test('receiveParcel, session de retrait V35, confirmCash : routes et corps exacts ; plus de circuit hérité scans/collect', () => {
    expect(R.receiveParcel('KM', 'P-1', { reason: 'other', note: 'qr abîmé' })).toEqual({ method: 'POST', url: OP + '/parcels/P-1/receive', body: { reason: 'other', note: 'qr abîmé' } });
    expect(R.receiveParcel('KM', 'P-1', { reason: 'offline', note: '' }).body).toEqual({ reason: 'offline' });
    expect(R.receiveLocalOrder('order-1', ' preuve physique ')).toEqual({method:'POST',url:'/api/orders/order-1/local-relay-receipt',body:{physical_received:true,note:'preuve physique'}});
    expect(R.sessionOpen({ credential: ' tok ' })).toEqual({ method: 'POST', url: '/api/pickup/client-session/open', body: { credential: 'tok' } });
    expect(R.sessionScan('s-1', { code: 'ART-1' })).toEqual({ method: 'POST', url: '/api/pickup/client-session/s-1/scan', body: { code: 'ART-1' } });
    expect(R.sessionConfirm('s-1')).toEqual({ method: 'POST', url: '/api/pickup/client-session/s-1/confirm', body: {} });
    expect(R.collect).toBeUndefined();
    expect(require('fs').readFileSync(require.resolve('../../scripts/v43-front/relay-writer.js'), 'utf8').replace(/\/\*[\s\S]*?\*\//, '')).not.toMatch(/scans\/collect|pickup_code/);
    expect(R.confirmCash('KM', 'ORD-1')).toEqual({ method: 'POST', url: OP + '/orders/ORD-1/confirm-cash', body: {} });
  });
  test('run : refus du serveur tel quel (403, 409, 429) ; message de repli neutre sans corps', async () => {
    const req = R.sessionScan('s-1', { code: 'x' });
    for (const [st, code] of [[403, 'FORBIDDEN'], [409, 'PICKUP_CODE_INVALID'], [429, 'PICKUP_SESSION_AGENT_LOCKED']]) expect(await R.run(reply(st, { code, message: 'm' + st }), req)).toEqual({ ok: false, status: st, code, message: 'm' + st });
    expect(await R.run(jest.fn(async () => ({ ok: false, status: 500, json: async () => { throw new Error('x'); } })), req)).toEqual({ ok: false, status: 500, code: null, message: 'Refusé par le serveur (500).' });
  });
});
describe('formulaires', () => {
  test('aucune balise form ni gestionnaire inline (CSP) ; Relais : gestes réservés à l\'agent relais', () => {
    const SV = require('../../scripts/v43-front/shipping-views.js'), RV = require('../../scripts/v43-front/relay-views.js');
    const g = SV.gestures({ role: 'admin', transit: { ready: [{ parcel: 'P-1' }], inTransit: [] }, customs: null });
    const r = RV.gestures('tri', { canScan: true, kombox: { markets: { KM: { shipments: [{ reference: 'EXP-1', receivable: true }] } } }, workspace: { markets: {} }, orders: [] });
    for (const h of [g, r, RV.gestures('pickup', { canScan: true, orders: [{ ref: 'O1', rail: 'cash', market: 'KM' }] })]) expect(h).not.toMatch(/<form|\son\w+=/);
    expect(g).toContain('data-w="boxScan"'); expect(r).toContain('value="KM|EXP-1"'); expect(RV.gestures('tri', { canScan: false })).toBe('');
  });
});

test('la création, le lien et le constat à zéro utilisent les autorités douane distinctes', () => {
  expect(S.createCustoms('KM', { customs_reference: 'D-77', shipment_date: '2026-12-05', cif_value_kmf: '500' }))
    .toEqual({ method: 'POST', url: SH + '/customs/shipments', body: { reference: 'D-77', shipment_date: '2026-12-05', cif_value_kmf: 500, parcel_refs: [] } });
  expect(S.linkCustoms('KM', 'INT-77', { customs_reference: 'D-77', proof_ref: 'P1' }))
    .toEqual({ method: 'POST', url: SH + '/international/INT-77/link-customs', body: { customs_reference: 'D-77', proof_ref: 'P1' } });
  expect(S.customsAmount('KM', 'INT-77', { amount_kmf: '0', proof_ref: 'P2' }))
    .toEqual({ method: 'POST', url: SH + '/international/INT-77/customs-amount', body: { amount_kmf: '0', proof_ref: 'P2' } });
});
