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


describe('V44 embedded canonical economic Atelier', () => {
  const { isV44PricingFrameable, buildFrameableHelmetOptions } = require('../../bootstrap/security');
  const app = read('public/dashboards/canonical/js/app.js');
  const router = read('public/dashboards/canonical/js/canonical-client-router-v4.js');
  const css = read('public/dashboards/canonical/css/canonical-unified-chrome-v1.css');
  const env = {V44_FRONT:'1',KOMERCE_ENV:'staging',RAILWAY_ENVIRONMENT_NAME:'staging'};
  const req = {method:'GET',path:'/admin/workspaces/pricing',query:{v44_embed:'1'}};

  test.each([
    [{}, {}, true],
    [{method:'HEAD'}, {}, true],
    [{method:'POST'}, {}, false],
    [{path:'/admin/workspaces/pricing/extra'}, {}, false],
    [{path:'/api/admin/workspaces/pricing'}, {}, false],
    [{query:{}}, {}, false],
    [{query:{v44_embed:['1','1']}}, {}, false],
    [{}, {KOMERCE_ENV:'production'}, false],
    [{}, {RAILWAY_ENVIRONMENT_NAME:'production'}, false],
    [{}, {V44_FRONT:'0'}, false]
  ])('frameability is confined to the exact staging presentation route (%j %j)', (r,e,wanted) => {
    expect(isV44PricingFrameable({...req,...r},{...env,...e})).toBe(wanted);
    expect(buildFrameableHelmetOptions().contentSecurityPolicy.directives.frameAncestors).toEqual(["'self'"]);
  });

  test('embedded presentation requires the explicit route and a same-origin V44 parent, never standalone', () => {
    const start=app.indexOf('  function isV44PricingEmbedded()');
    const end=app.indexOf('\n  function wireV44PricingLinks',start);
    expect(start).toBeGreaterThan(-1);
    const source=app.slice(start,end);
    const origin='https://komerce.test';
    const location={pathname:'/admin/workspaces/pricing',search:'?market=KM&v44_embed=1',origin};
    const global={location,parent:{location:{pathname:'/admin',origin}}};
    const evaluate=()=>vm.runInNewContext(source+'\nisV44PricingEmbedded();',{global,URLSearchParams});
    expect(evaluate()).toBe(true);
    global.parent.location.origin='https://other.test';
    expect(evaluate()).toBe(false);
    global.parent.location.origin=origin;
    global.parent.location.pathname='/admin/finance';
    expect(evaluate()).toBe(false);
    global.parent.location.pathname='/admin';
    global.location.search='?market=KM';
    expect(evaluate()).toBe(false);
    global.location.search='?market=KM&v44_embed=1';
    global.parent=global;
    expect(evaluate()).toBe(false);
  });

  test('V44 mounts existing canonical pricing instead of redirecting; keeps authorization and reader controls',()=>{
    expect(bridge).not.toContain('location.assign(url.pathname+url.search)');
    expect(bridge).toContain("url.searchParams.set('v44_embed','1')");
    expect(bridge).toContain("market !== 'ALL' && url.searchParams.get('market') !== market");
    expect(bridge).toContain("event.source !== workspaceFrame()?.contentWindow");
    expect(app.indexOf("global.document.body.setAttribute('data-v44-atelier-embedded','1')"))
      .toBeGreaterThan(app.indexOf('if (!authorized) {'));
    expect(router).toContain('global.KomerceCanonicalAdmin?.isV44PricingEmbedded?.()');
    expect(css).toContain('body[data-v44-atelier-embedded="1"][data-v44-atelier-embedded="1"] .kmc-market-context');
  });
});
