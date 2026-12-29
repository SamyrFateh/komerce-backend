'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {projectExceptions,filterExceptions,mountExceptions}=require('../../public/dashboards/v44/bridge/hub-post.js');
const hub={markets:['KM','CM'],pos:[{id:'p1',market:'KM',reference:'PO-KM'},{id:'p1',market:'CM',reference:'PO-CM'}],
 boxes:[{market:'KM',id:'b1',reference:'BOX-KM'},{market:'CM',id:'b1',reference:'BOX-CM'}]};
const dossier=(m,over={})=>({orders:[{id:'o1',reference:m+'-001'}],receipts:[{id:'r1',reference:m+'-R',state:'QUARANTINED',received_at:'2026-12-27T00:00:00Z',po_ids:['p1'],private:'secret'}],
 to_handle:[{kind:'PO_MISSING_QTY',po_id:'p1',reason:'quantité manquante'}, {kind:'BOX_UNSHIPPED',unit_id:'b1',reason:'sans expédition'},
 {kind:'UNIT_QUARANTINED',unit_id:'r1',reason:'quarantaine'},{kind:'ORDER_SOURCING_REQUIRED',order_item_id:'i1',order_id:'o1',order_ref:m+'-001',reason:'sourcing'}],
 cockpit:{todo:[{kind:'BOX_UNSHIPPED',subject:{box_unit_id:'b1'},missing:'carton',since:'2026-12-27T00:00:00Z',owner:'agent_hub'},
 {kind:'REVIEW_ANOMALY',subject:{po_id:'p1'},missing:'écart',why:'non reçu',since:'2026-12-27T00:00:00Z'},
 {kind:'RECONCILE_PARCEL',subject:{parcel_unit_id:'global'},missing:'colis à rapprocher'},
 {kind:'BLOCKED_BY_SHORTFALL',subject:{order_id:'o1'},missing:'rupture'},
 {kind:'AUTHORIZE_PAYMENT',subject:{po_id:'p1'},missing:'normal'}]},...over});
const projection=()=>projectExceptions(new Map([['KM',dossier('KM')],['CM',dossier('CM')],['CG',dossier('CG')]]),hub);
test('H04 : sources serveur exactes, dédoublonnage des alertes, pas de fausse exception financière',()=>{
 const p=projection();assert.equal(p.rows.length,14);assert.deepEqual(p.coverage,{KM:true,CM:true});
 const rows=p.rows.filter(r=>r.market==='KM');assert.equal(rows.length,7);
 const box=rows.find(r=>r.kind==='BOX_UNSHIPPED');assert.equal(box.since,'2026-12-27T00:00:00Z');assert.deepEqual(box.refs,[{kind:'box',market:'KM',reference:'BOX-KM'}]);
 assert(!p.rows.some(r=>r.kind==='AUTHORIZE_PAYMENT'||r.market==='CG'));
 assert(!JSON.stringify(p).includes('secret'));
});
test('H04 : quarantaine, PO exacte et preuve de réception ; jamais de lien par libellé',()=>{
 const p=projection(),q=p.rows.find(r=>r.kind==='UNIT_QUARANTINED'&&r.market==='KM');
 assert.equal(q.reference,'KM-R');assert.deepEqual(q.refs,[{kind:'po',market:'KM',reference:'PO-KM'}]);assert.equal(q.receipts[0].state,'QUARANTINED');
 const wrong=projectExceptions(new Map([['KM',dossier('KM',{to_handle:[{kind:'PO_MISSING_QTY',po_id:'wrong',reason:'PO-KM'}],cockpit:{todo:[]}})]]),hub);
 assert.deepEqual(wrong.rows[0].refs,[]);
});
test('H04 : colis global dédoublonné uniquement après filtre marché ; lecture absente distincte du zéro',()=>{
 const p=projection();assert.equal(filterExceptions(p,()=>true).rows.length,13);
 assert.deepEqual(filterExceptions(p,()=>true).rows.find(r=>r.kind==='RECONCILE_PARCEL').markets,['KM','CM']);
 assert.equal(filterExceptions(p,m=>m==='CM').rows.length,7);assert.equal(filterExceptions(p,m=>m==='KM','PO-CM').rows.length,0);
 const partial=projectExceptions(new Map([['KM',{to_handle:[],cockpit:{todo:[]}}]]),hub);
 assert.deepEqual(filterExceptions(partial,()=>true).incomplete,['CM']);assert.equal(filterExceptions(partial,m=>m==='KM').rows.length,0);
});
test('H04 : rendu compact, boutons de renvoi en lecture seule et aucune clôture locale',()=>{
 class Node{constructor(tag,doc){Object.assign(this,{tag,ownerDocument:doc,children:[],dataset:{},style:{},handlers:{}});}append(...nodes){this.children.push(...nodes);}replaceChildren(){this.children=[];}addEventListener(k,f){this.handlers[k]=f;}all(){return this.children.flatMap(n=>[n,...n.all()]);}}
 const doc={createElement(tag){return new Node(tag,this);}},host=new Node('section',doc);let selected;
 mountExceptions(host,projection(),m=>m==='KM','quarantaine',{label:k=>k.reference,open:(r,k)=>{selected=k;}});
 const all=host.all();assert(!all.some(x=>x.textContent?.includes('PO-CM')));const button=all.find(n=>n.tag==='button');button.handlers.click();assert.equal(selected.reference,'PO-KM');assert(all.every(n=>!n.dataset.do));
});
test('H04 : lecture existante, garde marché, retour et refus des états de démonstration',()=>{
 const source=fs.readFileSync(require.resolve('../../public/dashboards/v44/bridge/hub.js'),'utf8');
 assert.match(source,/projectExceptions\(dossiers,fresh\._hub\)/);
 assert.match(source,/!exceptionMarket\(ref.market\)/);
 assert.match(source,/exceptionReturn=\{scope:filter,route,search\}/);
 assert.match(source,/search=exceptionReturn.search;exceptionReturn=null;action\('view','exceptions'\)/);
 assert.match(source,/ex-\(working\|supplier\|reintegrate\|resolve\)/);
});
