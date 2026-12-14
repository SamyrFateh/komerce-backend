/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V44 : aucune saisie libre d'identifiant (douane), listes de choix lisibles, liste vide / lecture en échec = message et geste désactivé.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const load = file => { const ctx = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../..', file), 'utf8'), ctx); return ctx.window; };

describe('Expéditions V44 : douane', () => {
  const w = load('public/dashboards/v44/bridge/customs.js');
  const base = {role:'admin',market:'CG',scope:{currency:'XAF'},journeys:[{reference:'INT-1',stage:'arrived'}],transit:{ready:[],inTransit:[]},journey:null,
    customs:{shipments:[{ref:'D-1',active:true,status:'pending'},{ref:'D-0',active:false},{ref:'D-2',active:true,held:true},{ref:'D-3',active:true,journey:'INT-OTHER'}]},caps:{markets:[]}};
  const state = (stage,extra={}) => ({...base,journey:{shipment:{reference:'INT-1',stage,...extra},box_journey:{boxes:[]}}});
  const has = (html,kind) => html.includes('data-wform="'+kind+'"');
  test('ouverture obligatoire et aucune écriture hors arrivée', () => {
    for(const s of [base,state('in_transit'),state('customs_released'),state('local_delivery')]){
      const html=w.KomerceV44Customs(s);
      for(const kind of ['createCustoms','linkCustoms','customsAmount','transition']) expect(has(html,kind)).toBe(false);
    }
  });
  test('liaison contextuelle : dossier actif, non retenu, non lié', () => {
    const html=w.KomerceV44Customs(state('arrived'));
    expect(html).toContain('value="INT-1" selected');
    expect(html).toContain('class="v44-post-queue"');
    expect(html).toContain('class="v44-post-detail"');
    expect(html.indexOf('data-wform="readJourney"')).toBeLessThan(html.indexOf('class="v44-post-detail"'));
    expect(html).toContain('D-1 · En attente');
    for(const ref of ['D-0','D-2','D-3']) expect(html).not.toContain(ref);
    expect(html).toContain('devise du marché : XAF');
    expect(html).toContain('Valeur CIF (KMF)');
    expect(has(w.KomerceV44Customs({...state('arrived'),customs:null}),'createCustoms')).toBe(false);
  });
  test('droits inconnus ≠ zéro ; retenue ≠ mainlevée', () => {
    const linked=state('arrived',{customs_reference:'D-1'});
    const unpaid=w.KomerceV44Customs(linked);
    expect(has(unpaid,'customsAmount')).toBe(true);
    expect(has(unpaid,'createCustoms')).toBe(false);
    expect(has(unpaid,'transition')).toBe(false);
    const paid=state('arrived',{customs_reference:'D-1',customs_paid_kmf:0});
    expect(has(w.KomerceV44Customs(paid),'transition')).toBe(true);
    expect(has(w.KomerceV44Customs({...paid,customs:{shipments:[{ref:'D-1',active:true,held:true}]}}),'transition')).toBe(false);
  });
  test('transitaire exclu de la douane et responsable marché sans geste de mainlevée', () => {
    expect(has(w.KomerceV44Customs({...state('arrived'),role:'agent_transitaire'}),'transition')).toBe(false);
    const rm=w.KomerceV44Customs({...state('arrived'),role:'market_operator',caps:{markets:[{market_code:'CG',capabilities:['hub.supervise']}]}});
    expect(has(rm,'holdCustoms')).toBe(true);
    expect(has(rm,'releaseCustoms')).toBe(true);
    expect(has(rm,'transition')).toBe(false);
  });
});


test('Douane et acheminement local : une transition existante après mainlevée, jamais avant ni dans l’historique',()=>{
  const w=load('public/dashboards/v44/bridge/customs.js');
  const s={role:'admin',market:'KM',journeys:[{reference:'A',stage:'customs_released'}],transit:{ready:[],inTransit:[]},customs:{shipments:[{ref:'D',active:true,held:false,journey:'A'}]},journey:{shipment:{reference:'A',stage:'customs_released',customs_reference:'D'},box_journey:{boxes:[]}}};
  const local=w.KomerceV44Customs(s,{filter:'local'});
  expect(local).toContain('name="to_stage" value="local_delivery"');
  expect(local).not.toContain('value="customs_released"');
  expect(w.KomerceV44Customs(s,{filter:'history'})).not.toContain('data-wform="transition"');
  expect(w.KomerceV44Customs({...s,customs:{shipments:[{ref:'D',active:true,held:true,journey:'A'}]}},{filter:'local'})).not.toContain('data-wform="transition"');
  expect(w.KomerceV44Customs({...s,role:'market_operator'},{filter:'local'})).not.toContain('data-wform="transition"');
});

 test('admin navigation splits shipping stations without granting a second destination',()=>{
 const {shippingStations}=require('../../public/dashboards/v44/bridge/post-navigation');
 expect(shippingStations('admin',['shipping']).map(s=>s.id)).toEqual(['transport','customs']);
 for(const role of ['agent_transitaire','agent_hub','market_operator'])expect(shippingStations(role,['shipping'])).toEqual([]);
 expect(shippingStations('admin',[])).toEqual([]);
 });
 test('admin transport work queue excludes customs and local gestures; history is read only',()=>{
 const w=load('public/dashboards/v44/bridge/transport.js');
 const s={role:'admin',market:'KM',journeys:[{reference:'A',stage:'customs_released'},{reference:'B',stage:'in_transit'}],transit:{ready:[],inTransit:[]},journey:{shipment:{reference:'A',stage:'customs_released'},box_journey:{boxes:[]}}};
 const work=w.KomerceV44Transport(s,undefined,{mode:'work'},{localInCustoms:true});
 expect(work).not.toContain('value="A"');expect(work).not.toContain('name="to_stage" value="local_delivery"');expect(work).toContain('value="B"');
 const history=w.KomerceV44Transport(s,undefined,{mode:'history'},{localInCustoms:true});
 expect(history).not.toContain('data-wform="transition"');
 });
