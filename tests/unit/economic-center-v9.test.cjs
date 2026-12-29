const test=require('node:test');
const assert=require('node:assert/strict');
const {createV7CostCenters}=require('../../public/dashboards/canonical/js/pricing-economic-cockpit.js');
class Element {
 constructor(tag){this.tagName=tag.toUpperCase();this.dataset={};this.children=[];this.events={};this.textContent='';}
 append(...nodes){this.children.push(...nodes);}
 replaceChildren(...nodes){this.children=nodes;}
 setAttribute(k,v){this[k]=v;}
 addEventListener(k,v){this.events[k]=v;}
}
const walk=n=>[n,...n.children.flatMap(walk)];
test('V9 ouvre le dossier et affiche les postes de toutes les catégories du centre',()=>{
 const doc={createElement:t=>new Element(t)}, state={};
 const root=createV7CostCenters(doc,{centers:[{id:'c1',label:'Fret'},{id:'c2',label:'Douane'}],
 families:[{id:'f1',center_id:'c1'},{id:'f2',center_id:'c1'}],
 posts:[{id:'p1',center_id:'c1',family_id:'f1',label:'Maritime'},{id:'p2',center_id:'c1',family_id:'f2',label:'Aérien'}]},{centerState:state});
 assert.equal(walk(root).filter(n=>n.textContent==='Ouvrir').length,2);
 walk(root).find(n=>n.textContent==='Ouvrir').events.click();
 assert.equal(state.centerId,'c1');
 assert.ok(walk(root).some(n=>n.textContent==='Maritime'));
 walk(root).find(n=>n.textContent==='Aérien').events.click();
 assert.equal(state.postId,'p2');assert.equal(state.familyId,'f2');
 walk(root).find(n=>n.textContent==='Tous les centres').events.click();
 assert.equal(state.centerId,null);
});
