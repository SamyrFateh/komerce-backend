/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Commerce V43 : démarrage (refus neutre, échec « Lecture impossible », succès, relecture à la période du shell, GET seuls) et vues (refus par marché, sélecteur,
 * « Autres actions » hors maquette, aucune marge) ; aucune écriture.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { boot, commerceCfg } = require('./v43-boot-harness');
require('../../public/dashboards/v43/commerce/commerce-reference.js');
const read = f => fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/', f), 'utf8');

{
  const id = 'commerce', cfg = commerceCfg, Name = 'Commerce';
  const file = id + '/' + id + '-boot.js';
  describe('démarrage de ' + Name + ' V43', () => {
    const flush = () => new Promise(resolve => setImmediate(resolve));
    const context = (market, period='30 jours') => ({type:'km-v43-compact-context',market:{value:market},period:{value:period}});
    const receiver = r => r.window.addEventListener.mock.calls.find(c=>c[0]==='message')[1];
    const send = (r,data,origin='http://x',source=r.parent) => receiver(r)({origin,source,data});
    test('accès refusé standalone : message neutre, aucun rendu', async () => {
      const v = {render:jest.fn()};
      const r=await boot(file,{...cfg(async()=>({denied:true}),v),standalone:true});
      expect(r.main.innerHTML).toContain('data-v43-denied');expect(v.render).not.toHaveBeenCalled();
    });
    test('403 : même refus ; autre échec : Lecture impossible, aucune valeur',async()=>{
      const forbidden=await boot(file,{...cfg(async()=>{const e=new Error('403');e.status=403;throw e;}),standalone:true});
      expect(forbidden.main.innerHTML).toContain('data-v43-denied');
      const down=await boot(file,{...cfg(async()=>{throw new Error('503');}),standalone:true});
      expect(down.main.innerHTML).toContain('Lecture impossible');expect(down.main.innerHTML).not.toContain('data-v43-denied');
    });
    test('intégré : attend le contexte, ignore les messages étrangers, relit marché et période',async()=>{
      const v={render:jest.fn()},load=jest.fn(async(_fetch,args)=>({denied:false,...args}));
      const r=await boot(file,cfg(load,v));
      expect(r.parent.postMessage).toHaveBeenCalledWith({type:'km-v43-compact-ready'},'http://x');
      expect(load).not.toHaveBeenCalled();expect(v.render).not.toHaveBeenCalled();
      send(r,context('KM'),'http://evil');send(r,context('KM'),'http://x',{});
      expect(load).not.toHaveBeenCalled();
      send(r,context('KM'));await flush();expect(v.render).toHaveBeenCalledTimes(1);
      send(r,context('KM'));expect(load).toHaveBeenCalledTimes(1);
      send(r,context('CM','90 jours'));await flush();
      expect(load).toHaveBeenLastCalledWith(expect.any(Function),{market:'CM',period:'90 jours'});
      expect(v.render).toHaveBeenCalledTimes(2);expect(r.main.dataset.compactMarket).toBe('CM');
    });
    test('intégré : une ancienne réponse KM ne remplace jamais le dernier choix CM',async()=>{
      const v={render:jest.fn()}, pending=new Map();
      const load=jest.fn((_fetch,args)=>new Promise(resolve=>pending.set(args.market,resolve)));
      const r=await boot(file,cfg(load,v));
      send(r,context('KM'));send(r,context('CM'));
      expect(r.main.dataset.compactMarket).toBeUndefined();expect(v.render).not.toHaveBeenCalled();
      pending.get('CM')({denied:false,market:'CM',period:'30 jours'});await flush();
      pending.get('KM')({denied:false,market:'KM',period:'30 jours'});await flush();
      expect(v.render).toHaveBeenCalledTimes(1);expect(r.main.dataset.compactMarket).toBe('CM');
    });
    test('intégré : un refus après changement efface le précédent marché',async()=>{
      const v={render:jest.fn()},load=jest.fn(async(_fetch,args)=>args.market==='CM'?{denied:true}:{denied:false,...args});
      const r=await boot(file,cfg(load,v));
      send(r,context('KM'));await flush();expect(r.main.dataset.compactMarket).toBe('KM');
      send(r,context('CM'));await flush();
      expect(r.main.dataset.compactMarket).toBeUndefined();expect(r.main.innerHTML).toContain('data-v43-denied');
      expect(v.render).toHaveBeenCalledTimes(1);
    });
    test('GET same-origin uniquement, aucun stockage navigateur', () => {
      const t = read(file);
      expect(t).toMatch(/credentials: 'same-origin'/); expect(t).not.toMatch(/method:|localStorage|sessionStorage|indexedDB/);
    });
  });
}
describe('vues de Commerce V43', () => {
  const views = require('../../scripts/v43-front/commerce-views.js');
  const base = { denied: false, role: 'admin', market: 'KM', scopes: ['KM'], period: '30 jours', caps: { destinations: ['commerce'] }, scope: { name: 'Comores', currency: 'KMF' }, generatedAt: null,
    kpis: { paid: { value: '10', unit: 'KMF' }, orders: '3', basket: { value: '5', unit: 'KMF' }, soldProducts: '2' }, buyers: { paid: null, completeness: 'unknown', unidentified: null }, products: [],
    signals: [{ key: 'o', label: 'Commandes annulées', helper: 'h', count: '3' }], window: { from: 'a', to: 'b', timezone: 'UTC' } };
  let slot; const out = () => ({ innerHTML: '', ownerDocument: { getElementById: () => slot } });
  beforeEach(() => { slot = { innerHTML: '' }; });
  test('indicateurs hors maquette et signaux du serveur sous « Autres actions » ; aucune marge ; lecture absente : Non disponible', () => {
    const el = out(); views.render(el, base);
    expect(el.innerHTML).not.toContain('<select id="market">'); expect(slot.innerHTML).toContain('Commandes annulées'); expect(slot.innerHTML).toContain('Panier moyen'); expect(slot.innerHTML).not.toMatch(/[Mm]arge/);
    const none = out(); views.render(none, { ...base, kpis: null });
    expect(none.innerHTML).toContain('data-projection="non-projete"'); expect(slot.innerHTML).toBe('');
  });
});

test('miniatures Commerce : URL catalogue HTTPS ou locale uniquement, aucune URL active ou ambiguë',()=>{
  const {thumbnailUrl}=require('../../scripts/v43-front/commerce-views.js');
  expect(thumbnailUrl('https://catalog.example/photo.jpg')).toBe('https://catalog.example/photo.jpg');
  expect(thumbnailUrl('/uploads/photo.jpg')).toBe('/uploads/photo.jpg');
  for(const value of [null,'','javascript:alert(1)','data:image/svg+xml,test','//evil.example/x','http://example.com/x','https://user:pass@example.com/x'])expect(thumbnailUrl(value)).toBeNull();
});


test.each([
  ['pilot', require('./v43-boot-harness').pilotCfg],
  ['commerce', commerceCfg],
])('%s : actualisation explicite sans requête doublée', async (id, makeCfg) => {
  let complete;
  const load = jest.fn()
    .mockResolvedValueOnce({denied:false,market:'KM',period:'30 jours'})
    .mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  const r = await boot(id+'/'+id+'-boot.js', makeCfg(load));
  const message = r.window.addEventListener.mock.calls.find(c=>c[0]==='message')[1];
  const context = {origin:'http://x',source:r.parent,data:{type:'km-v43-compact-context',market:{value:'KM'},period:{value:'30 jours'}}};
  message(context);
  await new Promise(resolve=>setImmediate(resolve));
  expect(r.main.children).toHaveLength(1);
  const button = r.main.children[0];
  expect(button.textContent).toBe('Actualiser les données');
  const click = r.document.addEventListener.mock.calls.find(c=>c[0]==='click')[1];
  const event = {target:{closest:()=>button}};
  click(event);
  click(event);
  message(context);
  expect(load).toHaveBeenCalledTimes(2);
  expect(r.main.children).toHaveLength(0);
  complete({denied:false,market:'KM',period:'30 jours'});
  await new Promise(resolve=>setImmediate(resolve));
  expect(r.main.children).toHaveLength(1);
  expect(r.main.dataset.compactMarket).toBe('KM');
});
