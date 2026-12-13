/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Adaptateur Hub V43 (hub-adapter.js) : refus sans destination « hub », contexte dérivé de la projection, contrat de champs.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parse } = require('@babel/parser');
const ROOT = path.join(__dirname, '..', '..');
const HUB = path.join(ROOT, 'public', 'dashboards', 'v43', 'hub');
const adapter = require('../../public/dashboards/v43/hub/hub-adapter.js');
const v42 = require('../../public/dashboards/v43/hub/v42-adapter.js');
const svc = fs.readFileSync(path.join(ROOT, 'services', 'session-capabilities-service.js'), 'utf8');

const caps = (role, destinations, markets = [{ market_code: 'CM', capabilities: [] }, { market_code: 'KM', capabilities: [] }]) => ({ role, destinations, markets });
const loadWith = (c, V42) => adapter.load(async u => { if (u.includes('session/capabilities')) return c; throw new Error('lecture inattendue ' + u); }, V42);

describe('adaptateur Hub V43', () => {
  test('l\'adaptateur V42 est repris octet pour octet (aucune copie divergente)', () => {
    expect(fs.readFileSync(path.join(HUB, 'v42-adapter.js')).equals(fs.readFileSync(path.join(ROOT, 'public', 'dashboards', 'v42', 'v42-adapter.js')))).toBe(true);
  });
  test('refus sans destination « hub » : aucune lecture du tableau', async () => {
    const V42 = { load: jest.fn() };
    expect(await loadWith(caps('agent_relais', ['relay', 'cash']), V42)).toEqual({ denied: true, role: 'agent_relais' });
    expect(await loadWith(caps('client', []), V42)).toEqual({ denied: true, role: 'client' });
    expect(V42.load).not.toHaveBeenCalled();
  });
  test('rôle autorisé : acteur de la maquette, contexte de consultation et de marché dérivés de la projection', async () => {
    const V42 = { load: jest.fn(async (f, o) => ({ actor: o.actors.agent_hub, pos: [] })) };
    const s = await loadWith(caps('agent_hub', ['hub'], [{ market_code: 'KM', capabilities: [] }]), V42);
    expect(s._context).toEqual({ consultation: false, market: 'KM' });
    expect(V42.load.mock.calls[0][1].actors).toEqual({ admin: 'direction', agent_hub: 'amina', market_operator: 'amina' });
    expect((await loadWith(caps('admin', ['hub']), V42))._context).toEqual({ consultation: true, market: 'ALL' });
    expect((await loadWith(caps('market_operator', ['hub']), V42))._context.consultation).toBe(true);
  });
  test('responsable de marché : écriture déduite des capabilities effectives par marché, jamais du rôle', async () => {
    const V42 = { load: jest.fn(async (f, o) => ({ actor: o.actors.agent_hub, pos: [] })) };
    const operator = capabilities => caps('market_operator', ['hub'], [{ market_code: 'KM', capabilities }, { market_code: 'CM', capabilities: ['execution.distribution.run'] }]);
    const none = await loadWith(operator(['operations.read']), V42);
    expect(none._context.consultation).toBe(true);
    expect(none._hub.canWrite).toBe(false);
    expect(none._hub.exec).toEqual({ ship: [], distribute: ['CM'], assign: [], receive: [] });
    const full = await loadWith(operator(['execution.parcel.ship', 'execution.inventory.assign']), V42);
    expect(full._context.consultation).toBe(false);
    expect(full._hub.canWrite).toBe(true);
    expect(full._hub.exec).toEqual({ ship: ['KM'], distribute: ['CM'], assign: ['KM'], receive: [] });
    expect((await loadWith(caps('agent_hub', ['hub'], [{ market_code: 'KM', capabilities: [] }]), V42))._hub.exec).toBeUndefined();
    expect((await loadWith(caps('admin', ['hub']), V42))._hub.canWrite).toBe(false);
  });
  test('l\'adaptateur V42 refuse un rôle hors de la table d\'acteurs fournie', () => {
    expect(v42.build({ session: { role: 'agent_relais' }, board: {}, dossiers: {} }, { actors: { admin: 'direction' } })).toEqual({ denied: true, role: 'agent_relais' });
  });
  test('contrat : champs lus sur la projection de capacités présents dans la route et le service', () => {
    const ast = parse(fs.readFileSync(path.join(HUB, 'hub-adapter.js'), 'utf8'), { sourceType: 'script' });
    const reads = new Set();
    const walk = n => { if (!n || typeof n.type !== 'string') return; if (n.type === 'MemberExpression' && !n.computed && n.object.type === 'Identifier' && /^\$(caps|m)$/.test(n.object.name)) reads.add(n.property.name);
      for (const k of Object.keys(n)) { const v = n[k]; if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v.type === 'string') walk(v); } };
    walk(ast.program);
    expect([...reads].sort()).toEqual(['capabilities', 'destinations', 'market_code', 'markets', 'role']);
    for (const k of reads) expect(svc).toContain(k);
    expect(fs.readFileSync(path.join(ROOT, 'routes', 'market-delegation-session.js'), 'utf8')).toMatch(/destinations: projection\.destinations/);
  });
});

describe('droits d\'autorisation lus du serveur (jamais figés)', () => {
  const V42 = () => ({ load: jest.fn(async (f, o) => ({ actor: o.actors.agent_hub, pos: [] })) });
  const withAdm = (c, adm, V) => adapter.load(async u => { if (u.includes('session/capabilities')) return c; if (u === '/api/hub/administration') { if (adm instanceof Error) throw adm; return adm; } throw new Error('lecture inattendue ' + u); }, V);
  test('grants lus : droits par geste ; détenteur = vue Direction ; non détenu = poste agent ; échec = non lu', async () => {
    const g = (a, b) => ({ viewer_grants: { purchase_commitment: a, supplier_payment: b } });
    let V = V42(); let s = await withAdm(caps('agent_hub', ['hub']), g(true, false), V);
    expect(s._hub.rights).toEqual({ po: true, commitment: true, payment: false }); expect(V.load.mock.calls[0][1].actors.agent_hub).toBe('direction');
    V = V42(); s = await withAdm(caps('agent_hub', ['hub']), g(false, false), V);
    expect(s._hub.rights).toEqual({ po: false, commitment: false, payment: false }); expect(V.load.mock.calls[0][1].actors.agent_hub).toBe('amina');
    V = V42(); s = await withAdm(caps('admin', ['hub']), g(false, false), V);
    expect(s._hub.rights.po).toBe(true); expect(V.load.mock.calls[0][1].actors.admin).toBe('direction');
    s = await withAdm(caps('agent_hub', ['hub']), new Error('500'), V42()); expect(s._hub.rights).toEqual({ po: false, commitment: null, payment: null });
    s = await withAdm(caps('market_operator', ['hub']), g(true, true), V42()); expect(s._hub.rights.po).toBe(false);
  });
  test('contrat : la lecture existante expose viewer_grants (service et route)', () => {
    const board = fs.readFileSync(path.join(ROOT, 'services', 'hub-administration-board.js'), 'utf8');
    for (const k of ['viewer_grants', 'purchase_commitment', 'supplier_payment']) expect(board).toContain(k);
    expect(fs.readFileSync(path.join(ROOT, 'routes', 'hub.js'), 'utf8')).toMatch(/router\.get\('\/administration', authenticate, requireRole\(\['admin', 'agent_hub'\]\)/);
  });
});

test('manifeste : poids et lignes projetés, désignation jointe seulement sur PO et ligne exactes',()=>{
 const board={purchase_orders:[{id:'P1',reference:'PO-1',market:'KM'},{id:'P2',reference:'PO-2',market:'KM'}]};
 const dossiers={KM:{purchase_orders:[{id:'P1',lines:[{line_id:'L1',product:'Lampe'},{line_id:'L2',product:'Câble'}]},{id:'P2',lines:[{line_id:'L1',product:'Autre'}]}],boxes:[{unit_id:'BU',reference:'BOX',state:'PACKED',gross_weight_kg:4.5,contents:[{allocation_id:'AL',purchase_order_id:'P1',line_id:'L2',order_ref:'K000001',qty:2,relais_code:'AJ01',requested_transport_rail:'SEA'},{allocation_id:'AL2',purchase_order_id:'P1',line_id:'absent',order_ref:'K000001',qty:1}]}]}};
 const h=adapter.writeTargets(board,dossiers,caps('agent_hub',['hub']),null);
 expect(h.boxes[0]).toMatchObject({gross_weight_kg:4.5,contents:[{order:'K000001',quantity:2,po:'PO-1',product:'Câble',relay:'AJ01',rail:'SEA'},{order:'K000001',quantity:1,po:'PO-1',product:null}]});
});

test('C14 : dossier vide et état de rattachement lus dans leur marché',()=>{
 const h=adapter.writeTargets({}, {KM:{open_shipments:[{reference:'EXP-1',box_count:0}],boxes:[{unit_id:'U',reference:'BOX',state:'PACKED',shipment_ref:'EXP-2',shipment_stage:'hub_ready'}]},CM:{open_shipments:[{reference:'HORS'}]}},caps('agent_hub',['hub'],[{market_code:'KM'}]));
 expect(h.shipments).toEqual([{market:'KM',reference:'EXP-1',forwarder:null,mode:null,boxCount:0}]);
 expect(h.boxes[0]).toMatchObject({shipment:'EXP-2',shipmentStage:'hub_ready'});
});

test('C10 : nombre de QR émis projeté sans le confondre avec la quantité à placer',()=>{
 const h=adapter.writeTargets({}, {KM:{fillable:[{allocation_id:'A',purchase_order_id:'P',quantity:1,issued_label_count:3,relais_code:'AJ01',requested_transport_rail:'SEA'}]}},caps('agent_hub',['hub'],[{market_code:'KM'}]));
 expect(h.fillable[0]).toMatchObject({issuedLabelCount:3,quantity:1,relay:'AJ01',rail:'SEA'});
});

test('anomalies : seules les lignes exactes des PO du marché autorisé',()=>{const h=adapter.writeTargets({purchase_orders:[{id:'P',reference:'PO',market:'KM'}]},{KM:{purchase_orders:[{id:'P',lines:[{line_id:'L',product:'Lampe',order_ref:'O'},{product:'Sans id'}]},{id:'HORS',lines:[{line_id:'X'}]}]}},caps('agent_hub',['hub'],[{market_code:'KM'}]));expect(h.anomalyLines).toEqual([{market:'KM',poId:'P',line:'L',product:'Lampe',order:'O'}]);});

test('writer target rail uses the explicit effective projection, preserving unassigned', () => {
  const base = { allocation_id: 'a', purchase_order_id: 'p', relais_code: 'AJ01', requested_transport_rail: null, quantity: 1 };
  const targets = adapter.writeTargets({ purchase_orders: [] }, { KM: { fillable: [
    {...base, effective_transport_rail: 'SEA_STANDARD'},
    {...base, allocation_id: 'b', requested_transport_rail: 'SEA_STANDARD', effective_transport_rail: null},
  ] } }, caps('agent_hub', ['hub']), null);
  expect(targets.fillable.map(x => x.rail)).toEqual(['SEA_STANDARD', null]);
});

// Physical closure is not the final QR verification / dispatch attestation.
test.each(['PACKED','DISPATCHED','RECEIVED'])('KOMBOX %s: only DISPATCHED means verified', state => {
  const box = v42.build({session:{role:'agent_hub'},board:{},dossiers:{KM:{boxes:[{reference:'KOM-BOX-TEST',state,shipment_ref:'EXP-2026-0010',contents:[]}]}}}).boxes[0];
  expect(box.verified).toBe(state==='DISPATCHED');
  expect(box.state).toBe(state==='RECEIVED'?'open':'sealed');
  expect(box.ship).toBe('EXP-2026-0010');
});

// The workshop includes historical allocations whose PO is no longer on the active board.
test('orphaned physical rows keep the dossier product and market without inventing a PO',()=>{
 const s=v42.build({"session":{"role":"agent_hub"},"board":{"purchase_orders":[{"id":"P","reference":"PO","market":"KM","order_lines":[{"product":"Lampe","order_ref":"O","expected":1,"received":1}]}]},"dossiers":{"KM":{"boxes":[{"reference":"V42-MXKNHY2Z-6516F1-KM-AJ01-M-003","state":"PACKED","contents":[{"purchase_order_id":"old","product":"Ancien article","qty":1}]}],"fillable":[{"purchase_order_id":"old","product":"Article dossier","quantity":1,"issued_label_count":1},{"purchase_order_id":"missing","quantity":1,"issued_label_count":1},{"purchase_order_id":"P","order_ref":"O","product":"Lampe","quantity":1,"issued_label_count":1}]}}});
 expect(s.units.map(u=>s._product[u.sku][0])).toEqual(['Ancien article','Article dossier','Non projeté','Lampe']);
 expect(s.units.map(u=>u.market)).toEqual(['KM','KM','KM','KM']);
 expect(s.units.slice(0,3).every(u=>u.po===undefined&&u.line===undefined)).toBe(true);
 expect(s.units[0].box).toBe('V42-MXKNHY2Z-6516F1-KM-AJ01-M-003');
 expect(s.units[3]).toMatchObject({po:'PO',line:'PO-1',sku:'Lampe'});
});
