/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const read=p=>fs.readFileSync(path.resolve(__dirname,'../../',p),'utf8');
const prefix='public/dashboards/v43/';
const caps={role:'market_operator',destinations:['ops','cash','orders'],markets:[
 {market_code:'KM',capabilities:['finance.read','operations.read','dashboard.market.read']},
 {market_code:'CM',capabilities:['finance.read']}
]};
const own='KM-IT01-TEST000',state={caps,market:'KM',role:'market_operator',
 drill:{rows:[{ref:own}]},workspace:{market:'KM',uncollected:[{order:own}],collections:[]},
 rights:{journal:true},refunds:{rows:[{order:'KM-IT01-REF000'}]}};
const ops=require('../../public/dashboards/v43/ops/ops-views');
const window={parent:{},location:{search:'?v44_shell=1'},V43Components:{FINANCE_TABS:[],panel:(title,body)=>'<section>'+title+body+'</section>'}};
vm.runInNewContext(read(prefix+'finance/finance-views.js'),{window,URLSearchParams,Intl});
const finance=window.V43FinanceViews;
test('operations and finance links require exact projected reference and current market authority',()=>{
 for(const canOpen of [ops.canOpenOrder,finance.canOpenOrder]){
  assert.ok(canOpen(state,own));assert.ok(!canOpen({...state,market:'CM'},own));
  assert.ok(!canOpen(state,'UNKNOWN'));assert.ok(!canOpen(state,'<bad>'));
  assert.ok(!canOpen({...state,caps:{...caps,destinations:['cash']}},own));
 }
 assert.ok(!ops.canOpenOrder({...state,drill:{rows:[...state.drill.rows,...state.drill.rows]}},own));
 assert.ok(!finance.canOpenOrder({...state,workspace:{...state.workspace,market:'CM'}},own));
 assert.ok(finance.canOpenOrder(state,'KM-IT01-REF000'));
 assert.ok(finance.orderLink(state,own).includes('data-finance-order-ref="'+own+'"'));
 assert.equal(finance.orderLink({...state,market:'CM'},own),own);
});
test('shell contextual order entry preserves the active market and destination authority',()=>{
 const source=read('public/dashboards/v44/bridge/r0.js');
 const start=source.indexOf('      const fromClientContext'),end=source.indexOf("      if (message.type === 'km-v43-record-communications'",start);
 const run=new Function('page','destinations','caps','market','message','codes','orderContext','changePage',source.slice(start,end).replace('        return;\n      }','        return {orderContext,market};\n      }')+'\nreturn {orderContext,market};');
 for(const [page,market,code,allowed] of [['ops','KM','KM',true],['cash','KM','KM',true],['ops','KM','CM',false],['cash','CM','CM',false],['cash','KM','CM',false]]){
  const calls=[];const v=run(page,caps.destinations,caps,market,{type:'km-v43-order-open',reference:own,orderMarket:code},['KM','CM'],undefined,k=>calls.push(k));
  assert.equal(calls.length,allowed?1:0);assert.equal(v.orderContext?.orderMarket,allowed?code:undefined);
 }
});
test('operations and finance report the effective reader scope to the parent',async()=>{
 for(const [dir,actor,tag] of [['ops','Ops','ops'],['finance','Finance','finance']]){
  const calls=[],messages=[],handlers={},main={dataset:{}};
  const w={parent:{postMessage:v=>messages.push(v)}};
  w['V43'+actor+'Adapter']={load:async(_,opts)=>{calls.push(opts);return{role:'market_operator',market:opts.market||'CM',scopes:['KM','CM']};},loadTab:async(_,s)=>s};
  w['V43'+actor+'Views']={render(){}};
  await vm.runInNewContext(read(prefix+dir+'/'+dir+'-boot.js'),{window:w,document:{getElementById:()=>main,addEventListener:(k,fn)=>handlers[k]=fn},location:{origin:'https://komerce.test',search:'?v44_shell=1&v44_scope=KM'},URLSearchParams,fetch:()=>{throw Error('unexpected GET');},console});
  assert.equal(calls[0].market,'KM');
  assert.ok(messages.some(m=>m.type==='km-v43-'+tag+'-market'&&m.market==='KM'));
  await handlers.change({target:{id:'market',value:'CM'}});
  assert.ok(messages.some(m=>m.type==='km-v43-'+tag+'-market'&&m.market==='CM'));
 }
});
test('pilot keeps certified values, explicit noncertification and no consolidated currency total',()=>{
 const w={V43PilotReader:{fmt:(v,u)=>v+' '+u,utc:v=>v}};
 vm.runInNewContext(read(prefix+'pilot/pilot-views.js'),{window:w});
 const views=w.V43PilotViews;
 const E={metric:k=>({alerts:'3',delays:'1',paid:'200 KMF',cash:'100 KMF',result:'50 KMF'})[k],kpiFreshness:()=>'',resultSub:()=> 'Décembre UTC',closureTitle:()=> 'Provisoire',closureNote:()=> 'Motif serveur'};
 const h=views.direction({...state,role:'admin',period:'30 jours',scope:{name:'Comores',currency:'KMF'},kpis:{}},E);
 assert.ok(h.includes('Pilotage du marché'));assert.ok(h.includes('200 KMF'));assert.ok(h.includes('50 KMF'));
 // Total non lu : annoncé comme tel, jamais zéro.
 assert.ok(h.includes('Commandes payées bloquées : <strong>Non disponible</strong>'));
 assert.ok(views.direction({...state,role:'admin',blocked:4,scope:{name:'Comores',currency:'KMF'},kpis:{}},E).includes('Commandes payées bloquées : <strong>4</strong>'));
 assert.ok(h.includes('Motif serveur'));
 const all=views.direction({...state,role:'admin',market:'ALL',period:'30 jours',comparison:[{code:'KM',currency:'KMF',paid:{value:200,unit:'KMF'},alerts:{value:3}},{code:'CM',currency:'XAF',paid:{value:100,unit:'XAF'}}]},E);
 assert.ok(all.includes('Pilotage global'));assert.ok(all.includes('200 KMF'));assert.ok(all.includes('100 XAF'));assert.ok(all.includes('aucun total multidevise'));assert.ok(!all.includes('300 KMF'));
});
