/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const code = fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/records/records-read.js'), 'utf8');

test.each([
  ['orders', 'dashboard.market.read', '/api/admin/dashboard/orders/market/KM', 'priority_orders'],
  ['clients', 'client.read', '/api/admin/entities/clients/market/KM?page=1&search=', 'clients'],
])('la destination %s du délégué charge une liste de marché et respecte le refus inter-marchés', async (id, capability, endpoint, rowsKey) => {
  const origin = 'https://komerce.test';
  const parent = { postMessage: jest.fn() };
  const listeners = {};
  const main = {querySelectorAll:()=>[], dataset:{}, addEventListener: jest.fn(), querySelector: () => null };
  const caps = { role: 'market_operator', destinations: [id], markets: [
    { market_code: 'CG', capabilities: ['team.read'] },
    { market_code: 'KM', capabilities: [capability] },
  ] };
  const fetch = jest.fn(async url => ({ ok: true, json: async () => url.includes('/session/')
    ? caps : { scope: { mode: 'market', market: { code: 'KM' } }, [rowsKey]: [] } }));
  const document = { getElementById: () => main, body: { dataset: { destination: id } } };
  const V43RecordsView = () => ({ clientConfig: { tabs: [], cols: [] },
    panel: () => 'Liste', heading: () => '', searchToolbar: () => '', tabs: () => '' });
  const window = { parent, V43RecordsView, addEventListener: (name, fn) => { listeners[name] = fn; } };
  await vm.runInNewContext(code, { window, document, fetch, location: { origin }, AbortController, URLSearchParams, clearTimeout });
  const select = market => listeners.message({ origin, source: parent, data: { type: 'km-v43-records-market', market } });
  select('CG');
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/market-delegation/session/capabilities']);
  expect(main.innerHTML).toContain('Lecture indisponible');
  select('ALL');
  await new Promise(setImmediate);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/market-delegation/session/capabilities', endpoint]);
  expect(main.innerHTML).toContain('Liste');
  expect(main.innerHTML).not.toContain('G01 · Observer avant création');
});

test('le raccourci de signal ouvre uniquement une commande dans le contexte opérations autorisé',async()=>{
 const origin='https://komerce.test';
 const parent={postMessage:jest.fn()};
 const listeners={};
 const main={querySelectorAll:()=>[],dataset:{},addEventListener:jest.fn()};
 const caps={role:'market_operator',destinations:['orders'],markets:[
  {market_code:'KM',capabilities:['dashboard.market.read','operations.read']},
  {market_code:'CG',capabilities:['dashboard.market.read']},
 ]};
 const fetch=jest.fn(async url=>({ok:true,json:async()=>url.includes('/session/')?caps:
  {order:{reference:'K123456',market:{code:'KM'}}}}));
 const V43RecordsView=()=>({labels:{orders:['Synthèse']},tabs:()=>'',panel:()=>'',infoRows:()=>''});
 const document={getElementById:()=>main,body:{dataset:{destination:'orders'}}};
 const window={parent,V43RecordsView,addEventListener:(name,fn)=>{listeners[name]=fn;}};
 await vm.runInNewContext(code,{window,document,fetch,location:{origin},AbortController,URLSearchParams,clearTimeout});
 listeners.message({origin,source:parent,data:{type:'km-v43-records-market',market:'CG',reference:'K123456',orderMarket:'CG'}});
 await new Promise(setImmediate);
 expect(fetch.mock.calls.map(([url])=>url)).not.toContain('/api/admin/entities/orders/K123456');
 listeners.message({origin,source:parent,data:{type:'km-v43-records-market',market:'KM',reference:'K123456',orderMarket:'KM'}});
 await new Promise(setImmediate);
 expect(fetch.mock.calls.map(([url])=>url)).toContain('/api/admin/entities/orders/K123456');
 expect(main.innerHTML).toContain('Commande 360');
});

test('Client 360 annonce le périmètre consolidé et revient au marché de départ', async () => {
 const origin='https://komerce.test', parent={postMessage:jest.fn()}, handlers={}, listeners={};
 const main={querySelectorAll:()=>[],dataset:{},querySelector:()=>null,addEventListener:(name,fn)=>{handlers[name]=fn;}};
 const phone='+2691234567';
 const caps={role:'market_operator',destinations:['clients'],markets:['CM','KM'].map(market_code=>({market_code,capabilities:['client.read']}))};
 const fetch=jest.fn(async url=>({ok:true,json:async()=>url.includes('/session/')?caps:url.includes('/market/')
  ?{scope:{mode:'market',market:{code:'KM'}},clients:[{phone,name:'Client'}]}
  :{scope:{mode:'market'},client:{phone},orders:[{market:{code:'CM'}}]}}));
 const V43RecordsView=()=>({clientConfig:{tabs:[],cols:[]},labels:{clients:[]},panel:()=>'',heading:()=>'',searchToolbar:()=>'',listTable:()=>'',tabs:()=>'',infoRows:()=>''});
 const document={getElementById:()=>main,body:{dataset:{destination:'clients'}}};
 const window={parent,V43RecordsView,addEventListener:(name,fn)=>{listeners[name]=fn;}};
 await vm.runInNewContext(code,{window,document,fetch,location:{origin},AbortController,URLSearchParams,clearTimeout});
 listeners.message({origin,source:parent,data:{type:'km-v43-records-market',market:'KM'}});
 await new Promise(setImmediate);
 handlers.click({target:{closest:key=>key==='[data-b4-open]'?{dataset:{b4Open:'0'}}:null}});
 await new Promise(setImmediate);
 expect(main.innerHTML).toContain('tous mes marchés autorisés');
 expect(main.innerHTML).toContain('marché KM');
 handlers.click({target:{closest:key=>key==='[data-record-command]'?{dataset:{recordCommand:'back'}}:null}});
 expect(fetch.mock.calls.at(-1)[0]).toContain('/clients/market/KM');
});

test('une commande hors liste prioritaire reste accessible par référence exacte sans élargir le marché',async()=>{
 const events={},listeners={},parent={postMessage(){}},region={innerHTML:''},count={textContent:''};
 const main={querySelectorAll:()=>[],dataset:{},addEventListener:(k,f)=>events[k]=f,querySelector:s=>s==='[data-record-results]'?region:count};
 const window={parent,addEventListener:(k,f)=>listeners[k]=f,V43RecordsView:()=>({heading:()=>'',searchToolbar:()=>'',panel:(_,body)=>body,listTable:()=>'',tabs:()=>'',labels:{orders:[]},infoRows:()=>''})};
 const caps={role:'market_operator',destinations:['orders'],markets:[{market_code:'KM',capabilities:['dashboard.market.read','operations.read']}]};
 let foreign=false;const calls=[];
 const fetch=async url=>{calls.push(url);return{ok:true,json:async()=>url.endsWith('capabilities')?caps:url.includes('/dashboard/orders')?{scope:{mode:'market',market:{code:'KM'}},priority_orders:[]}:{order:{reference:'K123456',market:{code:foreign?'CG':'KM'}}}};};
 const doc={getElementById:()=>main,body:{dataset:{destination:'orders'}}};
 await vm.runInNewContext(code,{window,document:doc,fetch,location:{origin:'https://test'},AbortController,URLSearchParams,clearTimeout});
 listeners.message({origin:'https://test',source:parent,data:{type:'km-v43-records-market',market:'KM'}});await new Promise(setImmediate);
 events.input({target:{id:'list-search',value:'K123456'}});
 expect(region.innerHTML).toContain('Ouvrir la commande par référence exacte');
 const click=action=>events.click({target:{closest:s=>s==='[data-record-command]'?{dataset:{recordCommand:action}}:null}});
 click('exact');await new Promise(setImmediate);expect(main.innerHTML).toContain('Commande 360');
 foreign=true;click('back');await new Promise(setImmediate);click('exact');await new Promise(setImmediate);
 expect(main.innerHTML).toContain('Lecture indisponible');expect(main.innerHTML).not.toContain('Commande 360');
 expect(calls.filter(u=>u.includes('/entities/orders/'))).toEqual(['/api/admin/entities/orders/K123456','/api/admin/entities/orders/K123456']);
});


test.each([
  ['orders','dashboard.market.read','orders','/api/admin/dashboard/orders/market/KM','?v44_records=1'],
  ['clients','client.read','clients','/api/admin/entities/clients/market/KM',''],
])('%s : la page devenue vide revient à la dernière page du serveur', async (id,capability,rowsKey,endpoint,search) => {
  const origin='https://komerce.test',parent={postMessage:jest.fn()},events={},listeners={};
  const main={querySelectorAll:()=>[],dataset:{},querySelector:()=>null,addEventListener:(key,fn)=>events[key]=fn};
  const caps={role:'market_operator',destinations:[id],markets:[{market_code:'KM',capabilities:[capability]}]};
  let shrinking=false;
  const fetch=jest.fn(async url=>{
    if(url.endsWith('capabilities'))return{ok:true,json:async()=>caps};
    const params=new URL(url,origin).searchParams;
    const page=Number(params.get('page'));
    const totalPages=shrinking?1:2;
    return {ok:true,json:async()=>({scope:{mode:'market',market:{code:'KM'}},
      [rowsKey]:[],pagination:{page,total_pages:totalPages,total:totalPages*25}})};
  });
  const window={parent,addEventListener:(key,fn)=>listeners[key]=fn,
    V43RecordsView:()=>({clientConfig:{tabs:[],cols:[]},heading:()=>'',searchToolbar:()=>'',tabs:()=>'',panel:(_,body)=>body,listTable:()=>''})};
  const document={getElementById:()=>main,body:{dataset:{destination:id}}};
  await vm.runInNewContext(code,{window,document,fetch,location:{origin,search},AbortController,URLSearchParams,clearTimeout});
  listeners.message({origin,source:parent,data:{type:'km-v43-records-market',market:'KM'}});
  await new Promise(setImmediate);
  expect(main.innerHTML).toContain('Page 1 sur 2');
  shrinking=true;
  events.click({target:{closest:s=>s==='[data-record-command]'?{dataset:{recordCommand:'next'}}:null}});
  await new Promise(setImmediate);
  const calls=fetch.mock.calls.map(([url])=>url).filter(url=>url.startsWith(endpoint));
  expect(calls.map(url=>new URL(url,origin).searchParams.get('page'))).toEqual(['1','2','1']);
  expect(main.innerHTML).not.toContain('Page 2 sur');
  expect(main.innerHTML).not.toContain('Lecture indisponible');
});

describe('V44 contextual dossier links',()=>{
 const origin='https://komerce.test', phone='+2691234567', own='KM-IT01-TEST000', foreign='CM-YA01-TEST000';
 const caps={role:'market_operator',destinations:['clients','orders'],markets:['KM','CM'].map(market_code=>({market_code,capabilities:['dashboard.market.read','operations.read','client.read']}))};
 async function mount(id){
  const handlers={},listeners={},parent={postMessage:jest.fn()};
  const main={querySelectorAll:()=>[],dataset:{},innerHTML:'',textContent:'',querySelector:()=>null,querySelectorAll:()=>[],addEventListener:(k,fn)=>handlers[k]=fn};
  const window={parent,addEventListener:(k,fn)=>listeners[k]=fn};
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v43/records/records-reference.js'),'utf8'),{window});
  const fetch=jest.fn(async url=>{
   const data=url.endsWith('capabilities')?caps
    :url.includes('/dashboard/orders/market/')?{scope:{mode:'market',market:{code:'KM'}},orders:[{reference:own,market_code:'KM',status:'available'},{reference:foreign,market_code:'CM',status:'pending'}],pagination:{page:1,total_pages:1}}
    :url.includes('/entities/clients/market/')?{scope:{mode:'market',market:{code:'KM'}},clients:[{phone,name:'Client test'}],pagination:{page:1,total_pages:1}}
    :url.includes('/entities/clients/')?{scope:{mode:'market'},client:{phone},orders:[{reference:own,market:{code:'KM'},status:'available'},{reference:foreign,market:{code:'CM'},status:'pending'}]}
    :url.includes('/entities/orders/')?{order:{reference:own,market:{code:'KM'},status:'available'}}:null;
   if(!data)throw Error('unexpected GET');return {ok:true,json:async()=>data};
  });
  await vm.runInNewContext(code,{window,document:{getElementById:()=>main,body:{dataset:{destination:id}}},fetch,location:{origin,search:id==='orders'?'?v44_records=1':''},AbortController,URLSearchParams,clearTimeout,setTimeout});
  const flush=()=>new Promise(setImmediate);
  const message=async data=>{listeners.message({origin,source:parent,data:{type:'km-v43-records-market',...data}});await flush();};
  const click=async(selector,dataset)=>{handlers.click({target:{closest:k=>k===selector?{dataset}:null}});await flush();};
  await message({market:'KM'});
  return {main,fetch,parent,message,click};
 }
 test('Client 360 ouvre uniquement une référence projetée et autorisée dans le périmètre courant',async()=>{
  const c=await mount('clients');
  await c.click('[data-b4-open]',{b4Open:'0'});
  await c.click('[data-record-tab]',{recordTab:'Commandes'});
  expect(c.main.innerHTML).toContain('data-client-order-ref="'+own+'"');
  expect(c.main.innerHTML).not.toContain('data-client-order-ref="'+foreign+'"');
  await c.click('[data-client-order-ref]',{clientOrderRef:foreign,orderMarket:'CM'});
  expect(c.parent.postMessage.mock.calls.some(([m])=>m.type==='km-v43-order-open')).toBe(false);
  await c.click('[data-client-order-ref]',{clientOrderRef:own,orderMarket:'KM'});
  expect(c.parent.postMessage).toHaveBeenCalledWith({type:'km-v43-order-open',reference:own,orderMarket:'KM'},origin);
 });
 test('Commande 360 refuse une ligne déplacée et un contexte marché divergent',async()=>{
  const o=await mount('orders');
  expect(o.main.innerHTML).toContain('data-record-ref="'+own+'"');
  await o.click('[data-b4-open]',{b4Open:'0',recordRef:'wrong'});
  await o.message({market:'KM',reference:own,orderMarket:'CM'});
  expect(o.fetch.mock.calls.some(([u])=>u.includes('/entities/orders/'))).toBe(false);
  await o.message({market:'KM',reference:own,orderMarket:'KM'});
  expect(o.main.innerHTML).toContain('Commande 360');
  expect(o.main.innerHTML).toContain(own);
  expect(o.parent.postMessage).toHaveBeenCalledWith({type:'km-v43-order-context-accepted',reference:own,orderMarket:'KM'},origin);
 });
});

