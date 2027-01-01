/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {guidedRecipeUrl} = require('../../public/dashboards/v44/bridge/post-navigation');
const html = fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/commande-360.html'),'utf8');
const script = fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/commande-360.js'),'utf8');
const page = html + script;
const engine = fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/guided-journey.js'),'utf8');
const J = require('../../public/dashboards/v44/bridge/guided-journey');
const menu = fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/post-navigation.js'),'utf8');
const staticGuard = fs.readFileSync(path.resolve(__dirname,'../../middleware/internal-static-guard.js'),'utf8');

describe('V44 Commande 360 — staged read-only entry',()=>{
 test('menu is mounted only behind the existing guide authorization',()=>{
  expect(menu).toContain("const recipe=guidedRecipeUrl(role,destinations,contract.caps,contract.market?.())");
  expect(menu).toContain("if(key==='orders'&&recipe)");
  expect(menu).toContain('/dashboards/v44/bridge/commande-360.html');
  const op={markets:[{market_code:'KM',capabilities:['operations.read']}]};
  expect(guidedRecipeUrl('market_operator',['orders'],op,'KM')).toBeTruthy();
  expect(guidedRecipeUrl('market_operator',['orders'],{markets:[{market_code:'KM',capabilities:['pricing.read']}]},'KM')).toBeNull();
  expect(guidedRecipeUrl('finance',['orders'],op,'KM')).toBeNull();
 });
 test('new V44 HTML remains behind the existing static asset gate',()=>{
  expect(staticGuard).toContain('/dashboards/v44/bridge/commande-360.html');
  expect(staticGuard).toContain('v44Enabled()');
  expect(staticGuard).toContain('return res.status(404).end()');
 });
 test('external scripts only, foreign market refused, no simulated control',()=>{
  expect(html).not.toMatch(/<script>/);
  expect(script).toContain("asked&&!codes.includes(asked)");
  expect(page+engine).not.toMatch(/type="checkbox"|method:\s*['"](POST|PUT|PATCH|DELETE)['"]/);
 });
});

test('la visite se parcourt sans commande, sans volet à déplier, avec la palette commune',()=>{
 const html=require('node:fs').readFileSync(require('node:path').resolve(__dirname,'../../public/dashboards/v44/bridge/commande-360.html'),'utf8');
 expect(html).toContain('src="/images/Logo_Komerce.svg"');
 expect(html).toContain('/dashboards/v43/komerce-palette.css');expect(html).not.toMatch(/<details|<select/);
 expect(html).toContain('id="look"');const tour=script.slice(script.indexOf('function tour()'),script.indexOf('async function begin'));expect(tour).not.toMatch(/fetch|refresh|save|J\.load/);
});

test('chaque script chargé par la page est réellement servi par le garde statique',()=>{
 const page=require('node:fs').readFileSync(require('node:path').resolve(__dirname,'../../public/dashboards/v44/bridge/commande-360.html'),'utf8');
 const scripts=[...page.matchAll(/<script src="([^"]+)"/g)].map(m=>m[1]);expect(scripts).toContain('/dashboards/v44/bridge/commande-360.js');
 jest.isolateModules(()=>{
  jest.doMock('../../bootstrap/v44-front',()=>({v44Enabled:()=>true}));
  const {internalStaticGuard}=require('../../middleware/internal-static-guard');
  const served=path=>{const next=jest.fn(),res={status:jest.fn(()=>res),end:jest.fn()};internalStaticGuard({method:'GET',path},res,next);return next.mock.calls.length===1;};
  for(const path of scripts)expect([path,served(path)]).toEqual([path,true]);
  expect(served('/dashboards/v44/bridge/inconnu.js')).toBe(false);
 });
 jest.dontMock('../../bootstrap/v44-front');
});

describe('moteur du parcours guidé',()=>{
 const order=(facts={},over={})=>({reference:'CM-CM01-AAA100',market:{code:'CM'},circuit:'hub',status:'ordered',payment_status:'paid',facts:{local_units:0,import_units:2,...facts},...over});
 const at=(circuit,journey,relays=1,products=3)=>J.evaluate(circuit,J.factsOf({relays,products,journey}));
 test('sans relais ni commande, la première action est la préparation puis la boutique',()=>{
  expect(at('hub',null,0).current.id).toBe('relais');expect(at('hub',null,1,0).current.id).toBe('prix');expect(at('hub',null).current.id).toBe('boutique');
 });
 test('import : chaque avancée est constatée, une à une',()=>{
  const facts={},path=[];const next=(patch,over)=>{Object.assign(facts,patch);const v=at('hub',order(facts,over));path.push(v.current?.id||'fin');expect(v.steps.some(s=>s.state==='PASSED')).toBe(false);};
  next({},{payment_status:'pending'});next({});next({purchase_orders:2});next({committed:2});next({confirmed:2});next({settled:2});next({received:1});next({received:2});next({packed_units:2});next({stage:'hub_ready'});
  next({stage:'handed_over'});next({stage:'customs_released'});next({stage:'local_delivery'});next({stage:'relay_received',import_received:2});next({},{status:'collected'});
  expect(path).toEqual(['encaisser','achats','achats','fournisseur','reglement','reception','reception','kombox','depart','depart','transport','douane','relais-reception','remise','fin']);
 });
 test('mixte : deux branches ouvertes sans ordre imposé, la remise attend les deux',()=>{
  const base={local_units:1,import_units:1},open=at('mixte',order(base));expect([open.current.id,open.parallel.id]).toEqual(['preparation','achats']);
  const local=at('mixte',order({...base,local_received:1}));expect([local.current.id,local.parallel]).toEqual(['achats',null]);
  const imported=at('mixte',order({...base,purchase_orders:1,committed:1,confirmed:1,settled:1,received:1,packed_units:1,stage:'relay_received',import_received:1}));expect(imported.current.id).toBe('preparation');
 });
 test('le fil raconte seulement ce qui est constaté, du plus récent au plus ancien',()=>{
  const v=at('hub',order({purchase_orders:1,committed:1},{moments:{boutique:'2026-12-23T08:00:00Z',encaisser:'2026-12-23T09:00:00Z',achats:'2026-12-23T10:00:00Z',visa:'2026-12-23T11:00:00Z'}}));
  v.facts=J.factsOf({relays:1,products:1,journey:order({},{moments:{boutique:'2026-12-23T08:00:00Z',encaisser:'2026-12-23T09:00:00Z',achats:'2026-12-23T10:00:00Z',visa:'2026-12-23T11:00:00Z'}})});
  expect(J.story(v,'hub').map(x=>x.id)).toEqual(['achats','encaisser','boutique']);
  expect(J.story(v,'hub')[1].next).toBe('Le Hub peut commander au fournisseur.');
 });
 test('chaque étape faite par un agent a ses images, toutes présentes et servies',()=>{
  const {internalStaticGuard}=require('../../middleware/internal-static-guard');const known=J.steps('mixte');
  for(const s of known.filter(x=>x.id!=='relais')){expect(J.GESTES[s.id]?.length).toBeGreaterThan(0);if(s.id!=='prix')expect(J.STORY[s.id]).toHaveLength(2);}
  for(const [file,caption] of Object.values(J.GESTES).flat()){expect(caption.length).toBeGreaterThan(8);expect(fs.existsSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/gestes',file+'.webp'))).toBe(true);}
  expect(internalStaticGuard).toEqual(expect.any(Function));expect(staticGuard).toContain('gestes');
 });
 test('le responsable suit le transport dans la chaîne opérationnelle',()=>{
  expect(J.urlOf({page:'shipping'},{market:'CM'},{role:'market_operator',destinations:['shipping','ops']})).toBe('/admin#page=ops&market=CM');
  expect(J.urlOf({page:'shipping'},{market:'CM'},{role:'agent_transitaire',destinations:['shipping']})).toBe('/admin#page=shipping&market=CM');
 });
 test('commande annulée signalée',()=>expect(at('hub',order({},{status:'cancelled'})).closed).toBe('cancelled'));
 test('le circuit réel de la commande remplace celui qui avait été choisi',async()=>{
  const state={market:'CM',circuit:'hub',reference:'CM-CM01-AAA100'},fetcher=async url=>({ok:true,json:async()=>url.includes('/guided-journey/')?order({local_units:1,import_units:0},{circuit:'local'}):{relais:[{}],total:1}});
  const v=await J.load(fetcher,state,{role:'admin'});expect(state.circuit).toBe('local');expect(v.total).toBe(6);
 });
 test('contexte cloisonné par personne et par marché',()=>{
  const data={},storage={getItem:k=>data[k]??null,setItem:(k,v)=>{data[k]=v;}},caps={role:'market_operator',markets:[{market_code:'CM',capabilities:['operations.read']}]};
  J.store('u1',storage).write({market:'CM',circuit:'mixte',reference:'CM-CM01-AAA100',paused:true});
  expect(J.store('u1',storage).read(caps)).toMatchObject({market:'CM',reference:'CM-CM01-AAA100',paused:true});
  expect(J.store('u2',storage).read(caps)).toBeNull();
  expect(J.store('u1',storage).read({role:'market_operator',markets:[{market_code:'CG',capabilities:['operations.read']}]})).toBeNull();
  expect(J.clean({market:'CM',circuit:'hub',reference:'KM-RM01-X100'},caps).reference).toBe('');
 });
 test('une commande d’un autre marché est refusée à la lecture',async()=>{
  const fetcher=async url=>({ok:true,json:async()=>url.includes('/guided-journey/')?order({},{market:{code:'CG'}}):{relais:[{}],total:1}});
  await expect(J.load(fetcher,{market:'CM',circuit:'hub',reference:'CM-CM01-AAA100'})).rejects.toThrow('n’appartient pas au marché');
 });
 test('un agent suit la commande mais n’est guidé que sur ses propres gestes',()=>{
  const caps={role:'agent_relais',markets:[{market_code:'CM',capabilities:[]}]},steps=J.steps('hub');
  expect(J.eligible(caps,'CM')).toBe(true);expect(J.eligible(caps,'CG')).toBe(false);expect(J.eligible({...caps,role:'client'},'CM')).toBe(false);
  expect(steps.filter(s=>J.mine(s,caps)).map(s=>s.id)).toEqual(['encaisser','relais-reception','remise']);
  // Le responsable suit Hub, transport et relais en consultation : aucun geste d'exécution ne lui est dicté.
  expect(steps.filter(s=>J.mine(s,{role:'market_operator'})).map(s=>s.id)).toEqual(['relais','prix']);
  expect(steps.filter(s=>J.mine(s,{role:'agent_transitaire'})).map(s=>s.id)).toEqual(['transport']);
  // Il fait les gestes du relais dont il détient le droit, avec les consignes de son propre écran.
  const relay={role:'market_operator',markets:[{market_code:'CM',capabilities:['execution.cash.confirm','execution.parcel.receive','execution.parcel.collect']}]};
  expect(J.steps('local').filter(s=>J.mine(s,relay,'CM')).map(s=>s.id)).toEqual(['relais','prix','encaisser','preparation','remise']);
  expect(J.steps('local').filter(s=>J.mine(s,relay,'CG')).map(s=>s.id)).toEqual(['relais','prix']);
  const cash=steps.find(s=>s.id==='encaisser');expect(J.howOf(cash,relay)[0]).toContain('À encaisser');expect(J.howOf(cash,caps)).toBe(cash.how);
  // La douane revient au responsable sur le seul marché où il en détient le droit.
  const lead={role:'market_operator',destinations:['shipping','ops'],markets:[{market_code:'CM',capabilities:['customs.clear']},{market_code:'CG',capabilities:[]}]},douane=steps.find(s=>s.id==='douane');
  expect([J.mine(douane,lead,'CM'),J.mine(douane,lead,'CG')]).toEqual([true,false]);
  expect([J.urlOf(douane,{market:'CM'},lead),J.urlOf(douane,{market:'CG'},lead)]).toEqual(['/admin#page=shipping&market=CM','/admin#page=ops&market=CG']);
 });
 test('aucun lien vers un écran que la session n’ouvre pas',()=>{
  expect(J.urlOf({page:'hub'},{market:'CM'},{destinations:['orders']})).toBe('');
  expect(J.urlOf({page:'hub'},{market:'CM'},{destinations:['hub']})).toBe('/admin#page=hub&market=CM');
 });
});
