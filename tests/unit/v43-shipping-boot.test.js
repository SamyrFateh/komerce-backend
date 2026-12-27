/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Expéditions & douane V43 : démarrage (shipping-boot.js : refus neutre, échec « Lecture impossible », succès, GET seuls), vues (shipping-views.js : refus par marché, sélecteur,
 * vue Transitaire minimale, « Autres actions ») et module extrait (shipping-reference.js) consommé sur des lecteurs E ; aucune écriture.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { boot, shippingCfg } = require('./v43-boot-harness');
require('../../public/dashboards/v43/shipping/shipping-reference.js');
const views = require('../../scripts/v43-front/shipping-views.js');
const read = f => fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/', f), 'utf8');
const file = 'shipping/shipping-boot.js';

describe('démarrage d\'Expéditions & douane V43', () => {
  test('accès refusé : message neutre, aucun rendu ni écouteur', async () => {
    const v = { render: jest.fn() };
    const r = await boot(file, shippingCfg(async () => ({ denied: true }), v));
    expect(r.main.innerHTML).toContain('data-v43-denied'); expect(v.render).not.toHaveBeenCalled(); expect(r.document.addEventListener).not.toHaveBeenCalled();
  });
  test('403 : même refus ; autre échec : « Lecture impossible », aucune valeur', async () => {
    const forbidden = await boot(file, shippingCfg(async () => { const e = new Error('403'); e.status = 403; throw e; }));
    expect(forbidden.main.innerHTML).toContain('data-v43-denied');
    const down = await boot(file, shippingCfg(async () => { throw new Error('503'); }));
    expect(down.main.innerHTML).toContain('Lecture impossible'); expect(down.main.innerHTML).not.toContain('data-v43-denied');
  });
  test('succès : rendu depuis l\'état de l\'adaptateur, prêt signalé au shell same-origin', async () => {
    const v = { render: jest.fn() };
    const r = await boot(file, shippingCfg(async () => ({ denied: false, market: 'KM', scopes: ['KM'] }), v));
    expect(v.render).toHaveBeenCalled(); expect(r.parent.postMessage).toHaveBeenCalledWith({ type: 'km-v43-shipping-ready' }, 'http://x');
  });
  test('GET same-origin uniquement, aucun stockage navigateur', () => {
    const t = read(file);
    expect(t).toMatch(/credentials: 'same-origin'/); expect(t).not.toMatch(/method:|localStorage|sessionStorage|indexedDB/);
  });
});

describe('vues d\'Expéditions & douane V43 : rendu par le module extrait', () => {
  const parcel = (o, u) => ({ order: o, parcel: 'P-' + o, units: u, status: 's' });
  const ship = (ref, over = {}) => ({ ref, active: true, status: 'pending', held: false, holdReason: null, journey: null, transitaire: 'T', mode: 'sea', cif: 1000, customs: 100, freight: 50, parcels: 1, declaredAt: null, ...over });
  const base = { denied: false, role: 'admin', market: 'KM', scopes: ['KM', 'CM'], caps: { destinations: ['shipping', 'orders'] }, scope: { name: 'Comores', currency: 'KMF' },
    transit: { ready: [parcel('K1', 2)], inTransit: [parcel('K2', 1)] }, customs: { shipments: [ship('D1', { held: true, holdReason: 'Mainlevée attendue', journey: 'J-1' }), ship('D2', { active: false })], candidates: 3 } };
  let slot;
  const out = () => ({ innerHTML: '', ownerDocument: { getElementById: () => slot } });
  beforeEach(() => { slot = { innerHTML: '' }; });
  test('lignes du serveur : colis par jalon, dossier actif en douane avec sa retenue ; sélecteur de marché ; dossiers et montants sous « Autres actions »', () => {
    const el = out(); views.render(el, base, '');
    for (const t of ['K1', 'K2', 'D1', 'Transitaire', 'Transport', 'Douane', 'Mainlevée attendue', '<select id="market">']) expect(el.innerHTML).toContain(t);
    expect(el.innerHTML).not.toContain('D2'); expect(el.innerHTML).not.toContain('1000');
    expect(slot.innerHTML).toContain('<details class="panel" data-shipping-actions>');
    expect(slot.innerHTML).not.toMatch(/<details[^>]*\bopen\b/);
    expect(slot.innerHTML).toContain('class="button" data-w="boxScan"');
    expect(slot.innerHTML).toContain('Autres actions'); expect(slot.innerHTML).toContain('1000 KMF'); expect(slot.innerHTML).toContain('Colis sans dossier : 3');
    const proofs = out(); views.render(proofs, base, 'Manifestes & preuves'); expect(proofs.innerHTML).toContain('J-1');
  });
  test('Transitaire : onglets En transit et En douane seuls, aucun montant', () => {
    const el = out(); views.render(el, { ...base, role: 'agent_transitaire', scopes: ['KM'] }, '');
    expect(el.innerHTML).not.toContain('Manifestes'); expect(el.innerHTML).not.toContain('Coûts documentés'); expect(slot.innerHTML).not.toContain('Dossiers de douane'); expect(slot.innerHTML).toBe(''); expect(el.innerHTML).toContain('data-wform="boxScan"');
  });
  test('marché refusé par le serveur : « Non disponible », jamais un compteur ; aucune valeur absente affichée comme zéro', () => {
    const el = out(); views.render(el, { ...base, scopes: ['KM'], transit: null, customs: null }, '');
    expect(el.innerHTML).toContain('data-projection="non-projete"'); expect(el.innerHTML).not.toContain('<select'); expect(slot.innerHTML).toBe('');
    const np = out(); views.render(np, { ...base, transit: { ready: [parcel('K1', null)], inTransit: [] } }, '');
    expect(np.innerHTML).toContain('Non disponible'); expect(np.innerHTML).not.toMatch(/<td>0<\/td>/);
  });
});

describe('verrou de poste transit C15–C18', () => {
  const state = (market='KM', role='agent_transitaire') => ({ denied:false, market, role, transit:{ ready:[], inTransit:[] }, scopes:['KM','CM'] });
  async function start(role='agent_transitaire', reread=async()=>state()) {
    let calls=0;
    const load=jest.fn(async()=>++calls===1?state('KM',role):reread());
    const h=await boot(file, shippingCfg(load));
    h.main.querySelector=()=>({addEventListener:jest.fn()});
    const handlers=h.document.addEventListener.mock.calls;
    const write=handlers.filter(([type])=>type==='click')[1][1], change=handlers.find(([type])=>type==='change')[1];
    let resolve;
    const run=jest.fn(async()=>new Promise(r=>{resolve=r;}));
    const W={boxScan:(market)=>({market}),transition:(market)=>({market}),confirmTransit:(market)=>({market}),run};
    h.window.V43ShippingWriter=W;
    const selector={id:'market',value:'KM',disabled:false,isConnected:true}, slot={innerHTML:'actions'};
    h.document.getElementById=id=>id==='market'?selector:id==='other-actions'?slot:h.main;
    function control(kind) {
      const out={textContent:''}, form={querySelector:()=>out,querySelectorAll:()=>[{name:'reference',value:'INT-77'}]};
      const b={disabled:false,isConnected:true,closest:()=>form,getAttribute:()=>kind};
      return {out,b,click:()=>write({target:{closest:()=>b}})};
    }
    return {h,load,run,selector,slot,change,control,finish:r=>resolve(r)};
  }
  test('liste de choix : liste vide ou valeur hors options refusée avant tout envoi ; choix valide envoyé tel quel',async()=>{
    const t=await start();
    const make=(pick)=>{const c=t.control('boxScan');const form={querySelector:()=>c.out,querySelectorAll:sel=>sel==='select[data-pick]'?[pick]:[{name:'reference',value:pick.value}]};c.b.closest=()=>form;return c;};
    const empty=make({value:'',options:[{value:''}]});await empty.click();
    expect(empty.out.textContent).toBe('Choisissez un élément dans la liste (aucune saisie libre).');
    const stray=make({value:'INT-X',options:[{value:'INT-1'}]});await stray.click();
    expect(stray.out.textContent).toBe('Choisissez un élément dans la liste (aucune saisie libre).');
    expect(t.run).not.toHaveBeenCalled();
    const ok=make({value:'INT-1',options:[{value:'INT-1'}]});const p=ok.click();t.finish({ok:true});await p;
    expect(t.run).toHaveBeenCalledTimes(1);
  });
  test('un scan en vol bloque une transition et le changement de marché',async()=>{
    const t=await start(), a=t.control('boxScan'), b=t.control('transition');
    const p=a.click();
    expect(t.selector.disabled).toBe(true);
    await b.click();expect(b.out.textContent).toBe('Un envoi est déjà en cours.');
    t.selector.value='CM';await t.change({target:t.selector});expect(t.selector.value).toBe('KM');
    expect(t.run).toHaveBeenCalledTimes(1);expect(t.load).toHaveBeenCalledTimes(1);
    t.finish({ok:false,code:'REFUS',message:'Refus serveur'});await p;
    expect(a.out.textContent).toBe('REFUS · Refus serveur');expect(a.b.disabled).toBe(false);expect(t.selector.disabled).toBe(false);
  });
  test('succès suivi d’un refus de lecture : purge les actions, jamais de faux succès',async()=>{
    const t=await start('agent_transitaire',async()=>({denied:true})),a=t.control('boxScan');
    const p=a.click();t.finish({ok:true});await p;
    expect(t.slot.innerHTML).toBe('');expect(t.h.main.innerHTML).toContain('relecture impossible');
    expect(t.load).toHaveBeenLastCalledWith(expect.any(Function),{market:'KM',fromHub:false});
    await t.control('transition').click();expect(t.run).toHaveBeenCalledTimes(1);
  });
  test('responsable marché en consultation : aucune écriture',async()=>{
    const t=await start('market_operator'),a=t.control('boxScan');await a.click();
    expect(a.out.textContent).toBe('Poste en consultation.');expect(t.run).not.toHaveBeenCalled();
  });
});
test('un raccourci de recette Transitaire invalide ne charge aucun dossier',async()=>{
 const source=fs.readFileSync(require.resolve('../../public/dashboards/v43/shipping/shipping-boot.js'),'utf8');
 const main={innerHTML:''};
 const adapter={load:jest.fn()};
 const document={getElementById:()=>main};
 await require('node:vm').runInNewContext(source,{document,window:{V43ShippingAdapter:adapter},location:{search:'?recette=G08&market=ALL'},URLSearchParams});
 expect(main.innerHTML).toContain('data-v43-denied');
 expect(adapter.load).not.toHaveBeenCalled();
});

test('le poste embarqué utilise le marché demandé et garde ses événements dans le panneau', async () => {
  const transit = { ready: [], inTransit: [] };
  const load = jest.fn(async (_, { market }) => ({ denied: false, market, role: 'agent_transitaire', transit }));
  const views = { render: jest.fn(), gestures: jest.fn(() => 'Gestes du poste') };
  const h = await boot(file, shippingCfg(load, views));
  h.window.V43ShippingAdapter.loadJourneys = async () => ({ shipments: [] });
  const panel = { innerHTML: '', addEventListener: jest.fn() };

  await h.window.V43ShippingBoot.mount({ main: panel, market: 'KM', embedded: true });

  expect(load).toHaveBeenLastCalledWith(expect.any(Function), { market: 'KM', fromHub: false });
  expect(panel.innerHTML).toBe('Gestes du poste');
  expect(panel.addEventListener.mock.calls.map(([type]) => type)).toEqual(['click', 'change']);
  expect(views.render).toHaveBeenCalledTimes(1);
  expect(h.parent.postMessage).toHaveBeenCalledTimes(1);
});
