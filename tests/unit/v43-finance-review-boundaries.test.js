'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const adapter=require('../../scripts/v43-front/finance-adapter');
const views=require('../../scripts/v43-front/finance-views');
const caps={role:'agent_relais',destinations:['cash'],relay:{market_code:'KM'}};
const raw={scope:{code:'KM',name:'Relais A',relay_scoped:true},summary:{held_kmf:50,closed_kmf:null},custody:{holders:[{role:'agent_relais',balance_kmf:50}],transfers:[]}};
test('périmètre exact et non-projeté : garde personnelle, autres détenteurs et clôture inconnus',()=>{
 const state=adapter.build({caps,market:'KM',data:{workspace:raw}});
 expect(state.denied).toBe(false);expect(state.workspace.relayScoped).toBe(true);
 expect(views.env(state,'Garde cash','2026-12').cashSnapshot().balances).toEqual({relay:{amount:'50',currency:'KMF'},collector:null,final:null,controlled:null});
 for(const scope of [{code:'CM',relay_scoped:true},{code:'KM'},{code:'KM',relay_scoped:false}]){
  const s=adapter.build({caps,market:'KM',data:{workspace:{...raw,scope}}});expect(s.denied).toBe(true);expect(s.workspace).toBe(undefined);
 }
 const admin={role:'admin',markets:[{market_code:'KM'}],destinations:['cash']};
 expect(adapter.build({caps:admin,market:'KM',data:{workspace:raw}}).denied).toBe(true);
 const market=adapter.build({caps:admin,market:'KM',data:{workspace:{...raw,scope:{code:'KM'},summary:{held_kmf:50}}}});
 expect(views.env(market,'Garde cash','2026-12').cashSnapshot().balances.final).toBe(null);
});

test('V44: native finance tabs, authorized journal and indicator-only horizontal layout',()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
 const read=p=>fs.readFileSync(path.resolve(__dirname,'../..',p),'utf8');
 const source=read('scripts/v43-front/finance-views.js');
 expect(source).toBe(read('public/dashboards/v43/finance/finance-views.js'));
 const css=read('scripts/v43-front/compact.css');
 expect(css).toBe(read('public/dashboards/v43/v43-compact.css'));
 expect(css).toMatch(/\[data-v44-finance\] \[data-v44-finance-indicators\]\.grid\s*\{[^}]*grid-auto-flow:column[^}]*overflow-x:auto/);
 const window={location:{search:'?v44_shell=1'},V43Components:require('../../public/dashboards/v43/v43-components'),V43FinanceReference:()=>({heading:()=>'',context:()=>'',body:()=>''})};
 vm.runInNewContext(source,{window,URLSearchParams,Intl});
 function fixture(journal){
  const buttons=[],attrs={};
  const btn=()=>({dataset:{},getAttribute(k){return k==='data-tab'?this.dataset.tab:attrs[k]},setAttribute(k,v){attrs[k]=v},removeAttribute(k){delete attrs[k]},classList:{toggle(){}}});
  const native=btn();native.dataset.tab='Garde cash';buttons.push(native);
  const metrics={dataset:{},children:[{matches:()=>true},{matches:()=>true}]};
  const form={dataset:{},children:[{matches:()=>true},{matches:()=>false}]};
  const slot={replaceChildren(){this.innerHTML="";}};
  const el={dataset:{},ownerDocument:{createElement:btn,getElementById:()=>slot},querySelector:s=>s==="[data-v44-finance-content] .tabs"?null:({append:b=>buttons.push(b)}),querySelectorAll:s=>s==='.grid'?[metrics,form]:buttons};
  const state={role:journal?'finance':'agent_relais',caps:{destinations:['cash'],financeMarkets:journal?['KM']:[]},rights:{journal,central:false},scopes:['KM'],market:'KM',journal:{}};
  window.V43FinanceViews.render(el,state,'Garde cash','30 jours');
  return {buttons,attrs,metrics,form,el,slot};
 }
 const finance=fixture(true),relay=fixture(false);
 expect(finance.el.innerHTML).toContain('data-tab="Journal &amp; pièces"');
 expect(finance.el.dataset.v44FinanceGroup).toBe("operations");
 expect(relay.el.innerHTML).not.toContain('data-tab="Journal &amp; pièces"');
 expect(relay.buttons.map(b=>b.dataset.tab)).toEqual(['Garde cash']);
 expect(finance.el.dataset.v44MockView).toBe('Garde cash');
 expect(relay.metrics.dataset.v44FinanceIndicators).toBe('');
 expect(relay.form.dataset.v44FinanceIndicators).toBeUndefined();
 expect(relay.slot.innerHTML).not.toContain('data-tab="Journal &amp; pièces"');
});
