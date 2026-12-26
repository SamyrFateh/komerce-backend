/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Remise V35 par les boutons de la maquette (lot C) : session en mémoire de page issue des réponses serveur, branche de session extraite de la référence, aucun stockage navigateur, code client jamais conservé.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const S = require('../../scripts/v43-front/relay-session.js');
const R = require('../../scripts/v43-front/relay-reader.js');
const V43 = path.join(__dirname, '../../public/dashboards/v43/relay');
const read = f => fs.readFileSync(path.join(V43, f), 'utf8');

describe('session de remise : réponses serveur seulement, mémoire de page', () => {
  beforeEach(() => S.clear());
  test('préparer (affichage) -> open -> scan -> confirm', () => {
    expect(S.view()).toBeNull(); S.prepare('K1');
    expect(S.view()).toEqual({ ref: 'K1', authorized: false }); expect(S.id()).toBeNull(); expect(S.refs()).toEqual(['K1']);
    S.opened('sess-1', [{ reference: 'K1', available: 2, scanned: 0 }, { reference: 'K2', available: 1, scanned: 0 }]);
    expect(S.id()).toBe('sess-1'); expect(S.authorized()).toBe(true); expect(S.refs()).toEqual(['K1', 'K2']); expect(S.scanned()).toBe(0);
    S.update([{ reference: 'K1', available: 2, scanned: 1 }, { reference: 'K2', available: 1, scanned: 1 }]); expect(S.scanned()).toBe(2);
    S.clear(); expect(S.view()).toBeNull(); expect(S.scanned()).toBe(0);
  });
  test('relecture en échec : compteurs effacés, identifiant en mémoire pour GET seul, restauration depuis le serveur', () => {
    S.prepare('K1'); S.opened('sess-1', [{ reference:'K1', available:2, scanned:1 }]);
    S.suspend(); expect(S.authorized()).toBe(false); expect(S.scanned()).toBe(0);
    expect(S.id()).toBe('sess-1'); expect(S.view()).toEqual({ref:'K1',authorized:false,resume:true});
    S.restore([{reference:'K1',available:2,scanned:2}]); expect(S.authorized()).toBe(true); expect(S.scanned()).toBe(2);
    S.clear(); S.restore([{reference:'K1',available:2,scanned:2}]); expect(S.active()).toBe(false);
  });
  test('le lecteur E expose session, compteur et articles disponibles des commandes de la session', () => {
    const h = { esc: x => x, btn: () => '', stateTag: () => '', qrButton: () => '', v43Nav: () => '' };
    const rel = { orders: [], kombox: { read: true, markets: { KM: { shipments: [{ reference: 'S1', stage: 'relay_received', receivable: false, boxes: [{ ref: 'B1', state: 'X', orders: [{ ref: 'K1', items: [{ product: 'Lampe', received: 1, handed: 0, ordered: 1, shipped: 1 }, { product: 'Vase', received: 1, handed: 1, ordered: 1, shipped: 1 }] }, { ref: 'K9', items: [{ product: 'Autre', received: 1, handed: 0 }] }] }] }] } } } };
    global.window = global; S.prepare('K1'); global.V43RelaySession = S;
    const E = R.make(rel, h, 'pickup');
    expect(E.session()).toEqual({ ref: 'K1', authorized: false }); expect(E.sessionUnits().map(u => u.product)).toEqual(['Lampe']); expect(E.scanned()).toBe(0);
    S.opened('s', [{ reference: 'K1', available: 3, scanned: 2 }]); expect(E.scanned()).toBe(2); expect(E.sessionTotal()).toBe(3); expect(E.sessionRemaining()).toBe(1); expect(E.sessionProgress()).toBeCloseTo(200/3); expect(E.sessionRefs()).toEqual(['K1']); expect(E.sessionUnits()).toHaveLength(1);
    delete global.V43RelaySession; delete global.window;
  });
});

describe('module servi', () => {
  test('la branche de session vient de la référence (plus de plage retirée) et ne lit que E', () => {
    const ref = read('relay-reference.js');
    expect(ref).toMatch(/Autorisation de retrait/); expect(ref).toMatch(/pickup-auth/); expect(ref).toMatch(/pickup-finish/); expect(ref).toMatch(/E\.sessionUnits\(\)/);
    expect(ref).not.toMatch(/pickupUnits|pickupSession|pickupPaid|pickupOwner|Annuler les scans/);
    expect(JSON.parse(read('provenance.json')).transforms['S01-units']).toBe(1);
    expect(ref).toContain('maxlength="37"'); expect(ref).toContain('E.sessionTotal()'); expect(ref).toContain('Suivi individuel non disponible');
  });
  test('aucun stockage navigateur, code client jamais journalisé, un seul envoi à la fois', () => {
    for (const f of ['relay-session.js', 'relay-boot.js']) expect(read(f)).not.toMatch(/localStorage|sessionStorage|indexedDB|console\.(log|info|debug)/i);
    const boot = read('relay-boot.js');
    expect(boot).toMatch(/W0\(\)\.sessionOpen\(\{ credential: code \}\)/); expect(boot).toMatch(/W0\(\)\.sessionScan\(SES\.id\(\)/); expect(boot).toMatch(/W0\(\)\.sessionConfirm\(SES\.id\(\)\)/);
    expect(boot).toMatch(/W0\(\)\.sessionRead\(SES\.id\(\)\)/); expect(boot).toMatch(/q\.data\.status === 'OPEN'/); expect(boot).toMatch(/q\.data\.sessionId !== SES\.id\(\)/);
    expect(require('../../scripts/v43-front/relay-writer.js').sessionRead('a b')).toEqual({ method: 'GET', url: '/api/pickup/client-session/a%20b', body: undefined });
    expect(boot).toMatch(/Un envoi est déjà en cours/); expect(boot).toMatch(/wipe\(c2, '#pickupCode'\)/);
    expect(read('relay-views.js')).not.toMatch(/data-wform="session"/);
  });
});

test('V2 local : uniquement références exactes prouvées de la session autorisée, copies et suspension',()=>{
 S.clear();S.prepare('KM-MO01-B7Q4X00');
 const row={reference:'KM-MO01-B7Q4X00',reference_version:2,article_references:[
   {article_reference:'KM-MO01-B7Q4X01',local_unit:true,selected:false},
   {article_reference:'KM-MO01-B7Q4X02',local_unit:true,selected:true},
   {article_reference:'KM-MO01-B7Q4X03',local_unit:false,selected:false},
   {article_reference:'KM-MO01-B7Q4X00',local_unit:true,selected:false},
   {article_reference:'CM-DO01-B7Q4X04',local_unit:true,selected:false},
   {article_reference:'KM-MO01-B7Q4X05',local_unit:true} ]};
 expect(S.localUnits()).toEqual([]);
 S.opened('sess-1',[row]);expect(S.localUnits()).toEqual([{ref:'KM-MO01-B7Q4X01',selected:false},{ref:'KM-MO01-B7Q4X02',selected:true}]);
 S.localUnits()[0].selected=true;expect(S.localUnits()[0].selected).toBe(false);
 S.suspend();expect(S.localUnits()).toEqual([]);
 S.restore([{...row,article_references:[{...row.article_references[0],selected:true}]}]);
 expect(S.localUnits()).toEqual([{ref:'KM-MO01-B7Q4X01',selected:true}]);S.clear();
});
