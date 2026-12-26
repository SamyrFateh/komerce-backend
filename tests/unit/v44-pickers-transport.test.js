/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief V44 : aucune saisie libre d'identifiant (transport), listes de choix lisibles, liste vide / lecture en échec = message et geste désactivé.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const load = file => { const ctx = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../..', file), 'utf8'), ctx); return ctx.window; };

describe('Expéditions V44 : responsabilité et dossier relu', () => {
  const w = load('public/dashboards/v44/bridge/transport.js');
  const base = {role:'admin', market:'KM', journeys:[{reference:'INT-1',stage:'arrived'},{reference:'INT-2',stage:'in_transit'}],
    transit:{ready:[{parcel:'COL-1',order:'KM-3',units:2}],inTransit:[]},journey:null};
  const state = (role,stage,extra={}) => ({...base,role,journey:{shipment:{reference:'INT-2',stage,transport_mode:'sea',...extra},box_journey:{boxes:[]}}});
  const has = (html,kind) => html.includes('data-wform="'+kind+'"');
  test('avant lecture, aucune écriture internationale ni sélection répétée; transit colis distinct', () => {
    const html = w.KomerceV44Transport(base,null);
    expect(html).toContain('INT-1 · Arrivé à destination · Administration · Douane');
    expect(html).toContain('COL-1 · commande KM-3 · 2 article(s)');
    expect(html).toContain('class="v44-post-queue"');
    expect(html).toContain('class="v44-post-detail"');
    expect(html.indexOf('data-wform="readJourney"')).toBeLessThan(html.indexOf('class="v44-post-detail"'));
    expect(html).not.toMatch(/datalist|<input name="reference"/);
    for(const kind of ['boxScan','transition','tracking']) expect(has(html,kind)).toBe(false);
  });
  test('liste indisponible : aucune action internationale même avec ancien dossier relu', () => {
    const empty = w.KomerceV44Transport({...base,journeys:[],transit:{ready:[],inTransit:[]}},null);
    expect(empty).toContain('Aucun dossier international ouvert');
    expect(empty).toContain('Aucun colis à confirmer sur ce marché');
    const failed = w.KomerceV44Transport({...state('agent_transitaire','in_transit'),journeys:null},null);
    expect(failed).toContain('Lecture des dossiers impossible');
    expect(has(failed,'transition')).toBe(false);
  });
  const matrix = [
    ['hub_ready','agent_hub','handed_over','HUB_HANDOVER'],
    ['handed_over','agent_transitaire','forwarder_received','CARRIER_ACCEPTED'],
    ['forwarder_received','agent_transitaire','in_transit','CARRIER_LOADED'],
    ['in_transit','agent_transitaire','arrived',null],
    ['arrived',null,null,null],
    ['customs_released','agent_hub','local_delivery',null],
    ['local_delivery',null,null,null],
    ['relay_received',null,null,null],
  ];
  test.each(matrix)('%s : seule la responsabilité canonique porte les gestes', (stage,owner,target,scan) => {
    for(const role of ['admin','agent_hub','agent_transitaire']) {
      const html = w.KomerceV44Transport(state(role,stage),null);
      const allowed = !!owner && (role===owner || role==='admin');
      expect(has(html,'transition')).toBe(allowed);
      expect(has(html,'boxScan')).toBe(allowed && !!scan);
      expect(has(html,'tracking')).toBe(allowed && ['forwarder_received','in_transit'].includes(stage));
      if(allowed) {
        expect(html).toContain('name="to_stage" value="'+target+'"');
        expect(html).toContain('name="reference" value="INT-2"');
      }
      if(allowed && scan) expect(html).toContain('value="'+scan+'"');
      expect(html).not.toContain('Nouvelle étape');
      const owners = {hub_ready:"Agent Hub",handed_over:"Agent transitaire",forwarder_received:"Agent transitaire",in_transit:"Agent transitaire",arrived:"Administration \u00b7 Douane",customs_released:"Hub \u00b7 Logistique locale",local_delivery:"Agent relais",relay_received:"Parcours termin\u00e9"};
      expect(html).toContain("<strong>"+owners[stage]+"</strong>");
      expect(html).toContain('data-v44-stage="'+stage+'"');
    }
  });
  test('maritime / aérien et référence imposée', () => {
    const air = w.KomerceV44Transport(state('agent_transitaire','forwarder_received',{transport_mode:'air'}),null);
    expect(air).toContain('Lettre de transport aérien');
    expect(air).not.toContain('name="container_reference"');
    expect(air).not.toContain('name="container_sealed"');
    const sea = w.KomerceV44Transport(state('agent_transitaire','forwarder_received'),'INT-2');
    expect(sea).toContain('readonly value="INT-2"');
    expect(sea).toContain('name="container_sealed"');
    expect(sea).toContain('Connaissement maritime');
    expect(has(sea,'confirmTransit')).toBe(false);
    expect(has(w.KomerceV44Transport(state('agent_transitaire','forwarder_received'),'INT-OTHER'),'transition')).toBe(false);
  });
});

test('mock transitaire: history only exposes dossiers with prior receipt and no write form',()=>{
  const w=load('public/dashboards/v44/bridge/transport.js');
  const state={role:'agent_transitaire',market:'KM',journeys:[{reference:'NEW',stage:'handed_over'},{reference:'OLD',stage:'in_transit'}],transit:{ready:[],inTransit:[]},journey:{shipment:{reference:'OLD',stage:'in_transit'},box_journey:{boxes:[]},events:[{event_type:'transition',proof_ref:'P-1'}]}};
  const history=w.KomerceV44Transport(state,null,{mode:'history'});
  expect(history).toContain('data-v44-transport-current="history"');
  expect(history).toContain('P-1');expect(history).not.toContain('value="NEW"');
  expect(history).not.toContain('À traiter · OLD');
  expect(history).not.toMatch(/data-wform="(?:transition|tracking|boxScan|confirmTransit)"/);
  const work=w.KomerceV44Transport(state,null,{mode:'work',filter:'handed_over'});
  expect(work).toContain('value="NEW"');expect(work).not.toContain('value="OLD"');
  expect(work).not.toContain('data-wform="transition"');
});

test('douane: les trois groupes proviennent des étapes courantes, sans faux zéro en cas de panne',()=>{
  const w=load('public/dashboards/v44/bridge/customs.js');
  const base={role:'admin',market:'KM',transit:{ready:[],inTransit:[]},journey:null};
  const html=w.KomerceV44Customs({...base,journeys:[{reference:'A',stage:'in_transit'},{reference:'B',stage:'arrived'},{reference:'C',stage:'relay_received'},{reference:'D',stage:'arrived'}]});
  expect(html).toContain('<strong>1</strong><span>Avant arrivée</span>');
  expect(html).toContain('<strong>2</strong><span>Arrivés · douane</span>');
  expect(html).toContain('<strong>1</strong><span>Après mainlevée</span>');
  expect(html).not.toMatch(/data-wform="(?:transition|customsAmount|createCustoms|linkCustoms)"/);
  const unavailable=w.KomerceV44Customs({...base,journeys:null});
  expect(unavailable).toContain('<strong>Non disponible</strong><span>Arrivés · douane</span>');
});


test('transitaire: one visible clickable queue; native select and open button only route reads',()=>{
  const ctx={window:{}};
  for(const name of ['logistics-presentation','transport']) vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../public/dashboards/v44/bridge/'+name+'.js'),'utf8'),ctx);
  const state={role:'agent_transitaire',market:'KM',journeys:[{reference:'A',stage:'handed_over'}],transit:{ready:[],inTransit:[]},journey:null};
  const html=ctx.window.KomerceV44Transport(state,null,{mode:'work'});
  expect(html).toContain('data-v44-journey-ref="A"');
  expect(html).toContain('<div hidden aria-hidden="true"><label>Choisir un dossier international');
  expect(html).toContain('hidden aria-hidden="true" class="primary" data-w="readJourney"');
  expect(html).not.toContain('data-wform="confirmTransit"');
  expect(html).not.toMatch(/data-wform="(?:transition|tracking|boxScan)"/);
});
