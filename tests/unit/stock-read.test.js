/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('un responsable délégué lit les invendus par le registre borné par le serveur', async () => {
  const calls = [];
  const main = { addEventListener: jest.fn() };
  const window = { addEventListener: jest.fn(), V43StockView: jest.fn(() => ({ list: () => 'Invendus' })) };
  window.parent = window;
  const fetch = async url => {
    calls.push(url);
    return { ok: true, json: async () => url === '/api/unsold' ? [
      { product_name: 'Produit', status: 'available', channel: null },
    ] : {
      role: 'market_operator', destinations: ['stock'],
      markets: [{ market_code: 'KM', capabilities: ['operations.read'] }],
    } };
  };
  const code = fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/stock/stock-read.js'), 'utf8');
  await vm.runInNewContext(code, { window, document: { getElementById: () => main }, fetch, AbortController });
  expect(calls).toEqual(['/api/market-delegation/session/capabilities', '/api/unsold']);
  expect(window.V43StockView).toHaveBeenCalledWith(expect.objectContaining({ tab:'Invendus', rows:[['Produit','available',null]] }));
  expect(main.innerHTML).toBe('Invendus');
  expect(window.V43StockView.mock.calls.at(-1)[0]).toMatchObject({scopeLabel:'Tous les marchés autorisés',note:expect.stringContaining('Le sélecteur de marché s’applique au stock disponible')});
});

test('le prix et le canal central utilisent le writer canonique et sont relus sur le même dossier', async () => {
  const handlers={};
  const calls=[];
  const id='9f29d127-44e1-4d18-b8de-7359e36e7c86';
  const main={dataset:{},addEventListener:(name,fn)=>{handlers[name]=fn;},querySelectorAll:()=>[]};
  const window={addEventListener:jest.fn(),V43StockView:()=>({list:()=>'',detail:()=>''})};
  window.parent=window;
  let row={id,product_name:'Lampe',status:'available',payment_status:'pending',unsold_price_kmf:100,channel:'both'};
  const fetch=async (url,options)=>{
    calls.push([url,options?.method,options?.body]);
    if(options?.method==='PATCH')row={...row,...JSON.parse(options.body)};
    return {ok:true,json:async()=>url.endsWith('capabilities')?{role:'admin',central:true,destinations:['stock'],markets:[]}
      :url==='/api/unsold'?[row]:row};
  };
  const FormData=function(){return new Map([['price','250'],['channel','reseller']]);};
  const code=fs.readFileSync(path.join(__dirname,'../../public/dashboards/v43/stock/stock-read.js'),'utf8');
  await vm.runInNewContext(code,{window,document:{getElementById:()=>main},fetch,AbortController,FormData});
  handlers.click({target:{closest:selector=>selector==='[data-stock-tab]'?{dataset:{stockTab:'Invendus'}}:null}});
  await new Promise(setImmediate);
  handlers.click({target:{closest:selector=>selector==='[data-b4-open]'?{dataset:{b4Open:'0'}}:null}});
  await new Promise(setImmediate);
  expect(main.innerHTML).toContain('data-unsold-action="edit"');
  await handlers.submit({preventDefault:jest.fn(),target:{dataset:{unsoldAction:'edit'},reportValidity:()=>true}});
  await new Promise(setImmediate);
  const endpoint='/api/unsold/'+id;
  expect(calls.slice(-3)).toEqual([
    [endpoint,undefined,undefined],[endpoint,'PATCH','{"unsold_price_kmf":250,"channel":"reseller"}'],[endpoint,undefined,undefined],
  ]);
  expect(main.innerHTML).toContain('État relu sur le dossier');
});

test('un dossier résolu reste relisible sans formulaire de mutation',async()=>{
 const handlers={},id='9f29d127-44e1-4d18-b8de-7359e36e7c86';
 const main={dataset:{},addEventListener:(name,fn)=>handlers[name]=fn,querySelectorAll:()=>[]};
 const window={addEventListener:()=>{},V43StockView:()=>({list:()=>'',detail:()=>''}),confirm:()=>true};window.parent=window;
 let row={id,product_name:'Lampe',status:'available',payment_status:'pending',unsold_price_kmf:100,channel:'both'};
 const calls=[];
 const fetch=async(url,o)=>{calls.push([url,o?.method]);if(o?.method==='POST')row={...row,...JSON.parse(o.body),resolved_at:'2026-12-04'};
 return{ok:true,json:async()=>url.endsWith('capabilities')?{role:'admin',central:true,destinations:['stock'],markets:[]}:url==='/api/unsold'?[row]:row};};
 await vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../public/dashboards/v43/stock/stock-read.js'),'utf8'),{window,document:{getElementById:()=>main},fetch,AbortController,FormData:function(){return new Map([['price','250'],['outcome','sold_reseller']]);}});
 handlers.click({target:{closest:s=>s==='[data-stock-tab]'?{dataset:{stockTab:'Invendus'}}:null}});await new Promise(setImmediate);
 handlers.click({target:{closest:s=>s==='[data-b4-open]'?{dataset:{b4Open:'0'}}:null}});await new Promise(setImmediate);
 await handlers.submit({preventDefault(){},target:{dataset:{unsoldAction:'resolve'},reportValidity:()=>true}});await new Promise(setImmediate);
 expect(main.innerHTML).toContain('État relu sur le dossier');expect(main.innerHTML).not.toContain('data-unsold-action');
 expect(calls.filter(([u,m])=>m==='POST')).toEqual([['/api/unsold/'+id+'/resolve','POST']]);
});
