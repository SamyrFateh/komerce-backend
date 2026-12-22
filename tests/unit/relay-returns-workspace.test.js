'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs = require('fs');
const path = require('path');
const JS = fs.readFileSync(path.join(__dirname, '../../public/dashboards/canonical/js/operations-workspace.js'),'utf8');
const LIVE = fs.readFileSync(path.join(__dirname, '../../public/dashboards/canonical/js/relay-live.js'),'utf8');
const CSS = fs.readFileSync(path.join(__dirname, '../../public/dashboards/canonical/css/operations-workspace.css'),'utf8');
const ROUTES = fs.readFileSync(path.join(__dirname, '../../routes/relay-dashboard.js'),'utf8');
const SCHEMA = fs.readFileSync(path.join(__dirname, '../../migrations/399_relay_product_return_requests.sql'),'utf8');

test('Atelier : le troisième onglet SAV est séparé des encaissements et des opérations colis', () => {
  expect(JS).toContain("{ id: 'returns', label: 'Retours & SAV' }");
  expect(JS).toContain("view === 'returns' && context.mode === 'relay-execution'");
  expect(JS).toContain("data-relay-return-requests");
  expect(LIVE).toContain('data-relay-returns-link');
  expect(LIVE).toContain('focus:/^(shipments|cash|receive|collect|returns)$/');
  expect(CSS).toContain('[data-relay-return-create]');
});

test('Atelier : seule la demande liée à une ligne est créée, sans scan ni wallet fictif', () => {
  expect(JS).toContain("'/api/relay/returns/eligible?reference='");
  expect(JS).toContain("'/api/relay/returns', {");
  expect(JS).toContain("order_item_id: chosen.id");
  expect(JS).toContain("count > chosen.remaining_returnable");
  expect(JS).not.toContain("'/api/wallet/credit'");
});

test('API : lecture, recherche et création protégées par le rôle et le relais serveur', () => {
  expect(ROUTES).toContain("const relayReturnActors = [authenticate, requireRole(['admin', 'agent_relais'])];");
  expect(ROUTES).toContain("router.get('/returns/eligible', ...relayReturnActors");
  expect(ROUTES).toContain("router.get('/returns', ...relayReturnActors");
  expect(ROUTES).toContain("router.post('/returns', ...relayReturnActors");
  expect(ROUTES).toContain('req.user');
  expect(ROUTES).not.toMatch(/router\.post\('\/returns'[^]*?walletService\.credit/);
});

test('Schéma : type SAV borné, quantité positive, un dossier actif par ligne', () => {
  expect(SCHEMA).toContain("return_order_item_id uuid REFERENCES public.order_items(id)");
  expect(SCHEMA).toMatch(/return_quantity > 0/);
  expect(SCHEMA).toContain("uq_disputes_product_return_active_line");
  expect(SCHEMA).toContain("status IN ('open', 'processing')");
});

describe('V44 garde le SAV canonique dans le relais authentifié', () => {
 const vm = require('vm');
 const bridge=fs.readFileSync(path.join(__dirname,'../../public/dashboards/v44/bridge/relay.js'),'utf8');
 function harness({tab='desk',origin='https://test.invalid',parentOrigin='https://test.invalid'}={}) {
   const fetch = jest.fn().mockResolvedValue({ok:true});
   const renderer = jest.fn();
   const slot = { replaceWith: jest.fn(), append: jest.fn() };
   const state = {_relay:{canScan:true,relaisId:'relay-1',marketCodes:['KM'],orders:[],names:{},label:'Relais 1'},v43:{cash:[]},_product:{}};
   const nav=[['desk','Comptoir'],['pickup','Remise']];
   const select={replaceChildren:jest.fn(),disabled:false};
   const ctx={window:{origin,parent:{location:{origin:parentOrigin}},frameElement:{dataset:{hubMarket:'KM'}},
      V43RelaySession:{active:()=>false,view:()=>null},KomerceCanonicalOperationsWorkspace:{renderRelayReturnRequests:renderer},
      KomerceCanonicalUI:{Section:()=>{},DataTable:()=>{}},V43HubGestures:{has:()=>false}},
      S:{},v43Tabs:nav,render:jest.fn(),action:jest.fn(),relayPage:()=>'',v43Nav:()=>'',relayOrdersPanel:null,v43Rows:null,
      v43Cash:()=>'',v43Paid:null,v43Facts:null,v43Funds:null,v43History:null,v43AssistPanel:null,pickupClientDemo:null,
      relayBoxes:null,relayScope:null,filter:null,save:null,dirSeed:null,v43Names:{},product:{},processPhoneScan:null,
      scannerEnabled:false,app:{dataset:{},querySelector:s=>s==='[data-v44-relay-sav]'?slot:null,querySelectorAll:()=>[]},
      $:()=>select,Option:function(){},document:{createElement:()=>({dataset:{},append:jest.fn(),addEventListener:jest.fn()})},crypto:require("node:crypto").webcrypto,setInterval:jest.fn(()=>1),clearInterval:jest.fn(),fetch,URL,esc:String,btn:()=>'',tell:jest.fn()};
   vm.runInNewContext(bridge,ctx);
   return {ctx,state,nav,renderer,fetch};
 }
 test.each([{canScan:false},{relaisId:null},{marketCodes:['KM','CM']},{marketCodes:['CM']}])('refuse avant navigation ou montage si affectation invalide %j',overrides=>{
   const h=harness();Object.assign(h.state._relay,overrides);
   expect(()=>h.ctx.window.KomerceV44Relay(h.state)).toThrow('Affectation relais indisponible');
   expect(h.renderer).not.toHaveBeenCalled();expect(h.nav).toEqual([['desk','Comptoir'],['pickup','Remise']]);
   expect(h.fetch).not.toHaveBeenCalled();
 });
 test('monte seulement en ouvrant l’onglet SAV, sans remonter au simple rafraîchissement',async()=>{
   const h=harness();
   const api=h.ctx.window.KomerceV44Relay(h.state);
   expect(h.renderer).not.toHaveBeenCalled();
   h.ctx.action('v43-tab','sav');
   expect(h.renderer).toHaveBeenCalledTimes(1);
   api.refresh();expect(h.renderer).toHaveBeenCalledTimes(1);
   const scoped=h.renderer.mock.calls[0][3].fetch;
   await scoped('/api/relay/returns/eligible?reference=K1',{method:'GET'});
   expect(h.fetch).toHaveBeenCalledWith('https://test.invalid/api/relay/returns/eligible?reference=K1',expect.objectContaining({credentials:'same-origin'}));
   await expect(scoped('/api/wallet',{method:'GET'})).rejects.toThrow('Action SAV hors périmètre');
   await expect(scoped('https://foreign.invalid/api/relay/returns',{method:'GET'})).rejects.toThrow('Action SAV hors périmètre');
   expect(h.fetch).toHaveBeenCalledTimes(1);
 });
 test('V44 expose les attestations V2 non encore sélectionnées et garde le writer commun',()=>{
   const h=harness();
   const session={active:()=>true,view:()=>({authorized:true,ref:'KM-MO01-B7Q4X00'}),refs:()=>['KM-MO01-B7Q4X00'],
      pickupDisplay:()=>[{ref:"KM-MO01-B7Q4X01",letter:"A",projected:true,selected:true},{ref:"KM-MO01-B7Q4X02",letter:"A",projected:true,selected:false}],scanned:()=>1,total:()=>2,localUnits:()=>[{ref:'KM-MO01-B7Q4X01',selected:true},{ref:'KM-MO01-B7Q4X02',selected:false}]};
   h.ctx.window.V43RelaySession=session;
   const run=jest.fn();h.ctx.window.V43HubGestures={has:name=>name==='pickup-attest-local',run};
   h.ctx.btn=(label,name,id)=>'<button data-do="'+name+'" data-id="'+id+'">'+label+'</button>';
   h.ctx.window.KomerceV44Relay(h.state);
   const html=h.ctx.relayOrdersPanel();
   expect(html).toContain('KM-MO01-B7Q4X01</strong><span class="muted">Scanné / attesté');
   expect(html).toContain('data-do="pickup-attest-local" data-id="KM-MO01-B7Q4X02"');
   expect(html).not.toContain('data-do="pickup-attest-local" data-id="KM-MO01-B7Q4X01"');
   const button={};h.ctx.action('pickup-attest-local','KM-MO01-B7Q4X02',button);
   expect(run).toHaveBeenCalledWith('pickup-attest-local','KM-MO01-B7Q4X02',button,expect.objectContaining({tell:expect.any(Function)}));
 });
 test('refuse une iframe hors origine même pour une route SAV',async()=>{
   const h=harness({origin:'https://foreign.invalid'});
   h.ctx.window.KomerceV44Relay(h.state);h.ctx.action('v43-tab','sav');
   await expect(h.renderer.mock.calls[0][3].fetch('/api/relay/returns',{method:'GET'})).rejects.toThrow('Action SAV hors périmètre');
   expect(h.fetch).not.toHaveBeenCalled();
 });
});
