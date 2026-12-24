'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'../../scripts/v43-front',name),'utf8');

test('G12 ouvre uniquement l’invendu exact et refuse le mauvais marché ou changement d’acteur',async()=>{
 const fixture=async function(boot,assert,AbortController,URLSearchParams){
  const id='00000000-0000-4000-8000-000000000001',actor='00000000-0000-4000-8000-000000000002',other='00000000-0000-4000-8000-000000000003';
  const caps={role:'market_operator',central:false,destinations:['stock'],markets:[{market_code:'KM',capabilities:['operations.read']}]};
  for(const [market,rowMarket,change,ok] of [['KM','KM',false,true],['CG','CG',false,false],['KM','CG',false,false],['KM','KM',true,false]]){
   const calls=[],main={innerHTML:'',textContent:'',dataset:{},addEventListener(){}};
   const window={addEventListener(){},V43StockView:({detailTitle})=>({detail:()=>'<h2>'+detailTitle+'</h2>'})};window.parent=window;
   let authReads=0;
   const fetch=async(url,o)=>{calls.push([url,o]);const data=url.endsWith('capabilities')?caps:url.endsWith('/me')?{id:++authReads>1&&change?other:actor,role:caps.role}:url==='/api/unsold/'+id?{id,market_code:rowMarket,product_name:'TARGET_DOSSIER',status:'available',payment_status:'pending'}:null;if(!data)throw Error('unexpected GET');return {ok:true,json:async()=>data};};
   await boot({window,document:{getElementById:()=>main},fetch,location:{search:'?recette=G12&market='+market+'&unsold='+id},AbortController,URLSearchParams});
   assert((main.dataset.unsoldId===id)===ok,'exact marker only for valid authorized context');
   assert(main.innerHTML.includes('TARGET_DOSSIER')===ok,'wrong context never displayed');
   assert(!main.innerHTML.includes('data-unsold-action'),'delegated read must not acquire writer');
   assert(calls.every(([url,o])=>!o.method&&url!=='/api/unsold'),'no register or writes');
   if(market==='CG')assert(calls.length===1,'forbidden market before detail read');
  }
 };
 await fixture(ctx=>vm.runInNewContext(read('stock-read.js'),ctx),(ok,message)=>{if(!ok)throw Error(message);},AbortController,URLSearchParams);
});

test('G11 Finance transmet seulement la référence exacte au contrôleur existant',async()=>{
 const fixture=async function(boot,assert,AbortController,URLSearchParams){
  const id='00000000-0000-4000-8000-000000000001',caps={role:'admin',markets:[{market_code:'KM'}]};
  for(const [query,allowed,expected] of [['?recette=G11&market=KM&settlement='+id,true,id],['?recette=G11&market=CG&settlement='+id,false,null],['?recette=G11&market=KM&settlement='+id+'&deposit=D1',true,null]]){
   const calls=[],host={textContent:''},main={innerHTML:'',querySelector:()=>host};
   const window={confirm:()=>true,prompt:()=>null,navigator:{locks:{}},crypto:{randomUUID:()=>id},localStorage:{},V43FinanceAdapter:{load:async(fn,opts)=>{calls.push(['load',opts]);return {market:opts.market,caps};},scopesFor:()=>['KM']},V43MarketSettlementActions:{eligible:()=>allowed,mount:async opts=>calls.push(['mount',opts.targetSettlement])}};window.parent=window;
   await boot({window,document:{getElementById:()=>main},fetch:async()=>{throw Error('unexpected fetch')},location:{search:query},URLSearchParams});
   assert((calls.find(c=>c[0]==='mount')?.[1]??null)===expected,'target forwarded only in allowed exact scope');
   assert(main.innerHTML.includes('data-v43-denied')===(expected===null),'invalid context denied');
  }
 };
 await fixture(ctx=>vm.runInNewContext(read('finance-boot.js'),ctx),(ok,message)=>{if(!ok)throw Error(message);},AbortController,URLSearchParams);
});
