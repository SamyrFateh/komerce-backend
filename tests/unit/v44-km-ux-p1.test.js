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
  expect(mobile.pricingAtelierPath('eco','/admin/workspaces/pricing','?v44_embed=1','admin')).toBe(false);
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
