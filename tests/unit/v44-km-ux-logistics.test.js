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
const hub=require('../../public/dashboards/v44/bridge/hub-post');
const logistics=require('../../public/dashboards/v44/bridge/logistics-presentation');
const shipping=read('public/dashboards/v43/shipping/shipping-boot.js');

test('shipping reader checks exact reference for direct entry and rereads',async()=>{
 const begin=shipping.indexOf('  async function readExactJourney'),end=shipping.indexOf('  function applyJourneySearch',begin);
 const run=new Function('A','fetchJson',shipping.slice(begin,end)+'\nreturn readExactJourney;')({loadJourney:async(_,code,ref)=>({shipment:{reference:ref==='wrong'?'different':ref}})},()=>{});
 assert.equal((await run('KM','EXP-1')).shipment.reference,'EXP-1');
 await assert.rejects(run('KM','wrong'),/ne correspond pas/);
 assert.ok(shipping.includes('fresh.journey = await readExactJourney(market, journeyRef)'));
 assert.ok(shipping.includes('state.journey = await readExactJourney(state.market, initialJourney)'));
});
test('shipping search survives a native rerender and shows actual matching rows',()=>{
 const start=shipping.indexOf('  function applyJourneySearch'),end=shipping.indexOf('  const draw',start);
 const run=new Function('main','transportPost','customsPost','journeySearch',shipping.slice(start,end)+'\napplyJourneySearch();');
 const input={},feedback={},lis=[{},{}],rows=['EXP-0010','EXP-0011'].map((ref,i)=>({dataset:{v44JourneyRef:ref},closest:()=>lis[i]}));
 const sections=lis.map(li=>({querySelectorAll:()=>[li]}));
 const main={querySelector:q=>q.includes('search-status')?feedback:input,querySelectorAll:q=>q.includes('journey-ref')?rows:sections};
 run(main,true,false,'0010');
 assert.equal(input.value,'0010');assert.equal(lis[0].hidden,false);assert.equal(lis[1].hidden,true);assert.equal(sections[1].hidden,true);
 assert.ok(feedback.textContent.startsWith('1 dossier'));
 run(main,false,true,'none');assert.ok(lis.every(l=>l.hidden));assert.ok(feedback.textContent.startsWith('0 dossier'));
});
function element(){
 const attrs=new Set(),children=[];
 return {attrs,children,dataset:{},classList:{toggle(){}},textContent:'',open:false,
  append(...nodes){children.push(...nodes)},replaceChildren(...nodes){children.splice(0,children.length,...nodes)},
  setAttribute(k,v){attrs.add(k);this[k]=v},removeAttribute(k){attrs.delete(k)},toggleAttribute(k,v){v?attrs.add(k):attrs.delete(k)},
  addEventListener(k,fn){this[k]=fn},querySelector(){return null},closest(){return null}};
}
test('Hub task switch rebinds replaced panel and resets preference when dossier revision changes',()=>{
 let current=null, receipt=element();const purchase=element(),labels=element();
 const nav=element();nav.after=bar=>{current=bar;bar.remove=()=>{if(current===bar)current=null}};
 const app=element();app.ownerDocument={createElement:()=>element()};
 app.querySelector=q=>q==='.v22nav'?nav:q==='[data-r1="purchase"]'?purchase:q==='.receipt-work'?receipt:q==='[data-r1="labels"]'?labels:q==='[data-v44-hub-dossier-tasks]'?current:null;
 hub.mountDossier(app,{key:'PO-1',kind:'po',preferred:'purchase',revision:'1'});
 assert.ok(purchase.attrs.has('data-v44-hub-primary'));assert.ok(receipt.attrs.has('data-v44-hub-task-hidden'));
 const first=current;receipt=element();
 hub.mountDossier(app,{key:'PO-1',kind:'po',preferred:'purchase',revision:'1',saved:'receipt'});
 assert.ok(first!==current);assert.ok(receipt.attrs.has('data-v44-hub-primary'));assert.ok(purchase.attrs.has('data-v44-hub-task-hidden'));
 hub.mountDossier(app,{key:'PO-1',kind:'po',preferred:'labels',revision:'2'});
 assert.ok(labels.attrs.has('data-v44-hub-primary'));assert.ok(receipt.attrs.has('data-v44-hub-task-hidden'));
});
test('KOMBOX contents refresh in the original disclosure without resetting open state',()=>{
 let details=null;const identity=element();identity.ownerDocument={createElement:()=>element()};
 identity.closest=()=>details;identity.replaceWith=node=>{details=node;node.querySelector=()=>node.children[1]};
 logistics.boxDetails(identity,['ART-01']);details.open=true;const original=details;
 logistics.boxDetails(identity,['ART-01','ART-02']);
 assert.equal(details,original);assert.equal(details.open,true);
 assert.equal(details.children[1].children[0].children.length,2);
 logistics.boxDetails(identity,[]);assert.ok(details.children[1].textContent.includes('Aucun article'));
});
test('customs shows only useful action; transport history has no transition writer',()=>{
 const window={KomerceV44LogisticsPresentation:logistics};
 for(const file of ['transport','customs'])vm.runInNewContext(read('public/dashboards/v44/bridge/'+file+'.js'),{window});
 const state={role:'admin',market:'KM',transit:{ready:[],inTransit:[]},journeys:[{reference:'EXP-1',stage:'arrived'}],journey:{shipment:{reference:'EXP-1',stage:'arrived'},box_journey:{boxes:[]}},customs:{shipments:[]}};
 let html=window.KomerceV44Customs(state,{filter:'arrived'});
 assert.ok(html.includes('data-wform="createCustoms"'));assert.ok(!html.includes('data-wform="linkCustoms"'));
 assert.ok(html.includes('Expédition sélectionnée'));assert.ok(html.includes('data-v44-journey-search-status'));
 html=window.KomerceV44Customs({...state,customs:{shipments:[{active:true,ref:'DOU-1',status:'open'}]}},{filter:'arrived'});
 assert.ok(html.indexOf('data-wform="linkCustoms"')<html.indexOf('data-wform="createCustoms"'));
 const ship={...state,journeys:[{reference:'EXP-1',stage:'in_transit'}],journey:{shipment:{reference:'EXP-1',stage:'in_transit'},box_journey:{boxes:[]}}};
 html=window.KomerceV44Transport(ship,undefined,{mode:'work'});assert.ok(html.includes('data-v44-transport-primary'));assert.ok(html.includes('data-wform="transition"'));
 html=window.KomerceV44Transport(ship,undefined,{mode:'history'});assert.ok(!html.includes('data-wform="transition"'));
});
