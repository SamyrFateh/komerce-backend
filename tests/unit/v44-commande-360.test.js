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
  expect(menu).toMatch(/if \(recipe\) \{[\s\S]*?data?set\.v44Order360/);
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

test('guide uses canonical logo and light header',()=>{
 const html=require('node:fs').readFileSync(require('node:path').resolve(__dirname,'../../public/dashboards/v44/bridge/commande-360.html'),'utf8');
 expect(html).toContain('src="/images/Logo_Komerce.png"');
 expect(html).toContain('header{background:#fff;color:#102143');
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
 const order=(status,paid,extra={})=>({order:{reference:'CM-CM01-AAA100',status,payment:{status:paid?'paid':'pending'},market:{code:'CM'}},summary:{quantity:2,items_assigned:0},parcels:[],scans:[],purchasing:{purchase_orders:[]},...extra});
 const at=(circuit,dossier,relays=1,products=3)=>J.evaluate(circuit,J.factsOf({relays,products,dossier}));
 test('sans relais ni commande, la première action est la préparation puis la boutique',()=>{
  expect(at('hub',null,0).current.id).toBe('relais');expect(at('hub',null,1,0).current.id).toBe('prix');expect(at('hub',null).current.id).toBe('boutique');
 });
 test('chaque avancée vient du dossier réel',()=>{
  expect(at('hub',order('pending',false)).current.id).toBe('encaisser');
  expect(at('hub',order('ordered',true)).current.id).toBe('achats');
  const po=status=>order('ordered',true,{purchasing:{purchase_orders:[{status}]}});
  expect(at('hub',po('draft')).current).toMatchObject({id:'visa',state:'UNSEEN'});
  expect(at('hub',po('confirmed')).current.id).toBe('reglement');
  expect(at('hub',po('hub_received')).current.id).toBe('kombox');
  const gone=order('shipped',true,{purchasing:{purchase_orders:[{status:'hub_received'}]},parcels:[{status:'shipped',shipped_at:'x'}],summary:{quantity:2,items_assigned:2}});
  expect(at('hub',gone).current.id).toBe('transport');
 });
 test('un contrôle invisible n’est jamais dit constaté : il est franchi par la suite',()=>{
  const s=at('hub',order('collected',true));expect(s.finished).toBe(true);
  expect(s.steps.find(x=>x.id==='visa').state).toBe('PASSED');expect(J.LABEL.PASSED).not.toBe(J.LABEL.DONE);
 });
 test('mixte : deux branches ouvertes, sans ordre imposé, puis réunion',()=>{
  const open=at('mixte',order('ordered',true));expect(open.current.id).toBe('preparation');expect(open.parallel.id).toBe('achats');
  const localReady=order('available',true,{parcels:[{status:'available'}],summary:{quantity:2,items_assigned:1}});
  const s=at('mixte',localReady);expect(s.current.id).toBe('achats');expect(s.steps.find(x=>x.id==='reunir').state).toBe('TODO');
 });
 test('commande annulée signalée, circuit local avec achats signalé',()=>{
  expect(at('hub',order('cancelled',true)).closed).toBe('cancelled');
  expect(at('local',order('ordered',true,{purchasing:{purchase_orders:[{status:'draft'}]}})).mismatch).toBe(true);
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
  const fetcher=async url=>({ok:true,json:async()=>url.includes('/entities/orders/')?{...order('pending',false),order:{reference:'CM-CM01-AAA100',market:{code:'CG'}}}:{relais:[{}],total:1}});
  await expect(J.load(fetcher,{market:'CM',circuit:'hub',reference:'CM-CM01-AAA100'})).rejects.toThrow('n’appartient pas au marché');
 });
 test('aucun lien vers un écran que la session n’ouvre pas',()=>{
  expect(J.urlOf({page:'hub'},{market:'CM'},{destinations:['orders']})).toBe('');
  expect(J.urlOf({page:'hub'},{market:'CM'},{destinations:['hub']})).toBe('/admin#page=hub&market=CM');
 });
});
