/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const nav=require('../../public/dashboards/v44/bridge/post-navigation');
const mobile=require('../../public/dashboards/v44/bridge/mobile');
const census=require('../../scripts/recette/local/v44-link-census');
describe('V44 KM desktop UX: preserve business authority',()=>{
 test('one relay cash destination, no newly granted access',()=>{
  const funds=dest=>nav.mockMenu('agent_relais',dest).find(x=>x.id==='funds');
  expect(funds(['relay','cash'])).toMatchObject({page:'cash',view:'finance-custody'});
  expect(funds(['relay'])).toMatchObject({page:null,view:null});
  expect(nav.mockMenu('agent_relais',['relay','cash']).find(x=>x.id==='history').view).toBe('relay-history');
 });
 test('Atelier viewport is restricted to the exact embedded route and role',()=>{
  expect(mobile.pricingAtelierPath('eco','/admin/workspaces/pricing','?v44_embed=1','market_operator')).toBe(true);
  expect(mobile.pricingAtelierPath('eco','/admin/workspaces/pricing','?v44_embed=0','market_operator')).toBe(false);
  expect(mobile.pricingAtelierPath('eco','/admin/workspaces/pricing','?v44_embed=1','admin')).toBe(true);
  expect(mobile.pricingAtelierPath('eco','/admin/workspaces/pricing','?v44_embed=0','admin')).toBe(false);
  expect(mobile.pricingAtelierPath('eco','/admin/workspaces/pricing/extra','?v44_embed=1','admin')).toBe(false);
  expect(mobile.pricingAtelierPath('cash','/admin/workspaces/pricing','?v44_embed=1','admin')).toBe(false);
  for(const role of ['finance','support','sourcing','agent_hub','agent_relais','agent_transitaire'])
   expect(mobile.pricingAtelierPath('eco','/admin/workspaces/pricing','?v44_embed=1',role)).toBe(false);
 });
 test('duplicate heading does not conceal a different market scope',()=>{
  const shell={querySelector:k=>k==='h1'?{hasAttribute:()=>true}:{textContent:'Subtitle',hasAttribute:()=>true}};
  expect(mobile.confirmedB5Heading(shell,{},'KM','KM')).toBe(true);
  expect(mobile.confirmedB5Heading(shell,{},'KM','CM')).toBe(false);
  const unique={querySelector:k=>k==='h1'?{hasAttribute:()=>true}:{textContent:'Unique',hasAttribute:()=>false}};
  expect(mobile.confirmedB5Heading(unique,{},'KM','KM')).toBe(false);
 });
 test('customs supervision: escaped table, actions only with authority on the selected market',()=>{
  const window={};
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/customs.js'),'utf8'),{window});
  const state={role:'market_operator',market:'KM',customs:{shipments:[{active:true,ref:'<X>',journey:'EXP1',held:true,holdReason:'<script>'}]},caps:{markets:[{market_code:'CM',capabilities:['hub.supervise']}]}};
  let html=window.KomerceV44Customs(state);
  expect(html).toContain('<table');expect(html).toContain('EXP1');expect(html).toContain('&lt;script&gt;');expect(html).not.toContain('<script>');
  expect(html).not.toContain('data-w="releaseCustoms"');
  state.caps.markets.push({market_code:'KM',capabilities:['hub.supervise']});
  html=window.KomerceV44Customs(state);expect(html).toContain('data-w="releaseCustoms"');expect(html).toContain('name="v44-customs-supervision"');
 });
 test('KM census excludes other markets and counter operations that can open a pickup session',()=>{
  const snap={controls:[{kind:'MARKET_SELECTOR',options:[{value:'KM',label:'KM'},{value:'CM',label:'CM'},{value:'CG',label:'CG'}],value:'ALL',label:'Marché'},{kind:'NAVIGATION',attrs:{'data-pilot-market':'CM'}},{kind:'NAVIGATION',attrs:{'data-pilot-market':'KM'}}]};
  const edges=census.edgeList(snap,'KM');expect(edges).toHaveLength(2);expect(edges[0].option).toBe('KM');expect(edges[1].attrs['data-pilot-market']).toBe('KM');
  expect(census.withinMarket({tag:'a',attrs:{href:'/admin#page=hub&market=CG'}},'KM')).toBe(false);
  expect(census.classify({tag:'button',attrs:{'data-counter-order':'X'},label:'Ouvrir'})).toBe('BUSINESS_ACTION_NOT_EXECUTED');
  expect(census.classify({tag:'button',attrs:{'data-v44-history-reference':'X'},label:'X'})).toBe('NAVIGATION');
 });
});

describe('V44 actual physical relay binding in administration',()=>{
 const adapter=require('../../public/dashboards/v43/b5-adapter');
 const caps={role:'admin',central:true,destinations:['users'],markets:[{market_code:'KM'},{market_code:'CM'}]};
 const assignment={relais_id:'11111111-1111-4111-8111-111111111111',short_code:'IT01',name:'Relais KM',market_code:'KM',is_active:true};
 const rows=[
  {id:'22222222-2222-4222-8222-222222222222',role:'agent_relais',full_name:'Agent KM',email:'km@example.invalid',market_scopes:[],relay_assignment:assignment},
  {id:'33333333-3333-4333-8333-333333333333',role:'agent_relais',full_name:'Agent CM',email:'cm@example.invalid',market_scopes:[],relay_assignment:{...assignment,market_code:'CM'}},
  {id:'44444444-4444-4444-8444-444444444444',role:'agent_hub',full_name:'Agent Hub',email:'hub@example.invalid',market_scopes:[],relay_assignment:assignment}
 ];
 test('KM filter includes physical relay, never grants or misattributes delegation',()=>{
  const state=adapter.build({caps,id:'users',market:'KM',data:{users:rows}});
  expect(state.users).toHaveLength(1);
  expect(state.users[0]).toMatchObject({name:'Agent KM',scopes:[],relayAssignment:assignment});
  expect(adapter.build({caps,id:'users',market:'CM',data:{users:rows}}).users.map(u=>u.name)).toEqual(['Agent CM']);
  expect(adapter.build({caps,id:'users',market:'ALL',data:{users:rows}}).users.find(u=>u.role==='agent_hub').relayAssignment).toBeUndefined();
 });
 test('search finds the agent by the actual relay reference without fabricating a delegated scope',()=>{
  const window={};vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v43/users/b5-reference.js'),'utf8'),{window});
  const state=adapter.build({caps,id:'users',market:'KM',data:{users:rows}});
  const ref=window.V43B5Reference({...state,query:'IT01',title:'Utilisateurs',subtitle:''});
  expect(ref.body()).toContain('Agent KM');
  expect(ref.body()).not.toContain('Agent CM');
  expect(window.V43B5Reference({...state,query:'absent',title:'Utilisateurs',subtitle:''}).body()).not.toContain('Agent KM');
 });
});

test('Hub operational exceptions and transversal alerts are separate readers',()=>{
 const destinations=['hub','action','docs'];
 const model=nav.compose('agent_hub',destinations);
 expect(model.labels.action).toBe('Alertes transversales');
 expect(model.groups.find(g=>g.keys.includes('action')).label).toBe('Alertes transversales');
 expect(nav.mockMenu('agent_hub',destinations).find(x=>x.id==='exceptions')).toMatchObject({page:'hub',view:'hub-exceptions'});
 expect(nav.compose('agent_hub',['hub','docs']).groups.some(g=>g.keys.includes('action'))).toBe(false);
});
test('direct relay cash workspace reflects the single funds menu after native render',()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/r0.js'),'utf8');
 const start=source.indexOf('    const currentPostPage='),end=source.indexOf('    function bindPostView()',start);
 expect(start).toBeGreaterThan(-1);
 expect(end).toBeGreaterThan(start);
 const buttons=['post','funds'].map(id=>({dataset:{v44MockEntry:id},disabled:false,active:id==='post',
  getAttribute(){return this.active?'page':null;},hasAttribute(){return this.active;},
  setAttribute(){this.active=true;},removeAttribute(){this.active=false;}}));
 const native={dataset:{v44MockView:'Garde cash'},hasAttribute:name=>name==='data-v44-finance'};
 const context={page:'cash',caps:{role:'agent_relais'},mockMessage:'',activeMockEntry:'post',
  visibleFrame:key=>key==='cash'?{querySelector:()=>native}:null,
  window:{KomerceV44PostNavigation:nav},document:{querySelectorAll:()=>buttons}};
 vm.runInNewContext(source.slice(start,end)+'\nreflectPost();',context);
 expect(context.activeMockEntry).toBe('funds');
 expect(buttons.map(b=>b.active)).toEqual([false,true]);
});

test('KM census detects a real shell scope drift and excludes other-market contextual buttons',()=>{
 const snapshot={docs:[{shellMarket:'CM'}],controls:[{kind:'NAVIGATION',tag:'button',attrs:{'data-b5-market-open':'KM'}}]};
 expect(census.marketDrift(snapshot,'KM')).toBe(true);
 expect(census.edgeList(snapshot,'KM')).toEqual([]);
 snapshot.docs[0].shellMarket='KM';
 expect(census.edgeList(snapshot,'KM')).toHaveLength(1);
 expect(census.classify({tag:'button',attrs:{'data-b5-market-open':'KM'},label:'Ouvrir'})).toBe('NAVIGATION');
 expect(census.withinMarket({tag:'button',attrs:{'data-b5-market-open':'CM'}},'KM')).toBe(false);
 expect(census.withinMarket({tag:'button',attrs:{'data-order-market':'CG'}},'KM')).toBe(false);
 expect(census.marketDrift({docs:[{shellMarket:null}]},'KM')).toBe(false);
});
test('Hub Kanban and historical views cannot retain an operational scanner; packing remains available',()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/hub.js'),'utf8');
 const start=source.indexOf('    const hubReadingView ='),end=source.indexOf('    const dossierTasks',start);
 expect(start).toBeGreaterThan(-1);
 const context={view:'board',hubPostMode:'follow',scannerEnabled:true,app:{toggleAttribute:jest.fn()}};
 vm.createContext(context);
 vm.runInContext(source.slice(start,end)+'\nsyncHubScannerContext();',context);
 expect(context.scannerEnabled).toBe(false);
 expect(context.app.toggleAttribute).toHaveBeenCalledWith('data-v44-hub-reading',true);
 context.view='archive';context.hubPostMode='work';context.scannerEnabled=true;
 vm.runInContext('syncHubScannerContext();',context);
 expect(context.scannerEnabled).toBe(false);
 for(const mode of ['work','operations','follow']) {
  context.view='board';context.hubPostMode=mode;context.scannerEnabled=true;
  vm.runInContext('syncHubScannerContext();',context);
  expect(context.scannerEnabled).toBe(false);
  expect(context.app.toggleAttribute).toHaveBeenLastCalledWith('data-v44-hub-reading',true);
 }
 context.view='pack:KM|IT01|SEA';context.scannerEnabled=true;
 vm.runInContext('syncHubScannerContext();',context);
 expect(context.scannerEnabled).toBe(true);
 expect(context.app.toggleAttribute).toHaveBeenLastCalledWith('data-v44-hub-reading',false);
 expect(source).toContain("if (hubScannerBlocked() && ['phone-toggle','phone-resume','phone-submit'].includes(name)) return;");
});


test('shell contextual order opening preserves the active market and consumes only its exact intent',()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/r0.js'),'utf8');
 const start=source.indexOf('      const fromClientContext'),end=source.indexOf("      if (message.type === 'km-v43-record-communications'",start);
 expect(start).toBeGreaterThan(-1);
 const invoke=new Function('page','destinations','caps','market','message','codes','orderContext','changePage',source.slice(start,end).replace('        return;\n      }','        return {orderContext,market};\n      }')+'\nreturn {orderContext,market};');
 const caps={role:'market_operator',central:false,markets:['KM','CM'].map(market_code=>({market_code,capabilities:['client.read','dashboard.market.read','operations.read']}))};
 for(const [page,market,code,allowed] of [['clients','KM','KM',true],['clients','KM','CM',false],['action','KM','CM',false],['action','KM','KM',true],['communications','ALL','CM',true],['hub','KM','KM',false]]){
  const changePage=jest.fn(),result=invoke(page,['clients','orders','action','communications','hub'],caps,market,{type:'km-v43-order-open',reference:'ORDER-1',orderMarket:code},['KM','CM'],undefined,changePage);
  expect(changePage).toHaveBeenCalledTimes(allowed?1:0);
  expect(result.orderContext?.orderMarket).toBe(allowed?code:undefined);
 }
 const intent={reference:'ORDER-1',orderMarket:'KM'};
 const ack=invoke('orders',['orders'],caps,'KM',{type:'km-v43-order-context-accepted',...intent},['KM'],intent,jest.fn());
 expect(ack.orderContext).toBeUndefined();
});
test('relay history expands a unique exact dossier, never a partial or duplicate reference',()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/relay.js'),'utf8');
 const start=source.indexOf('          if(exactHistory){'),end=source.indexOf('          prev.disabled=',start);
 expect(start).toBeGreaterThan(-1);
 const openExact=new Function('rows','summary','exactHistory',source.slice(start,end));
 for(const refs of [['ORDER-1','ORDER-10'],['ORDER-10'],['ORDER-1','ORDER-1']]){
  const dossiers=refs.map(()=>({open:false})),summary={textContent:'initial'};
  const rows={children:refs.map((ref,i)=>({dataset:{trackingOrder:ref},querySelector:()=>dossiers[i]}))};
  openExact(rows,summary,'ORDER-1');
  expect(dossiers.filter(d=>d.open)).toHaveLength(refs.filter(r=>r==='ORDER-1').length===1?1:0);
  if(refs.filter(r=>r==='ORDER-1').length!==1)expect(summary.textContent).toContain('non retrouvée');
 }
});
test('census identifies order links independently from their moving list index',()=>{
 const control=index=>({tag:'button',attrs:{'data-record-ref':'ORDER-1','data-b4-open':String(index)}});
 expect(census.controlIdentity(control(0))).toBe(census.controlIdentity(control(5)));
 expect(census.classify({tag:'button',attrs:{'data-client-order-ref':'ORDER-1','data-order-market':'KM'}})).toBe('NAVIGATION');
});


test('alerts reader opens in the requested scope and reports the confirmed local market',async()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v43/action/action-boot.js'),'utf8');
 const handlers={},main={dataset:{}},parent={postMessage:jest.fn()};
 const load=jest.fn(async(fetch,options)=>({market:options.market||'CM',role:'market_operator'}));
 const window={parent,V43ActionAdapter:{load},V43ActionViews:{render:()=>''}};
 const origin='https://komerce.test';
 await vm.runInNewContext(source,{window,document:{getElementById:()=>main,addEventListener:(k,fn)=>handlers[k]=fn},location:{origin,search:'?v44_scope=KM'},URLSearchParams,fetch:jest.fn(),console});
 expect(load.mock.calls[0][1]).toEqual({market:'KM'});
 await handlers.change({target:{id:'market',value:'CM'}});
 expect(parent.postMessage.mock.calls.filter(([m])=>m.type==='km-v43-action-market').map(([m])=>m.market)).toEqual(['KM','CM']);
});
test('shell accepts only the confirmed and authorized action market',()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/r0.js'),'utf8');
 const start=source.indexOf("      if (message.type === 'km-v43-action-market'"),end=source.indexOf("      if (message.type === 'km-v44-atelier-market'",start);
 expect(start).toBeGreaterThan(-1);
 const run=new Function('page','message','codes','caps','market','document','workspacesByPage',source.slice(start,end).replace('        return;','        return market;')+'\nreturn market;');
 const caps={role:'market_operator',central:false,markets:[{market_code:'KM',capabilities:['dashboard.market.read']},{market_code:'CM',capabilities:[]}]};
 const selector={value:'CM'},cached={actionScope:'CM'},map=new Map([['action',cached]]);
 const choose=(requested,current)=>run('action',{type:'km-v43-action-market',market:requested},['KM','CM'],caps,current,{getElementById:()=>selector},map);
 expect(choose('KM','CM')).toBe('KM');expect(selector.value).toBe('KM');expect(cached.actionScope).toBe('KM');
 expect(choose('CM','KM')).toBe('KM');
});
