/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Regression tests for the V44 desktop review P0 navigation contracts.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = p => fs.readFileSync(path.join(__dirname, '../../', p), 'utf8');
const bridge = read('public/dashboards/v44/bridge/r0.js');
const boot = read('public/dashboards/v43/hub/hub-boot.js');

function extract(start, end) {
  const a = bridge.indexOf(start), b = bridge.indexOf(end, a);
  if (a < 0 || b <= a) throw Error('V44 contract not found');
  return bridge.slice(a, b).trim();
}

test('Hub consultation receives the shell market on its existing ready contract', () => {
  const source = extract('    function sendWorkspaceContext()', "\n    window.addEventListener('message'");
  const postMessage = jest.fn();
  const context = {
    activeWorkspace: () => ({context:'hub', localScope:true}),
    workspaceFrame: () => ({contentWindow:{postMessage}}),
    market:'KM', location:{origin:'https://komerce.test'}
  };
  vm.runInNewContext(source + '\nsendWorkspaceContext();', context);
  expect(postMessage).toHaveBeenCalledWith({type:'km-v43-market',market:'KM'},'https://komerce.test');
  expect(bridge).toContain("'compact', 'records', 'stock', 'catalog', 'b5', 'hub'");
  expect(bridge).toContain("'?v44_scope=' + encodeURIComponent(market)");
});

test('Hub consultation opens on KM, hides operational scanner and never falls back to all on refresh', async () => {
  const state = {boardOnly:true,markets:['KM','CM','CG'],rows:[]};
  const fresh = {boardOnly:true,markets:['CM'],rows:[]};
  const handlers = {};
  const app = {innerHTML:'',addEventListener:(type,fn)=>{handlers[type]=fn;}};
  const add = jest.fn(), parent = {postMessage:jest.fn()};
  const boardConsultation = jest.fn((board,market)=>market);
  const window = {
    parent,
    V43HubAdapter:{load:async()=>state,boardConsultation:async()=>fresh},
    V43HubViews:{boardConsultation},
    addEventListener:(type,fn)=>{handlers[type]=fn;}
  };
  const origin='https://komerce.test';
  await vm.runInNewContext(boot,{
    window,document:{getElementById:()=>app,body:{classList:{add}}},
    location:{origin,search:'?v44_scope=KM'},URLSearchParams,console
  });
  expect(app.innerHTML).toBe('KM');
  expect(add).toHaveBeenCalledWith('hub-consultation');
  expect(parent.postMessage).toHaveBeenCalledWith({type:'km-v43-hub-ready'},origin);
  handlers.message({source:parent,origin,data:{type:'km-v43-market',market:'XX'}});
  handlers.message({source:parent,origin:'https://other.test',data:{type:'km-v43-market',market:'CM'}});
  expect(app.innerHTML).toBe('KM');
  handlers.click({target:{closest:s=>s==='[data-hub-consult-refresh]'?{}:null}});
  await new Promise(setImmediate);
  expect(app.innerHTML).toContain('Aucun autre marché affiché');
  expect(boardConsultation.mock.calls.every(([,market])=>market==='KM')).toBe(true);
});

test.each([
  ['admin','shipping',null,'customs','render'],
  ['admin','shipping',null,'transport','render'],
  ['admin','hub',null,'customs','navigate'],
  ['admin','shipping',{},'customs','navigate'],
  ['agent_hub','shipping',null,'customs','none'],
  ['admin','shipping',null,'unknown','none'],
])('shipping station %s / %s / %s / %s -> %s', (role,page,record,station,expected) => {
  const source = extract('    function openShippingStation(', '\n    changePage =');
  const nativeChangePage = jest.fn(), chooseTab = jest.fn();
  const context = {
    caps:{role},destinations:['shipping'],page,record,nativeChangePage,chooseTab,
    mockRequest:0,activeMockEntry:'post',mockMessage:'',shippingStation:'transport',hubHandover:true
  };
  vm.runInNewContext(source + '\nopenShippingStation(' + JSON.stringify(station) + ');',context);
  expect(chooseTab).toHaveBeenCalledTimes(expected==='render'?1:0);
  expect(nativeChangePage).toHaveBeenCalledTimes(expected==='navigate'?1:0);
  if(expected!=='none'){
    expect(context.shippingStation).toBe(station);
    expect(context.hubHandover).toBe(false);
  }
});
