'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
const {filterDeliveredOrders,deliveredTime,openDeliveredOrder}=require('../../public/dashboards/v44/bridge/hub-post.js');
const mod={exports:{}};
vm.runInNewContext(fs.readFileSync(path.join(root,'services/hub-global-board.js'),'utf8'),{module:mod,exports:mod.exports,require:()=>({}),console});
const {projectDeliveredOrders,readDeliveredOrders,getGlobalBoard}=mod.exports;
const json=x=>JSON.parse(JSON.stringify(x));
const market={id:'market-km',code:'KM'};
const row=(p={})=>({order_id:'o1',reference:'KM-01',item_id:'i1',ordered:2,collected:2,product:'Tasse',fulfillment_source:'IMPORT',order_collected_at:'2026-12-27T13:00:00Z',parcels:[{reference:'KOM-P-1',quantity:1,collected_at:'2026-12-26T14:00:00Z',relay:'Moroni'},{reference:'KOM-P-2',quantity:1,collected_at:'2026-12-27T13:00:00Z',relay:'Moroni'}],...p});
test('H02e : preuve intégrale par article et colis, aucune identité interne ni client',()=>{
 const data=json(projectDeliveredOrders([row({recipient_phone:'private',recipient_name:'private',price:50}),row({item_id:'i2',product:'Sac',fulfillment_source:'LOCAL_STOCK',ordered:1,collected:1,parcels:[{reference:'LOCAL-1',quantity:1,collected_at:null,relay:null,recipient_name:'private'}]})],market));
 assert.equal(data.length,1);const o=data[0];assert.equal(o.reference,'KM-01');assert.equal(o.quantity,3);assert.equal(o.collected_at,'2026-12-27T13:00:00.000Z');assert.deepEqual(o.items[0].parcels.map(x=>x.reference),['KOM-P-1','KOM-P-2']);assert.equal(o.items[1].parcels[0].collected_at,null);
 assert(!JSON.stringify(data).includes('private'));assert(!JSON.stringify(data).includes('order_id'));assert(!JSON.stringify(data).includes('item_id'));
});
test('H02e : partialité, excédent, colis manquant, incohérence et commande locale seule non déclarés livrés',()=>{
 for(const bad of [{collected:1},{collected:3},{parcels:null},{parcels:[{reference:'P',quantity:1}]},{parcels:[{quantity:2},{quantity:0}]},{fulfillment_source:'LOCAL_STOCK'}])assert.equal(projectDeliveredOrders([row(bad)],market).length,0);
 assert.equal(projectDeliveredOrders([row(),row({item_id:'i1'})],market).length,0);
 assert.equal(projectDeliveredOrders([row(),row({order_id:'different',item_id:'i2'})],market).length,0);
});
test('H02e : preuve par relation exacte commande/article, marché côté serveur, lecture seule',async()=>{
 let sql,params;const data=await readDeliveredOrders({query:async(s,p)=>{sql=s;params=p;return {rows:[row()]};}},market);
 assert.equal(data.length,1);assert.deepEqual(json(params),[market.id]);assert.match(sql,/pi.order_item_id=oi.id AND pa.order_id=o.id AND pa.status='collected'/);assert.match(sql,/o.market_id=\$1 AND o.status='collected'/);assert.match(sql,/r.market_id=o.market_id/);assert(!/\b(UPDATE|DELETE|INSERT)\b/i.test(sql));
});
test('H02e : le périmètre marché délégué ne lit pas la projection historique centrale',async()=>{
 const calls=[];const q={query:async(sql,params)=>{calls.push(sql);return {rows:[market]};}};
 const data=await getGlobalBoard(q,async()=>({orders:[]}),{marketIds:[market.id],includePurchaseOrders:true});
 assert.equal(data.audience,'MARKET_SCOPED');assert(!Object.hasOwn(data,'delivered_orders'));assert.equal(calls.length,1);
});
test('H02e : recherche sur références exactes visibles et distinction projection indisponible',()=>{
 const km=json(projectDeliveredOrders([row()],market))[0],cm={...km,market:'CM',reference:'CM-01'};
 assert.deepEqual(filterDeliveredOrders([km,cm],m=>m==='KM','kom-p-2'),[km]);assert.deepEqual(filterDeliveredOrders([km,cm],m=>m==='KM','CM-01'),[]);
 assert.equal(filterDeliveredOrders(null,()=>true),null);assert.deepEqual(filterDeliveredOrders([],()=>true),[]);assert.equal(deliveredTime(null),'Date non renseignée');assert.match(deliveredTime(km.collected_at),/UTC$/);
});
test('H02e : dossier individuel modal en lecture seule, fermeture et retour au ticket',()=>{
 class Node {
  constructor(tag,doc){this.tagName=tag;this.ownerDocument=doc;this.children=[];this.dataset={};this.style={};this.handlers={};this.isConnected=true;}
  append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node);}}
  setAttribute(k,v){this[k]=v;}
  addEventListener(k,f){this.handlers[k]=f;}
  querySelector(sel){return this.children.find(n=>n.dataset.h02DeliveredDialog!==undefined)||null;}
  showModal(){this.open=true;}
  close(){this.open=false;this.handlers.close?.();}
  remove(){this.parent.children=this.parent.children.filter(x=>x!==this);this.isConnected=false;}
  focus(){this.focused=true;}
 }
 const doc={createElement(tag){return new Node(tag,this);}};
 const container=new Node('div',doc),trigger=new Node('button',doc),order=json(projectDeliveredOrders([row()],market))[0];
 openDeliveredOrder(container,trigger,order);const dialog=container.children[0];assert.equal(dialog.tagName,'dialog');assert(dialog.open);
 const descendants=n=>[n,...n.children.flatMap(descendants)];const all=descendants(dialog);assert(all.some(n=>n.textContent?.includes('KOM-P-2')));assert.deepEqual(all.filter(n=>n.tagName==='button').map(n=>n.textContent),['Fermer']);assert(all.every(n=>!n.dataset.do));
 dialog.children[0].children[1].handlers.click();assert.equal(container.children.length,0);assert(trigger.focused);
});
