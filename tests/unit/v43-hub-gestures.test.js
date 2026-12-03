/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Lot C V43 groupe 2 (correction Opus) : les gestes du Hub sont déclenchés par les BOUTONS DE LA MAQUETTE et passent par W.* puis relecture ; aucun handler ne mute l'état local (S.*).
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const G = require('../../scripts/v43-front/hub-gestures.js');
const W = require('../../scripts/v43-front/hub-writer.js');
const V43 = path.join(__dirname, '../../public/dashboards/v43/hub');
const SRC = fs.readFileSync(path.join(__dirname, '../../scripts/v43-front/hub-gestures.js'), 'utf8');
const SERVED = fs.readFileSync(path.join(V43, 'hub-render.js'), 'utf8');

describe('absence de mutation simulée', () => {
  test('chaque handler de geste appelle W.* et ne mute aucun état simulé (S.*, .state=, .box=, push)', () => {
    for (const [name, fn] of Object.entries(G.GESTURES)) {
      const code = fn.toString();
      expect(code).toMatch(/\bW\.[a-zA-Z]+\(|\bmove\(W,/);
      expect(code).not.toMatch(/\bS\.|\.(state|box|stage|proof|weight|verified|identified)\s*=[^=]|\.push\(|\.splice\(|delete\s/);
    }
    expect(SRC).not.toMatch(/\bS\.[a-z]|localStorage|sessionStorage|indexedDB/);
    expect(SRC).toMatch(/W\.boxFill\(/); expect(SRC).toMatch(/W\.boxUnfill\(/);
  });
  test('le module servi n’a plus aucun handler de mutation pour ces boutons et délègue au point d’appel unique', () => {
    for (const a of Object.keys(G.GESTURES)) expect(SERVED).not.toMatch(new RegExp("case'" + a + "':|a==='" + a + "'"));
    expect(SERVED.split('V43HubGestures.run(').length - 1).toBe(1);
  });
});

describe('boutons de la maquette -> requêtes', () => {
  const H = { canWrite: true,
    pos: [{ id: 'P1', reference: 'PO-1', market: 'KM', amount: 120, currency: 'EUR' }],
    boxes: [{ market: 'KM', id: 'BU', reference: 'KM-BOX-1', contents: [{ allocation_id: 'AL2', order: 'ORD-1' }] }],
    fillable: [{ market: 'KM', allocation_id: 'AL1', from_unit_id: 'FU1', order: 'ORD-1', product: 'Lampe', purchase_order_id: 'P1' }] };
  const fields = { '#proof': 'PREUVE', '#tracking': 'TRK', '#weight': '4,5', '#unitScan': 'CODE-1', '#dirPayProof': 'PAY', '#sealChecked': { checked: true } };
  const ctx = { tell: jest.fn(), $: s => (fields[s] && fields[s].checked !== undefined ? fields[s] : fields[s] === undefined ? null : { value: fields[s] }),
    po: id => (id === 'PO-1' ? { market: 'KM', lines: [{ id: 'PO-1-1', order: 'ORD-1' }] } : null),
    unit: id => (id === 'ART-1' || id === 'CODE-1' ? { id: 'ART-1', po: 'PO-1', line: 'PO-1-1', sku: 'Lampe' } : null),
    box: id => (id === 'KM-BOX-1' ? { id, group: 'KM|R1|SEA' } : null), activeBox: () => ({ id: 'KM-BOX-1', group: 'KM|R1|SEA' }) };
  const req = (a, id) => G.GESTURES[a](W, H, ctx, a, id);
  test('engage / dir-pay / buy / print', () => {
    expect(req('engage', 'PO-1')).toEqual([{ method: 'POST', url: '/api/purchasing/po/P1/authorize-commitment', body: { proof_ref: 'PREUVE', amount: 120, currency: 'EUR' } }]);
    expect(req('dir-pay', 'PO-1')[0]).toMatchObject({ url: '/api/purchasing/po/P1/authorize-payment', body: { proof_ref: 'PAY' } });
    expect(req('buy', 'PO-1')[0]).toEqual({ method: 'POST', url: '/api/purchasing/po/P1/confirm', body: { supplier_order_id: 'PREUVE', tracking_number: 'TRK' } });
    expect(req('print', 'PO-1')[0].url).toBe('/api/admin/workspaces/operations/market/KM/labels/articles/AL1/issue');
  });
  test('KOMBOX : créer, remplir, retirer, fermer (poids saisi dans la maquette)', () => {
    expect(req('new-box', 'KM|R1|SEA')[0]).toEqual({ method: 'POST', url: '/api/admin/workspaces/operations/market/KM/boxes', body: {} });
    expect(req('scan-unit', 'KM-BOX-1')[0]).toEqual({ method: 'POST', url: '/api/admin/workspaces/operations/market/KM/boxes/BU/fill', body: { allocation_id: 'AL1', box_reference_scan: 'KM-BOX-1', evidence_method: 'SCAN', evidence_code: 'CODE-1', quantity: 1, from_unit_id: 'FU1' } });
    expect(req('remove-unit', 'ART-1')[0]).toMatchObject({ url: '/api/admin/workspaces/operations/market/KM/boxes/BU/unfill', body: { allocation_id: 'AL2', evidence_code: 'CODE-1' } });
    expect(req('seal', 'KM-BOX-1')[0]).toEqual({ method: 'POST', url: '/api/admin/workspaces/operations/market/KM/boxes/BU/close', body: { box_reference_scan: 'KM-BOX-1', weight_kg: 4.5 } });
    fields['#sealChecked'] = { checked: false };
    expect(() => req('seal', 'KM-BOX-1')).toThrow(/contrôle physique/);
  });
});

describe('exécution : un envoi à la fois, pas d’optimisme, relecture, refus tel quel', () => {
  const H = { canWrite: true, pos: [{ id: 'P1', reference: 'PO-1', market: 'KM', amount: 5, currency: 'EUR' }], boxes: [], fillable: [] };
  const mk = send => { const reread = jest.fn(async () => {}), tell = jest.fn(); G.configure({ W, send, reread, hub: () => H }); return { reread, tell, c: { tell, $: () => ({ value: 'X' }) } }; };
  test('succès : bouton désactivé en vol, envoi unique, relecture', async () => {
    let release; const send = jest.fn(() => new Promise(r => { release = () => r({ ok: true, status: 200, json: async () => ({}) }); }));
    const { reread, tell, c } = mk(send); const b = { disabled: false, isConnected: true };
    const p = G.run('buy', 'PO-1', b, c); expect(b.disabled).toBe(true);
    await G.run('buy', 'PO-1', { disabled: false }, c); expect(send).toHaveBeenCalledTimes(1); expect(tell).toHaveBeenCalledWith('Un envoi est déjà en cours.', true);
    release(); await p; expect(reread).toHaveBeenCalledTimes(1); expect(b.disabled).toBe(false);
  });
  test('refus : message du serveur tel quel, aucune relecture', async () => {
    const send = jest.fn(async () => ({ ok: false, status: 409, json: async () => ({ code: 'X_REFUS', error: 'Message serveur' }) }));
    const { reread, tell, c } = mk(send); await G.run('buy', 'PO-1', { disabled: false, isConnected: true }, c);
    expect(tell).toHaveBeenCalledWith('X_REFUS · Message serveur', true); expect(reread).not.toHaveBeenCalled();
  });
});
