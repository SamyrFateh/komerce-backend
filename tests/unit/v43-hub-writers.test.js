/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Lot C V43 groupe 2 : adaptateurs d'écriture purs W.* du Hub (gestes 1-7, 9-14). Payload EXACT (méthode, route, corps), refus du serveur tel quel, réseau coupé = non confirmé,
 * impression = GET (jamais un writer), formulaires sans balise form (CSP), gestes réservés à l'agent Hub, gestes fermés listés, identifiants lus sur les champs serveur.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const W = require('../../scripts/v43-front/hub-writer.js');
const V = require('../../scripts/v43-front/hub-views.js');
const A = require('../../scripts/v43-front/hub-adapter.js');
const OP = '/api/admin/workspaces/operations/market/KM';
const post = (url, body) => ({ method: 'POST', url, body });
const reply = (status, json) => jest.fn(async () => ({ ok: status < 400, status, json: async () => json }));

describe('W Hub : requêtes exactes', () => {
  test('achats 1-5', () => {
    expect(W.preparePo({ supplier_id: ' S1 ', procurement_hub_ref: 'H1', line_ids: 'L1\nL2, L3' })).toEqual(post('/api/purchasing/po/prepare', { supplier_id: 'S1', procurement_hub_ref: 'H1', line_ids: ['L1', 'L2', 'L3'] }));
    expect(W.submitPo('PO 1')).toEqual(post('/api/purchasing/po/PO%201/submit', {}));
    expect(W.sentPo('P', { channel: 'email', supplier_order_id: '', note: 'n' }).body).toEqual({ channel: 'email', note: 'n' });
    expect(W.authorize('P', 'commitment', { proof_ref: 'R', amount: '12,5', currency: 'EUR' })).toEqual(post('/api/purchasing/po/P/authorize-commitment', { proof_ref: 'R', amount: 12.5, currency: 'EUR' }));
    expect(W.authorize('P', 'payment', { proof_ref: 'R', amount: 'abc', currency: 'EUR' })).toEqual(post('/api/purchasing/po/P/authorize-payment', { proof_ref: 'R', amount: 'abc', currency: 'EUR' }));
    expect(W.confirmPo('P', { supplier_order_id: 'S', tracking_number: '', notes: 'x' })).toEqual(post('/api/purchasing/po/P/confirm', { supplier_order_id: 'S', notes: 'x' }));
  });
  test('le fournisseur simulé reste interne et confirme les lignes explicites', () => {
    expect(W.simulateVendor('P')).toEqual(post('/api/purchasing/po/P/sent', {
      simulated: true, channel: 'other', supplier_order_id: 'SIM-STAGING-P',
    }));
    const lines = [{ purchase_line_id: 'L1', confirmed_quantity: 1 }];
    expect(W.simulateVendor('P', lines)).toEqual(post('/api/purchasing/po/P/confirm', {
      simulated: true, supplier_order_id: 'SIM-STAGING-P', purchase_proof_ref: 'SIM-STAGING-ACHAT-P',
      seller_label: 'SIMULATED-STAGING-FOURNISSEUR-P', lines,
    }));
  });
  test('réception 6-7, codes physiques 9', () => {
    expect(W.receivePackage({ reference: ' R ', tracking_ref: '', komerce_inbound_tag: 'T' })).toEqual(post('/api/scans/hub/receive', { reference: 'R', komerce_inbound_tag: 'T' }));
    const contents = [{ purchase_order_id: 'P', product_sku_id: 'SKU', quantity: 1, evidence_method: 'MANUAL', evidence_ref: 'PREUVE' }];
    expect(W.receivePackage({ reference: 'R', contents })).toEqual(post('/api/scans/hub/receive', { reference: 'R', contents }));
    expect(W.readReceivable()).toEqual({ method: 'GET', url: '/api/scans/hub/receivable' });
    const observations=[{product_sku_id:'SKU',received_quantity:2,rejected_quantity:1,quantity_confirmed:true,evidence_method:'SCAN',evidence_code:'QR'}];
    expect(W.receiptCheck('KM',{purchase_order_id:'P',reference:'R',physical_confirmed:true,observations})).toEqual(post(OP+'/supply/receipt-checks',{purchase_order_id:'P',reference:'R',physical_confirmed:true,observations}));
    expect(()=>W.receiptCheck('KM',{observations:'texte'})).toThrow(/structurées/);
    expect(W.readSupply('KM')).toEqual({method:'GET',url:OP+'/supply'});
    expect(W.readReceiptChecks('KM','P')).toEqual({method:'GET',url:OP+'/supply/receipt-checks?purchase_order_id=P'});
    expect(W.receiptQuality('KM', 'U', { purchase_order_id: 'P', to_state: 'QUALITY_CHECKED' })).toEqual(post(OP + '/supply/receipts/U/quality', { purchase_order_id: 'P', to_state: 'QUALITY_CHECKED' }));
    expect(W.physicalCode({ code: 'C', code_type: 'EAN_GTIN', product_sku_id: 'K', purchase_order_id: 'P', proof_ref: 'R' })).toEqual(post('/api/hub/physical-codes/confirm', { code: 'C', code_type: 'EAN_GTIN', product_sku_id: 'K', purchase_order_id: 'P', proof_ref: 'R' }));
  });
  test('étiquettes 10 : émission = writer, impression = GET sans corps', () => {
    expect(W.issueArticleLabels('KM', 'AL')).toEqual(post(OP + '/labels/articles/AL/issue', {}));
    expect(W.issueBoxLabel('KM', 'U', { relais_id: 'RL' })).toEqual(post(OP + '/labels/boxes/U/issue', { relais_id: 'RL' }));
    expect(W.printUrl('KM', 'boxes', 'U')).toBe(OP + '/labels/boxes/U/print');
    expect(W.printUrl('KM', 'articles', 'A')).toBe(OP + '/labels/articles/A/print');
    expect(W.print).toBeUndefined();
  });
  test('KOMBOX 11-14', () => {
    expect(W.createBox('KM', { reference: '' })).toEqual(post(OP + '/boxes', {}));
    expect(W.boxFill('KM', 'U', { allocation_id: 'A', box_reference_scan: 'KB', evidence_method: 'scan', evidence_code: 'E', quantity: '2', from_unit_id: 'F' }))
      .toEqual(post(OP + '/boxes/U/fill', { allocation_id: 'A', box_reference_scan: 'KB', evidence_method: 'SCAN', quantity: 2, from_unit_id: 'F', evidence_code: 'E' }));
    expect(W.boxUnfill('KM', 'U', { allocation_id: 'A', box_reference_scan: 'KB', evidence_method: 'MANUAL', evidence_ref: 'M', from_unit_id: 'IGNORE' }).body).toEqual({ allocation_id: 'A', box_reference_scan: 'KB', evidence_method: 'MANUAL', evidence_ref: 'M' });
    expect(W.boxClose('KM', 'U', { box_reference_scan: 'KB', weight_kg: '12,5' })).toEqual(post(OP + '/boxes/U/close', { box_reference_scan: 'KB', weight_kg: 12.5 }));
    expect(W.boxAdvance('KM', 'U', { box_qr_scan: 'Q', label_applied_confirmed: true, to_state: 'PACKED' })).toEqual(post(OP + '/boxes/U/advance', { box_qr_scan: 'Q', label_applied_confirmed: true, to_state: 'PACKED' }));
    expect(W.shipmentOpen('KM', { hub_unit_ids: 'U1\nU2', reference: 'EXP' })).toEqual(post(OP + '/boxes/shipment', { hub_unit_ids: ['U1', 'U2'], reference: 'EXP' }));
    expect(W.boxAttach('KM', 'U', { shipment_reference: 'EXP' })).toEqual(post(OP + '/boxes/U/shipment', { shipment_reference: 'EXP' }));
    expect(W.boxDetach('KM', 'U')).toEqual(post(OP + '/boxes/U/detach', {}));
  });
  test('création KOMBOX : clé idempotente stable pour la même requête', async () => {
    const req = W.createBox('KM', {});
    const send = reply(201, { ok: true });
    await W.run(send, req);
    await W.run(send, req);
    await W.run(send, W.createBox('KM', {}));
    await W.run(send, W.submitPo('P'));
    const keys = send.mock.calls.map(([, options]) => options.headers['Idempotency-Key']);
    expect(keys[0]).toMatch(/^[a-f0-9-]{36}$/);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
    expect(keys[3]).toBeUndefined();
  });
  test('run : refus (400/403/409/410) tel quel ; repli neutre sans corps ; réseau coupé = non confirmé', async () => {
    const req = W.submitPo('P');
    for (const [st, code] of [[403, 'FORBIDDEN'], [409, 'PURCHASE_ORDER_HAS_NO_LINES'], [410, 'DECLARATIVE_RECEIVE_CLOSED']]) expect(await W.run(reply(st, { code, error: 'm' + st }), req)).toEqual({ ok: false, status: st, code, message: 'm' + st });
    expect(await W.run(jest.fn(async () => ({ ok: false, status: 500, json: async () => { throw new Error('x'); } })), req)).toEqual({ ok: false, status: 500, code: null, message: 'Refusé par le serveur (500).' });
    expect((await W.run(jest.fn(async () => { throw new Error('net'); }), req)).status).toBe(0);
    expect(await W.run(reply(201, { ok: true }), req)).toEqual({ ok: true, status: 201, data: { ok: true } });
  });
});
describe('formulaires et adaptateur', () => {
  const H = { canWrite: true, markets: ['KM'], pos: [{ id: 'P1', reference: 'KM-PO-1', market: 'KM' }], boxes: [{ market: 'KM', id: 'U1', reference: 'KB-1', state: 'OPEN' }], fillable: [{ market: 'KM', allocation_id: 'A1', from_unit_id: 'F1', product: 'Lampe', order: 'O1', quantity: 2 }] };
  test('aucune balise form ni gestionnaire inline ; réservés à l\'agent Hub ; gestes fermés toujours listés', () => {
    const h = V.gestures(H);
    expect(h).not.toMatch(/<form|\son\w+=/);
    for (const k of ['receivePackage', 'receiptQuality', 'physicalCode', 'issueBoxLabel']) expect(h).toContain('data-w="' + k + '"');
    expect(h).not.toMatch(/data-w="(receiptCheck|authorize|confirmPo|createBox|boxFill|boxUnfill|boxClose|issueArticleLabels|submitPo|boxAdvance|shipmentOpen|boxAttach|boxDetach)"/); // portés par les boutons de la maquette (hub-gestures)
    const c = V.gestures({ canWrite: false });
    expect(c).not.toContain('data-w=');
    expect(c).toContain('DECLARATIVE_RECEIVE_CLOSED');
  });
  test('adaptateur : identifiants serveur projetés sans calcul ; écriture seulement pour agent_hub', () => {
    const T = A.writeTargets({ purchase_orders: [{ id: 'P1', reference: 'R', market: 'KM' }] }, { KM: { boxes: [{ unit_id: 'U', reference: 'KB', state: 'OPEN', shipment_ref: null }], fillable: [{ allocation_id: 'A', from_unit_id: 'F', order_ref: 'O', product: 'L', quantity: 1, purchase_order_id: 'P1', product_sku_id: 'K', relais_id: null }] } }, { role: 'agent_hub', markets: [{ market_code: 'KM' }] });
    expect(T).toEqual({ canWrite: true, rights: { po: false, commitment: null, payment: null }, markets: ['KM'], pos: [{ id: 'P1', reference: 'R', market: 'KM', amount: null, currency: null }], boxes: [{ market: 'KM', id: 'U', reference: 'KB', state: 'OPEN', shipment: null, shipmentStage: null, gross_weight_kg: null, contents: [] }],
      fillable: [{ market: 'KM', allocation_id: 'A', from_unit_id: 'F', from_ref: undefined, order: 'O', product: 'L', quantity: 1, purchase_order_id: 'P1', product_sku_id: 'K', relais_id: null, issuedLabelCount: null, relay: null, rail: null }], shipments: [], anomalyLines: [] });
    expect(A.writeTargets({}, {}, { role: 'admin', markets: [] }).canWrite).toBe(false);
  });
  test('contrat : champs serveur lus ($d, $b, $f) présents dans le sérialiseur du dossier', () => {
    const svc = fs.readFileSync(path.join(__dirname, '..', '..', 'services', 'hub-procurement-dossier.js'), 'utf8');
    for (const k of ['unit_id', 'reference', 'state', 'shipment_ref', 'allocation_id', 'from_unit_id', 'from_unit_ref', 'order_ref', 'product', 'quantity', 'purchase_order_id', 'product_sku_id', 'relais_id']) expect(svc).toContain(k);
  });
});

test('C14 : dossiers ouverts du marché projetés sans inventer de transitaire, mode ou relais',()=>{
 const H=A.writeTargets({}, {KM:{open_shipments:[{reference:'EXP-1',forwarder_name:null,transport_mode:null,box_count:0}]},CM:{open_shipments:[{reference:'HORS'}]}},{role:'agent_hub',markets:[{market_code:'KM'}]});
 expect(H.shipments).toEqual([{market:'KM',reference:'EXP-1',forwarder:null,mode:null,boxCount:0}]);
 const p=V.departurePanel(H,'KM','EXP-1');expect(p.current).toContain('EXP-1');expect(p.current).toContain('Non disponible');expect(p.nav).not.toContain('HORS');
 expect(p.available).toContain('data-c14="shipment-attach"');expect(V.departurePanel({...H,canWrite:false},'KM','EXP-1').available).not.toContain('data-c14="shipment-attach"');
 expect(V.gestures(H)).not.toContain('data-w="shipmentOpen"');
});

test('retour fournisseur : attestation exacte, sans mouvement ni remboursement',()=>{expect(W.supplierReturn('KM','LINE',{reference:' RET-1 ',quantity:'2',physical_confirmed:true})).toEqual({method:'POST',url:OP+'/supply/receipt-check-lines/LINE/returns',body:{reference:'RET-1',quantity:2,physical_confirmed:true}});});

test('anomalies : lecture PO et writers canoniques, aucune notification implicite',()=>{expect(W.readAnomalies('P')).toEqual({method:'GET',url:'/api/purchasing/po/P/anomalies'});expect(W.reportAnomaly('P','L','Motif')).toEqual({method:'POST',url:'/api/purchasing/po/P/lines/L/anomaly',body:{reason:'Motif',notify_clients:false}});expect(W.resolveAnomaly('P','I',{reference:'PREUVE',action:'close_replacement'})).toEqual({method:'POST',url:'/api/purchasing/po/P/anomalies/I/resolve',body:{reference:'PREUVE',action:'close_replacement'}});});
