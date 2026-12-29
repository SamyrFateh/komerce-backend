'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {contextObject,contextRelations,openContextDossier}=require('../../public/dashboards/v44/bridge/hub-post.js');
const km=x=>({market:'KM',...x});
const key=(kind,reference,market='KM')=>({kind,reference,market});
const data={
 order:[km({reference:'O1',items:[{product:'A',quantity:1}]}),km({reference:'O10'}),{market:'CG',reference:'O1'}],
 delivered:[km({reference:'O2',items:[]})],
 po:[km({reference:'PO1',lines:[{order:'O1'}]}),km({reference:'PO2',lines:[{order:'O2'}]}),{market:'CG',reference:'PO1',lines:[{order:'O1'}]}],
 box:[km({reference:'B1',shipment:'E1',contents:[{order:'O1',po:'PO1'}]}),km({reference:'B2',shipment:'E10',contents:[{order:'O2',po:'PO2'}]}),{market:'CG',reference:'B1',shipment:'E1',contents:[{order:'O1',po:'PO1'}]}],
 shipment:[km({reference:'E1'}),km({reference:'E10'})],
};
const marketOK=m=>m==='KM';
test('H03 : accès croisé exact et réciproque commande, PO, KomBox, expédition',()=>{
 assert.deepEqual(contextRelations(data,key('order','O1'),marketOK),[key('po','PO1'),key('box','B1')]);
 assert.deepEqual(contextRelations(data,key('po','PO1'),marketOK),[key('order','O1'),key('box','B1')]);
 assert.deepEqual(contextRelations(data,key('box','B1'),marketOK),[key('order','O1'),key('po','PO1'),key('shipment','E1')]);
 assert.deepEqual(contextRelations(data,key('shipment','E1'),marketOK),[key('box','B1')]);
 assert.deepEqual(contextRelations(data,key('delivered','O2'),marketOK),[key('po','PO2'),key('box','B2')]);
});
test('H03 : marché étranger, référence partielle, doublon et projection absente refusés',()=>{
 assert.equal(contextObject(data,key('order','O1','CG'),marketOK),null);
 assert.deepEqual(contextRelations(data,key('order','O'),marketOK),[]);
 const ambiguous={...data,po:[...data.po,km({reference:'PO1'})]};
 assert.deepEqual(contextRelations(ambiguous,key('order','O1'),marketOK),[key('box','B1')]);
 assert.equal(contextObject({},key('box','B1'),marketOK),null);
 assert.deepEqual(contextRelations(data,key('order','O10'),marketOK),[]);
});
test('H03 : navigation modale, retour au dossier précédent et focus d’origine sans geste métier',()=>{
 class Node{
  constructor(tag,doc){Object.assign(this,{tag,ownerDocument:doc,children:[],dataset:{},style:{},handlers:{},isConnected:true});}
  append(...nodes){for(const n of nodes){n.parent=this;this.children.push(n);}}
  replaceChildren(){this.children=[];}
  setAttribute(k,v){this[k]=v;}
  addEventListener(k,f){this.handlers[k]=f;}
  querySelector(sel){return this.children.flatMap(n=>[n,...n.all()]).find(n=>sel==='button'?n.tag==='button':Object.hasOwn(n.dataset,'h03ContextDialog'))||null;}
  all(){return this.children.flatMap(n=>[n,...n.all()]);}
  showModal(){this.open=true;}
  close(){this.open=false;this.handlers.close?.();}
  remove(){this.parent.children=this.parent.children.filter(n=>n!==this);}
  focus(){this.focused=true;}
 }
 const doc={createElement(tag){return new Node(tag,this);}};doc.body=new Node('body',doc);
 const app=new Node('app',doc),trigger=new Node('button',doc);
 openContextDossier(app,key('order','O1'),trigger,{data:()=>data,marketOK});
 const d=doc.body.children[0],click=t=>d.all().find(n=>n.textContent===t).onclick();
 assert(d.open);click('PO · PO1');assert(d.all().some(n=>n.textContent==='Retour au dossier précédent'));
 click('KomBox · B1');click('Expédition · E1');click('Retour au dossier précédent');
 assert(d.all().some(n=>n.textContent==='KomBox · B1'));assert(d.all().every(n=>!n.dataset.do));
 click('Fermer');assert(trigger.focused);assert.equal(doc.body.children.length,0);
});
test('H03 : lien 360 conditionné au rôle, retour ponctuel lié au compte et au marché, scanner bloqué',()=>{
 const source=fs.readFileSync(require.resolve('../../public/dashboards/v44/bridge/hub.js'),'utf8');
 assert.match(source,/nav\.canAccessSurface\([^\n]+,'order-360'/);
 assert.match(source,/contextSession\.role!=='admin'/);
 assert.match(source,/saved\.actor!==contextSession\.id\|\|saved\.filter!==filter/);
 assert.match(source,/parent\.sessionStorage\.removeItem\(contextKey\)/);
 assert.match(source,/entry\.set\('page','hub'\);entry\.set\('market',filter\)/);
 assert.match(source,/hubScannerBlocked = \(\) =>[^\n]+h03-context-dialog/);
 assert.match(source,/contextSession=result/);
});
